const path = require('path');
const ExcelJS = require('exceljs');
const number = value => Number(value || 0);
const excelRound = value => Math.sign(value) * Math.round(Math.abs(value) + Number.EPSILON);

// Group every monthly earning exactly once; preserve the saved component amounts.
function monthlyComponents(record) {
  const groups = [0, 0, 0, 0];
  for (const component of record.salarySnapshot?.earnings || []) {
    const code = String(component.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const index = ['BASIC', 'BASICPAY', 'BASICSALARY'].includes(code) ? 0
      : ['HRA', 'HOUSERENT', 'HOUSERENTALLOWANCE'].includes(code) ? 1
        : ['CONVEYANCE', 'CONVEYANCEALLOWANCE', 'CONV', 'CONVY', 'CONVALLOWANCE'].includes(code) ? 2 : 3;
    groups[index] += number(component.amount);
  }
  return groups;
}

async function createDepartmentWorkbook(run, records) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path.join(__dirname, 'templates', 'department.xlsx'));
  workbook.calcProperties.fullCalcOnLoad = true;
  const sheet = workbook.getWorksheet('Dept Sheet');
  const date = new Date(`${run.payrollMonth}-01T00:00:00Z`);
  const month = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  sheet.getCell('B1').value = `${month}${date.getUTCFullYear()}`;
  sheet.getCell('N2').value = `GROSS EARNINGS ${month.toUpperCase()}.`;
  sheet.getCell('Y2').note = 'Management Payable Salary before advance and statutory deductions.';
  sheet.getCell('Z2').note = 'Reconciliation difference: management payable salary minus rounded department earnings. Not evidence of cash payment.';
  sheet.getCell('L2').note = 'Payroll unpaid-day equivalent, including half-day loss. Full-month management exemptions are identified in Remarks; actual attendance remains unchanged.';
  const rowStyle = Array.from({ length: 35 }, (_, index) => JSON.parse(JSON.stringify(sheet.getCell(3, index + 1).style)));
  records.forEach((record, index) => {
    const row = index + 3;
    const employee = record.employeeSnapshot || {};
    const attendance = record.attendanceSnapshot || {};
    const workflow = record.monthlyWorkflow || {};
    const money = record.money || {};
    const days = number(attendance.calendarDays);
    const payable = number(attendance.payableDays);
    if (!(days > 0) || payable < 0 || payable > days) {
      throw Object.assign(new Error(`Review attendance days for ${employee.employeeCode} before downloading the department report`), { statusCode: 409 });
    }
    const monthly = monthlyComponents(record);
    const earned = monthly.map(value => excelRound(value / days * payable));
    const gross = earned.reduce((sum, value) => sum + value, 0);
    const deduction = code => (money.deductions || []).filter(item => item.code === code).reduce((sum, item) => sum + number(item.amount), 0);
    const advance = number(workflow.openingAdvance) + number(workflow.advanceIssued);
    const recovery = deduction('ADVANCE_RECOVERY');
    const actual = number(money.grossEarnings);
    const remarks = [attendance.payrollAttendanceBasis === 'FULL_MONTH'
      ? 'Full-month management payroll exemption; actual punches unchanged. Unpaid days, if any, reflect joining/exit dates.'
      : 'Actual attendance; component-wise rounding.'];
    if (Math.abs(actual - gross) > 0.01) remarks.push('Diff Csh is reconciliation only; includes rounding, payroll basis or other earnings differences.');
    const values = [employee.employeeCode || '', employee.employeeName || '', ...monthly, ...earned,
      days, days - payable, payable, gross, advance, recovery, advance - recovery,
      deduction('TDS'), deduction('FINE') || '', remarks.join(' '),
      employee.joiningDate ? new Date(employee.joiningDate) : '', '', '', deduction('TDS'), actual, actual - gross,
      '', '', '', '', '', '', number(record.salarySnapshot?.monthlyGross), '',
      ({ SONIPAT: 'SNP', DELHI: 'DEL', MUMBAI: 'MUM' })[employee.workLocation] || employee.workLocation || ''];
    const target = sheet.getRow(row);
    target.height = sheet.getRow(3).height;
    for (let column = 1; column <= 35; column += 1) {
      const cell = target.getCell(column);
      cell.style = JSON.parse(JSON.stringify(rowStyle[column - 1]));
      cell.value = values[column - 1];
    }
    // All formulas reference this workbook only, with cached values for preview readers.
    ['G', 'H', 'I', 'J'].forEach((column, i) => {
      target.getCell(column).value = { formula: `ROUND(${String.fromCharCode(67 + i)}${row}/K${row}*M${row},0)`, result: earned[i] };
    });
    target.getCell('L').value = { formula: `K${row}-M${row}`, result: days - payable };
    target.getCell('N').value = { formula: `SUM(G${row}:J${row})`, result: gross };
    target.getCell('Q').value = { formula: `O${row}-P${row}`, result: advance - recovery };
    target.getCell('Z').value = { formula: `Y${row}-N${row}`, result: actual - gross };
    target.getCell('U').numFmt = 'dd/mm/yyyy';
  });
  sheet.pageSetup.printArea = `A1:AI${records.length + 2}`;
  return workbook.xlsx.writeBuffer();
}
module.exports = { createDepartmentWorkbook, monthlyComponents };
