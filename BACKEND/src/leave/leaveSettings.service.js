const mongoose = require("mongoose");
const { DepartmentMembership } = require("../department/departmentMembership.model");
const { PLAN_ID, ESI_PLAN_ID } = require("./q4Leave2026.rules");
const KEY = "Q4_2026";
const defaults = () => ({ thresholds: [20, 40, 60], nonEsiCredits: [1, 1, 1.5], esiCredits: [0.5, 0.5, 0.75], excludeSundays: true });
const failure = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
function validate(input) {
  if (input?.policyType === "STANDARD") return {
    policyType: "STANDARD", standard: require("./standardLeave.rules").validateStandardPolicy(input.standard),
  };
  const result = {};
  for (const key of ["thresholds", "nonEsiCredits", "esiCredits"]) {
    const values = input?.[key];
    if (!Array.isArray(values) || values.length !== 3 || values.some(value => typeof value !== "number" || !Number.isFinite(value))) throw failure("Enter three valid monthly values.");
    if (key === "thresholds") {
      if (values.some((value, index) => !Number.isInteger(value) || value < 1 || value > 92 || (index > 0 && value <= values[index - 1]))) throw failure("Attendance thresholds must be increasing whole days between 1 and 92.");
    } else if (values.some(value => value < 0 || value > 31 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-8)) throw failure("Monthly credits must be between 0 and 31 days, with up to two decimal places.");
    result[key] = [...values];
  }
  if (typeof input.excludeSundays !== "boolean") throw failure("Select whether Sundays are excluded.");
  result.excludeSundays = input.excludeSundays;
  return result;
}
async function getSettings(session) {
  const stored = await mongoose.connection.db.collection("leaveplansettings").findOne({ _id: KEY }, { session });
  return { ...defaults(), ...(stored?.config || {}), revision: stored?.revision || 0, updatedAt: stored?.updatedAt || null };
}
async function canManage(user) {
  if (String(user?.systemRole || user?.role).toUpperCase() === "SUPER_ADMIN") return true;
  if (!user?._id) return false;
  const memberships = await DepartmentMembership.find({ user: user._id, status: "ACTIVE", role: { $in: ["DEPARTMENT_SUPER_ADMIN", "HOD", "ADMIN"] } })
    .populate({ path: "department", match: { status: "ACTIVE" }, select: "code" }).lean();
  return memberships.some(row => row.department?.code?.toUpperCase() === "HR");
}
async function requireManager(user) {
  if (!await canManage(user)) throw failure("HR administrator access is required to manage leave settings.", 403);
}
async function saveSettings(user, input) {
  await requireManager(user);
  const config = validate(input);
  if (!Number.isInteger(input.revision) || input.revision < 0) throw failure("Reload the settings before saving.");
  const collection = mongoose.connection.db.collection("leaveplansettings");
  const now = new Date();
  if (config.policyType === "STANDARD") {
    const current = await getSettings();
    if (current.revision !== input.revision) throw failure("Settings changed since you opened them. Reload and try again.", 409);
    await require("./standardLeave.service").prepareStorage();
  }
  try {
    const result = await collection.updateOne({ _id: KEY, revision: input.revision }, {
      $set: { config, updatedAt: now, updatedBy: user._id }, $inc: { revision: 1 },
      $push: { history: { config, revision: input.revision + 1, performedBy: user._id, createdAt: now } },
    }, { upsert: input.revision === 0 });
    if (!result.matchedCount && !result.upsertedCount) throw failure("Settings changed since you opened them. Reload and try again.", 409);
  } catch (error) {
    if (error.code === 11000) throw failure("Settings changed since you opened them. Reload and try again.", 409);
    throw error;
  }
  return getSettings();
}
async function getEmployees(user) {
  await requireManager(user);
  // Read only: enrollment is kept separate from the employee's current ESI status.
  const { EmployeeSalaryStructure } = require("../payroll/payroll.model");
  const now = new Date();
  const rows = await mongoose.connection.db.collection("employees").aggregate([
    { $match: { status: "ACTIVE" } },
    { $lookup: { from: EmployeeSalaryStructure.collection.name, let: { employee: "$_id" }, pipeline: [
      { $match: { $expr: { $eq: ["$employeeId", "$$employee"] }, status: { $in: ["ACTIVE", "LOCKED", "SUPERSEDED"] }, effectiveFrom: { $lte: now }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: now } }] } },
      { $sort: { effectiveFrom: -1, _id: -1 } }, { $limit: 1 }, { $project: { "statutory.esiEnabled": 1 } },
    ], as: "salary" } },
    { $project: { fullName: 1, employeeCode: 1, designation: 1, joiningDate: 1, leavePlan2026: 1,
      esiEnabled: { $ifNull: [{ $arrayElemAt: ["$salary.statutory.esiEnabled", 0] }, null] },
      planGroup: { $switch: { branches: [{ case: { $eq: ["$leavePlan2026", ESI_PLAN_ID] }, then: "ESI" }, { case: { $eq: ["$leavePlan2026", PLAN_ID] }, then: "NON_ESI" }], default: "UNASSIGNED" } },
    } }, { $sort: { fullName: 1, employeeCode: 1 } },
  ]).toArray();
  const settings = await getSettings();
  if (settings.policyType !== "STANDARD") return rows;
  const { eligibleForStandard } = require("./standardLeave.rules");
  return rows.map(row => ({ ...row, eligible: eligibleForStandard({ ...row, status: "ACTIVE" }, settings.standard), planGroup: eligibleForStandard({ ...row, status: "ACTIVE" }, settings.standard) && typeof row.esiEnabled === "boolean" ? row.esiEnabled ? "ESI" : "NON_ESI" : "UNASSIGNED" }));
}
module.exports = { defaults, validate, getSettings, canManage, requireManager, saveSettings, getEmployees };
