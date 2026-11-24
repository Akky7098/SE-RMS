const mongoose = require("mongoose");
const { PLAN_ID, ESI_PLAN_ID, START_DATE, END_DATE, indiaDate, accrualProgress } = require("./q4Leave2026.rules");

const isPlanEmployee = employee => [PLAN_ID, ESI_PLAN_ID].includes(employee?.leavePlan2026);
const available = b => Number(b.openingBalance || 0) + Number(b.carriedForward || 0) +
  Number(b.accrued || 0) + Number(b.adjustment || 0) - Number(b.used || 0) -
  Number(b.pending || 0) - Number(b.expired || 0);

async function getProgress(employee, asOf = indiaDate(), session) {
  const records = await mongoose.connection.db.collection("attendances").find({
    employeeId: employee._id, businessDate: { $gte: START_DATE, $lte: asOf < END_DATE ? asOf : END_DATE },
    presenceStatus: "PRESENT",
  }, { projection: { businessDate: 1, presenceStatus: 1 }, session }).toArray();
  const config = await require("./leaveSettings.service").getSettings(session);
  return accrualProgress(records, asOf, employee.leavePlan2026, config);
}

// A transaction serializes accrual with leave reservation/approval. Recalculation
// sets the earned total, so repeated reads and corrected attendance never double credit.
async function syncAccrual(employee, asOf = indiaDate()) {
  if (!isPlanEmployee(employee) || asOf < START_DATE) return null;
  const session = await mongoose.startSession();
  let progress;
  try {
    await session.withTransaction(async () => {
      progress = await getProgress(employee, asOf, session);
      const db = mongoose.connection.db;
      const type = await db.collection("leavetypes").findOne({ code: "CL", active: true }, { session });
      if (!type) throw new Error("Active casual leave type is required for the Q4 leave plan.");
      const balance = await db.collection("leavebalances").findOne({ employeeId: employee._id, leaveTypeId: type._id, year: 2026 }, { session });
      if (!balance || balance.attendanceAccrual?.planId !== employee.leavePlan2026) {
        throw new Error("Q4 leave plan balance has not been migrated.");
      }
      if (Number(balance.accrued) === progress.earned && JSON.stringify(balance.attendanceAccrual) === JSON.stringify(progress)) return;
      const before = available(balance);
      const after = available({ ...balance, accrued: progress.earned });
      const now = new Date();
      await db.collection("leavebalances").updateOne({ _id: balance._id }, { $set: {
        accrued: progress.earned, available: after, attendanceAccrual: progress, lastCalculatedAt: now, updatedAt: now,
      } }, { session });
      if (Number(balance.accrued || 0) !== progress.earned) {
        await db.collection("leavebalancetransactions").insertOne({
          employeeId: employee._id, leaveTypeId: type._id, leaveBalanceId: balance._id,
          year: 2026, transactionType: "ACCRUAL", quantity: progress.earned - Number(balance.accrued || 0),
          balanceBefore: before, balanceAfter: after, effectiveDate: asOf,
          reason: "Q4 full-present-day accrual recalculation", reference: employee.leavePlan2026,
          performedBy: null, createdAt: now, updatedAt: now,
        }, { session });
      }
    });
    return progress;
  } finally { await session.endSession(); }
}

function assertPlanRequest(employee, type, fromDate, toDate) {
  if (!isPlanEmployee(employee) || fromDate > END_DATE || toDate < START_DATE) return;
  if (type.code !== "CL") {
    const error = new Error("Only casual leave is available under your October–December 2026 plan.");
    error.statusCode = 400;
    throw error;
  }
  if (fromDate < START_DATE || toDate > END_DATE) {
    const error = new Error("Submit a separate request for dates outside the October–December 2026 plan.");
    error.statusCode = 400;
    throw error;
  }
}

module.exports = { isPlanEmployee, available, getProgress, syncAccrual, assertPlanRequest };
