const mongoose = require('mongoose');
const { Employee } = require('../../employee/employee.model');
const { Attendance } = require('../attendance.model');
const Request = require('./regularization.model');
const asyncHandler = require('../../utils/asyncHandler');
const error = (message, code = 400) => Object.assign(new Error(message), { statusCode: code });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const publicEmployee = employee => ({ employeeId: employee._id, employeeCode: employee.employeeCode, employeeName: employee.fullName, department: employee.department?.name || '', designation: employee.designation || '', workLocation: employee.workLocation || '' });
async function findEmployee(code) {
  if (typeof code !== 'string' || !/^[A-Z0-9_-]{1,30}$/i.test(code.trim())) throw error('Enter a valid employee code');
  const employee = await Employee.findOne({ employeeCode: code.trim().toUpperCase(), archived: { $ne: true } })
    .select('_id employeeCode fullName department designation workLocation joiningDate exitDate user')
    .populate('department', 'name').lean();
  if (!employee) throw error('Employee code not found', 404);
  return employee;
}
function validateDays(month, days, employee, currentDate = today()) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw error('Select a valid month');
  if (!Array.isArray(days) || !days.length || days.length > 31) throw error('Add between 1 and 31 date rows');
  const seen = new Set();
  return days.map((day, i) => {
    if (!day || typeof day !== 'object') throw error(`Row ${i + 1}: invalid row`);
    const { businessDate, checkIn, checkOut, reason } = day;
    if (typeof businessDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) || !businessDate.startsWith(`${month}-`)) throw error(`Row ${i + 1}: date must belong to the selected month`);
    const parsed = new Date(`${businessDate}T00:00:00+05:30`);
    if (!Number.isFinite(parsed.getTime()) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed) !== businessDate) throw error(`Row ${i + 1}: invalid calendar date`);
    if (businessDate > currentDate) throw error(`Row ${i + 1}: future dates are not allowed`);
    if (seen.has(businessDate)) throw error(`Row ${i + 1}: date is repeated`);
    seen.add(businessDate);
    if (employee.joiningDate && businessDate < new Date(employee.joiningDate).toISOString().slice(0, 10)) throw error(`Row ${i + 1}: date is before joining`);
    if (employee.exitDate && businessDate > new Date(employee.exitDate).toISOString().slice(0, 10)) throw error(`Row ${i + 1}: date is after exit`);
    if (![checkIn, checkOut].every(v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v))) throw error(`Row ${i + 1}: enter valid check-in and check-out times`);
    if (day.checkoutNextDay !== undefined && typeof day.checkoutNextDay !== 'boolean') throw error(`Row ${i + 1}: invalid next-day selection`);
    const requestedFirstInAt = new Date(`${businessDate}T${checkIn}:00+05:30`);
    const requestedLastOutAt = new Date(`${businessDate}T${checkOut}:00+05:30`);
    if (day.checkoutNextDay) requestedLastOutAt.setUTCDate(requestedLastOutAt.getUTCDate() + 1);
    const duration = requestedLastOutAt - requestedFirstInAt;
    if (duration <= 0 || duration > 24 * 60 * 60 * 1000) throw error(`Row ${i + 1}: checkout must follow check-in, within 24 hours. Select next day for overnight work`);
    if (requestedLastOutAt > new Date()) throw error(`Row ${i + 1}: checkout cannot be in the future`);
    if (reason !== undefined && (typeof reason !== 'string' || reason.trim().length > 500)) throw error(`Row ${i + 1}: reason must be text, up to 500 characters`);
    return { businessDate, checkIn, checkOut, checkoutNextDay: !!day.checkoutNextDay, requestedFirstInAt, requestedLastOutAt, reason: reason?.trim() || '' };
  }).sort((a, b) => a.businessDate.localeCompare(b.businessDate));
}
const employee = asyncHandler(async (req, res) => {
  res.json({ success: true, data: publicEmployee(await findEmployee(req.params.code)) });
});
const create = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const key = body.requestKey;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(key)) throw error('Invalid request key. Refresh the page and retry');
  const person = await findEmployee(body.employeeCode);
  const days = validateDays(body.month, body.days, person);
  const comparison = rows => JSON.stringify(rows.map(d => ({
    businessDate: d.businessDate, checkIn: d.checkIn, checkOut: d.checkOut,
    reason: d.reason, checkoutNextDay: !!d.checkoutNextDay,
  })).sort((a, b) => a.businessDate.localeCompare(b.businessDate)));
  const existing = await Request.findOne({ requestKey: key }).lean();
  if (existing) {
    if (existing.employeeCode !== person.employeeCode || existing.month !== body.month || comparison(existing.days) !== comparison(days)) throw error('This request key was already used. Refresh and try again', 409);
    return res.json({ success: true, data: { _id: existing._id, status: existing.status }, message: 'Request already saved' });
  }

  const attendance = await Attendance.find({ employeeId: person._id, businessDate: { $in: days.map(d => d.businessDate) } }).select('_id businessDate').lean();
  days.forEach(day => { day.attendanceId = attendance.find(a => a.businessDate === day.businessDate)?._id || null; });
  try {
    const result = await Request.create({ ...publicEmployee(person), month: body.month, days, requestKey: key, status: 'PENDING' });
    res.status(201).json({ success: true, data: { _id: result._id, status: result.status }, message: 'Saved for approval. Attendance has not been changed' });
  } catch (failure) {
    if (failure.code === 11000) throw error('A pending request already covers one of these dates. Open the existing request', 409);
    throw failure;
  }
});
const list = asyncHandler(async (req, res) => {
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
  const filter = {};
  if (req.query.month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month)) throw error('Invalid month');
    filter.month = req.query.month;
  }
  if (req.query.code) {
    if (!/^[A-Z0-9_-]{1,30}$/i.test(req.query.code)) throw error('Invalid employee code');
    filter.employeeCode = req.query.code.toUpperCase();
  }
  const [items, total] = await Promise.all([
    Request.find(filter).select('employeeCode employeeName department designation workLocation month status createdAt days.businessDate').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 20).limit(20).lean(),
    Request.countDocuments(filter),
  ]);
  res.json({ success: true, data: { items: items.map(({ days, ...item }) => ({ ...item, daysCount: days.length })), total, page, limit: 20 } });
});
const detail = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw error('Invalid request ID');
  const result = await Request.findById(req.params.id).select('-requestKey -__v -reviewedBy').lean();
  if (!result) throw error('Request not found', 404);
  res.json({ success: true, data: result });
});
module.exports = { employee, create, list, detail, validateDays };
