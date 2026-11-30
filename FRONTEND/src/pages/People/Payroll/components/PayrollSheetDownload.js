import React, { useEffect, useRef, useState } from "react";
import { downloadPayrollSheet } from "../../../../services/payrollService";
import "./PayrollSheetDownload.css";

export default function PayrollSheetDownload({ run, disabled = false, className = "se-payroll-btn se-payroll-btn--primary" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const container = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    const close = event => {
      if (!container.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const download = async report => {
    setOpen(false);
    setBusy(true);
    setError("");
    try {
      await downloadPayrollSheet(run, report);
    } catch (cause) {
      setError(cause.message || "Download failed. Please try again.");
    } finally {
      setBusy(false);
      trigger.current?.focus();
    }
  };

  return (
    <div ref={container} className="se-payroll-download" onKeyDown={event => {
      if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
    }}>
      <button ref={trigger} type="button" className={className} disabled={disabled || busy || !run?._id || run.status === "DRAFT"} aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {busy ? "Downloading…" : "Download Payroll Sheet ▾"}
      </button>
      {open && <div className="se-payroll-download__options" role="group" aria-label="Payroll download options">
        <button type="button" onClick={() => download("management")}>Download Management Sheet</button>
        <button type="button" onClick={() => download("department")}>Download Department Sheet</button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
