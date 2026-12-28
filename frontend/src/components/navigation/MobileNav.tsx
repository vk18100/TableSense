import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

import Sidebar from "./Sidebar";

interface MobileNavProps {
  open: boolean;
  onSignOut: () => void;
  onClose: () => void;
}

const desktopBreakpoint = "(min-width: 1024px)";

export function MobileNav({ open, onClose, onSignOut }: MobileNavProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { key: locationKey } = useLocation();

  const previousLocation = useRef(locationKey);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (previousLocation.current === locationKey) return;

    previousLocation.current = locationKey;

    if (dialogRef.current?.open) {
      onCloseRef.current();
    }
  }, [locationKey]);

  useEffect(() => {
    if (!open) return;

    const mediaQuery = window.matchMedia(desktopBreakpoint);
    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    function handleResize() {
      if (mediaQuery.matches) {
        dialogRef.current?.close();
        onCloseRef.current();
      }
    }

    handleResize();

    mediaQuery.addEventListener("change", handleResize);

    return () => {
      document.body.style.overflow = previousOverflow;

      mediaQuery.removeEventListener("change", handleResize);
    };
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-label="Mobile navigation"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="
        fixed inset-y-0 left-0 right-auto m-0
        h-screen h-[100dvh] max-h-none
        w-[min(320px,88vw)] max-w-none
        overflow-hidden border-0 bg-white p-0
        text-heading shadow-xl
        backdrop:bg-black/40 lg:hidden
      "
    >
      <div className="flex h-full min-h-0 w-full flex-col bg-white">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
          <span className="text-sm font-semibold text-heading">
            Menu
          </span>

          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Close navigation"
            className="
              flex h-11 w-11 shrink-0 cursor-pointer
              items-center justify-center rounded-lg
              border-0 bg-transparent text-muted
              transition-colors hover:bg-neutral-100
              hover:text-heading
              focus-visible:outline focus-visible:outline-2
              focus-visible:outline-brand-500
              motion-reduce:transition-none
            "
          >
            <CloseIcon />
          </button>
        </div>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
          <Sidebar
            mobile
            onSignOut={onSignOut}
            collapsed={false}
            onNavigate={onClose}
            className="h-full !w-full !border-r-0"
          />
        </div>
      </div>
    </dialog>
  );
}

function CloseIcon() {
  return (
    <svg
      className="h-5 w-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export default MobileNav;