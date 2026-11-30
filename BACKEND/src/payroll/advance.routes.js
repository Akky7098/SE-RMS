const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const asyncHandler = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/permission.middleware');
const { Employee } = require('../employee/employee.model');
const { EmployeePayroll } = require('./payroll.model');
const { EmployeeAdvance, AdvanceChange } = require('./advance.model');
const { recovered, round } = require('./advance.service');
const router = express.Router();
const error = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const id = value => { if (!mongoose.isValidObjectId(value)) throw error('Invalid record ID'); return value; };
const month = value => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) throw error('Select a valid payroll month'); return value; };
const amount = (value, label, positive = false) => {
  if (value === '' || value == null || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1e8 || (positive && Number(value) === 0)) throw error(`Enter a valid ${label}`);
  return round(value);
};
router.use(requirePermission('EMPLOYEE', 'UPDATE'), (req, res, next) => req.permissionScope === 'ALL' ? next() : next(error('Organisation-wide employee access is required', 403)));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8 } }).single('proof');
const proofUpload = (req, res, next) => upload(req, res, cause => next(cause ? error(cause.code === 'LIMIT_FILE_SIZE' ? 'Proof must be below 5 MB' : 'Invalid proof upload') : undefined));
async function assertOpen(employeeId, payrollMonth, session) {
  if (await EmployeePayroll.exists({ employeeId, locked: true, payrollMonth: { $gte: payrollMonth } }).session(session || null)) throw error('This or a later payroll month is finalized. Earlier advance deductions cannot be changed', 409);
}
router.get('/employees/:code', asyncHandler(async (req, res) => {
  const employee = await Employee.findOne({ employeeCode: String(req.params.code).trim().toUpperCase() })
    .select('employeeCode fullName department orgUnitCode').populate('department', 'name').lean();
  if (!employee) throw error('Employee code not found', 404);
  res.json({ data: { _id: employee._id, employeeCode: employee.employeeCode, name: employee.fullName, department: employee.department?.name || employee.orgUnitCode } });
}));
router.get('/', asyncHandler(async (req, res) => {
  const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
  const query = {};
  if (req.query.status && ['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status)) query.status = req.query.status;
  if (req.query.department) query.departmentName = String(req.query.department).slice(0, 150);
  if (req.query.search) {
    const text = String(req.query.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [{ employeeCode: new RegExp(text, 'i') }, { employeeName: new RegExp(text, 'i') }];
  }
  const [rows, total, departments] = await Promise.all([
    EmployeeAdvance.find(query).select('-proof.data').sort({ createdAt: -1 }).skip((page - 1) * 50).limit(50).lean(),
    EmployeeAdvance.countDocuments(query), EmployeeAdvance.distinct('departmentName')
  ]);
  const paid = await recovered(rows.map(row => row._id));
  const changes = await AdvanceChange.find({ advanceId: { $in: rows.map(row => row._id) } }).sort({ createdAt: -1 }).lean();
  const payrollRows = await EmployeePayroll.find({ locked: true, 'advanceAllocations.advanceId': { $in: rows.map(row => row._id) } })
    .select('payrollMonth advanceAllocations').sort({ payrollMonth: -1 }).lean();
  const recoveryHistory = new Map();
  for (const payroll of payrollRows) for (const allocation of payroll.advanceAllocations || []) {
    if (!allocation.amount) continue;
    const key = String(allocation.advanceId);
    if (!recoveryHistory.has(key)) recoveryHistory.set(key, []);
    recoveryHistory.get(key).push({ payrollId: payroll._id, payrollMonth: payroll.payrollMonth, amount: allocation.amount });
  }
  res.set('Cache-Control', 'no-store').json({ data: { rows: rows.map(row => {
    const recoveredAmount = round(row.previouslyDeducted + (paid.get(String(row._id)) || 0));
    return { ...row, proof: { name: row.proof?.name }, recoveries: recoveryHistory.get(String(row._id)) || [], recoveredAmount, balance: round(Math.max(0, row.totalAmount - recoveredAmount)), changes: changes.filter(change => String(change.advanceId) === String(row._id)) };
  }), total, page, departments } });
}));
router.post('/', proofUpload, asyncHandler(async (req, res) => {
  const employee = await Employee.findOne({ employeeCode: String(req.body.employeeCode || '').trim().toUpperCase() }).populate('department', 'name').lean();
  if (!employee) throw error('Employee code not found', 404);
  const totalAmount = amount(req.body.totalAmount, 'total advance', true);
  const previouslyDeducted = amount(req.body.previouslyDeducted, 'previous recovery');
  const monthlyDeduction = amount(req.body.monthlyDeduction, 'monthly deduction', true);
  if (previouslyDeducted >= totalAmount || monthlyDeduction > totalAmount - previouslyDeducted) throw error('Monthly deduction cannot exceed the outstanding balance');
  const advanceDate = String(req.body.advanceDate || '');
  const parsed = new Date(`${advanceDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(advanceDate) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== advanceDate) throw error('Enter a valid advance date');
  const startMonth = month(req.body.startMonth);
  if (startMonth < advanceDate.slice(0, 7)) throw error('Deduction cannot start before the advance date');
  const file = req.file;
  const pdf = file?.buffer.subarray(0, 5).toString() === '%PDF-';
  const png = file?.buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!file || !((pdf && file.mimetype === 'application/pdf') || (png && file.mimetype === 'image/png'))) throw error('Upload a valid PDF or PNG proof (up to 5 MB)');
  await assertOpen(employee._id, startMonth);
  const record = await EmployeeAdvance.create({ employeeId: employee._id, employeeCode: employee.employeeCode, employeeName: employee.fullName,
    departmentId: employee.department?._id, departmentName: employee.department?.name || employee.orgUnitCode,
    advanceDate, startMonth, totalAmount, previouslyDeducted, monthlyDeduction,
    proof: { data: file.buffer, mime: file.mimetype, name: String(file.originalname).replace(/[^a-zA-Z0-9 ._-]/g, '').slice(0, 120) }, createdBy: req.user._id });
  res.status(201).json({ data: { _id: record._id }, message: 'Advance submitted for approval' });
}));
router.get('/:id/proof', asyncHandler(async (req, res) => {
  const record = await EmployeeAdvance.findById(id(req.params.id)).select('+proof.data');
  if (!record?.proof?.data) throw error('Proof not found', 404);
  res.set({ 'Content-Type': record.proof.mime, 'Content-Disposition': `inline; filename="Advance-${record.employeeCode}.${record.proof.mime === 'application/pdf' ? 'pdf' : 'png'}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(record.proof.data);
}));
router.post('/:id/changes', asyncHandler(async (req, res) => {
  const record = await EmployeeAdvance.findById(id(req.params.id)).lean();
  if (!record || record.status !== 'APPROVED') throw error('Only approved advances can be changed', 409);
  const payrollMonth = month(req.body.payrollMonth);
  if (payrollMonth < record.startMonth) throw error('Select the deduction start month or a later month');
  const deduction = amount(req.body.amount, 'deduction');
  const paid = await recovered([record._id]);
  if (deduction > round(record.totalAmount - record.previouslyDeducted - (paid.get(String(record._id)) || 0))) throw error('Deduction exceeds remaining balance');
  await assertOpen(record.employeeId, payrollMonth);
  try {
    await AdvanceChange.create({ advanceId: record._id, payrollMonth, amount: deduction, note: String(req.body.note || '').slice(0, 500), createdBy: req.user._id });
  } catch (cause) { if (cause.code === 11000) throw error('A change for this month is already awaiting approval', 409); throw cause; }
  res.status(201).json({ message: 'Monthly change submitted for approval' });
}));
router.post('/:id/review', asyncHandler(async (req, res) => {
  if (req.user.role !== 'SUPER_ADMIN') throw error('Only superadmin can approve or reject', 403);
  if (!['APPROVED', 'REJECTED'].includes(req.body.status)) throw error('Choose approve or reject');
  await mongoose.connection.transaction(async session => {
    const record = await EmployeeAdvance.findById(id(req.params.id)).session(session);
    if (!record) throw error('Advance not found', 404);
    let target = record;
    if (req.body.changeId) {
      target = await AdvanceChange.findOne({ _id: id(req.body.changeId), advanceId: record._id }).session(session);
      if (!target) throw error('Monthly change not found', 404);
    }
    if (target.status !== 'PENDING') throw error('This request has already been reviewed', 409);
    if (req.body.status === 'APPROVED') {
      await EmployeeAdvance.updateOne({ _id: record._id }, { $inc: { revision: 1 } }, { session });
      await assertOpen(record.employeeId, target.payrollMonth || record.startMonth, session);
      if (req.body.changeId) {
        if (record.status !== 'APPROVED') throw error('Advance must be approved first');
        const paid = await recovered([record._id], session);
        if (target.amount > round(record.totalAmount - record.previouslyDeducted - (paid.get(String(record._id)) || 0))) throw error('Deduction exceeds remaining balance');
      }
    }
    target.status = req.body.status;
    target.reviewedBy = req.user._id;
    target.reviewedAt = new Date();
    target.reviewNote = String(req.body.reviewNote || '').slice(0, 500);
    await target.save({ session });
  });
  res.json({ message: 'Approval decision saved. Regenerate unfinalized payroll to apply approved changes.' });
}));
module.exports = router;
