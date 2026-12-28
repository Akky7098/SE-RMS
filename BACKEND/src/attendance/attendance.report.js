const service = require('./attendance.service');
const {isSunday,todayIST} = require('./sundayCredit');
const fail=message=>Object.assign(new Error(message),{statusCode:400});
const COLORS={PRESENT:['EDF8F1','187449'],ABSENT:['FBECEF','A32132'],HALF_DAY:['FFF5E6','A56313'],ON_LEAVE:['EEF4FE','3568B7'],NO_CHECKOUT:['FFF7E9','9A6815'],WEEK_OFF:['F3F5F7','768394'],HOLIDAY:['F5F0FC','7953B2'],UPCOMING:['FAFBFD','A2ADBB']};
const LABELS={PRESENT:'Present',ABSENT:'Absent',HALF_DAY:'Half day',ON_LEAVE:'Leave',NO_CHECKOUT:'No checkout',WEEK_OFF:'Sunday / Week off',HOLIDAY:'Holiday',UPCOMING:'Upcoming'};
const dateOf=row=>String(row.businessDate||row.date||'').slice(0,10);
const id=value=>String(value?._id||value||'');
const key=row=>id(row.employeeId)||`device:${id(row.attendanceDeviceId)||row.deviceCode||''}:${row.biometricCode||row.employeeCode}`;
const inputTime=row=>row?.firstInAt||row?.firstIn?.time||row?.firstPunchAt||row?.firstPunch;
const outputTime=row=>row?.lastOutAt||row?.lastOut?.time||row?.lastPunchAt||row?.lastPunch;
const time=value=>value&&!Number.isNaN(+new Date(value))?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)):'';
const dateLabel=value=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'2-digit',month:'short',year:'numeric'}).format(new Date(`${value}T00:00:00Z`));
function resolveRange(query){
 let {from,to}=query;
 if(!from&&!to){const year=Number(query.year),month=Number(query.month);if(!Number.isInteger(year)||year<2000||year>2100||!Number.isInteger(month)||month<1||month>12)throw fail('Select a valid attendance month and year.');from=`${year}-${String(month).padStart(2,'0')}-01`;to=`${year}-${String(month).padStart(2,'0')}-${new Date(Date.UTC(year,month,0)).getUTCDate()}`;}
 const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
 if(!valid(from)||!valid(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>365)throw fail('Choose a valid attendance range of up to 366 days.');
 const dates=[];for(let d=new Date(from);d<=new Date(to);d.setUTCDate(d.getUTCDate()+1))dates.push(d.toISOString().slice(0,10));
 return {from,to,dates};
}
function cell(row,date,today){
 const missing=!row||row.synthetic||row.noAttendanceRecord;
 let state=missing?'ABSENT':row.presenceStatus||'ABSENT';
 if(row?.holidayCredit&&missing)state='HOLIDAY';else if(missing&&isSunday(date))state='WEEK_OFF';
 if(date>today&&!['ON_LEAVE','HOLIDAY','WEEK_OFF'].includes(state))state='UPCOMING';
 const start=inputTime(row),rawEnd=outputTime(row),end=start&&rawEnd&&new Date(rawEnd)-new Date(start)>=120000?rawEnd:null;
 if(start&&!end&&date<=today)state='NO_CHECKOUT';
 if(!COLORS[state])state=date>today?'UPCOMING':'ABSENT';
 const paid=date<=today&&(isSunday(date)||row?.holidayCredit||row?.accountingPresenceStatus==='PRESENT');
 const present=paid||(date<=today&&(row?.presenceStatus==='PRESENT'||Boolean(start))&&row?.presenceStatus!=='HALF_DAY'&&row?.presenceStatus!=='ON_LEAVE');
 return {date,state,label:LABELS[state],in:time(start),out:time(end),present:present?1:0,absent:date<=today&&!paid&&state==='ABSENT'?1:0,halfDay:date<=today&&!paid&&row?.presenceStatus==='HALF_DAY'?1:0};
}
function buildReport(records,range,{today=todayIST(),search='',status='',workMode='',source=''}={}){
 const people=new Map(),allowed=new Set(range.dates);
 for(const row of records){if(!allowed.has(dateOf(row)))continue;const k=key(row);if(!people.has(k))people.set(k,{key:k,employee:row,days:new Map()});const person=people.get(k),previous=person.days.get(dateOf(row));if(!previous||((!row.synthetic&&!row.noAttendanceRecord)&&(previous.synthetic||previous.noAttendanceRecord)))person.days.set(dateOf(row),row);}
 const rows=[...people.values()].filter(person=>{
  const e=person.employee,needle=String(search).trim().toLowerCase();
  if(needle&&![e.employeeName,e.employeeCode,e.biometricCode,e.departmentName,e.shiftCode,e.shiftName,e.workLocation].join(' ').toLowerCase().includes(needle))return false;
  return [...person.days.values()].some(row=>{
   const c=cell(row,dateOf(row),today),mode=row.workMode==='FIELD'?'FIELD_VISIT':row.workMode==='ON_SITE'?'OFFICE':row.workMode;
   const src=String(row.primarySource||row.source||(row.provider?'BIOMETRIC':'')).toUpperCase();
   return (!status||(status==='PRESENT'?c.present:status==='ABSENT'?c.absent:row.presenceStatus===status))&&(!workMode||mode===workMode)&&(!source||src===source);
  });
 }).map(person=>{
  const cells=range.dates.map(date=>cell(person.days.get(date),date,today));
  return {employeeId:id(person.employee.employeeId),employeeCode:person.employee.employeeCode||person.employee.biometricCode||'',employeeName:person.employee.employeeName||person.employee.machineEmployeeName||person.employee.biometricEmployeeName||person.employee.employeeCode||'Biometric employee',cells,present:cells.reduce((n,c)=>n+c.present,0),absent:cells.reduce((n,c)=>n+c.absent,0),halfDay:cells.reduce((n,c)=>n+c.halfDay,0)};
 }).sort((a,b)=>a.employeeName.localeCompare(b.employeeName));
 return {...range,today,rows};
}
async function loadReport(options){
 const range=resolveRange(options),records=new Map();
 const collect=async(from,to)=>{
  for(let page=1;page<=100;page++){
   const result=await service.getAttendance({actorUserId:options.actorUserId,access:options.access,from,to,departmentId:options.departmentId,officeId:options.officeId,employeeId:options.employeeId,includeUnmapped:page===1,page,limit:500});
   if(result.biometric?.truncated)throw fail('Biometric data exceeds the export limit. Choose a shorter range.');
   const items=result.items||[];
   for(const row of [...items,...(result.biometric?.items||result.biometric?.unmapped||[])]){const k=`${key(row)}:${dateOf(row)}`,old=records.get(k);if(!old||(!row.synthetic&&!row.noAttendanceRecord))records.set(k,row);}
   if(result.pagination?.hasMore===false||(result.pagination?.hasMore===undefined&&items.filter(row=>!row.synthetic&&!row.noAttendanceRecord&&!String(row._id||'').startsWith('CREDIT:')).length<500))return;
  }
  throw fail('Attendance range is too large. Choose a shorter range.');
 };
 await collect(range.from,range.to);
 // Daily scoped roster supplies employees absent for the entire selected period.
 if(range.from!==range.to)await collect(range.from,range.from);
 return buildReport([...records.values()],range,options);
}
async function excel(report){
 const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();book.creator='SE-RMS';book.created=new Date();
 const sheet=book.addWorksheet('Attendance register',{views:[{state:'frozen',xSplit:2,ySplit:6}],pageSetup:{orientation:'landscape',paperSize:8,fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:6',printTitlesColumn:'A:B'}});
 const columns=report.dates.length+5,last=columns;
 sheet.columns=[{width:17},{width:29},...report.dates.map(()=>({width:19})),{width:14},{width:14},{width:14}];
 for(const [row,text]of [[1,'SE-RMS | ATTENDANCE REGISTER'],[2,`${dateLabel(report.from)} - ${dateLabel(report.to)}`],[3,`${report.rows.length} employees | Times in IST | Sunday and holiday credits included in Present`],[4,'Green: Present   Red: Absent   Blue: Leave   Amber: Half day / No checkout   Grey: Week off   Purple: Holiday']]){sheet.mergeCells(row,1,row,last);sheet.getCell(row,1).value=text;sheet.getCell(row,1).font={name:'Calibri',size:row===1?19:11,bold:row===1,color:{argb:row===1?'FF172436':'FF64748B'}};sheet.getRow(row).height=row===1?34:23;}
 const headers=['Employee ID','Employee name',...report.dates.map(d=>`${dateLabel(d).slice(0,6)}\n${new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(new Date(d))}`),'Total Present','Total Absent','Total Half Day'];
 sheet.getRow(6).values=headers;sheet.getRow(6).height=38;
 sheet.getRow(6).eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1C293B'}};c.font={name:'Calibri',size:11,bold:true,color:{argb:'FFFFFFFF'}};c.alignment={vertical:'middle',horizontal:'center',wrapText:true};});
 for(const [i,person]of report.rows.entries()){
  const row=sheet.addRow([person.employeeCode,person.employeeName,...person.cells.map(c=>`${c.label}\nIN ${c.in||'—'}   OUT ${c.out||'—'}`),person.present,person.absent,person.halfDay]);row.height=48;
  row.eachCell((c,col)=>{c.font={name:'Calibri',size:11,color:{argb:'FF334155'},bold:col<=2||col>columns-3};c.alignment={vertical:'middle',horizontal:col<=2?'left':'center',wrapText:true};c.border={bottom:{style:'hair',color:{argb:'FFE5E9EF'}},right:{style:'hair',color:{argb:'FFE5E9EF'}}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:i%2?'FFF8FAFC':'FFFFFFFF'}};});
  person.cells.forEach((value,index)=>{const c=row.getCell(index+3),[bg,fg]=COLORS[value.state];c.fill={type:'pattern',pattern:'solid',fgColor:{argb:`FF${bg}`}};c.font={name:'Calibri',size:10,color:{argb:`FF${fg}`}};});
  [person.present,person.absent,person.halfDay].forEach((v,index)=>{row.getCell(columns-2+index).numFmt='0.##';});
 }
 sheet.autoFilter={from:{row:6,column:1},to:{row:Math.max(6,sheet.rowCount),column:2}};
 sheet.headerFooter.oddFooter='SE-RMS | &P of &N';
 return Buffer.from(await book.xlsx.writeBuffer());
}
function pdf(report){
 const PDFDocument=require('pdfkit');
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:'A3',layout:'landscape',margin:30,autoFirstPage:false,bufferPages:true,info:{Title:'Attendance register',Author:'SE-RMS'}}),buffers=[];doc.on('data',b=>buffers.push(b));doc.on('end',()=>resolve(Buffer.concat(buffers)));doc.on('error',reject);
  const panels=[];for(let i=0;i<report.dates.length;i+=12)panels.push({dates:report.dates.slice(i,i+12),offset:i});
  const groups=[];for(let i=0;i<report.rows.length;i+=13)groups.push(report.rows.slice(i,i+13));if(!groups.length)groups.push([]);
  let page=0;const totalPages=panels.length*groups.length;
  const text=(value,x,y,width,size=9,color='334155',bold=false,align='left')=>doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(`#${color}`).text(String(value),x,y,{width,height:22,lineBreak:false,ellipsis:true,align});
  for(const panel of panels)for(const people of groups){
   doc.addPage();page++;const width=doc.page.width-60,codeW=65,nameW=165,totalW=45,dateW=(width-codeW-nameW-totalW*3)/panel.dates.length;
   text('SE-RMS / PEOPLE',30,26,300,10,'8A641D',true);text('Attendance register',30,47,700,23,'172436',true);
   text(`${dateLabel(report.from)} - ${dateLabel(report.to)} | ${report.rows.length} employees | Times in IST`,30,79,750,10,'64748B');
   text(`Dates on this page: ${dateLabel(panel.dates[0])} - ${dateLabel(panel.dates.at(-1))}`,30,98,750,9,'64748B');
   text('Full-range totals',doc.page.width-190,98,160,9,'64748B',false,'right');
   const headers=['Employee ID','Employee name',...panel.dates.map(d=>dateLabel(d).slice(0,6)), 'Present','Absent','Half day'];
   const widths=[codeW,nameW,...panel.dates.map(()=>dateW),totalW,totalW,totalW];let x=30;const top=122;
   headers.forEach((h,i)=>{doc.rect(x,top,widths[i],35).fill('#1C293B');text(h,x+5,top+12,widths[i]-10,9,'FFFFFF',true,i<2?'left':'center');x+=widths[i];});
   people.forEach((person,index)=>{const y=top+35+index*47;let left=30;
    const values=[person.employeeCode,person.employeeName,...panel.dates.map((d,i)=>person.cells[panel.offset+i]),person.present,person.absent,person.halfDay];
    values.forEach((value,i)=>{const isDay=i>=2&&i<2+panel.dates.length,[bg,fg]=isDay?COLORS[value.state]:[index%2?'F8FAFC':'FFFFFF','334155'];doc.rect(left,y,widths[i],47).fill(`#${bg}`).rect(left,y,widths[i],47).lineWidth(.4).stroke('#E5E9EF');
     if(isDay){text(value.state==='WEEK_OFF'?'Week off':value.label,left+4,y+7,widths[i]-8,8,fg,true,'center');text(`IN  ${value.in||'--:--'}`,left+4,y+21,widths[i]-8,8,fg,false,'center');text(`OUT ${value.out||'--:--'}`,left+4,y+33,widths[i]-8,8,fg,false,'center');}
     else text(value,left+6,y+15,widths[i]-12,i===1?9:10,'334155',true,i<2?'left':'center');left+=widths[i];
    });
   });
   if(!people.length)text('No employees match this range and filters.',30,180,width,12,'64748B');
   const footerY=doc.page.height-48;let lx=30;
   for(const state of ['PRESENT','ABSENT','ON_LEAVE','HALF_DAY','NO_CHECKOUT','WEEK_OFF','HOLIDAY','UPCOMING']){doc.circle(lx+3,footerY+5,2.5).fill(`#${COLORS[state][1]}`);text(LABELS[state],lx+11,footerY,110,8,'64748B');lx+=state==='WEEK_OFF'?125:state==='NO_CHECKOUT'?100:state==='HALF_DAY'?82:75;}
   text('Totals cover the full selected range. Sunday and holiday credits count as Present.',30,footerY+17,850,8,'64748B');text(`${page} / ${totalPages}`,doc.page.width-100,footerY+17,70,9,'64748B',false,'right');
  }
  doc.end();
 });
}
function csv(report){const escape=v=>`"${String(v??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')}"`;return '\uFEFF'+[['Employee ID','Employee name',...report.dates,'Total Present','Total Absent','Total Half Day'],...report.rows.map(p=>[p.employeeCode,p.employeeName,...p.cells.map(c=>`${c.label}; IN ${c.in||'-'}; OUT ${c.out||'-'}`),p.present,p.absent,p.halfDay])].map(r=>r.map(escape).join(',')).join('\r\n');}
module.exports={resolveRange,buildReport,loadReport,excel,pdf,csv,COLORS};
