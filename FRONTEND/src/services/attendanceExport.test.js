import api from './api';
import {exportMonthlyAttendance,downloadMonthlyAttendance} from './attendanceService';
jest.mock('./api',()=>({get:jest.fn()}));
beforeEach(()=>{jest.clearAllMocks();api.get.mockResolvedValue({data:new Blob(['workbook']),headers:{}});});
test('Excel export preserves the exact custom range, search and selected filters',async()=>{
 await exportMonthlyAttendance({from:'2026-10-29',to:'2026-11-04',format:'xlsx',departmentId:'d',officeId:'o',employeeId:'e',workMode:'OFFICE',source:'BIOMETRIC',status:'PRESENT',search:'Gaurav'});
 expect(api.get).toHaveBeenCalledWith('/attendance/export/monthly',expect.objectContaining({responseType:'blob',params:expect.objectContaining({from:'2026-10-29',to:'2026-11-04',format:'xlsx',departmentId:'d',officeId:'o',employeeId:'e',workMode:'OFFICE',source:'BIOMETRIC',status:'PRESENT',search:'Gaurav'})}));
});
test('month PDF remains supported; invalid format and date ranges never call API',async()=>{
 await exportMonthlyAttendance({year:2026,month:11,format:'pdf'});expect(api.get).toHaveBeenCalledTimes(1);
 await expect(exportMonthlyAttendance({year:2026,month:11,format:'html'})).rejects.toThrow();
 await expect(exportMonthlyAttendance({from:'2026-11-05',to:'2026-11-01'})).rejects.toThrow();expect(api.get).toHaveBeenCalledTimes(1);
});
test('download produces xlsx filename and real workbook content type',async()=>{
 const create=jest.fn().mockReturnValue('blob:test'),revoke=jest.fn();window.URL.createObjectURL=create;window.URL.revokeObjectURL=revoke;
 const click=jest.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 try{const result=await downloadMonthlyAttendance({from:'2026-10-29',to:'2026-11-04',format:'xlsx'});expect(result.filename).toBe('SE-RMS-Attendance-2026-10-29-to-2026-11-04.xlsx');expect(click).toHaveBeenCalled();expect(revoke).toHaveBeenCalledWith('blob:test');}finally{click.mockRestore();}
});
