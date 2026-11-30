import React from 'react';
import {render,screen,within,fireEvent} from '@testing-library/react';
import '@testing-library/jest-dom';
import AttendanceRangeRegister,{registerDates,groupRegister} from './AttendanceRangeRegister';
const records=[{_id:'a',employeeId:'one',employeeName:'Asha',employeeCode:'E1',businessDate:'2026-11-02',presenceStatus:'PRESENT',firstInAt:'2026-11-02T03:30:00Z',lastOutAt:'2026-11-02T12:30:00Z'}, {_id:'b',employeeId:'one',employeeName:'Asha',employeeCode:'E1',businessDate:'2026-11-03',presenceStatus:'ABSENT'}, {employeeId:'two',employeeName:'Bharat',employeeCode:'E2',businessDate:'2026-11-02',presenceStatus:'ABSENT'}];
test('date columns respect month lengths, leap year and custom ranges across months',()=>{
 expect(registerDates('2026-11-01','2026-11-30')).toHaveLength(30);
 expect(registerDates('2026-10-01','2026-10-31')).toHaveLength(31);
 expect(registerDates('2028-02-01','2028-02-29')).toHaveLength(29);
 expect(registerDates('2026-10-31','2026-11-02')).toEqual(['2026-10-31','2026-11-01','2026-11-02']);
 expect(registerDates('2026-11-04','2026-11-01')).toEqual([]);
});
test('one employee row contains all dates, punch details, colours and existing day drawer action',()=>{
 const open=jest.fn();const {container}=render(<AttendanceRangeRegister records={records} from="2026-11-01" to="2026-11-05" today="2026-11-04" onOpen={open}/>);
 expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
 const row=screen.getByRole('rowheader',{name:/Asha/}).closest('tr');
 expect(within(row).getAllByRole('cell')).toHaveLength(5);
 expect(within(row).getByRole('button',{name:'Asha, 2026-11-02, Present'})).toHaveClass('is-present');
 expect(within(row).getByRole('button',{name:'Asha, 2026-11-03, Absent'})).toHaveClass('is-absent');
 expect(row.querySelector('.is-upcoming')).toBeInTheDocument();
 expect(row.querySelector('.is-week_off')).toBeInTheDocument();
 expect(within(row).getByText(/09:00/)).toBeInTheDocument();
 fireEvent.click(within(row).getByRole('button',{name:'Asha, 2026-11-02, Present'}));expect(open).toHaveBeenCalledWith(records[0]);
});
test('status filters select employees but retain their full attendance history',()=>{
 render(<AttendanceRangeRegister records={records} from="2026-11-02" to="2026-11-03" today="2026-11-04" status="PRESENT"/>);
 expect(screen.queryByRole('rowheader',{name:/Bharat/})).not.toBeInTheDocument();
 const row=screen.getByRole('rowheader',{name:/Asha/}).closest('tr');expect(within(row).getByText('Absent')).toBeInTheDocument();
});
test('duplicate synthetic entries cannot overwrite actual punches and device IDs stay distinct',()=>{
 const rows=groupRegister([...records,{...records[0],synthetic:true,noAttendanceRecord:true}, {biometricCode:'7',attendanceDeviceId:'device-a',businessDate:'2026-11-02'}, {biometricCode:'7',attendanceDeviceId:'device-b',businessDate:'2026-11-02'}],['2026-11-02']);
 expect(rows).toHaveLength(4);expect(rows.find(r=>r.key==='one').days.get('2026-11-02').synthetic).toBeUndefined();
});
test('scoped roster includes wholly absent employees without carrying over another date’s punches',()=>{
 const {withRegisterRoster}=require('./AttendanceRangeRegister');
 const result=withRegisterRoster([records[0]],records,'2026-11-01');
 expect(result).toHaveLength(2);
 expect(result[1]).toMatchObject({employeeName:'Bharat',businessDate:'2026-11-01',synthetic:true,noAttendanceRecord:true});
 expect(result[1].firstInAt).toBeUndefined();
});
