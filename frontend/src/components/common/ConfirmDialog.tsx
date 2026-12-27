import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import Button from "../ui/Button";

interface ConfirmDialogProps {
  open: boolean;
  title?: string;
  icon?: ReactNode;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: "default" | "danger";
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

function ConfirmDialog({
  open,
  title = "Confirm action",
  icon,
  message,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "default",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submittingRef = useRef(false);

  const titleId = useId();
  const messageId = useId();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isDanger = variant === "danger";

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    if (open && !dialog.open) {
      setError("");
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleCancel() {
    if (submittingRef.current) return;

    onCancel();
  }

  async function handleConfirm() {
    if (submittingRef.current) return;

    submittingRef.current = true;
    setLoading(true);
    setError("");

    try {
      await onConfirm();
    } catch {
      setError("Unable to complete this action. Please try again.");
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      aria-busy={loading}
      onCancel={(event) => {
        event.preventDefault();
        handleCancel();
      }}
      className="
        fixed inset-0 m-auto motion-safe:open:animate-fade-in
        max-h-[calc(100dvh-2rem)]
        w-[calc(100%-2rem)] max-w-md
        overflow-y-auto rounded-panel border-0
        bg-white p-0 text-heading shadow-panel
        backdrop:bg-black/50 backdrop:backdrop-blur-sm
      "
    >
      <div className="p-5 sm:p-6 md:p-8">
        <div
          className={`mb-4 flex h-12 w-12 items-center justify-center rounded-xl sm:mb-5 sm:h-14 sm:w-14 ${
            isDanger
              ? "bg-red-50 text-red-600"
              : "bg-brand-50 text-brand-500"
          }`}
        >
          {icon ?? <DialogIcon isDanger={isDanger} />}
        </div>

        <h2
          id={titleId}
          className="m-0 break-words text-lg font-semibold text-heading sm:text-xl"
        >
          {title}
        </h2>

        <p
          id={messageId}
          className="mb-0 mt-3 break-words text-sm leading-relaxed text-muted"
        >
          {message}
        </p>

        {error && (
          <p
            role="alert"
            className="mb-0 mt-4 break-words rounded-input bg-red-50 p-3 text-sm leading-relaxed text-red-700"
          >
            {error}
          </p>
        )}

        <div className="mt-6 grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 sm:mt-7">
          <Button
            type="button"
            variant="outline"
            fullWidth
            autoFocus
            disabled={loading}
            onClick={handleCancel}
          >
            {cancelText}
          </Button>

          <Button
            type="button"
            variant={isDanger ? "danger" : "primary"}
            fullWidth
            loading={loading}
            loadingText="Processing..."
            disabled={loading}
            onClick={handleConfirm}
          >
            {confirmText}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

function DialogIcon({ isDanger }: { isDanger: boolean }) {
  return (
    <svg
      className="h-6 w-6 sm:h-7 sm:w-7"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />

      {isDanger ? (
        <>
          <path d="M12 8v4" />
          <path d="M12 16h.01" />
        </>
      ) : (
        <>
          <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-2.9 2.5-2.9 4" />
          <path d="M12 17h.01" />
        </>
      )}
    </svg>
  );
}

export default ConfirmDialog;
export { ConfirmDialog };
export type { ConfirmDialogProps };