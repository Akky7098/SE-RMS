import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PersonalAttendanceCalendar } from "./AttendancePage";
import { loadAttendanceRange } from "./app/attendanceAppData";
import * as dateHelpers from './utils/attendanceHelpers';
import AttendanceHistoryWeb from './components/AttendanceHistoryWeb';
import { webHistoryStatus } from './utils/webHistory';

jest.mock("./app/attendanceAppData", () => ({ loadAttendanceRange: jest.fn() }));
jest.mock("react-router-dom", () => ({ useNavigate: jest.fn() }), { virtual: true });

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

test('web history distinguishes missing past attendance, upcoming dates and approved corrections', () => {
  expect(webHistoryStatus(null, '2026-11-02', '2026-11-02')).toBe('ABSENT');
  expect(webHistoryStatus(null, '2026-11-03', '2026-11-02')).toBe('UPCOMING');
  expect(webHistoryStatus({ presenceStatus: 'ABSENT' }, '2026-11-03', '2026-11-02')).toBe('UPCOMING');
  expect(webHistoryStatus(null, '2026-11-01', '2026-11-02')).toBe('WEEK_OFF');
  expect(webHistoryStatus({ presenceStatus: 'PRESENT' }, '2026-11-02', '2026-11-02')).toBe('PRESENT');
  expect(webHistoryStatus({ presenceStatus: 'ON_LEAVE' }, '2026-11-02', '2026-11-02')).toBe('ON_LEAVE');
});

test('web calendar previous/next navigation loads its own month and ignores unrelated range changes', async () => {
  jest.spyOn(dateHelpers, 'todayKey').mockReturnValue('2026-11-02');
  loadAttendanceRange.mockResolvedValue({ records: [] });
  const { rerender } = render(<PersonalAttendanceCalendar from="2026-10-29" records={[]} />);
  await waitFor(() => expect(screen.getByLabelText('Calendar month')).toHaveValue('2026-10'));
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  await waitFor(() => expect(loadAttendanceRange).toHaveBeenLastCalledWith({ from: '2026-09-01', to: '2026-09-30' }, true));
  rerender(<PersonalAttendanceCalendar from="2026-11-02" records={[]} />);
  expect(screen.getByLabelText('Calendar month')).toHaveValue('2026-09');
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
  await waitFor(() => expect(screen.getByLabelText('Calendar month')).toHaveValue('2026-10'));
  fireEvent.click(screen.getByRole('button', { name: 'This month' }));
  await waitFor(() => expect(screen.getByLabelText('Calendar month')).toHaveValue('2026-11'));
});

test('history owns one monthly request, keeps future dates neutral and updates an absent day after correction', async () => {
  jest.spyOn(dateHelpers, 'todayKey').mockReturnValue('2026-11-02');
  loadAttendanceRange.mockResolvedValue({ records: [] });
  const { container } = render(<AttendanceHistoryWeb Calendar={PersonalAttendanceCalendar} />);
  const absent = await screen.findByRole('button', { name: /2026-11-02 · Absent/ });
  await waitFor(() => expect(absent).toBeEnabled());
  expect(absent).toHaveClass('se-att-calendar-day--absent');
  expect(screen.getByRole('button', { name: /2026-11-03 · Upcoming/ })).toHaveClass('se-att-calendar-day--upcoming');
  expect(loadAttendanceRange).toHaveBeenCalledTimes(1);
  fireEvent.click(absent);
  const details = screen.getByRole('region', { name: 'Selected day attendance' });
  expect(within(details).getByText('Absent', { exact: true })).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(loadAttendanceRange).toHaveBeenCalledTimes(1);
  loadAttendanceRange.mockResolvedValue({ records: [{ businessDate: '2026-11-02', presenceStatus: 'PRESENT' }] });
  fireEvent.click(screen.getByRole('button', { name: /Refresh history/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /2026-11-02 · Present/ })).toHaveClass('se-att-calendar-day--present'));
  expect(within(details).getByText('Present', { exact: true })).toBeInTheDocument();
  expect(container.querySelector('.se-ahw-details')).toBeInTheDocument();
  expect(container.querySelector('.se-ahw-calendar-side')).toBeInTheDocument();
});

test('web monthly totals credit missing Sundays while preserving week-off colours', async () => {
  jest.spyOn(dateHelpers, 'todayKey').mockReturnValue('2026-10-29');
  loadAttendanceRange.mockResolvedValue({ records: [{ businessDate: '2026-10-05', presenceStatus: 'PRESENT' }] });
  const { container } = render(<PersonalAttendanceCalendar from="2026-10-29" to="2026-10-29" records={[]} />);
  await waitFor(() => expect(container.querySelector('.se-att-calendar-summary-item--present strong')).toHaveTextContent('5'));
  const sunday = screen.getByRole('button', { name: /2026-10-04/ });
  expect(sunday.className).toMatch(/off/);
});

test("web calendar loads the whole month and opens recorded date details in a body portal", async () => {
  loadAttendanceRange.mockResolvedValue({ records: [{
    businessDate: "2026-10-05", presenceStatus: "PRESENT",
    firstInAt: "2026-10-05T03:30:00Z", lastOutAt: "2026-10-05T12:30:00Z",
    employeeName: "Test Employee", workMode: "OFFICE"
  }] });
  const { container } = render(<PersonalAttendanceCalendar from="2026-10-29" to="2026-10-29" records={[]} />);
  await waitFor(() => expect(loadAttendanceRange).toHaveBeenCalledWith({ from: "2026-10-01", to: "2026-10-31" }, true));
  const day = await screen.findByRole("button", { name: /2026-10-05.*View attendance details/ });
  await waitFor(() => expect(day).toBeEnabled());
  fireEvent.click(day);
  const dialog = screen.getByRole("dialog");
  expect(document.body).toContainElement(dialog);
  expect(container).not.toContainElement(dialog);
  expect(dialog).toHaveTextContent("Test Employee");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a failed monthly request shows an error and offers retry", async () => {
  loadAttendanceRange.mockRejectedValue(new Error("Monthly request failed"));
  render(<PersonalAttendanceCalendar from="2026-10-29" to="2026-10-29" records={[]} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Monthly request failed");
  expect(screen.getByRole("button", { name: "Retry calendar" })).toBeEnabled();
});

test('holiday credit keeps the Holiday label and counts as paid Present', () => {
  const record = { businessDate: '2026-10-02', presenceStatus: 'HOLIDAY', holidayCredit: true, synthetic: true, noAttendanceRecord: true };
  expect(webHistoryStatus(record, '2026-10-02', '2026-10-03')).toBe('HOLIDAY');
  expect(dateHelpers.isPresentCredit(record, null, '2026-10-03')).toBe(true);
  expect(dateHelpers.isPresentCredit(record, null, '2026-10-01')).toBe(false);
});
