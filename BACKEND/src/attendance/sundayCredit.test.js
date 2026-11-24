const { test } = require('node:test');
const assert = require('node:assert/strict');
const { creditRecords, sundayDates, isSunday } = require('./sundayCredit');
const payroll = require('../payroll/payroll.service');
const attendance = require('./attendance.service');
const { Attendance } = require('./attendance.model');
const { Employee } = require('../employee/employee.model');
require('node:test').beforeEach(t => { t.mock.method(require('./holiday.service'), 'activeBetween', async () => []); });
const employee = { _id: '111111111111111111111111', fullName: 'Employee A', employeeCode: 'A' };
const period = { periodStart: '2026-10-01', periodEnd: '2026-10-31', calendarDays: 31 };
const cursor = rows => { const result = { sort: () => result, select: () => result, skip: () => result, limit: () => result, lean: async () => rows }; return result; };

test('every employee receives missing Sunday credits without inventing punches or changing recorded colours', () => {
  const original = { employeeId: employee._id, businessDate: '2026-10-04', presenceStatus: 'ABSENT' };
  const rows = creditRecords([original], [employee, { _id: 'other' }], period.periodStart, period.periodEnd, '2026-10-31');
  assert.equal(rows.filter(row => row.accountingPresenceStatus === 'PRESENT').length, 8);
  assert.equal(rows[0].presenceStatus, 'ABSENT');
  assert.equal(original.sundayCredit, undefined, 'Do not mutate stored attendance');
  assert.equal(rows.filter(row => row.employeeId === employee._id && row.businessDate === '2026-10-04').length, 1);
  for (const row of rows.slice(1)) { assert.equal(row.presenceStatus, 'WEEK_OFF'); assert.equal(row.firstIn.time, null); assert.equal(row.totalWorkingMinutes, 0); }
});

test('attendance credit excludes future Sundays and handles month boundaries', () => {
  assert.deepEqual(sundayDates('2026-10-01', '2026-10-31', '2026-10-16'), ['2026-10-04', '2026-10-11']);
  assert.deepEqual(sundayDates('2026-11-01', '2026-11-30', null), ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29']);
  assert(isSunday('2026-11-01')); assert(!isSunday('2026-11-02'));
});

test('payroll credits Sundays without records as present and payable, not loss of pay', async t => {
  t.mock.method(Attendance, 'find', () => cursor([]));
  const result = await payroll.buildAttendanceSnapshot({ employee, period, policy: {} });
  assert.equal(result.presentDays, 4);
  assert.equal(result.payableDays, 4);
  assert.equal(result.notMarkedDays, 27);
  assert.equal(result.lopDays, 27);
  assert.equal(result.totalWorkingMinutes, 0);
});

test('Sunday present, leave, absent and week-off records count once and cannot be made unpaid by week-off policy', async t => {
  const statuses = ['PRESENT', 'ON_LEAVE', 'ABSENT', 'WEEK_OFF'];
  const dates = ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'];
  t.mock.method(Attendance, 'find', () => cursor(statuses.map((presenceStatus, i) => ({ businessDate: dates[i], presenceStatus }))));
  const result = await payroll.buildAttendanceSnapshot({ employee, period, policy: { attendanceRules: { weekOffPaid: false, presentPaid: false, approvedLeavePaid: false } } });
  assert.equal(result.presentDays, 4); assert.equal(result.payableDays, 4);
  assert.equal(result.absentDays, 0); assert.equal(result.leaveDays, 0); assert.equal(result.weekOffDays, 0);
  assert.equal(result.notMarkedDays, 27);
});

test('weekday half-days, absences, actual hours and overtime retain their payroll treatment', async t => {
  t.mock.method(Attendance, 'find', () => cursor([
    { businessDate: '2026-10-01', presenceStatus: 'PRESENT', totalWorkingMinutes: 480, overtimeMinutes: 30 },
    { businessDate: '2026-10-02', presenceStatus: 'HALF_DAY', totalWorkingMinutes: 240 },
    { businessDate: '2026-10-03', presenceStatus: 'ABSENT' },
  ]));
  const result = await payroll.buildAttendanceSnapshot({ employee, period, policy: {} });
  assert.equal(result.presentDays, 5); assert.equal(result.halfDays, 1); assert.equal(result.absentDays, 1);
  assert.equal(result.payableDays, 5.5); assert.equal(result.totalWorkingMinutes, 720); assert.equal(result.detectedOvertimeMinutes, 30);
});

test('monthly summary includes employees with no records and keeps the authorized employee scope', async t => {
  t.mock.method(Employee, 'findOne', () => cursor(employee));
  t.mock.method(Attendance, 'find', () => cursor([]));
  t.mock.method(Employee, 'find', query => {
    assert.deepEqual(query.$and[0], { _id: employee._id });
    return cursor([employee]);
  });
  const result = await attendance.getMonthlySummary({ actorUserId: employee._id, access: { type: 'SELF' }, from: period.periodStart, to: period.periodEnd });
  assert.equal(result.length, 1); assert.equal(result[0].present, 4); assert.equal(result[0].absent, 0);
});

test('monthly attendance API returns Sunday credits for every authorized employee without attendance records', async t => {
  t.mock.method(Employee, 'findOne', () => cursor(employee));
  t.mock.method(Attendance, 'find', () => cursor([]));
  t.mock.method(Attendance, 'countDocuments', async () => 0);
  t.mock.method(Employee, 'find', query => {
    assert.deepEqual(query.$and[0], {});
    return cursor([employee, { _id: '222222222222222222222222', fullName: 'Employee B' }]);
  });
  const result = await attendance.getAttendance({ actorUserId: employee._id, access: { type: 'ALL' }, from: period.periodStart, to: period.periodEnd });
  assert.equal(result.items.length, 8);
  assert(result.items.every(row => row.accountingPresenceStatus === 'PRESENT' && row.presenceStatus === 'WEEK_OFF'));
  assert.equal(new Set(result.items.map(row => String(row.employeeId))).size, 2);
});

test('explicit employee filter cannot widen personal Sunday credit scope', async t => {
  t.mock.method(Employee, 'findOne', () => cursor(employee));
  t.mock.method(Attendance, 'find', () => cursor([]));
  t.mock.method(Attendance, 'countDocuments', async () => 0);
  t.mock.method(Employee, 'find', query => {
    assert.equal(query.$and[0]._id, employee._id);
    assert.deepEqual(query.$and[0].$and, [{ _id: '222222222222222222222222' }]);
    return cursor([]);
  });
  const result = await attendance.getAttendance({ actorUserId: employee._id, access: { type: 'SELF' }, employeeId: '222222222222222222222222', from: period.periodStart, to: period.periodEnd });
  assert.equal(result.items.length, 0);
});

test('month pagination counts all stored rows rather than one page plus virtual Sunday credits', async t => {
  t.mock.method(Employee, 'findOne', () => cursor(employee));
  t.mock.method(Attendance, 'find', () => cursor([{_id:'attendance',employeeId:employee._id,businessDate:'2026-10-31',presenceStatus:'PRESENT'}]));
  t.mock.method(Attendance, 'countDocuments', async () => 1501);
  t.mock.method(Employee, 'find', () => cursor([employee]));
  const result=await attendance.getAttendance({actorUserId:employee._id,access:{type:'ALL'},from:period.periodStart,to:period.periodEnd,limit:500});
  assert.equal(result.pagination.pages,4);
  assert.equal(result.pagination.total,1501);
  assert.equal(result.pagination.returned,result.items.length);
});
