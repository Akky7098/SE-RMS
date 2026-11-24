const {test}=require('node:test');const assert=require('node:assert/strict');
const service=require('./attendance.service');const scheduler=require('./attendanceProcessing.scheduler');
test('processor prevents overlapping batches',async()=>{
 const original=service.processPendingPunches;let calls=0,release;
 service.processPendingPunches=async options=>{calls++;assert.equal(options.limit,500);await new Promise(resolve=>{release=resolve});return {processed:1}};
 try{const first=scheduler.processAttendanceQueue();await scheduler.processAttendanceQueue();assert.equal(calls,1);release();await first;}finally{service.processPendingPunches=original;scheduler.stopAttendanceProcessingScheduler();}
});
