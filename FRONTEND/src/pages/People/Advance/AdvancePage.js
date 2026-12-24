import React, { useEffect, useRef, useState } from "react";
import api from "../../../services/api";
import { useAuth } from "../../../auth/AuthContext";
import "./AdvancePage.css";

const currency = value => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value || 0));
const today = () => new Date().toLocaleDateString("en-CA");
const monthNow = () => today().slice(0, 7);
const messageOf = error => error.response?.data?.message || error.message || "Please try again.";
const emptyForm = () => ({ employeeCode: "", advanceDate: today(), startMonth: monthNow(), totalAmount: "", previouslyDeducted: "0", monthlyDeduction: "" });

function Modal({ title, busy, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current.showModal();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return <dialog ref={ref} className="advance-dialog" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2>{title}</h2><button type="button" className="adv-button adv-outline" disabled={busy} onClick={onClose} aria-label="Close form">Close ×</button></header>
    {children}
  </dialog>;
}

export default function AdvancePage() {
  const { user } = useAuth();
  const superadmin = user?.role === "SUPER_ADMIN";
  const [data, setData] = useState({ rows: [], total: 0, departments: [] });
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [employee, setEmployee] = useState(null);
  const [lookup, setLookup] = useState("");
  const [proof, setProof] = useState(null);
  const [proofUrl, setProofUrl] = useState("");
  const [proofLoading, setProofLoading] = useState(null);

  useEffect(() => {
    if (!proof || !["application/pdf", "image/png"].includes(proof.type) || proof.size > 5 * 1024 * 1024) {
      setProofUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(proof);
    setProofUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [proof]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const response = await api.get("/payroll/advances", { params: { search, department, status, page }, signal: controller.signal });
        setData(response.data.data);
        setError("");
      } catch (cause) { if (!controller.signal.aborted) setError(messageOf(cause)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, department, status, page, version]);

  useEffect(() => {
    if (modal?.type !== "add") return undefined;
    const controller = new AbortController();
    setEmployee(null);
    const code = form.employeeCode.trim();
    setLookup(code ? "Looking up employee…" : "Enter the employee code to fetch name and department.");
    if (!code) return () => controller.abort();
    const timer = setTimeout(async () => {
      try {
        const response = await api.get(`/payroll/advances/employees/${encodeURIComponent(code)}`, { signal: controller.signal });
        setEmployee(response.data.data);
        setLookup("");
      } catch (cause) { if (!controller.signal.aborted) setLookup(messageOf(cause)); }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [form.employeeCode, modal?.type]);

  const open = value => {
    setFormError("");
    setProof(null);
    setForm(value.type === "add" ? emptyForm() : value.type === "change" ? { payrollMonth: monthNow(), amount: String(Math.min(value.record.balance, value.record.monthlyDeduction)), note: "" } : { reviewNote: "" });
    setModal(value);
  };
  const update = event => setForm(current => ({ ...current, [event.target.name]: event.target.value }));
  const submit = async event => {
    event.preventDefault();
    setFormError("");
    setBusy(true);
    try {
      if (modal.type === "add") {
        if (!employee || employee.employeeCode !== form.employeeCode.trim().toUpperCase()) throw new Error("Look up a valid employee first.");
        if (!proof || proof.size > 5 * 1024 * 1024 || !["application/pdf", "image/png"].includes(proof.type)) throw new Error("Select a PDF or PNG proof below 5 MB.");
        const body = new FormData();
        Object.entries(form).forEach(([key, value]) => body.append(key, value));
        body.append("proof", proof);
        await api.post("/payroll/advances", body, { headers: { "Content-Type": undefined } });
        setNotice("Advance submitted. Superadmin approval is pending.");
      } else if (modal.type === "change") {
        await api.post(`/payroll/advances/${modal.record._id}/changes`, form);
        setNotice("Monthly deduction change submitted for approval.");
      } else {
        await api.post(`/payroll/advances/${modal.record._id}/review`, { ...form, status: modal.decision, changeId: modal.change?._id });
        setNotice("Decision saved. Regenerate unfinalized payroll to apply approved changes.");
      }
      setModal(null);
      setVersion(current => current + 1);
    } catch (cause) { setFormError(messageOf(cause)); }
    finally { setBusy(false); }
  };
  const viewProof = async record => {
    // Open synchronously so mobile browsers do not block the preview after the request.
    const preview = window.open("about:blank", "_blank");
    if (!preview) {
      setError("Allow pop-ups for this site to open the supporting file.");
      return;
    }
    preview.opener = null;
    preview.document.title = "Opening supporting file";
    preview.document.body.textContent = "Opening supporting file…";
    setError("");
    setProofLoading(record._id);
    try {
      const response = await api.get(`/payroll/advances/${record._id}/proof`, { responseType: "blob" });
      if (!["application/pdf", "image/png"].includes(response.data.type)) throw new Error("Invalid supporting file received.");
      const url = URL.createObjectURL(response.data);
      preview.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 300000);
    } catch (cause) {
      preview.close();
      setError("Supporting file could not be opened. Please retry.");
    } finally {
      setProofLoading(null);
    }
  };
  const reviewButtons = (record, change) => superadmin && (change || record).status === "PENDING" && <div className="adv-actions">
    <button type="button" className="adv-button adv-approve" onClick={() => open({ type: "review", record, change, decision: "APPROVED" })}>Approve</button>
    <button type="button" className="adv-button adv-reject" onClick={() => open({ type: "review", record, change, decision: "REJECTED" })}>Reject</button>
  </div>;
  return <main className="advance-page">
    <header className="advance-header"><div><span>PAYROLL / ADVANCES</span><h1>Advance Management</h1><p>Employee advances, monthly recovery and approvals</p></div>
      <button type="button" className="adv-button adv-add" onClick={() => open({ type: "add" })}>＋ Add advance</button>
    </header>
    {notice && <div className="adv-notice" role="status">{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss">×</button></div>}
    {error && <p className="adv-error" role="alert">{error}</p>}
    <section className="advance-register" aria-label="Advance register">
      <div className="adv-toolbar"><div><h2>Advance register <span>{data.total}</span></h2><small>Balances include prior recovery and finalized payroll deductions.</small></div>
        <button type="button" className="adv-button adv-outline" disabled={loading} onClick={() => setVersion(current => current + 1)}>↻ Refresh</button>
      </div>
      <div className="adv-filters">
        <label><span>Search employee</span><input type="search" placeholder="Employee code or name" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
        <label><span>Department</span><select value={department} onChange={event => { setDepartment(event.target.value); setPage(1); }}><option value="">All departments</option>{data.departments.filter(Boolean).sort().map(value => <option key={value}>{value}</option>)}</select></label>
        <label><span>Approval</span><select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option></select></label>
      </div>
      {loading && <p className="adv-empty" role="status">Loading advances…</p>}
      {!loading && !error && !data.rows.length && <p className="adv-empty">No advances found. Use Add advance to submit an employee advance.</p>}
      {!loading && !!data.rows.length && <div className="adv-table-scroll"><table><thead><tr><th>EMPLOYEE / DEPARTMENT</th><th>ADVANCE DATE</th><th>TOTAL ADVANCE</th><th>RECOVERED</th><th>BALANCE LEFT</th><th>MONTHLY DEDUCTION</th><th>APPROVAL</th><th>ACTIONS</th></tr></thead><tbody>
        {data.rows.map(record => <React.Fragment key={record._id}><tr>
          <td><strong>{record.employeeName}</strong><small>{record.employeeCode} · {record.departmentName || "—"}</small></td>
          <td>{record.advanceDate}<small>Recovery from {record.startMonth}</small></td>
          <td>{currency(record.totalAmount)}</td><td>{currency(record.recoveredAmount)}</td><td className="adv-balance">{currency(record.balance)}</td>
          <td>{currency(record.monthlyDeduction)}</td>
          <td><span className={`adv-status is-${record.status.toLowerCase()}`}>{record.status === "APPROVED" && !record.balance ? "CLOSED" : record.status}</span>{reviewButtons(record)}</td>
          <td><div className="adv-row-actions"><button type="button" className="adv-button adv-outline" onClick={() => setExpanded(expanded === record._id ? null : record._id)} aria-expanded={expanded === record._id}>{expanded === record._id ? "Hide details ↑" : "Details ↓"}</button>
            {record.status === "APPROVED" && record.balance > 0 && <button type="button" className="adv-button adv-edit" onClick={() => open({ type: "change", record })}>Edit deduction</button>}</div></td>
        </tr>{expanded === record._id && !modal && <Modal title="Advance details" onClose={() => setExpanded(null)}><div className="adv-form-body"><div className="adv-employee"><strong>{record.employeeName}</strong><span>{record.employeeCode} · {record.departmentName || "—"}</span></div><div className="adv-form-grid"><div className="adv-form-balance"><span>Total advance</span><strong>{currency(record.totalAmount)}</strong></div><div className="adv-form-balance"><span>Balance remaining</span><strong>{currency(record.balance)}</strong></div></div><div className="adv-detail-top"><strong>Deduction history</strong><button type="button" className="adv-button adv-outline" disabled={proofLoading === record._id} onClick={() => viewProof(record)}>{proofLoading === record._id ? "Opening…" : "Open file ↗"}</button></div>
          <p>Previously recovered before entry: {currency(record.previouslyDeducted)}. Regular monthly deduction: {currency(record.monthlyDeduction)}.</p>
          {record.reviewNote && <p>Review note: {record.reviewNote}</p>}
          <h3 className="adv-history-title">Payroll deductions</h3>
          {!record.recoveries?.length ? <p>No finalized payroll deductions yet.</p> : record.recoveries.map(item => <div className="adv-change" key={item.payrollId}><div><strong>{item.payrollMonth}</strong><small>Finalized payroll recovery</small></div><strong>{currency(item.amount)}</strong></div>)}
          <h3 className="adv-history-title">Monthly change requests</h3>
          {!record.changes.length ? <p>No monthly changes requested.</p> : record.changes.map(change => <div className="adv-change" key={change._id}><div><strong>{change.payrollMonth} · {currency(change.amount)}</strong><small>{change.note || "Monthly deduction change"}{change.reviewNote ? ` · Review: ${change.reviewNote}` : ""}</small></div><span className={`adv-status is-${change.status.toLowerCase()}`}>{change.status}</span>{reviewButtons(record, change)}</div>)}
        </div></Modal>}</React.Fragment>)}
      </tbody></table></div>}
      <footer className="adv-pagination"><span>{data.total ? `${(page - 1) * 50 + 1}–${Math.min(page * 50, data.total)} of ${data.total}` : "0 records"}</span><div><button type="button" className="adv-button adv-outline" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>← Previous</button><button type="button" className="adv-button adv-outline" disabled={loading || page * 50 >= data.total} onClick={() => setPage(page + 1)}>Next →</button></div></footer>
    </section>
    {modal && <Modal title={modal.type === "add" ? "Add employee advance" : modal.type === "change" ? "Change monthly deduction" : `${modal.decision === "APPROVED" ? "Approve" : "Reject"} ${modal.change ? "deduction change" : "advance"}`} busy={busy} onClose={() => setModal(null)}>
      <form onSubmit={submit}>
        <div className="adv-form-body">
          {modal.type === "add" ? <>
            <label><span>Employee code *</span><input autoFocus name="employeeCode" value={form.employeeCode} onChange={update} placeholder="e.g. SE1209" required maxLength={30} /></label>
            <div className="adv-employee" aria-live="polite">{employee ? <><strong>{employee.name}</strong><span>{employee.employeeCode} · {employee.department}</span></> : lookup}</div>
            <div className="adv-form-grid">
              <label><span>Advance date *</span><input type="date" name="advanceDate" value={form.advanceDate} onChange={update} required /></label>
              <label><span>Deduction starts *</span><input type="month" name="startMonth" value={form.startMonth} onChange={update} min={form.advanceDate.slice(0, 7)} required /></label>
              <label><span>Total advance (₹) *</span><input type="number" inputMode="decimal" min="0.01" step="0.01" name="totalAmount" value={form.totalAmount} onChange={update} required /></label>
              <label><span>Previously deducted (₹) *</span><input type="number" inputMode="decimal" min="0" step="0.01" name="previouslyDeducted" value={form.previouslyDeducted} onChange={update} required /></label>
              <div className="adv-form-balance"><span>Balance remaining</span><strong>{currency(Math.max(0, Number(form.totalAmount || 0) - Number(form.previouslyDeducted || 0)))}</strong></div>
              <label><span>Monthly deduction (₹) *</span><input type="number" inputMode="decimal" min="0.01" step="0.01" name="monthlyDeduction" value={form.monthlyDeduction} onChange={update} required /></label>
            </div>
            <div className="adv-upload">
              <label><span>Supporting copy *</span><input type="file" accept="application/pdf,image/png" disabled={busy} onChange={event => setProof(event.target.files[0] || null)} required /><small>PDF or PNG · Up to 5 MB</small></label>
              {proof && <div className="adv-proof-preview"><span>{proof.name}</span>{proofUrl ? <a className="adv-button adv-outline" href={proofUrl} target="_blank" rel="noopener noreferrer">Open file ↗</a> : <span role="alert" className="adv-error">Select a valid PDF or PNG below 5 MB.</span>}</div>}
            </div>
          </> : <>
            <div className="adv-employee"><strong>{modal.record.employeeName}</strong><span>{modal.record.employeeCode} · {modal.record.departmentName}</span><span>Balance: {currency(modal.record.balance)}</span></div>
            {modal.type === "change" ? <>
              <div className="adv-form-grid"><label><span>Payroll month *</span><input type="month" name="payrollMonth" value={form.payrollMonth} min={modal.record.startMonth} onChange={update} required /></label>
                <label><span>Deduction amount (₹) *</span><input type="number" inputMode="decimal" name="amount" value={form.amount} min="0" max={modal.record.balance} step="0.01" onChange={update} required /></label></div>
              <label><span>Note (optional)</span><textarea name="note" value={form.note} maxLength={500} onChange={update} /></label><p className="adv-help">This change applies only to the selected month after superadmin approval. Enter 0 to pause that month’s recovery.</p>
            </> : <>
              <div className="adv-confirm-question"><strong>Are you sure you want to {modal.decision === "APPROVED" ? "approve" : "reject"} this {modal.change ? "deduction change" : "advance"}?</strong><span>{modal.record.employeeName} · {modal.record.employeeCode}</span></div>
              <p>{modal.change ? `Month ${modal.change.payrollMonth}: ${currency(modal.change.amount)}` : `Total advance: ${currency(modal.record.totalAmount)} · Monthly: ${currency(modal.record.monthlyDeduction)}`}</p>
              <label><span>Review note (optional)</span><textarea name="reviewNote" value={form.reviewNote} maxLength={500} onChange={update} /></label>
            </>}
          </>}
          {formError && <p className="adv-error" role="alert">{formError}</p>}
        </div>
        <footer><button type="button" className="adv-button adv-outline" disabled={busy} onClick={() => setModal(null)}>Cancel</button><button type="submit" className={`adv-button ${modal.decision === "REJECTED" ? "adv-reject" : "adv-primary"}`} disabled={busy || (modal.type === "add" && !employee)}>{busy ? "Saving…" : modal.type === "review" ? modal.decision === "APPROVED" ? "Approve" : "Reject" : "Submit for approval"}</button></footer>
      </form>
    </Modal>}
  </main>;
}
