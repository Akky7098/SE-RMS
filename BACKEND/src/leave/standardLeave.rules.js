const { indiaDate } = require("./q4Leave2026.rules");
const roundDays = value => Math.round(value * 100) / 100;
function validateStandardPolicy(input) {
  const fail = message => { throw Object.assign(new Error(message), { statusCode: 400 }); };
  const dateOnly = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!dateOnly(input?.startsOn) || !dateOnly(input?.endsOn) || input.endsOn < input.startsOn) fail("Enter a valid leave-year date range.");
  const days = (Date.parse(input.endsOn) - Date.parse(input.startsOn)) / 86400000 + 1;
  if (days > 366) fail("A leave year cannot exceed 366 days.");
  const result = { startsOn: input.startsOn, endsOn: input.endsOn, allocations: {}, elRules: {} };
  const validDays = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 366 && roundDays(value) === value;
  for (const type of ["casual", "sick"]) {
    const value = input.allocations?.[type];
    if (!validDays(value)) fail("Enter a casual and sick leave amount that applies to all eligible employees.");
    result.allocations[type] = value;
  }
  for (const group of ["esi", "nonEsi"]) {
    const rule = input.elRules?.[group];
    if (!Number.isInteger(rule?.presentDays) || rule.presentDays < 1 || rule.presentDays > 366) fail("Present days must be a whole number between 1 and 366 for each EL rule.");
    if (!validDays(rule.creditDays) || rule.creditDays <= 0) fail("Enter how many EL days each attendance milestone earns.");
    if (!validDays(rule.maximum)) fail("Enter a valid EL limit for each employee group.");
    result.elRules[group] = { presentDays: rule.presentDays, creditDays: rule.creditDays, maximum: rule.maximum };
  }
  if (typeof input.excludeSundays !== "boolean") fail("Select whether Sundays are excluded.");
  const minimumServiceMonths = input.minimumServiceMonths ?? 6;
  if (!Number.isInteger(minimumServiceMonths) || minimumServiceMonths < 0 || minimumServiceMonths > 120) fail("Minimum service must be between 0 and 120 months.");
  return { ...result, minimumServiceMonths, excludeSundays: input.excludeSundays };
}
function calculateStandardLeave(records, group, config, asOf = indiaDate()) {
  const presentDays = new Set(records.filter(record => {
    const date = record.businessDate;
    return date && date >= config.startsOn && date <= config.endsOn && date <= asOf && record.presenceStatus === "PRESENT" &&
      (!config.excludeSundays || new Date(`${date}T00:00:00Z`).getUTCDay() !== 0);
  }).map(record => record.businessDate)).size;
  const active = asOf >= config.startsOn;
  // Older activated policies keep their values until HR explicitly saves the
  // new shared-allocation form. New policies never split CL/SL by ESI.
  const allocation = config.allocations.casual !== undefined ? config.allocations : config.allocations[group] || { casual: 0, sick: 0 };
  const rule = elRule(config, group);
  return {
    startsOn: config.startsOn, endsOn: config.endsOn, asOf, presentDays, excludeSundays: config.excludeSundays,
    CL: { earned: active ? allocation.casual : 0, maximum: allocation.casual, method: "ALLOCATION" },
    SL: { earned: active ? allocation.sick : 0, maximum: allocation.sick, method: "ALLOCATION" },
    EL: { earned: active && rule ? roundDays(Math.min(rule.maximum, Math.floor(presentDays / rule.presentDays) * rule.creditDays)) : 0, maximum: rule?.maximum || 0, method: "ATTENDANCE", presentDaysPerCredit: rule?.presentDays || 20, creditDays: rule?.creditDays || 1, groupKnown: Boolean(rule) },
  };
}
function eligibleForStandard(employee, config) {
  if (employee?.status !== "ACTIVE" || !employee.joiningDate) return false;
  const joined = indiaDate(employee.joiningDate);
  if (!joined || joined > config.startsOn) return false;
  const date = new Date(`${joined}T00:00:00Z`);
  const targetMonth = date.getUTCMonth() + (config.minimumServiceMonths ?? 6);
  const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), targetMonth + 1, 0)).getUTCDate();
  const eligibleOn = new Date(Date.UTC(date.getUTCFullYear(), targetMonth, Math.min(date.getUTCDate(), monthEnd))).toISOString().slice(0, 10);
  return eligibleOn <= config.startsOn;
}
function elRule(config, group) {
  if (!["esi", "nonEsi"].includes(group)) return null;
  return config.elRules?.[group] || { presentDays: config.elPresentDays, creditDays: 1, maximum: config.elMaximum };
}
const periodKey = config => `${config.startsOn}_${config.endsOn}`;
module.exports = { validateStandardPolicy, calculateStandardLeave, eligibleForStandard, periodKey, elRule };
