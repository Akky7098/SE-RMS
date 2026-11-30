import React from 'react';
import {render,screen,within} from '@testing-library/react';
import '@testing-library/jest-dom';
import PayrollRecordApp from './PayrollRecordApp';
jest.mock('../../../../services/payrollService',()=>({getEmployeePayroll:jest.fn(),reviewEmployeePayroll:jest.fn()}));
test('mobile payroll displays server-calculated Sunday-inclusive Present and Payable totals without adding days again',()=>{
 render(<PayrollRecordApp onClose={()=>{}} personalRecord={{_id:'pay1',employeeSnapshot:{employeeName:'Employee'},money:{},attendanceSnapshot:{presentDays:5,absentDays:1,payableDays:5,weekOffDays:0,lopDays:1}}}/>);
 const present=screen.getByText('Present',{selector:'dt'}).closest('div');
 const payable=screen.getByText('Payable days',{selector:'dt'}).closest('div');
 expect(within(present).getByText('5')).toBeInTheDocument();
 expect(within(payable).getByText('5')).toBeInTheDocument();
});
