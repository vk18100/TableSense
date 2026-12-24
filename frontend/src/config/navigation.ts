import type { UserRole } from "../types";

export type NavigationIcon =
  | "dashboard"
  | "floor"
  | "camera"
  | "spatial"
  | "waiter"
  | "queue"
  | "notifications"
  | "analytics"
  | "team"
  | "settings"
  | "profile"
  | "activity"
  | "security";

export interface NavigationItem {
  id: string;
  label: string;
  path: string;
  icon: NavigationIcon;
  roles: UserRole[];
  exact?: boolean;
}

export interface NavigationGroup {
  id: string;
  title: string;
  items: NavigationItem[];
}

export const navigationGroups: NavigationGroup[] = [
  {
    id: "workspace",
    title: "Workspace",
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        path: "/",
        icon: "dashboard",
        roles: ["manager"],
        exact: true,
      },
      {
        id: "live-floor",
        label: "Live Floor",
        path: "/floor",
        icon: "floor",
        roles: ["manager"],
      },
      {
        id: "cameras",
        label: "Cameras",
        path: "/cameras",
        icon: "camera",
        roles: ["manager"],
      },
      {
        id: "spatial",
        label: "Spatial Intelligence",
        path: "/spatial",
        icon: "spatial",
        roles: ["manager"],
      },
      {
        id: "waiter",
        label: "Waiter Dashboard",
        path: "/waiter",
        icon: "waiter",
        roles: ["manager", "waiter"],
      },
      {
        id: "queue",
        label: "Waiting Queue",
        path: "/queue",
        icon: "queue",
        roles: ["manager"],
      },
      {
        id: "notifications",
        label: "Notifications",
        path: "/notifications",
        icon: "notifications",
        roles: ["manager"],
      },
    ],
  },

  {
    id: "management",
    title: "Management",
    items: [
      {
        id: "analytics",
        label: "Analytics",
        path: "/analytics",
        icon: "analytics",
        roles: ["manager"],
      },
      {
        id: "team",
        label: "Team Management",
        path: "/team",
        icon: "team",
        roles: ["manager"],
      },
      {
        id: "settings",
        label: "Settings",
        path: "/settings",
        icon: "settings",
        roles: ["manager"],
      },
    ],
  },

  {
    id: "account",
    title: "Account",
    items: [
      {
        id: "profile",
        label: "My Profile",
        path: "/profile",
        icon: "profile",
        roles: ["manager", "waiter"],
      },
      {
        id: "account-activity",
        label: "Account Activity",
        path: "/account/activity",
        icon: "activity",
        roles: ["manager", "waiter"],
      },
      {
        id: "account-security",
        label: "Security",
        path: "/account/security",
        icon: "security",
        roles: ["manager", "waiter"],
      },
    ],
  },
];

export const NAVIGATION_GROUPS = navigationGroups;

function normalizePath(pathname: string): string {
  const path = pathname
    .split(/[?#]/)[0]
    .replace(/\/+$/, "");

  return path || "/";
}

export function getNavigationGroups(
  role?: UserRole | null
): NavigationGroup[] {
  if (!role) return [];

  return navigationGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        item.roles.includes(role)
      ),
    }))
    .filter((group) => group.items.length > 0);
}

export function getNavigationItems(
  role?: UserRole | null
): NavigationItem[] {
  return getNavigationGroups(role).flatMap(
    (group) => group.items
  );
}

export function getDefaultRoute(
  role?: UserRole | null
): string {
  switch (role) {
    case "manager":
      return "/";

    case "waiter":
      return "/waiter";

    default:
      return "/login";
  }
}

export function getNavigationItem(
  pathname: string,
  role?: UserRole | null
): NavigationItem | undefined {
  const currentPath = normalizePath(pathname);

  const items = getNavigationItems(role);

  const exactMatch = items.find(
    (item) => normalizePath(item.path) === currentPath
  );

  if (exactMatch) {
    return exactMatch;
  }

  // Prefer the most specific route when nested paths overlap.
  return items
    .filter((item) => {
      const itemPath = normalizePath(item.path);

      if (item.exact || itemPath === "/") {
        return false;
      }

      return currentPath.startsWith(`${itemPath}/`);
    })
    .sort(
      (first, second) =>
        second.path.length - first.path.length
    )[0];
}

export default navigationGroups;