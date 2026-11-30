import { jsPDF } from 'jspdf';
import { fields, timeLabel } from './industryData';
const columns = ['Sample time (IST)', 'Machine state', 'Quality', ...fields.map(([, name,, unit]) => `${name} (${unit})`)];
const values = row => [timeLabel(row.time), row.status, row.quality, ...fields.map(([key]) => row[key] ?? '—')];
const xml = value => String(value).replace(/[<>&"']/g, c => ({
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  '"': '&quot;',
  "'": '&apos;'
})[c]);
export function exportExcel(rows, machine) {
  const data = [[machine.name], columns, ...rows.map(values)];
  const body = data.map(row => `<Row>${row.map(value => `<Cell><Data ss:Type="${typeof value === 'number' ? 'Number' : 'String'}">${xml(value)}</Data></Cell>`).join('')}</Row>`).join('');
  const blob = new Blob([`<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Machine readings"><Table>${body}</Table></Worksheet></Workbook>`], {
    type: 'application/vnd.ms-excel'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${machine.id}-readings.xls`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportPdf(rows, machine) {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a3'
  });
  const widths = [49, 29, 20, ...fields.map(() => 32)];
  const drawHeader = () => {
    doc.setTextColor(20, 36, 55);
    doc.setFontSize(18);
    doc.text(`${machine.name} | Machine readings`, 12, 16);
    doc.setFontSize(10);
    doc.text('Machine register | Times in Asia/Kolkata', 12, 24);
    doc.setFillColor(23, 43, 61);
    doc.rect(12, 31, 386, 15, 'F');
    doc.setTextColor(255);
    doc.setFontSize(8);
    let x = 14;
    columns.forEach((text, i) => {
      doc.text(doc.splitTextToSize(text, widths[i] - 3), x, 36);
      x += widths[i];
    });
  };
  drawHeader();
  let y = 53;
  rows.forEach((row, index) => {
    if (y > 275) {
      doc.addPage();
      drawHeader();
      y = 53;
    }
    if (index % 2 === 0) {
      doc.setFillColor(242, 246, 249);
      doc.rect(12, y - 5, 386, 9, 'F');
    }
    doc.setTextColor(30, 45, 60);
    let x = 14;
    values(row).forEach((value, i) => {
      doc.text(String(value), x, y);
      x += widths[i];
    });
    y += 10;
  });
  for (let n = 1; n <= doc.getNumberOfPages(); n++) {
    doc.setPage(n);
    doc.text(`Page ${n} / ${doc.getNumberOfPages()} · ${rows.length} samples`, 12, 289);
  }
  doc.save(`${machine.id}-readings.pdf`);
}
