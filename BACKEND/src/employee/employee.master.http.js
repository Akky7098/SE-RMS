const mongoose = require('mongoose');
const { Employee } = require('./employee.model');
const editable = [
  'fatherOrHusbandName', 'dateOfBirth', 'confirmationDate', 'confirmationDateVerified',
  'gender', 'maritalStatus', 'alternateMobile', 'permanentAddress', 'presentAddress',
  'qualifications', 'aadhaarNumber', 'panNumber', 'uan', 'esiNumber', 'epfStatus', 'esiStatus',
  'nomineeName', 'nomineeRelationship', 'nomineeDateOfBirth', 'labourRegistrationStatus',
];
async function details(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw Error('Invalid employee ID');
    if (req.method === 'PUT') {
      const patch = {};
      if (req.body.workLocation !== undefined) {
        if (!['SONIPAT', 'DELHI', 'MUMBAI'].includes(req.body.workLocation)) throw Error('Choose Sonipat, Delhi or Mumbai');
        if (req.body.workLocation === 'SONIPAT' && !['UNIT_1', 'UNIT_2'].includes(req.body.workUnit)) throw Error('Choose Sonipat unit');
        patch.workLocation = req.body.workLocation;
        patch.workUnit = req.body.workLocation === 'SONIPAT' ? req.body.workUnit : null;
      }
      for (const key of editable) {
        if (!Object.prototype.hasOwnProperty.call(req.body, key)) continue;
        let value = req.body[key];
        if (['dateOfBirth', 'confirmationDate', 'nomineeDateOfBirth'].includes(key)) {
          if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw Error(`Invalid ${key}`);
          value = value || null;
        } else if (key === 'confirmationDateVerified') {
          if (typeof value !== 'boolean') throw Error('Invalid confirmation verification');
        } else {
          if (typeof value !== 'string' || value.length > 2000) throw Error(`Invalid ${key}`);
          value = value.trim();
        }
        patch[`masterDetails.${key}`] = value;
      }
      if (req.body.aadhaarNumber && !/^\d{12}$/.test(req.body.aadhaarNumber.trim())) throw Error('Aadhaar must contain 12 digits');
      if (req.body.panNumber && !/^[A-Z]{5}\d{4}[A-Z]$/.test(req.body.panNumber.trim().toUpperCase())) throw Error('Invalid PAN');
      const result = await Employee.updateOne({ _id: req.params.id }, { $set: { ...patch, updatedBy: req.user._id } }, { runValidators: true });
      if (!result.matchedCount) return res.status(404).json({ success: false, message: 'Employee not found' });
    }
    const employee = await Employee.findById(req.params.id).select('+masterDetails workLocation workUnit archived').lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { ...(employee.masterDetails || {}), workLocation: employee.workLocation, workUnit: employee.workUnit, archived: employee.archived } });
  } catch (error) { error.statusCode = error.statusCode || 400; next(error); }
}
module.exports = { details };
