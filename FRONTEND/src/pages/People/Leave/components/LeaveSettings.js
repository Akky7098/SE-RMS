import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getLeaveSettingsCapability, getLeaveSettings, saveLeaveSettings, getLeaveSettingsEmployees, getLeaveErrorMessage } from "../../../../services/leaveService";
import "./LeaveSettings.css";

const groups = [["nonEsi", "Non-ESI"], ["esi", "ESI"]];
const emptyNumber = value => value === "" ? "" : Number(value);
export function standardDraft(value) {
  const source = value?.standard || {};
  const common = source.allocations || {};
  const shared = type => common[type] ?? (common.esi?.[type] === common.nonEsi?.[type] ? common.esi?.[type] ?? "" : "");
  const defaultRule = { presentDays: source.elPresentDays ?? 20, creditDays: 1, maximum: source.elMaximum ?? 15 };
  return {
    startsOn: source.startsOn || "2026-10-01", endsOn: source.endsOn || "2026-12-31",
    minimumServiceMonths: source.minimumServiceMonths ?? 6, excludeSundays: source.excludeSundays ?? true,
    allocations: { casual: shared("casual"), sick: shared("sick") },
    elRules: { nonEsi: { ...(source.elRules?.nonEsi || defaultRule) }, esi: { ...(source.elRules?.esi || defaultRule) } },
  };
}
const policyOnly = value => JSON.stringify(value && { policyType: value.policyType, standard: value.standard });
const showDate = date => new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const ruleSummary = rule => `${rule.presentDays || "—"} present days = ${rule.creditDays || "—"} EL · Limit ${rule.maximum === "" ? "—" : rule.maximum} days`;

export default function LeaveSettingsButton({ className, onChanged }) {
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    getLeaveSettingsCapability().then(result => active && setAllowed(Boolean(result?.canManage))).catch(() => {});
    return () => { active = false; };
  }, []);
  if (!allowed) return null;
  return <><button type="button" className={className} onClick={() => setOpen(true)}><span aria-hidden="true">⚙</span> Settings</button>{open && <LeaveSettingsDialog onClose={changed => { setOpen(false); if (changed) onChanged?.(); }} />}</>;
}

export function LeaveSettingsDialog({ onClose }) {
  const [draft, setDraft] = useState(null);
  const [original, setOriginal] = useState("");
  const [employees, setEmployees] = useState([]);
  const [employeesLoaded, setEmployeesLoaded] = useState(false);
  const [tab, setTab] = useState("policy");
  const [group, setGroup] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [changed, setChanged] = useState(false);
  const [review, setReview] = useState(false);
  const [discard, setDiscard] = useState(false);
  const panel = useRef(null);
  const closeRef = useRef(null);
  const dirty = Boolean(draft && policyOnly(draft) !== original);
  const savedPolicy = useMemo(() => original ? JSON.parse(original) : null, [original]);
  useEffect(() => {
    let active = true;
    getLeaveSettings().then(value => { if (active) { const next = { ...value, standard: standardDraft(value) }; setDraft(next); setOriginal(policyOnly(next)); } }).catch(failure => active && setError(getLeaveErrorMessage(failure)));
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  useEffect(() => {
    if (tab !== "employees" || employeesLoaded) return undefined;
    let active = true;
    getLeaveSettingsEmployees().then(rows => { if (active) { setEmployees(rows); setEmployeesLoaded(true); } }).catch(failure => active && setError(getLeaveErrorMessage(failure)));
    return () => { active = false; };
  }, [tab, employeesLoaded]);
  const filtered = useMemo(() => employees.filter(row => (group === "ALL" || (group === "ESI" ? row.esiEnabled === true : group === "NON_ESI" ? row.esiEnabled === false : row.esiEnabled === null)) && `${row.fullName} ${row.employeeCode} ${row.designation}`.toLowerCase().includes(search.trim().toLowerCase())), [employees, search, group]);
  const edit = updater => { setNotice(""); setError(""); setDraft(current => ({ ...current, policyType: "STANDARD", standard: updater(current.standard) })); };
  const update = (key, value) => edit(current => ({ ...current, [key]: value }));
  const updateAllocation = (type, value) => edit(current => ({ ...current, allocations: { ...current.allocations, [type]: emptyNumber(value) } }));
  const updateRule = (name, key, value) => edit(current => ({ ...current, elRules: { ...current.elRules, [name]: { ...current.elRules[name], [key]: emptyNumber(value) } } }));
  const save = async event => {
    event.preventDefault();
    if (tab !== "policy" || !dirty || busy) return;
    if (!review) {
      if (Object.values(draft.standard.allocations).some(value => typeof value !== "number" || !Number.isFinite(value))) { setError("Enter casual and sick leave days for all employees. Use 0 if a leave type is not offered."); return; }
      setError(""); setReview(true); panel.current.querySelector(".se-ls-body")?.scrollTo?.(0, 0); return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await saveLeaveSettings({ policyType: "STANDARD", standard: draft.standard, revision: draft.revision });
      const next = { ...result, standard: standardDraft(result) };
      setDraft(next); setOriginal(policyOnly(next)); setChanged(true); setEmployeesLoaded(false); setReview(false); setNotice("Leave policy saved. The updated rules now apply to eligible employees.");
    } catch (failure) { setError(getLeaveErrorMessage(failure, "Could not save leave settings.")); }
    finally { setBusy(false); }
  };
  const close = () => { if (!busy) { if (dirty) setDiscard(true); else onClose(changed); } };
  const keyDown = event => {
    if (event.key === "Escape") { event.stopPropagation(); if (discard) setDiscard(false); else close(); }
    if (event.key === "Tab") {
      const nodes = [...panel.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]')].filter(node => node.getClientRects().length);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  const changeTab = value => { setTab(value); setReview(false); setError(""); };
  const standard = draft?.standard;
  return createPortal(<div className="se-ls-backdrop" onKeyDown={keyDown}><section className="se-ls" ref={panel} role="dialog" aria-modal="true" aria-labelledby="leave-settings-title">
    <header className="se-ls-head"><div><span className="se-ls-eyebrow">PEOPLE / SETTINGS</span><h2 id="leave-settings-title">Leave settings</h2><p>Set the period, leave days and earning rules</p></div><button ref={closeRef} type="button" className="se-ls-close" onClick={close} disabled={busy} aria-label="Close leave settings">×</button></header>
    <nav className="se-ls-tabs" aria-label="Leave settings sections"><button type="button" disabled={busy} aria-current={tab === "policy" ? "page" : undefined} onClick={() => changeTab("policy")}>Leave policy</button><button type="button" disabled={busy} aria-current={tab === "employees" ? "page" : undefined} onClick={() => changeTab("employees")}>Employees</button></nav>
    <form onSubmit={save} className="se-ls-form"><div className="se-ls-body">
      {discard && <div role="alert" className="se-ls-message se-ls-discard"><strong>Discard unsaved changes?</strong><div><button type="button" onClick={() => setDiscard(false)}>Keep editing</button><button type="button" onClick={() => onClose(changed)}>Discard changes</button></div></div>}
      {error && <div role="alert" className="se-ls-message se-ls-message--error">{error}</div>}{notice && <div role="status" className="se-ls-message">{notice}</div>}
      {!draft ? <p role="status">{error ? "Close and reopen to retry." : "Loading leave settings…"}</p> : tab === "policy" ? review ? <section className="se-ls-section se-ls-review"><h3>Check your changes</h3><p>{showDate(standard.startsOn)} – {showDate(standard.endsOn)}</p><div className="se-ls-review-common"><div><span>Casual leave · everyone</span><strong>{standard.allocations.casual} days</strong></div><div><span>Sick leave · everyone</span><strong>{standard.allocations.sick} days</strong></div></div>{groups.map(([key, name]) => <div className="se-ls-review-rule" key={key}><strong>{name} earned leave</strong><span>{ruleSummary(standard.elRules[key])}</span></div>)}<p>Minimum service: {standard.minimumServiceMonths} months at the period start. Sundays {standard.excludeSundays ? "excluded" : "included"} for EL.</p><p className="se-ls-footnote">Existing used leave and pending requests are kept.</p></section> : <>
        <section className="se-ls-section"><div className="se-ls-section-title"><h3><span className="se-ls-step">1</span> Leave period</h3><span>{dirty ? "Unsaved changes" : draft.policyType === "STANDARD" ? "Active policy" : "New policy"}</span></div><div className="se-ls-fields se-ls-fields--two"><label>From date<input type="date" required value={standard.startsOn} disabled={busy} onChange={event => update("startsOn", event.target.value)} /></label><label>To date<input type="date" required min={standard.startsOn} value={standard.endsOn} disabled={busy} onChange={event => update("endsOn", event.target.value)} /></label></div></section>
        <section className="se-ls-section"><div className="se-ls-section-title"><h3><span className="se-ls-step">2</span> Leave for everyone</h3><span>Same for ESI and Non-ESI</span></div><div className="se-ls-fields se-ls-fields--two">{[["casual", "Casual leave (CL)"], ["sick", "Sick leave (SL)"]].map(([key, label]) => <label key={key}>{label}<div className="se-ls-unit-input"><input type="number" required min="0" max="366" step="0.01" aria-label={label} placeholder="Enter days" value={standard.allocations[key]} onChange={event => updateAllocation(key, event.target.value)} /><span>days</span></div></label>)}</div><p className="se-ls-section-note">Credited for the selected period. Enter 0 for a leave type you do not offer.</p></section>
        <section className="se-ls-section"><div className="se-ls-section-title"><h3><span className="se-ls-step">3</span> Earned leave (EL)</h3><span>Based on full-present attendance</span></div><div className="se-ls-el-groups">{groups.map(([key, label]) => <div className="se-ls-el-card" key={key}><h4>{label} employees</h4><div className="se-ls-el-inputs">{[["presentDays", "Present days", 1, 1], ["creditDays", "EL earned", 0.01, 0.01], ["maximum", "Maximum EL", 0, 0.01]].map(([field, name, min, step]) => <label key={field}>{name}<input type="number" aria-label={`${label} ${name}`} required min={min} max="366" step={step} value={standard.elRules[key][field]} onChange={event => updateRule(key, field, event.target.value)} /></label>)}</div><p>{ruleSummary(standard.elRules[key])}</p></div>)}</div><button type="button" className="se-ls-copy" onClick={() => edit(current => ({ ...current, elRules: { ...current.elRules, esi: { ...current.elRules.nonEsi } } }))}>Use the Non-ESI rule for ESI too</button></section>
        <details className="se-ls-section se-ls-options"><summary>Eligibility & attendance options</summary><div className="se-ls-fields se-ls-fields--two"><label>Months completed before period starts<input type="number" min="0" max="120" step="1" required value={standard.minimumServiceMonths} onChange={event => update("minimumServiceMonths", emptyNumber(event.target.value))} /><small>Enter 0 for no waiting period.</small></label><label className="se-ls-check"><input type="checkbox" checked={standard.excludeSundays} onChange={event => update("excludeSundays", event.target.checked)} /><span>Exclude Sundays when earning EL</span></label></div></details>
      </> : <section className="se-ls-section"><div className="se-ls-section-title"><h3>Employees</h3><span>{filtered.length} employees</span></div><div className="se-ls-filters"><label>ESI status<select value={group} onChange={event => { setGroup(event.target.value); setPage(1); }}><option value="ALL">All employees</option><option value="ESI">ESI</option><option value="NON_ESI">Non-ESI</option><option value="UNKNOWN">Not configured</option></select></label><label>Search<input type="search" placeholder="Name, code or designation" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label></div><div className="se-ls-table-scroll"><table><thead><tr><th>Employee</th><th>ESI status</th><th>CL days</th><th>SL days</th><th>EL limit</th></tr></thead><tbody>{filtered.slice((page - 1) * 25, page * 25).map(row => {
        const eligible = row.eligible ?? row.planGroup !== "UNASSIGNED";
        const configured = savedPolicy?.policyType === "STANDARD" && eligible;
        const assigned = configured ? savedPolicy.standard : null;
        const el = row.esiEnabled === null ? null : assigned?.elRules[row.esiEnabled ? "esi" : "nonEsi"];
        return <tr key={row._id}><td><strong>{row.fullName}</strong><small>{row.employeeCode} · {row.designation}{!eligible ? " · Not eligible" : ""}</small></td><td><span className={`se-ls-badge ${row.esiEnabled === true ? "is-esi" : ""}`}>{row.esiEnabled === true ? "ESI" : row.esiEnabled === false ? "Non-ESI" : "Not configured"}</span></td><td>{assigned?.allocations.casual ?? "—"}</td><td>{assigned?.allocations.sick ?? "—"}</td><td>{el?.maximum ?? "—"}</td></tr>;
      })}</tbody></table>{!filtered.length && <p className="se-ls-empty">{employeesLoaded ? "No employees match your filters." : error ? "Employee list unavailable." : "Loading employees…"}</p>}</div><div className="se-ls-pagination"><button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>{page} / {Math.max(1, Math.ceil(filtered.length / 25))}</span><button type="button" disabled={page * 25 >= filtered.length} onClick={() => setPage(page + 1)}>Next</button></div></section>}
    </div><footer className="se-ls-footer"><span>{review ? "Check the amounts before applying" : dirty ? "Unsaved changes" : draft?.updatedAt ? `Last saved ${new Date(draft.updatedAt).toLocaleDateString("en-IN")}` : "No changes made"}</span>{review ? <button type="button" disabled={busy} onClick={() => { setReview(false); setError(""); }}>Back to edit</button> : <button type="button" onClick={close} disabled={busy}>Close</button>}{tab === "policy" && <button type="submit" className="se-ls-save" disabled={!dirty || busy}>{busy ? "Saving…" : review ? "Save & activate" : "Review changes"}</button>}</footer></form>
  </section></div>, document.body);
}
