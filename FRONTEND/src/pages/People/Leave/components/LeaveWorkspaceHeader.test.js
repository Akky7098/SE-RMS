import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import LeaveWorkspaceHeader from "./LeaveWorkspaceHeader";
jest.mock("./LeaveSettings", () => ({ __esModule: true, default: () => <button>Settings</button> }));
test("compact header avoids legacy hero layout and keeps actions accessible", () => {
  const refresh = jest.fn(), apply = jest.fn();
  const { container } = render(<LeaveWorkspaceHeader year={2026} onRefresh={refresh} onApply={apply} />);
  expect(container.querySelector(".se-leave-v2-hero")).toBeNull();
  expect(screen.getByRole("heading", { name: "Leave Management", level: 1 })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" })); expect(refresh).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Apply leave" })); expect(apply).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
});
