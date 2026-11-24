const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Employee } = require("../employee/employee.model");
const { LeaveType } = require("./leaveType.model");
const { LeavePolicy } = require("./leavePolicy.model");
const service = require("./leave.service");
const { PLAN_ID, ESI_PLAN_ID } = require("./q4Leave2026.rules");
const { beforeEach } = require("node:test");
beforeEach(t => t.mock.method(require("./leaveSettings.service"), "getSettings", async () => require("./leaveSettings.service").defaults()));
const query = data => ({ sort() { return this; }, async lean() { return data; } });

test("leave-types API supplies only CL with half-day support for each migrated cohort", async t => {
  const types = [{ _id: "cl", code: "CL", allowHalfDay: false }, { _id: "sl", code: "SL" }];
  t.mock.method(LeaveType, "find", () => query(types));
  for (const plan of [PLAN_ID, ESI_PLAN_ID]) {
    t.mock.method(Employee, "findOne", () => query({ leavePlan2026: plan }));
    const result = await service.getLeaveTypes({ user: { _id: "user1" }, date: "2026-10-26" });
    assert.equal(result.length, 1);
    assert.equal(result[0].code, "CL");
    assert.equal(result[0].allowHalfDay, true);
    assert.equal(result[0].requiresBalance, true);
    assert.equal(result[0].allowNegativeBalance, false);
    Employee.findOne.mock.restore();
  }
});

test("API policy permits 0.5-day CL and rejects SL while preserving unrelated employees' policies", async t => {
  t.mock.method(require("./leaveSettings.service"), "getSettings", async () => require("./leaveSettings.service").defaults());
  const policy = { _id: "policy1", allowHalfDay: false, minLeaveDays: 1, advanceNoticeDays: 0 };
  t.mock.method(LeavePolicy, "find", () => query([policy]));
  t.mock.method(LeaveType, "findById", id => query({ code: id === "cl" ? "CL" : "SL" }));
  for (const plan of [PLAN_ID, ESI_PLAN_ID]) {
    const employee = { leavePlan2026: plan };
    const result = await service.getApplicablePolicy({ leaveTypeId: "cl", employee, date: "2026-10-26" });
    assert.equal(result.allowHalfDay, true);
    assert.equal(result.minLeaveDays, 0.5);
    assert.equal(result.annualEntitlement, plan === PLAN_ID ? 3.5 : 1.75);
    await assert.rejects(service.getApplicablePolicy({ leaveTypeId: "sl", employee, date: "2026-10-26" }), /Only casual leave/);
  }
  const unchanged = await service.getApplicablePolicy({ leaveTypeId: "cl", employee: {}, date: "2026-10-26" });
  assert.equal(unchanged.allowHalfDay, false);
  assert.equal(unchanged.minLeaveDays, 1);
});

test("activated HR policy exposes CL SL EL and bypasses the old casual-only guard", async t => {
  const settings = { policyType: "STANDARD", revision: 1, standard: { startsOn: "2026-10-01", endsOn: "2027-09-30", allocations: { esi: { casual: 7, sick: 8 }, nonEsi: { casual: 9, sick: 8 } }, minimumServiceMonths: 6, elPresentDays: 20, elMaximum: 15, excludeSundays: true } };
  t.mock.method(require("./leaveSettings.service"), "getSettings", async () => settings);
  t.mock.method(LeaveType, "find", () => query(["CL", "SL", "EL", "LWP"].map(code => ({ _id: code, code }))));
  t.mock.method(Employee, "findOne", () => query({ leavePlan2026: ESI_PLAN_ID }));
  const types = await service.getLeaveTypes({ user: { _id: "user" } });
  assert.deepEqual(types.map(type => type.code), ["CL", "SL", "EL"]);
  t.mock.method(LeaveType, "findById", code => query({ code }));
  t.mock.method(LeavePolicy, "find", () => { throw new Error("Legacy policies must not override HR settings"); });
  t.mock.method(require("./standardLeave.service"), "employeeGroup", async () => "esi");
  const el = await service.getApplicablePolicy({ leaveTypeId: "EL", employee: {}, date: "2027-01-01" });
  assert.equal(el.annualEntitlement, 15); assert.equal(el.allowHalfDay, true);
  assert.equal((await service.getApplicablePolicy({ leaveTypeId: "SL", employee: {}, date: "2026-10-26" })).accrualType, "ANNUAL");
  await assert.rejects(service.getApplicablePolicy({ leaveTypeId: "CL", employee: {}, date: "2027-10-01" }), /configured leave year/);
});

test("January request listing includes leave that started in December", async t => {
  const { LeaveRequest } = require("./leaveRequest.model");
  t.mock.method(Employee, "findOne", () => query({ _id: "employee" }));
  let filter;
  t.mock.method(LeaveRequest, "find", value => { filter = value; return { populate() { return this; }, sort() { return this; }, lean: async () => [] }; });
  await service.getMyRequests({ user: { _id: "507f1f77bcf86cd799439011" }, filters: { year: 2027 } });
  assert.deepEqual(filter.fromDate, { $lte: "2027-12-31" });
  assert.deepEqual(filter.toDate, { $gte: "2027-01-01" });
});
