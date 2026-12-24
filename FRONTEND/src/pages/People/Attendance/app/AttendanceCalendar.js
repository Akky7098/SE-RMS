import React, { useMemo } from "react";
import { calendarDays, dateOf, calendarTone, calendarStatus } from "./attendanceAppData";

export default function AttendanceCalendar({ month, records, today, onMonth, onDay, loading = false, personal = false }) {
  const indexed = useMemo(() => new Map(records.map(record => [dateOf(record), record])), [records]);
  const summary = useMemo(() => {
    const statuses = calendarDays(month).filter(date => date && date <= today)
      .map(date => calendarStatus(indexed.get(date), date, today, personal));
    const count = names => statuses.filter(status => names.includes(status)).length;
    return [
      ["Present", count(["Present", "Checked in"]) + count(["Half day"]) * 0.5 +
        (count(["Present", "Checked in", "Half day"]) > 0 ? count(["Week off", "Holiday"]) : 0) +
        statuses.filter((status, i) => status === "On leave" && (() => {
          const date = calendarDays(month).filter(day => day && day <= today)[i];
          return indexed.get(date)?.accountingPresenceStatus === "PRESENT";
        })()).length, "present"],
      ["Half days", count(["Half day"]), "half"],
      ["Absent", count(["Absent", "No attendance"]), "absent"],
      ["On leave", count(["On leave"]), "leave"],
    ];
  }, [indexed, month, today, personal]);
  const moveMonth = offset => {
    const [year, number] = month.split("-").map(Number);
    const date = new Date(Date.UTC(year, number - 1 + offset, 1));
    onMonth(date.toISOString().slice(0, 7));
  };
  return (
    <section className="se-ata-panel" aria-label="Monthly attendance">
      <header className="se-ata-heading">
        <h2>Attendance calendar</h2>
        <button type="button" onClick={() => onMonth(today.slice(0, 7))}>This month</button>
      </header>
      <div className="se-ata-month">
        <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)}>‹</button>
        <label><span className="se-ata-sr">Attendance month</span>
          <input type="month" value={month} required onChange={event => event.target.value && onMonth(event.target.value)} />
        </label>
        <button type="button" aria-label="Next month" onClick={() => moveMonth(1)}>›</button>
      </div>
      {loading ? <p role="status">Loading calendar…</p> : (
        <>
          <div className="se-ata-month-stats">{summary.map(([label, count, tone]) => <div key={label} className={tone}><strong>{count}</strong><span>{label}</span></div>)}</div>
          <p className="se-ata-summary-note">Present includes half-day credits, eligible holidays, week-offs and paid leave.</p>
          <div className="se-ata-calendar">
            {["M", "T", "W", "T", "F", "S", "S"].map((label, index) => <span key={`day-${index}`} className="se-ata-weekday">{label}</span>)}
            {calendarDays(month).map((date, index) => {
              if (!date) return <span key={`blank-${index}`} />;
              const record = indexed.get(date);
              const status = calendarStatus(record, date, today, personal);
              const tone = (status === "Week off" && personal) ? "personal-off"
                : status === "No attendance" ? "absent" : calendarTone(status);
              return (
                <button key={date} type="button" className={`se-ata-day ${tone} ${date === today ? "today" : ""}`}
                  aria-label={`${date}: ${status}`} onClick={() => onDay({ date, record })}>
                  <strong>{Number(date.slice(-2))}</strong>
                  <span aria-hidden="true">{({ Present: "P", "Checked in": "P", Absent: "A", "No attendance": "A", "Half day": "HD", "On leave": "L", Sunday: "WO", "Week off": "WO", Holiday: "HOL", "Missing checkout": "!", Upcoming: "—" })[status] || "·"}</span>
                </button>
              );
            })}
          </div>
          <div className="se-ata-legend">
            {[["present", "Present"], ["absent", personal ? "Absent / No attendance" : "Absent"], ["leave", "Leave"],
              ["half", "Half day"], [personal ? "personal-off" : "off", "Sunday / Week off"],
              ["holiday", "Holiday"], ["missing", "No checkout"],
              ["unknown", "No record / Upcoming"]].map(([tone, label]) => (
              <span key={tone}><i className={`se-ata-key ${tone}`} aria-hidden="true" />{label}</span>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
