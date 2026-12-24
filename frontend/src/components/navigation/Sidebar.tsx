import { useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";

import { useAuth } from "../../hooks/useAuth";
import {
  getDefaultRoute,
  getNavigationGroups,
} from "../../config/navigation";

import type { NavigationIcon } from "../../config/navigation";

import ConfirmDialog from "../common/ConfirmDialog";

interface SidebarProps {
  collapsed?: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
  mobile?: boolean;
  className?: string;
}

type IconName =
  | NavigationIcon
  | "logo"
  | "cube"
  | "queue"
  | "bell"
  | "team"
  | "profile"
  | "collapse"
  | "expand"
  | "logout";

const icons: Record<IconName, ReactNode> = {
  logo: (
    <>
      <path d="M3 2v7a4 4 0 0 0 8 0V2" />
      <path d="M7 2v20" />
      <path d="M21 2v20" />
      <path d="M21 2c-4 0-6 4-6 8v3h6" />
    </>
  ),

  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),

  floor: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M10 9v12M15 3v6" />
    </>
  ),

  cube: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="M3 8v9l9 5 9-5V8M12 13v9" />
    </>
  ),

  camera: (
    <>
      <rect x="2" y="5" width="14" height="14" rx="3" />
      <path d="m16 10 6-4v12l-6-4" />
    </>
  ),

  spatial: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="M3 8v9l9 5 9-5V8M12 13v9" />
    </>
  ),

  waiter: (
    <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 21v-3a6 6 0 0 1 12 0v3" />
      <path d="M17 4a3 3 0 0 1 0 6M18 13a5 5 0 0 1 3 5v3" />
    </>
  ),

  queue: (
    <>
      <circle cx="5" cy="5" r="2" />
      <circle cx="5" cy="12" r="2" />
      <circle cx="5" cy="19" r="2" />
      <path d="M11 5h10M11 12h10M11 19h10" />
    </>
  ),

  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </>
  ),

  notifications: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </>
  ),

  analytics: (
    <path d="M3 3v18h18M7 16v-5M12 16V7M17 16V4" />
  ),

  team: (
    <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 20v-3a6 6 0 0 1 12 0v3" />
      <path d="M18 8v6M15 11h6" />
    </>
  ),

  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m9 3-1 3-3 1-2 4 2 3 1 3 4 3 3-2 3 1 4-3-1-4 2-3-3-4-3 1-2-3Z" />
    </>
  ),

  profile: (
    <>
      <circle cx="12" cy="7" r="4" />
      <path d="M4 21v-2a8 8 0 0 1 16 0v2" />
    </>
  ),

  activity: (
    <path d="M3 12h4l3-7 4 14 3-7h4" />
  ),

  security: (
    <>
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),

  collapse: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M16 9l-3 3 3 3" />
    </>
  ),

  expand: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M13 9l3 3-3 3" />
    </>
  ),

  logout: (
    <>
      <path d="M10 17l5-5-5-5M15 12H3" />
      <path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" />
    </>
  ),
};

const routeIcons: Record<string, IconName> = {
  "/spatial": "cube",
  "/queue": "queue",
  "/notifications": "bell",
  "/team": "team",
  "/profile": "profile",
};

const accountPaths = new Set([
  "/profile",
  "/account/activity",
  "/account/security",
]);

function SidebarIcon({
  name,
  className = "h-5 w-5",
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      className={`shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icons[name] ?? icons.dashboard}
    </svg>
  );
}

function getInitials(username: string) {
  return (
    username
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join("")
      .toUpperCase() || "U"
  );
}

export function Sidebar({
  collapsed,
  onToggle,
  onNavigate,
  mobile = false,
  className = "",
}: SidebarProps) {
  const { user, logout, authEnabled } = useAuth();
  const navigate = useNavigate();

  const [localCollapsed, setLocalCollapsed] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const isCollapsed = !mobile && (collapsed ?? localCollapsed);

  const groups = getNavigationGroups(user?.role)
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          !accountPaths.has(item.path.replace(/\/+$/, "") || "/")
      ),
    }))
    .filter((group) => group.items.length > 0);

  const username = user?.username?.trim() || "User";

  const roleLabel =
    user?.role === "manager"
      ? "Restaurant Manager"
      : user?.role === "waiter"
        ? "Waiter"
        : user?.role ?? "";

  const toggleLabel = isCollapsed
    ? "Expand sidebar"
    : "Collapse sidebar";

  function toggleSidebar() {
    if (mobile) return;

    if (onToggle) {
      onToggle();
      return;
    }

    setLocalCollapsed((previous) => !previous);
  }

  async function handleLogout() {
    await logout();

    setConfirmLogout(false);
    onNavigate?.();

    navigate("/login", { replace: true });
  }

  return (
    <>
      <aside
        aria-label="Application sidebar"
        className={`!m-0 !flex h-full min-h-0 min-w-0 shrink-0
          !flex-col overflow-hidden !border-0 !border-r
          !border-solid !border-neutral-200 !bg-white !p-0
          transition-[width] duration-200
          motion-reduce:transition-none ${
            mobile
              ? "!w-full !border-r-0"
              : isCollapsed
                ? "!w-[68px]"
                : "!w-[244px]"
          } ${className}`}
      >
        <div
          className={`flex shrink-0 items-center gap-3 px-3 py-4 ${
            isCollapsed
              ? "flex-col justify-center"
              : "justify-between"
          }`}
        >
          <NavLink
            to={getDefaultRoute(user?.role)}
            onClick={onNavigate}
            aria-label="TableSense home"
            className="!m-0 !flex min-w-0 items-center gap-2.5 !p-0 !text-heading !no-underline"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-500 text-white">
              <SidebarIcon name="logo" />
            </div>

            {!isCollapsed && (
              <span className="min-w-0 truncate text-lg font-bold tracking-tight">
                TableSense
              </span>
            )}
          </NavLink>

          {!mobile && (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={toggleLabel}
              aria-expanded={!isCollapsed}
              title={toggleLabel}
              className="!m-0 !flex !h-9 !w-9 shrink-0 items-center justify-center !rounded-lg !border-0 !bg-transparent !p-0 !text-muted !shadow-none transition-colors hover:!bg-neutral-100 hover:!text-heading focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none"
            >
              <SidebarIcon
                name={isCollapsed ? "expand" : "collapse"}
              />
            </button>
          )}
        </div>

        <nav
          aria-label="Main navigation"
          className="!m-0 !flex min-h-0 min-w-0 flex-1 !flex-col !items-stretch !justify-start !gap-5 overflow-y-auto overflow-x-hidden overscroll-contain !p-2.5 [scrollbar-width:thin]"
        >
          {groups.map((group, index) => (
            <div
              key={group.id}
              className="flex w-full min-w-0 shrink-0 flex-col gap-1"
            >
              {isCollapsed ? (
                index > 0 && (
                  <div
                    aria-hidden="true"
                    className="mx-2 mb-2 h-px bg-neutral-200"
                  />
                )
              ) : (
                <p className="!mb-1 !mt-0 break-words px-3 text-[10px] font-semibold uppercase tracking-widest text-muted">
                  {group.title}
                </p>
              )}

              {group.items.map((item) => (
                <NavLink
                  key={item.id}
                  to={item.path}
                  end={item.exact ?? item.path === "/"}
                  onClick={onNavigate}
                  aria-label={item.label}
                  title={isCollapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    `!m-0 !flex min-h-[44px] w-full min-w-0
                    shrink-0 items-center gap-3 !rounded-lg
                    !px-3 !py-2 text-sm font-medium
                    !no-underline transition-colors
                    focus-visible:outline focus-visible:outline-2
                    focus-visible:outline-brand-500
                    motion-reduce:transition-none ${
                      isCollapsed
                        ? "!justify-center"
                        : "!justify-start"
                    } ${
                      isActive
                        ? "!bg-brand-50 !text-brand-600"
                        : "!bg-transparent !text-muted hover:!bg-neutral-100 hover:!text-heading"
                    }`
                  }
                >
                  <SidebarIcon
                    name={routeIcons[item.path] ?? item.icon}
                    className="h-5 w-5"
                  />

                  {!isCollapsed && (
                    <span className="min-w-0 break-words leading-snug">
                      {item.label}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {mobile && user && (
          <div className="shrink-0 border-t border-neutral-200 p-3">
            <NavLink
              to="/profile"
              onClick={onNavigate}
              aria-label="My profile"
              className="!m-0 flex min-w-0 items-center gap-3 rounded-lg !p-2 !no-underline transition-colors hover:bg-neutral-100 motion-reduce:transition-none"
            >
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700"
              >
                {getInitials(username)}
              </div>

              <div className="min-w-0 flex-1">
                <p
                  title={username}
                  className="!m-0 truncate text-sm font-semibold text-heading"
                >
                  {username}
                </p>

                <p className="!mb-0 !mt-1 truncate text-xs text-muted">
                  {roleLabel}
                </p>
              </div>
            </NavLink>

            {authEnabled && (
              <button
                type="button"
                onClick={() => setConfirmLogout(true)}
                className="!m-0 !mt-2 !flex min-h-[44px] !w-full items-center gap-3 !rounded-lg !border-0 !bg-transparent !px-3 !py-2 text-left text-sm font-medium !text-red-600 !shadow-none transition-colors hover:!bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 motion-reduce:transition-none"
              >
                <SidebarIcon name="logout" />
                <span>Sign out</span>
              </button>
            )}
          </div>
        )}
      </aside>

      {mobile && user && authEnabled && (
        <ConfirmDialog
          open={confirmLogout}
          title="Sign out?"
          message="Are you sure you want to sign out of your account?"
          confirmText="Sign out"
          cancelText="Cancel"
          variant="danger"
          onConfirm={handleLogout}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
    </>
  );
}

export default Sidebar;
export type { SidebarProps };