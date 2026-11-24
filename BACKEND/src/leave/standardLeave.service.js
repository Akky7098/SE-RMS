const mongoose = require("mongoose");
const { calculateStandardLeave, eligibleForStandard, periodKey, elRule } = require("./standardLeave.rules");
const { indiaDate } = require("./q4Leave2026.rules");
const { available } = require("./q4Leave2026.service");
const error = message => Object.assign(new Error(message), { statusCode: 400 });
function assertRequest(employee, type, from, to, settings) {
  if (settings.policyType !== "STANDARD") return false;
  const config = settings.standard;
  if (from < config.startsOn || to > config.endsOn) throw error("Choose leave dates within the configured leave year.");
  if (!["CL", "SL", "EL"].includes(type.code)) throw error("Only casual, sick and earned leave are available under your leave policy.");
  return true;
}
function policy(type, settings, group) {
  return { _id: null, name: "HR leave configuration", allowHalfDay: true, minLeaveDays: 0.5, maxLeaveDays: null,
    advanceNoticeDays: 0, allowEmergencyOverride: false, accrualType: type.code === "EL" ? "WORKED_DAYS" : "ANNUAL",
    annualEntitlement: type.code === "EL" ? elRule(settings.standard, group)?.maximum || 0 : 0, approvalRequired: true };
}
async function sync(employee, settings, asOf = indiaDate()) {
  if (settings.policyType !== "STANDARD") return null;
  if (!eligibleForStandard(employee, settings.standard)) return null;
  const group = await employeeGroup(employee);
  const config = settings.standard;
  if (asOf < config.startsOn) return null;
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const active = await require("./leaveSettings.service").getSettings(session);
      if (active.policyType !== "STANDARD" || active.revision !== settings.revision) throw Object.assign(new Error("Leave policy changed. Refresh and try again."), { statusCode: 409 });
      const db = mongoose.connection.db;
      const records = await db.collection("attendances").find({ employeeId: employee._id, businessDate: { $gte: config.startsOn, $lte: asOf < config.endsOn ? asOf : config.endsOn }, presenceStatus: "PRESENT" }, { projection: { businessDate: 1, presenceStatus: 1 }, session }).toArray();
      result = calculateStandardLeave(records, group, config, asOf);
      const year = Number(config.startsOn.slice(0, 4));
      const key = periodKey(config);
      for (const code of ["CL", "SL", "EL"]) {
        if (code === "EL" && !group) continue;
        // Type definitions are created during explicit HR activation.
        const type = await db.collection("leavetypes").findOne({ code }, { session });
        if (!type) throw new Error("Activate leave settings before calculating balances.");
        let balance = await db.collection("leavebalances").findOne({ employeeId: employee._id, leaveTypeId: type._id, year, policyPeriod: key }, { session });
        // Amending an overlapping period retains the original usage and reservations.
        // A non-overlapping period receives a separate balance.
        if (!balance) {
          const overlaps = await db.collection("leavebalances").find({ employeeId: employee._id, leaveTypeId: type._id,
            "attendanceAccrual.startsOn": { $lte: config.endsOn }, "attendanceAccrual.endsOn": { $gte: config.startsOn },
          }, { session }).limit(2).toArray();
          if (overlaps.length > 1) throw error("This leave period overlaps multiple existing balances. Choose a separate period.");
          balance = overlaps[0];
          if (balance && !balance.policyPeriod) {
            await db.collection("leaverequests").updateMany({ employeeId: employee._id, leaveTypeId: type._id, balanceId: null, fromDate: { $gte: `${balance.year}-01-01`, $lte: `${balance.year}-12-31` } }, { $set: { balanceId: balance._id } }, { session });
          }
        }
        const metadata = { ...result[code], planId: "HR_STANDARD", policyRevision: settings.revision, startsOn: config.startsOn, endsOn: config.endsOn, asOf, presentDays: result.presentDays, excludeSundays: result.excludeSundays };
        const oldEarned = Number(balance?.accrued || 0);
        if (balance && balance.policyPeriod === key && oldEarned === metadata.earned && JSON.stringify(balance.attendanceAccrual) === JSON.stringify(metadata) && !balance.archivedByPlan) continue;
        const now = new Date();
        if (!balance) {
          balance = { _id: new mongoose.Types.ObjectId(), employeeId: employee._id, leaveTypeId: type._id, year, policyPeriod: key, openingBalance: 0, carriedForward: 0, accrued: 0, adjustment: 0, used: 0, pending: 0, expired: 0, available: 0, createdAt: now };
          await db.collection("leavebalances").insertOne(balance, { session });
        }
        const next = available({ ...balance, accrued: metadata.earned });
        await db.collection("leavebalances").updateOne({ _id: balance._id }, { $set: { year, policyPeriod: key, accrued: metadata.earned, available: next, attendanceAccrual: metadata, archivedByPlan: null, updatedAt: now, lastCalculatedAt: now } }, { session });
        if (oldEarned !== metadata.earned) await db.collection("leavebalancetransactions").insertOne({ employeeId: employee._id, leaveTypeId: type._id, leaveBalanceId: balance._id, year, transactionType: "ACCRUAL", quantity: metadata.earned - oldEarned, balanceBefore: available(balance), balanceAfter: next, effectiveDate: asOf, reason: "HR configured leave allocation / attendance accrual", reference: "HR_STANDARD", performedBy: null, createdAt: now, updatedAt: now }, { session });
      }
    });
    return result;
  } finally { await session.endSession(); }
}
async function employeeGroup(employee) {
  const { EmployeeSalaryStructure } = require("../payroll/payroll.model");
  const now = new Date();
  const salary = await EmployeeSalaryStructure.findOne({ employeeId: employee._id, status: { $in: ["ACTIVE", "LOCKED", "SUPERSEDED"] }, effectiveFrom: { $lte: now }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: now } }] }).sort({ effectiveFrom: -1, _id: -1 }).select("statutory.esiEnabled").lean();
  const esi = salary?.statutory?.esiEnabled;
  return typeof esi === "boolean" ? esi ? "esi" : "nonEsi" : null;
}
async function prepareStorage() {
  const balances = mongoose.connection.db.collection("leavebalances");
  // Install the stronger period-aware constraint before removing the old one.
  // This runs only on HR's explicit activation, and is safe to repeat.
  await balances.createIndex({ employeeId: 1, leaveTypeId: 1, year: 1, policyPeriod: 1 }, { unique: true });
  const indexes = await balances.indexes();
  for (const index of indexes) {
    if (index.unique && Object.keys(index.key).length === 3 && index.key.employeeId === 1 && index.key.leaveTypeId === 1 && index.key.year === 1) await balances.dropIndex(index.name);
  }
  for (const code of ["CL", "SL", "EL"]) {
    await mongoose.connection.db.collection("leavetypes").updateOne({ code }, {
      $set: { active: true, isPaid: true, requiresBalance: true, allowNegativeBalance: false, allowHalfDay: true },
      $setOnInsert: { name: { CL: "Casual Leave", SL: "Sick Leave", EL: "Earned Leave" }[code], shortName: code, displayOrder: { CL: 1, SL: 2, EL: 3 }[code], category: "PAID", createdAt: new Date(), updatedAt: new Date() },
    }, { upsert: true });
  }
}
module.exports = { assertRequest, policy, sync, employeeGroup, prepareStorage };
