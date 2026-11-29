import axios from "axios";
import type {
  AxiosError,
  AxiosInstance,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from "axios";
import { env } from "./env";

export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  errors?: unknown;
  meta?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

const REFRESH_TOKEN_STORAGE_KEY = "egov_refresh_token";

class ApiClient {
  private instance: AxiosInstance;
  private isRefreshing = false;
  private refreshSubscribers: Array<(error?: unknown) => void> = [];

  constructor() {
    this.instance = axios.create({
      baseURL: env.API_BASE,
      withCredentials: true,
      timeout: 30000,
    });

    this.setupInterceptors();
  }

  private setupInterceptors() {
    // Request interceptor
    this.instance.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        // Add request ID for tracing
        const requestId =
          typeof crypto !== "undefined" &&
          typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

        config.headers.set("X-Request-Id", requestId);

        // Do not force Content-Type header if body is FormData
        if (config.data instanceof FormData) {
          config.headers.delete("Content-Type");
        } else if (!config.headers.get("Content-Type")) {
          config.headers.set("Content-Type", "application/json");
        }

        return config;
      },
      (error) => Promise.reject(error),
    );

    // Response interceptor
    this.instance.interceptors.response.use(
      (response) => {
        // If login or refresh response returned a refreshToken, cache it for fallback
        const payload = response.data?.data || response.data;
        if (payload?.refreshToken && typeof window !== "undefined") {
          localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, payload.refreshToken);
        }
        return response;
      },
      async (error: AxiosError<ApiResponse>) => {
        const originalRequest = error.config as InternalAxiosRequestConfig & {
          _retry?: boolean;
        };

        // Handle 401 - attempt token refresh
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
              this.refreshSubscribers.push((err) => {
                if (err) {
                  reject(err);
                } else {
                  resolve(this.instance(originalRequest));
                }
              });
            });
          }

          originalRequest._retry = true;
          this.isRefreshing = true;

          try {
            // Retrieve fallback refresh token for cross-domain / incognito environments
            const fallbackToken =
              typeof window !== "undefined"
                ? localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY)
                : null;

            const refreshResponse = await this.instance.post<{
              success?: boolean;
              data?: { accessToken?: string; refreshToken?: string };
              accessToken?: string;
              refreshToken?: string;
            }>(
              "/auth/refresh",
              fallbackToken ? { refreshToken: fallbackToken } : {},
            );

            const newRefreshToken =
              refreshResponse.data?.data?.refreshToken ||
              refreshResponse.data?.refreshToken;

            if (newRefreshToken && typeof window !== "undefined") {
              localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, newRefreshToken);
            }

            // Retry all queued requests
            this.refreshSubscribers.forEach((callback) => callback());
            this.refreshSubscribers = [];

            return this.instance(originalRequest);
          } catch (refreshError) {
            // Reject all queued requests
            this.refreshSubscribers.forEach((callback) =>
              callback(refreshError),
            );
            this.refreshSubscribers = [];

            if (typeof window !== "undefined") {
              localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
              localStorage.removeItem("egov-auth");

              if (!window.location.pathname.includes("/login")) {
                window.location.href = "/login";
              }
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

  // Generic methods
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

  // Get raw axios instance
  getInstance(): AxiosInstance {
    return this.instance;
  }
}

export const api = new ApiClient();
