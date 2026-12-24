const { test } = require("node:test");
const assert = require("node:assert/strict");
const service = require("./payroll.service");
const { Employee } = require("../employee/employee.model");
const { PayrollAdjustment, EmployeePayroll, PayrollRun } = require("./payroll.model");
const id = "111111111111111111111111";
const payload = { employeeId: id, payrollMonth: "2026-10", type: "BONUS", amount: 5000, reason: " Appreciation " };

test("valid adjustment preserves employee identity and creates an unapproved draft", async t => {
  t.mock.method(Employee, "findById", actual => { assert.equal(actual, id); return { lean: async () => ({ _id: id, companyCode: "SANDEEP_ENTERPRISES" }) }; });
  t.mock.method(PayrollAdjustment, "create", async data => data);
  const result = await service.createAdjustment({ payload, actorUserId: id });
  assert.equal(result.employeeId, id);
  assert.equal(result.status, "DRAFT");
  assert.equal(result.amount, 5000);
  assert.equal(result.reason, "Appreciation");
});

test("malformed adjustment amounts, types, reasons and employee IDs are rejected before database writes", async t => {
  let writes = 0;
  t.mock.method(PayrollAdjustment, "create", async () => { writes++; });
  for (const invalid of [
    { amount: 0 }, { amount: -1 }, { amount: "invalid" }, { amount: true }, { amount: 0.001 },
    { amount: Infinity }, { reason: "  " }, { type: "NOT_A_TYPE" }, { employeeId: "" },
  ]) {
    await assert.rejects(service.createAdjustment({ payload: { ...payload, ...invalid }, actorUserId: id }));
  }
  assert.equal(writes, 0);
});

test("register department API filter matches the saved department reference", async t => {
  const departmentId = "222222222222222222222222";
  const queries = [];
  t.mock.method(PayrollRun, "findById", () => ({ select: () => ({ lean: async () => ({ status: "GENERATED", locked: false }) }) }));
  t.mock.method(Employee, "find", query => {
    assert.equal(query.status, "ACTIVE");
    assert.deepEqual(query.archived, { $ne: true });
    return { select: () => ({ lean: async () => [{ _id: id }] }) };
  });
  t.mock.method(EmployeePayroll, "distinct", async () => ["HOD", "Operator"]);
  t.mock.method(EmployeePayroll, "find", query => {
    queries.push(query);
    const cursor = { sort: () => cursor, skip: () => cursor, limit: () => cursor, lean: async () => [] };
    return cursor;
  });
  t.mock.method(EmployeePayroll, "countDocuments", async query => { queries.push(query); return 0; });
  const result = await service.getPayrollRegister({ payrollRunId: id, departmentId, designation: "HOD" });
  assert.deepEqual(result.designations, ["HOD", "Operator"]);
  assert.equal(queries.length, 2);
  for (const query of queries) { assert.deepEqual(query.employeeId, { $in: [id] }); assert.equal(query["employeeSnapshot.departmentId"], departmentId); assert.equal(query["employeeSnapshot.designation"], "HOD"); }
  await assert.rejects(service.getPayrollRegister({ payrollRunId: id, departmentId: "bad-id" }), /valid department/);
});
