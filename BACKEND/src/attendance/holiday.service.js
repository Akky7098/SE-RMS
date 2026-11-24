const Holiday = require('./holiday.model');
const { canManage } = require('../leave/leaveSettings.service');
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
function validate(input) {
  const date = String(input?.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw fail('Enter a valid holiday date.');
  if (date < '2000-01-01' || date > '2100-12-31') throw fail('Holiday date must be between 2000 and 2100.');
  const name = String(input?.name || '').trim();
  if (!name || name.length > 120) throw fail('Holiday name must contain 1–120 characters.');
  return { date, name };
}
async function activeBetween(from, to) {
  if (!from || !to) return [];
  return Holiday.find({ active: true, date: { $gte: from, $lte: to } }).select('date name').sort({ date: 1 }).lean();
}
async function list(user, year) {
  const value = Number(year || new Date().getUTCFullYear());
  if (!Number.isInteger(value) || value < 2000 || value > 2100) throw fail('Select a valid year.');
  const manager = await canManage(user);
  const query = { date: { $gte: `${value}-01-01`, $lte: `${value}-12-31` }, ...(!manager ? { active: true } : {}) };
  return { items: await Holiday.find(query).sort({ date: 1 }).lean(), canManage: manager };
}
async function requireManager(user) { if (!await canManage(user)) throw fail('HR administrator access is required to manage holidays.', 403); }
async function create(user, input) {
  await requireManager(user);
  const fields = validate(input);
  try { return await Holiday.create({ ...fields, active: true, createdBy: user._id, updatedBy: user._id }); }
  catch (error) { if (error.code === 11000) throw fail('A holiday already exists on this date. Update or restore that entry.', 409); throw error; }
}
async function update(user, id, input) {
  await requireManager(user);
  if (!require('mongoose').isValidObjectId(id)) throw fail('Invalid holiday ID.');
  if (!Number.isInteger(input?.revision) || input.revision < 0 || typeof input.active !== 'boolean') throw fail('Reload the holiday list before updating.');
  const fields = validate(input);
  try {
    const result = await Holiday.findOneAndUpdate({ _id: id, revision: input.revision }, { $set: { ...fields, active: input.active, updatedBy: user._id }, $inc: { revision: 1 } }, { new: true, runValidators: true });
    if (!result) throw fail('This holiday changed. Reload and try again.', 409);
    return result;
  } catch (error) { if (error.code === 11000) throw fail('Another holiday already uses this date.', 409); throw error; }
}
module.exports = { validate, activeBetween, list, create, update, canManage };
