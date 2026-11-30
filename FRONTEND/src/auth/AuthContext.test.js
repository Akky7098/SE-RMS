import React from "react";
import { render, screen } from "@testing-library/react";
import { AuthProvider, useAuth } from "./AuthContext";
import { getCurrentUser } from "../services/authService";
import { getMyAccess } from "../services/accessService";

jest.mock("../services/authService", () => ({
  getCurrentUser: jest.fn(), loginUser: jest.fn(), loginWithGoogle: jest.fn(), logoutUser: jest.fn(),
}));
jest.mock("../services/accessService", () => ({ getMyAccess: jest.fn() }));

function Status() {
  const { authLoading, user } = useAuth();
  return <span>{authLoading ? "loading" : user?.displayName || "signed out"}</span>;
}

beforeEach(() => {
  localStorage.clear();
  jest.resetAllMocks();
  localStorage.setItem("se_rms_access_token", "expired-token");
});

test("session restore retains a renewed token after fetching user data", async () => {
  getCurrentUser.mockImplementation(async () => {
    localStorage.setItem("se_rms_access_token", "renewed-token");
    return { data: { data: { user: { displayName: "Employee" } } } };
  });
  getMyAccess.mockResolvedValue({ data: { data: { modules: [] } } });
  render(<AuthProvider><Status /></AuthProvider>);
  await screen.findByText("Employee");
  expect(localStorage.getItem("se_rms_access_token")).toBe("renewed-token");
});

test.each([503, undefined])("restore retains credentials after a temporary failure (%s)", async status => {
  getCurrentUser.mockRejectedValue({ response: status ? { status } : undefined });
  getMyAccess.mockResolvedValue({ data: { data: {} } });
  render(<AuthProvider><Status /></AuthProvider>);
  await screen.findByText("signed out");
  expect(localStorage.getItem("se_rms_access_token")).toBe("expired-token");
});

test("rejected authentication during restore clears credentials", async () => {
  getCurrentUser.mockRejectedValue({ response: { status: 401 } });
  getMyAccess.mockResolvedValue({ data: { data: {} } });
  render(<AuthProvider><Status /></AuthProvider>);
  await screen.findByText("signed out");
  expect(localStorage.getItem("se_rms_access_token")).toBeNull();
});
