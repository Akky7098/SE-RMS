const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const service = require("./standardLeave.service");
const { EmployeeSalaryStructure } = require("../payroll/payroll.model");
const { eligibleForStandard } = require("./standardLeave.rules");
const config = { startsOn: "2026-10-01", endsOn: "2026-12-31", minimumServiceMonths: 6, allocations: { casual: 7, sick: 8 }, elRules: { esi: { presentDays: 20, creditDays: 1, maximum: 15 }, nonEsi: { presentDays: 20, creditDays: 1, maximum: 15 } }, excludeSundays: false };
const employee = { _id: "employee", status: "ACTIVE", joiningDate: "2026-01-01" };
const query = value => ({ sort() { return this; }, select() { return this; }, lean: async () => value });
test("eligibility follows HR's period and service setting", () => {
  assert.equal(eligibleForStandard(employee, config), true);
  assert.equal(eligibleForStandard({ ...employee, joiningDate: "2026-04-02" }, config), false);
  assert.equal(eligibleForStandard({ ...employee, joiningDate: "2026-09-01" }, { ...config, minimumServiceMonths: 0 }), true);
  assert.equal(eligibleForStandard({ ...employee, status: "INACTIVE" }, config), false);
  assert.equal(eligibleForStandard({ ...employee, joiningDate: null }, config), false);
});
test("standard request guard allows CL, SL, EL only and enforces the HR dates", () => {
  for (const code of ["CL", "SL", "EL"]) assert.equal(service.assertRequest(employee, { code }, config.startsOn, config.endsOn, { policyType: "STANDARD", standard: config }), true);
  assert.throws(() => service.assertRequest(employee, { code: "LWP" }, config.startsOn, config.endsOn, { policyType: "STANDARD", standard: config }), /Only casual, sick and earned/);
  assert.throws(() => service.assertRequest(employee, { code: "CL" }, "2026-09-30", config.endsOn, { policyType: "STANDARD", standard: config }), /configured leave year/);
});
test("unknown ESI never silently receives non-ESI benefits", async t => {
  t.mock.method(EmployeeSalaryStructure, "findOne", () => query({ statutory: {} }));
  assert.equal(await service.employeeGroup(employee), null);

});
test("sync retains usage, is idempotent, amends overlaps and separates new periods", async t => {
  t.mock.method(EmployeeSalaryStructure, "findOne", () => query({ statutory: { esiEnabled: true } }));
  t.mock.method(mongoose, "startSession", async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }));
  let activeRevision = 1;
  t.mock.method(require("./leaveSettings.service"), "getSettings", async () => ({ policyType: "STANDARD", revision: activeRevision }));
  const oldDb = mongoose.connection.db;
  const balances = [{ _id: "oldCL", employeeId: employee._id, leaveTypeId: "CL", year: 2026, accrued: 0, used: 0.5, pending: 0.5, attendanceAccrual: { startsOn: config.startsOn, endsOn: config.endsOn } }];
  const audits = [], links = [];
  let writes = 0;
  const records = Array.from({ length: 40 }, (_, i) => ({ businessDate: new Date(Date.UTC(2026, 9, i + 1)).toISOString().slice(0, 10), presenceStatus: "PRESENT" }));
  const valueAt = (row, key) => key.split(".").reduce((value, part) => value?.[part], row);
  const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
    const actual = valueAt(row, key);
    if (value === null) return actual == null;
    if (value && typeof value === "object" && !(value instanceof mongoose.Types.ObjectId)) return (!value.$lte || actual <= value.$lte) && (!value.$gte || actual >= value.$gte);
    return String(actual) === String(value);
  });
  mongoose.connection.db = { collection(name) {
    if (name === "attendances") return { find: () => ({ toArray: async () => records }) };
    if (name === "leavetypes") return { findOne: async filter => ({ _id: filter.code, code: filter.code }) };
    if (name === "leaverequests") return { updateMany: async (filter, change) => links.push(change.$set.balanceId) };
    if (name === "leavebalancetransactions") return { insertOne: async row => audits.push(row) };
    if (name === "leavebalances") return {
      findOne: async filter => balances.find(row => matches(row, filter)),
      find: filter => ({ limit() { return this; }, toArray: async () => balances.filter(row => matches(row, filter)).slice(0, 2) }),
      insertOne: async row => { balances.push(row); },
      updateOne: async (filter, change) => { Object.assign(balances.find(row => matches(row, filter)), change.$set); writes++; },
    };
    throw new Error(name);
  } };
  t.after(() => { mongoose.connection.db = oldDb; });
  const settings = { policyType: "STANDARD", standard: config, revision: 1 };
  await service.sync(employee, settings, "2026-11-09");
  assert.equal(balances.length, 3);
  assert.equal(balances[0]._id, "oldCL");
  assert.equal(balances[0].used, 0.5); assert.equal(balances[0].pending, 0.5);
  assert.equal(balances[0].available, 6);
  assert.equal(balances.find(row => row.leaveTypeId === "SL").accrued, 8);
  assert.equal(balances.find(row => row.leaveTypeId === "EL").accrued, 2);
  assert.deepEqual(links, ["oldCL"]);
  assert.equal(audits.length, 3);
  await service.sync(employee, settings, "2026-11-09"); assert.equal(writes, 3); assert.equal(audits.length, 3);
  const amended = { ...settings, revision: 2, standard: { ...config, endsOn: "2026-12-30" } };
  activeRevision = 2;
  await service.sync(employee, amended, "2026-11-09");
  assert.equal(balances.length, 3); assert.equal(balances[0].used, 0.5); assert.equal(balances[0].pending, 0.5);
  const next = { ...settings, revision: 3, standard: { ...config, startsOn: "2027-01-01", endsOn: "2027-12-31" } };
  activeRevision = 3;
  await service.sync(employee, next, "2027-01-01");
  assert.equal(balances.length, 6);
  assert.equal(balances.find(row => row.leaveTypeId === "CL" && row.year === 2027).used, 0);
  assert.equal(balances[0].available, 6);
  await assert.rejects(service.sync(employee, settings, "2027-01-01"), { statusCode: 409 });
});

test("activation installs period uniqueness before removing legacy index and creates EL", async t => {
  const oldDb = mongoose.connection.db, calls = [];
  mongoose.connection.db = { collection(name) {
    if (name === "leavebalances") return {
      createIndex: async (keys, options) => { calls.push("create"); assert.equal(keys.policyPeriod, 1); assert.equal(options.unique, true); },
      indexes: async () => [{ name: "legacy", unique: true, key: { employeeId: 1, leaveTypeId: 1, year: 1 } }, { name: "period", unique: true, key: { employeeId: 1, leaveTypeId: 1, year: 1, policyPeriod: 1 } }],
      dropIndex: async name => { calls.push("drop"); assert.equal(name, "legacy"); },
    };
    return { updateOne: async filter => calls.push(filter.code) };
  } };
  t.after(() => { mongoose.connection.db = oldDb; });
  await service.prepareStorage();
  assert.deepEqual(calls, ["create", "drop", "CL", "SL", "EL"]);
});

test("requests retain a policy snapshot instead of requiring a legacy policy document", async () => {
  const { LeaveRequest } = require("./leaveRequest.model");
  const configured = new LeaveRequest({ configuredPolicy: { startsOn: "2026-10-01", endsOn: "2027-09-30", revision: 1 }, leavePolicyId: null });
  await configured.validate(["leavePolicyId"]);
  const legacy = new LeaveRequest({ leavePolicyId: null });
  await assert.rejects(legacy.validate(["leavePolicyId"]), error => Boolean(error.errors.leavePolicyId));
});
