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
  const eligible = new Set(records.filter(row =>
    !row.synthetic && !row.noAttendanceRecord &&
    (['PRESENT', 'HALF_DAY'].includes(row.presenceStatus) || row.firstInAt || row.firstIn?.time)
  ).map(row => `${employeeKey(row.employeeId)}:${keyOf(row.businessDate).slice(0, 7)}`));
  const annotate = record => {
    const date = keyOf(record.businessDate), sunday = isSunday(date) || record.presenceStatus === 'WEEK_OFF', holiday = holidayMap.get(date) || (record.presenceStatus === 'HOLIDAY' ? { name: record.holidayName } : null);
    if ((!sunday && !holiday) || (cutoff && date > cutoff)) return record;
    if (!eligible.has(`${employeeKey(record.employeeId)}:${date.slice(0, 7)}`))
      return { ...record, sundayCredit: false, holidayCredit: false, accountingPresenceStatus: record.presenceStatus === 'ON_LEAVE' ? 'ON_LEAVE' : 'NOT_MARKED' };
    return { ...record, ...(sunday ? { sundayCredit: true } : {}), ...(holiday ? { holidayCredit: true, holidayName: holiday.name } : {}), accountingPresenceStatus: 'PRESENT' };
  };
  const credited = records.map(record => {
    const start = record.firstInAt || record.firstIn?.time;
    const end = record.lastOutAt || record.lastOut?.time;
    const minutes = record.totalWorkingMinutes ?? (start && end ? (Date.parse(end) - Date.parse(start)) / 60000 : null);
    const paidDay = annotate(record);
    if (paidDay.sundayCredit || paidDay.holidayCredit) {
      return { ...paidDay, presenceStatus: paidDay.holidayCredit ? 'HOLIDAY' : 'WEEK_OFF',
        nonWorkingDayWorkedMinutes: start && end && Number.isFinite(Number(minutes)) ? Math.max(0, Number(minutes)) : 0 };
    }
    const completed = keyOf(record.businessDate) < cutoff;
    if (start && !['ABSENT', 'ON_LEAVE', 'WEEK_OFF', 'HOLIDAY'].includes(record.presenceStatus) &&
        ((!end && completed) || (end && Number.isFinite(Number(minutes)) && Number(minutes) < 450))) {
      return { ...record, presenceStatus: 'HALF_DAY', accountingPresenceStatus: 'HALF_DAY' };
    }
    return annotate(record);
  });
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
  const index = new Map(credited.map(row => [`${employeeKey(row.employeeId)}:${keyOf(row.businessDate)}`, row]));
  return credited.map(row => {
    if ((!isSunday(row.businessDate) && row.presenceStatus !== 'WEEK_OFF') || (cutoff && keyOf(row.businessDate) >= cutoff)) return row;
    if (row.firstInAt || row.firstIn?.time) return row;
    const adjacent = offset => {
      const date = new Date(`${keyOf(row.businessDate)}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      const key = date.toISOString().slice(0, 10);
      // Only infer missing attendance inside the loaded, completed range.
      if (key < keyOf(from) || key > keyOf(to) || (cutoff && key >= cutoff)) return null;
      const record = index.get(`${employeeKey(row.employeeId)}:${key}`);
      if (!record && !isSunday(key) && !holidayMap.has(key)) return { presenceStatus: 'ABSENT' };
      if (record?.presenceStatus === 'NOT_MARKED' && !record.firstInAt && !record.firstIn?.time) return { presenceStatus: 'ABSENT' };
      return record;
    };
    if ([-1, 1].every(offset => ['ABSENT', 'ON_LEAVE'].includes(adjacent(offset)?.presenceStatus)))
      return { ...row, presenceStatus: 'ABSENT', attendanceState: 'ABSENT', accountingPresenceStatus: 'ABSENT', sundayCredit: false, holidayCredit: false, sandwich: true, synthetic: false, noAttendanceRecord: false };
    return row;
  });
}
module.exports = { isSunday, sundayDates, creditRecords, todayIST };
