const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const { Employee } = require('./employee.model');

const fields = ['accountHolderName', 'bankName', 'branch', 'accountNumber', 'ifscCode'];
const clean = value => String(value ?? '').trim();
function validate(input) {
  const bank = Object.fromEntries(fields.map(key => [key, clean(input[key])]));
  bank.ifscCode = bank.ifscCode.toUpperCase();
  if (!bank.accountHolderName || !bank.bankName) throw Error('Account holder and bank name are required');
  if (!/^\d{9,18}$/.test(bank.accountNumber)) throw Error('Account number must contain 9–18 digits');
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifscCode)) throw Error('Enter a valid 11-character IFSC code');
  if (fields.some(key => bank[key].length > 150)) throw Error('Bank fields cannot exceed 150 characters');
  return bank;
}
const guard = (req, res, next) => {
  if (req.permissionScope !== 'ALL') return res.status(403).json({ success: false, message: 'Bank details require organisation-wide employee edit access' });
  next();
};
async function details(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw Error('Invalid employee ID');
    const employee = await Employee.findById(req.params.id).select('+bankDetails');
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });
    if (req.method === 'PUT') {
      const bank = validate(req.body);
      if (bank.accountNumber !== clean(req.body.confirmAccountNumber)) throw Error('Account numbers do not match');
      await Employee.updateOne({ _id: employee._id }, { $set: { bankDetails: bank, updatedBy: req.user._id } }, { runValidators: true });
      employee.bankDetails = bank;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: employee.bankDetails || {} });
  } catch (error) { error.statusCode = error.statusCode || 400; next(error); }
}
async function importBank(req, res, next) {
  try {
    if (!req.file || !/\.xlsx$/i.test(req.file.originalname)) throw Error('Choose an .xlsx file');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(req.file.buffer);
    const sheet = book.worksheets[0];
    if (!sheet || sheet.rowCount < 2 || sheet.rowCount > 1001 || sheet.columnCount > 60) throw Error('Use a first sheet with headers and up to 1,000 rows / 60 columns');
    const columns = Array.from({ length: sheet.columnCount }, (_, i) => ({ index: i + 1, label: sheet.getRow(1).getCell(i + 1).text || `Column ${i + 1}` }));
    const mode = req.body.mode || 'columns';
    if (mode === 'columns') return res.json({ success: true, data: { columns } });
    if (!['preview', 'import'].includes(mode)) throw Error('Invalid action');
    const mapping = JSON.parse(req.body.mapping || '{}');
    const indexes = Object.values(mapping).filter(Boolean).map(Number);
    if (new Set(indexes).size !== indexes.length || indexes.some(i => !Number.isInteger(i) || i < 1 || i > sheet.columnCount)) throw Error('Invalid or duplicate column mapping');
    if (!mapping.employeeCode || fields.filter(f => f !== 'branch').some(f => !mapping[f])) throw Error('Map Employee ID, account holder, bank, account number and IFSC');
    const results = [], seen = new Set();
    for (let row = 2; row <= sheet.rowCount; row++) {
      const result = { row, employeeCode: '', status: 'ERROR', message: '' };
      try {
        const values = {};
        for (const field of ['employeeCode', ...fields]) {
          const cell = mapping[field] ? sheet.getRow(row).getCell(Number(mapping[field])) : null;
          if (cell?.value && typeof cell.value === 'object') throw Error('Use plain text cells; formulas are not supported');
          if (field === 'accountNumber' && cell && typeof cell.value === 'number') throw Error('Format account numbers as Text in Excel to preserve all digits');
          values[field] = clean(cell?.value);
        }
        result.employeeCode = values.employeeCode.toUpperCase();
        if (!result.employeeCode) throw Error('Employee ID is required');
        if (seen.has(result.employeeCode)) { result.status = 'SKIPPED'; result.message = 'Duplicate employee in file'; }
        else {
          seen.add(result.employeeCode);
          const employee = await Employee.findOne({ employeeCode: result.employeeCode }).select('+bankDetails');
          if (!employee) throw Error('Employee ID not found');
          result.fullName = employee.fullName;
          if (fields.some(f => employee.bankDetails?.[f])) { result.status = 'SKIPPED'; result.message = 'Existing bank details preserved'; }
          else {
            const bank = validate(values);
            result.status = 'READY'; result.message = 'Bank details valid';
            if (mode === 'import') {
              const updated = await Employee.updateOne({ _id: employee._id, $and: fields.map(f => ({ $or: [{ [`bankDetails.${f}`]: { $exists: false } }, { [`bankDetails.${f}`]: '' }, { [`bankDetails.${f}`]: null }] })) }, { $set: { bankDetails: bank, updatedBy: req.user._id } }, { runValidators: true });
              result.status = updated.modifiedCount ? 'IMPORTED' : 'SKIPPED';
              result.message = updated.modifiedCount ? 'Bank details saved' : 'Existing bank details preserved';
            }
          }
        }
      } catch (error) { result.message = error.message; }
      results.push(result);
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { mode, results, summary: results.reduce((s, r) => ({ ...s, [r.status]: (s[r.status] || 0) + 1 }), {}) } });
  } catch (error) { error.statusCode = 400; next(error); }
}
module.exports = { guard, details, importBank };
