const { EmployeeAdvance, AdvanceChange } = require('./advance.model');
const { EmployeePayroll } = require('./payroll.model');
const round = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const fail = message => { throw Object.assign(new Error(message), { statusCode: 409 }); };

// Finalized payroll snapshots are the recovery ledger. Drafts never reduce balances.
async function recovered(ids, session) {
  const rows = await EmployeePayroll.find({ locked: true, 'advanceAllocations.advanceId': { $in: ids } })
    .select('advanceAllocations payrollMonth').session(session || null).lean();
  const totals = new Map();
  for (const row of rows) for (const allocation of row.advanceAllocations || []) {
    const id = String(allocation.advanceId);
    totals.set(id, round((totals.get(id) || 0) + allocation.amount));
  }
  return totals;
}

async function plan(employeeId, payrollMonth, payrollRunId, session) {
  const loans = await EmployeeAdvance.find({ employeeId, status: 'APPROVED', startMonth: { $lte: payrollMonth } })
    .sort({ advanceDate: 1, _id: 1 }).session(session || null).lean();
  if (!loans.length) return { managed: false, allocations: [], openingAdvance: 0, advanceIssued: 0, advanceRecovery: 0 };
  const finalized = await EmployeePayroll.findOne({ employeeId, locked: true, payrollMonth: { $gte: payrollMonth }, payrollRunId: { $ne: payrollRunId } })
    .select('_id').session(session || null).lean();
  if (finalized) fail('Advance payroll must be processed in month order; this or a later month is already finalized');
  const paid = await recovered(loans.map(row => row._id), session);
  const changes = await AdvanceChange.find({ advanceId: { $in: loans.map(row => row._id) }, payrollMonth, status: 'APPROVED' })
    .sort({ reviewedAt: 1, _id: 1 }).session(session || null).lean();
  const overrides = new Map(changes.map(row => [String(row.advanceId), row.amount]));
  const result = { managed: true, allocations: [], openingAdvance: 0, advanceIssued: 0, advanceRecovery: 0 };
  for (const loan of loans) {
    const remaining = round(Math.max(0, loan.totalAmount - loan.previouslyDeducted - (paid.get(String(loan._id)) || 0)));
    const scheduled = overrides.get(String(loan._id)) ?? loan.monthlyDeduction;
    const amount = round(Math.min(remaining, scheduled));
    const key = loan.advanceDate.slice(0, 7) === payrollMonth ? 'advanceIssued' : 'openingAdvance';
    result[key] = round(result[key] + remaining);
    result.advanceRecovery = round(result.advanceRecovery + amount);
    result.allocations.push({ advanceId: loan._id, amount });
  }
  return result;
}

function workflowFor(workflow, schedule) {
  if (!schedule.managed) return workflow;
  return { ...workflow, openingAdvance: schedule.openingAdvance, advanceIssued: schedule.advanceIssued, advanceRecovery: schedule.advanceRecovery };
}

async function validateFinalization(run, session) {
  const rows = await EmployeePayroll.find({ payrollRunId: run._id }).session(session).lean();
  for (const row of rows) {
    // Serialize approvals and finalization touching the same employee's advances.
    await EmployeeAdvance.updateMany({ employeeId: row.employeeId, status: 'APPROVED' }, { $inc: { revision: 1 } }, { session });
    const schedule = await plan(row.employeeId, run.payrollMonth, run._id, session);
    if (!schedule.managed && !(row.advanceAllocations || []).length) continue;
    const actual = (row.advanceAllocations || []).map(x => `${x.advanceId}:${x.amount}`).sort().join('|');
    const expected = schedule.allocations.map(x => `${x.advanceId}:${x.amount}`).sort().join('|');
    const workflow = row.monthlyWorkflow || {};
    if (actual !== expected || ['openingAdvance', 'advanceIssued', 'advanceRecovery'].some(key => round(workflow[key] || 0) !== schedule[key])) {
      fail('Approved advance deductions changed. Regenerate and review payroll before finalizing');
    }
  }
}
module.exports = { recovered, plan, workflowFor, validateFinalization, round };
