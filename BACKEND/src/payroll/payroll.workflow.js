// Monthly, reviewed inputs. Attendance and statutory rules remain in the payroll engine.
const amounts = ['openingAdvance', 'advanceIssued', 'advanceRecovery', 'swDeduction', 'fine', 'chequeAmount', 'bhalgarhCash', 'delhiCash', 'mumbaiCash'];
const round = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
function normalizeWorkflow(input = {}) {
  const result = {};
  for (const field of amounts) {
    const value = input[field] ?? 0;
    if (typeof value === 'boolean' || (typeof value !== 'number' && typeof value !== 'string') || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1e9) throw Error(`Invalid ${field}`);
    // Legacy allocation sheets can contain negative cash offsets; all deductions remain non-negative.
    if (!['bhalgarhCash', 'delhiCash', 'mumbaiCash'].includes(field) && Number(value) < 0) throw Error(`${field} cannot be negative`);
    result[field] = round(value);
  }
  if (result.advanceRecovery > round(result.openingAdvance + result.advanceIssued)) throw Error('Advance recovery exceeds available advance balance');
  result.paymentRecorded = input.paymentRecorded === true;
  result.paymentReference = String(input.paymentReference || '').trim();
  if (result.paymentReference.length > 150) throw Error('Payment reference is too long');
  result.payCategory = input.payCategory || 'SALARY';
  if (!['SALARY', 'COMMISSION', 'PROFESSIONAL'].includes(result.payCategory)) throw Error('Invalid pay category');
  result.paymentMode = input.paymentMode || 'BANK';
  if (!['BANK', 'CHEQUE', 'CASH', 'OTHER'].includes(result.paymentMode)) throw Error('Invalid payment mode');
  return result;
}
function applyWorkflow(base, input, adjustments = []) {
  const workflow = normalizeWorkflow(input);
  if (workflow.advanceRecovery && adjustments.some(item => item.type === 'ADVANCE_RECOVERY' && Number(item.amount) > 0)) throw Error('Advance recovery already exists as an adjustment. Use one recovery source only');
  const money = { ...base, deductions: [...base.deductions] };
  // Non-salary workers are exempt from automatic SW. Manual monthly input overrides it.
  if (workflow.payCategory !== 'SALARY' || workflow.swDeduction > 0) {
    money.deductions = money.deductions.filter(item => item.code !== 'SW');
  }
  for (const [field, code, name] of [['advanceRecovery', 'ADVANCE_RECOVERY', 'Advance recovery'], ['swDeduction', 'SW', 'SW deduction'], ['fine', 'FINE', 'Fine']]) {
    if (workflow[field]) money.deductions.push({ code, name, amount: workflow[field], taxable: false, proratable: false, systemGenerated: false });
  }
  money.totalDeductions = round(money.deductions.reduce((total, row) => total + Number(row.amount || 0), 0));
  if (money.totalDeductions > money.grossEarnings) throw Error('Deductions exceed earnings. Resolve before calculating payroll');
  money.netPay = round(money.grossEarnings - money.totalDeductions);
  money.advanceBalance = round(workflow.openingAdvance + workflow.advanceIssued - workflow.advanceRecovery);
  money.paymentAllocated = round(workflow.chequeAmount + workflow.bhalgarhCash + workflow.delhiCash + workflow.mumbaiCash);
  money.paymentDifference = round(money.netPay - money.paymentAllocated);
  money.netPaid = workflow.paymentRecorded ? money.paymentAllocated : 0;
  if (workflow.paymentRecorded && money.paymentDifference !== 0) throw Error('Payment split must equal net pay before marking payment recorded');
  return money;
}
module.exports = { amounts, normalizeWorkflow, applyWorkflow };
