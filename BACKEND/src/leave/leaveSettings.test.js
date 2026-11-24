const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const settings = require("./leaveSettings.service");
const { accrualProgress, ESI_PLAN_ID, PLAN_ID } = require("./q4Leave2026.rules");
const { DepartmentMembership } = require("../department/departmentMembership.model");
test("settings defaults preserve ESI 1.75 and non-ESI 3.5 through December", () => {
  for (const [plan, maximum] of [[ESI_PLAN_ID, 1.75], [PLAN_ID, 3.5]]) {
    const result = accrualProgress([], "2027-01-15", plan, settings.defaults());
    assert.equal(result.maximum, maximum);
    assert.equal(result.endsOn, "2026-12-31");
    assert.equal(result.presentDays, 0);
  }
});
test("validates thresholds and credits instead of accepting malformed settings", () => {
  assert.deepEqual(settings.validate(settings.defaults()), settings.defaults());
  for (const invalid of [{ thresholds: [20, 20, 60] }, { thresholds: [0, 40, 60] }, { thresholds: [20.5, 40, 60] }, { esiCredits: [0.5, -1, 0.75] }, { esiCredits: [0.5, 0.5, 0.755] }, { nonEsiCredits: [1, Infinity, 1.5] }, { excludeSundays: "true" }]) {
    assert.throws(() => settings.validate({ ...settings.defaults(), ...invalid }));
  }
});
test("configured values control accrual, Sunday exclusion and the December boundary", () => {
  const config = { ...settings.defaults(), thresholds: [1, 2, 3], esiCredits: [0.25, 0.5, 1] };
  const records = ["2026-10-04", "2026-10-05", "2026-11-02", "2026-12-01", "2027-01-01"].map(businessDate => ({ businessDate, presenceStatus: "PRESENT" }));
  const october = accrualProgress(records, "2026-10-31", ESI_PLAN_ID, config);
  assert.equal(october.presentDays, 1);
  assert.equal(october.earned, 0.25);
  assert.equal(accrualProgress(records, "2027-01-31", ESI_PLAN_ID, config).earned, 1.75);
  assert.equal(accrualProgress(records, "2027-01-31", ESI_PLAN_ID, config).presentDays, 3);
  assert.equal(accrualProgress(records, "2026-10-31", ESI_PLAN_ID, { ...config, excludeSundays: false }).presentDays, 2);
});
test("management authorization uses active HR membership, not legacy ADMIN role", async t => {
  t.mock.method(DepartmentMembership, "find", () => ({ populate() { return this; }, lean: async () => [] }));
  assert.equal(await settings.canManage({ systemRole: "SUPER_ADMIN" }), true);
  assert.equal(await settings.canManage({ _id: "user", role: "ADMIN" }), false);
  await assert.rejects(settings.saveSettings({ _id: "user" }, settings.defaults()), { statusCode: 403 });
  DepartmentMembership.find.mock.restore();
  t.mock.method(DepartmentMembership, "find", filter => {
    assert.deepEqual(filter.role.$in, ["DEPARTMENT_SUPER_ADMIN", "HOD", "ADMIN"]);
    assert.equal(filter.status, "ACTIVE");
    return { populate() { return this; }, lean: async () => [{ department: { code: "HR" } }] };
  });
  assert.equal(await settings.canManage({ _id: "hr" }), true);
});
test("read does not seed data, saving is atomic and stale revisions conflict", async t => {
  const oldDb = mongoose.connection.db;
  let stored = null, writes = 0;
  mongoose.connection.db = { collection: () => ({
    findOne: async () => stored,
    updateOne: async (filter, update, options) => {
      writes++;
      if (stored && filter.revision !== stored.revision) {
        if (options.upsert) throw Object.assign(new Error("duplicate"), { code: 11000 });
        return { matchedCount: 0 };
      }
      stored = { ...update.$set, revision: (stored?.revision || 0) + 1, history: [update.$push.history] };
      return { matchedCount: options.upsert ? 0 : 1, upsertedCount: options.upsert ? 1 : 0 };
    },
  }) };
  t.after(() => { mongoose.connection.db = oldDb; });
  assert.equal((await settings.getSettings()).revision, 0);
  assert.equal(writes, 0);
  const user = { _id: "admin", systemRole: "SUPER_ADMIN" };
  const saved = await settings.saveSettings(user, { ...settings.defaults(), revision: 0 });
  assert.equal(saved.revision, 1);
  assert.equal(stored.history[0].performedBy, "admin");
  await assert.rejects(settings.saveSettings(user, { ...settings.defaults(), revision: 0 }), { statusCode: 409 });
  await assert.rejects(settings.saveSettings(user, { ...settings.defaults(), revision: 3 }), { statusCode: 409 });
});

test("standard activation accepts HR allocations and period without hard-coded CL SL", async t => {
  const oldDb = mongoose.connection.db;
  let stored = null;
  let prepared = 0;
  t.mock.method(require("./standardLeave.service"), "prepareStorage", async () => { prepared++; });
  mongoose.connection.db = { collection: () => ({ findOne: async () => stored, updateOne: async (filter, change) => { stored = { ...change.$set, revision: 1 }; return { upsertedCount: 1 }; } }) };
  t.after(() => { mongoose.connection.db = oldDb; });
  const standard = { startsOn: "2026-11-01", endsOn: "2027-10-31", minimumServiceMonths: 0, allocations: { casual: 8, sick: 9 }, elRules: { esi: { presentDays: 20, creditDays: 1, maximum: 15 }, nonEsi: { presentDays: 20, creditDays: 1, maximum: 15 } }, excludeSundays: true };
  const saved = await settings.saveSettings({ _id: "hr", systemRole: "SUPER_ADMIN" }, { policyType: "STANDARD", standard, revision: 0 });
  assert.equal(prepared, 1);
  assert.deepEqual(saved.standard, standard);
  assert.equal(saved.policyType, "STANDARD");
});
