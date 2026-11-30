import React, { useEffect, useState } from 'react';
import api from '../../../../services/api';
import './PayrollWorkflow.css';

const fields = {
  openingAdvance: 'Opening advance balance',
  advanceIssued: 'Advance issued this month',
  advanceRecovery: 'Advance recovery',
  fine: 'Fine',
  chequeAmount: 'Bank / cheque allocation',
  bhalgarhCash: 'Bhalgarh cash',
  delhiCash: 'Delhi cash',
  mumbaiCash: 'Mumbai cash',
};
const format = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value || 0));
export default function PayrollWorkflow({ record, editable, onSaved }) {
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState(null);
  useEffect(() => { setForm(record?.monthlyWorkflow || {}); setResult(null); setMessage(''); }, [record]);
  const id = record?._id || record?.id;
  if (!id) return null;
  const money = (result || record).money || {};
  const update = (key, value) => { setForm(previous => ({ ...previous, [key]: value })); setMessage(''); };
  const save = async () => {
    setBusy(true); setMessage('');
    try {
      const { data } = await api.patch(`/payroll/employee-payroll/${id}/workflow`, form);
      setResult(data.data); setForm(data.data.monthlyWorkflow || {});
      setMessage('Saved. Net pay recalculated.');
      onSaved?.(data.data);
    } catch (error) { setMessage(error.response?.data?.message || 'Could not save salary inputs.'); }
    finally { setBusy(false); }
  };
  const download = async () => {
    setBusy(true); setMessage('');
    try {
      const response = await api.get(`/payroll/employee-payroll/${id}/payslip`, { responseType: 'blob' });
      if ((await response.data.slice(0, 5).text()) !== '%PDF-') throw Error('Payslip could not be generated');
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `Payslip-${String(record.employeeSnapshot?.employeeCode || 'employee').replace(/[^a-zA-Z0-9_-]/g, '')}-${record.payrollMonth}.pdf`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      let text = error.message;
      if (error.response?.data instanceof Blob) {
        try { text = JSON.parse(await error.response.data.text()).message; } catch { /* Preserve original error. */ }
      }
      setMessage(text || 'Could not download payslip');
    } finally { setBusy(false); }
  };
  return <section className="payroll-workflow">
    <h3>Monthly salary & payment</h3>
    <div className="payroll-workflow-totals"><span>Net salary <b>{format(money.netPay)}</b></span><span>Advance balance <b>{format(money.advanceBalance)}</b></span><span>Recorded paid <b>{format(money.netPaid)}</b></span></div>
    {editable ? <>
      <div className="payroll-workflow-grid">
        <label>Payment category<select disabled={busy} value={form.payCategory || 'SALARY'} onChange={e => update('payCategory', e.target.value)}><option value="SALARY">Salary</option><option value="COMMISSION">Commission</option><option value="PROFESSIONAL">Professional</option></select></label>
        <label>Payment mode<select disabled={busy} value={form.paymentMode || 'BANK'} onChange={e => update('paymentMode', e.target.value)}>{['BANK', 'CHEQUE', 'CASH', 'OTHER'].map(mode => <option key={mode}>{mode}</option>)}</select></label>
        {Object.entries(fields).map(([field, label]) => <label key={field}>{label}<input disabled={busy} type="number" step="0.01" min={['bhalgarhCash', 'delhiCash', 'mumbaiCash'].includes(field) ? undefined : '0'} value={form[field] ?? ''} onChange={e => update(field, e.target.value)} /></label>)}
        {['SW', 'PF', 'ESI', 'TDS'].map(code => <label key={code}>{code} deduction · automatic<input readOnly aria-readonly="true" value={format((money.deductions || []).filter(item => item.code === code).reduce((sum, item) => sum + Number(item.amount || 0), 0))} /></label>)}
        <label>Payment reference<input disabled={busy} maxLength={150} value={form.paymentReference || ''} onChange={e => update('paymentReference', e.target.value)} /></label>
      </div>
      <label className="payroll-workflow-check"><input type="checkbox" disabled={busy} checked={Boolean(form.paymentRecorded)} onChange={e => update('paymentRecorded', e.target.checked)} />Payment recorded — allocations must equal net salary</label>
      <p>SW, PF, ESI and TDS above show the calculated payroll deductions. Eligibility and contribution wages are configured in Salary Structure. Approved advances are managed in Advance Management.</p>
      <button type="button" disabled={busy} onClick={save}>{busy ? 'Working…' : 'Save & calculate'}</button>
    </> : <p>Payment {form.paymentRecorded ? 'recorded' : 'not recorded'} · {form.paymentMode || 'BANK'}</p>}
    {record.status === 'FINALIZED' && record.locked && <button type="button" disabled={busy} onClick={download}>Download payslip PDF</button>}
    {message && <p role="status">{message}</p>}
  </section>;
}
