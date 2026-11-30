// Insert-only import. Existing employee codes and linked records are never updated.
// Preview: node src/script/importMissingOctoberEmployees.js
// Apply:   node src/script/importMissingOctoberEmployees.js --apply --backup /private/path.json
require('dotenv').config({ quiet: true });
const fs = require('fs');
const crypto = require('crypto');
const mongoose = require('mongoose');
const XLSX = require('xlsx');
const { Employee } = require('../employee/employee.model');
const { Department } = require('../department/department.model');
const norm = value => String(value || '').trim().toUpperCase();
const source = process.argv.includes('--file') ? process.argv[process.argv.indexOf('--file') + 1] : '/Users/bharat/Downloads/Salary Workflow - Oct2026.csv';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const serialize = value => mongoose.mongo.BSON.EJSON.stringify(value, { relaxed: false });
const money = value => Number(String(value || '0').replace(/,/g, ''));
function date(value) {
  const match = String(value || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) throw Error('Missing or invalid source joining date');
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const result = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(result.getTime()) || result.toISOString().slice(0, 10) !== iso) throw Error('Invalid source joining date');
  return result;
}
async function main() {
  const workbook = XLSX.readFile(source, { raw: true });
  const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: true, defval: '' });
  const rows = matrix.slice(2).filter(row => row[0]).map(row => Object.fromEntries(matrix[1].map((key, index) => [key, row[index] ?? ''])));
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    const existing = await Employee.find().select('+masterDetails +bankDetails').lean();
    const byCode = new Map(existing.map(row => [norm(row.employeeCode), row]));
    const groups = new Map();
    for (const row of rows) {
      const code = norm(row['Emp Code']);
      if (byCode.has(code)) continue;
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push(row);
    }
    const department = await Department.findOne({ code: 'OPS', status: 'ACTIVE' }).lean();
    if (!department) throw Error('Operations department mapping is missing');
    const documents = [];
    for (const [code, matches] of groups) {
      if (new Set(matches.map(row => JSON.stringify(row))).size !== 1) throw Error(`Conflicting CSV rows for ${code}`);
      const row = matches[0];
      if (norm(row.Status) !== 'EMPLOYED') continue;
      const company = { SE: 'SANDEEP_ENTERPRISES', SI: 'SI', VESS: 'VESS', SF: 'SF', FERMECH: 'FERMECH', MULTIPACK: 'MULTIPACK' }[norm(row.Company)];
      const location = { DEL: 'DELHI', SNP: 'SONIPAT', MUM: 'MUMBAI', BENG: 'BENGALURU' }[norm(row.Location)];
      const orgUnit = { MANAGEMENT: 'DIR_BOARD', 'BACKEND OPS': 'OPS_BACKEND' }[norm(row.Department)];
      if (!company || !location || !orgUnit) throw Error(`Resolve company/location/department mapping for ${code}`);
      const gross = money(row.Salary);
      if (!Number.isFinite(gross) || gross < 0) throw Error(`Invalid salary reference for ${code}`);
      const document = new Employee({ employeeCode: code, fullName: String(row.NAME).trim(), companyCode: company,
        orgUnitCode: orgUnit, department: department._id, designation: String(row.Position).trim(),
        workLocation: location, joiningDate: date(row.DOJ), status: 'ACTIVE', archived: false, source: 'LEGACY',
        masterDetails: { departmentLabel: row.Department, salaryReference: { gross },
          sourceFields: row, sourceFileHash: hash(fs.readFileSync(source)), sourceSheet: 'October payroll CSV',
          sourceRow: rows.indexOf(row) + 3, reconciledAt: new Date(),
          reviewIssues: ['October payroll source: bank, contact and biometric details are not provided. Salary breakdown requires confirmation; historical salary retained as reference only.'] } });
      await document.validate();
      documents.push(document);
    }
    console.log(JSON.stringify({ missing: documents.map(row => ({ code: row.employeeCode, name: row.fullName, company: row.companyCode })), existingUnchanged: existing.length, bankDetailsAvailableForNewCodes: 0, apply: process.argv.includes('--apply') }));
    if (!process.argv.includes('--apply') || !documents.length) return;
    const backupIndex = process.argv.indexOf('--backup');
    if (backupIndex < 0 || !process.argv[backupIndex + 1]) throw Error('Private backup path is required');
    fs.writeFileSync(process.argv[backupIndex + 1], serialize(existing), { mode: 0o600, flag: 'wx' });
    await mongoose.connection.transaction(async session => {
      for (const document of documents) {
        if (await Employee.exists({ employeeCode: document.employeeCode }).session(session)) throw Error('Employee list changed. Preview again');
        await document.save({ session });
      }
    });
    const after = await Employee.find({ _id: { $in: existing.map(row => row._id) } }).select('+masterDetails +bankDetails').lean();
    const afterMap = new Map(after.map(row => [String(row._id), row]));
    if (existing.some(row => hash(serialize(row)) !== hash(serialize(afterMap.get(String(row._id)))))) throw Error('Existing-record verification differs; inspect backup');
    console.log(JSON.stringify({ inserted: documents.length, existingRecordsVerifiedUnchanged: after.length, salaryStructuresModified: 0, accountsModified: 0, attendanceModified: 0 }));
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('Import failed. Review source mappings, database access and backup path; no sensitive data logged.'); process.exitCode = 1; });
