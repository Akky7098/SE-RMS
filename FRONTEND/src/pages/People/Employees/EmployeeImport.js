import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../services/api';
import { getEmployeeMeta } from '../../../services/employeeService';
import EmployeeOverlay from './app/EmployeeOverlay';
import './EmployeeImport.css';

const employeeLabels = { employeeCode: 'Employee ID *', fullName: 'Full name *', biometricCode: 'Biometric ID', officialEmail: 'Official email', personalEmail: 'Personal email', mobileNumber: 'Mobile number', companyCode: 'Company code', orgUnitCode: 'Organisation unit *', department: 'Department', reportsTo: 'Reporting manager ID / code', designation: 'Designation *', employmentType: 'Employment type', joiningDate: 'Joining date', workLocation: 'Work location', status: 'Employee status' };
const aliases = { employeeCode: ['employeeid', 'employeecode', 'empid', 'empcode'], fullName: ['fullname', 'employeename', 'name'], biometricCode: ['biometricid', 'biometriccode'], orgUnitCode: ['organisationunit', 'organizationunit', 'orgunitcode'], mobileNumber: ['mobile', 'mobilenumber', 'phone'], joiningDate: ['joiningdate', 'dateofjoining', 'doj'] };
const normal = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');

export default function EmployeeImport({ onClose, onImported, bankOnly = false }) {
  const labels = bankOnly ? {
    employeeCode: 'Employee ID *', accountHolderName: 'Account holder name *',
    bankName: 'Bank name *', branch: 'Branch', accountNumber: 'Account number *', ifscCode: 'IFSC code *',
  } : employeeLabels;
  const [file, setFile] = useState(null);
  const [columns, setColumns] = useState([]);
  const [mapping, setMapping] = useState({});
  const [defaults, setDefaults] = useState({});
  const [meta, setMeta] = useState({});
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = async (mode, selected = file, map = mapping, fallback = defaults) => {
    const body = new FormData();
    body.append('file', selected);
    body.append('mode', mode);
    body.append('mapping', JSON.stringify(map));
    body.append('defaults', JSON.stringify(fallback));
    return (await api.post(bankOnly ? '/employees/import-bank' : '/employees/import', body, { headers: { 'Content-Type': 'multipart/form-data' } })).data.data;
  };
  const choose = async event => {
    const selected = event.target.files?.[0];
    setReport(null); setColumns([]); setError(''); setFile(selected || null);
    if (!selected) return;
    if (!/\.xlsx$/i.test(selected.name) || selected.size > 5 * 1024 * 1024) { setError('Choose an .xlsx file up to 5 MB.'); return; }
    setBusy(true);
    try {
      const [data, options] = await Promise.all([request('columns', selected), bankOnly ? Promise.resolve({}) : getEmployeeMeta()]);
      const mapped = {};
      const used = new Set();
      Object.keys(labels).forEach(field => {
        const column = data.columns.find(c => !used.has(c.index) && [normal(field), ...(aliases[field] || [])].includes(normal(c.label)));
        if (column) { mapped[field] = column.index; used.add(column.index); }
      });
      setColumns(data.columns); setMapping(mapped); setDefaults({}); setMeta(options);
    } catch (failure) { setError(failure.response?.data?.message || failure.message); }
    finally { setBusy(false); }
  };
  const run = async mode => {
    setBusy(true); setError('');
    try {
      const data = await request(mode);
      setReport(data);
      if (mode === 'import') onImported();
    } catch (failure) { setError(failure.response?.data?.message || failure.message); }
    finally { setBusy(false); }
  };
  const change = (setter, key, value) => { setter(previous => ({ ...previous, [key]: value })); setReport(null); };
  return createPortal(<div className="employee-import"><EmployeeOverlay title={bankOnly ? "Import bank details" : "Import employees"} onClose={onClose} busy={busy}>
    <main className="employee-import-body">
      <p className="employee-import-note">{bankOnly ? "Match existing employees by Employee ID. Existing bank details are skipped. Set account number cells to Text in Excel." : "Add new employees only. Existing records are skipped. First sheet, headers in row 1 · up to 1,000 rows."}</p>
      <label className="employee-import-upload"><strong>1. Choose Excel file</strong><input type="file" accept=".xlsx" onChange={choose} disabled={busy} /><small>.xlsx · Maximum 5 MB</small></label>
      {error && <p className="employee-import-error" role="alert">{error}</p>}
      {columns.length > 0 && <section><h2>2. Match your columns</h2><p>Leave optional fields as “Do not import”.</p>
        <div className="employee-import-mapping">{Object.entries(labels).map(([field, label]) => <label key={field}><span>{label}</span><select disabled={busy} value={mapping[field] || ''} onChange={e => change(setMapping, field, e.target.value)}><option value="">Do not import</option>{columns.map(c => <option key={c.index} value={c.index}>{c.label}</option>)}</select></label>)}</div>
        {!bankOnly && <><h3>For rows without these columns</h3><div className="employee-import-mapping">
          <label>Organisation unit<select disabled={busy || Boolean(mapping.orgUnitCode)} value={defaults.orgUnitCode || ''} onChange={e => change(setDefaults, 'orgUnitCode', e.target.value)}><option value="">Select if not mapped</option>{(meta.orgUnits || []).map(u => <option key={u.code} value={u.code}>{u.name}</option>)}</select></label>
          <label>Designation<input disabled={busy || Boolean(mapping.designation)} value={defaults.designation || ''} onChange={e => change(setDefaults, 'designation', e.target.value)} placeholder="Required if not mapped" /></label>
        </div></>}
      </section>}
      {report && <section aria-live="polite"><h2>{report.mode === 'import' ? 'Import results' : '3. Review before importing'}</h2><div className="employee-import-summary">{['READY', 'IMPORTED', 'SKIPPED', 'ERROR'].map(key => <span className={key.toLowerCase()} key={key}>{key === 'ERROR' ? 'Needs correction' : key.toLowerCase()}: <strong>{report.summary[key] || 0}</strong></span>)}</div>
        <div className="employee-import-table"><table><thead><tr><th>Excel row</th><th>Employee ID</th><th>Name</th><th>Result</th><th>Details</th></tr></thead><tbody>{report.results.map(row => <tr key={row.row}><td>{row.row}</td><td>{row.employeeCode || '—'}</td><td>{row.fullName || '—'}</td><td><span className={row.status.toLowerCase()}>{row.status}</span></td><td>{row.message}</td></tr>)}</tbody></table></div>
      </section>}
    </main>
    <footer className="employee-import-actions"><button type="button" onClick={onClose} disabled={busy}>Close</button>{columns.length > 0 && report?.mode !== 'import' && <button type="button" disabled={busy || !mapping.employeeCode} onClick={() => run('preview')}>{busy ? 'Working…' : 'Preview'}</button>}{report?.mode === 'preview' && <button type="button" className="primary" disabled={busy || !report.summary.READY} onClick={() => run('import')}>{busy ? 'Importing…' : `Import ${report.summary.READY || 0} ${bankOnly ? "bank records" : "new employees"}`}</button>}</footer>
  </EmployeeOverlay></div>, document.body);
}
