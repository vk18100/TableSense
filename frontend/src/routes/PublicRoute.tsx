import type { ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../hooks/useAuth";
import { getDefaultRoute, getNavigationItems } from "../config/navigation";
import SessionRedirect from "./SessionRedirect";
import PageLoader from "../components/common/PageLoader";

interface PublicRouteProps {
  children?: ReactNode;
}

function PublicRoute({ children }: PublicRouteProps) {
  const { user, ready } = useAuth();

  const { state } = useLocation();
  if (!ready) return <PageLoader />;

  if (user) {
    // Only return to a known page that this role can open.
    const from = state?.from;
    const page = getNavigationItems(user.role, user.is_super_admin).find(item => item.path === from?.pathname);
    const destination = page ? {
      pathname: page.path,
      search: typeof from.search === "string" && from.search.startsWith("?") ? from.search : "",
      hash: typeof from.hash === "string" && from.hash.startsWith("#") ? from.hash : "",
    } : getDefaultRoute(user.role);
    return <SessionRedirect to={destination} />;
  }

  return <>{children ?? <Outlet />}</>;
}

export default PublicRoute;
export { PublicRoute };
export type { PublicRouteProps };