const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const { EmployeePayroll, PayrollRun } = require('./payroll.model');
const service = require('./payroll.service');
const guard = (req, res, next) => req.permissionScope === 'ALL'
  ? next()
  : res.status(403).json({ success: false, message: 'Organisation-wide employee payroll access is required' });
const save = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.employeePayrollId)) return res.status(400).json({ success: false, message: 'Invalid payroll record' });
  const record = await EmployeePayroll.findById(req.params.employeePayrollId);
  if (!record) return res.status(404).json({ success: false, message: 'Payroll record not found' });
  const run = await PayrollRun.findById(record.payrollRunId);
  if (!run || run.locked || !['GENERATED', 'UNDER_REVIEW'].includes(run.status)) return res.status(409).json({ success: false, message: 'Only generated payroll under review can be edited' });
  try {
    const data = await service.updateEmployeePayrollReview({ employeePayrollId: record._id, monthlyWorkflow: req.body, actorUserId: req.user._id });
    res.json({ success: true, data, message: 'Monthly salary inputs saved and payroll recalculated' });
  } catch (error) { error.statusCode = error.statusCode || 400; throw error; }
});
const payslip = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.employeePayrollId)) return res.status(400).json({ success: false, message: 'Invalid payroll record' });
  const record = await EmployeePayroll.findById(req.params.employeePayrollId).lean();
  if (!record) return res.status(404).json({ success: false, message: 'Payroll record not found' });
  if (record.status !== 'FINALIZED' || !record.locked) return res.status(409).json({ success: false, message: 'Finalize payroll before downloading a payslip' });
  const pdf = await require('./payroll.payslip').generate(record);
  const code = String(record.employeeSnapshot?.employeeCode || 'employee').replace(/[^a-zA-Z0-9_-]/g, '');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Payslip-${code}-${record.payrollMonth}.pdf"`, 'Cache-Control': 'no-store' });
  res.send(Buffer.from(pdf));
});
module.exports = { guard, save, payslip };
