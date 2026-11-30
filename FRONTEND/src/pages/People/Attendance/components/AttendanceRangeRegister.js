import React, {useEffect, useMemo, useRef, useState} from 'react';
import {checkInOf, checkOutOf, dateOf, personKey, countsAsPresent} from '../app/attendanceAppData';
import {formatDate, formatTime, initials, normalizedMode, attendanceSource, todayKey} from '../utils/attendanceHelpers';
import {webHistoryStatus, historyLabels} from '../utils/webHistory';
import './AttendanceRangeRegister.css';

export function registerDates(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) return [];
  const start = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || (end-start)/86400000 > 365) return [];
  const dates=[];
  for (; start <= end; start.setUTCDate(start.getUTCDate()+1)) dates.push(start.toISOString().slice(0,10));
  return dates;
}
export function groupRegister(records, dates) {
  const allowed=new Set(dates), people=new Map();
  records.forEach(record=>{
    if (!allowed.has(dateOf(record))) return;
    const key=personKey(record);
    if (!people.has(key)) people.set(key,{key,employee:record,days:new Map()});
    const row=people.get(key), previous=row.days.get(dateOf(record));
    if (!previous || ((!record.synthetic && !record.noAttendanceRecord) && (previous.synthetic || previous.noAttendanceRecord))) row.days.set(dateOf(record),record);
  });
  return [...people.values()].sort((a,b)=>(a.employee.employeeName || a.employee.employeeCode || '').localeCompare(b.employee.employeeName || b.employee.employeeCode || ''));
}
// A scoped daily roster also supplies employees with no punches anywhere in the range.
export function withRegisterRoster(records, roster, date) {
  const known = new Set(records.map(personKey));
  return [...records, ...roster.filter(employee => {
    const key=personKey(employee);
    if (known.has(key)) return false;
    known.add(key);return true;
  }).map(employee => ({
    employeeId:employee.employeeId, employeeName:employee.employeeName,
    employeeCode:employee.employeeCode, biometricCode:employee.biometricCode,
    attendanceDeviceId:employee.attendanceDeviceId, deviceCode:employee.deviceCode,
    departmentId:employee.departmentId, departmentName:employee.departmentName,
    officeId:employee.officeId, officeName:employee.officeName, workLocation:employee.workLocation,
    businessDate:date, presenceStatus:'NOT_MARKED', synthetic:true, noAttendanceRecord:true,
  }))];
}
const weekday=date=>new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(new Date(`${date}T00:00:00Z`));
const dayTitle=date=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${date}T00:00:00Z`));
function checkout(record) {
  const end=checkOutOf(record), start=checkInOf(record);
  return start && end && new Date(end)-new Date(start)>=120000 ? end : null;
}
export default function AttendanceRangeRegister({records=[],from,to,loading=false,status='',workMode='',source='',onOpen,today=todayKey()}) {
  const viewport=useRef(null), [page,setPage]=useState(1);
  const dates=useMemo(()=>registerDates(from,to),[from,to]);
  const people=useMemo(()=>groupRegister(records,dates).filter(row=>[...row.days.values()].some(record=>
    (!status || (status==='PRESENT' ? countsAsPresent(record,dateOf(record),today) : status==='ABSENT' ? !countsAsPresent(record,dateOf(record),today) && webHistoryStatus(record,dateOf(record),today)==='ABSENT' : record.presenceStatus===status)) &&
    (!workMode || normalizedMode(record)===workMode) && (!source || attendanceSource(record)===source)
  )),[records,dates,status,workMode,source,today]);
  useEffect(()=>{setPage(1);if(viewport.current)viewport.current.scrollLeft=0;},[from,to,status,workMode,source,records]);
  const pages=Math.max(1,Math.ceil(people.length/50)), current=Math.min(page,pages);
  const move=direction=>viewport.current?.scrollBy({left:direction*7*142,behavior:'smooth'});
  return <section className="se-month-register" aria-label="Attendance date register">
    <header className="se-month-register__heading">
      <div><span className="se-month-register__eyebrow">WORKFORCE · DATE REGISTER</span><h2>{from && to ? `${formatDate(from)} — ${formatDate(to)}` : 'Select an attendance range'}</h2><p>{people.length} employees <span>·</span> {dates.length} days</p></div>
      <div className="se-month-register__navigation"><button type="button" onClick={()=>move(-1)} aria-label="Scroll dates left">←</button><span>Browse dates</span><button type="button" onClick={()=>move(1)} aria-label="Scroll dates right">→</button></div>
    </header>
    <div className="se-month-register__legend">{[['PRESENT','Present'],['ABSENT','Absent'],['ON_LEAVE','Leave'],['HALF_DAY','Half day'],['NO_CHECKOUT','No checkout'],['WEEK_OFF','Sunday / Week off'],['HOLIDAY','Holiday'],['UPCOMING','Upcoming']].map(([key,label])=><span key={key}><i className={`se-month-register__dot is-${key.toLowerCase()}`}/>{label}</span>)}</div>
    {loading ? <div className="se-month-register__empty" role="status">Loading attendance register…</div> : !dates.length ? <div className="se-month-register__empty">Choose a valid range of up to 366 days.</div> : !people.length ? <div className="se-month-register__empty">No employees match this range and filters.</div> : <>
      <div className="se-month-register__viewport" ref={viewport} tabIndex={0} role="region" aria-label="Scrollable employee attendance dates">
        <table><caption className="se-month-register__sr">Attendance from {from} to {to}. One row per employee; each date includes status, check-in and check-out.</caption>
          <thead><tr><th className="se-month-register__identity" scope="col">Employee <small>{people.length} in this register</small></th>{dates.map(date=><th key={date} scope="col" className={date===today?'is-today':''}><span>{dayTitle(date)}</span><small>{weekday(date)}{date===today?' · Today':''}</small></th>)}</tr></thead>
          <tbody>{people.slice((current-1)*50,current*50).map(({key,employee,days})=>{
            const present=dates.filter(date=>countsAsPresent(days.get(date),date,today)).length;
            return <tr key={key}><th scope="row" className="se-month-register__identity"><div className="se-month-register__person"><span className="se-month-register__avatar" aria-hidden="true">{initials(employee.employeeName || employee.employeeCode)}</span><div><strong>{employee.employeeName || employee.employeeCode || 'Biometric employee'}</strong><small>{employee.employeeCode || employee.biometricCode}</small><em>{present} present days</em></div></div></th>{dates.map(date=>{
              const record=days.get(date), state=webHistoryStatus(record,date,today), label=historyLabels[state] || 'Not marked';
              const content=<><span className="se-month-register__status"><i/>{label}</span><span className="se-month-register__times"><span><small>IN</small><b>{formatTime(checkInOf(record))}</b></span><span><small>OUT</small><b>{formatTime(checkout(record))}</b></span></span></>;
              const canOpen=record && !record.synthetic && !record.noAttendanceRecord && onOpen;
              return <td key={date} className={date===today?'is-today':''}>{canOpen?<button type="button" className={`se-month-register__cell is-${state.toLowerCase()}`} aria-label={`${employee.employeeName || employee.employeeCode}, ${date}, ${label}`} onClick={()=>onOpen(record)}>{content}</button>:<div className={`se-month-register__cell is-${state.toLowerCase()}`}>{content}</div>}</td>;
            })}</tr>;
          })}</tbody>
        </table>
      </div>
      <footer className="se-month-register__footer"><span>Showing {(current-1)*50+1}–{Math.min(current*50,people.length)} of {people.length} employees</span><div><button type="button" disabled={current===1} onClick={()=>setPage(current-1)}>← Previous</button><span>{current} / {pages}</span><button type="button" disabled={current===pages} onClick={()=>setPage(current+1)}>Next →</button></div></footer>
    </>}
  </section>;
}
