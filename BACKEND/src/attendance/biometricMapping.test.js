const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Employee}=require('../employee/employee.model');
const {BiometricMachineUser}=require('./biometricMachineUser.model');
const service=require('./biometricIngestion.service');
test('explicit mapping is scoped to device and preserves global eSSL code',async()=>{
 const oldMap=BiometricMachineUser.findOne,oldEmployee=Employee.findOne;let scope,query;
 BiometricMachineUser.findOne=q=>{scope=q;return {lean:async()=>({employeeId:'employee-a'})}};
 Employee.findOne=q=>{query=q;return {lean:async()=>({_id:'employee-a',biometricCode:'SE100'})}};
 try{const result=await service.findEmployeeForDevice({_id:'device-a',provider:'REALTIME'},'00001');assert.equal(scope.attendanceDeviceId,'device-a');assert.equal(scope.provider,'REALTIME');assert.equal(scope.biometricCode,'1');assert.equal(query._id,'employee-a');assert.equal(result.biometricCode,'SE100');}
 finally{BiometricMachineUser.findOne=oldMap;Employee.findOne=oldEmployee;}
});
test('unmapped device preserves Employee Master biometric matching',async()=>{
 const oldMap=BiometricMachineUser.findOne,oldEmployee=Employee.findOne;let query;
 BiometricMachineUser.findOne=()=>({lean:async()=>null});Employee.findOne=q=>{query=q;return {lean:async()=>null}};
 try{assert.equal(await service.findEmployeeForDevice({_id:'other',provider:'ESSL'},'SE100'),null);assert.equal(query.biometricCode,'SE100');}
 finally{BiometricMachineUser.findOne=oldMap;Employee.findOne=oldEmployee;}
});

test('nameless punch discovery does not erase saved device employee names',async()=>{
 const oldMap=BiometricMachineUser.findOne,oldEmployee=Employee.findOne,oldUpdate=BiometricMachineUser.findOneAndUpdate;
 let update;
 BiometricMachineUser.findOne=()=>({lean:async()=>null});Employee.findOne=()=>({lean:async()=>null});
 BiometricMachineUser.findOneAndUpdate=async(q,u)=>{update=u;return u};
 try{
  await service.upsertMachineUser({device:{_id:'device-a',provider:'REALTIME',code:'DELHI'},biometricCode:'7',employeeName:''});
  assert.equal(Object.hasOwn(update.$set,'machineEmployeeName'),false);
  await service.upsertMachineUser({device:{_id:'device-a',provider:'REALTIME',code:'DELHI'},biometricCode:'7',employeeName:'Tejinder'});
  assert.equal(update.$set.machineEmployeeName,'Tejinder');
 }finally{BiometricMachineUser.findOne=oldMap;Employee.findOne=oldEmployee;BiometricMachineUser.findOneAndUpdate=oldUpdate;}
});
