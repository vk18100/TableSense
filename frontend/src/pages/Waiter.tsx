import { useMemo, useRef, useState } from "react";

import { Link } from "react-router-dom";

import { useAuth } from "../hooks/useAuth";
import { useTables } from "../hooks/useTables";

import { enablePush } from "../push";
import { STATE_COLOR, STATE_LABEL } from "../types";

import ConfirmDialog from "../components/common/ConfirmDialog";

import type { Table } from "../types";

type WaiterAction = "arrived" | "served" | "cleaned";

type TaskFilter = "all" | "service" | "cleaning" | "served";

interface Feedback {
  type: "success" | "error";
  message: string;
}

interface Confirmation {
  tableId: string;
  action: WaiterAction;
}

const filters: {
  value: TaskFilter;
  label: string;
}[] = [
  { value: "all", label: "All tasks" },
  { value: "service", label: "Service" },
  { value: "cleaning", label: "Cleaning" },
  { value: "served", label: "Served" },
];

const actionLabels: Record<WaiterAction, string> = {
  arrived: "Mark arrived",
  served: "Mark served",
  cleaned: "Mark cleaned",
};

const actionMessages: Record<WaiterAction, string> = {
  arrived: "Waiter arrival recorded.",
  served: "Service completion recorded.",
  cleaned: "Table cleaning recorded.",
};

const controlClass =
  "!m-0 inline-flex items-center justify-center gap-2 !rounded-xl !border !border-solid !border-neutral-200 !bg-white !px-4 !py-2.5 text-sm font-medium !text-neutral-700 !shadow-none hover:!bg-neutral-100 disabled:opacity-50";


// Table and service helpers

function isOccupied(table: Table) {
  return (
    table.raw_state === "OCCUPIED" ||
    table.raw_state === "SERVICE_DUE" ||
    table.raw_state === "EATING"
  );
}

function needsCleaning(table: Table) {
  return table.state === "NEEDS_CLEARING";
}

function needsService(table: Table) {
  return (
    isOccupied(table) &&
    !needsCleaning(table) &&
    !table.served
  );
}

function isServed(table: Table) {
  return (
    isOccupied(table) &&
    !needsCleaning(table) &&
    table.served === true
  );
}

function getPriority(table: Table) {
  if (needsService(table) && table.service_due) {
    return 0;
  }

  if (needsCleaning(table)) return 1;
  if (needsService(table)) return 2;
  if (isServed(table)) return 3;

  return 4;
}

function formatTimer(seconds?: number | null) {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds)
  ) {
    return "--:--";
  }

  const total = Math.max(0, Math.floor(seconds));

  const minutes = Math.floor(total / 60);
  const remaining = total % 60;

  return `${String(minutes).padStart(2, "0")}:${String(
    remaining
  ).padStart(2, "0")}`;
}

function formatDuration(seconds?: number | null) {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds < 0
  ) {
    return "Unavailable";
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }

  return `${minutes}m`;
}

function formatTime(value?: string | number | null) {
  if (value === undefined || value === null) {
    return "Not recorded";
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : date.toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
}


// Dashboard icons

const icons = {
  tables: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),

  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),

  clean: (
    <>
      <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z" />
      <path d="M19 3v4M17 5h4" />
    </>
  ),

  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),

  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </>
  ),

  refresh: (
    <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />
  ),

  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m16 16 4 4" />
    </>
  ),

  users: (
    <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 21v-3a6 6 0 0 1 12 0v3" />
      <path d="M17 4a3 3 0 0 1 0 6M18 13a5 5 0 0 1 3 5v3" />
    </>
  ),

  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16h.01" />
    </>
  ),

  close: (
    <path d="m6 6 12 12M18 6 6 18" />
  ),
};

type IconName = keyof typeof icons;

function Icon({
  name,
  className = "",
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {icons[name]}
    </svg>
  );
}


// Reusable dashboard components

function MetricCard({
  label,
  value,
  icon,
  color,
}: {
  label: string;
  value: string | number;
  icon: IconName;
  color: string;
}) {
  return (
    <article className="min-w-0 rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">

        <p className="!m-0 text-xs font-medium text-neutral-500 sm:text-sm">
          {label}
        </p>

        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
          style={{
            color,
            backgroundColor: `${color}15`,
          }}
        >
          <Icon name={icon} />
        </div>

      </div>

      <p
        className="!mb-0 !mt-3 text-3xl font-bold tracking-tight"
        style={{ color }}
      >
        {value}
      </p>
    </article>
  );
}

function InfoRow({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <span className="text-xs text-neutral-500">
        {label}
      </span>

      <span className="min-w-0 break-words text-right text-xs font-semibold text-neutral-900">
        {value}
      </span>
    </div>
  );
}

function StatusBadge({
  state,
}: {
  state: Table["state"];
}) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full bg-neutral-50 px-2.5 py-1.5 text-[11px] font-semibold"
      style={{
        color: STATE_COLOR[state],
      }}
    >
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{
          backgroundColor: STATE_COLOR[state],
        }}
      />

      {STATE_LABEL[state]}
    </span>
  );
}

function ActionButton({
  label,
  disabled,
  loading,
  variant = "primary",
  onClick,
  reason,
}: {
  label: string;
  disabled?: boolean;
  loading?: boolean;
  variant?: "primary" | "outline" | "success";
  onClick: () => void;
  reason?: string | null;
}) {
  const variantClass = {
    primary:
      "!border-orange-500 !bg-orange-500 !text-white hover:!bg-orange-600",

    outline:
      "!border-neutral-200 !bg-white !text-neutral-700 hover:!bg-neutral-50",

    success:
      "!border-green-600 !bg-green-600 !text-white hover:!bg-green-700",
  };

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={onClick}
      title={reason || undefined}
      className={`!m-0 !flex min-h-[44px] !w-full items-center justify-center gap-2 !rounded-xl !border !border-solid !px-4 !py-3 text-sm font-semibold !shadow-none transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variantClass[variant]}`}
    >
      {loading && (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      )}

      {loading ? "Saving..." : label}
    </button>
  );
}


// Individual waiter task card

function WaiterTaskCard({
  table,
  capacity,
  busy,
  pendingAction,
  validateAction,
  onAction,
}: {
  table: Table;
  capacity?: number;
  busy: boolean;
  pendingAction: WaiterAction | null;
  validateAction: (action: WaiterAction) => string | null;
  onAction: (action: WaiterAction) => void;
}) {
  const cleaning = needsCleaning(table);
  const service = needsService(table);
  const served = isServed(table);

  const arrived = Boolean(table.waiter_arrived_at);

  const remaining =
    table.response_remaining_seconds;

  const timerAvailable =
    typeof remaining === "number" &&
    Number.isFinite(remaining);

  const urgent =
    service &&
    (
      table.service_due ||
      (
        !arrived &&
        timerAvailable &&
        remaining <= 60
      )
    );

  const arrivalError = service && !arrived
    ? validateAction("arrived")
    : null;

  const serviceError = service
    ? validateAction("served")
    : null;

  const cleaningError = cleaning
    ? validateAction("cleaned")
    : null;

  return (
    <article
      className={`min-w-0 overflow-hidden rounded-2xl border bg-white transition-shadow hover:shadow-md ${
        urgent
          ? "border-red-200"
          : cleaning
            ? "border-amber-200"
            : "border-neutral-200"
      }`}
    >
      <div
        className="h-1"
        style={{
          backgroundColor: STATE_COLOR[table.state],
        }}
      />

      <div className="space-y-4 p-4 sm:p-5">

        {/* Table information */}

        <div className="flex items-start justify-between gap-3">

          <div className="flex min-w-0 items-center gap-3">

            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                cleaning
                  ? "bg-amber-50 text-amber-600"
                  : urgent
                    ? "bg-red-50 text-red-600"
                    : "bg-orange-50 text-orange-600"
              }`}
            >
              <Icon
                name={cleaning ? "clean" : "tables"}
                className="h-6 w-6"
              />
            </div>

            <div className="min-w-0">

              <h2 className="!m-0 truncate text-lg font-bold text-neutral-900">
                {table.table_id}
              </h2>

              <p className="!mb-0 !mt-1 text-xs text-neutral-500">
                {cleaning
                  ? "Cleaning assignment"
                  : service
                    ? "Service assignment"
                    : served
                      ? "Service recorded"
                      : "Assigned table"}
              </p>

            </div>
          </div>

          <StatusBadge state={table.state} />

        </div>


        {/* Latest backend response timer */}

        {service && !arrived && (
          <div
            className={`rounded-xl p-4 ${
              urgent
                ? "bg-red-50 text-red-700"
                : "bg-orange-50 text-orange-700"
            }`}
          >
            <div className="flex items-center justify-between gap-3">

              <span className="text-xs font-medium">
                Response remaining
              </span>

              <Icon
                name="clock"
                className="h-4 w-4"
              />

            </div>

            <p className="!mb-0 !mt-2 font-mono text-3xl font-bold tracking-tight">
              {formatTimer(remaining)}
            </p>

            <p className="!mb-0 !mt-2 text-[11px]">
              {!timerAvailable
                ? "Waiting for response timer"
                : remaining <= 0
                  ? "No response time remaining"
                  : table.service_due
                    ? "Service attention required"
                    : "Latest backend response time"}
            </p>

          </div>
        )}


        {/* Cleaning task */}

        {cleaning && (
          <div className="flex items-center gap-3 rounded-xl bg-amber-50 p-4 text-amber-700">

            <Icon
              name="clean"
              className="h-6 w-6"
            />

            <div>
              <p className="!m-0 text-sm font-semibold">
                Cleaning required
              </p>

              <p className="!mb-0 !mt-1 text-xs">
                Prepare this table for the next guests.
              </p>
            </div>

          </div>
        )}


        {/* Service completion */}

        {served && (
          <div className="flex items-center gap-3 rounded-xl bg-green-50 p-4 text-green-700">

            <Icon name="check" />

            <div>
              <p className="!m-0 text-sm font-semibold">
                Service recorded
              </p>

              <p className="!mb-0 !mt-1 text-xs">
                Backend confirms this table is served.
              </p>
            </div>

          </div>
        )}


        {/* Guest and seating information */}

        <div className="grid grid-cols-2 gap-3">

          <div className="rounded-xl bg-neutral-50 p-3">

            <p className="!m-0 text-xs text-neutral-500">
              Guests
            </p>

            <p className="!mb-0 !mt-2 text-2xl font-bold text-neutral-900">
              {table.people_count}
            </p>

          </div>

          <div className="rounded-xl bg-neutral-50 p-3">

            <p className="!m-0 text-xs text-neutral-500">
              Capacity
            </p>

            <p className="!mb-0 !mt-2 text-2xl font-bold text-neutral-900">
              {capacity ?? "—"}
            </p>

          </div>

        </div>


        {/* Actual table details */}

        <div className="divide-y divide-neutral-100">

          <InfoRow
            label="Assigned waiter"
            value={table.assigned_waiter ?? "Unassigned"}
          />

          <InfoRow
            label="Seated duration"
            value={formatDuration(table.seated_seconds)}
          />

          <InfoRow
            label="Dishes"
            value={
              table.dishes_detected === true
                ? "Detected"
                : table.dishes_detected === false
                  ? "Not detected"
                  : "Unavailable"
            }
          />

          <InfoRow
            label="Waiter arrival"
            value={formatTime(table.waiter_arrived_at)}
          />

        </div>


        {/* Authorized table operations */}

        {service && (
          <div className="flex flex-col gap-2">

            {!arrived ? (
              <ActionButton
                label="Mark arrived"
                variant="outline"
                disabled={busy || Boolean(arrivalError)}
                loading={pendingAction === "arrived"}
                reason={arrivalError}
                onClick={() => onAction("arrived")}
              />
            ) : (
              <div className="flex items-center gap-2 rounded-lg bg-green-50 p-3 text-xs font-medium text-green-700">

                <Icon
                  name="check"
                  className="h-4 w-4"
                />

                Arrival recorded

              </div>
            )}

            <ActionButton
              label="Mark served"
              disabled={busy || Boolean(serviceError)}
              loading={pendingAction === "served"}
              reason={serviceError}
              onClick={() => onAction("served")}
            />

          </div>
        )}

        {cleaning && (
          <ActionButton
            label="Mark cleaned"
            variant="success"
            disabled={busy || Boolean(cleaningError)}
            loading={pendingAction === "cleaned"}
            reason={cleaningError}
            onClick={() => onAction("cleaned")}
          />
        )}

        {!service && !cleaning && !served && (
          <div className="rounded-lg bg-neutral-50 p-3 text-center text-xs text-neutral-500">
            No service action currently required.
          </div>
        )}

        {(arrivalError || serviceError || cleaningError) && !busy && (
          <p className="!m-0 text-xs leading-relaxed text-neutral-500">
            {arrivalError || serviceError || cleaningError}
          </p>
        )}

      </div>
    </article>
  );
}


// Main waiter dashboard

export function Waiter() {
  const { user, authEnabled } = useAuth();

  const {
    liveTables,
    layout,
    alerts,

    ready,
    connected,
    loading,
    refreshing,
    error,

    lastTableUpdateAt,

    canPerformActions,
    pendingAction,
    actionError,

    validateAction,
    performAction,
    clearActionError,

    refresh,
    reconnect,
  } = useTables();


  // Page state

  const [filter, setFilter] =
    useState<TaskFilter>("all");

  const [search, setSearch] =
    useState("");

  const [feedback, setFeedback] =
    useState<Feedback | null>(null);

  const [confirmation, setConfirmation] =
    useState<Confirmation | null>(null);

  const [actionRunning, setActionRunning] =
    useState(false);

  const [pushLoading, setPushLoading] =
    useState(false);

  const [pushRegistered, setPushRegistered] =
    useState(false);

  const actionLock = useRef(false);
  const pushLock = useRef(false);

  const isManager =
    user?.role === "manager";

  const busy =
    actionRunning || pendingAction !== null;

  const actionsEnabled =
    ready &&
    connected &&
    canPerformActions &&
    !loading &&
    !busy;


  // Use actual backend assignments.
  // Waiters only receive their own task cards.

  const assignedTables = useMemo(() => {
    if (!user) return [];

    return liveTables
      .filter((table) => {
        if (!table.assigned_waiter) {
          return false;
        }

        return (
          isManager ||
          table.assigned_waiter === user.username
        );
      })
      .sort((first, second) => {
        const priority =
          getPriority(first) - getPriority(second);

        if (priority !== 0) {
          return priority;
        }

        if (
          needsService(first) &&
          needsService(second)
        ) {
          const firstTime =
            first.response_remaining_seconds ??
            Number.MAX_SAFE_INTEGER;

          const secondTime =
            second.response_remaining_seconds ??
            Number.MAX_SAFE_INTEGER;

          if (firstTime !== secondTime) {
            return firstTime - secondTime;
          }
        }

        return first.table_id.localeCompare(
          second.table_id,
          undefined,
          { numeric: true }
        );
      });
  }, [liveTables, user, isManager]);


  // Current assignment statistics

  const serviceTables = useMemo(
    () => assignedTables.filter(needsService),
    [assignedTables]
  );

  const cleaningTables = useMemo(
    () => assignedTables.filter(needsCleaning),
    [assignedTables]
  );

  const servedTables = useMemo(
    () => assignedTables.filter(isServed),
    [assignedTables]
  );

  const urgentTables = useMemo(
    () =>
      serviceTables.filter(
        (table) => table.service_due
      ),
    [serviceTables]
  );


  // Search and filter current assignments.

  const visibleTables = useMemo(() => {
    const query = search.trim().toLowerCase();

    return assignedTables.filter((table) => {
      const matchesFilter =
        filter === "all" ||
        (
          filter === "service" &&
          needsService(table)
        ) ||
        (
          filter === "cleaning" &&
          needsCleaning(table)
        ) ||
        (
          filter === "served" &&
          isServed(table)
        );

      const searchableText = [
        table.table_id,
        table.assigned_waiter,
        STATE_LABEL[table.state],
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return (
        matchesFilter &&
        searchableText.includes(query)
      );
    });
  }, [assignedTables, filter, search]);


  // Capacity comes from the actual restaurant layout.

  const capacityByTable = useMemo(() => {
    return new Map(
      layout?.tables.map((table) => [
        table.id,
        table.seats,
      ]) ?? []
    );
  }, [layout]);


  // Show current alerts for assigned tables.

  const relevantAlerts = useMemo(() => {
    const assignedIds = new Set(
      assignedTables.map(
        (table) => table.table_id
      )
    );

    return alerts
      .filter(
        (alert) =>
          !alert.resolved &&
          assignedIds.has(alert.table_id) &&
          (
            isManager ||
            alert.role === "waiter"
          )
      )
      .sort(
        (first, second) =>
          (Date.parse(second.ts) || 0) -
          (Date.parse(first.ts) || 0)
      );
  }, [alerts, assignedTables, isManager]);


  // Action authorization and backend validation.

  function getActionError(
    tableId: string,
    action: WaiterAction
  ): string | null {
    if (!assignedTables.some(
      (table) => table.table_id === tableId
    )) {
      return "This table is not available in your assignments.";
    }

    if (!ready || loading) {
      return "Table information is not ready.";
    }

    if (!connected) {
      return "Live connection is unavailable.";
    }

    if (!canPerformActions) {
      return "You do not have permission to perform this action.";
    }

    return validateAction(tableId, action);
  }

  function showError(message: string) {
    setFeedback({
      type: "error",
      message,
    });
  }


  // Send operations through the existing shared hook.

  async function handleAction(
    tableId: string,
    action: WaiterAction
  ) {
    if (actionLock.current || !actionsEnabled) {
      return;
    }

    const validationError =
      getActionError(tableId, action);

    if (validationError) {
      showError(validationError);
      return;
    }

    actionLock.current = true;

    setActionRunning(true);
    setFeedback(null);
    clearActionError();

    try {
      const result = await performAction(
        tableId,
        action
      );

      if (!result.ok) {
        showError(result.error);
        return;
      }

      setFeedback({
        type: "success",
        message: `${tableId}: ${actionMessages[action]}`,
      });

    } catch (err) {
      showError(
        err instanceof Error
          ? err.message
          : "Unable to complete the table operation."
      );
    } finally {
      actionLock.current = false;
      setActionRunning(false);
    }
  }


  // Confirm service and cleaning operations.

  function requestAction(
    tableId: string,
    action: WaiterAction
  ) {
    if (!actionsEnabled) return;

    const validationError =
      getActionError(tableId, action);

    if (validationError) {
      showError(validationError);
      return;
    }

    if (action === "arrived") {
      void handleAction(tableId, action);
      return;
    }

    setConfirmation({
      tableId,
      action,
    });
  }

  async function confirmAction() {
    if (!confirmation || busy) return;

    const { tableId, action } = confirmation;

    setConfirmation(null);

    if (!actionsEnabled) {
      showError(
        "Table operations are temporarily unavailable."
      );

      return;
    }

    await handleAction(tableId, action);
  }


  // Register browser push notifications.

  async function handleEnablePush() {
    if (
      pushLock.current ||
      !user ||
      !authEnabled
    ) {
      return;
    }

    pushLock.current = true;
    setPushLoading(true);
    setFeedback(null);

    try {
      await enablePush();

      setPushRegistered(true);

      setFeedback({
        type: "success",
        message:
          "Push notification registration completed for this device.",
      });

    } catch (err) {
      showError(
        err instanceof Error
          ? err.message
          : "Unable to register push notifications."
      );
    } finally {
      pushLock.current = false;
      setPushLoading(false);
    }
  }


  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0">

      {/* Workspace header */}

      <header className="flex flex-wrap items-center justify-between gap-4">

        <div>
          <p className="!m-0 text-[11px] font-semibold uppercase tracking-wider text-orange-600">
            Staff Workspace
          </p>

          <h1 className="!mb-0 !mt-1 text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
            Waiter Dashboard
          </h1>

          <p className="!mb-0 !mt-2 text-sm text-neutral-500">
            {isManager
              ? "Monitor staff assignments and restaurant service."
              : `Welcome, ${user?.username ?? "Waiter"}. Manage your assigned tables and service tasks.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">

          <span
            role="status"
            className={`inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold ${
              connected
                ? "bg-green-50 text-green-700"
                : "bg-amber-50 text-amber-700"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connected
                  ? "bg-green-500"
                  : "bg-amber-500"
              }`}
            />

            {connected
              ? "Live updates"
              : "Disconnected"}
          </span>

          {!connected && (
            <button
              type="button"
              onClick={reconnect}
              className={controlClass}
            >
              Reconnect
            </button>
          )}

          <button
            type="button"
            disabled={refreshing || busy}
            onClick={() => void refresh()}
            className={controlClass}
          >
            <Icon
              name="refresh"
              className={`h-4 w-4 ${
                refreshing ? "animate-spin" : ""
              }`}
            />

            {refreshing
              ? "Refreshing..."
              : "Refresh"}
          </button>

        </div>
      </header>


      {/* Connection and action feedback */}

      {!connected && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-700"
        >
          Live updates are unavailable. Assignments may be
          outdated. Service actions are temporarily disabled.
        </div>
      )}

      {(error || actionError) && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error || actionError}
        </div>
      )}

      {feedback && (
        <div
          role={
            feedback.type === "success"
              ? "status"
              : "alert"
          }
          className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-sm ${
            feedback.type === "success"
              ? "border-green-200 bg-green-50 text-green-700"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">

            <Icon
              name={
                feedback.type === "success"
                  ? "check"
                  : "alert"
              }
            />

            <span className="break-words">
              {feedback.message}
            </span>

          </div>

          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setFeedback(null)}
            className="!m-0 !border-0 !bg-transparent !p-1 !text-current !shadow-none"
          >
            <Icon
              name="close"
              className="h-4 w-4"
            />
          </button>

        </div>
      )}


      {/* Current workload */}

      <section
        aria-label="Waiter statistics"
        className="grid grid-cols-2 gap-3 xl:grid-cols-4"
      >
        <MetricCard
          label="Assigned tables"
          value={ready ? assignedTables.length : "—"}
          icon="tables"
          color="#2563eb"
        />

        <MetricCard
          label="Service pending"
          value={ready ? serviceTables.length : "—"}
          icon="clock"
          color="#dc2626"
        />

        <MetricCard
          label="Cleaning tasks"
          value={ready ? cleaningTables.length : "—"}
          icon="clean"
          color="#d97706"
        />

        <MetricCard
          label="Currently served"
          value={ready ? servedTables.length : "—"}
          icon="check"
          color="#16a34a"
        />
      </section>


      {/* Priority service requests */}

      {ready && urgentTables.length > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">

          <div className="flex items-center gap-3 text-red-700">

            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100">
              <Icon name="alert" />
            </div>

            <div>
              <p className="!m-0 text-sm font-semibold">
                {urgentTables.length} urgent service{" "}
                {urgentTables.length === 1
                  ? "request"
                  : "requests"}
              </p>

              <p className="!mb-0 !mt-1 text-xs">
                Prioritize tables requiring service attention.
              </p>
            </div>

          </div>

          <button
            type="button"
            onClick={() => {
              setSearch("");
              setFilter("service");
            }}
            className="!m-0 !rounded-lg !border-0 !bg-red-600 !px-4 !py-2.5 text-xs font-semibold !text-white !shadow-none hover:!bg-red-700"
          >
            View service tasks
          </button>

        </section>
      )}


      {/* Browser push notifications */}

      {authEnabled && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">

          <div className="flex min-w-0 items-center gap-3">

            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
              <Icon
                name="bell"
                className="h-6 w-6"
              />
            </div>

            <div className="min-w-0">

              <h2 className="!m-0 text-sm font-semibold text-neutral-900">
                Instant service alerts
              </h2>

              <p className="!mb-0 !mt-1 text-xs leading-relaxed text-neutral-500">
                {pushRegistered
                  ? "Push registration completed in this session."
                  : "Register this device for restaurant push notifications."}
              </p>

            </div>
          </div>

          <button
            type="button"
            disabled={pushLoading || busy}
            onClick={() => void handleEnablePush()}
            className="!m-0 !rounded-xl !border-0 !bg-orange-500 !px-4 !py-3 text-xs font-semibold !text-white !shadow-none hover:!bg-orange-600 disabled:opacity-50"
          >
            {pushLoading
              ? "Registering..."
              : pushRegistered
                ? "Register again"
                : "Enable alerts"}
          </button>

        </section>
      )}


      {/* Task workspace */}

      <section className="space-y-4">

        <div className="flex flex-wrap items-center justify-between gap-3">

          <div>
            <h2 className="!m-0 text-lg font-semibold text-neutral-900">
              {isManager
                ? "Staff Assignments"
                : "My Assigned Tables"}
            </h2>

            <p className="!mb-0 !mt-1 text-xs text-neutral-500">
              Tasks are ordered by service priority.
            </p>
          </div>

          <span className="rounded-full bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-600">
            {ready
              ? `${visibleTables.length} ${visibleTables.length === 1 ? "table" : "tables"}`
              : "Loading"}
          </span>

        </div>


        {/* Search and task filters */}

        <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-3">

          <div className="relative">

            <Icon
              name="search"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
            />

            <input
              type="search"
              value={search}
              aria-label="Search assigned tables"
              placeholder={
                isManager
                  ? "Search table or waiter..."
                  : "Search your tables..."
              }
              onChange={(event) =>
                setSearch(event.target.value)
              }
              className="!m-0 !h-11 !w-full !rounded-xl !border !border-solid !border-neutral-200 !bg-neutral-50 !pl-10 !pr-4 text-sm !text-neutral-900 outline-none focus:!border-orange-500"
            />

          </div>

          <div
            role="group"
            aria-label="Filter assigned tasks"
            className="flex flex-wrap gap-2"
          >
            {filters.map((item) => {
              const count =
                item.value === "all"
                  ? assignedTables.length
                  : item.value === "service"
                    ? serviceTables.length
                    : item.value === "cleaning"
                      ? cleaningTables.length
                      : servedTables.length;

              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={filter === item.value}
                  onClick={() => setFilter(item.value)}
                  className={`!m-0 !rounded-lg !border !border-solid !px-3 !py-2.5 text-xs font-medium !shadow-none ${
                    filter === item.value
                      ? "!border-orange-200 !bg-orange-50 !text-orange-600"
                      : "!border-neutral-200 !bg-white !text-neutral-600 hover:!bg-neutral-50"
                  }`}
                >
                  {item.label}

                  {ready && (
                    <span className="ml-2 opacity-70">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

        </div>


        {/* Loading, empty and assignment states */}

        {!ready && loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">

            {[1, 2, 3].map((item) => (
              <div
                key={item}
                aria-hidden="true"
                className="animate-pulse space-y-4 rounded-2xl border border-neutral-200 bg-white p-5"
              >
                <div className="h-12 w-1/2 rounded-lg bg-neutral-100" />

                <div className="h-24 rounded-xl bg-neutral-100" />

                <div className="h-16 rounded-xl bg-neutral-100" />

                <div className="h-11 rounded-xl bg-neutral-100" />
              </div>
            ))}

          </div>
        ) : !ready ? (
          <div className="rounded-2xl border border-neutral-200 bg-white p-10 text-center text-sm text-neutral-500">
            Assignment data is currently unavailable.
          </div>
        ) : visibleTables.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-neutral-200 bg-white px-5 py-14 text-center">

            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-orange-50 text-orange-500">
              <Icon
                name="tables"
                className="h-8 w-8"
              />
            </div>

            <h3 className="!m-0 text-lg font-semibold text-neutral-900">
              {search || filter !== "all"
                ? "No matching assignments"
                : "No assigned tables"}
            </h3>

            <p className="!mb-0 !mt-2 max-w-sm text-sm leading-relaxed text-neutral-500">
              {search || filter !== "all"
                ? "Try changing your search or task filter."
                : isManager
                  ? "Assign waiters to service or cleaning tasks from the Live Floor."
                  : "New tasks will appear automatically when your manager assigns a table."}
            </p>

            {(search || filter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
                className={`${controlClass} !mt-4`}
              >
                Clear filters
              </button>
            )}

            {isManager && (
              <Link
                to="/floor"
                className="mt-4 rounded-xl bg-orange-500 px-4 py-3 text-sm font-semibold !text-white !no-underline"
              >
                Open Live Floor
              </Link>
            )}

          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">

            {visibleTables.map((table) => {
              const currentAction =
                pendingAction?.tableId === table.table_id &&
                pendingAction.action !== "assign"
                  ? pendingAction.action
                  : null;

              return (
                <WaiterTaskCard
                  key={table.table_id}
                  table={table}
                  capacity={capacityByTable.get(
                    table.table_id
                  )}
                  busy={!actionsEnabled}
                  pendingAction={currentAction}
                  validateAction={(action) =>
                    getActionError(
                      table.table_id,
                      action
                    )
                  }
                  onAction={(action) =>
                    requestAction(
                      table.table_id,
                      action
                    )
                  }
                />
              );
            })}

          </div>
        )}

      </section>


      {/* Current assignment notifications */}

      <section className="rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">

        <div className="mb-4 flex items-center justify-between gap-3">

          <div>
            <h2 className="!m-0 text-base font-semibold text-neutral-900">
              Service Notifications
            </h2>

            <p className="!mb-0 !mt-1 text-xs text-neutral-500">
              Active alerts related to your assigned tables.
            </p>
          </div>

          <Icon
            name="bell"
            className="text-orange-500"
          />

        </div>

        {!ready ? (
          <p className="text-sm text-neutral-500">
            Waiting for notification data...
          </p>
        ) : relevantAlerts.length === 0 ? (
          <div className="rounded-xl bg-neutral-50 p-8 text-center text-sm text-neutral-500">
            No active assignment notifications.
          </div>
        ) : (
          <div className="space-y-3">

            {relevantAlerts.map((alert) => (
              <article
                key={alert.id}
                className="flex items-start gap-3 rounded-xl border border-neutral-100 p-3"
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    alert.level === "critical"
                      ? "bg-red-50 text-red-600"
                      : alert.level === "warning"
                        ? "bg-amber-50 text-amber-600"
                        : "bg-blue-50 text-blue-600"
                  }`}
                >
                  <Icon name="alert" />
                </div>

                <div className="min-w-0 flex-1">

                  <p className="!m-0 text-sm font-semibold capitalize">
                    {alert.type.replace(/[_-]+/g, " ")}
                  </p>

                  <p className="!mb-0 !mt-1 break-words text-xs leading-relaxed text-neutral-600">
                    {alert.message}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-neutral-400">

                    <span>
                      {alert.table_id}
                    </span>

                    <span>
                      {formatTime(alert.ts)}
                    </span>

                    <span className="capitalize">
                      {alert.level}
                    </span>

                  </div>

                </div>
              </article>
            ))}

          </div>
        )}

      </section>


      {/* Workspace footer */}

      <div className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs text-neutral-400">

        <span>
          Last update: {formatTime(lastTableUpdateAt)}
        </span>

        <span>
          TableSense Staff Workspace
        </span>

        {isManager && (
          <Link
            to="/"
            className="!text-orange-600 !no-underline"
          >
            Back to Dashboard
          </Link>
        )}

      </div>


      {/* Service and cleaning confirmation */}

      <ConfirmDialog
        open={confirmation !== null}
        title={
          confirmation?.action === "cleaned"
            ? "Confirm table cleaning"
            : "Confirm service completion"
        }
        message={
          confirmation?.action === "cleaned"
            ? `Confirm that ${confirmation.tableId} has been cleaned.`
            : `Confirm that service has been completed for ${confirmation?.tableId ?? "this table"}.`
        }
        confirmText={
          confirmation
            ? actionLabels[confirmation.action]
            : "Confirm"
        }
        cancelText="Cancel"
        onConfirm={() => void confirmAction()}
        onCancel={() => setConfirmation(null)}
      />

    </main>
  );
}

export default Waiter;