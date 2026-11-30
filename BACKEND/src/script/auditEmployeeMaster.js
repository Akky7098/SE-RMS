/*
 * Read-only workbook audit. No database connection or writes.
 * Usage: node src/script/auditEmployeeMaster.js "/path/MASTER DATA (1).xlsx"
 * Formula cached results are inspected only; formulas are never executed.
 * Reports contain row references and counts, never personal/bank/identity values.
 */
const ExcelJS = require('exceljs');
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
function value(cell) {
  const raw = cell.value;
  if (raw && !(raw instanceof Date) && typeof raw === 'object') {
    if (raw.error || raw.result?.error) return null;
    if (raw.formula || raw.sharedFormula) return raw.result ?? null;
    return raw.text ?? raw.richText?.map(part => part.text).join('') ?? null;
  }
  return raw;
}
function number(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const result = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(result) ? result : null;
}
async function audit(file) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const masterNames = ['EMP Detail', 'Delhi_Master Data'];
  const report = { sheets: [], uniqueEmployeeCodes: 0, duplicateCodeGroups: [], issues: {} };
  const codes = new Map();
  const issue = (type, sheet, row) => {
    (report.issues[type] ||= []).push({ sheet, row });
  };
  for (const sheet of book.worksheets) {
    if (!masterNames.includes(sheet.name)) {
      report.sheets.push({ sheet: sheet.name, usage: 'REFERENCE_ONLY', physicalRows: sheet.rowCount });
      continue;
    }
    const headers = new Map();
    sheet.getRow(1).eachCell((cell, index) => { if (value(cell)) headers.set(normalize(value(cell)), index); });
    const column = name => headers.get(normalize(name));
    const get = (row, name) => column(name) ? value(row.getCell(column(name))) : null;
    const stats = { sheet: sheet.name, usage: 'EMPLOYEE_MASTER', physicalRows: sheet.rowCount, employees: 0, missing: {}, values: {}, headers: [...headers.keys()] };
    for (let index = 2; index <= sheet.rowCount; index++) {
      const row = sheet.getRow(index);
      const name = normalize(get(row, 'Name'));
      const code = normalize(get(row, 'Token No.'));
      if (!name && !code) continue; // Ignore formatted empty rows and unrelated helper columns.
      stats.employees++;
      if (!name) issue('missingName', sheet.name, index);
      if (!code || !/^[A-Z]+\d+$/.test(code)) issue('invalidEmployeeCode', sheet.name, index);
      if (code) {
        if (!codes.has(code)) codes.set(code, []);
        codes.get(code).push({ sheet: sheet.name, row: index });
      }
      for (const key of ['Location', 'Department', 'Designation', 'Date of Birth', 'Date of Joining', 'MOBILE NO.', 'SE PERSONAL EMAIL ID', 'SE OFFICIAL EMAIL ID', 'PAN NO.', 'Aadhar Number', 'BANK A/C NO.', 'IFSC CODE', 'Nominee Name']) {
        if (!get(row, key)) stats.missing[key] = (stats.missing[key] || 0) + 1;
      }
      for (const key of ['SE', 'Location', 'Department', 'REMARK', 'STATUS', 'S,W', 'Y, No']) {
        const text = normalize(get(row, key)) || '(BLANK)';
        const distribution = stats.values[key] ||= {};
        distribution[text] = (distribution[text] || 0) + 1;
      }
      const joining = get(row, 'Date of Joining'), confirmation = get(row, 'Date of Confirmation');
      if (joining instanceof Date && confirmation instanceof Date && confirmation - joining === 86400000) issue('confirmationExactlyOneDayAfterJoining', sheet.name, index);
      const dob = get(row, 'Date of Birth');
      if (dob && !(dob instanceof Date)) issue('birthDateNeedsParsing', sheet.name, index);
      if (joining && !(joining instanceof Date)) issue('joiningDateNeedsParsing', sheet.name, index);
      if (dob instanceof Date && joining instanceof Date && dob >= joining) issue('birthAfterJoining', sheet.name, index);
      const bank = get(row, 'BANK A/C NO.');
      if (typeof bank === 'number') issue('numericBankAccountVerifyLeadingZeros', sheet.name, index);
      if (bank && !/^\d{9,18}$/.test(String(bank).trim())) issue('invalidBankAccount', sheet.name, index);
      const ifsc = normalize(get(row, 'IFSC CODE'));
      if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) issue('invalidIfsc', sheet.name, index);
      for (const field of ['SE PERSONAL EMAIL ID', 'SE OFFICIAL EMAIL ID']) {
        const email = String(get(row, field) || '').trim();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issue('invalidEmail', sheet.name, index);
      }
      if (['LEFT', 'TERMINATED', 'EXITED'].includes(normalize(get(row, 'REMARK'))) && !get(row, 'DATE OF TERMINATE')) issue('exitRemarkWithoutExitDate', sheet.name, index);
      const components = ['BASIC', 'HRA', 'Conv. Allow.', 'Medical Allow', 'Spl. Allow.', 'Other'].map(key => number(get(row, key)));
      const gross = number(get(row, 'Gross Salary'));
      if (gross !== null && components.some(n => n !== null) && Math.abs(components.reduce((sum, n) => sum + (n || 0), 0) - gross) > 1) issue('salaryComponentsDoNotMatchGross', sheet.name, index);
    }
    report.sheets.push(stats);
  }
  report.uniqueEmployeeCodes = codes.size;
  report.duplicateCodeGroups = [...codes.values()].filter(rows => rows.length > 1);
  report.issueCounts = Object.fromEntries(Object.entries(report.issues).map(([key, rows]) => [key, rows.length]));
  return report;
}
if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: node src/script/auditEmployeeMaster.js "/path/master.xlsx"'); process.exitCode = 1; }
  else audit(file).then(report => console.log(JSON.stringify(report, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { audit };
