import { api, TOKEN_KEYS } from "@/lib/api";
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

export const authService = {
  login: async (data: LoginInput) => {
    const res = await api.post<LoginResponse>("/auth/login", data);
    const payload = res.data;

    if (payload && typeof window !== "undefined") {
      if (payload.accessToken) {
        localStorage.setItem(TOKEN_KEYS.ACCESS, payload.accessToken);
      }
      if (payload.refreshToken) {
        localStorage.setItem(TOKEN_KEYS.REFRESH, payload.refreshToken);
      }
    }

    return res;
  },

  register: (data: RegisterInput) => api.post<User>("/auth/register", data),

  logout: async () => {
    try {
      const refreshToken =
        typeof window !== "undefined"
          ? localStorage.getItem(TOKEN_KEYS.REFRESH)
          : null;

      return await api.post(
        "/auth/logout",
        refreshToken ? { refreshToken } : {},
      );
    } finally {
      if (typeof window !== "undefined") {
        localStorage.removeItem(TOKEN_KEYS.ACCESS);
        localStorage.removeItem(TOKEN_KEYS.REFRESH);
        localStorage.removeItem("egov-auth");
      }
    }
  },

  refresh: (refreshToken?: string) => {
    const token =
      refreshToken ||
      (typeof window !== "undefined"
        ? localStorage.getItem(TOKEN_KEYS.REFRESH)
        : null);

    return api.post<RefreshResponse>(
      "/auth/refresh",
      token ? { refreshToken: token } : {},
    );
  },

  getMe: () => api.get<User>("/auth/me"),

  forgotPassword: (email: string) =>
    api.post("/auth/forgot-password", { email }),

  resetPassword: (data: {
    token: string;
    password: string;
    confirmPassword: string;
  }) => api.post("/auth/reset-password", data),

  changePassword: (data: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => api.post("/auth/change-password", data),

  getSessions: () => api.get("/auth/sessions"),

  revokeSession: (id: string) => api.delete(`/auth/sessions/${id}`),

  logoutAll: async () => {
    try {
      return await api.post("/auth/logout-all");
    } finally {
      if (typeof window !== "undefined") {
        localStorage.removeItem(TOKEN_KEYS.ACCESS);
        localStorage.removeItem(TOKEN_KEYS.REFRESH);
        localStorage.removeItem("egov-auth");
      }
    }
  },
};
