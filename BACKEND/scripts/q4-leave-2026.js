// Preview: node scripts/q4-leave-2026.js --scope=eligible|all
// Apply: append --apply. An immutable local backup is written before the transaction.
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const { PLAN_ID, ESI_PLAN_ID, indiaDate, eligibleEmployee } = require("../src/leave/q4Leave2026.rules");
const { getProgress } = require("../src/leave/q4Leave2026.service");
const APPLY = process.argv.includes("--apply");
const scope = process.argv.find(arg => arg.startsWith("--scope="))?.split("=")[1] || "eligible";
const LEAVE_COLLECTIONS = ["leaverequests", "leaveapprovals", "leavebalancetransactions", "leavebalances"];
const backupLine = value => JSON.stringify(mongoose.mongo.BSON.EJSON.serialize(value, { relaxed: false })) + "\n";

async function resetLeaveData({ employees, type, scope, backupPath, asOf }) {
  if (!["eligible", "all"].includes(scope)) throw new Error("Scope must be eligible or all");
  const db = mongoose.connection.db;
  const ids = employees.map(employee => employee._id);
  const filter = scope === "all" ? {} : { employeeId: { $in: ids } };
  // Exclusive creation prevents replacing a prior backup. Back up ALL previous
  // fields, including request approval tokens and transactions, before deleting.
  const fd = fs.openSync(backupPath, "wx", 0o600);
  const session = await mongoose.startSession();
  const deleted = {};
  try {
    await session.withTransaction(async () => {
      // Back up and delete from the same database snapshot. Transaction retries
      // append a new snapshot marker; no document can be deleted without a copy.
      fs.writeSync(fd, JSON.stringify({ kind: "snapshotStart", scope, asOf, createdAt: new Date(), employeeIds: ids }) + "\n");
      for (const name of LEAVE_COLLECTIONS) {
        for await (const document of db.collection(name).find(filter, { session })) {
          fs.writeSync(fd, backupLine({ collection: name, document }));
        }
      }
      for await (const document of db.collection("employees").find(scope === "all" ? {} : { _id: { $in: ids } }, {
        projection: { employeeCode: 1, leavePlan2026: 1 }, session,
      })) fs.writeSync(fd, backupLine({ collection: "employeePlanBeforeReset", document }));
      fs.writeSync(fd, JSON.stringify({ kind: "snapshotComplete" }) + "\n");
      fs.fsyncSync(fd);
      for (const name of LEAVE_COLLECTIONS) {
        deleted[name] = (await db.collection(name).deleteMany(filter, { session })).deletedCount;
      }
      const now = new Date();
      const balances = employees.map(employee => ({
        _id: new mongoose.Types.ObjectId(), employeeId: employee._id, leaveTypeId: type._id, year: 2026,
        openingBalance: 0, carriedForward: 0, accrued: employee.progress.earned,
        adjustment: 0, used: 0, pending: 0, expired: 0, available: employee.progress.earned,
        attendanceAccrual: employee.progress, archivedByPlan: null, lastCalculatedAt: now,
        createdBy: null, updatedBy: null, createdAt: now, updatedAt: now,
      }));
      if (balances.length) await db.collection("leavebalances").insertMany(balances, { session });
      if (scope === "all") await db.collection("employees").updateMany({ leavePlan2026: { $in: [PLAN_ID, ESI_PLAN_ID] } }, { $unset: { leavePlan2026: "" } }, { session });
      if (employees.length) await db.collection("employees").bulkWrite(employees.map(employee => ({ updateOne: {
        filter: { _id: employee._id }, update: { $set: { leavePlan2026: employee.leavePlan2026, updatedAt: now } },
      } })), { session });
      // New-plan opening entries only; all previous audit records are in the backup.
      if (balances.length) await db.collection("leavebalancetransactions").insertMany(balances.map(balance => ({
        employeeId: balance.employeeId, leaveTypeId: type._id, leaveBalanceId: balance._id,
        year: 2026, transactionType: "OPENING", quantity: balance.accrued, balanceBefore: 0,
        balanceAfter: balance.available, effectiveDate: asOf,
        reason: "Fresh October–December 2026 attendance-earned casual leave plan; old leave history reset as instructed",
        reference: balance.attendanceAccrual.planId, performedBy: null, createdAt: now, updatedAt: now,
      })), { session });
    });
    return deleted;
  } finally { fs.closeSync(fd); await session.endSession(); }
}

async function main() {
  if (!["eligible", "all"].includes(scope)) throw new Error("Use --scope=eligible or --scope=all");
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000, autoIndex: false });
  const db = mongoose.connection.db;
  if (process.argv.includes("--verify")) {
    const type = await db.collection("leavetypes").findOne({ code: "CL", active: true });
    const summary = {
      requests: await db.collection("leaverequests").countDocuments({}),
      approvals: await db.collection("leaveapprovals").countDocuments({}),
      balances: await db.collection("leavebalances").countDocuments({}),
      transactions: await db.collection("leavebalancetransactions").countDocuments({}),
      nonEsiEmployees: await db.collection("employees").countDocuments({ leavePlan2026: PLAN_ID }),
      esiEmployees: await db.collection("employees").countDocuments({ leavePlan2026: ESI_PLAN_ID }),
      unexpectedBalances: await db.collection("leavebalances").countDocuments({ $or: [
        { leaveTypeId: { $ne: type._id } }, { year: { $ne: 2026 } }, { used: { $ne: 0 } }, { pending: { $ne: 0 } },
      ] }),
    };
    console.log(JSON.stringify({ verification: summary }, null, 2));
    return;
  }
  if (APPLY && await db.collection("employees").countDocuments({ leavePlan2026: { $in: [PLAN_ID, ESI_PLAN_ID] } })) {
    throw new Error("The Q4 plan is already activated. Refusing to erase new leave history on a repeated migration.");
  }
  const asOf = indiaDate();
  const now = new Date();
  const type = await db.collection("leavetypes").findOne({ code: "CL", active: true });
  if (!type) throw new Error("Active casual leave type not found");
  const employees = await db.collection("employees").find({ status: "ACTIVE" }, { projection: {
    employeeCode: 1, fullName: 1, status: 1, joiningDate: 1, leavePlan2026: 1,
  } }).sort({ employeeCode: 1 }).toArray();
  const salaries = await db.collection("employeesalarystructures").find({
    status: { $in: ["ACTIVE", "LOCKED", "SUPERSEDED"] }, effectiveFrom: { $lte: now },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gte: now } }],
  }, { projection: { employeeId: 1, "statutory.esiEnabled": 1, effectiveFrom: 1 } }).sort({ effectiveFrom: -1 }).toArray();
  const salaryById = new Map();
  for (const salary of salaries) if (!salaryById.has(String(salary.employeeId))) salaryById.set(String(salary.employeeId), salary);
  const planned = [], skipped = [];
  for (const employee of employees) {
    const esi = salaryById.get(String(employee._id))?.statutory?.esiEnabled;
    if (!eligibleEmployee(employee, esi)) {
      skipped.push({ code: employee.employeeCode, name: employee.fullName, reason: typeof esi !== "boolean" ? "Unknown ESI" : !employee.joiningDate ? "Missing joining date" : "Less than six months on 1 October" });
      continue;
    }
    const item = { ...employee, esi, leavePlan2026: esi ? ESI_PLAN_ID : PLAN_ID };
    item.progress = await getProgress(item, asOf);
    planned.push(item);
  }
  const filter = scope === "all" ? {} : { employeeId: { $in: planned.map(employee => employee._id) } };
  const previousRecords = {};
  for (const name of LEAVE_COLLECTIONS) previousRecords[name] = await db.collection(name).countDocuments(filter);
  const requestStatuses = await db.collection("leaverequests").aggregate([{ $match: filter }, { $group: { _id: "$status", count: { $sum: 1 } } }]).toArray();
  const summary = { mode: APPLY ? "APPLIED" : "DRY RUN", scope, asOf, eligible: planned.length,
    nonEsi: planned.filter(row => !row.esi).length, esi: planned.filter(row => row.esi).length,
    skipped: skipped.length, previousRecords, requestStatuses,
  };
  if (APPLY) {
    fs.mkdirSync(path.dirname(backupPath), { recursive: true, mode: 0o700 });
    summary.deleted = await resetLeaveData({ employees: planned, type, scope, backupPath, asOf });
  }
  const rows = planned.map(employee => ({ code: employee.employeeCode, name: employee.fullName, esi: employee.esi,
    joiningDate: indiaDate(employee.joiningDate), presentDays: employee.progress.presentDays,
    earned: employee.progress.earned, maximum: employee.progress.maximum,
    newClAvailable: employee.progress.earned, used: 0, pending: 0,
  }));
  fs.writeFileSync(reportPath, JSON.stringify({ summary, rows, skipped }, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ ...summary, reportPath, backupPath: APPLY ? backupPath : undefined }, null, 2));
}
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const reportPath = `/private/tmp/q4-leave-2026-${APPLY ? "applied" : "preview"}-${runId}.json`;
const backupPath = path.resolve(__dirname, "../../.local-backups", `q4-leave-2026-backup-${runId}.jsonl`);
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
module.exports = { resetLeaveData, LEAVE_COLLECTIONS };
