export const idOf = value => typeof value === "string" ? value : value?._id || value?.id || "";
export const employeeIdOf = record => idOf(record?.employeeId) || idOf(record?.employeeSnapshot?.employeeId) || idOf(record?.employee) || (!record?.employeeSnapshot && !record?.money ? idOf(record) : "");
export function currentSalary(history = [], date = new Date().toISOString().slice(0, 10)) {
  return history.filter(item => ["ACTIVE", "LOCKED", "SUPERSEDED"].includes(item.status) && String(item.effectiveFrom).slice(0, 10) <= date && (!item.effectiveTo || String(item.effectiveTo).slice(0, 10) >= date))
    .sort((a, b) => String(b.effectiveFrom).localeCompare(String(a.effectiveFrom)))[0] || null;
}
