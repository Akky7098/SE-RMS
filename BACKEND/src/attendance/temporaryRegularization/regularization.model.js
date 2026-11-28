const mongoose = require('mongoose');
const { Schema } = mongoose;
const daySchema = new Schema({
  businessDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  checkIn: { type: String, required: true },
  checkOut: { type: String, required: true },
  checkoutNextDay: { type: Boolean, default: false },
  requestedFirstInAt: { type: Date, required: true },
  requestedLastOutAt: { type: Date, required: true },
  attendanceId: { type: Schema.Types.ObjectId, ref: 'Attendance', default: null },
  reason: { type: String, trim: true, default: '', maxlength: 500 },
}, { _id: false });
const schema = new Schema({
  employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
  employeeCode: { type: String, required: true },
  employeeName: { type: String, required: true },
  department: { type: String, default: '' },
  designation: { type: String, default: '' },
  workLocation: { type: String, default: '' },
  month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
  days: { type: [daySchema], required: true, validate: v => v.length > 0 && v.length <= 31 },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', required: true },
  requestKey: { type: String, required: true, unique: true },
  // Reserved for a future authenticated approval flow. Public endpoints cannot set these.
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
}, { timestamps: true });
schema.index({ employeeId: 1, 'days.businessDate': 1 }, { unique: true, partialFilterExpression: { status: 'PENDING' }, name: 'pending_employee_dates' });
schema.index({ month: 1, createdAt: -1 });
module.exports = mongoose.models.TemporaryAttendanceRegularization || mongoose.model('TemporaryAttendanceRegularization', schema);
