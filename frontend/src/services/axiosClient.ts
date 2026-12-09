import axios, {
  type AxiosError,
  type AxiosRequestConfig,
  type AxiosResponse,
  CanceledError,
  type InternalAxiosRequestConfig,
} from "axios";

const TOKEN_KEY = "token";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/* ---------- helpers for cookie handling (web) ---------- */
const getCookie = (name: string): string | null => {
  try {
    if (typeof document === "undefined" || !document.cookie) return null;
    const parts = document.cookie.split(";");
    for (const part of parts) {
      const [rawKey, ...rest] = part.trim().split("=");
      if (rawKey === name) {
        return decodeURIComponent(rest.join("="));
      }
    }
    return null;
  } catch {
    return null;
  }
};

const setCookie = (
  name: string,
  value: string,
  maxAgeSeconds = COOKIE_MAX_AGE_SECONDS
) => {
  try {
    if (typeof document === "undefined") return;
    const cookieStr = `${encodeURIComponent(name)}=${encodeURIComponent(
      value
    )}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
    // If you need secure cookies in production, append `; Secure` when on https
    const isSecure =
      typeof window !== "undefined" && window.location?.protocol === "https:";
    document.cookie = isSecure ? cookieStr + "; Secure" : cookieStr;
  } catch {
    // ignore
  }
};

const deleteCookie = (name: string) => {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${encodeURIComponent(
      name
    )}=; Path=/; Max-Age=0; SameSite=Lax`;
  } catch {
    // ignore
  }
};

/* ---------- cross-platform token getters/setters ---------- */
export const getAuthToken = async (): Promise<string | null> => {
  try {
    const cookieToken = getCookie(TOKEN_KEY);
    if (cookieToken) return cookieToken;

    // fallback (some environments may still use localStorage)
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(TOKEN_KEY) || null;
    }
    return null;
  } catch {
    return null;
  }
};

export const setAuthToken = async (token: string | null): Promise<void> => {
  try {
    if (token) {
      setCookie(TOKEN_KEY, token);
      // also set localStorage as a safe fallback (optional)
      if (typeof localStorage !== "undefined")
        localStorage.setItem(TOKEN_KEY, token);
    } else {
      deleteCookie(TOKEN_KEY);
      if (typeof localStorage !== "undefined")
        localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore
  }
  return;
};

// native

/* ---------- remaining original code (unchanged except getAuthToken usage) ---------- */
const resolveBaseUrl = () => {
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  return envUrl || "/";
};

const axiosInstance = axios.create({
  baseURL: resolveBaseUrl(),
  withCredentials: true,
});

let isHandlingUnauthorized = false;

// Request interceptor: add auth and client header (async to read secure storage)
axiosInstance.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const token = await getAuthToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: central handlers for 401/402/etc and preserve full error.response
axiosInstance.interceptors.response.use(
  (response) => response,
  (error: AxiosError | CanceledError<unknown>) => {
const handle401Error = () => {
      if (isHandlingUnauthorized) return;
      isHandlingUnauthorized = true;

      // Clear auth state so route guards don't treat stale localStorage as
      // logged-in. Only two keys exist: the token (cleared via setAuthToken,
      // which also drops the cookie mirror) and the user object.
      setAuthToken(null);
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.removeItem("user");
        }
      } catch {
        // ignore
      }

      // Hard redirect to public landing once unauthorized is confirmed.
      if (typeof window !== "undefined" && window.location.pathname !== "/home") {
        window.location.href = "/home";
      }
    };
    const handle402Error = () => {
      // e.g. payment required flow
    };

    if (axios.isAxiosError(error)) {
      if (error.response) {
        const status = error.response.status;
        if (status === 401) handle401Error();
        if (status === 402) handle402Error();
      }
      return Promise.reject(error);
    }

    if (axios.isCancel(error)) {
      const axiosError = error as AxiosError;
      if (axiosError.response) {
        const status = axiosError.response.status;
        if (status === 401) handle401Error();
        if (status === 402) handle402Error();
      }
      return Promise.reject(error);
    }

    return Promise.reject(error);
  }
);

// Exported mutator function that Orval expects to call.
// It returns the success body on 2xx, and throws the full axios error (with response) on non-2xx.
export const axiosClient = async <T>(
  config: AxiosRequestConfig
): Promise<T> => {
  try {
    const response: AxiosResponse<T> = await axiosInstance.request<T>(config);
    return response.data;
  } catch (err) {
    // Normalize and rethrow so Orval's generator / client sees the error object (with .response)
    if (axios.isAxiosError(err) && err.response) {
      // throw the axios error itself so caller can inspect err.response.status / err.response.data
      throw err;
    }
    // Non-Axios errors
    throw err;
  }
};

export default axiosInstance;
