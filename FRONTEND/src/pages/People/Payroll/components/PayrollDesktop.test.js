import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import PayrollRegister from "./PayrollRegister";
import PayrollAdjustmentModal from "./PayrollAdjustmentModal";
import SalaryStructureModal from "./SalaryStructureModal";
import EmployeePayrollDrawer from "./EmployeePayrollDrawer";
import PayrollRunDetail from "./PayrollRunDetail";
import { getEmployeeSalaryHistory } from "../../../../services/payrollService";
jest.mock("../../../../services/payrollService", () => ({ getEmployeeSalaryHistory: jest.fn() }));
const employeeId = "111111111111111111111111";
const employee = { _id: employeeId, fullName: "Test Employee", salaryStructureId: "salary1" };
const record = { _id: "payroll-record", employeeId: { _id: employeeId }, employeeSnapshot: { employeeName: "Test Employee", departmentId: "custom1" }, money: {}, exceptions: [] };
const policies = [{ _id: "policy1", name: "Standard policy" }];
const salary = { _id: "salary1", status: "ACTIVE", effectiveFrom: "2026-01-01T00:00:00Z", policyId: { _id: "policy1" },
  earnings: [{ code: "BASIC", amount: 20000, taxable: false }, { code: "HRA", amount: 8000 }, { code: "SPECIAL", amount: 2000 }],
  fixedDeductions: [{ code: "RECOVERY", amount: 100 }], statutory: { esiEnabled: true, esiAmount: 225 },
  overtime: { eligible: true, calculationType: "SALARY_DERIVED", hourlyRate: 80, multiplier: 2 },
};
beforeEach(() => { jest.clearAllMocks(); getEmployeeSalaryHistory.mockResolvedValue([salary]); });

test("register filters custom API departments with search and supports clearing", () => {
  render(<PayrollRegister records={[record, { ...record, _id: "second", employeeSnapshot: { employeeName: "Another Person", departmentId: "custom2" } }]} departments={[{ _id: "custom1", name: "Laser Finishing" }, { _id: "custom2", name: "Tool Room" }]} />);
  expect(screen.getByRole("option", { name: "Laser Finishing (1)" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Filter by department"), { target: { value: "custom1" } });
  expect(screen.getByRole("button", { name: "Open Test Employee payroll" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open Another Person payroll" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Search payroll employees"), { target: { value: "No match" } });
  expect(screen.getByText("No employees match the current search or filter.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters ×" }));
  expect(screen.getByRole("button", { name: "Open Another Person payroll" })).toBeInTheDocument();
});

test("adjustment submits a scalar employee reference, saves draft, then explicitly approves", async () => {
  const submit = jest.fn().mockResolvedValue({ _id: "adjustment1" });
  const approve = jest.fn();
  render(<PayrollAdjustmentModal open employee={record} payrollMonth="2026-10" onSubmit={submit} onApprove={approve} />);
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5000.50" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: " Appreciation " } });
  fireEvent.click(screen.getByRole("button", { name: "Save Draft Adjustment" }));
  await screen.findByText("Draft adjustment saved");
  expect(submit).toHaveBeenCalledWith({ employeeId, payrollMonth: "2026-10", type: "BONUS", amount: 5000.5, reason: "Appreciation" });
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Approve Adjustment" }));
  await waitFor(() => expect(approve).toHaveBeenCalledWith("adjustment1"));
});

test("adjustment errors stay in the dialog with entered values", async () => {
  render(<PayrollAdjustmentModal open employee={record} payrollMonth="2026-10" onSubmit={jest.fn().mockRejectedValue(new Error("Could not save adjustment"))} />);
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "500" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Bonus" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Draft Adjustment" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save adjustment");
  expect(screen.getByLabelText("Amount")).toHaveValue(500);
});

test("salary automatically loads the selected record and preserves unseen configuration", async () => {
  const submit = jest.fn();
  render(<SalaryStructureModal open employee={employee} policies={policies} onSubmit={submit} />);
  await waitFor(() => expect(screen.getByLabelText("Basic Salary")).toHaveValue(20000));
  expect(getEmployeeSalaryHistory).toHaveBeenCalledWith(employeeId);
  expect(screen.getByLabelText("HRA")).toHaveValue(8000);
  expect(screen.getByLabelText("Effective From")).toHaveValue("2026-01-01");
  fireEvent.change(screen.getByLabelText("Basic Salary"), { target: { value: "21000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Draft Revision" }));
  await waitFor(() => expect(submit).toHaveBeenCalled());
  const payload = submit.mock.calls[0][0].payload;
  expect(payload.monthlyGross).toBe(31000);
  expect(payload.statutory).toEqual(salary.statutory);
  expect(payload.fixedDeductions).toEqual(salary.fixedDeductions);
  expect(payload.earnings).toEqual(expect.arrayContaining([{ code: "SPECIAL", amount: 2000 }, expect.objectContaining({ code: "BASIC", amount: 21000, taxable: false })]));
  expect(payload.overtime).toMatchObject({ multiplier: 2, calculationType: "SALARY_DERIVED" });
});

test("salary fetch failures prevent accidental blank salary submission", async () => {
  getEmployeeSalaryHistory.mockRejectedValue(new Error("Service unavailable"));
  const submit = jest.fn();
  render(<SalaryStructureModal open employee={employee} policies={policies} onSubmit={submit} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Service unavailable");
  expect(screen.getByRole("button", { name: "Create Draft Structure" })).toBeDisabled();
  expect(submit).not.toHaveBeenCalled();
});

test("active run displays totals from the API totals object", () => {
  render(<PayrollRunDetail run={{ status: "GENERATED", totals: { grossEarnings: 30000, totalDeductions: 1800, netPay: 28200 } }} />);
  expect(screen.getByText("₹30,000")).toBeInTheDocument();
  expect(screen.getByText("₹1,800")).toBeInTheDocument();
  expect(screen.getByText("₹28,200")).toBeInTheDocument();
});

test("optional payroll visual previews", async () => {
  if (!process.env.PAYROLL_PREVIEW_DIR) return;
  const fs = require("fs"), path = require("path");
  const css = fs.readFileSync(path.join(__dirname, "../Payroll.css"), "utf8");
  const save = (name, body) => {
    fs.mkdirSync(process.env.PAYROLL_PREVIEW_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.PAYROLL_PREVIEW_DIR, `${name}.html`), `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui,sans-serif}${css}</style></head><body><main class="se-payroll-page">${body}</main></body></html>`);
  };
  const view = render(<SalaryStructureModal open employee={employee} policies={policies} onSubmit={jest.fn()} onClose={jest.fn()} />);
  await waitFor(() => expect(screen.getByLabelText("Basic Salary")).toHaveValue(20000));
  view.container.querySelectorAll("input").forEach(input => { input.setAttribute("value", input.value); if (input.checked) input.setAttribute("checked", ""); });
  view.container.querySelectorAll("select").forEach(select => [...select.options].forEach(option => option.selected && option.setAttribute("selected", "")));
  save("salary", view.container.innerHTML);
  view.unmount();
  const register = render(<PayrollRegister departments={[{ _id: "custom1", name: "Laser Finishing" }, { _id: "custom2", name: "Tool Room" }]} records={[{ ...record, money: { grossEarnings: 30000, totalDeductions: 1800, netPay: 28200 }, attendanceSnapshot: { payableDays: 25, presentDays: 25, lopDays: 6 } }]} />);
  save("register", register.container.innerHTML);
});


test("designation choices follow the selected department and combine with its filter", () => {
  const rows = [
    { ...record, employeeSnapshot: { employeeName: "Supervisor One", departmentId: "custom1", designation: "Supervisor" } },
    { ...record, _id: "second", employeeSnapshot: { employeeName: "Engineer One", departmentId: "custom2", designation: "Engineer" } },
  ];
  render(<PayrollRegister records={rows} departments={[{ _id: "custom1", name: "Production" }, { _id: "custom2", name: "Engineering" }]} />);
  fireEvent.change(screen.getByLabelText("Filter by designation"), { target: { value: "Engineer" } });
  expect(screen.getByRole("button", { name: "Open Engineer One payroll" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open Supervisor One payroll" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Filter by department"), { target: { value: "custom1" } });
  expect(screen.getByLabelText("Filter by designation")).toHaveValue("");
  expect(screen.queryByRole("option", { name: "Engineer" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open Supervisor One payroll" })).toBeInTheDocument();
});

test("drilldown shows local notifications and unsaved changes", () => {
  const dismiss = jest.fn();
  render(<EmployeePayrollDrawer open record={record} notice={{ type: "success", message: "Review saved for this employee." }} onDismissNotice={dismiss} />);
  expect(screen.getByRole("dialog", { name: "Employee payroll details" })).toContainElement(screen.getByRole("status"));
  fireEvent.change(screen.getByLabelText("HR Review Note"), { target: { value: "Checked overtime" } });
  expect(screen.getByText(/Unsaved changes/)).toBeInTheDocument();
  dismiss.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss payroll notification" }));
  expect(dismiss).toHaveBeenCalledTimes(1);
});

test("optional readable drilldown preview", () => {
  if (!process.env.PAYROLL_PREVIEW_DIR) return;
  const fs = require("fs"), path = require("path");
  const { container } = render(<EmployeePayrollDrawer open record={{ ...record,
    employeeSnapshot: { ...record.employeeSnapshot, employeeCode: "SE1001", designation: "Production Supervisor" },
    salarySnapshot: salary, attendanceSnapshot: { payableDays: 25, presentDays: 25, lopDays: 6, detectedOvertimeMinutes: 120 },
    money: { grossEarnings: 30000, totalDeductions: 1800, netPay: 28200, earnings: salary.earnings, deductions: [{ code: "PF", name: "Provident Fund", amount: 1800 }] },
  }} notice={{ type: "success", message: "Payroll review saved. This employee’s calculation and run totals have been updated." }} />);
  const css = fs.readFileSync(path.join(__dirname, "../Payroll.css"), "utf8");
  fs.mkdirSync(process.env.PAYROLL_PREVIEW_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.PAYROLL_PREVIEW_DIR, "drawer.html"), `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui,sans-serif}${css}</style></head><body><main class="se-payroll-page">${container.innerHTML}</main></body></html>`);
});


test("drilldown displays salary snapshot components including uppercase and custom codes", () => {
  render(<EmployeePayrollDrawer open record={{ ...record, salarySnapshot: salary }} />);
  expect(screen.getByText("₹20,000")).toBeInTheDocument();
  expect(screen.getByText("₹8,000")).toBeInTheDocument();
  expect(screen.getByText("₹2,000")).toBeInTheDocument();
});
