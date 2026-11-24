// Targeted replay of existing mapped eSSL raw punches. Never clears device memory.
require('dotenv').config({quiet:true});
const fs=require('fs/promises'),path=require('path'),mongoose=require('mongoose');
const {RawAttendancePunch}=require('../src/attendance/RawAttendancePunch.model');
const {Attendance}=require('../src/attendance/attendance.model');
const service=require('../src/attendance/attendance.service');
(async()=>{
 await mongoose.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:10000});
 const query={provider:'ESSL',employeeId:{$ne:null},punchTime:{$gte:new Date('2026-09-30T18:30:00Z'),$lt:new Date('2026-10-03T18:30:00Z')},processingStatus:{$in:['PENDING','ERROR']}};
 const rows=await RawAttendancePunch.find(query).sort({punchTime:1}).lean();
 console.log(JSON.stringify({mode:process.argv.includes('--apply')?'apply':'dry-run',database:mongoose.connection.name,candidatePunches:rows.length}));
 if(!process.argv.includes('--apply')||!rows.length)return;
 const dir=path.resolve('../.local-backups/attendance-oct-1-3-'+Date.now());await fs.mkdir(dir,{recursive:true,mode:0o700});
 const old=await Attendance.find({employeeId:{$in:[...new Set(rows.map(r=>String(r.employeeId)))]},businessDate:{$gte:'2026-09-30',$lte:'2026-10-03'}}).lean();
 await fs.writeFile(path.join(dir,'raw-before.json'),JSON.stringify(rows),{mode:0o600});await fs.writeFile(path.join(dir,'attendance-before.json'),JSON.stringify(old),{mode:0o600});
 await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({database:mongoose.connection.name,query,createdAt:new Date(),rawCount:rows.length,attendanceCount:old.length}),{mode:0o600});
 console.log('Backup saved before replay.');
 const groups=new Map();for(const row of rows){const id=String(row.employeeId);if(!groups.has(id))groups.set(id,[]);groups.get(id).push(row);}
 const jobs=[...groups.values()];let index=0,processed=0,failed=0;const errors=new Map();
 await Promise.all(Array.from({length:3},async()=>{while(index<jobs.length){const group=jobs[index++];for(const row of group){try{await service.processRawPunch(row._id);processed++;}catch(e){failed++;errors.set(e.message,(errors.get(e.message)||0)+1);}}console.log(JSON.stringify({completedEmployees:Math.min(index,jobs.length),employees:jobs.length,processed,failed}));}}));
 console.log('REPAIR_RESULT',JSON.stringify({processed,failed,errors:[...errors],remaining:await RawAttendancePunch.countDocuments(query),attendance:await Attendance.aggregate([{$match:{businessDate:{$gte:'2026-10-01',$lte:'2026-10-03'}}},{$group:{_id:{date:'$businessDate',status:'$presenceStatus'},count:{$sum:1}}}])}));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>mongoose.disconnect());
