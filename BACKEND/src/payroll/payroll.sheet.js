const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');

const {
  PayrollRun,
  EmployeePayroll
} = require('./payroll.model');

const HEADERS = [
  'Emp Code',
  'NAME',
  'Type',
  'Department',
  'Position',
  'Location',
  'DOJ',
  'Company',
  'Salary',
  'Chq/Cs',
  'WD',
  'Leaves',
  'HD',
  'NWD',
  'Payable Salary',
  'ADV',
  'ADV DED',
  'BALANCE ADV',
  'NET PAYABLE',
  'SW',
  'ESI',
  'PF',
  'TDS',
  'NET PAID',
  'CHQ Amt',
  'Bhalgarh cash',
  'DELHI',
  'MUM',
  'Spend Leave',
  'Fine',
  'Status'
];

const round = value =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const number = value => {
  if (
    value == null ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return null;
  }

  const result = Number(value);

  return Number.isFinite(result)
    ? result
    : null;
};

const normalizeCode = value =>
  String(value ?? '').trim().toUpperCase();

const monthLabel = date =>
  date.toLocaleString('en-US', {
    month: 'short',
    timeZone: 'UTC'
  }) + date.getUTCFullYear();

const amountsMatch = (a, b) =>
  Number.isFinite(a) &&
  Number.isFinite(b) &&
  Math.abs(round(a) - round(b)) < 0.005;

const createError = (message, statusCode = 409) =>
  Object.assign(
    new Error(message),
    { statusCode }
  );

// ========================================================
// PAYROLL MONTH
// ========================================================

function getMonthDetails(run) {
  const payrollMonth = String(
    run?.payrollMonth || ''
  );

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) {
    throw createError('Invalid payroll month.');
  }

  const date = new Date(
    `${payrollMonth}-01T00:00:00Z`
  );

  const year = date.getUTCFullYear();

  const month = date.getUTCMonth() + 1;

  const days = new Date(
    Date.UTC(year, month, 0)
  ).getUTCDate();

  const previous = new Date(
    Date.UTC(year, month - 2, 1)
  );

  return {
    year,
    month,
    days,
    currentLabel: monthLabel(date),
    previousLabel: monthLabel(previous)
  };
}

// ========================================================
// DATE FORMAT
// ========================================================

function formatDate(value) {
  if (!value) return '';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toLocaleDateString('en-GB', {
    timeZone: 'UTC'
  });
}

// ========================================================
// EMPLOYEE PAYROLL DATA
// ========================================================

function getPayrollData(record, days) {
  const employee = record.employeeSnapshot || {};

  const salary = record.salarySnapshot || {};

  const attendance = record.attendanceSnapshot || {};

  const workflow = record.monthlyWorkflow || {};

  const money = record.money || {};

  const issues = [];

  const addIssue = message => {
    if (!issues.includes(message)) {
      issues.push(message);
    }
  };

  function readAmount(value, label, optional = false) {
    if (value == null || value === '') {
      if (optional) return 0;

      addIssue(`${label} missing`);

      return null;
    }

    const amount = number(value);

    if (amount === null) {
      addIssue(`${label} invalid`);
    }

    return amount;
  }

  // ======================================================
  // EMPLOYEE EXCEPTIONS
  // ======================================================

  const exceptions = Array.isArray(record.exceptions)
    ? record.exceptions.filter(Boolean)
    : [];

  const blockers = exceptions.filter(
    item => normalizeCode(item.severity) === 'BLOCKER'
  );

  blockers.forEach(item => {
    addIssue(
      item.message ||
      item.code ||
      'Payroll setup exception'
    );
  });

  const hasPayrollException =
    normalizeCode(record.status) === 'EXCEPTION' ||
    blockers.length > 0;

  if (hasPayrollException) {
    addIssue('Payroll exception');
  }

  // ======================================================
  // MONTHLY SALARY
  // ======================================================

  const actualSalary = readAmount(
    salary.actualMonthlySalary ??
    salary.monthlyGross,
    'Monthly salary'
  );

  if (actualSalary !== null && actualSalary < 0) {
    addIssue('Negative monthly salary');
  }

  // ======================================================
  // ATTENDANCE
  //
  // Calendar days always come from the payroll month.
  // Zero payable days are valid.
  // ======================================================

  const snapshotDays = number(
    attendance.calendarDays
  );

  const savedPayableDays = number(
    attendance.payableDays
  );

  const savedHalfDays = number(
    attendance.halfDays ?? 0
  );

  const validPayableDays =
    savedPayableDays !== null &&
    savedPayableDays >= 0 &&
    savedPayableDays <= days;

  const validHalfDays =
    savedHalfDays !== null &&
    savedHalfDays >= 0 &&
    savedHalfDays <= days;

  const validAttendance =
    snapshotDays === days &&
    validPayableDays &&
    validHalfDays &&
    !hasPayrollException;

  if (!validAttendance) {
    addIssue('Attendance requires review');
  }

  const payableDays = validPayableDays
    ? savedPayableDays
    : null;

  const halfDays = validAttendance
    ? savedHalfDays
    : null;

  const leaveDays = validAttendance
    ? round(
        Math.max(
          0,
          days - payableDays - halfDays * 0.5
        )
      )
    : null;

  // ======================================================
  // SAVED PAYROLL AMOUNTS
  // ======================================================

  const gross = readAmount(
    money.grossEarnings,
    'Gross earnings'
  );

  const netPay = readAmount(
    money.netPay,
    'Net pay'
  );

  // ======================================================
  // DEDUCTIONS
  // ======================================================

  const deductionMap = new Map();

  const invalidCodes = new Set();

  const otherDeductions = [];

  const allowedCodes = new Set([
    'ADVANCE_RECOVERY',
    'SW',
    'ESI',
    'PF',
    'TDS',
    'FINE'
  ]);

  const hasDeductionArray =
    Array.isArray(money.deductions);

  let deductionsValid = hasDeductionArray;

  const deductions = hasDeductionArray
    ? money.deductions
    : [];

  if (!hasDeductionArray) {
    addIssue('Deduction details unavailable');
  }

  for (const item of deductions) {
    const code = normalizeCode(item?.code);

    const amount = number(item?.amount);

    if (amount === null || amount < 0) {
      invalidCodes.add(code);

      deductionsValid = false;

      addIssue(
        `Invalid ${code || 'unknown'} deduction`
      );

      continue;
    }

    deductionMap.set(
      code,
      round(
        (deductionMap.get(code) || 0) +
        amount
      )
    );

    if (
      amount !== 0 &&
      !allowedCodes.has(code)
    ) {
      otherDeductions.push({
        code,
        amount
      });
    }
  }

  const deduction = code => {
    if (
      !hasDeductionArray ||
      invalidCodes.has(code)
    ) {
      return null;
    }

    return deductionMap.get(code) || 0;
  };

  const recovery = deduction('ADVANCE_RECOVERY');

  const sw = deduction('SW');

  const esi = deduction('ESI');

  const pf = deduction('PF');

  const tds = deduction('TDS');

  const fine = deduction('FINE');

  const totalDeductions = deductionsValid
    ? round(
        [...deductionMap.values()].reduce(
          (sum, amount) => sum + amount,
          0
        )
      )
    : null;

  if (otherDeductions.length) {
    addIssue(
      'Additional deductions: ' +
      otherDeductions.map(
        item => `${item.code}: ${item.amount}`
      ).join(', ')
    );
  }

  // ======================================================
  // ADVANCES
  // ======================================================

  const openingAdvance = readAmount(
    workflow.openingAdvance,
    'Opening advance',
    true
  );

  const advanceIssued = readAmount(
    workflow.advanceIssued,
    'Advance issued',
    true
  );

  const advance =
    openingAdvance !== null &&
    advanceIssued !== null
      ? round(openingAdvance + advanceIssued)
      : null;

  const balanceAdvance =
    advance !== null &&
    recovery !== null
      ? round(advance - recovery)
      : null;

  const netPayable =
    gross !== null &&
    recovery !== null
      ? round(gross - recovery)
      : null;

  // ======================================================
  // PAYMENT ALLOCATION
  //
  // Preserve saved payment amounts.
  // Do not automatically generate cash amounts.
  // ======================================================

  const chequeAmount = readAmount(
    workflow.chequeAmount,
    'Cheque amount',
    true
  );

  const bhalgarhCash = readAmount(
    workflow.bhalgarhCash,
    'Bhalgarh cash',
    true
  );

  const delhiCash = readAmount(
    workflow.delhiCash,
    'Delhi cash',
    true
  );

  const mumbaiCash = readAmount(
    workflow.mumbaiCash,
    'Mumbai cash',
    true
  );

  const paymentAmounts = [
    chequeAmount,
    bhalgarhCash,
    delhiCash,
    mumbaiCash
  ];

  if (paymentAmounts.every(Number.isFinite)) {
    const paymentTotal = round(
      paymentAmounts.reduce(
        (sum, amount) => sum + amount,
        0
      )
    );

    if (
      paymentTotal !== 0 &&
      netPay !== null &&
      !amountsMatch(paymentTotal, netPay)
    ) {
      addIssue('Payment allocation mismatch');
    }
  }

  // ======================================================
  // REGULAR SALARY FORMULA VALIDATION
  // ======================================================

  const overtime = readAmount(
    money.overtimeAmount,
    'Overtime',
    true
  );

  const adjustmentEarnings = readAmount(
    money.adjustmentEarnings,
    'Adjustment earnings',
    true
  );

  const calculatedGross =
    validAttendance &&
    actualSalary !== null &&
    actualSalary >= 0
      ? Math.round(
          actualSalary / days * payableDays
        )
      : null;

  const useGrossFormula =
    validAttendance &&
    salary.actualMonthlySalary != null &&
    overtime === 0 &&
    adjustmentEarnings === 0 &&
    amountsMatch(calculatedGross, gross);

  // ======================================================
  // NET PAY VALIDATION
  // ======================================================

  const calculatedNetPay =
    gross !== null &&
    totalDeductions !== null
      ? round(
          Math.max(
            0,
            gross - totalDeductions
          )
        )
      : null;

  if (
    calculatedNetPay !== null &&
    netPay !== null &&
    !amountsMatch(calculatedNetPay, netPay)
  ) {
    addIssue('Net pay reconciliation mismatch');
  }

  const useNetFormula =
    deductionsValid &&
    otherDeductions.length === 0 &&
    amountsMatch(calculatedNetPay, netPay);

  const status = issues.length
    ? 'EXCEPTION'
    : employee.exitDate
      ? 'Terminated'
      : 'Employed';

  return {
    employee,
    salary,
    attendance,
    workflow,
    money,
    days,
    actualSalary,
    payableDays,
    halfDays,
    leaveDays,
    validAttendance,
    gross,
    netPay,
    advance,
    recovery,
    balanceAdvance,
    netPayable,
    sw,
    esi,
    pf,
    tds,
    fine,
    chequeAmount,
    bhalgarhCash,
    delhiCash,
    mumbaiCash,
    totalDeductions,
    useGrossFormula,
    useNetFormula,
    issues,
    status
  };
}

// ========================================================
// MANAGEMENT ROW — A TO AE
// ========================================================

function toRow(data) {
  const {
    employee,
    workflow
  } = data;

  return [
    // A — Emp Code
    employee.employeeCode || '',

    // B — NAME
    employee.employeeName || '',

    // C — Type
    ({
      SALARY: 'Salary',
      COMMISSION: 'Comm',
      PROFESSIONAL: 'Prof'
    })[workflow.payCategory] || 'Salary',

    // D — Department
    employee.departmentId?.name || '',

    // E — Position
    employee.designation || '',

    // F — Location
    ({
      SONIPAT: 'SNP',
      DELHI: 'DEL',
      MUMBAI: 'MUM',
      BENGALURU: 'BENG'
    })[employee.workLocation] ||
      employee.workLocation || '',

    // G — DOJ
    formatDate(employee.joiningDate),

    // H — Company
    [
      'SANDEEP_EDGETECH',
      'SANDEEP_ENTERPRISES'
    ].includes(employee.companyCode)
      ? 'SE'
      : employee.companyCode || '',

    // I — Salary
    data.actualSalary,

    // J — Chq/Cs
    workflow.paymentMode === 'CASH'
      ? 'Cs'
      : 'Chq',

    // K — WD
    data.days,

    // L — Leaves
    data.leaveDays,

    // M — HD
    data.halfDays,

    // N — NWD
    data.payableDays,

    // O — Payable Salary
    data.gross,

    // P — ADV
    data.advance,

    // Q — ADV DED
    data.recovery,

    // R — BALANCE ADV
    data.balanceAdvance,

    // S — NET PAYABLE
    data.netPayable,

    // T — SW
    data.sw,

    // U — ESI
    data.esi,

    // V — PF
    data.pf,

    // W — TDS
    data.tds,

    // X — NET PAID
    data.netPay,

    // Y — CHQ Amt
    data.chequeAmount,

    // Z — Bhalgarh cash
    data.bhalgarhCash,

    // AA — DELHI
    data.delhiCash,

    // AB — MUM
    data.mumbaiCash,

    // AC — Spend Leave
    '',

    // AD — Fine
    data.fine === 0 ? '' : data.fine,

    // AE — Status
    data.status
  ];
}

// November reconciliation is isolated from shared payroll/Department inputs.
const NOVEMBER_EXCLUSIONS = new Set(['SE1074', 'SE1219', 'SE1331', 'SE1404']);
const novemberManagement = run => run.payrollMonth === '2026-11' &&
  ['SANDEEP_ENTERPRISES', 'SANDEEP_EDGETECH'].includes(run.companyCode);
const RECONCILIATION_NOTICE = 'MANAGEMENT RECONCILIATION REPORT — not salary disbursement confirmation. SW, ESI and PF are excluded from this export and added back to NET PAID; actual payroll deductions and payments are unchanged. Advances remain pending reconciliation.';

function managementView(run, record) {
  const correction = novemberManagement(run) ? record.managementReconciliation : null;
  if (!correction || correction.payrollMonth !== run.payrollMonth) return record;
  return { ...record,
    employeeSnapshot: correction.employeeSnapshot || record.employeeSnapshot,
    monthlyWorkflow: correction.monthlyWorkflow || record.monthlyWorkflow,
    salarySnapshot: correction.salarySnapshot || record.salarySnapshot,
    attendanceSnapshot: correction.attendanceSnapshot || record.attendanceSnapshot,
    money: correction.money || record.money,
    // Original workflow/advances remain authoritative.
    status: correction.status || record.status,
    exceptions: correction.exceptions || record.exceptions
  };
}

// ========================================================
// CREATE MANAGEMENT WORKBOOK
// ========================================================

async function createWorkbook(run, records) {
  if (!Array.isArray(records) || !records.length) {
    throw createError(
      'No generated employee payroll records found.'
    );
  }

  const {
    days,
    currentLabel,
    previousLabel
  } = getMonthDetails(run);

  const exportRecords = records.filter(record =>
    !novemberManagement(run) || !NOVEMBER_EXCLUSIONS.has(normalizeCode(record.employeeSnapshot?.employeeCode))
  );
  if (!exportRecords.length) throw createError('No Management reconciliation rows found.');
  const prepared = exportRecords.map(record => {
    const data = getPayrollData(managementView(run, record), days);
    const actualNetPay = data.netPay;
    const actualStatutory = [data.sw, data.esi, data.pf];
    const adjustment = actualStatutory.every(Number.isFinite)
      ? round(actualStatutory.reduce((total, value) => total + value, 0)) : null;
    return { ...data, actualNetPay, actualStatutory, adjustment,
      sw: 0, esi: 0, pf: 0,
      netPay: actualNetPay !== null && adjustment !== null ? round(actualNetPay + adjustment) : null
    };
  });

  const rows = prepared.map(toRow);

  const workbook = new ExcelJS.Workbook();

  workbook.creator = 'SE-RMS';

  workbook.calcProperties.fullCalcOnLoad = true;

  // ONLY ONE WORKSHEET

  const sheet = workbook.addWorksheet(
    currentLabel
  );

  // ======================================================
  // ROW 1 — ORIGINAL OCTOBER FORMAT
  // ======================================================

  const totals = Array(31).fill('');

  totals[0] = 'Cur Month:';

  totals[1] = currentLabel;

  totals[2] = previousLabel;

  sheet.addRows([
    totals,
    HEADERS,
    ...rows
  ]);

  const lastRow = rows.length + 2;

  // ======================================================
  // EMPLOYEE FORMULAS
  // ======================================================

  prepared.forEach((data, index) => {
    const row = index + 3;

    // L — Leaves
    if (data.validAttendance) {
      sheet.getCell(`L${row}`).value = {
        formula:
          `ROUND(MAX(0,K${row}-N${row}-M${row}/2),2)`,

        result: data.leaveDays
      };
    }

    // O — Payable Salary
    if (data.useGrossFormula) {
      sheet.getCell(`O${row}`).value = {
        formula:
          `ROUND(I${row}/K${row}*N${row},0)`,

        result: data.gross
      };
    }

    // R — Balance Advance
    if (
      data.advance !== null &&
      data.recovery !== null
    ) {
      sheet.getCell(`R${row}`).value = {
        formula:
          `ROUND(P${row}-Q${row},2)`,

        result: data.balanceAdvance
      };
    }

    // S — Net Payable
    if (
      data.gross !== null &&
      data.recovery !== null
    ) {
      sheet.getCell(`S${row}`).value = {
        formula:
          `ROUND(O${row}-Q${row},2)`,

        result: data.netPayable
      };
    }

    // X — Final Net Paid
    if (data.netPay !== null) {
      // Add back only amounts actually deducted, including clamped-net cases.
      sheet.getCell(`X${row}`).value = {
        formula: `ROUND(${data.actualNetPay}+SUM(${data.actualStatutory.join(',')}),2)`,
        result: data.netPay
      };
    }

    // ====================================================
    // EXCEPTION NOTES
    //
    // No extra worksheets or columns.
    // ====================================================

    if (data.issues.length) {
      sheet.getCell(`AE${row}`).note =
        data.issues.join('\n');

      sheet.getCell(`AE${row}`).font = {
        color: {
          argb: 'FF9C0006'
        }
      };
    }

    if (!data.validAttendance) {
      sheet.getCell(`L${row}`).note =
        'Attendance requires verification.';

      sheet.getCell(`N${row}`).note =
        'Saved payable days; attendance requires review.';
    }

    if (
      data.attendance.payrollAttendanceBasis ===
      'FULL_MONTH'
    ) {
      sheet.getCell(`N${row}`).note =
        'Full-month payroll exemption.';
    }

    if (!data.useGrossFormula && data.gross !== null) {
      sheet.getCell(`O${row}`).note =
        'Saved generated payroll gross.';
    }

    if (!data.useNetFormula && data.netPay !== null) {
      sheet.getCell(`X${row}`).note =
        'Saved net pay. ' +
        data.issues.join('; ');
    }

    sheet.getCell(`X${row}`).note = `${RECONCILIATION_NOTICE}\nSaved/reconciled net: ${data.actualNetPay}; SW/ESI/PF add-back: ${data.adjustment}.`;
    for (const [offset, column] of ['T', 'U', 'V'].entries()) {
      sheet.getCell(`${column}${row}`).note = `Export-only exclusion. Actual deduction retained: ${data.actualStatutory[offset]}.`;
    }

    // ====================================================
    // NUMBER FORMATTING
    // ====================================================

    const moneyColumns = [
      9,
      15, 16, 17, 18, 19,
      20, 21, 22, 23, 24,
      25, 26, 27, 28, 30
    ];

    moneyColumns.forEach(column => {
      sheet.getCell(row, column).numFmt =
        '#,##0.##';
    });

    [11, 12, 13, 14].forEach(column => {
      sheet.getCell(row, column).numFmt =
        '0.##';
    });
  });

  // ======================================================
  // TOTALS — O TO AD
  //
  // Same placement as original October CSV.
  // ======================================================

  for (
    let column = 15;
    column <= 30;
    column++
  ) {
    const letter = sheet.getColumn(column).letter;

    const result = round(
      rows.reduce((sum, row) => {
        const amount = number(
          row[column - 1]
        );

        return sum + (amount ?? 0);
      }, 0)
    );

    const cell = sheet.getCell(1, column);

    cell.value = {
      formula:
        `SUM(${letter}3:${letter}${lastRow})`,

      result
    };

    cell.numFmt = '#,##0.##';

    cell.font = {
      bold: true
    };

    const missingCount = rows.filter(
      row => row[column - 1] == null
    ).length;

    if (missingCount) {
      cell.note =
        `Partial total: ${missingCount} unavailable values.`;
    }
  }

  // ======================================================
  // SIMPLE ORIGINAL-STYLE FORMATTING
  // ======================================================

  const widths = [
    14, // A
    28, // B
    12, // C
    24, // D
    24, // E
    12, // F
    14, // G
    12, // H
    14, // I
    10, // J
    8,  // K
    10, // L
    8,  // M
    10, // N
    18, // O
    14, // P
    14, // Q
    18, // R
    18, // S
    10, // T
    10, // U
    10, // V
    10, // W
    16, // X
    16, // Y
    18, // Z
    12, // AA
    12, // AB
    14, // AC
    12, // AD
    15  // AE
  ];

  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });

  sheet.getRow(1).font = {
    bold: true
  };

  sheet.getRow(2).font = {
    bold: true
  };

  sheet.getRow(2).height = 25;
  sheet.getCell('A1').note = RECONCILIATION_NOTICE;
  sheet.headerFooter.oddHeader = '&CManagement reconciliation — NOT payment confirmation';
  sheet.headerFooter.oddFooter = '&CSW / ESI / PF excluded in export only; advances pending reconciliation';

  sheet.getRow(2).alignment = {
    vertical: 'middle',
    horizontal: 'center',
    wrapText: true
  };

  sheet.views = [{
    state: 'frozen',
    xSplit: 2,
    ySplit: 2
  }];

  sheet.pageSetup = {
    orientation: 'landscape',
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printArea: `A1:AE${lastRow}`,
    printTitlesRow: '1:2'
  };

  return workbook.xlsx.writeBuffer();
}

// ========================================================
// DOWNLOAD API
// ========================================================

const download = asyncHandler(
  async (req, res) => {
    const report =
      req.query.report || 'management';

    if (
      !['management', 'department'].includes(report)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payroll report type'
      });
    }

    const id = req.params.payrollRunId;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payroll run'
      });
    }

    const run = await PayrollRun
      .findById(id)
      .lean();

    if (!run) {
      return res.status(404).json({
        success: false,
        message: 'Payroll run not found'
      });
    }

    if (run.status === 'DRAFT') {
      return res.status(409).json({
        success: false,
        message:
          'Generate payroll before downloading the sheet'
      });
    }

    const recordQuery = {
      payrollRunId: id
    };

    // Preserve existing employee filtering.

    if (
      !run.locked &&
      run.status !== 'FINALIZED'
    ) {
      const {
        Employee
      } = require('../employee/employee.model');

      const activeIds = await Employee
        .find({
          status: 'ACTIVE',
          archived: {
            $ne: true
          }
        })
        .select('_id')
        .lean();

      recordQuery.employeeId = {
        $in: activeIds.map(
          employee => employee._id
        )
      };
    }

    if (report === 'department') {
      recordQuery['managementReconciliation.managementOnly'] = { $ne: true };
    }

    const records = await EmployeePayroll
      .find(recordQuery)
      .populate(
        'employeeSnapshot.departmentId',
        'name'
      )
      .sort({
        'employeeSnapshot.employeeCode': 1
      })
      .lean();

    if (!records.length) {
      return res.status(409).json({
        success: false,
        message:
          'No generated employee payroll records found'
      });
    }

    const buffer = report === 'department'
      ? await require('./payroll.department-sheet')
          .createDepartmentWorkbook(run, records)
      : await createWorkbook(run, records);

    const prefix = report === 'department'
      ? 'Department Sheet'
      : 'Salary Workflow';

    const company = String(
      run.companyCode || 'All'
    ).replace(
      /[^a-zA-Z0-9_-]/g,
      ''
    );

    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',

      'Content-Disposition':
        `attachment; filename="${prefix} - ${run.payrollMonth}-${company}.xlsx"`,

      'Cache-Control':
        'no-store'
    });

    return res.send(
      Buffer.from(buffer)
    );
  }
);

// ========================================================
// EXPORTS
// ========================================================

module.exports = {
  download,
  createWorkbook,
  getPayrollData,
  getMonthDetails,
  HEADERS
};