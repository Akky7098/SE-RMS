import React, { useEffect, useMemo, useState } from 'react';
import { loadAttendanceRange } from '../app/attendanceAppData';
import { formatTime, isSundayCredit, monthRange, todayKey } from '../utils/attendanceHelpers';
import { historyLabels, webHistoryStatus } from '../utils/webHistory';

export default function AttendanceHistoryWeb({ Calendar, refreshing = false, employeeName = '', onRegularize }) {
  const [today, setToday] = useState(todayKey);
  useEffect(() => { const timer = window.setInterval(() => setToday(todayKey()), 60000); return () => window.clearInterval(timer); }, []);
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState('');
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState({ records: [], loading: true, error: '' });
  useEffect(() => {
    let active = true;
    setData(previous => ({ ...previous, loading: true, error: '' }));
    loadAttendanceRange(monthRange(`${month}-01`), true)
      .then(result => active && setData({ records: result.records, loading: false, error: '' }))
      .catch(error => active && setData({ records: [], loading: false, error: error?.response?.data?.message || error.message || 'Attendance could not be loaded.' }));
    return () => { active = false; };
  }, [month, refreshing, retry]);
  const changeMonth = value => { setMonth(value); setSelectedDate(''); };
  const entries = useMemo(() => {
    const indexed = new Map(data.records.map(record => [String(record.businessDate || record.date).slice(0, 10), record]));
    const bounds = monthRange(`${month}-01`);
    const count = Number(bounds.to.slice(-2));
    return Array.from({ length: count }, (_, index) => {
      const date = `${month}-${String(index + 1).padStart(2, '0')}`;
      const record = indexed.get(date);
      return { date, record, status: webHistoryStatus(record, date, today), credited: isSundayCredit(record, date, today) };
    }).filter(entry => entry.date <= today).reverse();
  }, [data.records, month, today]);
  const visibleDate = selectedDate || entries[0]?.date || `${month}-01`;
  const record = data.records.find(item => String(item.businessDate || item.date).slice(0, 10) === visibleDate);
  const status = webHistoryStatus(record, visibleDate, today);
  const dateLabel = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${visibleDate}T00:00:00Z`));
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${visibleDate}T00:00:00Z`));
  const minutes = Math.round(Number(record?.totalWorkingMinutes || 0));
  const worked = minutes > 0 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m` : '—';
  const name = record?.employeeName || employeeName || 'My attendance';
  const initials = name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const pickDate = date => setSelectedDate(date);
  return <section className="se-att-history-web se-att-history-workspace" aria-label="Personal attendance history">
    <section className="se-ahw-details" aria-label="Selected day attendance">
      <header className="se-ahw-details-head"><div><span>PERSONAL ATTENDANCE</span><h2>Attendance details</h2></div><button type="button" aria-label="Refresh history" onClick={() => setRetry(value => value + 1)} disabled={data.loading}>↻</button></header>
      <div className="se-ahw-detail-body">
        <div className="se-ahw-date"><div><span>{weekday}</span><h3>{dateLabel}</h3></div><label><span className="se-ahw-sr">Select attendance date</span><input aria-label="History date" type="date" min={`${month}-01`} max={monthRange(`${month}-01`).to} value={visibleDate} onChange={event => event.target.value && pickDate(event.target.value)} /></label></div>
        {data.loading ? <p role="status">Loading attendance…</p> : data.error ? <div className="se-ahw-error" role="alert"><strong>History unavailable</strong><p>{data.error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Retry history</button></div> : <>
          <div className="se-ahw-person"><div className="se-ahw-avatar">{initials}</div><div><strong>{name}</strong><span>{record?.employeeCode || 'Personal record'}</span></div><span className={`se-ahw-status ${status.toLowerCase().replaceAll('_', '-')}`}>{historyLabels[status] || status}</span></div>
          <div className="se-ahw-times"><article><span>CHECK IN</span><strong>{formatTime(record?.firstInAt || record?.firstIn?.time)}</strong></article><span className="se-ahw-time-arrow">→</span><article><span>CHECK OUT</span><strong>{formatTime(record?.lastOutAt || record?.lastOut?.time)}</strong></article></div>
          <dl className="se-ahw-facts"><div><dt>Worked</dt><dd>{worked}</dd></div><div><dt>Work mode</dt><dd>{({ OFFICE: 'Office', WFH: 'Work from home', FIELD_VISIT: 'Field visit', ON_DUTY: 'On duty' })[record?.workMode] || '—'}</dd></div><div><dt>Shift</dt><dd>{record?.shiftName || record?.shiftCode || '—'}</dd></div><div><dt>Location</dt><dd>{record?.officeName || record?.workLocation || '—'}</dd></div><div><dt>Present credit</dt><dd>{record?.holidayCredit ? '1 day · Holiday' : isSundayCredit(record, visibleDate, today) ? '1 day · Sunday' : ['PRESENT', 'NO_CHECKOUT'].includes(status) ? '1 day' : status === 'HALF_DAY' ? '½ day' : '—'}</dd></div></dl>
          <div className={`se-ahw-day-note ${status.toLowerCase()}`}>{status === 'ABSENT' ? 'No attendance recorded. Absent until an approved correction is applied.' : status === 'UPCOMING' ? 'Upcoming date · attendance is not due yet.' : status === 'WEEK_OFF' ? 'Sunday / weekly off. Eligible Sundays count in Present totals.' : status === 'NO_CHECKOUT' ? 'Check-in recorded · checkout is missing.' : 'Attendance recorded for this date.'}</div>
          {onRegularize && /^[a-f\d]{24}$/i.test(record?._id || '') && record?.regularization?.status !== 'PENDING' && visibleDate <= today && <button type="button" className="se-att-btn" onClick={() => onRegularize(record)}>Request regularization</button>}
          {status === 'ABSENT' && <a className="se-ahw-action" href={`/dashboard?app=people&page=leave&applyLeave=${visibleDate}`}>Apply leave</a>}
        </>}
      </div>
    </section>
    <div className="se-ahw-calendar-side">{data.error ? null : <Calendar month={month} onMonthChange={changeMonth} records={data.records} suppliedRecords externalLoading={data.loading}
      selectedDate={visibleDate} onDaySelect={pickDate} inlineDetails />}</div>
  </section>;
}
