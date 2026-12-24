// Configured payroll calculations; enrolment is explicitly employee-specific.
const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
function calculateDeductions(salary, attendance, divisor, regularEarnings) {
  const rules = salary.statutory || {};
  const valid = (value, label) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) throw Error(`Invalid ${label}`);
    return amount;
  };
  const ratio = Number(attendance.payableDays || 0) / Number(divisor);
  if (!Number.isFinite(ratio) || ratio < 0) throw Error('Invalid payroll attendance divisor');
  // No earned salary means no automatic payroll contributions for this month.
  if (ratio === 0 && Number(regularEarnings) === 0) return [];
  const basic = (salary.earnings || []).filter(item => ['BASIC', 'BASIC_PAY', 'BASIC_SALARY'].includes(String(item.code || '').toUpperCase()))
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const results = [];
  const add = (code, name, amount) => {
    if (amount > 0) results.push({ code, name, amount, taxable: false, proratable: false, systemGenerated: true });
  };
  if (rules.pfEnabled === true) {
    let wage = valid(rules.pfWageBase ?? basic, 'PF wage base');
    if (rules.pfWageCeiling != null) wage = Math.min(wage, valid(rules.pfWageCeiling, 'PF wage ceiling'));
    const fixed = valid(rules.pfAmount || 0, 'PF fixed amount');
    if (!fixed && !wage) throw Error('PF is enabled: configure basic pay or PF wage base');
    add('PF', 'Provident Fund', fixed ? round(fixed) : Math.round(wage * ratio * 0.12));
  }
  if (rules.esiEnabled === true) {
    const wage = valid(rules.esiWageBase ?? basic, 'ESI contribution wage base');
    const fixed = valid(rules.esiAmount || 0, 'ESI fixed amount');
    if (!fixed && !wage) throw Error('ESI is enabled: configure ESI contribution wages or basic pay');
    add('ESI', 'ESI', fixed ? round(fixed) : Math.ceil(round(wage * ratio * 0.0075)));
  }
  if (rules.tdsEnabled === true) add('TDS', 'TDS', round(valid(rules.monthlyTds || 0, 'monthly TDS')));
  if (rules.swEnabled !== false) add('SW', 'SW deduction', Math.min(35, Math.round(valid(regularEarnings, 'payable salary') * 0.002)));
  return results;
}
module.exports = { calculateDeductions };
