import axios from "axios";
import api from "./api";

jest.mock("axios", () => {
  const client = jest.fn();
  client.interceptors = {
    request: { use: jest.fn() },
    response: { use: jest.fn() },
  };
  return { create: jest.fn(() => client), post: jest.fn() };
});
const handleError = axios.create.mock.results[0].value.interceptors.response.use.mock.calls[0][1];
const expiredRequest = () => ({ response: { status: 401 }, config: { url: "/users/me", headers: {} } });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("se_rms_access_token", "expired");
  localStorage.setItem("se_rms_logged_in", "true");
  axios.post.mockReset();
  api.mockReset();
});

test.each([undefined, 429, 500, 503])("preserves session when refresh fails with %s", async status => {
  const failure = { response: status ? { status } : undefined };
  axios.post.mockRejectedValue(failure);
  await expect(handleError(expiredRequest())).rejects.toBe(failure);
  expect(localStorage.getItem("se_rms_access_token")).toBe("expired");
  expect(localStorage.getItem("se_rms_logged_in")).toBe("true");
});

test("parallel expired requests share one refresh and retry with the new token", async () => {
  axios.post.mockResolvedValue({ data: { data: { accessToken: "renewed" } } });
  api.mockResolvedValue({ data: "ok" });
  await Promise.all([handleError(expiredRequest()), handleError(expiredRequest())]);
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem("se_rms_access_token")).toBe("renewed");
  expect(api.mock.calls[0][0].headers.Authorization).toBe("Bearer renewed");
});

test("invalid login credentials do not trigger refresh", async () => {
  const error = { response: { status: 401 }, config: { url: "/auth/login" } };
  await expect(handleError(error)).rejects.toBe(error);
  expect(axios.post).not.toHaveBeenCalled();
});
