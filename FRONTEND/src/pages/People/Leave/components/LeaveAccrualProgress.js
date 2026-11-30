import React from "react";
import { formatDays } from "../utils/leaveHelpers";
import "./LeaveAccrualProgress.css";

export default function LeaveAccrualProgress({ balance }) {
  const progress = balance?.attendanceAccrual;
  if (!progress) return null;
  if (progress.planId === "HR_STANDARD") {
    const period = `${new Date(`${progress.startsOn}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} – ${new Date(`${progress.endsOn}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`;
    if (progress.method !== "ATTENDANCE") return <section className="se-leave-earned" aria-label="Leave allocation"><div className="se-leave-earned-summary"><div><span>Period allocation</span><strong>{formatDays(progress.maximum)} <small>days</small></strong></div><span className="se-leave-earned-period">{period}</span></div></section>;
    const rate = progress.presentDaysPerCredit;
    const atCap = progress.earned >= progress.maximum;
    const nextTarget = (Math.floor(progress.presentDays / rate) + 1) * rate;
    return <section className="se-leave-earned" aria-label="Attendance earned leave"><div className="se-leave-earned-summary"><div><span>Earned</span><strong>{formatDays(progress.earned)} <small>of {formatDays(progress.maximum)} days</small></strong></div><div><span>Present days</span><strong>{progress.presentDays}</strong></div><span className="se-leave-earned-period">{period}</span></div><div className="se-leave-earned-track" role="progressbar" aria-label="Earned leave towards period limit" aria-valuemin={0} aria-valuemax={progress.maximum} aria-valuenow={progress.earned}><span style={{ width: `${progress.maximum ? Math.min(100, progress.earned / progress.maximum * 100) : 0}%` }} /></div><div className="se-leave-earned-bottom"><span>{formatDays(progress.creditDays || 1)} {(progress.creditDays || 1) === 1 ? "day" : "days"} per {rate} present days</span><span className="se-leave-earned-next">{atCap ? "Period limit reached" : `${nextTarget - progress.presentDays} days to next credit`}</span></div></section>;
  }
  const next = progress.milestones?.find(step => !step.earned);
  const target = next?.presentDays || progress.milestones?.at(-1)?.presentDays || 60;
  const remaining = Math.max(0, target - progress.presentDays);
  return <section className="se-leave-earned" aria-label="Attendance earned leave">
    <div className="se-leave-earned-summary">
      <div><span>Earned</span><strong>{formatDays(progress.earned)} <small>of {formatDays(progress.maximum)} days</small></strong></div>
      <div><span>Present days</span><strong>{progress.presentDays} <small>/ {target}</small></strong></div>
      <span className="se-leave-earned-period">Oct–Dec 2026</span>
    </div>
    <div className="se-leave-earned-track" role="progressbar" aria-label="Attendance towards next leave credit" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(progress.presentDays, target)}><span style={{ width: `${Math.min(100, progress.presentDays / target * 100)}%` }} /></div>
    <div className="se-leave-earned-bottom">
      <div className="se-leave-earned-milestones">{progress.milestones?.map(step => <span key={step.month} className={step.earned ? "is-earned" : ""}><span>{step.month.slice(0, 3)}</span><strong>+{formatDays(step.credit)}</strong></span>)}</div>
      <span className="se-leave-earned-next">{next ? remaining > 0 ? `${remaining} ${remaining === 1 ? "day" : "days"} to next credit` : `Next credit · ${next.month}` : "Quarter complete"}</span>
    </div>
  </section>;
}
