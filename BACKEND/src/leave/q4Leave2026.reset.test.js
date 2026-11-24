const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const { resetLeaveData, LEAVE_COLLECTIONS } = require("../../scripts/q4-leave-2026");
const { PLAN_ID, accrualProgress } = require("./q4Leave2026.rules");

for (const scope of ["eligible", "all"]) test(`fresh reset (${scope}) backs up before deletion and clears used and pending`, async t => {
  const backupPath = path.join(os.tmpdir(), `q4-reset-test-${scope}-${Date.now()}.jsonl`);
  t.after(() => fs.unlinkSync(backupPath));
  const state = { employees: [{ _id: "eligible" }, { _id: "other" }] };
  for (const name of LEAVE_COLLECTIONS) state[name] = [
    { _id: `${name}-1`, employeeId: "eligible", used: 2, pending: 3, status: "APPROVED" },
    { _id: `${name}-2`, employeeId: "other", status: "PENDING_APPROVAL" },
  ];
  const matches = (row, filter) => !filter.employeeId || filter.employeeId.$in.includes(row.employeeId);
  const dbBefore = mongoose.connection.db;
  mongoose.connection.db = { collection(name) { return {
    find: filter => state[name].filter(row => matches(row, filter)),
    deleteMany: async filter => {
      const backup = fs.readFileSync(backupPath, "utf8");
      assert.match(backup, /snapshotComplete/);
      for (const row of state[name].filter(row => matches(row, filter))) assert.ok(backup.includes(row._id));
      const old = state[name].length;
      state[name] = state[name].filter(row => !matches(row, filter));
      return { deletedCount: old - state[name].length };
    },
    insertMany: async rows => state[name].push(...rows),
    updateMany: async () => {},
    bulkWrite: async operations => {
      for (const { updateOne } of operations) Object.assign(state.employees.find(row => row._id === updateOne.filter._id), updateOne.update.$set);
    },
  }; } };
  t.after(() => { mongoose.connection.db = dbBefore; });
  t.mock.method(mongoose, "startSession", async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }));
  const employee = { _id: "eligible", leavePlan2026: PLAN_ID, progress: accrualProgress([], "2026-10-26") };
  const deleted = await resetLeaveData({ employees: [employee], type: { _id: "cl" }, scope, backupPath, asOf: "2026-10-26" });
  assert.equal(deleted.leaverequests, scope === "all" ? 2 : 1);
  assert.equal(state.leaverequests.length, scope === "all" ? 0 : 1);
  assert.equal(state.leaveapprovals.length, scope === "all" ? 0 : 1);
  const fresh = state.leavebalances.find(row => row.employeeId === "eligible");
  assert.equal(fresh.used, 0);
  assert.equal(fresh.pending, 0);
  assert.equal(fresh.available, 0);
  assert.equal(fresh.leaveTypeId, "cl");
  assert.equal(state.employees[0].leavePlan2026, PLAN_ID);
  assert.equal(fs.statSync(backupPath).mode & 0o777, 0o600);
});
