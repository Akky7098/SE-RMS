// Payroll-only monthly corrections. Never writes biometric punches or daily attendance.
function normalizeDays(input, calendarDays) {
  if (!input || typeof input !== 'object') throw Error('Invalid payroll day adjustment');
  // New inputs separate full-day leave from the unpaid half-day portions.
  // Existing saved overrides retain their total-LOP meaning.
  const suppliedFullLeave = input.fullLeaveDays !== undefined;
  const normalizedInput = suppliedFullLeave
    ? { ...input, unpaidDays: Number(input.fullLeaveDays) + Number(input.halfDays) / 2 }
    : input;
  if (suppliedFullLeave && (input.fullLeaveDays === '' || input.fullLeaveDays == null || typeof input.fullLeaveDays === 'boolean' || !Number.isFinite(Number(input.fullLeaveDays)) || Number(input.fullLeaveDays) < 0 || !Number.isInteger(Number(input.fullLeaveDays) * 2))) {
    throw Error('Full-day leave must be a non-negative number in half-day steps');
  }
  const result = {};
  for (const key of ['payableDays', 'halfDays', 'unpaidDays']) {
    const raw = normalizedInput[key];
    const value = Number(raw);
    if (raw === '' || raw == null || typeof raw === 'boolean' || !Number.isFinite(value) || value < 0 || value > calendarDays || !Number.isInteger(value * 2)) {
      throw Error(`${key} must be between 0 and ${calendarDays}, in half-day steps`);
    }
    result[key] = value;
  }
  if (Math.abs(result.payableDays + result.unpaidDays - calendarDays) > 0.001) throw Error('Payable days plus unpaid days must equal calendar days');
  if (!Number.isInteger(result.halfDays) || result.halfDays * 0.5 > result.payableDays || result.halfDays * 0.5 > result.unpaidDays) throw Error('Half-day count is inconsistent with payable/unpaid days');
  result.fullLeaveDays = result.unpaidDays - result.halfDays / 2;
  return result;
}
function applyDays(snapshot, correction) {
  if (!correction) return snapshot;
  const days = normalizeDays(correction, snapshot.calendarDays);
  snapshot.payableDays = days.payableDays;
  snapshot.lopDays = days.unpaidDays;
  snapshot.halfDays = days.halfDays;
  return snapshot;
}
module.exports = { normalizeDays, applyDays };
