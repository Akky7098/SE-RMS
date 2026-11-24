const { test } = require('node:test');
const assert = require('node:assert/strict');
const service = require('./holiday.service');
const Holiday = require('./holiday.model');
const { creditRecords } = require('./sundayCredit');
const attendance = require('./attendance.service');
const payroll = require('../payroll/payroll.service');
const { Attendance } = require('./attendance.model');
const { Employee } = require('../employee/employee.model');
const employee = { _id: '111111111111111111111111' };
const admin = { _id: employee._id, systemRole: 'SUPER_ADMIN' };
const cursor = data => { const x = { lean: async () => data, select: () => x, sort: () => x }; return x; };
test('holiday validation rejects rollover dates, empty names and unsupported years', () => {
  for (const input of [{ date: '2026-02-30', name: 'x' }, { date: '2026-10-02', name: ' ' }, { date: '1900-01-01', name: 'x' }]) assert.throws(() => service.validate(input));
  assert.deepEqual(service.validate({ date: '2026-10-02', name: ' Gandhi Jayanti ' }), { date: '2026-10-02', name: 'Gandhi Jayanti' });
});
test('ordinary employees cannot write holiday settings; HR writes retain audit identity', async t => {
  t.mock.method(Holiday, 'create', async value => value);
  await assert.rejects(service.create({}, { date: '2026-10-02', name: 'Holiday' }), error => error.statusCode === 403);
  const value = await service.create(admin, { date: '2026-10-02', name: 'Holiday' });
  assert.equal(value.updatedBy, admin._id); assert.equal(value.createdBy, admin._id); assert.equal(value.active, true);
});
test('holiday update detects concurrent edits and never deletes entries', async t => {
  t.mock.method(Holiday, 'findOneAndUpdate', async (query, change) => {
    assert.equal(query.revision, 2); assert.equal(change.$set.active, false); assert.equal(change.$inc.revision, 1); return null;
  });
  await assert.rejects(service.update(admin, employee._id, { date: '2026-10-02', name: 'Holiday', active: false, revision: 2 }), error => error.statusCode === 409);
});
test('holidays create paid credit without punches and overlap with Sunday only once', () => {
  const holidays = [{ date: '2026-10-02', name: 'Holiday' }, { date: '2026-10-04', name: 'Sunday holiday' }];
  const rows = creditRecords([], [employee], '2026-10-01', '2026-10-04', '2026-10-04', holidays);
  assert.equal(rows.length, 2); assert(rows.every(r => r.accountingPresenceStatus === 'PRESENT'));
  assert.equal(rows.find(r => r.businessDate === '2026-10-02').presenceStatus, 'HOLIDAY');
  assert(rows.every(r => r.firstIn.time === null));
  assert.equal(creditRecords([], [employee], '2026-10-01', '2026-10-04', '2026-10-01', holidays).length, 0);
});
test('payroll credits a holiday as present and paid without double counting Sunday', async t => {
  t.mock.method(service, 'activeBetween', async () => [{ date: '2026-10-02', name: 'Holiday' }, { date: '2026-10-04', name: 'Sunday' }]);
  t.mock.method(Attendance, 'find', () => cursor([]));
  const result = await payroll.buildAttendanceSnapshot({ employee, period: { periodStart: '2026-10-01', periodEnd: '2026-10-31', calendarDays: 31 }, policy: { attendanceRules: { holidayPaid: false, presentPaid: false, weekOffPaid: false } } });
  assert.equal(result.presentDays, 5); assert.equal(result.payableDays, 5); assert.equal(result.notMarkedDays, 26);
});
test('biometric rebuild preserves approved HR attendance instead of overwriting it', async t => {
  t.mock.method(Employee, 'findById', () => cursor(employee));
  const approved = { employeeId: employee._id, businessDate: '2026-10-02', presenceStatus: 'PRESENT', regularization: { status: 'APPROVED' } };
  t.mock.method(Attendance, 'findOne', () => Promise.resolve(approved));
  const result = await attendance.rebuildAttendanceDay(employee._id, '2026-10-02');
  assert.equal(result, approved);
});
