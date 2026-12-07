import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  authService,
  type LoginInput,
  type RegisterInput,
} from "@/services/auth.service";
import { useAuthStore } from "@/stores/auth-store";
import { getAccessToken } from "@/lib/api";

export function useCurrentUser() {
  const { setUser, token } = useAuthStore();
  const currentToken = token || getAccessToken();

  return useQuery({
    queryKey: ["auth", "me"],
    queryFn: async () => {
      const response = await authService.getMe();
      const user = (response as any)?.data || response;
      if (user) {
        setUser(user);
      }
      return user;
    },
    enabled: !!currentToken,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}

export function useLogin() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { setAuth } = useAuthStore();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (data: LoginInput) => authService.login(data),
    onSuccess: (response: any) => {
      const payload = response?.data || response;
      const user = payload?.user;
      const token = payload?.accessToken || payload?.token;
      const refreshToken = payload?.refreshToken;

      if (user && token) {
        setAuth(user, token, refreshToken);
        queryClient.setQueryData(["auth", "me"], user);
        toast.success(
          t("auth.loginSuccess", { defaultValue: "Logged in successfully!" }),
        );
        // Navigates directly to your App.tsx dashboard path:
        navigate("/app/dashboard", { replace: true });
      } else {
        toast.error(
          t("auth.loginError", {
            defaultValue: "Invalid login response from server",
          }),
        );
      }
    },
    onError: (error: any) => {
      const message =
        error?.response?.data?.message ||
        t("auth.loginError", {
          defaultValue: "Failed to login. Please check your credentials.",
        });
      toast.error(message);
    },
  });
}

export function useRegister() {
  const navigate = useNavigate();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: (data: RegisterInput) => authService.register(data),
    onSuccess: () => {
      toast.success(
        t("auth.registerSuccess", {
          defaultValue: "Registration successful! Please login.",
        }),
      );
      navigate("/login", { replace: true });
    },
    onError: (error: any) => {
      const message =
        error?.response?.data?.message ||
        t("auth.registerError", {
          defaultValue: "Registration failed. Please try again.",
        });
      toast.error(message);
    },
  });
}

export function useLogout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { logout } = useAuthStore();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: () => authService.logout(),
    onSettled: () => {
      logout();
      queryClient.clear();
      toast.success(
        t("auth.logoutSuccess", { defaultValue: "Logged out successfully" }),
      );
      navigate("/login", { replace: true });
    },
  });
}
