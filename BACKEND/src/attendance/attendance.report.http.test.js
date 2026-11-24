const {test}=require('node:test'),assert=require('node:assert/strict');
const controller=require('./attendance.controller'),reports=require('./attendance.report');
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},send(data){this.data=data;return this;},json(data){this.data=data;return this;}};}
test('export controller derives actor/scope from authentication and passes custom dates and filters',async t=>{
 let received;t.mock.method(reports,'loadReport',async options=>{received=options;return {from:options.from,to:options.to};});t.mock.method(reports,'excel',async()=>Buffer.from('PKexcel'));
 const res=response();await controller.exportMonthlyAttendance({user:{_id:'authenticated',role:'SUPER_ADMIN'},query:{format:'xlsx',from:'2026-10-29',to:'2026-11-04',officeId:'allowed-office',search:'employee',actorUserId:'spoof',access:{type:'ALL'}}},res);
 assert.equal(received.actorUserId,'authenticated');assert.deepEqual(received.access,{type:'ALL'});assert.equal(received.from,'2026-10-29');assert.equal(received.officeId,'allowed-office');assert.equal(received.search,'employee');assert.equal(res.code,200);assert.match(res.headers['Content-Type'],/spreadsheetml/);assert.match(res.headers['Content-Disposition'],/2026-10-29-to-2026-11-04.xlsx/);assert.equal(res.headers['Cache-Control'],'private, no-store');
});
test('PDF response returns PDF bytes rather than CSV with a pdf extension',async t=>{
 t.mock.method(reports,'loadReport',async()=>({from:'2026-11-01',to:'2026-11-30'}));t.mock.method(reports,'pdf',async()=>Buffer.from('%PDF-report'));const res=response();await controller.exportMonthlyAttendance({user:{_id:'actor',role:'SUPER_ADMIN'},query:{format:'pdf',month:11,year:2026}},res);assert.equal(res.headers['Content-Type'],'application/pdf');assert.equal(res.data.subarray(0,4).toString(),'%PDF');
});
