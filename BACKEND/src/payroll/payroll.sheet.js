const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const { PayrollRun, EmployeePayroll } = require('./payroll.model');

const HEADERS = ['Emp Code', 'NAME', 'Type', 'Department', 'Position', 'Location', 'DOJ', 'Company', 'Salary', 'Chq/Cs', 'WD', 'Leaves', 'HD', 'NWD', 'Payable Salary', 'ADV', 'ADV DED', 'BALANCE ADV', 'NET PAYABLE', 'SW', 'ESI', 'PF', 'TDS', 'NET PAID', 'CHQ Amt', 'Bhalgarh cash', 'DELHI', 'MUM', 'Spend Leave', 'Fine', 'Status'];
const number = value => Number(value || 0);
const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
const monthLabel = date => date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + date.getUTCFullYear();

function toRow(record) {
  const employee = record.employeeSnapshot || {};
  const attendance = record.attendanceSnapshot || {};
  const workflow = record.monthlyWorkflow || {};
  const money = record.money || {};
  const deductions = money.deductions || [];
  const allowed = new Set(['ADVANCE_RECOVERY', 'SW', 'ESI', 'PF', 'TDS', 'FINE']);
  if (deductions.some(item => number(item.amount) !== 0 && !allowed.has(item.code))) {
    throw Object.assign(new Error(`Payroll for ${employee.employeeCode} contains deductions outside the reference sheet columns. Review these deductions before exporting.`), { statusCode: 409 });
  }
  const deduction = code => round(deductions.filter(item => item.code === code).reduce((sum, item) => sum + number(item.amount), 0));
  const advance = round(number(workflow.openingAdvance) + number(workflow.advanceIssued));
  const recovery = deduction('ADVANCE_RECOVERY');
  const gross = number(money.grossEarnings);
  const days = number(attendance.calendarDays);
  const halfDays = number(attendance.halfDays);
  const payableDays = number(attendance.payableDays);
  const joiningDate = employee.joiningDate ? new Date(employee.joiningDate) : null;
  return [
    employee.employeeCode || '', employee.employeeName || '',
    ({ SALARY: 'Salary', COMMISSION: 'Comm', PROFESSIONAL: 'Prof' })[workflow.payCategory] || 'Salary',
    employee.departmentId?.name || '', employee.designation || '',
    ({ SONIPAT: 'SNP', DELHI: 'DEL', MUMBAI: 'MUM', BENGALURU: 'BENG' })[employee.workLocation] || employee.workLocation || '',
    joiningDate && !Number.isNaN(joiningDate.getTime()) ? joiningDate.toLocaleDateString('en-GB', { timeZone: 'UTC' }) : '',
    ['SANDEEP_EDGETECH', 'SANDEEP_ENTERPRISES'].includes(employee.companyCode) ? 'SE' : employee.companyCode || '',
    number(record.salarySnapshot?.monthlyGross), workflow.paymentMode === 'CASH' ? 'Cs' : 'Chq',
    days, round(Math.max(0, days - payableDays - halfDays * 0.5)), halfDays, payableDays,
    gross, advance, recovery, round(advance - recovery), round(gross - recovery),
    deduction('SW'), deduction('ESI'), deduction('PF'), deduction('TDS'), number(money.netPay),
    number(workflow.chequeAmount), number(workflow.bhalgarhCash), number(workflow.delhiCash), number(workflow.mumbaiCash),
    '', deduction('FINE') || '', employee.exitDate ? 'Terminated' : 'Employed'
  ];
}

async function createWorkbook(run, records) {
  const date = new Date(`${run.payrollMonth}-01T00:00:00Z`);
  const previous = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
  const rows = records.map(toRow);
  const totals = Array(31).fill('');
  totals[0] = 'Cur Month:';
  totals[1] = monthLabel(date);
  totals[2] = monthLabel(previous);
  for (let column = 14; column <= 29; column += 1) {
    totals[column] = round(rows.reduce((sum, row) => sum + number(row[column]), 0));
  }
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(monthLabel(date));
  sheet.addRows([totals, HEADERS, ...rows]);
  records.forEach((record, index) => {
    if (record.attendanceSnapshot?.payrollAttendanceBasis === 'FULL_MONTH') {
      sheet.getCell(index + 3, 14).note = 'Full-month management payroll exemption. Actual punches are unchanged; joining/exit dates are prorated.';
      sheet.getCell(index + 3, 12).note = 'Unpaid-day equivalent for payroll only; management exemption applies. This is not an attendance register.';
    }
  });
  return workbook.xlsx.writeBuffer();
}

const download = asyncHandler(async (req, res) => {
  const report = req.query.report || 'management';
  if (!['management', 'department'].includes(report)) return res.status(400).json({ success: false, message: 'Invalid payroll report type' });
  const id = req.params.payrollRunId;
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ success: false, message: 'Invalid payroll run' });
  const run = await PayrollRun.findById(id).lean();
  if (!run) return res.status(404).json({ success: false, message: 'Payroll run not found' });
  if (run.status === 'DRAFT') return res.status(409).json({ success: false, message: 'Generate payroll before downloading the sheet' });
  const records = await EmployeePayroll.find({ payrollRunId: id })
    .populate('employeeSnapshot.departmentId', 'name')
    .sort({ 'employeeSnapshot.employeeCode': 1 }).lean();
  if (!records.length) return res.status(409).json({ success: false, message: 'No generated employee payroll records found' });
  const buffer = report === 'department'
    ? await require('./payroll.department-sheet').createDepartmentWorkbook(run, records)
    : await createWorkbook(run, records);
  const prefix = report === 'department' ? 'Department Sheet' : 'Salary Workflow';
  const company = String(run.companyCode || 'All').replace(/[^a-zA-Z0-9_-]/g, '');
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${prefix} - ${run.payrollMonth}-${company}.xlsx"`,
    'Cache-Control': 'no-store'
  });
  res.send(Buffer.from(buffer));
});

module.exports = { download, createWorkbook, HEADERS };
