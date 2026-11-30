import axios from "axios";

import { API_BASE_URL, appUrl } from "../config/urls";

const api = axios.create({
  baseURL: API_BASE_URL,

  withCredentials: true,

  headers: {
    "Content-Type":
      "application/json",
  },
});

/* =========================================================
   REQUEST INTERCEPTOR
========================================================= */

api.interceptors.request.use(
  (config) => {
    try {
      const accessToken =
        localStorage.getItem(
          "se_rms_access_token"
        );

      if (accessToken) {
        config.headers.Authorization =
          `Bearer ${accessToken}`;
      }
    } catch (error) {
      console.error(
        "Token read failed:",
        error
      );
    }

    return config;
  },
  (error) =>
    Promise.reject(error)
);

/* =========================================================
   RESPONSE / REFRESH TOKEN HANDLING
========================================================= */

let refreshPromise = null;

const refreshSession = async (rejectedToken) => {
  if (!refreshPromise) {
    const perform = async () => {
      // Another tab may already have renewed this same browser session.
      const current = localStorage.getItem('se_rms_access_token');
      if (current && current !== rejectedToken) return current;
      const response = await axios.post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true });
      const token = response?.data?.data?.accessToken;
      if (!token) throw new Error('Refresh response did not contain access token');
      localStorage.setItem('se_rms_access_token', token);
      return token;
    };
    const task = typeof navigator !== 'undefined' && navigator.locks?.request
      ? navigator.locks.request('se-rms-session-refresh', perform)
      : perform();
    refreshPromise = task.finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
};

api.interceptors.response.use(
  (response) => response,

  async (error) => {
    const originalRequest =
      error?.config;

    if (
      error?.response?.status ===
        401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes(
        "/auth/login"
      ) &&
      !originalRequest.url?.includes(
        "/auth/google"
      ) &&
      !originalRequest.url?.includes(
        "/auth/refresh"
      )
    ) {
      originalRequest._retry =
        true;

      try {
        const newToken =
          await refreshSession(String(originalRequest.headers?.Authorization || '').replace(/^Bearer /, ''));

        originalRequest.headers =
          originalRequest.headers ||
          {};

        originalRequest.headers.Authorization =
          `Bearer ${newToken}`;

        return api(
          originalRequest
        );
      } catch (
        refreshError
      ) {
        // A temporary network/server failure does not invalidate the session.
        if (refreshError?.response?.status !== 401) {
          return Promise.reject(refreshError);
        }

        localStorage.removeItem(
          "se_rms_access_token"
        );

        localStorage.removeItem(
          "se_rms_user"
        );

        localStorage.removeItem(
          "se_rms_access"
        );

        localStorage.removeItem(
          "se_rms_logged_in"
        );

        if (
          window.location.pathname !==
          appUrl("login")
        ) {
          window.location.href =
            appUrl("login");
        }

        return Promise.reject(
          refreshError
        );
      }
    }

    return Promise.reject(
      error
    );
  }
);

export default api;
