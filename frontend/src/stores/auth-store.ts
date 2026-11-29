import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { User } from "@/types";

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  setUser: (user: User | null) => void;
  setAuth: (
    user: User | null,
    accessToken?: string | null,
    refreshToken?: string | null,
  ) => void;
  setTokens: (accessToken: string | null, refreshToken?: string | null) => void;
  setLoading: (loading: boolean) => void;
  logout: () => void;
}

const REFRESH_TOKEN_STORAGE_KEY = "egov_refresh_token";

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      isLoading: true,
      accessToken: null,
      refreshToken: null,

      setUser: (user) =>
        set({
          user,
          isAuthenticated: !!user,
          isLoading: false,
        }),

      setAuth: (user, accessToken = null, refreshToken = null) => {
        if (refreshToken && typeof window !== "undefined") {
          localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
        }
        set({
          user,
          isAuthenticated: !!user,
          accessToken,
          refreshToken,
          isLoading: false,
        });
      },

      setTokens: (accessToken, refreshToken = null) => {
        if (refreshToken && typeof window !== "undefined") {
          localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
        }
        set((state) => ({
          accessToken,
          refreshToken: refreshToken ?? state.refreshToken,
        }));
      },

      setLoading: (isLoading) => set({ isLoading }),

      logout: () => {
        if (typeof window !== "undefined") {
          localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
        }
        set({
          user: null,
          isAuthenticated: false,
          accessToken: null,
          refreshToken: null,
          isLoading: false,
        });
      },
    }),
    {
      name: "egov-auth",
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
      }),
      onRehydrateStorage: () => (state) => {
        // Hydration completed: remove default loading state
        state?.setLoading(false);
      },
    },
  ),
);
