const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validateStandardPolicy, calculateStandardLeave } = require("./standardLeave.rules");
const config = { startsOn: "2026-01-01", endsOn: "2026-12-31", allocations: { casual: 2, sick: 3 }, elRules: { esi: { presentDays: 20, creditDays: 1, maximum: 15 }, nonEsi: { presentDays: 20, creditDays: 1, maximum: 15 } }, excludeSundays: false };
const days = count => Array.from({ length: count }, (_, i) => ({ businessDate: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10), presenceStatus: "PRESENT" }));
test("EL earns one day per 20 present days and stops at 15", () => {
  for (const [present, earned] of [[19, 0], [20, 1], [39, 1], [40, 2], [300, 15], [350, 15]]) assert.equal(calculateStandardLeave(days(present), "esi", config, "2026-12-31").EL.earned, earned);
});
test("CL and SL are independent allocations, not attendance credits", () => {
  assert.equal(calculateStandardLeave([], "esi", config, "2026-10-26").CL.earned, 2);
  assert.equal(calculateStandardLeave([], "nonEsi", config, "2026-10-26").SL.earned, 3);
  assert.equal(calculateStandardLeave(days(40), "esi", config, "2025-12-31").CL.earned, 0);
});
test("EL excludes duplicate, future, out-of-period, half-day and Sunday attendance", () => {
  const rows = [...days(20), ...days(20), { businessDate: "2025-12-31", presenceStatus: "PRESENT" }, { businessDate: "2026-01-21", presenceStatus: "HALF_DAY" }];
  assert.equal(calculateStandardLeave(rows, "esi", config, "2026-01-20").presentDays, 20);
  assert.equal(calculateStandardLeave(rows, "esi", { ...config, excludeSundays: true }, "2026-01-20").presentDays, 17);
  assert.equal(calculateStandardLeave(rows, "esi", config, "2026-01-10").presentDays, 10);
});
test("requires real allocations and rejects malformed dates, rates and caps", () => {
  assert.deepEqual(validateStandardPolicy(config), { ...config, minimumServiceMonths: 6 });
  for (const change of [{ startsOn: "2026-02-30" }, { endsOn: "2028-01-01" }, { elRules: { esi: { presentDays: 0, creditDays: 1, maximum: 15 } } }, { elRules: { ...config.elRules, esi: { presentDays: 20.5, creditDays: 1, maximum: 15 } } }, { elRules: { ...config.elRules, esi: { presentDays: 20, creditDays: 0, maximum: 15 } } }, { elRules: { ...config.elRules, esi: { presentDays: 20, creditDays: 1, maximum: NaN } } }, { allocations: {} }]) assert.throws(() => validateStandardPolicy({ ...config, ...change }));
});

test("CL and SL are shared; only EL depends on ESI, including fractional credits", () => {
  const custom = { ...config, elRules: { nonEsi: { presentDays: 20, creditDays: 1, maximum: 15 }, esi: { presentDays: 20, creditDays: 0.5, maximum: 7.5 } } };
  for (const group of ["esi", "nonEsi", null]) {
    const result = calculateStandardLeave(days(40), group, custom, "2026-12-31");
    assert.equal(result.CL.earned, 2); assert.equal(result.SL.earned, 3);
    assert.equal(result.EL.earned, group === "esi" ? 1 : group === "nonEsi" ? 2 : 0);
  }
  assert.equal(calculateStandardLeave(days(350), "esi", custom, "2026-12-31").EL.earned, 7.5);
});
