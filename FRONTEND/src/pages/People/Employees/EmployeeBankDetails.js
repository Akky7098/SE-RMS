import React, { useEffect, useState } from 'react';
import api from '../../../services/api';
import './EmployeeImport.css';

const labels = {
  accountHolderName: 'Account holder name',
  bankName: 'Bank name',
  branch: 'Branch (optional)',
  accountNumber: 'Account number',
  ifscCode: 'IFSC code',
};

export default function EmployeeBankDetails({ employeeId }) {
  const [bank, setBank] = useState({});
  const [savedBank, setSavedBank] = useState({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let active = true;
    api.get(`/employees/${employeeId}/bank-details`).then(({ data }) => {
      if (active) { setBank(data.data || {}); setSavedBank(data.data || {}); setAllowed(true); }
    }).catch(() => {});
    return () => { active = false; };
  }, [employeeId]);
  const save = async () => {
    if (bank.accountNumber !== bank.confirmAccountNumber) { setMessage('Account numbers do not match.'); return; }
    setBusy(true); setMessage('');
    try {
      const { data } = await api.put(`/employees/${employeeId}/bank-details`, bank);
      setBank(data.data); setSavedBank(data.data); setEditing(false); setMessage('Bank details saved.');
    } catch (error) { setMessage(error.response?.data?.message || 'Could not save bank details.'); }
    finally { setBusy(false); }
  };
  if (!allowed) return null;
  return <section className="employee-bank-panel">
    <h2>Bank details</h2>
    {editing ? <>
      <div className="employee-import-mapping">{Object.entries(labels).map(([field, label]) => <label key={field}>{label}
        <input disabled={busy} value={bank[field] || ''} maxLength={field === 'accountNumber' ? 18 : field === 'ifscCode' ? 11 : 150} inputMode={field === 'accountNumber' ? 'numeric' : 'text'} autoComplete="off" onChange={event => setBank(previous => ({ ...previous, [field]: field === 'ifscCode' ? event.target.value.toUpperCase() : event.target.value }))} />
      </label>)}<label>Confirm account number<input disabled={busy} value={bank.confirmAccountNumber || ''} inputMode="numeric" autoComplete="off" maxLength={18} onChange={event => setBank(previous => ({ ...previous, confirmAccountNumber: event.target.value }))} /></label></div>
      <button type="button" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save bank details'}</button>
      <button type="button" disabled={busy} onClick={() => { setBank(savedBank); setEditing(false); setMessage(''); }}>Cancel</button>
    </> : <>
      <p>{bank.accountNumber ? `${bank.bankName} · Account ending ${bank.accountNumber.slice(-4)} · ${bank.ifscCode}` : 'No bank details added'}</p>
      <button type="button" onClick={() => { setBank(previous => ({ ...previous, confirmAccountNumber: '' })); setEditing(true); setMessage(''); }}>{bank.accountNumber ? 'Edit bank details' : '+ Add bank details'}</button>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
