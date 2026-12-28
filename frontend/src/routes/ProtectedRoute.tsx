import type { ReactNode } from "react";
import {
  Navigate,
  Outlet,
  useLocation,
} from "react-router-dom";

import { useAuth } from "../hooks/useAuth";
import SessionRedirect from "./SessionRedirect";
import PageLoader from "../components/common/PageLoader";

interface ProtectedRouteProps {
  children?: ReactNode;
}

function ProtectedRoute({
  children,
}: ProtectedRouteProps) {
  const { user, ready, notice } = useAuth();
  const location = useLocation();

  if (!ready) {
    return <PageLoader />;
  }

  if (!user) {
    return (
      <SessionRedirect
        to="/login"
        state={notice === "signed-out" || notice === "local-only" ? null : {
          from: { pathname: location.pathname, search: location.search, hash: location.hash },
        }}
      />
    );
  }

  if (
    user.role !== "manager" &&
    user.role !== "waiter"
  ) {
    return (
      <Navigate
        to="/unauthorized"
        replace
      />
    );
  }

  return <>{children ?? <Outlet />}</>;
}

export default ProtectedRoute;
export { ProtectedRoute };
export type { ProtectedRouteProps };