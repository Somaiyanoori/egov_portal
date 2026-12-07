import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { User } from "@/types";
import {
  TOKEN_KEYS,
  getAccessToken,
  setAccessToken,
  setRefreshToken,
  clearAuthTokens,
} from "@/lib/api";

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  setAuth: (user: User, token: string, refreshToken?: string) => void;
  setUser: (user: User | null) => void;
  setToken: (token: string | null) => void;
  setLoading: (loading: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: typeof window !== "undefined" ? getAccessToken() : null,
      isAuthenticated:
        typeof window !== "undefined" ? !!getAccessToken() : false,
      isLoading: true,

      setAuth: (user: User, token: string, refreshToken?: string) => {
        if (token) {
          setAccessToken(token);
        }
        if (refreshToken) {
          setRefreshToken(refreshToken);
        }
        set({
          user,
          token,
          isAuthenticated: true,
          isLoading: false,
        });
      },

      setUser: (user: User | null) =>
        set((state) => ({
          user,
          isAuthenticated: !!user && !!state.token,
          isLoading: false,
        })),

      setToken: (token: string | null) => {
        if (token) {
          setAccessToken(token);
        }
        set((state) => ({
          token,
          isAuthenticated: !!state.user && !!token,
        }));
      },

      setLoading: (isLoading: boolean) => set({ isLoading }),

      logout: () => {
        clearAuthTokens();
        set({
          user: null,
          token: null,
          isAuthenticated: false,
          isLoading: false,
        });
      },
    }),
    {
      name: "egov-auth",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        user: state.user,
        token: state.token,
        isAuthenticated: state.isAuthenticated,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          const storedToken = getAccessToken();
          if (storedToken && !state.token) {
            state.token = storedToken;
          }
          state.isAuthenticated = !!state.token && !!state.user;
          state.isLoading = false;
        }
      },
    },
  ),
);
