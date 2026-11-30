// Approved management payroll exemption; this does not create attendance punches.
const FULL_MONTH_CODES = new Set([
  'SE1031', 'SE1073', 'SE1169', 'SE1170', 'SE1171', 'SE1208', 'SE1279',
  'SF1003', 'SF1004', 'SI1003', 'SE1095', 'SE1037', 'SE1036', 'SE1082',
  'SE1172', 'SE1377', 'SE1241', 'SE1197', 'SE1219'
]);
const businessDate = value => {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw Error('Invalid joining or exit date for full-month payroll');
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
};
function applyFullMonth(employee, period, snapshot) {
  if (!FULL_MONTH_CODES.has(String(employee.employeeCode || '').trim().toUpperCase())) return snapshot;
  const joined = businessDate(employee.joiningDate);
  const exited = businessDate(employee.exitDate);
  const start = joined && joined > period.periodStart ? joined : period.periodStart;
  const end = exited && exited < period.periodEnd ? exited : period.periodEnd;
  const payableDays = start > end ? 0 : Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
  return {
    ...snapshot,
    payrollAttendanceBasis: 'FULL_MONTH',
    attendancePayableDays: snapshot.payableDays,
    payableDays,
    lopDays: Math.max(0, period.calendarDays - payableDays),
    // Fixed management salary is not increased by incidental extra punches.
    approvedOvertimeMinutes: 0
  };
}
module.exports = { FULL_MONTH_CODES, applyFullMonth };
