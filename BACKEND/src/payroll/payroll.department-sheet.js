const path = require('path');
const ExcelJS = require('exceljs');

// ======================================================
// DEPARTMENT SHEET HEADERS
// ======================================================

const HEADERS = [
  'CODE',
  'Name',
  'Basic',
  'HRA',
  'Convy',
  'Others',
  'Basic',
  'HRA',
  'Convy',
  'Others',
  'TOTAL DAYS',
  'LEAVE DAYS',
  'PAYABLE DAYS',
  'GROSS EARNINGS JAN.',
  'TOTAL ADV',
  'ADV. DED. FROM SALARY',
  'BALANCE ADV.',
  'T.D.S.',
  'Fine',
  'Remarks',
  'DO.J.'
];

const COLUMN_COUNT = 21;

// Original Ankit workbook column widths.
// Includes grouped F–J, P–Q and S–T columns.

const ORIGINAL_WIDTHS = [
  7.5,    // A
  28.5,   // B
  6.5,    // C
  5.63,   // D
  10,     // E
  9,      // F
  9,      // G
  9,      // H
  9,      // I
  9,      // J
  5.88,   // K
  7.13,   // L
  7,      // M
  13.38,  // N
  10.63,  // O
  9.88,   // P
  9.88,   // Q
  8.5,    // R
  6,      // S
  6,      // T
  4.88    // U
];

// ======================================================
// COMMON UTILITIES
// ======================================================

function round(value) {
  return Math.round(
    (value + Number.EPSILON) * 100
  ) / 100;
}

function clone(value) {
  return JSON.parse(
    JSON.stringify(value || {})
  );
}

function number(value) {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'object' ||
    (
      typeof value === 'string' &&
      value.trim() === ''
    )
  ) {
    return null;
  }

  const result = Number(value);

  return Number.isFinite(result)
    ? result
    : null;
}

function createError(message) {
  return Object.assign(
    new Error(message),
    { statusCode: 409 }
  );
}

function normalizeCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function amountsMatch(first, second) {
  return (
    Number.isFinite(first) &&
    Number.isFinite(second) &&
    Math.abs(first - second) < 0.005
  );
}

// ======================================================
// SALARY COMPONENT INDEX
// ======================================================

function componentIndex(code) {
  const normalized = normalizeCode(code);

  if (
    [
      'BASIC',
      'BASICPAY',
      'BASICSALARY'
    ].includes(normalized)
  ) {
    return 0;
  }

  if (
    [
      'HRA',
      'HOUSERENT',
      'HOUSERENTALLOWANCE'
    ].includes(normalized)
  ) {
    return 1;
  }

  if (
    [
      'CONVEYANCE',
      'CONVEYANCEALLOWANCE',
      'CONV',
      'CONVY',
      'CONVALLOWANCE'
    ].includes(normalized)
  ) {
    return 2;
  }

  return 3;
}

// ======================================================
// MONTHLY DEPARTMENT COMPONENTS
// ======================================================

function monthlyComponents(record) {
  const earnings =
    record?.salarySnapshot?.earnings;

  if (
    !Array.isArray(earnings) ||
    earnings.length === 0
  ) {
    return [null, null, null, null];
  }

  const components = [0, 0, 0, 0];

  let componentCount = 0;

  for (const item of earnings) {
    const code = normalizeCode(item?.code);

    // Actual monthly salary remains independent
    // from Department reference components.

    if (code === 'ACTUALSALARY') {
      continue;
    }

    componentCount++;

    const index = componentIndex(item?.code);
    const amount = number(item?.amount);

    if (amount === null || amount < 0) {
      components[index] = null;
      continue;
    }

    if (components[index] !== null) {
      components[index] += amount;
    }
  }

  if (componentCount === 0) {
    return [null, null, null, null];
  }

  return components.map(amount =>
    amount === null ? null : round(amount)
  );
}

// ======================================================
// INTERNAL SALARY RECONCILIATION
// ======================================================

function calculateReconciliation(
  monthly,
  actualGross,
  days
) {
  if (
    !Array.isArray(monthly) ||
    monthly.length !== 4 ||
    !monthly.every(
      amount =>
        Number.isFinite(amount) &&
        amount >= 0
    ) ||
    !Number.isFinite(actualGross) ||
    actualGross < 0 ||
    !Number.isInteger(days) ||
    days < 28 ||
    days > 31
  ) {
    return null;
  }

  const componentTotal = round(
    monthly.reduce(
      (sum, amount) => sum + amount,
      0
    )
  );

  if (componentTotal <= 0) {
    return null;
  }

  const dailyComponentRate =
    componentTotal / days;

  // Equivalent of Excel FLOOR(value, 0.5).
  // This is an internal salary-equivalent value,
  // not actual attendance.

  const equivalentDays =
    Math.floor(
      (actualGross / dailyComponentRate) * 2
    ) / 2;

  if (!Number.isFinite(equivalentDays)) {
    return null;
  }

  const equivalentDayDifference =
    round(days - equivalentDays);

  // Equivalent of Excel ROUND(value, 0)
  // for nonnegative component amounts.

  const referenceComponents =
    monthly.map(amount =>
      Math.round(
        amount / days * equivalentDays
      )
    );

  const referenceGross = round(
    referenceComponents.reduce(
      (sum, amount) => sum + amount,
      0
    )
  );

  return {
    componentTotal,
    dailyComponentRate,
    equivalentDays,
    equivalentDayDifference,
    referenceComponents,
    referenceGross,
    reconciliationDifference: round(
      actualGross - referenceGross
    )
  };
}

// ======================================================
// LOAD ORIGINAL DEPARTMENT TEMPLATE
// ======================================================

async function loadTemplate() {
  const templateWorkbook =
    new ExcelJS.Workbook();

  const templatePath = path.join(
    __dirname,
    'templates',
    'department.xlsx'
  );

  try {
    await templateWorkbook.xlsx.readFile(
      templatePath
    );
  } catch (error) {
    throw createError(
      `Department template unavailable: ${error.message}`
    );
  }

  const template =
    templateWorkbook.getWorksheet('Dept Sheet');

  if (!template) {
    throw createError(
      'Dept Sheet not found in department.xlsx.'
    );
  }

  if (template.columnCount < COLUMN_COUNT) {
    throw createError(
      'Department template must contain A to U.'
    );
  }

  return template;
}

// ======================================================
// COPY ORIGINAL ROW FORMATTING
// ======================================================

function copyRowStyle(
  sheet,
  template,
  targetRowNumber,
  sourceRowNumber
) {
  const sourceRow =
    template.getRow(sourceRowNumber);

  const targetRow =
    sheet.getRow(targetRowNumber);

  targetRow.height = sourceRow.height;

  for (
    let column = 1;
    column <= COLUMN_COUNT;
    column++
  ) {
    const sourceCell =
      sourceRow.getCell(column);

    const targetCell =
      targetRow.getCell(column);

    targetCell.style = clone(
      sourceCell.style
    );
  }
}

// ======================================================
// APPLY ORIGINAL ANKIT DESIGN
// ======================================================

function applyTemplate(sheet, template) {
  // Original Ankit default row height.

  sheet.properties.defaultRowHeight = 15.75;

  sheet.properties.defaultColWidth =
    template.properties.defaultColWidth;

  // Explicit widths preserve grouped columns
  // that were lost during earlier exports.

  for (
    let column = 1;
    column <= COLUMN_COUNT;
    column++
  ) {
    const source =
      template.getColumn(column);

    const target =
      sheet.getColumn(column);

    target.width =
      ORIGINAL_WIDTHS[column - 1];

    target.hidden = false;

    target.style = clone(source.style);
  }

  // Preserve original row 1 and row 2 formatting.

  copyRowStyle(sheet, template, 1, 1);
  copyRowStyle(sheet, template, 2, 2);

  // Preserve original worksheet view.

  sheet.views = clone(
    template.views || []
  );

  // Preserve original print configuration.

  sheet.pageSetup = clone(
    template.pageSetup
  );
}

// ======================================================
// WRITE EXCEL FORMULA WITH NUMERIC CACHED RESULT
// ======================================================

function writeFormula(
  cell,
  formula,
  result
) {
  if (
    (
      typeof result === 'number' &&
      Number.isFinite(result)
    ) ||
    typeof result === 'string'
  ) {
    cell.value = {
      formula,
      result
    };

    return;
  }

  cell.value = null;
}

// ======================================================
// DYNAMIC ROW 1 TOTALS
// ======================================================

function applyTotals(sheet, lastRow) {
  for (
    let column = 3;
    column <= 19;
    column++
  ) {
    const letter =
      sheet.getColumn(column).letter;

    let total = 0;
    let missingCount = 0;

    for (
      let row = 3;
      row <= lastRow;
      row++
    ) {
      const cell =
        sheet.getCell(row, column);

      const rawValue = cell.formula
        ? cell.result
        : cell.value;

      const amount = number(rawValue);

      if (amount !== null) {
        total += amount;
      } else if (
        column === 19 &&
        rawValue === ''
      ) {
        continue;
      } else {
        missingCount++;
      }
    }

    const totalCell =
      sheet.getCell(1, column);

    writeFormula(
      totalCell,
      `SUM(${letter}3:${letter}${lastRow})`,
      round(total)
    );

    // Keep original total row formatting.

    if (missingCount > 0) {
      totalCell.note =
        `Partial total: ${missingCount} ` +
        'employee values unavailable.';
    }
  }
}

// ======================================================
// CREATE DEPARTMENT WORKBOOK
// ======================================================

async function createDepartmentWorkbook(
  run,
  records
) {
  if (
    !Array.isArray(records) ||
    records.length === 0
  ) {
    throw createError(
      'No generated employee payroll records found.'
    );
  }

  // Existing Management Sheet integration.
  // No changes required in payroll.sheet.js.

  const {
    getPayrollData,
    getMonthDetails
  } = require('./payroll.sheet');

  if (
    typeof getPayrollData !== 'function' ||
    typeof getMonthDetails !== 'function'
  ) {
    throw createError(
      'Required Management payroll helpers are unavailable.'
    );
  }

  // ====================================================
  // MONTH VALIDATION
  // ====================================================

  const monthDetails =
    getMonthDetails(run);

  const year = Number(monthDetails.year);
  const month = Number(monthDetails.month);
  const days = Number(monthDetails.days);

  const currentLabel =
    monthDetails.currentLabel;

  if (
    !Number.isInteger(year) ||
    year < 1901 ||
    year > 9999 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(days) ||
    days < 28 ||
    days > 31
  ) {
    throw createError(
      'Invalid payroll month details.'
    );
  }

  const expectedDays =
    new Date(
      Date.UTC(year, month, 0)
    ).getUTCDate();

  if (days !== expectedDays) {
    throw createError(
      'Payroll calendar days do not match selected month.'
    );
  }

  // ====================================================
  // CREATE WORKBOOK
  // ====================================================

  const template = await loadTemplate();

  const workbook =
    new ExcelJS.Workbook();

  workbook.creator = 'SE-RMS';

  workbook.title =
    'Internal Department Salary Reconciliation';

  workbook.subject =
    'Internal reference, not statutory wages or attendance';

  workbook.created = new Date();
  workbook.modified = new Date();

  workbook.calcProperties.fullCalcOnLoad =
    true;

  // Exactly one worksheet.

  const sheet =
    workbook.addWorksheet('Dept Sheet');

  applyTemplate(sheet, template);

  // ====================================================
  // ROW 1 — MONTH AND TOTALS
  // ====================================================

  sheet.getCell('A1').value = 'Month:';

  sheet.getCell('B1').value =
    String(
      currentLabel ||
      `${year}-${String(month).padStart(2, '0')}`
    ).toLowerCase();

  sheet.getCell('T1').value =
    'Internal reference';

  sheet.getCell('T1').note =
    'Internal salary reconciliation only. ' +
    'Equivalent days are not actual attendance.';

  // ====================================================
  // ROW 2 — HEADERS
  // ====================================================

  HEADERS.forEach((header, index) => {
    sheet.getCell(2, index + 1).value =
      header;
  });

  sheet.getCell('L2').note =
    'Calendar days minus salary-equivalent days. ' +
    'Not actual employee leave.';

  sheet.getCell('M2').note =
    'Salary-equivalent days. ' +
    'Not actual payable attendance.';

  sheet.getCell('N2').note =
    'Internal reference earnings. ' +
    'Actual gross is recorded in the Management Sheet.';

  // ====================================================
  // EMPLOYEE ROWS
  // ====================================================

  const employeeCodes = new Set();

  records.forEach((record, index) => {
    const row = index + 3;

    const target = sheet.getRow(row);

    const data = getPayrollData(
      record,
      days
    );

    if (!data) {
      throw createError(
        `Payroll data unavailable for row ${row}.`
      );
    }

    const employee =
      data.employee ||
      record.employeeSnapshot ||
      {};

    const employeeCode =
      String(
        employee.employeeCode || ''
      ).trim();

    if (!employeeCode) {
      throw createError(
        `Employee code missing at row ${row}.`
      );
    }

    if (employeeCodes.has(employeeCode)) {
      throw createError(
        `Duplicate employee code: ${employeeCode}.`
      );
    }

    employeeCodes.add(employeeCode);

    const issues =
      Array.isArray(data.issues)
        ? [...data.issues]
        : [];

    // Preserve original employee row formatting.
    // No forced minimum row height.

    copyRowStyle(
      sheet,
      template,
      row,
      3
    );

    const setValue = (column, value) => {
      target.getCell(column).value =
        value ?? null;
    };

    const setFormula = (
      column,
      formula,
      result
    ) => {
      writeFormula(
        target.getCell(column),
        formula,
        result
      );
    };

    // ==================================================
    // A — EMPLOYEE CODE
    // ==================================================

    setValue('A', employeeCode);

    // ==================================================
    // B — EMPLOYEE NAME
    // ==================================================

    setValue(
      'B',
      employee.employeeName || ''
    );

    // ==================================================
    // C TO F — MONTHLY COMPONENTS
    // ==================================================

    const monthly =
      monthlyComponents(record);

    setValue('C', monthly[0]);
    setValue('D', monthly[1]);
    setValue('E', monthly[2]);
    setValue('F', monthly[3]);

    const validComponents =
      monthly.every(
        amount =>
          Number.isFinite(amount) &&
          amount >= 0
      );

    if (!validComponents) {
      issues.push(
        'Department salary components unavailable.'
      );
    }

    // ==================================================
    // K — TOTAL CALENDAR DAYS
    // ==================================================

    setFormula(
      'K',
      `DAY(EOMONTH(DATE(${year},${month},1),0))`,
      days
    );

    // ==================================================
    // MANAGEMENT PAYROLL VALUES
    // ==================================================

    const actualGross =
      number(data.gross);

    const actualPayableDays =
      number(data.payableDays);

    const validAttendance =
      Boolean(data.validAttendance) &&
      actualPayableDays !== null &&
      actualPayableDays >= 0 &&
      actualPayableDays <= days;

    if (!validAttendance) {
      issues.push(
        'Actual attendance unavailable.'
      );
    }

    if (
      actualGross === null ||
      actualGross < 0
    ) {
      issues.push(
        'Management gross unavailable or invalid.'
      );
    }

    // ==================================================
    // INTERNAL REFERENCE CALCULATION
    // ==================================================

    const reconciliation =
      validAttendance
        ? calculateReconciliation(
            monthly,
            actualGross,
            days
          )
        : null;

    if (reconciliation) {
      const {
        equivalentDays,
        equivalentDayDifference,
        referenceComponents,
        referenceGross
      } = reconciliation;

      // ================================================
      // M — SALARY-EQUIVALENT DAYS
      // ================================================

      setFormula(
        'M',
        `FLOOR(${actualGross}/` +
        `((C${row}+D${row}+E${row}+F${row})/K${row}),0.5)`,
        equivalentDays
      );

      // ================================================
      // L — EQUIVALENT DAY DIFFERENCE
      // ================================================

      setFormula(
        'L',
        `K${row}-M${row}`,
        equivalentDayDifference
      );

      // ================================================
      // G — REFERENCE BASIC
      // ================================================

      setFormula(
        'G',
        `ROUND(C${row}/$K${row}*$M${row},0)`,
        referenceComponents[0]
      );

      // ================================================
      // H — REFERENCE HRA
      // ================================================

      setFormula(
        'H',
        `ROUND(D${row}/$K${row}*$M${row},0)`,
        referenceComponents[1]
      );

      // ================================================
      // I — REFERENCE CONVEYANCE
      // ================================================

      setFormula(
        'I',
        `ROUND(E${row}/$K${row}*$M${row},0)`,
        referenceComponents[2]
      );

      // ================================================
      // J — REFERENCE OTHER COMPONENTS
      // ================================================

      setFormula(
        'J',
        `ROUND(F${row}/$K${row}*$M${row},0)`,
        referenceComponents[3]
      );

      // ================================================
      // N — TOTAL REFERENCE EARNINGS
      // ================================================

      setFormula(
        'N',
        `SUM(G${row}:J${row})`,
        referenceGross
      );

      if (equivalentDays > days) {
        issues.push(
          'Salary-equivalent days exceed calendar days.'
        );
      }

      // Keep actual attendance separate from
      // salary-equivalent days.

      target.getCell('M').note =
        `Actual payable days: ${actualPayableDays}. ` +
        'Displayed value is salary-equivalent days.';

      target.getCell('N').note =
        `Management gross: ${actualGross}. ` +
        `Reference difference: ` +
        reconciliation.reconciliationDifference;

    } else {
      // Missing data must not be converted
      // into fabricated attendance or earnings.

      setValue('G', null);
      setValue('H', null);
      setValue('I', null);
      setValue('J', null);
      setValue('L', null);
      setValue('M', null);
      setValue('N', null);

      issues.push(
        'Reference calculation unavailable.'
      );
    }

    // ==================================================
    // O — TOTAL ADVANCE
    // ==================================================

    const advance =
      number(data.advance);

    setValue('O', advance);

    // ==================================================
    // P — ADVANCE DEDUCTION FROM SALARY
    // ==================================================

    const recovery =
      number(data.recovery);

    setValue('P', recovery);

    // ==================================================
    // Q — BALANCE ADVANCE
    // ==================================================

    const savedBalance =
      number(data.balanceAdvance);

    if (
      advance !== null &&
      recovery !== null
    ) {
      const calculatedBalance =
        round(advance - recovery);

      if (
        savedBalance !== null &&
        !amountsMatch(
          savedBalance,
          calculatedBalance
        )
      ) {
        // Preserve the saved Management balance
        // when reconciliation is required.

        setValue('Q', savedBalance);

        issues.push(
          'Management advance balance requires reconciliation.'
        );
      } else {
        setFormula(
          'Q',
          `ROUND(O${row}-P${row},2)`,
          calculatedBalance
        );
      }
    } else {
      setValue('Q', savedBalance);

      if (savedBalance === null) {
        issues.push(
          'Advance balance unavailable.'
        );
      }
    }

    // ==================================================
    // R — T.D.S.
    // ==================================================

    setValue(
      'R',
      number(data.tds)
    );

    // ==================================================
    // S — FINE
    // ==================================================

    const fine = number(data.fine);

    setValue(
      'S',
      fine === 0 ? '' : fine
    );

    // ==================================================
    // T — REMARKS
    // ==================================================

    const uniqueIssues = [
      ...new Set(
        issues.map(issue => String(issue))
      )
    ];

    const remarksCell =
      target.getCell('T');

    // Normal employees remain completely blank.
    // Only genuine exceptions show a short message.

    remarksCell.value =
      uniqueIssues.length > 0
        ? 'Review required'
        : null;

    if (uniqueIssues.length > 0) {
      remarksCell.note =
        uniqueIssues.join('\n');
    }

    // ==================================================
    // U — DATE OF JOINING
    // ==================================================

    if (employee.joiningDate) {
      const joiningDate =
        new Date(employee.joiningDate);

      setValue(
        'U',
        Number.isNaN(joiningDate.getTime())
          ? null
          : joiningDate
      );
    } else {
      setValue('U', null);
    }

    // ==================================================
    // ORIGINAL EXCEL NUMBER FORMATTING
    // ==================================================

    // L: General number format.

    target.getCell('L').numFmt = 'General';

    // M: Always display two decimal places.
    // Example: 23.50 instead of 23.5.

    target.getCell('M').numFmt = '0.00';

    // N: Original whole-rupee display.

    target.getCell('N').numFmt = '0';

    // All other formats remain copied
    // from the original Department template.

  });

  // ====================================================
  // ROW 1 — DYNAMIC TOTALS
  // ====================================================

  const lastRow = records.length + 2;

  applyTotals(sheet, lastRow);

  // ====================================================
  // PRINT AREA — EXACTLY A TO U
  // ====================================================

  sheet.pageSetup.printArea =
    `A1:U${lastRow}`;

  // ====================================================
  // FINAL WORKBOOK VALIDATION
  // ====================================================

  if (workbook.worksheets.length !== 1) {
    throw createError(
      'Department workbook must contain exactly one worksheet.'
    );
  }

  if (sheet.columnCount !== COLUMN_COUNT) {
    throw createError(
      'Department Sheet must contain exactly A to U.'
    );
  }

  if (sheet.rowCount !== lastRow) {
    throw createError(
      'Department employee row count mismatch.'
    );
  }

  HEADERS.forEach((header, index) => {
    if (
      sheet.getCell(2, index + 1).value !==
      header
    ) {
      throw createError(
        `Invalid Department header at column ${index + 1}.`
      );
    }
  });

  // ====================================================
  // RETURN EXCEL BUFFER
  // ====================================================

  return workbook.xlsx.writeBuffer();
}

// ======================================================
// EXPORTS
// ======================================================

module.exports = {
  createDepartmentWorkbook,
  monthlyComponents,
  calculateReconciliation
};