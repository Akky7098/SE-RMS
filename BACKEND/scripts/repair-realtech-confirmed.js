// HR-confirmed mapping only. Does not change Employee.biometricCode or device memory.
require('dotenv').config({quiet:true});
const mongoose=require('mongoose'),fs=require('fs/promises'),path=require('path');
const {Employee}=require('../src/employee/employee.model');
const {BiometricMachineUser}=require('../src/attendance/biometricMachineUser.model');
const {RawAttendancePunch}=require('../src/attendance/RawAttendancePunch.model');
const {Attendance}=require('../src/attendance/attendance.model');
const service=require('../src/attendance/attendance.service');
(async()=>{
 await mongoose.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:10000});
 const device=await mongoose.connection.collection('biometricdevices').findOne({serialNumber:'RSS20241199635',provider:'REALTIME'});
 const employees=await Employee.find({employeeCode:'SE1131',status:{$ne:'EXITED'}}).lean();
 if(!device||employees.length!==1||employees[0].fullName!=='TEJINDER KAUR')throw Error('Confirmed device/employee identity no longer matches.');
 const employee=employees[0];
 const scope={attendanceDeviceId:device._id,provider:'REALTIME',biometricCode:'7'};
 const users=await BiometricMachineUser.find(scope).lean();
 if(users.length!==1||users.some(u=>u.employeeId&&String(u.employeeId)!==String(employee._id)))throw Error('Directory mapping conflict; no changes applied.');
 const rows=await RawAttendancePunch.find({...scope,processingStatus:{$ne:'PROCESSED'}}).sort({punchTime:1}).lean();
 if(rows.some(r=>r.employeeId&&String(r.employeeId)!==String(employee._id)))throw Error('Raw employee mapping conflict; no changes applied.');
 console.log('PLAN',JSON.stringify({employeeCode:employee.employeeCode,name:employee.fullName,deviceId:'7',punches:rows.length,octoberPunches:rows.filter(r=>r.punchTime>=new Date('2026-09-30T18:30:00Z')&&r.punchTime<new Date('2026-10-31T18:30:00Z')).length}));
 if(!process.argv.includes('--apply'))return;
 const dir=path.resolve('../.local-backups/realtech-confirmed-7-'+Date.now());await fs.mkdir(dir,{recursive:true,mode:0o700});
 const attendance=await Attendance.find({employeeId:employee._id,businessDate:{$gte:'2026-08-01',$lte:'2026-10-31'}}).lean();
 await fs.writeFile(path.join(dir,'before.json'),JSON.stringify({users,rows,attendance,employee:{_id:employee._id,employeeCode:employee.employeeCode,biometricCode:employee.biometricCode},confirmation:'User confirmed device ID 7 = SE1131'}),{mode:0o600});
 await BiometricMachineUser.updateOne({...scope,_id:users[0]._id},{$set:{employeeId:employee._id,mapped:true,mappedAt:new Date(),machineEmployeeName:'Tejinder'}});
 await RawAttendancePunch.updateMany({_id:{$in:rows.map(r=>r._id)},...scope},{$set:{employeeId:employee._id,userId:employee.user||null,companyCode:employee.companyCode||null,orgUnitCode:employee.orgUnitCode||null,departmentId:employee.department||null,resolved:true,processingStatus:'PENDING',processingError:''}});
 let processed=0;const errors=[];for(const row of rows){try{await service.processRawPunch(row._id);processed++;}catch(e){errors.push({id:row._id,error:e.message});}}
 console.log('RESULT',JSON.stringify({processed,errors,mapping:await BiometricMachineUser.findOne(scope).select('biometricCode machineEmployeeName employeeId mapped').lean(),attendance:await Attendance.find({employeeId:employee._id,businessDate:{$gte:'2026-08-01',$lte:'2026-10-31'}}).select('businessDate presenceStatus firstIn lastOut').lean()}));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>mongoose.disconnect());
