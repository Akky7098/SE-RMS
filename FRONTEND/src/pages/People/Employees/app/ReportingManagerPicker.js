import React, { useEffect, useRef, useState } from 'react';
import './ReportingManagerPicker.css';

const id = item => String(item?._id || item?.id || '');
export default function ReportingManagerPicker({ options, selected, value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const root = useRef(null);
  const input = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    const close = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  const current = options.find(item => id(item) === String(value)) || selected;
  const filtered = options.filter(item => `${item.fullName} ${item.employeeCode} ${item.designation} ${item.departmentName || item.department?.name || ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const choose = next => { onChange(next); setOpen(false); setSearch(''); trigger.current?.focus(); };
  return <div className="se-manager-picker" ref={root} onKeyDown={event => {
    if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
  }}>
    <span className="se-manager-label">Reporting manager</span>
    <button type="button" className="se-manager-trigger" ref={trigger} disabled={disabled} aria-expanded={open} onClick={() => { setSearch(''); setOpen(!open); }}>
      <span>{current?.fullName || (value ? 'Current manager' : 'Select reporting manager')}</span><span aria-hidden="true">⌄</span>
    </button>
    {open && !disabled && <div className="se-manager-panel">
      <input ref={input} type="search" aria-label="Search reporting managers" placeholder="Search name or employee ID" value={search} onChange={event => setSearch(event.target.value)} />
      <div className="se-manager-options">
        <button type="button" onClick={() => choose('')}>No manager assigned</button>
        {filtered.map(item => <button type="button" key={id(item)} className={id(item) === String(value) ? 'selected' : ''} onClick={() => choose(id(item))}>
          <strong>{item.fullName}</strong><small>{[item.employeeCode, item.designation, item.departmentName || item.department?.name].filter(Boolean).join(' · ')}</small>
        </button>)}
        {!filtered.length && <p>No matching managers</p>}
      </div>
    </div>}
  </div>;
}
