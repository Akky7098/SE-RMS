const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  date: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  active: { type: Boolean, default: true },
  revision: { type: Number, default: 0 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true, collection: 'attendance_holidays' });
module.exports = mongoose.models.AttendanceHoliday || mongoose.model('AttendanceHoliday', schema);
