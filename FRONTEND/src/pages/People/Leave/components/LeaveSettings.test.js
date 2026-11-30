import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import LeaveSettingsButton, { LeaveSettingsDialog, standardDraft } from "./LeaveSettings";
import { getLeaveSettingsCapability, getLeaveSettings, getLeaveSettingsEmployees, saveLeaveSettings } from "../../../../services/leaveService";
jest.mock("../../../../services/leaveService", () => ({ getLeaveSettingsCapability: jest.fn(), getLeaveSettings: jest.fn(), getLeaveSettingsEmployees: jest.fn(), saveLeaveSettings: jest.fn(), getLeaveErrorMessage: error => error.message }));
const standard = { startsOn: "2026-10-01", endsOn: "2027-09-30", minimumServiceMonths: 6, allocations: { casual: 7, sick: 8 }, elRules: { nonEsi: { presentDays: 20, creditDays: 1, maximum: 15 }, esi: { presentDays: 20, creditDays: 0.5, maximum: 7.5 } }, excludeSundays: true };
const config = { policyType: "STANDARD", standard, revision: 1 };
beforeEach(() => {
  getLeaveSettingsCapability.mockResolvedValue({ canManage: false }); getLeaveSettings.mockResolvedValue(config);
  getLeaveSettingsEmployees.mockResolvedValue([
    { _id: "1", fullName: "ESI Employee", employeeCode: "SE1", designation: "Operator", esiEnabled: true, eligible: true, planGroup: "ESI" },
    { _id: "2", fullName: "Non ESI Employee", employeeCode: "SE2", designation: "HOD", esiEnabled: false, eligible: true, planGroup: "NON_ESI" },
    { _id: "3", fullName: "Unconfigured Employee", employeeCode: "SE3", designation: "Trainee", esiEnabled: null, eligible: true, planGroup: "UNASSIGNED" },
  ]);
});
const load = async () => { render(<LeaveSettingsDialog onClose={() => {}} />); return screen.findByRole("spinbutton", { name: "Casual leave (CL)" }); };
const reviewChange = async () => { const input = await load(); fireEvent.change(input, { target: { value: "9" } }); fireEvent.click(screen.getByRole("button", { name: "Review changes" })); };
test("header settings action is available only to authorized users", async () => {
  const { unmount } = render(<LeaveSettingsButton />); await waitFor(() => expect(getLeaveSettingsCapability).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: /Settings/ })).not.toBeInTheDocument(); unmount();
  getLeaveSettingsCapability.mockResolvedValue({ canManage: true }); render(<LeaveSettingsButton />);
  fireEvent.click(await screen.findByRole("button", { name: /Settings/ })); expect(await screen.findByRole("dialog", { name: "Leave settings" })).toBeInTheDocument();
});
test("HR reviews shared CL SL and group-specific EL before any API mutation", async () => {
  saveLeaveSettings.mockImplementation(async input => ({ ...input, revision: 2 })); await reviewChange();
  expect(screen.getByText("Casual leave · everyone")).toBeInTheDocument();
  expect(screen.getByText("20 present days = 0.5 EL · Limit 7.5 days")).toBeInTheDocument();
  expect(saveLeaveSettings).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "Save & activate" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Leave policy saved.");
  expect(saveLeaveSettings).toHaveBeenCalledWith({ policyType: "STANDARD", standard: { ...standard, allocations: { casual: 9, sick: 8 } }, revision: 1 });
  expect(screen.getByRole("button", { name: "Review changes" })).toBeDisabled();
});
test("employee ESI filters do not change common CL and SL, including unknown ESI", async () => {
  await load(); fireEvent.click(screen.getByRole("button", { name: "Employees" })); await screen.findByText("Unconfigured Employee");
  const row = screen.getByText("Unconfigured Employee").closest("tr");
  expect(within(row).getByText("7")).toBeInTheDocument(); expect(within(row).getByText("8")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("ESI status"), { target: { value: "ESI" } }); expect(screen.queryByText("Non ESI Employee")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("ESI status"), { target: { value: "NON_ESI" } }); expect(screen.getByText("Non ESI Employee")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "SE9" } }); expect(screen.getByText("No employees match your filters.")).toBeInTheDocument();
});
test("failed save preserves values and lets HR return to editing", async () => {
  saveLeaveSettings.mockRejectedValue(new Error("Settings changed. Reload and try again.")); await reviewChange();
  fireEvent.click(screen.getByRole("button", { name: "Save & activate" })); expect(await screen.findByRole("alert")).toHaveTextContent("Settings changed");
  fireEvent.click(screen.getByRole("button", { name: "Back to edit" })); expect(screen.getByRole("spinbutton", { name: "Casual leave (CL)" })).toHaveValue(9);
});
test("employee search Enter never activates a changed policy", async () => {
  const input = await load(); fireEvent.change(input, { target: { value: "9" } }); fireEvent.click(screen.getByRole("button", { name: "Employees" }));
  await screen.findByText("ESI Employee"); fireEvent.submit(screen.getByRole("searchbox").closest("form")); expect(saveLeaveSettings).not.toHaveBeenCalled();
});
test("copying EL rules leaves common CL SL untouched", async () => {
  await load(); fireEvent.click(screen.getByRole("button", { name: "Use the Non-ESI rule for ESI too" }));
  expect(screen.getByRole("spinbutton", { name: "ESI EL earned" })).toHaveValue(1);
  expect(screen.getByRole("spinbutton", { name: "ESI Maximum EL" })).toHaveValue(15);
  expect(screen.getByRole("spinbutton", { name: "Casual leave (CL)" })).toHaveValue(7);
});
test("older conflicting CL values require an explicit common amount", () => {
  const draft = standardDraft({ standard: { allocations: { esi: { casual: 7, sick: 8 }, nonEsi: { casual: 9, sick: 8 } }, elPresentDays: 20, elMaximum: 15 } });
  expect(draft.allocations).toEqual({ casual: "", sick: 8 }); expect(draft.elRules.esi.maximum).toBe(15);
});
test("unsaved changes can be kept without a browser confirmation", async () => {
  const input = await load(); fireEvent.change(input, { target: { value: "9" } }); fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Discard unsaved changes?"); fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument(); expect(input).toHaveValue(9);
});
