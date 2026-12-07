import axios from "axios";
import type {
  AxiosError,
  AxiosInstance,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from "axios";
import { env } from "./env";
import type { PaginationMeta } from "@/types";

export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  errors?: unknown;
  meta?: PaginationMeta;
}

export const TOKEN_KEYS = {
  ACCESS: "egov_access_token",
  REFRESH: "egov_refresh_token",
  AUTH_STORAGE: "egov-auth",
} as const;

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEYS.ACCESS);
}

export function setAccessToken(token: string): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(TOKEN_KEYS.ACCESS, token);
  }
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEYS.REFRESH);
}

export function setRefreshToken(token: string): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(TOKEN_KEYS.REFRESH, token);
  }
}

export function clearAuthTokens(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(TOKEN_KEYS.ACCESS);
    localStorage.removeItem(TOKEN_KEYS.REFRESH);
    localStorage.removeItem(TOKEN_KEYS.AUTH_STORAGE);
  }
}

class ApiClient {
  private instance: AxiosInstance;
  private isRefreshing = false;
  private refreshSubscribers: Array<(token?: string, error?: unknown) => void> =
    [];

  constructor() {
    this.instance = axios.create({
      baseURL: env.API_BASE,
      withCredentials: true,
      timeout: 30000,
    });
    this.setupInterceptors();
  }

  private setupInterceptors() {
    // 1. Request Interceptor: Attach Bearer Token & Request ID
    this.instance.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        const requestId =
          typeof crypto !== "undefined" &&
          typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

        config.headers.set("X-Request-Id", requestId);

        const accessToken = getAccessToken();
        if (accessToken && !config.headers.get("Authorization")) {
          config.headers.set("Authorization", `Bearer ${accessToken}`);
        }

        if (config.data instanceof FormData) {
          config.headers.delete("Content-Type");
        } else if (!config.headers.get("Content-Type")) {
          config.headers.set("Content-Type", "application/json");
        }

        return config;
      },
      (error) => Promise.reject(error),
    );

    // 2. Response Interceptor: Capture Tokens on Auth Routes & Queue 401 Refresh
    this.instance.interceptors.response.use(
      (response) => {
        const requestUrl = response.config.url || "";
        const isAuthRoute =
          requestUrl.includes("/auth/login") ||
          requestUrl.includes("/auth/register") ||
          requestUrl.includes("/auth/refresh");

        if (isAuthRoute) {
          const payload =
            (
              response.data as {
                data?: { accessToken?: string; refreshToken?: string };
              }
            )?.data ||
            (response.data as { accessToken?: string; refreshToken?: string });

          if (payload?.accessToken) {
            setAccessToken(payload.accessToken);
          }
          if (payload?.refreshToken) {
            setRefreshToken(payload.refreshToken);
          }
        }

        return response;
      },
      async (error: AxiosError<ApiResponse>) => {
        const originalRequest = error.config as InternalAxiosRequestConfig & {
          _retry?: boolean;
        };

        if (
          error.response?.status === 401 &&
          originalRequest &&
          !originalRequest._retry &&
          !originalRequest.url?.includes("/auth/login") &&
          !originalRequest.url?.includes("/auth/refresh") &&
          !originalRequest.url?.includes("/auth/register")
        ) {
          if (this.isRefreshing) {
            return new Promise((resolve, reject) => {
              this.refreshSubscribers.push((newToken, err) => {
                if (err) {
                  reject(err);
                } else if (newToken) {
                  originalRequest.headers.set(
                    "Authorization",
                    `Bearer ${newToken}`,
                  );
                  resolve(this.instance(originalRequest));
                }
              });
            });
          }

          originalRequest._retry = true;
          this.isRefreshing = true;

          try {
            const fallbackRefreshToken = getRefreshToken();

            const refreshRes = await axios.post<{
              success?: boolean;
              data?: { accessToken?: string; refreshToken?: string };
              accessToken?: string;
              refreshToken?: string;
            }>(
              `${env.API_BASE}/auth/refresh`,
              fallbackRefreshToken
                ? { refreshToken: fallbackRefreshToken }
                : {},
              { withCredentials: true },
            );

            const responseData = refreshRes.data?.data || refreshRes.data;
            const newAccessToken = responseData?.accessToken;
            const newRefreshToken = responseData?.refreshToken;

            if (newAccessToken) {
              setAccessToken(newAccessToken);
            }
            if (newRefreshToken) {
              setRefreshToken(newRefreshToken);
            }

            this.refreshSubscribers.forEach((cb) => cb(newAccessToken, null));
            this.refreshSubscribers = [];

            if (newAccessToken) {
              originalRequest.headers.set(
                "Authorization",
                `Bearer ${newAccessToken}`,
              );
            }

            return this.instance(originalRequest);
          } catch (refreshError) {
            this.refreshSubscribers.forEach((cb) =>
              cb(undefined, refreshError),
            );
            this.refreshSubscribers = [];

            clearAuthTokens();
            if (
              typeof window !== "undefined" &&
              !window.location.pathname.includes("/login")
            ) {
              window.location.href = "/login";
            }

            return Promise.reject(refreshError);
          } finally {
            this.isRefreshing = false;
          }
        }

        return Promise.reject(error);
      },
    );
  }

  async get<T>(
    url: string,
    params?: Record<string, unknown>,
  ): Promise<ApiResponse<T>> {
    const { data } = await this.instance.get<ApiResponse<T>>(url, { params });
    return data;
  }

  async post<T>(
    url: string,
    body?: unknown,
    config?: AxiosRequestConfig,
  ): Promise<ApiResponse<T>> {
    const { data } = await this.instance.post<ApiResponse<T>>(
      url,
      body,
      config,
    );
    return data;
  }

  async put<T>(
    url: string,
    body?: unknown,
    config?: AxiosRequestConfig,
  ): Promise<ApiResponse<T>> {
    const { data } = await this.instance.put<ApiResponse<T>>(url, body, config);
    return data;
  }

  async patch<T>(
    url: string,
    body?: unknown,
    config?: AxiosRequestConfig,
  ): Promise<ApiResponse<T>> {
    const { data } = await this.instance.patch<ApiResponse<T>>(
      url,
      body,
      config,
    );
    return data;
  }

  async delete<T>(
    url: string,
    config?: AxiosRequestConfig,
  ): Promise<ApiResponse<T>> {
    const { data } = await this.instance.delete<ApiResponse<T>>(url, config);
    return data;
  }

  getInstance(): AxiosInstance {
    return this.instance;
  }
}

export const api = new ApiClient();
