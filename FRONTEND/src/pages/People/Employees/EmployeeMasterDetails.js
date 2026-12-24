import React, { useEffect, useState } from 'react';
import api from '../../../services/api';
import './EmployeeMasterDetails.css';

const groups = [
  ['Personal', [['fatherOrHusbandName', 'Father / husband name'], ['dateOfBirth', 'Date of birth', 'date'], ['gender', 'Gender'], ['maritalStatus', 'Marital status'], ['qualifications', 'Qualifications'], ['confirmationDate', 'Confirmation date', 'date']]],
  ['Contact & address', [['alternateMobile', 'Alternate mobile'], ['permanentAddress', 'Permanent address'], ['presentAddress', 'Present address']]],
  ['Identity & statutory', [['aadhaarNumber', 'Aadhaar number', 'sensitive'], ['panNumber', 'PAN', 'sensitive'], ['uan', 'UAN', 'sensitive'], ['esiNumber', 'ESI number', 'sensitive'], ['epfStatus', 'EPF status'], ['esiStatus', 'ESI status']]],
  ['Nominee & registration', [['nomineeName', 'Nominee name'], ['nomineeRelationship', 'Relationship'], ['nomineeDateOfBirth', 'Nominee DOB', 'date'], ['labourRegistrationStatus', 'Labour registration']]],
];
const date = value => value ? String(value).slice(0, 10) : '';
const money = value => value === null || value === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
export default function EmployeeMasterDetails({ employeeId, editable = false, onSaved }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({});
  const [editing, setEditing] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const salaryPdf = async (print = false) => {
    const preview = print ? window.open('', '_blank') : null;
    if (print && !preview) { setMessage('Allow popups to print the salary structure.'); return; }
    setPdfBusy(true); setMessage('');
    try {
      const result = await api.get(`/employees/${employeeId}/salary-structure.pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([result.data], { type: 'application/pdf' }));
      if (print) {
        preview.location.href = url;
        // The PDF viewer prints only the generated document, never the employee page.
        preview.onload = () => { try { preview.focus(); preview.print(); } catch { /* Viewer provides its own print action. */ } };
      } else {
        const link = document.createElement('a'); link.href = url;
        link.download = result.headers['content-disposition']?.match(/filename="([^"]+)"/)?.[1] || 'Employee_salary_structure.pdf';
        document.body.appendChild(link); link.click(); link.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), print ? 300000 : 60000);
    } catch { preview?.close(); setMessage('Could not generate salary structure. Please retry.'); }
    finally { setPdfBusy(false); }
  };
  useEffect(() => {
    let active = true;
    api.get(`/employees/${employeeId}/master-details`).then(({ data: result }) => {
      if (active) { setData(result.data); setForm(result.data); }
    }).catch(error => { if (active && error.response?.status !== 403) setMessage('Could not load master details. Reopen this screen to retry.'); });
    return () => { active = false; };
  }, [employeeId]);
  const save = async () => {
    setBusy(true); setMessage('');
    try {
      const body = { workLocation: form.workLocation, workUnit: form.workUnit };
      groups.flatMap(([, fields]) => fields).forEach(([key, , type]) => { body[key] = type === 'date' ? date(form[key]) : form[key] || ''; });
      const result = await api.put(`/employees/${employeeId}/master-details`, body);
      setData(result.data.data); setForm(result.data.data); setEditing(false); setMessage('Master details saved.'); onSaved?.(result.data.data);
    } catch (error) { setMessage(error.response?.data?.message || 'Could not save details.'); }
    finally { setBusy(false); }
  };
  if (!data) return message ? <p role="alert">{message}</p> : null;
  return <section className="employee-master-panel">
    <header><h2>Master employee details</h2><span>{data.workLocation || 'Location not set'}{data.workUnit ? ` · ${data.workUnit.replace('_', ' ')}` : ''}</span></header>
    <div className="employee-master-controls">
      <button type="button" onClick={() => setReveal(value => !value)}>{reveal ? 'Hide identity numbers' : 'Show identity numbers'}</button>
      {editable && !editing && <button type="button" onClick={() => setEditing(true)}>Edit master details</button>}
    </div>
    {editing && <div className="employee-master-grid">
      <label><span>Office location</span><select disabled={busy} value={form.workLocation || ''} onChange={e => setForm(previous => ({ ...previous, workLocation: e.target.value, workUnit: null }))}><option value="">Choose location</option><option value="SONIPAT">Sonipat</option><option value="DELHI">Delhi</option><option value="MUMBAI">Mumbai</option></select></label>
      {form.workLocation === 'SONIPAT' && <label><span>Unit</span><select disabled={busy} value={form.workUnit || ''} onChange={e => setForm(previous => ({ ...previous, workUnit: e.target.value }))}><option value="">Choose unit</option><option value="UNIT_1">Unit 1</option><option value="UNIT_2">Unit 2</option></select></label>}
    </div>}
    {groups.map(([title, fields]) => <details key={title} open={editing || title === 'Personal'}><summary>{title}</summary><div className="employee-master-grid">
      {fields.map(([key, label, type]) => <label key={key}><span>{label}</span>{editing ? <input disabled={busy} autoComplete="off" type={type === 'date' ? 'date' : type === 'sensitive' && !reveal ? 'password' : 'text'} value={type === 'date' ? date(form[key]) : form[key] || ''} onChange={event => setForm(previous => ({ ...previous, [key]: event.target.value }))} /> : <strong>{type === 'sensitive' && !reveal && data[key] ? `•••• ${String(data[key]).slice(-4)}` : (type === 'date' ? date(data[key]) : data[key]) || '—'}</strong>}</label>)}
    </div></details>)}
    {data.confirmationDate && !data.confirmationDateVerified && <p>Confirmation date comes from the source sheet and has not been verified.</p>}
    <details><summary>Salary reference from master sheet</summary><p>Reference only. Payroll continues to use approved salary revisions.</p><div className="employee-master-controls"><button type="button" disabled={pdfBusy} onClick={() => salaryPdf(true)}>Print Salary Structure</button><button type="button" disabled={pdfBusy} onClick={() => salaryPdf(false)}>{pdfBusy ? 'Preparing…' : 'Download PDF'}</button></div><div className="employee-master-grid">{Object.entries(data.salaryReference || {}).filter(([key]) => key !== '_id').map(([key, value]) => <label key={key}><span>{key}</span><strong>{money(value)}</strong></label>)}</div></details>
    {data.reviewIssues?.length > 0 && <details><summary>Source data needing review ({data.reviewIssues.length})</summary>{data.reviewIssues.map((item, i) => <p key={i}>{item}</p>)}</details>}
    {data.sourceFields && Object.keys(data.sourceFields).length > 0 && <details><summary>Original master fields</summary><div className="employee-master-grid">{Object.entries(data.sourceFields).map(([key, value]) => <label key={key}><span>{key}</span><strong>{!reveal && /AADHAR|A\/C|PAN|UAN|ESI NO/i.test(key) && value ? 'Hidden' : String(value ?? '—')}</strong></label>)}</div></details>}
    {editing && <div className="employee-master-controls"><button type="button" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save master details'}</button><button type="button" disabled={busy} onClick={() => { setForm(data); setEditing(false); }}>Cancel</button></div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
