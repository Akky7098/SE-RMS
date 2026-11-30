/* Preview by default. No deletion or salary activation. LEFT rows are never inserted.
 * --allow-partial applies only unambiguous rows; unresolved identities remain untouched.
 * node src/script/reconcileEmployeeMaster.js --file "/path/master.xlsx"
 * --overrides resolutions.json --apply --expected-plan-hash HASH --backup /private/backup.json
 * Overrides: { employees: { CODE: {sheet,row,companyCode,designation} }, companyMap: {CS:...}, archiveCodes: [...] }
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const { Employee } = require('../employee/employee.model');
const { User } = require('../user/user.model');
const { Attendance } = require('../attendance/attendance.model');
const { Department } = require('../department/department.model');
const { ORG_UNIT_CODES } = require('../organization/organization.config');
const text = v => String(v ?? '').trim().replace(/\s+/g, ' ');
const norm = v => text(v).toUpperCase();
const id = v => String(v?._id || v || '');
const hash = v => crypto.createHash('sha256').update(v).digest('hex');
const date = v => v instanceof Date && Number.isFinite(v.getTime()) ? v : null;
const number = v => v == null || v === '' ? null : Number.isFinite(Number(String(v).replace(/,/g, ''))) ? Number(String(v).replace(/,/g, '')) : null;
const cell = c => {
  const v = c.value;
  if (v && !(v instanceof Date) && typeof v === 'object') return v.error || v.result?.error ? null : v.result ?? v.text ?? v.richText?.map(p => p.text).join('') ?? null;
  return v;
};
const departmentMap = {
  MACHINING: ['PRODUCTION', 'MFG_MACHINING'], CUTTING: ['PRODUCTION', 'MFG_CUTTING'],
  LOGISTICS: ['DISPATCH', 'OPS_LOGISTICS'], HOUSEKEEPING: ['ADMIN', 'OPS_HOUSEKEEPING'],
  MAINTENANCE: ['MAINTENANCE', 'MFG_MAINTENANCE'], 'ACCOUNTS & FINANCE': ['FINANCE', 'FINANCE'],
  ACCOUNTS: ['FINANCE', 'FIN_ACCOUNTS'], 'BACKEND SALES & OPS': ['SALES', 'SALES'],
  'BACKEND OPS': ['OPS', 'OPS_BACKEND'], STOCK: ['OPS', 'OPS_STORE'], STORE: ['OPS', 'OPS_STORE'],
  'FLOOR SHOP': ['PRODUCTION', 'OPS_FLOOR_SHOP'], MIS: ['IT', 'MIS_IT'],
  GARDEN: ['ADMIN', 'OPS_GARDEN'], 'SALES & BD': ['SALES', 'SALES'],
  'SALES & MARKETING': ['SALES', 'SALES'], PURCHASE: ['PURCHASE', 'FACTORY_PURCHASE'],
  'HR & ADMIN': ['HR', 'HR'], HR: ['HR', 'HR'], OFFICE: ['ADMIN', 'OPS_OFFICE'],
  ADMIN: ['ADMIN', 'ADMIN'], QUALITY: ['QUALITY', 'QUALITY_ASSURANCE'],
  'DIDITAL MARKETING': ['SALES', 'DIGITAL_MARKETING'],
};
async function build(file, overrides = {}) {
  const fileHash = hash(fs.readFileSync(file));
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(file);
  const groups = new Map(), blockers = [], warnings = [], records = [], exits = [], skippedLeft = [];
  for (const sheetName of ['EMP Detail', 'Delhi_Master Data']) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) throw Error(`Missing sheet ${sheetName}`);
    const headers = [];
    sheet.getRow(1).eachCell((c, col) => { if ((col <= 45 || ['EPF WAGES', 'STATUS'].includes(norm(cell(c)))) && cell(c)) headers.push([text(cell(c)), col]); });
    for (let row = 2; row <= sheet.rowCount; row++) {
      const source = Object.fromEntries(headers.map(([key, col]) => [key, cell(sheet.getRow(row).getCell(col))]));
      const code = norm(source['Token No.']);
      if (!text(source.Name) && !code) continue;
      if (!/^[A-Z]+\d+$/.test(code)) { warnings.push({ sheet: sheetName, row, issue: 'Invalid employee code; row excluded' }); continue; }
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push({ sheet: sheetName, row, source });
    }
  }
  const employees = await Employee.find().select('+masterDetails +bankDetails').lean();
  const users = await User.find().select('_id employee email').lean();
  const departments = await Department.find({ status: 'ACTIVE' }).lean();
  for (const [code, rows] of groups) {
    const resolution = overrides.employees?.[code] || {};
    let chosen = rows.find(r => r.sheet === resolution.sheet && r.row === resolution.row);
    if (!chosen && !overrides.acceptSourceAsIs && rows.length > 1 && new Set(rows.map(r => norm(r.source.Name))).size > 1) {
      blockers.push({ code, issue: 'Duplicate identity: select source sheet and row', rows: rows.map(({ sheet, row }) => ({ sheet, row })) }); continue;
    }
    chosen ||= rows[0];
    const s = { ...chosen.source };
    for (const other of rows.filter(r => norm(r.source.Name) === norm(s.Name))) {
      for (const [key, value] of Object.entries(other.source)) if ((s[key] == null || s[key] === '') && value != null) s[key] = value;
    }
    const existing = employees.find(e => norm(e.employeeCode) === code);
    if (norm(s.REMARK) === 'LEFT' || date(s['DATE OF TERMINATE'])) {
      if (existing) exits.push({ existing, exitDate: date(s['DATE OF TERMINATE']) || existing.exitDate || null, sheet: chosen.sheet, row: chosen.row });
      else skippedLeft.push({ code, sheet: chosen.sheet, row: chosen.row });
      continue;
    }
    const companyCode = resolution.companyCode || existing?.companyCode || overrides.companyMap?.[norm(s.SE)] || ({ SE: 'SANDEEP_ENTERPRISES', VI: 'VANIJA', SF: 'SF' })[norm(s.SE)];
    const mapped = departmentMap[norm(resolution.department || s.Department)];
    const department = mapped && departments.find(d => d.code === mapped[0]);
    if ((!companyCode && !overrides.acceptSourceAsIs) || !department || !ORG_UNIT_CODES.includes(mapped[1])) { blockers.push({ code, issue: 'Company or department mapping unresolved', prefix: norm(s.SE), department: norm(s.Department) }); continue; }
    const location = norm(s.Location), workLocation = ({ 'UNIT-1': 'SONIPAT', 'UNIT-2': 'SONIPAT', DEL: 'DELHI', MUM: 'MUMBAI' })[location];
    const designation = text(resolution.designation || s.Designation || existing?.designation || (overrides.acceptSourceAsIs ? 'Not provided' : ''));
    if (!workLocation || !designation) { blockers.push({ code, issue: 'Location or designation missing' }); continue; }
    const reviewIssues = [];
    if (!companyCode) reviewIssues.push('Company is not provided; source prefix preserved for assignment');
    if (designation === 'Not provided') reviewIssues.push('Designation is not provided in the source');
    if (rows.length > 1) reviewIssues.push(`Duplicate source rows: primary ${chosen.sheet}, row ${chosen.row}; other source rows preserved`);
    const sourceBank = { accountNumber: text(s['BANK A/C NO.']), ifscCode: norm(s['IFSC CODE']), bankName: text(s['BANK NAME']) };
    if (typeof s['BANK A/C NO.'] === 'number') reviewIssues.push('Bank account was numeric in Excel; confirm leading zeros');
    if (sourceBank.ifscCode && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(sourceBank.ifscCode)) reviewIssues.push('Invalid source IFSC preserved for correction');
    const exited = norm(s.REMARK) === 'LEFT' || !!date(s['DATE OF TERMINATE']);
    if (exited && !date(s['DATE OF TERMINATE'])) reviewIssues.push('LEFT without exit date');
    if (date(s['Date of Confirmation'])) reviewIssues.push('Source confirmation date is unverified');
    const masterDetails = {
      fatherOrHusbandName: text(s["Father's / Husband's Name"]), dateOfBirth: date(s['Date of Birth']),
      confirmationDate: date(s['Date of Confirmation']), confirmationDateVerified: false,
      gender: norm(s.Gender), maritalStatus: norm(s['Marital Status']), alternateMobile: text(s['ALTERNATE NO']),
      permanentAddress: text(s['Permanent Address']), presentAddress: text(s['Present Address']), qualifications: text(s.QUALIFICATIONS),
      aadhaarNumber: text(s['Aadhar Number']), panNumber: norm(s['PAN NO.']),
      uan: /EXEMPT/i.test(text(s.UAN)) ? '' : text(s.UAN), esiNumber: /EXEMPT/i.test(text(s['ESI No.'])) ? '' : text(s['ESI No.']),
      epfStatus: /EXEMPT/i.test(text(s.UAN)) ? 'EXEMPTED' : s.UAN ? 'REGISTERED' : 'NOT_PROVIDED',
      esiStatus: /EXEMPT/i.test(text(s['ESI No.'])) ? 'EXEMPTED' : s['ESI No.'] ? 'REGISTERED' : 'NOT_PROVIDED',
      nomineeName: text(s['Nominee Name']), nomineeRelationship: text(s['Relation with Nominee']), nomineeDateOfBirth: date(s['DOB of Nominee']),
      labourRegistrationStatus: text(s['LABOUR DEPTT. ONLINE STATUS']), departmentLabel: text(s.Department),
      sourceRemark: text(s.REMARK), documentCheckStatus: text(s.STATUS), sourceBank,
      salaryReference: { basic: number(s.BASIC), hra: number(s.HRA), conveyance: number(s['Conv. Allow.']), medical: number(s['Medical Allow']), special: number(s['Spl. Allow.']), other: number(s.Other), gross: number(s['Gross Salary']), epfWages: number(s['epf wages']) },
      sourceAlternatives: rows.filter(r => r !== chosen).map(r => ({ sheet: r.sheet, row: r.row, fields: r.source })),
      sourceFields: Object.fromEntries(Object.entries(s).filter(([key]) => !['Sr. No.', 'AGE', 'EXPERIENCE'].includes(key))),
      reviewIssues, sourceFileHash: fileHash, sourceSheet: chosen.sheet, sourceRow: chosen.row, reconciledAt: new Date(),
    };
    const data = {
      employeeCode: code, companyCode: companyCode || null, fullName: text(s.Name), mobileNumber: text(s['MOBILE NO.']) || existing?.mobileNumber || null,
      workLocation, workUnit: location === 'UNIT-1' ? 'UNIT_1' : location === 'UNIT-2' ? 'UNIT_2' : null,
      department: department._id, orgUnitCode: mapped[1], designation,
      joiningDate: date(s['Date of Joining']) || existing?.joiningDate || null,
      status: exited ? 'EXITED' : existing?.status === 'NOTICE_PERIOD' ? 'NOTICE_PERIOD' : 'ACTIVE',
      exitDate: exited ? date(s['DATE OF TERMINATE']) || existing?.exitDate || null : null,
      biometricCode: resolution.biometricCode || existing?.biometricCode || code, archived: false, archiveReason: '', masterDetails,
    };
    for (const [key, header] of [['personalEmail', 'SE PERSONAL EMAIL ID'], ['officialEmail', 'SE OFFICIAL EMAIL ID']]) {
      const email = text(s[header]).toLowerCase();
      if (!email) continue;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { reviewIssues.push(`Invalid ${header}; original preserved`); continue; }
      if (key === 'officialEmail' && employees.some(e => id(e) !== id(existing) && e.officialEmail === email)) reviewIssues.push('Shared official email belongs to another employee; current email preserved');
      else data[key] = email;
    }
    if (/^\d{9,18}$/.test(sourceBank.accountNumber) && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(sourceBank.ifscCode)) data.bankDetails = { ...sourceBank, accountHolderName: existing?.bankDetails?.accountHolderName || data.fullName, branch: existing?.bankDetails?.branch || '' };
    if (employees.some(e => id(e) !== id(existing) && norm(e.biometricCode) === norm(data.biometricCode))) blockers.push({ code, issue: 'Biometric identity conflict' });
    try { await new Employee({ ...(existing || {}), ...data }).validate(); }
    catch (errors) { blockers.push({ code, issue: 'Model validation failed', fields: Object.keys(errors.errors || {}) }); }
    records.push({ existing, data });
  }
  const emailGroups = new Map();
  for (const record of records) {
    const email = record.data.officialEmail;
    if (email) { if (!emailGroups.has(email)) emailGroups.set(email, []); emailGroups.get(email).push(record); }
  }
  for (const rows of emailGroups.values()) if (rows.length > 1) {
    for (const record of rows) {
      delete record.data.officialEmail;
      record.data.masterDetails.reviewIssues.push('Shared official email in master; existing login email preserved');
    }
  }
  const absent = employees.filter(e => !groups.has(norm(e.employeeCode)) && !e.archived);
  const scriptHash = hash(fs.readFileSync(__filename));
  const stateHash = hash(JSON.stringify({ fileHash, scriptHash, overrides, employees: employees.map(e => ({ id: id(e), updatedAt: e.updatedAt, code: e.employeeCode, user: e.user })), users }));
  return { stateHash, records, exits, skippedLeft, absent, blockers, warnings, employees, users, expectedCount: groups.size };
}
async function main() {
  const arg = key => { const i = process.argv.indexOf(key); return i < 0 ? '' : process.argv[i + 1]; };
  if (!arg('--file')) throw Error('Supply --file with the master workbook');
  const overrides = arg('--overrides') ? JSON.parse(fs.readFileSync(arg('--overrides'), 'utf8')) : {};
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, serverSelectionTimeoutMS: 12000 });
  try {
    const plan = await build(arg('--file'), overrides);
    console.log(JSON.stringify({ mode: process.argv.includes('--apply') ? (process.argv.includes('--allow-partial') ? 'APPLY_RESOLVED_ONLY' : 'APPLY') : 'PREVIEW', planHash: plan.stateHash, expectedEmployees: plan.expectedCount, updates: plan.records.filter(r => r.existing).length, additions: plan.records.filter(r => !r.existing).length, archiveCount: plan.absent.length, existingLeftToExit: plan.exits.length, newLeftSkipped: plan.skippedLeft.length, blockers: plan.blockers, warnings: plan.warnings }, null, 2));
    if (!process.argv.includes('--apply')) return;
    if (plan.blockers.length && !process.argv.includes('--allow-partial')) throw Error('Resolve preview blockers or use --allow-partial to process only unambiguous records');
    if (arg('--expected-plan-hash') !== plan.stateHash) throw Error('Plan changed; preview again');
    if (!plan.records.length) throw Error('No valid employee records to process');
    if (!require('path').isAbsolute(arg('--backup'))) throw Error('Supply an absolute --backup path');
    for (const record of plan.records.filter(r => !r.existing)) record.newId = new mongoose.Types.ObjectId();
    const attendance = await Attendance.find({ $or: [{ employeeId: null }, { userId: null }] }).lean();
    fs.writeFileSync(arg('--backup'), mongoose.mongo.BSON.EJSON.stringify({ createdAt: new Date(), planHash: plan.stateHash, insertedEmployeeIds: plan.records.filter(r => !r.existing).map(r => r.newId), employees: plan.employees, users: plan.users, attendance }, { relaxed: false }), { flag: 'wx', mode: 0o600 });
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        for (const r of plan.records) {
          if (r.existing) {
            const result = await Employee.updateOne({ _id: r.existing._id, updatedAt: r.existing.updatedAt }, { $set: r.data }, { session, runValidators: true });
            if (!result.matchedCount) throw Error('Employee changed since preview; transaction aborted');
          }
          else r.created = (await Employee.create([{ _id: r.newId, ...r.data, source: 'LEGACY' }], { session }))[0];
        }
        for (const row of plan.exits) {
          await Employee.updateOne({ _id: row.existing._id }, { $set: {
            status: 'EXITED', archived: true, archiveReason: 'Marked LEFT in master sheet', exitDate: row.exitDate,
            'masterDetails.sourceRemark': 'LEFT', 'masterDetails.sourceSheet': row.sheet, 'masterDetails.sourceRow': row.row,
          } }, { session });
        }
        for (const e of plan.absent) await Employee.updateOne({ _id: e._id }, { $set: { archived: true, archiveReason: 'Outside approved master sheet', status: 'INACTIVE' } }, { session });
        for (const r of plan.records) {
          const e = r.existing || r.created;
          const matches = plan.users.filter(u => id(u) === id(e.user) || id(u.employee) === id(e));
          if (matches.length > 1) throw Error('Conflicting user links; no changes committed');
          const user = matches[0];
          await Attendance.updateMany({ employeeId: null, employeeCode: r.data.employeeCode }, { $set: { employeeId: e._id, employeeName: r.data.fullName, biometricCode: r.data.biometricCode } }, { session });
          if (user) await Attendance.updateMany({ employeeId: e._id, userId: null }, { $set: { userId: user._id } }, { session });
        }
      });
    } finally { await session.endSession(); }
    console.log(JSON.stringify({ complete: plan.blockers.length === 0, resolvedRecordsApplied: plan.records.length, existingLeftExited: plan.exits.length, newLeftSkipped: plan.skippedLeft.length, outsideMasterInactivated: plan.absent.length, unresolved: plan.blockers.length, visibleEmployees: await Employee.countDocuments({ archived: { $ne: true } }), deletedEmployees: 0, backup: arg('--backup') }));
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { build, main };
