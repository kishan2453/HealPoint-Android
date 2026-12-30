import axios from "axios";

const getBaseURL = () => {
  const envUrl = import.meta.env?.VITE_API_URL;
  if (envUrl) {
    return envUrl.replace(/\/api\/v1\/?$/, "");
  }
  if (typeof window !== "undefined") {
    const isHosted =
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1";
    if (isHosted) {
      return "https://heal-point-backend.vercel.app";
    }
  }
  return "";
};

const api = axios.create({ baseURL: getBaseURL() });

function isJwtExpired(token) {
  try {
    const parts = String(token || "").replace(/^Bearer\s+/i, "").split(".");
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64));
    if (payload && typeof payload.exp === "number") {
      return payload.exp < Date.now() / 1000;
    }
    return false;
  } catch {
    return false;
  }
}

api.interceptors.request.use((config) => {
  try {
    const data = JSON.parse(localStorage.getItem("hospitalAdminApp") || "null");
    if (data?.token) {
      config.headers.Authorization = `Bearer ${data.token}`;
    }
  } catch {
    // ignore storage read errors
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      try {
        const data = JSON.parse(localStorage.getItem("hospitalAdminApp") || "null");
        const token = data?.token;
        const msg = String(error?.response?.data?.message || "");
        if (!token || isJwtExpired(token) || /expired|invalid|unauthorized/i.test(msg)) {
          localStorage.removeItem("hospitalAdminApp");
          sessionStorage.removeItem("hospitalAdminApp");
          if (
            typeof window !== "undefined" &&
            !window.location.pathname.startsWith("/login")
          ) {
            window.location.href = "/login";
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    return Promise.reject(error);
  },
);

export default api;
