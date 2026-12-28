import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_SERVER_URL || "http://localhost:8000",
  withCredentials: true,
});

let unauthorizedHandler = null;
let refreshPromise = null;

export const setUnauthorizedHandler = (fn) => {
  unauthorizedHandler = fn;
};

export const notifyUnauthorized = () => {
  if (typeof unauthorizedHandler === "function") {
    unauthorizedHandler();
  }
};

// Shared single-flight refresh helper usable by both Axios and native fetch SSE streams
export const refreshAuthSession = async () => {
  if (!refreshPromise) {
    refreshPromise = api.post("/api/auth/refresh").finally(() => {
      refreshPromise = null;
    });
  }
  await refreshPromise;
};

const SKIP_REFRESH_PATHS = [
  "/api/auth/login",
  "/api/auth/refresh",
  "/api/auth/logout",
];

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config;
    const status = error?.response?.status;
    const url = originalRequest?.url || "";

    const shouldSkip = SKIP_REFRESH_PATHS.some((p) => url.includes(p));

    if (status === 401 && originalRequest && !originalRequest._retry && !shouldSkip) {
      originalRequest._retry = true;

      try {
        await refreshAuthSession();
        return api(originalRequest);
      } catch (refreshError) {
        notifyUnauthorized();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export default api;
