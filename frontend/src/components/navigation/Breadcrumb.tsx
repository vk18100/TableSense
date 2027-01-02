import { Link, useLocation } from "react-router-dom";

import { useAuth } from "../../hooks/useAuth";
import {
  getNavigationItem,
  getDefaultRoute,
} from "../../config/navigation";

interface BreadcrumbProps {
  className?: string;
}

const errorPageLabels: Record<string, string> = {
  "/unauthorized": "Access Denied",
  "/server-error": "Server Error",
};

export function Breadcrumb({ className = "" }: BreadcrumbProps) {
  const { user } = useAuth();
  const { pathname } = useLocation();

  const currentPath = pathname.replace(/\/+$/, "") || "/";
  const homePath = getDefaultRoute(user?.role);
  const normalizedHomePath = homePath.replace(/\/+$/, "") || "/";

  const currentPage = getNavigationItem(currentPath, user?.role, user?.is_super_admin);
  const homePage = getNavigationItem(normalizedHomePath, user?.role);

  const isHome = currentPath === normalizedHomePath;
  const homeLabel = homePage?.label ?? "Home";

  const pageLabel =
    currentPage?.label ??
    errorPageLabels[currentPath] ??
    "Page Not Found";

  return (
    <nav
      aria-label="Breadcrumb"
      className={`w-full min-w-0 ${className}`}
    >
      <ol className="m-0 flex min-w-0 list-none flex-wrap items-center gap-x-2 gap-y-1 p-0 text-xs sm:text-sm">
        <li className="min-w-0">
          {isHome ? (
            <span
              aria-current="page"
              className="flex items-center gap-2 font-medium text-heading"
            >
              <HomeIcon />

              <span className="min-w-0 break-words">
                {currentPage?.label ?? homeLabel}
              </span>
            </span>
          ) : (
            <Link
              to={homePath}
              className="inline-flex items-center gap-2 rounded-md text-muted no-underline transition-colors hover:text-brand-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none"
            >
              <HomeIcon />
              <span>{homeLabel}</span>
            </Link>
          )}
        </li>

        {!isHome && (
          <>
            <li
              aria-hidden="true"
              className="flex shrink-0 items-center text-neutral-400"
            >
              <ChevronIcon />
            </li>

            <li className="min-w-0 max-w-full">
              <span
                aria-current="page"
                className="break-words font-medium text-heading"
              >
                {pageLabel}
              </span>
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}

function HomeIcon() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m3 10 9-7 9 7" />
      <path d="M5 9v12h14V9" />
      <path d="M9 21v-7h6v7" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

export default Breadcrumb;