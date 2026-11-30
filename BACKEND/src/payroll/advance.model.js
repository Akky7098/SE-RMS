const mongoose = require('mongoose');
const { Schema } = mongoose;
const amount = { type: Number, required: true, min: 0 };
const advanceSchema = new Schema({
  employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
  employeeCode: { type: String, required: true, index: true },
  employeeName: String,
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
  departmentName: String,
  advanceDate: { type: String, required: true },
  startMonth: { type: String, required: true },
  totalAmount: amount,
  previouslyDeducted: { ...amount, default: 0 },
  monthlyDeduction: amount,
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', index: true },
  proof: { data: { type: Buffer, select: false }, mime: String, name: String },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewNote: { type: String, maxlength: 500 },
  revision: { type: Number, default: 0 }
}, { timestamps: true });
const changeSchema = new Schema({
  advanceId: { type: Schema.Types.ObjectId, ref: 'EmployeeAdvance', required: true, index: true },
  payrollMonth: { type: String, required: true },
  amount,
  note: { type: String, maxlength: 500 },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewNote: { type: String, maxlength: 500 }
}, { timestamps: true });
changeSchema.index({ advanceId: 1, payrollMonth: 1 }, { unique: true, partialFilterExpression: { status: 'PENDING' } });
module.exports = {
  EmployeeAdvance: mongoose.models.EmployeeAdvance || mongoose.model('EmployeeAdvance', advanceSchema),
  AdvanceChange: mongoose.models.AdvanceChange || mongoose.model('AdvanceChange', changeSchema)
};
