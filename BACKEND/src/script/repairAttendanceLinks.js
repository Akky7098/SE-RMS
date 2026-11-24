// Existing accounts only. Never match by name, reset passwords or change roles.
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const { Employee } = require('../employee/employee.model');
const { User } = require('../user/user.model');
const mod = require('../attendance/attendance.model');
const Attendance = mod.Attendance || mod.default || mod;
const id = value => value ? String(value._id || value) : '';
const email = value => String(value || '').trim().toLowerCase();
(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  try {
    const employees = await Employee.find().select('_id user officialEmail personalEmail').lean();
    const users = await User.find().select('_id employee email').lean();
    let linked = 0, unmatched = 0, conflicts = 0, attendanceUpdated = 0;
    const apply = process.argv.includes('--apply');
    for (const user of users) {
      const candidates = employees.filter(e => id(e.user) === id(user) || id(e) === id(user.employee) ||
        (email(user.email) && [email(e.officialEmail), email(e.personalEmail)].includes(email(user.email))));
      if (!candidates.length) { unmatched++; continue; }
      if (candidates.length !== 1) { conflicts++; continue; }
      const employee = candidates[0];
      if ((employee.user && id(employee.user) !== id(user)) ||
          (user.employee && id(user.employee) !== id(employee)) ||
          users.some(u => id(u) !== id(user) && id(u.employee) === id(employee))) { conflicts++; continue; }
      if (id(employee.user) !== id(user) || id(user.employee) !== id(employee)) {
        linked++;
        if (apply) {
          const session = await mongoose.startSession();
          try {
            await session.withTransaction(async () => {
              const a = await Employee.updateOne({ _id: employee._id, $or: [{ user: null }, { user: user._id }] }, { $set: { user: user._id } }, { session });
              const b = await User.updateOne({ _id: user._id, $or: [{ employee: null }, { employee: employee._id }] }, { $set: { employee: employee._id } }, { session });
              if (!a.matchedCount || !b.matchedCount) throw Error('Link changed during repair; retry after review');
            });
          } finally { await session.endSession(); }
        }
      }
      if (apply) {
        const result = await Attendance.updateMany({ employeeId: employee._id, userId: null }, { $set: { userId: user._id } });
        attendanceUpdated += result.modifiedCount;
      }
    }
    console.log(JSON.stringify({ apply, linked, unmatched, conflicts, attendanceUpdated }));
  } finally { await mongoose.disconnect(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
