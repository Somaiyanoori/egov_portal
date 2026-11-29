import { api } from "@/lib/api";
import type { User } from "@/types";

export interface LoginInput {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  nationalId?: string;
  dateOfBirth?: string;
  phone?: string;
}

export interface LoginResponse {
  user: User;
  accessToken: string;
  refreshToken?: string;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken?: string;
}

export interface ForgotPasswordInput {
  email: string;
}

export interface ResetPasswordInput {
  token: string;
  password: string;
  confirmPassword: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface UserSession {
  id: string;
  userId: string;
  ipAddress?: string;
  userAgent?: string;
  isCurrent?: boolean;
  createdAt: string;
  expiresAt: string;
}

const REFRESH_TOKEN_STORAGE_KEY = "egov_refresh_token";

export const authService = {
  /**
   * Logs in a user, stores refresh token fallback in localStorage for cross-domain/incognito support.
   */
  login: async (data: LoginInput) => {
    const response = await api.post<LoginResponse>("/auth/login", data);
    const payload =
      (response as { data?: LoginResponse })?.data ??
      (response as LoginResponse);

    if (payload?.refreshToken && typeof window !== "undefined") {
      localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, payload.refreshToken);
    }

    return response;
  },

  /**
   * Registers a new citizen account.
   */
  register: (data: RegisterInput) => api.post<User>("/auth/register", data),

  /**
   * Logs out the current session and purges local fallback tokens.
   */
  logout: async () => {
    try {
      return await api.post("/auth/logout");
    } finally {
      if (typeof window !== "undefined") {
        localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
      }
    }
  },

  /**
   * Requests a new access token.
   * Sends the stored fallback refresh token in the body if cookies are blocked by the browser.
   */
  refresh: async (refreshTokenOverride?: string) => {
    const token =
      refreshTokenOverride ||
      (typeof window !== "undefined"
        ? localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY)
        : null);

    const body = token ? { refreshToken: token } : {};
    const response = await api.post<RefreshResponse>("/auth/refresh", body);
    const payload =
      (response as { data?: RefreshResponse })?.data ??
      (response as RefreshResponse);

    if (payload?.refreshToken && typeof window !== "undefined") {
      localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, payload.refreshToken);
    }

    return response;
  },

  /**
   * Fetches the current authenticated user's profile.
   */
  getMe: () => api.get<User>("/auth/me"),

  /**
   * Sends a password reset link to the given email address.
   */
  forgotPassword: (email: string) =>
    api.post<{ message: string }>("/auth/forgot-password", { email }),

  /**
   * Resets the password using a valid reset token.
   */
  resetPassword: (data: ResetPasswordInput) =>
    api.post<{ message: string }>("/auth/reset-password", data),

  /**
   * Changes the password for the current authenticated user.
   */
  changePassword: (data: ChangePasswordInput) =>
    api.post<{ message: string }>("/auth/change-password", data),

  /**
   * Retrieves all active sessions for the current user.
   */
  getSessions: () => api.get<UserSession[]>("/auth/sessions"),

  /**
   * Revokes a specific active session by ID.
   */
  revokeSession: (id: string) =>
    api.delete<{ message: string }>(`/auth/sessions/${id}`),

  /**
   * Revokes all active sessions across all devices for this user.
   */
  logoutAll: async () => {
    try {
      return await api.post("/auth/logout-all");
    } finally {
      if (typeof window !== "undefined") {
        localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
      }
    }
  },
};
