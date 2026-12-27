import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "../../hooks/useAuth";

interface ProfileMenuProps {
  open: boolean;
  onClose: () => void;
  onSignOut: () => void;
  className?: string;
}

type MenuIconName = "profile" | "history" | "shield" | "logout";

const accountLinks = [
  {
    label: "My Profile",
    path: "/profile",
    icon: "profile",
  },
  {
    label: "Account Activity",
    path: "/account/activity",
    icon: "history",
  },
  {
    label: "Security",
    path: "/account/security",
    icon: "shield",
  },
] as const;

const menuItemClassName =
  "flex min-h-[44px] w-full min-w-0 items-center gap-3 rounded-lg border-0 bg-transparent px-3 py-2.5 text-left text-sm font-medium text-muted no-underline transition-colors hover:bg-neutral-100 hover:text-heading focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none";

function ProfileMenu({
  open,
  onClose,
  onSignOut,
  className = "",
}: ProfileMenuProps) {
  const { user, authEnabled } = useAuth();

  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function handleOutsideClick(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        !menuRef.current?.contains(target)
      ) {
        onClose();
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open, onClose]);

  if (!user) return null;

  const username = user.username.trim() || "User";

  const roleLabel =
    user.role === "manager"
      ? "Restaurant Manager"
      : user.role === "waiter"
        ? "Waiter"
        : user.role;

  return (
    <>
      {open && (
        <div
          ref={menuRef}
          aria-label="Account options"
          className={`absolute right-0 top-full z-50 mt-2
            max-h-[calc(100dvh-5rem)] w-[280px]
            max-w-[calc(100vw-1.5rem)]
            overflow-y-auto overscroll-contain
            rounded-card border border-neutral-200
            bg-white shadow-panel
            ${className}`}
        >
          <div className="flex min-w-0 items-center gap-3 px-4 py-4">
            <div
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-base font-semibold uppercase text-brand-700 sm:h-12 sm:w-12 sm:text-lg"
            >
              {username.charAt(0)}
            </div>

            <div className="min-w-0 flex-1">
              <p
                title={username}
                className="m-0 truncate text-sm font-semibold text-heading"
              >
                {username}
              </p>

              <p className="mb-0 mt-1 break-words text-xs leading-relaxed text-muted">
                {roleLabel}
              </p>
            </div>
          </div>

          <nav
            aria-label="Account navigation"
            className="flex flex-col gap-1 border-t border-neutral-200 p-2"
          >
            {accountLinks.map(({ label, path, icon }) => (
              <Link
                key={path}
                to={path}
                onClick={onClose}
                className={menuItemClassName}
              >
                <MenuIcon name={icon} />

                <span className="min-w-0 break-words">
                  {label}
                </span>
              </Link>
            ))}
          </nav>

          {authEnabled && (
            <div className="border-t border-neutral-200 p-2">
              <button
                type="button"
                onClick={onSignOut}
                className="flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-3 py-2.5 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 motion-reduce:transition-none"
              >
                <MenuIcon name="logout" />
                <span>Sign out</span>
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function MenuIcon({ name }: { name: MenuIconName }) {
  const icons = {
    profile: (
      <>
        <circle cx="12" cy="7" r="4" />
        <path d="M4 21v-2a8 8 0 0 1 16 0v2" />
      </>
    ),

    history: (
      <>
        <path d="M3 12a9 9 0 1 1 3 7M3 4v8h8" />
        <path d="M12 7v5l3 2" />
      </>
    ),

    shield: (
      <>
        <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),

    logout: (
      <>
        <path d="M10 17l5-5-5-5" />
        <path d="M15 12H3" />
        <path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" />
      </>
    ),
  };

  return (
    <svg
      className="h-5 w-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icons[name]}
    </svg>
  );
}

export default ProfileMenu;
export { ProfileMenu };
export type { ProfileMenuProps };