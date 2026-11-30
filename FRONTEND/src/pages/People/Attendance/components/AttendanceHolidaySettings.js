import React, { useEffect, useState } from 'react';
import { getAttendanceHolidays, createAttendanceHoliday, updateAttendanceHoliday } from '../../../../services/attendanceHolidayService';
import { todayKey } from '../utils/attendanceHelpers';
import './AttendanceHolidaySettings.css';
export default function AttendanceHolidaySettings({ onBack }) {
  const [year, setYear] = useState(() => Number(todayKey().slice(0, 4)));
  const [items, setItems] = useState([]), [manager, setManager] = useState(false), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [version, setVersion] = useState(0);
  const [draft, setDraft] = useState({ date: '', name: '' });
  useEffect(() => { let active = true; setLoading(true); setError(''); setItems([]);
    getAttendanceHolidays(year).then(data => { if (active) { setItems(data.items); setManager(data.canManage); } })
      .catch(e => active && setError(e.response?.data?.message || e.message)).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [year, version]);
  const save = async event => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (draft._id) await updateAttendanceHoliday(draft._id, draft); else await createAttendanceHoliday(draft);
      setYear(Number(draft.date.slice(0, 4))); setDraft({ date: '', name: '' }); setVersion(value => value + 1); setNotice('Holiday saved. Attendance and payroll totals use paid Present credit for this date.');
    } catch (e) { setError(e.response?.data?.message || e.message); } finally { setBusy(false); }
  };
  const toggle = async item => {
    setBusy(true); setError(''); setNotice('');
    try { await updateAttendanceHoliday(item._id, { date: item.date, name: item.name, revision: item.revision, active: !item.active }); setVersion(value => value + 1); setNotice(item.active ? 'Holiday deactivated.' : 'Holiday restored.'); }
    catch (e) { setError(e.response?.data?.message || e.message); } finally { setBusy(false); }
  };
  return <section className="se-att-holidays" aria-label="Attendance holiday settings">
    <header><div><button type="button" onClick={onBack}>← Attendance</button><h2>Holiday calendar</h2><p>HR settings · Paid attendance days</p></div><label>Year<select aria-label="Holiday year" value={year} onChange={event => setYear(Number(event.target.value))}>{Array.from({ length: 7 }, (_, i) => Number(todayKey().slice(0, 4)) - 3 + i).map(value => <option key={value}>{value}</option>)}</select></label></header>
    {error && <p role="alert" className="se-att-holiday-error">{error}</p>}{notice && <p role="status" className="se-att-holiday-notice">{notice}</p>}
    {loading ? <p role="status">Loading holidays…</p> : <>
      {manager && <form onSubmit={save}><label>Holiday date<input aria-label="Holiday date" type="date" min="2000-01-01" max="2100-12-31" required value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} /></label><label>Holiday name<input aria-label="Holiday name" required maxLength={120} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label><button type="submit" disabled={busy}>{draft._id ? 'Save changes' : 'Add holiday'}</button>{draft._id && <button type="button" onClick={() => setDraft({ date: '', name: '' })}>Cancel edit</button>}</form>}
      <div className="se-att-holiday-table"><table><thead><tr><th>Date</th><th>Day</th><th>Holiday</th><th>Status</th>{manager && <th>Actions</th>}</tr></thead><tbody>{items.length ? items.map(item => <tr key={item._id}><td>{item.date}</td><td>{new Date(`${item.date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })}</td><td>{item.name}</td><td>{item.active ? 'Active · Paid present' : 'Inactive'}</td>{manager && <td><button type="button" disabled={busy} onClick={() => setDraft(item)}>Edit</button><button type="button" disabled={busy} onClick={() => toggle(item)}>{item.active ? 'Deactivate' : 'Restore'}</button></td>}</tr>) : <tr><td colSpan={manager ? 5 : 4}>No holidays added for {year}.</td></tr>}</tbody></table></div>
      <p className="se-att-holiday-footnote">Active holidays count once as paid Present, even without punches. Existing punch records and approved corrections are retained. Previously generated payroll requires its normal draft regeneration; finalized payroll is not changed.</p>
    </>}
  </section>;
}
