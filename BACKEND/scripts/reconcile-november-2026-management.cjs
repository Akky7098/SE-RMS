// Explicitly approved one-month reconciliation. Default is dry-run; --apply writes
// isolated Management snapshots only. No attendance, salary-structure, advance or
// statutory collection writes. Management-only rows cannot authorize payments.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const requireFromBackend = require('module').createRequire(path.join(root, 'package.json'));
const mongoose = requireFromBackend('mongoose');
const XLSX = requireFromBackend('xlsx');
requireFromBackend('dotenv').config({ path: path.join(root, '.env'), quiet: true });
require('../src/department/department.model');
const { Employee } = require('../src/employee/employee.model');
const { PayrollRun, EmployeePayroll, EmployeeSalaryStructure, PayrollAdjustment, PayrollPolicy } = require('../src/payroll/payroll.model');
const { calculateEmployeeMoney } = require('../src/payroll/payroll.service');
const { normalizeDays, applyDays } = require('../src/payroll/payroll.days');
const { createWorkbook, HEADERS } = require('../src/payroll/payroll.sheet');
const source = process.argv.find(x => x.startsWith('--source='))?.slice(9);
const output = process.argv.find(x => x.startsWith('--out='))?.slice(6);
if (!source || !output) throw Error('Required: --source=/path/correction.xlsx --out=/private/output [--apply]');
const apply = process.argv.includes('--apply');
const MONTH = '2026-11';
const EXPECTED_HASH = '112c8ca56d9304759300a17829400e0d1a0cd7a276b98fd03e9d0ae0c0a1fa75';
const hash = v => crypto.createHash('sha256').update(typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)).digest('hex');
const num = v => { if (v == null || v === '') return 0; const n = Number(v); if (!Number.isFinite(n)) throw Error('Invalid numeric source value'); return n; };
const round = v => Math.round((v + Number.EPSILON) * 100) / 100;
const code = v => String(v ?? '').trim().toUpperCase();
const same = (a,b) => Math.abs(num(a)-num(b)) < 0.011;
const additions = ['CO1001','CO1002','CO1003','CS1269','SI1002','VI1010'];
const attendanceFixes = { CS1261:[30,0,0], CS1262:[30,0,0], SE1098:[30,0,0], SE1199:[30,0,0], SE1375:[30,0,0], SE1405:[29,1,0], SE1418:[30,0,0], SE1447:[29.5,0,1] };
const salaryFixes = { ITI1010:12500, ITI1011:12500 };
const fingerprint = record => hash(Object.fromEntries(Object.entries(record).filter(([k]) => !['_id','updatedAt','__v','managementReconciliation'].includes(k))));
const save = (name, value) => fs.writeFileSync(path.join(output,name), typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value,null,2), {mode:0o600});
(async()=>{
  fs.mkdirSync(output,{recursive:true});
  if(hash(fs.readFileSync(source)) !== EXPECTED_HASH) throw Error('Correction workbook changed; rerun audit before applying.');
  const workbook = XLSX.readFile(source);
  const table = name => XLSX.utils.sheet_to_json(workbook.Sheets[name], {defval:''});
  const targets = table('Regular target');
  const targetMap = new Map(targets.map(t=>[code(t['Emp Code']),t]));
  if(targets.length!==241 || targetMap.size!==241 || !same(targets.reduce((s,t)=>s+num(t['NET PAID']),0),6264670)) throw Error('Invalid regular target');
  await mongoose.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:15000});
  const run = await PayrollRun.findOne({payrollMonth:MONTH,companyCode:'SANDEEP_ENTERPRISES'}).lean();
  if(!run || run.locked || !['GENERATED','UNDER_REVIEW'].includes(run.status)) throw Error('November run missing or locked');
  const records = await EmployeePayroll.find({payrollRunId:run._id}).lean();
  const employees = await Employee.find({}).select('+masterDetails +bankDetails').lean();
  const structures = await EmployeeSalaryStructure.find({}).lean();
  const policies = await PayrollPolicy.find({}).lean();
  const adjustments = await PayrollAdjustment.find({payrollMonth:MONTH}).lean();
  const backup = `database-backup-${Date.now()}.json`;
  save(backup,{createdAt:new Date(),scope:'Scoped backup: employee master, salary structures, selected November run/rows, November adjustments, policies',run,records,employees,structures,adjustments,policies});
  const byCode = new Map(records.map(r=>[code(r.employeeSnapshot.employeeCode),r]));
  const plans = [];
  for(const employeeCode of [...additions,...Object.keys(attendanceFixes),...Object.keys(salaryFixes)]) {
    const target = targetMap.get(employeeCode);
    const existing = byCode.get(employeeCode);
    const employee = employees.find(e=>code(e.employeeCode)===employeeCode);
    if(!employee || employee.status!=='ACTIVE' || employee.archived) throw Error(`${employeeCode}: master is missing/inactive; no employee will be created`);
    if(!additions.includes(employeeCode) && !existing) throw Error(`${employeeCode}: payroll row missing`);
    if(existing?.locked) throw Error(`${employeeCode}: payroll row locked`);
    if(existing?.managementReconciliation?.sourceHash===EXPECTED_HASH && existing.managementReconciliation.revision===2) continue;
    const structure = structures.filter(s=>String(s.employeeId)===String(employee._id) && ['ACTIVE','LOCKED','SUPERSEDED'].includes(s.status) && new Date(s.effectiveFrom)<=new Date('2026-11-30T23:59:59.999Z')).sort((a,b)=>new Date(b.effectiveFrom)-new Date(a.effectiveFrom))[0];
    const salary = structuredClone(existing?.salarySnapshot || (structure ? {actualMonthlySalary:structure.actualMonthlySalary,monthlyGross:structure.monthlyGross,annualCTC:structure.annualCTC,currency:structure.currency,earnings:structure.earnings||[],fixedDeductions:structure.fixedDeductions||[],statutory:structure.statutory||{},overtime:structure.overtime||{}} : {monthlyGross:0,earnings:[],fixedDeductions:[],statutory:{},overtime:{}}));
    if(additions.includes(employeeCode)) salary.actualMonthlySalary=num(target.Salary);
    if(salaryFixes[employeeCode]) salary.actualMonthlySalary=salaryFixes[employeeCode];
    const attendance = structuredClone(existing?.attendanceSnapshot || {calendarDays:30,payrollAttendanceBasis:'ATTENDANCE',presentDays:0,approvedOvertimeMinutes:0});
    let correction;
    if(attendanceFixes[employeeCode] || additions.includes(employeeCode)) {
      const [payableDays,fullLeaveDays,halfDays] = attendanceFixes[employeeCode] || [num(target.NWD),num(target.Leaves),num(target.HD)];
      correction = normalizeDays({payableDays,fullLeaveDays,halfDays},30);
      applyDays(attendance,{...correction});
      if(!existing) attendance.presentDays=Math.max(0,payableDays-halfDays/2);
    }
    // Invoke the existing regular-salary calculator, with no new OT or statutory
    // recalculation. Existing actual deductions are copied unchanged below.
    const calculated = calculateEmployeeMoney({salary:{...salary,fixedDeductions:[],statutory:{swEnabled:false},overtime:{enabled:false}},attendance:{...attendance,approvedOvertimeMinutes:0},adjustments:[],divisor:30});
    let deductions = structuredClone(existing?.money?.deductions || []);
    if(!existing) {
      deductions = ['TDS','FINE'].filter(k=>num(target[k==='FINE'?'Fine':k])>0).map(k=>({code:k,name:k,amount:num(target[k==='FINE'?'Fine':k]),proratable:false,taxable:false,systemGenerated:false}));
      // No advances or statutory deductions are imported from the source.
    }
    const money = {...calculated,deductions,totalDeductions:round(deductions.reduce((s,d)=>s+num(d.amount),0))};
    money.netPay=round(Math.max(0,money.grossEarnings-money.totalDeductions));
    const snapshot={payrollMonth:MONTH,revision:2,sourceHash:EXPECTED_HASH,sourceFile:path.basename(source),updatedAt:new Date(),reason:'User-approved November regular Management reconciliation; advances pending',managementOnly:!existing || existing.managementReconciliation?.managementOnly===true,salarySnapshot:salary,attendanceSnapshot:attendance,money,status:'CALCULATED',exceptions:[],original:existing?.managementReconciliation?.original || (existing?{salarySnapshot:existing.salarySnapshot,attendanceSnapshot:existing.attendanceSnapshot,money:existing.money}:null),history:[...(existing?.managementReconciliation?.history||[]),{at:new Date(),sourceHash:EXPECTED_HASH,correction:correction||null,salaryChange:salaryFixes[employeeCode]||null}]};
    if(!existing || snapshot.managementOnly) {
      snapshot.monthlyWorkflow={...(existing?.monthlyWorkflow||{}),paymentRecorded:false,payCategory:({Comm:'COMMISSION',Prof:'PROFESSIONAL'})[target.Type]||'SALARY',paymentMode:code(target['Chq/Cs'])==='CS'?'CASH':'CHEQUE',chequeAmount:num(target['CHQ Amt']),bhalgarhCash:num(target['Bhalgarh cash']),delhiCash:num(target.DELHI),mumbaiCash:num(target.MUM)};
      snapshot.employeeSnapshot={employeeCode,employeeName:employee.name||target.NAME,companyCode:employee.companyCode,designation:target.Position||employee.designation||'',departmentId:{name:target.Department},workLocation:({SNP:'SONIPAT',DEL:'DELHI',MUM:'MUMBAI',BENG:'BENGALURU'})[target.Location]||employee.workLocation,joiningDate:target.DOJ?new Date(target.DOJ.split('/').reverse().join('-')+'T00:00:00Z'):employee.joiningDate||null};
      snapshot.employeeSnapshot.employeeName=target.NAME;
      snapshot.employeeSnapshot.companyCode=target.Company;
    }
    const base=existing || {payrollRunId:run._id,payrollMonth:MONTH,employeeId:employee._id,salaryStructureId:structure?._id||null,employeeSnapshot:{employeeCode,employeeName:target.NAME,companyCode:employee.companyCode,designation:employee.designation,workLocation:employee.workLocation,joiningDate:employee.joiningDate||null},salarySnapshot:salary,attendanceSnapshot:{calendarDays:30},money:{earnings:[],deductions:[],grossEarnings:0,totalDeductions:0,netPay:0},status:'EXCEPTION',exceptions:[{code:'MANAGEMENT_RECONCILIATION_ONLY',message:'Management reconciliation only; missing joining-date/eligibility requires review before actual payroll payment.',severity:'BLOCKER'}],reviewRemarks:'Source-backed November Management record only. No actual payment authorized.'};
    const candidate=new EmployeePayroll({...base,managementReconciliation:snapshot});
    await candidate.validate();
    plans.push({code:employeeCode,existing,document:candidate.toObject(),snapshot});
  }
  save('implementation-plan.json',plans.map(p=>({code:p.code,action:p.existing?'Management snapshot only':'Insert Management-only payroll record',payableDays:p.snapshot.attendanceSnapshot.payableDays,salary:p.snapshot.salarySnapshot.actualMonthlySalary,gross:p.snapshot.money.grossEarnings,netBeforeExportAddBack:p.snapshot.money.netPay})));
  if(apply) for(const p of plans) {
    // Optimistic guards stop rather than overwrite concurrent HR edits.
    const freshRun=await PayrollRun.findById(run._id).lean();
    if(freshRun.locked || !['GENERATED','UNDER_REVIEW'].includes(freshRun.status)) throw Error('Run locked during reconciliation');
    if(p.existing) {
      const result=await EmployeePayroll.updateOne({_id:p.existing._id,updatedAt:p.existing.updatedAt,locked:{$ne:true}},{$set:{managementReconciliation:p.snapshot}});
      if(result.matchedCount!==1) throw Error(`${p.code}: concurrent change; rerun dry-run`);
    } else await EmployeePayroll.create(p.document);
  }
  const finalRecords=apply ? await EmployeePayroll.find({payrollRunId:run._id}).lean() : records.map(r=>{const p=plans.find(p=>p.existing&&String(p.existing._id)===String(r._id));return p?{...r,managementReconciliation:p.snapshot}:r;}).concat(plans.filter(p=>!p.existing).map(p=>p.document));
  for(const old of records) {
    const next=finalRecords.find(r=>String(r._id)===String(old._id));
    if(!next || fingerprint(old)!==fingerprint(next)) throw Error('Protected original payroll data changed: '+old.employeeSnapshot.employeeCode);
  }
  if(apply && JSON.stringify(await PayrollRun.findById(run._id).lean())!==JSON.stringify(run)) throw Error('Payroll dashboard totals changed');
  const departments=await mongoose.model('Department').find({}).select('name').lean();
  const populated=finalRecords.map(r=>({...r,employeeSnapshot:{...r.employeeSnapshot,departmentId:departments.find(d=>String(d._id)===String(r.employeeSnapshot.departmentId))||null}}));
  const buffer=await createWorkbook(run,populated);
  const name=apply?'November Management Reconciliation.xlsx':'Preview Management Reconciliation.xlsx';
  save(name,Buffer.from(buffer));
  const exported=XLSX.read(buffer,{type:'buffer'});const grid=XLSX.utils.sheet_to_json(exported.Sheets[exported.SheetNames[0]],{header:1,defval:''});
  const rows=grid.slice(2).filter(r=>r[0]);const mismatches=[];let attendanceMismatches=0;
  for(const row of rows) {
    const target=targetMap.get(code(row[0]));if(!target) throw Error('Unexpected export code '+row[0]);
    let attendanceMismatch=false;
    HEADERS.slice(0,30).forEach((field,i)=>{
      const numeric=![0,1,2,3,4,5,6,7,9].includes(i);
      const matches=numeric?same(row[i],target[field]):code(row[i])===code(target[field]);
      if(!matches) {mismatches.push([row[0],row[1],field,row[i],target[field],numeric?round(num(target[field])-num(row[i])):'']);if(['WD','Leaves','HD','NWD','Spend Leave'].includes(field))attendanceMismatch=true;}
    });
    if(attendanceMismatch)attendanceMismatches++;
  }
  save('Final row comparison.csv',XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet([['Code','Name','Field','Reconciliation export','Original regular target','Target minus export'],...mismatches])));
  const totals={};for(let i=14;i<30;i++) {const sum=round(rows.reduce((s,r)=>s+num(r[i]),0));if(!same(sum,grid[0][i]))throw Error('Export summary mismatch '+HEADERS[i]);totals[HEADERS[i]]=sum;}
  if(rows.length!==241 || new Set(rows.map(r=>code(r[0]))).size!==241)throw Error('Export must contain 241 unique regular rows');
  if(rows.some(r=>[19,20,21].some(i=>num(r[i])!==0)))throw Error('Statutory export exclusion failed');
  const sourceOT=table('OT excluded summary');
  const actualOT=finalRecords.filter(r=>!r.managementReconciliation?.managementOnly&&num(r.money?.overtimeAmount)!==0).map(r=>r.employeeSnapshot.employeeCode);
  const fieldCounts={};for(const x of mismatches)fieldCounts[x[2]]=(fieldCounts[x[2]]||0)+1;
  save('result.json',{applied:apply,backup,changed:plans.map(p=>p.code),uniqueEmployees:rows.length,attendanceMismatches,exportedSW:totals.SW,exportedESI:totals.ESI,exportedPF:totals.PF,netPaid:totals['NET PAID'],targetNetPaid:6264670,targetDifference:round(6264670-totals['NET PAID']),differencesByField:fieldCounts,remainingCells:mismatches.length,actualOTCodes:actualOT,sourceOT,advanceChanges:0,protectedExistingRowsVerified:records.length,departmentInputsUnchanged:true,notice:'Management reconciliation only; not salary disbursement confirmation. Advances pending. Remaining differences are not forced.'});
  console.log(fs.readFileSync(path.join(output,'result.json'),'utf8'));
})().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>mongoose.disconnect());
