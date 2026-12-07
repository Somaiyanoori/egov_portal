import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "@/stores/auth-store";
import { useCurrentUser } from "@/hooks/use-auth";
import { getAccessToken } from "@/lib/api";
import type { Role } from "@/types";

interface ProtectedRouteProps {
  children?: React.ReactNode;
  allowedRoles?: Role[];
}

export function ProtectedRoute({
  children,
  allowedRoles,
}: ProtectedRouteProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const {
    user: storeUser,
    token: storeToken,
    isLoading: isHydrating,
  } = useAuthStore();
  const savedToken = getAccessToken();
  const effectiveToken = storeToken || savedToken;

  const { data: fetchedUser, isLoading: isFetchingUser } = useCurrentUser();

  // 1. Show loading state if hydrating or user is being fetched
  if (effectiveToken && (isHydrating || (isFetchingUser && !storeUser))) {
    return (
      <div
        className="min-h-screen flex items-center justify-center bg-[color:var(--background)]"
        aria-busy="true"
        aria-live="polite"
      >
        <div className="text-center space-y-4">
          <Loader2 className="h-9 w-9 animate-spin text-[color:var(--primary)] mx-auto" />
          <p className="text-sm font-medium text-[color:var(--muted-foreground)]">
            {t("common.loading", { defaultValue: "Loading session..." })}
          </p>
        </div>
      </div>
    );
  }

  // 2. If no token exists, redirect to login
  if (!effectiveToken) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  const currentUser = fetchedUser || storeUser;

  // 3. If token exists but user is not resolved
  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // 4. Role Authorization check
  if (
    allowedRoles &&
    allowedRoles.length > 0 &&
    !allowedRoles.includes(currentUser.role)
  ) {
    return <Navigate to="/unauthorized" replace />;
  }

  return children ? <>{children}</> : <Outlet />;
}
