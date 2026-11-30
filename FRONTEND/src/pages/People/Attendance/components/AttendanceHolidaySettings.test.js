import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AttendanceHolidaySettings from './AttendanceHolidaySettings';
import { getAttendanceHolidays, createAttendanceHoliday, updateAttendanceHoliday } from '../../../../services/attendanceHolidayService';
jest.mock('../../../../services/attendanceHolidayService', () => ({ getAttendanceHolidays: jest.fn(), createAttendanceHoliday: jest.fn(), updateAttendanceHoliday: jest.fn() }));
beforeEach(() => jest.clearAllMocks());
test('HR can add a named holiday and sees the updated list', async () => {
  getAttendanceHolidays.mockResolvedValue({ items: [], canManage: true });
  createAttendanceHoliday.mockResolvedValue({});
  render(<AttendanceHolidaySettings onBack={() => {}} />);
  await screen.findByRole('button', { name: 'Add holiday' });
  fireEvent.change(screen.getByLabelText('Holiday date'), { target: { value: '2026-11-08' } });
  fireEvent.change(screen.getByLabelText('Holiday name'), { target: { value: 'Company holiday' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
  await waitFor(() => expect(createAttendanceHoliday).toHaveBeenCalledWith({ date: '2026-11-08', name: 'Company holiday' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Holiday saved');
});
test('read-only users cannot see holiday write controls', async () => {
  getAttendanceHolidays.mockResolvedValue({ items: [], canManage: false });
  render(<AttendanceHolidaySettings onBack={() => {}} />);
  await screen.findByText(/No holidays added/);
  expect(screen.queryByRole('button', { name: 'Add holiday' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Holiday name')).not.toBeInTheDocument();
});
test('deactivation sends current revision and preserves the holiday entry', async () => {
  const item = { _id: 'holiday', date: '2026-11-08', name: 'Holiday', revision: 3, active: true };
  getAttendanceHolidays.mockResolvedValue({ items: [item], canManage: true });
  updateAttendanceHoliday.mockResolvedValue({});
  render(<AttendanceHolidaySettings onBack={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
  await waitFor(() => expect(updateAttendanceHoliday).toHaveBeenCalledWith('holiday', { date: item.date, name: item.name, revision: 3, active: false }));
});
