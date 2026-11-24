const { test } = require("node:test");
const assert = require("node:assert/strict");
const { PLAN_ID, ESI_PLAN_ID, eligibleEmployee, accrualProgress, indiaDate } = require("./q4Leave2026.rules");
const { assertPlanRequest, available } = require("./q4Leave2026.service");

function presentDays(count) {
  const rows = [];
  for (let day = new Date("2026-10-01T00:00:00Z"); rows.length < count; day.setUTCDate(day.getUTCDate() + 1)) {
    if (day.getUTCDay() !== 0) rows.push({ businessDate: day.toISOString().slice(0, 10), presenceStatus: "PRESENT" });
  }
  return rows;
}

test("six-month eligibility includes April 1 but excludes newer, unknown ESI, missing dates and inactive staff", () => {
  for (const esi of [true, false]) {
    assert.equal(eligibleEmployee({ status: "ACTIVE", joiningDate: "2026-04-01T00:00:00+05:30" }, esi), true);
    assert.equal(eligibleEmployee({ status: "ACTIVE", joiningDate: "2026-04-02" }, esi), false);
    assert.equal(eligibleEmployee({ status: "ACTIVE" }, esi), false);
    assert.equal(eligibleEmployee({ status: "EXITED", joiningDate: "2020-01-01" }, esi), false);
  }
  assert.equal(eligibleEmployee({ status: "ACTIVE", joiningDate: "2020-01-01" }, undefined), false);
  assert.equal(indiaDate("2026-03-31T18:30:00Z"), "2026-04-01");
});

test("credits accrue at 20, 40 and 60 full days, with half credits for ESI", () => {
  for (const [count, expected] of [[0, 0], [19, 0], [20, 1], [39, 1], [40, 2], [59, 2], [60, 3.5], [70, 3.5]]) {
    assert.equal(accrualProgress(presentDays(count), "2026-12-31").earned, expected);
    assert.equal(accrualProgress(presentDays(count), "2026-12-31", ESI_PLAN_ID).earned, expected / 2);
  }
});

test("monthly credits never unlock early and future attendance does not count", () => {
  assert.equal(accrualProgress(presentDays(60), "2026-10-31").earned, 1);
  assert.equal(accrualProgress(presentDays(60), "2026-11-30").earned, 2);
  assert.equal(accrualProgress(presentDays(60), "2026-09-30").earned, 0);
});

test("excludes Sundays, half days, duplicates and out-of-period records", () => {
  const rows = presentDays(19);
  rows.push(rows[0], { businessDate: "2026-10-04", presenceStatus: "PRESENT" },
    { businessDate: "2026-10-24", presenceStatus: "HALF_DAY" },
    { businessDate: "2026-09-30", presenceStatus: "PRESENT" },
    { businessDate: "2027-01-01", presenceStatus: "PRESENT" });
  const result = accrualProgress(rows, "2026-12-31");
  assert.equal(result.presentDays, 19);
  assert.equal(result.earned, 0);
});

test("attendance corrections recalculate totals without double credit", () => {
  const rows = presentDays(20);
  assert.equal(accrualProgress(rows, "2026-10-31").earned, 1);
  assert.equal(accrualProgress([...rows, ...rows], "2026-10-31").earned, 1);
  rows[0].presenceStatus = "ABSENT";
  assert.equal(accrualProgress(rows, "2026-10-31").earned, 0);
});

test("API plan guard rejects other leave types and cross-period requests for both cohorts", () => {
  for (const plan of [PLAN_ID, ESI_PLAN_ID]) {
    const employee = { leavePlan2026: plan };
    assert.doesNotThrow(() => assertPlanRequest(employee, { code: "CL" }, "2026-10-01", "2026-10-02"));
    assert.throws(() => assertPlanRequest(employee, { code: "SL" }, "2026-10-01", "2026-10-02"), /Only casual/);
    assert.throws(() => assertPlanRequest(employee, { code: "CL" }, "2026-09-30", "2026-10-01"), /separate request/);
    assert.throws(() => assertPlanRequest(employee, { code: "CL" }, "2026-12-31", "2027-01-01"), /separate request/);
  }
  assert.doesNotThrow(() => assertPlanRequest({}, { code: "SL" }, "2026-10-01", "2026-10-02"));
});

test("quarter-day credit precision and used/pending deductions are preserved", () => {
  assert.equal(available({ accrued: 1.75, used: 0.5, pending: 0.5 }), 0.75);
  assert.equal(available({ accrued: 0, pending: 2 }), -2);
});

test("stored accrual sync is idempotent and preserves existing used/pending days", async t => {
  const mongoose = require("mongoose");
  const { syncAccrual } = require("./q4Leave2026.service");
  const balance = { _id: "balance1", accrued: 0, used: 0.5, pending: 0.5, attendanceAccrual: { planId: PLAN_ID } };
  const audits = [];
  let updates = 0;
  const records = presentDays(20);
  const previousDb = mongoose.connection.db;
  mongoose.connection.db = { collection(name) {
    if (name === "leaveplansettings") return { findOne: async () => null };
    if (name === "attendances") return { find: () => ({ toArray: async () => records }) };
    if (name === "leavetypes") return { findOne: async () => ({ _id: "cl" }) };
    if (name === "leavebalances") return {
      findOne: async () => ({ ...balance }),
      updateOne: async (filter, change) => { Object.assign(balance, change.$set); updates++; },
    };
    if (name === "leavebalancetransactions") return { insertOne: async row => audits.push(row) };
    throw new Error(name);
  } };
  t.after(() => { mongoose.connection.db = previousDb; });
  t.mock.method(mongoose, "startSession", async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }));
  const employee = { _id: "employee1", leavePlan2026: PLAN_ID };
  await syncAccrual(employee, "2026-10-31");
  assert.equal(balance.accrued, 1);
  assert.equal(balance.used, 0.5);
  assert.equal(balance.pending, 0.5);
  assert.equal(balance.available, 0);
  await syncAccrual(employee, "2026-10-31");
  assert.equal(updates, 1);
  assert.equal(audits.length, 1);
  records[0].presenceStatus = "ABSENT";
  await syncAccrual(employee, "2026-10-31");
  assert.equal(balance.accrued, 0);
  assert.equal(balance.available, -1);
  assert.equal(audits[1].quantity, -1);
});


test("SE1209: all 17 marked PRESENT weekdays count despite secondary attendance flags", () => {
  const dates = ["05", "06", "07", "08", "09", "10", "12", "13", "14", "15", "16", "17", "19", "22", "23", "24", "26"];
  const rows = dates.map(day => ({ businessDate: `2026-10-${day}`, presenceStatus: "PRESENT" }));
  rows[4].isShortHours = true;
  rows[16].missingCheckOut = true;
  rows[16].totalWorkingMinutes = 0;
  assert.equal(accrualProgress(rows, "2026-10-26").presentDays, 17);
  assert.equal(accrualProgress(rows, "2026-10-26").earned, 0);
  rows[4].presenceStatus = "HALF_DAY";
  assert.equal(accrualProgress(rows, "2026-10-26").presentDays, 16);
});
