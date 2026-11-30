import React from "react";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import LeaveBalanceCard from "./LeaveBalanceCard";

const balance = {
  year: 2026, available: 0, used: 0, pending: 0,
  leaveTypeId: { code: "CL", name: "Casual Leave" },
  attendanceAccrual: { presentDays: 17, earned: 0, maximum: 3.5, milestones: [
    { month: "October", presentDays: 20, credit: 1, earned: false },
    { month: "November", presentDays: 40, credit: 1, earned: false },
    { month: "December", presentDays: 60, credit: 1.5, earned: false },
  ] },
};

test("compact card shows SE1209's 17-day attendance and next-credit progress without policy paragraphs", () => {
  const { container } = render(<LeaveBalanceCard balance={balance} />);
  expect(screen.getByRole("article", { name: "Casual Leave balance" })).toBeInTheDocument();
  expect(screen.getByText("17")).toBeInTheDocument();
  expect(screen.getByText("3 days to next credit")).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "17");
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "20");
  expect(container).not.toHaveTextContent("Approved and pending leave are deducted");
  expect(container).not.toHaveTextContent("Sundays are excluded");
});

test("quarter-day earned values remain exact in the compact ESI card", () => {
  render(<LeaveBalanceCard balance={{ ...balance, available: 0.75, attendanceAccrual: { ...balance.attendanceAccrual, maximum: 1.75, earned: 0.75 } }} />);
  expect(screen.getByText("of 1.75 days")).toBeInTheDocument();
});

test("optional compact balance visual preview", () => {
  if (!process.env.LEAVE_PREVIEW_DIR) return;
  const fs = require("fs"), path = require("path");
  const { container } = render(<LeaveBalanceCard balance={balance} />);
  const css = ["LeaveBalanceCard.css", "LeaveAccrualProgress.css"].map(file => fs.readFileSync(path.join(__dirname, file), "utf8")).join("\n");
  fs.mkdirSync(process.env.LEAVE_PREVIEW_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.LEAVE_PREVIEW_DIR, "balance.html"), `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f5f7f6;font-family:system-ui,sans-serif}main{max-width:1120px;padding:24px;margin:24px auto}@media(max-width:480px){main{padding:12px;margin:0}}${css}</style></head><body><main>${container.innerHTML}</main></body></html>`);
});

test("HR-configured CL shows period allocation rather than attendance milestones", () => {
  render(<LeaveBalanceCard balance={{ ...balance, attendanceAccrual: { planId: "HR_STANDARD", method: "ALLOCATION", earned: 8, maximum: 8, startsOn: "2026-10-01", endsOn: "2027-09-30" } }} />);
  expect(screen.getByText("Period allocation")).toBeInTheDocument();
  expect(screen.queryByText("3 days to next credit")).not.toBeInTheDocument();
});
test("EL progress shows configured rate and stops at cap", () => {
  render(<LeaveBalanceCard balance={{ ...balance, leaveTypeId: { code: "EL", name: "Earned Leave" }, attendanceAccrual: { planId: "HR_STANDARD", method: "ATTENDANCE", earned: 15, maximum: 15, startsOn: "2026-01-01", endsOn: "2026-12-31", presentDays: 320, presentDaysPerCredit: 20 } }} />);
  expect(screen.getByText("1 day per 20 present days")).toBeInTheDocument();
  expect(screen.getByText("Period limit reached")).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "15");
});
