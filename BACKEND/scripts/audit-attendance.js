require('dotenv').config({quiet:true});
const mongoose=require('mongoose');
const {RawAttendancePunch}=require('../src/attendance/RawAttendancePunch.model');
const {Attendance}=require('../src/attendance/attendance.model');
const {EsslCommand}=require('../src/attendance/esslCommand.model');
(async()=>{await mongoose.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:10000});
console.log('DATABASE',mongoose.connection.name);
console.log('OCT_1_3_RAW',JSON.stringify(await RawAttendancePunch.aggregate([
{$match:{punchTime:{$gte:new Date('2026-09-30T18:30:00Z'),$lt:new Date('2026-10-03T18:30:00Z')}}},
{$group:{_id:{provider:'$provider',day:{$dateToString:{date:'$punchTime',format:'%Y-%m-%d',timezone:'Asia/Kolkata'}},status:'$processingStatus'},count:{$sum:1}}},{$sort:{'_id.day':1}}
])));
console.log('OCT_1_3_ATTENDANCE',JSON.stringify(await Attendance.aggregate([{$match:{businessDate:{$gte:'2026-10-01',$lte:'2026-10-03'}}},{$group:{_id:{day:'$businessDate',status:'$presenceStatus',source:'$primarySource'},count:{$sum:1}}},{$sort:{'_id.day':1}}])));
console.log('REALTIME_RECENT_RAW',JSON.stringify(await RawAttendancePunch.aggregate([{$match:{provider:'REALTIME',punchTime:{$gte:new Date('2026-10-01T00:00:00Z')}}},{$group:{_id:{status:'$processingStatus',error:'$processingError'},count:{$sum:1},latest:{$max:'$punchTime'}}},{$limit:15}])));
console.log('REALTIME_MISSING_DAY',JSON.stringify(await RawAttendancePunch.aggregate([{$match:{provider:'REALTIME',employeeId:{$ne:null},punchTime:{$gte:new Date('2026-10-01T00:00:00Z')}}},{$group:{_id:{employeeId:'$employeeId',businessDate:'$businessDate'},raw:{$sum:1},lastPunch:{$max:'$punchTime'}}},{$lookup:{from:Attendance.collection.name,let:{emp:'$_id.employeeId',day:'$_id.businessDate'},pipeline:[{$match:{$expr:{$and:[{$eq:['$employeeId','$$emp']},{$eq:['$businessDate','$$day']}]}}},{$project:{presenceStatus:1,'firstIn.time':1,regularization:1}}],as:'attendance'}},{$match:{$or:[{attendance:{$size:0}},{'attendance.presenceStatus':'ABSENT'}]}},{$sort:{lastPunch:-1}},{$limit:12}])));
console.log('ESSL_COMMANDS',JSON.stringify(await EsslCommand.find({}).sort({queuedAt:-1}).limit(8).select('commandId status from to queuedAt sentAt resultCode').lean()));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>mongoose.disconnect());
