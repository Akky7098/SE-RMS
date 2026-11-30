const ExcelJS = require('exceljs');
const multer = require('multer');
const { Employee } = require('./employee.model');
const { Department } = require('../department/department.model');
const { ORG_UNITS } = require('../organization/organization.config');

const fields = ['employeeCode', 'fullName', 'biometricCode', 'officialEmail', 'personalEmail', 'mobileNumber', 'companyCode', 'orgUnitCode', 'department', 'reportsTo', 'designation', 'employmentType', 'joiningDate', 'workLocation', 'status'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4 } }).single('file');
const text = value => String(value ?? '').trim();
const cellValue = cell => {
  const value = cell.value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value && typeof value === 'object') {
    if (value.formula || value.sharedFormula) throw Error('Formula cells are not supported; paste values first');
    return value.text || value.richText?.map(part => part.text).join('') || cell.text;
  }
  return text(value);
};

async function handle(req, res, next) {
  try {
    if (!req.file || !/\.xlsx$/i.test(req.file.originalname)) throw Error('Choose an .xlsx Excel file, up to 5 MB');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(req.file.buffer);
    const sheet = book.worksheets[0];
    if (!sheet || sheet.rowCount < 2) throw Error('The first sheet must contain headers and employee rows');
    if (sheet.rowCount > 1001 || sheet.columnCount > 60) throw Error('Maximum 1,000 employees and 60 columns per import');
    const columns = Array.from({ length: sheet.columnCount }, (_, index) => ({ index: index + 1, label: text(sheet.getRow(1).getCell(index + 1).text) || `Column ${index + 1}` }));
    const mode = req.body.mode || 'columns';
    if (mode === 'columns') return res.json({ success: true, data: { columns, total: sheet.rowCount - 1, fields } });
    if (!['preview', 'import'].includes(mode)) throw Error('Invalid import action');
    const mapping = JSON.parse(req.body.mapping || '{}');
    const defaults = JSON.parse(req.body.defaults || '{}');
    const mapped = Object.values(mapping).filter(Boolean).map(Number);
    if (new Set(mapped).size !== mapped.length || mapped.some(n => !Number.isInteger(n) || n < 1 || n > sheet.columnCount)) throw Error('Map each Excel column only once');
    if (!mapping.employeeCode) throw Error('Map Employee ID to identify existing employees');
    const [existing, departments] = await Promise.all([
      Employee.find().select('employeeCode biometricCode officialEmail personalEmail status').lean(),
      Department.find({ status: 'ACTIVE' }).select('_id name code').lean()
    ]);
    const identifiers = new Set();
    const keys = row => [row.employeeCode && `code:${text(row.employeeCode).toUpperCase()}`, row.biometricCode && `bio:${text(row.biometricCode).toUpperCase()}`,
      ...[row.officialEmail, row.personalEmail].filter(Boolean).map(email => `email:${text(email).toLowerCase()}`)].filter(Boolean);
    existing.forEach(row => keys(row).forEach(key => identifiers.add(key)));
    const results = [];
    for (let number = 2; number <= sheet.rowCount; number++) {
      const result = { row: number, employeeCode: '', fullName: '', status: 'ERROR', message: '' };
      try {
        const data = {};
        for (const field of fields) {
          const value = mapping[field] ? cellValue(sheet.getRow(number).getCell(Number(mapping[field]))) : defaults[field];
          if (text(value)) data[field] = text(value);
        }
        if (!Object.keys(data).some(field => mapping[field] && data[field])) continue;
        data.employeeCode = text(data.employeeCode).toUpperCase();
        if (data.biometricCode) data.biometricCode = data.biometricCode.toUpperCase();
        for (const field of ['officialEmail', 'personalEmail']) if (data[field]) {
          data[field] = data[field].toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data[field])) throw Error(`Invalid ${field}`);
        }
        result.employeeCode = data.employeeCode;
        result.fullName = data.fullName || '';
        const identifiersForRow = keys(data);
        if (identifiersForRow.some(key => identifiers.has(key))) {
          result.status = 'SKIPPED'; result.message = 'Employee ID, biometric ID or email already exists';
        } else {
          if (data.orgUnitCode) {
            const matches = ORG_UNITS.filter(unit => [unit.code, unit.name].some(v => text(v).toLowerCase() === data.orgUnitCode.toLowerCase()));
            if (matches.length !== 1) throw Error('Organisation unit must match an existing code or name');
            data.orgUnitCode = matches[0].code;
          }
          if (data.department) {
            const matches = departments.filter(d => [String(d._id), d.code, d.name].some(v => text(v).toLowerCase() === data.department.toLowerCase()));
            if (matches.length !== 1) throw Error('Department must match an existing ID, code or name');
            data.department = matches[0]._id;
          }
          if (data.reportsTo) {
            const matches = existing.filter(e => [String(e._id).toUpperCase(), text(e.employeeCode).toUpperCase()].includes(data.reportsTo.toUpperCase()));
            if (matches.length !== 1 || matches[0].status === 'EXITED') throw Error('Reporting manager must match an existing employee ID or employee code');
            data.reportsTo = matches[0]._id;
          }
          if (data.joiningDate && (!/^\d{4}-\d{2}-\d{2}$/.test(data.joiningDate) || (!Number.isFinite(Date.parse(data.joiningDate)) || new Date(data.joiningDate).toISOString().slice(0, 10) !== data.joiningDate))) throw Error('Joining date must be an Excel date or YYYY-MM-DD');
          for (const field of ['companyCode', 'employmentType', 'status']) if (data[field]) data[field] = data[field].toUpperCase().replace(/\s+/g, '_');
          const employee = new Employee({ ...data, source: 'LEGACY', createdBy: req.user._id, updatedBy: req.user._id });
          if (!data.biometricCode) employee.biometricCode = undefined;
          if (!data.officialEmail) employee.officialEmail = undefined;
          await employee.validate();
          if (mode === 'import') {
            // Recheck immediately before insert. Unique indexes also guard concurrent imports.
            const conditions = [{ employeeCode: data.employeeCode }];
            if (data.biometricCode) conditions.push({ biometricCode: data.biometricCode });
            const emails = [data.officialEmail, data.personalEmail].filter(Boolean);
            if (emails.length) conditions.push({ officialEmail: { $in: emails } }, { personalEmail: { $in: emails } });
            if (await Employee.exists({ $or: conditions })) {
              result.status = 'SKIPPED'; result.message = 'Employee already exists';
            } else {
              await employee.save();
              result.status = 'IMPORTED'; result.message = 'Employee added';
            }
          } else { result.status = 'READY'; result.message = 'New employee'; }
          identifiersForRow.forEach(key => identifiers.add(key));
        }
      } catch (error) {
        result.status = error.code === 11000 ? 'SKIPPED' : 'ERROR';
        result.message = error.code === 11000 ? 'Duplicate employee identifier' : error.message;
      }
      results.push(result);
    }
    const summary = results.reduce((counts, row) => ({ ...counts, [row.status]: (counts[row.status] || 0) + 1 }), {});
    res.json({ success: true, data: { results, summary, mode } });
  } catch (error) { error.statusCode = 400; next(error); }
}
module.exports = { handle, upload };
