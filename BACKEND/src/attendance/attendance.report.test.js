const {test}=require('node:test'),assert=require('node:assert/strict');
const reports=require('./attendance.report'),service=require('./attendance.service');
const ExcelJS=require('exceljs'),{PDFDocument}=require('pdf-lib');
const range=reports.resolveRange({from:'2026-11-01',to:'2026-11-05'});
const rows=[
 {employeeId:'employee',employeeCode:'E001',employeeName:'Sample Employee',businessDate:'2026-11-02',presenceStatus:'PRESENT',firstIn:{time:'2026-11-02T03:30:00Z'},lastOut:{time:'2026-11-02T12:30:00Z'}},
 {employeeId:'employee',employeeCode:'E001',employeeName:'Sample Employee',businessDate:'2026-11-03',presenceStatus:'ABSENT'},
 {employeeId:'employee',employeeCode:'E001',employeeName:'Sample Employee',businessDate:'2026-11-04',presenceStatus:'HALF_DAY',firstIn:{time:'2026-11-04T03:30:00Z'}},
];
const report=()=>reports.buildReport(rows,range,{today:'2026-11-04'});
test('month and custom date validation handles leap years and rejects rolled dates and oversized exports',()=>{
 assert.equal(reports.resolveRange({year:2028,month:2}).dates.length,29);
 assert.equal(reports.resolveRange({year:2026,month:10}).dates.length,31);
 for(const input of [{from:'2026-02-30',to:'2026-03-01'},{from:'2026-11-02',to:'2026-11-01'},{from:'2025-01-01',to:'2026-12-31'},{year:2026,month:13}])assert.throws(()=>reports.resolveRange(input));
});
test('same employee/date layout retains punches and counts Sunday, absence, half day and future days correctly',()=>{
 const result=report(),person=result.rows[0];assert.equal(result.rows.length,1);
 assert.deepEqual([person.present,person.absent,person.halfDay],[2,1,1]);
 assert.equal(person.cells[0].state,'WEEK_OFF');assert.equal(person.cells[1].in,'09:00');assert.equal(person.cells[1].out,'18:00');assert.equal(person.cells[4].state,'UPCOMING');
});
test('holiday overlapping Sunday is paid once and row filters preserve all dates',()=>{
 const person=reports.buildReport([...rows,{...rows[0],businessDate:'2026-11-01',presenceStatus:'HOLIDAY',holidayCredit:true,synthetic:true,noAttendanceRecord:true,firstIn:null,lastOut:null}],range,{today:'2026-11-04',status:'PRESENT',search:'sample'}).rows[0];
 assert.equal(person.present,2);assert.equal(person.absent,1);assert.equal(person.cells.length,5);
});
test('export loader fetches every stored page, keeps authorization and scopes the roster, despite incorrect totals',async t=>{
 const queries=[];t.mock.method(service,'getAttendance',async q=>{queries.push(q);if(q.from===q.to)return {items:[{employeeId:'absent-person',employeeCode:'E002',employeeName:'Absent Employee',businessDate:q.from,synthetic:true,noAttendanceRecord:true}]};return q.page===1?{items:Array.from({length:500},(_,i)=>({...rows[0],employeeId:`e${i}`})),pagination:{pages:1}}:{items:[{...rows[0],businessDate:'2026-11-01'}]};});
 const result=await reports.loadReport({from:'2026-11-01',to:'2026-11-05',today:'2026-11-04',actorUserId:'actor',access:{type:'SELF'},officeId:'office',departmentId:'department'});
 assert(queries.some(q=>q.page===2));assert(queries.every(q=>q.actorUserId==='actor'&&q.access.type==='SELF'&&q.officeId==='office'&&q.departmentId==='department'));
 assert(result.rows.some(p=>p.employeeName==='Absent Employee'));
});
test('truncated biometric result cannot produce a misleading complete export',async t=>{
 t.mock.method(service,'getAttendance',async()=>({items:[],biometric:{truncated:true}}));
 await assert.rejects(()=>reports.loadReport({from:range.from,to:range.to}),/shorter range/);
});
test('Excel is a genuine workbook with colour cells, frozen identity/date headers and numeric totals',async()=>{
 const buffer=await reports.excel(report());assert.equal(buffer.subarray(0,2).toString(),'PK');
 const book=new ExcelJS.Workbook();await book.xlsx.load(buffer);const sheet=book.getWorksheet('Attendance register');
 assert.equal(sheet.views[0].xSplit,2);assert.equal(sheet.views[0].ySplit,6);
 assert.match(sheet.getCell('D7').value,/09:00.*18:00/s);assert.equal(sheet.getCell('D7').fill.fgColor.argb,'FFEDF8F1');
 assert.equal(sheet.getCell('E7').fill.fgColor.argb,'FFFBECEF');
 assert.deepEqual([sheet.getCell('H7').value,sheet.getCell('I7').value,sheet.getCell('J7').value],[2,1,1]);
});
test('PDF is a genuine landscape report, splits wide dates and repeats employees on each panel',async()=>{
 const long=reports.buildReport(rows,reports.resolveRange({year:2026,month:11}),{today:'2026-11-04'});
 const buffer=await reports.pdf(long);assert.equal(buffer.subarray(0,4).toString(),'%PDF');
 const pdf=await PDFDocument.load(buffer);assert.equal(pdf.getPageCount(),3);assert(pdf.getPage(0).getWidth()>pdf.getPage(0).getHeight());
 if(process.env.ATTENDANCE_REPORT_PREVIEW){const fs=require('fs');fs.mkdirSync(process.env.ATTENDANCE_REPORT_PREVIEW,{recursive:true});fs.writeFileSync(`${process.env.ATTENDANCE_REPORT_PREVIEW}/attendance.pdf`,buffer);fs.writeFileSync(`${process.env.ATTENDANCE_REPORT_PREVIEW}/attendance.xlsx`,await reports.excel(long));}
});
test('CSV compatibility quotes cells and neutralizes spreadsheet formula input',()=>{
 const value=reports.csv({...range,rows:[{employeeCode:'=cmd',employeeName:'A, B',cells:[],present:2,absent:1,halfDay:0}]});assert(value.includes("'=cmd"));assert(value.includes('"A, B"'));assert(value.includes('Total Half Day'));
});
