import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import LeaveApplyModal from "./LeaveApplyModal";
import LeaveAccrualProgress from "./LeaveAccrualProgress";
import { formatDays } from "../utils/leaveHelpers";
const types = [{ _id: "cl", code: "CL", name: "Casual Leave", allowHalfDay: true, requiresBalance: true }];
const progress = { earned: 0.5, maximum: 1.75, presentDays: 25, milestones: [
  { month: "October", presentDays: 20, credit: 0.5, earned: true },
  { month: "November", presentDays: 40, credit: 0.5, earned: false },
  { month: "December", presentDays: 60, credit: 0.75, earned: false },
] };
const balances = [{ leaveTypeId: types[0], available: 0.5, attendanceAccrual: progress }];

function form(onSubmit = jest.fn()) {
  return render(<LeaveApplyModal open types={types} balances={balances} onClose={jest.fn()} onSubmit={onSubmit} />);
}

test("desktop offers both half days, locks the date and sends no emergency override", async () => {
  const submit = jest.fn(); form(submit);
  expect(screen.queryByText("Emergency request")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Leave Type"), { target: { value: "cl" } });
  fireEvent.change(screen.getByLabelText("Duration"), { target: { value: "SECOND_HALF" } });
  expect(screen.getByRole("option", { name: "Half Day · First Half" })).toBeInTheDocument();
  expect(screen.getByLabelText("To Date")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("From Date"), { target: { value: "2026-11-02" } });
  expect(screen.getByLabelText("To Date")).toHaveValue("2026-11-02");
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Family appointment" } });
  fireEvent.click(screen.getByRole("button", { name: /Submit Request/ }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    durationType: "SECOND_HALF", fromDate: "2026-11-02", toDate: "2026-11-02", emergency: false, emergencyReason: "",
  })));
});

test("desktop blocks a request exceeding earned available days", () => {
  const submit = jest.fn(); form(submit);
  fireEvent.change(screen.getByLabelText("Leave Type"), { target: { value: "cl" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Appointment" } });
  fireEvent.click(screen.getByRole("button", { name: /Submit Request/ }));
  expect(screen.getByRole("status")).toHaveTextContent("Not enough leave for these dates");
  expect(screen.getByRole("button", { name: /Submit Request/ })).toBeDisabled();
  expect(screen.queryByText("-0.5")).not.toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});

test("ESI display preserves quarter-day precision and shows attendance milestones", () => {
  render(<LeaveAccrualProgress balance={balances[0]} />);
  expect(screen.getByText("of 1.75 days")).toBeInTheDocument();
  expect(screen.getByText("+0.75")).toBeInTheDocument();
  expect(screen.getByText("25")).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "40");
  expect(formatDays(0.75)).toBe("0.75");
});

test("optional desktop visual preview", () => {
  if (!process.env.LEAVE_PREVIEW_DIR) return;
  const fs = require("fs"), path = require("path");
  const { container } = render(<LeaveApplyModal open types={types} balances={[{ ...balances[0], available: 0,
    attendanceAccrual: { ...progress, earned: 0, presentDays: 15, milestones: progress.milestones.map(step => ({ ...step, earned: false })) },
  }]} onSubmit={jest.fn()} onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText("Leave Type"), { target: { value: "cl" } });
  container.querySelectorAll("select").forEach(select => [...select.options].forEach(option => option.selected && option.setAttribute("selected", "")));
  const css = fs.readFileSync(path.join(__dirname, "../Leave.css"), "utf8") + fs.readFileSync(path.join(__dirname, "LeaveAccrualProgress.css"), "utf8") + fs.readFileSync(path.join(__dirname, "LeaveBalanceNotice.css"), "utf8");
  fs.mkdirSync(process.env.LEAVE_PREVIEW_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.LEAVE_PREVIEW_DIR, "desktop.html"), `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial,sans-serif}${css}</style></head><body><main class="se-leave-page">${container.innerHTML}</main></body></html>`);
});


test("server rejection remains visible inside the dialog and preserves entered details", async () => {
  const submit = jest.fn().mockRejectedValue(new Error("Your balance changed. Refresh and try again."));
  form(submit);
  fireEvent.change(screen.getByLabelText("Leave Type"), { target: { value: "cl" } });
  fireEvent.change(screen.getByLabelText("Duration"), { target: { value: "FIRST_HALF" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Appointment" } });
  fireEvent.click(screen.getByRole("button", { name: /Submit Request/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Your balance changed");
  expect(screen.getByRole("alert")).toHaveFocus();
  expect(screen.getByLabelText("Reason")).toHaveValue("Appointment");
});


test("zero balance explains the attendance milestone before submission", () => {
  const submit = jest.fn();
  render(<LeaveApplyModal open types={types} balances={[{ ...balances[0], available: 0,
    attendanceAccrual: { ...progress, earned: 0, presentDays: 15, milestones: [{ month: "October", presentDays: 20, credit: 1, earned: false }] },
  }]} onSubmit={submit} onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText("Leave Type"), { target: { value: "cl" } });
  expect(screen.getByRole("status")).toHaveTextContent("No leave available yet");
  expect(screen.getByRole("status")).toHaveTextContent("Complete 5 more full present days");
  expect(screen.getByRole("button", { name: /Submit Request/ })).toBeDisabled();
  expect(screen.getByText("ADDITIONAL NEEDED")).toBeInTheDocument();
  expect(screen.queryByText("-1")).not.toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();
});
