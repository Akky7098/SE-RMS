import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { machines, fields, machineRows, dateKey, timeLabel } from './industryData';
import { exportExcel, exportPdf } from './industryExports';
import './Industry40.css';
import { fetchIndustryReadings, sampleRow } from './industryLive';
const statusLabel = status => ({
  running: 'Running',
  stopped: 'Stopped',
  offline: 'Offline',
  unknown: 'Status unavailable'
})[status];
function Status({
  value
}) {
  return <span className={`i40-status ${value}`}><i />{statusLabel(value)}</span>;
}
export default function Industry40Page() {
  const [params, setParams] = useSearchParams();
  const [telemetry, setTelemetry] = useState(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function update() {
      try {
        const data = await fetchIndustryReadings(controller.signal);
        if (controller.signal.aborted) return;
        setTelemetry(data);
        setError('');
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure.response?.data?.message || 'Machine readings unavailable. Check the backend and PLC connection.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          timer = setTimeout(update, 10000);
        }
      }
    }
    update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh]);
  const readings = useMemo(() => {
    if (!telemetry) return [];
    const samples = new Map();
    for (const sample of [...telemetry.history, telemetry.live]) {
      if (sample.timestamp && ['GOOD', 'PARTIAL'].includes(sample.quality)) samples.set(sample.timestamp, sampleRow(sample));
    }
    return [...samples.values()].sort((a, b) => b.time.localeCompare(a.time));
  }, [telemetry]);
  const configuredMachines = machines.map((machine, index) => index === 0
    ? { ...machine, readings, connection: !error && telemetry?.live?.quality === 'GOOD' && Date.now() - Date.parse(telemetry.live.timestamp) < 30000 ? 'Connected' : 'Disconnected' } : machine);
  const selected = configuredMachines.find(machine => machine.id === params.get('machine'));
  const [from, setFrom] = useState(dateKey);
  const [to, setTo] = useState(dateKey);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const invalid = !from || !to || from > to;
  const rows = useMemo(() => selected ? machineRows(selected).filter(row => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(row.time)) >= from && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(row.time)) <= to) : [], [selected, from, to]);
  const visibleMachines = configuredMachines.filter(machine => `${machine.name} ${machine.model} ${machine.area}`.toLowerCase().includes(search.toLowerCase()));
  const navigate = machine => {
    const next = new URLSearchParams(params);
    if (machine) next.set('machine', machine.id);else next.delete('machine');
    setParams(next);
    setPage(1);
  };
  const latest = selected?.id === 'machine-1' && telemetry?.live ? sampleRow(telemetry.live) : null;
  const fresh = !error && latest && Date.now() - Date.parse(latest.time) < 30000;
  const link = fresh && latest.quality === 'GOOD' ? 'Connected' : 'Unavailable / stale';
  return <div className="i40">
    <header className="i40-header">
      <div className="i40-header-main">
        {selected && <button type="button" className="i40-back" onClick={() => navigate(null)} aria-label="Back to all machines"><span aria-hidden="true">←</span><span>Back</span></button>}
        <div className="i40-header-copy"><div className="i40-eyebrow">INDUSTRY 4.0</div>
        <h1>{selected ? selected.name : 'Machines'}</h1>
        <p>{selected ? [selected.model, selected.area].filter((value, index, values) => value && values.indexOf(value) === index).join(" · ") : 'Production floor'}</p></div></div>
      {!selected && <span className="i40-site">◈ Sandeep Edgetech <small>Production floor</small></span>}
    </header>
    <div className="i40-live-bar" role="status">
      <span>{loading ? 'Connecting…' : error ? 'Connection unavailable' : configuredMachines[0].connection}</span>
      <button className="i40-button" onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>Refresh</button>
    </div>
    {telemetry?.recordingError && <p className="i40-error" role="alert">{telemetry.recordingError}</p>}
    {!selected ? <>
      <div className="i40-section-title"><h2>All machines <span className="i40-count">{machines.length}</span></h2><label className="i40-search"><span aria-hidden="true">⌕</span><input aria-label="Search machines" placeholder="Search machine" value={search} onChange={event => setSearch(event.target.value)} /></label></div>
      <section className="i40-machine-grid" aria-label="Machines">{visibleMachines.map(machine => {
          const row = machine.connection === 'Connected' && telemetry?.live ? sampleRow(telemetry.live) : null;
          const connectionTone = machine.connection === 'Connected' ? 'connected' : machine.connection ? 'disconnected' : 'unconfigured';
          return <button className={`i40-machine ${connectionTone}`} key={machine.id} onClick={() => navigate(machine)}>
          <div className="i40-machine-top"><span className="i40-machine-id">{machine.id.replace('machine-', 'MC / 00')}</span><span className={`i40-connection ${connectionTone}`}>{machine.connection || 'Not configured'}</span></div>
          <div className="i40-machine-area">{machine.area}</div>
          <h2>{machine.name}</h2><p>{machine.model}</p>
          <div className="i40-card-readings"><div><span>Actual pieces</span><strong>{row?.pieces ?? '—'}<small> pcs</small></strong></div><div><span>Blade speed</span><strong>{row?.speed ?? '—'}<small> m/min</small></strong></div></div>
          <div className="i40-machine-bottom"><span>{row ? `Updated ${timeLabel(row.time)}` : machine.connection ? 'Live readings unavailable' : 'Setup pending'}</span><strong>Open register →</strong></div>
        </button>;
        })}</section>
      {!visibleMachines.length && <div className="i40-empty"><h3>No matching machines</h3><p>Try a different name or status.</p></div>}
    </> : <>
      <div className="i40-machine-context"><Status value={selected.status} /><span>PLC link: {selected.id === 'machine-1' ? link : 'Not configured'}</span><span>Latest sample: {latest ? `${timeLabel(latest.time)} IST` : 'No data'}</span></div>
      <section className="i40-summary detail" aria-label="Machine summary">{[['Actual pieces', latest?.pieces, 'pieces', 'teal'], ['Set pieces', latest?.target, 'pieces', 'navy'], ['Blade speed', latest?.speed, 'm/min', 'orange'], ['Set cut length', latest?.cutLength, 'Reported', 'purple'], ['Read quality', latest ? (fresh ? latest.quality : 'STALE') : '—', 'Current read', 'slate']].map(([label, value, unit, tone]) => <article className={`i40-metric ${tone}`} key={label}><span>{label}</span><strong>{value ?? '—'}</strong><small>{unit}</small></article>)}</section>
      <section className="i40-register">
        <div className="i40-register-heading"><div><h2>Machine register <small>IST</small></h2></div><span className="i40-count">{rows.length} samples</span></div>
        <div className="i40-toolbar"><label>From date<input type="date" value={from} onChange={e => {
              setFrom(e.target.value);
              setPage(1);
            }} /></label><label>To date<input type="date" value={to} min={from} onChange={e => {
              setTo(e.target.value);
              setPage(1);
            }} /></label><button className="i40-button" onClick={() => {
            setFrom(dateKey());
            setTo(dateKey());
            setPage(1);
          }}>Today</button><div className="i40-export"><button disabled={invalid || !rows.length} onClick={() => exportExcel(rows, selected)}>↓ Excel</button><button disabled={invalid || !rows.length} onClick={() => exportPdf(rows, selected)}>↓ PDF</button></div></div>
        {invalid && <p className="i40-error" role="alert">Choose a valid date range. The end date must be on or after the start date.</p>}
        <div className="i40-table-wrap" tabIndex="0" role="region" aria-label="Machine readings, scroll horizontally for all fields"><table><caption className="i40-sr">{selected.name} readings</caption><thead><tr><th>Sample time <small>IST</small></th><th>State</th><th>Quality</th>{fields.map(([key, label, address, unit]) => <th key={key}>{label}<small>{address} · {unit}</small></th>)}</tr></thead><tbody>{!invalid && rows.slice((page - 1) * 50, page * 50).map(row => <tr key={row.id} title={row.raw?.join(" | ")}><th scope="row">{timeLabel(row.time)}</th><td><Status value={row.status} /></td><td><span className={`i40-quality ${row.quality.toLowerCase()}`}>● {row.quality}</span></td>{fields.map(([key]) => <td key={key}>{row[key] ?? '—'}</td>)}</tr>)}</tbody></table></div>
        {(!rows.length || invalid) && <div className="i40-empty"><h3>{selected.status === 'offline' ? 'No readings connected' : 'No samples for this range'}</h3><p>{selected.status === 'offline' ? 'No recorded readings are available for this machine.' : 'No recorded readings are available for the selected dates.'}</p></div>}
        <footer className="i40-register-footer"><span>{rows.length ? `${(page - 1) * 50 + 1}–${Math.min(page * 50, rows.length)} of ${rows.length}` : '0 samples'} · 50 per page</span><div><button disabled={page === 1} onClick={() => setPage(p => p - 1)}>← Previous</button><span>Page {page}</span><button disabled={page * 50 >= rows.length} onClick={() => setPage(p => p + 1)}>Next →</button></div></footer>
      </section>
    </>}
  </div>;
}
