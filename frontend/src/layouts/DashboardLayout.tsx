import { Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";

import ConfirmDialog from "../components/common/ConfirmDialog";
import PageLoader from "../components/common/PageLoader";
import Sidebar from "../components/navigation/Sidebar";
import MobileNav from "../components/navigation/MobileNav";
import Navbar, { LogoutIcon } from "../components/navigation/Navbar";
import Breadcrumb from "../components/navigation/Breadcrumb";
import ProfileMenu from "../components/navigation/ProfileMenu";

import { useAuth } from "../hooks/useAuth";
import { useLive } from "../live";

export interface DashboardLayoutProps {
  children?: ReactNode;
  notificationCount?: number;
  onNotificationsClick?: () => void;
}

interface NotificationAlert {
  id: number;
  type: string;
  level: "info" | "warning" | "critical";
  table_id: string;
  message: string;
  ts: string;
  resolved: boolean;
}

const SIDEBAR_STORAGE_KEY =
  "tablesense.sidebar.collapsed";

const severityStyles = {
  critical: {
    background: "bg-red-50",
    text: "text-red-600",
    dot: "bg-red-500",
  },
  warning: {
    background: "bg-amber-50",
    text: "text-amber-600",
    dot: "bg-amber-500",
  },
  info: {
    background: "bg-blue-50",
    text: "text-blue-600",
    dot: "bg-blue-500",
  },
};


// Sidebar preference

function getSavedSidebarPreference() {
  try {
    return (
      localStorage.getItem(SIDEBAR_STORAGE_KEY) ===
      "true"
    );
  } catch {
    return false;
  }
}


// Notification formatting

function formatAlertType(type: string) {
  const formatted = type
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();

  if (!formatted) {
    return "Restaurant alert";
  }

  return (
    formatted.charAt(0).toUpperCase() +
    formatted.slice(1)
  );
}

function formatAlertTimestamp(timestamp: string) {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return "Time unavailable";
  }

  return date.toLocaleString("en-IN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}


// Individual restaurant notification

function NotificationItem({
  alert,
}: {
  alert: NotificationAlert;
}) {
  const severity =
    severityStyles[alert.level] ?? severityStyles.info;

  return (
    <article className="flex items-start gap-3 border-b border-neutral-100 p-4 transition hover:bg-neutral-50 last:border-b-0">
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${severity.background} ${severity.text}`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-5 w-5"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16h.01" />
        </svg>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-neutral-900">
            {formatAlertType(alert.type)}
          </h3>

          <span
            className={`inline-flex items-center gap-1 text-[10px] font-semibold capitalize ${severity.text}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${severity.dot}`}
            />

            {alert.level}
          </span>
        </div>

        <p className="mt-1 break-words text-xs leading-relaxed text-neutral-600">
          {alert.message}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
          {alert.table_id && (
            <span className="font-medium">
              {alert.table_id}
            </span>
          )}

          <span>
            {formatAlertTimestamp(alert.ts)}
          </span>
        </div>
      </div>
    </article>
  );
}


// Empty notification state

function EmptyNotifications() {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-500">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-7 w-7"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M10 21h4" />
        </svg>
      </div>

      <h3 className="text-sm font-semibold text-neutral-900">
        No active alerts received
      </h3>

      <p className="mt-2 max-w-xs text-xs leading-relaxed text-neutral-500">
        Restaurant notifications will appear here when
        alerts are received from the backend.
      </p>
    </div>
  );
}


// Notification preview uses the shared live provider.

interface NotificationPreviewProps {
  alerts: NotificationAlert[];
  connected: boolean;
  onClose: () => void;
}

function NotificationPreview({
  alerts,
  connected,
  onClose,
}: NotificationPreviewProps) {
  const visibleAlerts = [...alerts]
    .sort(
      (a, b) =>
        (Date.parse(b.ts) || 0) -
        (Date.parse(a.ts) || 0)
    )
    .slice(0, 6);

  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close notifications"
        onClick={onClose}
        className="fixed inset-0 z-40 cursor-default border-0 bg-transparent"
      />

      <section
        aria-label="Restaurant notifications"
        className="absolute right-3 top-full z-50 mt-2 w-[calc(100vw_-_24px)] max-w-[380px] overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xl sm:right-6"
      >
        <div className="flex items-center justify-between gap-3 border-b border-neutral-100 p-5">
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">
              Notifications
            </h2>

            <p className="mt-1 text-xs text-neutral-500">
              {alerts.length} active restaurant alerts
            </p>
          </div>

          <button
            type="button"
            aria-label="Close notifications"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500 transition hover:bg-neutral-200"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              aria-hidden="true"
              className="h-5 w-5"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {!connected && (
          <div
            role="status"
            className="bg-amber-50 px-4 py-3 text-xs text-amber-700"
          >
            Live connection unavailable. Showing the
            latest received alert data.
          </div>
        )}

        <div className="max-h-[min(420px,60dvh)] overflow-y-auto overscroll-contain">
          {visibleAlerts.length === 0 ? (
            <EmptyNotifications />
          ) : (
            visibleAlerts.map((alert) => (
              <NotificationItem
                key={alert.id}
                alert={alert}
              />
            ))
          )}
        </div>

        <footer className="border-t border-neutral-100 bg-neutral-50 px-4 py-3 text-center text-xs text-neutral-500">
          Showing {visibleAlerts.length} of{" "}
          {alerts.length} active alerts
        </footer>
      </section>
    </>
  );
}


// Main authenticated dashboard layout

export function DashboardLayout({
  children,
  notificationCount,
  onNotificationsClick,
}: DashboardLayoutProps) {
  const location = useLocation();

  const { user, logout } = useAuth();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const { alerts, tables, connected } = useLive();

  const [sidebarCollapsed, setSidebarCollapsed] =
    useState(getSavedSidebarPreference);

  const [mobileNavOpen, setMobileNavOpen] =
    useState(false);

  const [profileMenuOpen, setProfileMenuOpen] =
    useState(false);

  const [notificationsOpen, setNotificationsOpen] =
    useState(false);

  const activeAlerts = alerts.filter((alert) =>
    !alert.resolved && (user?.role === "manager" || (
      alert.role === "waiter" && tables.some(table =>
        table.table_id === alert.table_id && table.assigned_waiter === user?.username
      )
    ))
  );

  const displayedNotificationCount =
    notificationCount ?? activeAlerts.length;


  // Persist only the sidebar display preference.

  useEffect(() => {
    try {
      localStorage.setItem(
        SIDEBAR_STORAGE_KEY,
        String(sidebarCollapsed)
      );
    } catch {
      // Storage may be unavailable in some browsers.
    }
  }, [sidebarCollapsed]);


  // Close temporary menus when navigation changes.

  useEffect(() => {
    setMobileNavOpen(false);
    setProfileMenuOpen(false);
    setNotificationsOpen(false);
    setConfirmSignOut(false);
  }, [location.key]);


  // Keyboard dismissal for temporary menus.

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      setMobileNavOpen(false);
      setProfileMenuOpen(false);
      setNotificationsOpen(false);
    }

    window.addEventListener(
      "keydown",
      handleEscape
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleEscape
      );
    };
  }, []);


  // Navigation controls

  function requestSignOut() {
    setProfileMenuOpen(false);
    setNotificationsOpen(false);
    setMobileNavOpen(false);
    setConfirmSignOut(true);
  }

  function toggleSidebar() {
    setSidebarCollapsed((previous) => !previous);
  }

  function openMobileNavigation() {
    setProfileMenuOpen(false);
    setNotificationsOpen(false);
    setMobileNavOpen(true);
  }

  function closeMobileNavigation() {
    setMobileNavOpen(false);
  }

  function toggleProfileMenu() {
    setNotificationsOpen(false);
    setProfileMenuOpen((previous) => !previous);
  }

  function closeProfileMenu() {
    setProfileMenuOpen(false);
  }

  function closeNotifications() {
    setNotificationsOpen(false);
  }

  function handleNotificationsClick() {
    setProfileMenuOpen(false);

    if (onNotificationsClick) {
      setNotificationsOpen(false);
      onNotificationsClick();
      return;
    }

    setNotificationsOpen((previous) => !previous);
  }


  return (
    <div className="flex h-screen h-[100dvh] w-full overflow-hidden bg-[#f7f7f8] text-neutral-900">

      {/* Desktop sidebar */}

      <aside className="hidden h-full shrink-0 lg:block">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={toggleSidebar}
          className="h-full"
        />
      </aside>


      {/* Main application workspace */}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">

        {/* Persistent navbar */}

        <header className="relative z-30 shrink-0 border-b border-neutral-200 bg-white">
          <Navbar
            onSignOut={requestSignOut}
            notificationCount={
              displayedNotificationCount
            }
            onMenuClick={openMobileNavigation}
            onNotificationsClick={
              handleNotificationsClick
            }
            onProfileClick={toggleProfileMenu}
            className="w-full"
          />

          <ProfileMenu
            onSignOut={requestSignOut}
            open={profileMenuOpen}
            onClose={closeProfileMenu}
          />

          {notificationsOpen && (
            <NotificationPreview
              alerts={activeAlerts}
              connected={connected}
              onClose={closeNotifications}
            />
          )}
        </header>


        {/* Independently scrollable dashboard content */}

        <div
          id="dashboard-content"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
        >
          <div className="mx-auto flex min-h-full w-full max-w-[1920px] flex-col">

            <div className="px-4 pb-4 pt-5 sm:px-6 xl:px-8 xl:pt-6">
              <Breadcrumb />
            </div>


            {/* Active route */}

            <div className="min-w-0 flex-1 px-4 pb-6 sm:px-6 xl:px-8 xl:pb-8">
              <Suspense fallback={<PageLoader fullScreen={false} message="Opening workspace…" />}>
                {children ?? <Outlet />}
              </Suspense>
            </div>


            {/* Dashboard footer */}

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-4 text-xs text-neutral-500 sm:px-6 xl:px-8">
              <span>
                © {new Date().getFullYear()} TableSense
              </span>

              <div className="flex flex-wrap items-center gap-3">
                {user && (
                  <span className="capitalize">
                    {location.pathname === "/admin" ? "Platform administration" : user.role + " workspace"}
                  </span>
                )}

                <span
                  aria-hidden="true"
                  className="hidden h-1 w-1 rounded-full bg-neutral-300 sm:block"
                />

                <span>
                  Restaurant Intelligence
                </span>
              </div>
            </footer>
          </div>
        </div>
      </div>


      <ConfirmDialog
        open={confirmSignOut}
        icon={<LogoutIcon />}
        title="Sign out of TableSense?"
        message="You’ll be signed out in every tab of this browser. Your other devices will stay signed in."
        confirmText="Sign out"
        onConfirm={logout}
        onCancel={() => setConfirmSignOut(false)}
      />

      {/* Mobile navigation drawer */}

      {mobileNavOpen && (
        <MobileNav
          onSignOut={requestSignOut}
          open={mobileNavOpen}
          onClose={closeMobileNavigation}
        />
      )}
    </div>
  );
}

export default DashboardLayout;