const keyOf = value => String(value || '').slice(0, 10);
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const isSunday = value => /^\d{4}-\d{2}-\d{2}$/.test(keyOf(value)) && new Date(`${keyOf(value)}T00:00:00Z`).getUTCDay() === 0;
const employeeKey = value => String(value?._id || value || '');
function sundayDates(from, to, cutoff = todayIST()) {
  const start = keyOf(from), end = cutoff ? [keyOf(to), cutoff].sort()[0] : keyOf(to);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) return [];
  const date = new Date(`${start}T00:00:00Z`), result = [];
  if ((Date.parse(end) - date.getTime()) / 86400000 > 3660) throw Object.assign(Error('Attendance range exceeds ten years'), { statusCode: 400 });
  date.setUTCDate(date.getUTCDate() + (7 - date.getUTCDay()) % 7);
  for (; date.toISOString().slice(0, 10) <= end; date.setUTCDate(date.getUTCDate() + 7)) result.push(date.toISOString().slice(0, 10));
  return result;
}
function creditRecords(records, employees, from, to, cutoff = todayIST(), holidays = []) {
  const holidayMap = new Map(holidays.filter(day => day.active !== false).map(day => [day.date, day]));
  const annotate = record => {
    const date = keyOf(record.businessDate), sunday = isSunday(date), holiday = holidayMap.get(date);
    if ((!sunday && !holiday) || (cutoff && date > cutoff)) return record;
    return { ...record, ...(sunday ? { sundayCredit: true } : {}), ...(holiday ? { holidayCredit: true, holidayName: holiday.name } : {}), accountingPresenceStatus: 'PRESENT' };
  };
  const credited = records.map(annotate);
  const seen = new Set(credited.map(row => `${employeeKey(row.employeeId)}:${keyOf(row.businessDate)}`));
  const dates = new Set([...sundayDates(from, to, cutoff), ...[...holidayMap.keys()].filter(date => date >= from && date <= to && (!cutoff || date <= cutoff))]);
  for (const employee of employees) for (const date of dates) {
    const id = employeeKey(employee._id), key = `${id}:${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const sunday = isSunday(date);
    const status = sunday ? 'WEEK_OFF' : 'HOLIDAY';
    credited.push(annotate({ _id: `CREDIT:${date}:${id}`, employeeId: employee._id, userId: employee.user || null,
      employeeCode: employee.employeeCode || '', employeeName: employee.fullName || '', departmentId: employee.department || null,
      businessDate: date, presenceStatus: status, attendanceState: status,
      accountingPresenceStatus: 'PRESENT', synthetic: true, noAttendanceRecord: true,
      totalWorkingMinutes: 0, overtimeMinutes: 0, firstIn: { time: null }, lastOut: { time: null } }));
  }
  return credited;
}
module.exports = { isSunday, sundayDates, creditRecords, todayIST };
