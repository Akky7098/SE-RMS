const PLAN_ID = "NON_ESI_CL_2026_Q4";
const ESI_PLAN_ID = "ESI_CL_2026_Q4";
const START_DATE = "2026-10-01";
const END_DATE = "2026-12-31";
const JOINING_CUTOFF = "2026-04-01";

function indiaDate(value = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

function eligibleEmployee(employee, esiEnabled) {
  const joined = employee.joiningDate && indiaDate(employee.joiningDate);
  return employee.status === "ACTIVE" && typeof esiEnabled === "boolean" && Boolean(joined) && joined <= JOINING_CUTOFF;
}

function isFullPresentDay(record, asOf, excludeSundays = true) {
  const date = record.businessDate;
  if (!date || date < START_DATE || date > END_DATE || date > asOf) return false;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  // The marked daily status is authoritative. Exception flags are handled by
  // attendance and must not turn a PRESENT day into a different leave status.
  return (!excludeSundays || weekday !== 0) && record.presenceStatus === "PRESENT";
}

function accrualProgress(records, asOf = indiaDate(), planId = PLAN_ID, config) {
  const factor = planId === ESI_PLAN_ID ? 0.5 : 1;
  const presentDays = new Set(records.filter(row => isFullPresentDay(row, asOf, config?.excludeSundays ?? true)).map(row => row.businessDate)).size;
  const milestones = [
    { month: "October", opensOn: "2026-10-01", presentDays: 20, credit: 1 },
    { month: "November", opensOn: "2026-11-01", presentDays: 40, credit: 1 },
    { month: "December", opensOn: "2026-12-01", presentDays: 60, credit: 1.5 },
  ].map((step, index) => {
    const threshold = config?.thresholds[index] ?? step.presentDays;
    const credit = config ? (planId === ESI_PLAN_ID ? config.esiCredits : config.nonEsiCredits)[index] : step.credit * factor;
    return { ...step, presentDays: threshold, credit, earned: asOf >= step.opensOn && presentDays >= threshold };
  });
  return {
    planId, asOf, startsOn: START_DATE, endsOn: END_DATE,
    maximum: Math.round(milestones.reduce((sum, step) => sum + step.credit, 0) * 100) / 100, presentDays,
    excludeSundays: config?.excludeSundays ?? true,
    earned: Math.round(milestones.reduce((sum, step) => sum + (step.earned ? step.credit : 0), 0) * 100) / 100,
    milestones,
  };
}

module.exports = { PLAN_ID, ESI_PLAN_ID, START_DATE, END_DATE, JOINING_CUTOFF, indiaDate, eligibleEmployee, isFullPresentDay, accrualProgress };
