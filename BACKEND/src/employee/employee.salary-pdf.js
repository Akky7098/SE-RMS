const path = require('path');
const PDFDocument = require('pdfkit');
const { Employee } = require('./employee.model');
const mongoose = require('mongoose');
const { EmployeeSalaryStructure } = require('../payroll/payroll.model');
const { calculateDeductions } = require('../payroll/payroll.deductions');

const numeric = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const money = value => value === null ? '-' : new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const sum = values => values.every(value => value !== null) ? values.reduce((a, b) => a + b, 0) : null;

function generate(employee, structure = null) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, info: { Title: `${employee.fullName || 'Employee'} salary structure` } });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)));
    try {
      const master = employee.masterDetails || {}, salary = master.salaryReference || {};
      const basic = numeric(salary.basic), hra = numeric(salary.hra);
      // Company-requested display mapping; underlying salary components are unchanged.
      const cca = numeric(salary.conveyance);
      const exempt = value => ['EXEMPTED', 'EXEMPT', 'NO', 'NOT APPLICABLE', 'N/A'].includes(String(value || '').trim().toUpperCase());
      const bonus = null, gratuity = null;
      const gross = numeric(salary.gross) ?? sum([basic, hra, cca]);
      const rules = structure?.statutory || {};
      const registered = value => ['YES', 'REGISTERED', 'APPLICABLE', 'ENROLLED', 'ENABLED'].includes(String(value || '').trim().toUpperCase());
      // Explicit employee-master enrolment takes precedence over schema-default false.
      const enabled = (key, status) => registered(status) ? true : exempt(status) ? false : typeof rules[key] === 'boolean' ? rules[key] : null;
      const pfEnabled = enabled('pfEnabled', master.epfStatus), esiEnabled = enabled('esiEnabled', master.esiStatus);
      const lwfEnabled = true; // PDF reference: company-requested LWF for all employees.
      const pfKnown = basic !== null || rules.pfWageBase != null || rules.pfAmount > 0;
      const esiKnown = basic !== null || rules.esiWageBase != null || rules.esiAmount > 0;
      // Reuse full-month employee contribution calculations; never mutate payroll settings.
      const deductions = calculateDeductions({ earnings: [{ code: 'BASIC', amount: basic ?? 0 }], statutory: {
        ...rules, pfEnabled: pfEnabled === true && pfKnown, esiEnabled: esiEnabled === true && esiKnown,
        swEnabled: lwfEnabled === true && gross !== null, tdsEnabled: false,
      } }, { payableDays: 1 }, 1, gross ?? 0);
      const amount = code => deductions.find(item => item.code === code)?.amount ?? 0;
      const employeePf = pfEnabled === false ? 0 : pfEnabled === true && pfKnown ? amount('PF') : null;
      const employeeEsi = esiEnabled === false ? 0 : esiEnabled === true && esiKnown ? amount('ESI') : null;
      const employeeLwf = lwfEnabled === false ? 0 : lwfEnabled === true && gross !== null ? amount('SW') : null;
      const employerPf = employeePf;
      const employerEsi = esiEnabled === false ? 0 : esiEnabled === true && (rules.esiWageBase != null || basic !== null)
        ? Math.ceil(Number(((numeric(rules.esiWageBase) ?? basic) * 0.0325).toFixed(2))) : null;
      // Employer LWF is twice the employee share, as in the supplied company template.
      const employerLwf = employeeLwf === null ? null : employeeLwf * 2;
      const applicable = value => value === null ? '-' : value ? 'YES' : 'NO';
      doc.image(path.join(__dirname, '../../assets/email/sandeep-edge-tech-logo.jpg'), 36, 30, { fit: [145, 48] });
      doc.font('Helvetica-Bold').fontSize(19).fillColor('#173441').text('Salary Structure', 250, 44, { width: 309, align: 'right' });
      doc.font('Helvetica').fontSize(9).text(`Employee code: ${employee.employeeCode || '-'}`, 250, 70, { width: 309, align: 'right' });
      doc.moveTo(36, 94).lineTo(559, 94).strokeColor('#173441').stroke();
      let y = 108;
      const text = (value, x, top, width, bold = false, align = 'left') => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#172b36').text(String(value || '-'), x, top, { width, height: 25, ellipsis: true, align });
      const facts = [
        ['Name', employee.fullName, 'Fixed CTE', '-'],
        ['PF Applicable', master.epfStatus || applicable(pfEnabled), 'Fixed CTE', '-'],
        ['ESI Applicable', master.esiStatus || applicable(esiEnabled), 'LWF Applicable', applicable(lwfEnabled)],
        ['Bonus Applicable', '-', 'Base Location', employee.workLocation],
        ['Gratuity Applicable', '-', 'Designation', employee.designation?.name || employee.designation || master.sourceFields?.Designation],
      ];
      facts.forEach(row => { [36, 298].forEach(x => doc.rect(x, y, x === 36 ? 262 : 261, 28).strokeColor('#ccd4da').stroke()); text(row[0], 42, y + 7, 104); text(row[1], 150, y + 7, 142); text(row[2], 304, y + 7, 104); text(row[3], 412, y + 7, 141); y += 28; });
      y += 16;
      const row = (label, monthly, yearly, bold = false, heading = false) => {
        if (heading) doc.rect(36, y, 523, 21).fill('#edf2f5');
        doc.rect(36, y, 523, 21).strokeColor('#b8c5cc').stroke();
        [321, 440].forEach(x => doc.moveTo(x, y).lineTo(x, y + 21).stroke());
        text(label, 43, y + 5, 272, bold); text(heading ? monthly : money(monthly), 327, y + 5, 107, bold, 'right'); text(heading ? yearly : money(yearly), 446, y + 5, 107, bold, 'right'); y += 21;
      };
      const annual = value => value === null ? null : value * 12;
      row('Cost to Organization', 'Monthly (INR)', 'Yearly (INR)', true, true);
      [['Basic', basic], ['HRA', hra], ['City Compensatory Allowance', cca], ['P.F. (Employer)', employerPf], ['E.S.I. (Employer)', employerEsi], ['L.W.F. (Employer)', employerLwf], ['Bonus (Payable Annually)', bonus], ['Gratuity (Payable As Per Gratuity Act, 1972)*', gratuity]].forEach(([label, value]) => row(label, value, annual(value)));
      const cost = sum([gross, employerPf, employerEsi, employerLwf, bonus, gratuity]); row('Total *', cost, annual(cost), true);
      y += 12;
      row('Gross Salary', 'Monthly (INR)', 'Yearly (INR)', true, true);
      [['Basic', basic], ['HRA', hra], ['City Compensatory Allowance', cca], ['Bonus', bonus]].forEach(([label, value]) => row(label, value, annual(value)));
      row('Sub Total Gross Salary', gross, annual(gross), true);
      row('Less: E.S.I. (Employee)', employeeEsi, annual(employeeEsi)); row('Less: L.W.F. (Employee)', employeeLwf, annual(employeeLwf)); row('Less: P.F. (Employee)', employeePf, annual(employeePf));
      const net = gross !== null && employeePf !== null && employeeEsi !== null && employeeLwf !== null ? gross - employeePf - employeeEsi - employeeLwf : null;
      row('Total In Hand Salary*', net, annual(net), true);
      doc.moveTo(365, 775).lineTo(550, 775).strokeColor('#173441').stroke();
      text('Employee Signature', 365, 783, 185, true, 'center');
      doc.end();
    } catch (error) { doc.destroy(); reject(error); }
  });
}
async function download(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid employee ID' });
    const employee = await Employee.findById(req.params.id).select('fullName employeeCode workLocation designation +masterDetails').lean();
    if (!employee) return res.status(404).json({ message: 'Employee not found' });
    const now = new Date();
    const structure = await EmployeeSalaryStructure.findOne({ employeeId: employee._id, status: 'ACTIVE', effectiveFrom: { $lte: now }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: now } }] }).sort({ effectiveFrom: -1, revisionNumber: -1 }).lean();
    const buffer = await generate(employee, structure);
    const filename = `${String(employee.fullName || employee.employeeCode).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}_salary_structure.pdf`;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Access-Control-Expose-Headers': 'Content-Disposition', 'Cache-Control': 'no-store' }).send(buffer);
  } catch (error) { next(error); }
}
module.exports = { generate, download };
