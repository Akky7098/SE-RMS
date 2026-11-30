import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import PayrollPage from "./PayrollPage";
import * as api from "../../../services/payrollService";
import { getDepartments } from "../../../services/departmentService";
import { getActiveOffices } from "../../../services/manpowerService";
import { getEmployees } from "../../../services/employeeService";
jest.mock("../../../services/payrollService", () => ({ getPayrollRuns: jest.fn(), getPayrollPolicies: jest.fn(), getPayrollRun: jest.fn(), getPayrollRegister: jest.fn(), getEmployeePayroll: jest.fn(), reviewEmployeePayroll: jest.fn(), createPayrollAdjustment: jest.fn() }));
jest.mock("../../../services/departmentService", () => ({ getDepartments: jest.fn() }));
jest.mock("../../../services/manpowerService", () => ({ getActiveOffices: jest.fn() }));
jest.mock("../../../services/employeeService", () => ({ getEmployees: jest.fn() }));
jest.mock("./components/EmployeePayrollDrawer", () => ({ __esModule: true, default: ({ open, record, loading, onSaveReview, onAddAdjustment, notice }) => open ? <div data-testid="employee-drawer">{notice && <p role={notice.type === "error" ? "alert" : "status"}>{notice.message}</p>}<span>{loading ? "Loading detail" : "Loaded detail"}</span><button onClick={() => onSaveReview({ approvedOvertimeMinutes: 0, remarks: "Checked" })}>Save test review</button><button onClick={() => onAddAdjustment(record)}>Open test adjustment</button></div> : null }));
const employeeId = "111111111111111111111111";
const row = { _id: "payroll-record-id", employeeId, employeeSnapshot: { employeeName: "Example Employee", departmentId: "dept1" }, money: {}, exceptions: [] };
const run = { _id: "run-id", payrollMonth: "2026-10", status: "GENERATED", totals: {}, employeeCount: 1 };
beforeEach(() => {
  jest.clearAllMocks();
  api.getPayrollRuns.mockResolvedValue([run]); api.getPayrollRun.mockResolvedValue(run);
  api.getPayrollPolicies.mockResolvedValue([]);
  api.getPayrollRegister.mockResolvedValue({ items: [row], total: 1, pages: 1 });
  api.getEmployeePayroll.mockResolvedValue(row); api.reviewEmployeePayroll.mockResolvedValue(row);
  getDepartments.mockResolvedValue([{ _id: "dept1", name: "Custom Department" }]);
  getActiveOffices.mockResolvedValue([]); getEmployees.mockResolvedValue([]);
});

test("desktop drilldown and review use payroll-record ID, not run ID or employee ID", async () => {
  render(<PayrollPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Open Example Employee payroll" }));
  await screen.findByText("Loaded detail");
  expect(api.getEmployeePayroll).toHaveBeenCalledWith("payroll-record-id");
  fireEvent.click(screen.getByRole("button", { name: "Save test review" }));
  await waitFor(() => expect(api.reviewEmployeePayroll).toHaveBeenCalledWith("payroll-record-id", { approvedOvertimeMinutes: 0, remarks: "Checked" }));
  fireEvent.click(screen.getByRole("button", { name: "Open test adjustment" }));
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "100" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Bonus" } });
  api.createPayrollAdjustment.mockResolvedValue({ _id: "adj1" });
  fireEvent.click(screen.getByRole("button", { name: "Save Draft Adjustment" }));
  await waitFor(() => expect(api.createPayrollAdjustment).toHaveBeenCalledWith(expect.objectContaining({ employeeId, amount: 100 })));
});

test("office API failure does not remove API-loaded departments", async () => {
  getActiveOffices.mockRejectedValue(new Error("Office service unavailable"));
  render(<PayrollPage />);
  await screen.findByRole("option", { name: "Custom Department (1)" });
  expect(getDepartments).toHaveBeenCalled();
  expect(screen.getByLabelText("Filter by department")).not.toBeDisabled();
});


test("employee review feedback stays in the open drilldown", async () => {
  const view = render(<PayrollPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Open Example Employee payroll" }));
  await screen.findByText("Loaded detail");
  fireEvent.click(screen.getByRole("button", { name: "Save test review" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Payroll review saved");
  expect(screen.getByTestId("employee-drawer")).toContainElement(screen.getByRole("status"));
  expect(view.container.querySelector(".se-payroll-alert")).toBeNull();
});

test("review rejection is scoped to the drilldown rather than the background page", async () => {
  api.reviewEmployeePayroll.mockRejectedValueOnce(new Error("Payroll is locked"));
  const view = render(<PayrollPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Open Example Employee payroll" }));
  await screen.findByText("Loaded detail");
  fireEvent.click(screen.getByRole("button", { name: "Save test review" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Payroll is locked");
  expect(screen.getByTestId("employee-drawer")).toContainElement(screen.getByRole("alert"));
  expect(view.container.querySelector(".se-payroll-alert")).toBeNull();
});
