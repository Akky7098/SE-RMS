const PDFDocument = require('pdfkit');
const amount = value => new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value || 0));

// Generate on the server without a browser process.
function generate(record) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 46, info: { Title: `Payslip ${record.payrollMonth}` } });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    try {
      const employee = record.employeeSnapshot || {};
      const money = record.money || {};
      const attendance = record.attendanceSnapshot || {};
      const workflow = record.monthlyWorkflow || {};
      doc.fillColor('#173441').font('Helvetica-Bold').fontSize(25).text('Salary payslip');
      doc.moveDown(0.4).fontSize(12).text(`${employee.companyCode || ''}  |  ${record.payrollMonth}`);
      doc.moveDown().strokeColor('#176474').lineWidth(2).moveTo(46, doc.y).lineTo(549, doc.y).stroke();
      doc.moveDown();
      const facts = [
        ['Employee', employee.employeeName], ['Employee ID', employee.employeeCode],
        ['Designation', employee.designation], ['Location', employee.workLocation],
        ['Payment mode', workflow.paymentMode || 'BANK'],
        ['Bank / account', employee.bankName ? `${employee.bankName} / ending ${employee.bankAccountLast4 || '-'}` : '-'],
        ['IFSC', employee.ifscCode], ['Monthly gross (INR)', amount(record.salarySnapshot?.monthlyGross)],
        ['Payroll days', attendance.calendarDays], ['Payable days', attendance.payableDays], ['Loss of pay days', attendance.lopDays],
      ];
      for (const [label, value] of facts) {
        doc.font('Helvetica').fontSize(10).fillColor('#4d626d').text(`${label}: `, { continued: true });
        doc.fillColor('#173441').text(String(value ?? '-'));
        doc.moveDown(0.4);
      }
      const table = (title, items, total) => {
        doc.moveDown().font('Helvetica-Bold').fontSize(12).fillColor('#173441').text(title);
        for (const row of items || []) {
          doc.moveDown(0.35).font('Helvetica').fontSize(10).text(`${row.name || row.code}: INR ${amount(row.amount)}`);
        }
        doc.moveDown(0.5).font('Helvetica-Bold').text(`Total ${title.toLowerCase()}: INR ${amount(total)}`);
      };
      table('Earnings', money.earnings, money.grossEarnings);
      table('Deductions', money.deductions, money.totalDeductions);
      doc.moveDown().fontSize(17).text(`Net salary: INR ${amount(money.netPay)}`);
      doc.moveDown().font('Helvetica').fontSize(10).text(`Advance balance: INR ${amount(money.advanceBalance)}`);
      doc.moveDown(0.5).text(`Payment: ${workflow.paymentRecorded ? 'Recorded' : 'Not recorded'}${workflow.paymentReference ? ` | ${workflow.paymentReference}` : ''}`);
      doc.moveDown(2).fontSize(9).fillColor('#596c77').text('Generated from finalized payroll. This payslip is not proof of bank transfer.');
      doc.end();
    } catch (error) { doc.destroy(); reject(error); }
  });
}
module.exports = { generate };
