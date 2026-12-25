import {
  Component,
  lazy,
  Suspense,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Link } from "react-router-dom";

import { useTables } from "../../hooks/useTables";
import { useLive } from "../../live";

import FloorPlan2D from "../../components/restaurant/FloorPlan2D";
import TableDetails from "../../components/restaurant/TableDetails";

import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/common/ConfirmDialog";

import type {
  RestaurantTable,
  TableAction,
} from "../../types/table.types";

const RestaurantScene = lazy(
  () => import("../../components/three/RestaurantScene")
);

type ViewMode = "3d" | "2d";

interface Feedback {
  type: "success" | "error";
  message: string;
}

interface SceneBoundaryProps {
  children: ReactNode;
  onFallback: () => void;
}

const actionMessages: Record<TableAction, string> = {
  assign: "Waiter assigned successfully.",
  arrived: "Waiter arrival recorded.",
  served: "Table marked as served.",
  cleaned: "Table marked as cleaned.",
};

const panelClass =
  "min-w-0 rounded-card border border-neutral-200 bg-white";

class SceneBoundary extends Component<
  SceneBoundaryProps,
  { failed: boolean }
> {
  state = {
    failed: false,
  };

  static getDerivedStateFromError() {
    return {
      failed: true,
    };
  }

  componentDidCatch() {
    this.props.onFallback();
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-[320px] flex-col items-center justify-center gap-4 bg-neutral-50 p-6 text-center">
        <h3 className="!m-0 text-lg font-semibold text-heading">
          3D view unavailable
        </h3>

        <p className="!m-0 max-w-sm text-sm text-muted">
          Continue monitoring your restaurant using
          the 2D floor plan.
        </p>

        <Button onClick={this.props.onFallback}>
          Switch to 2D
        </Button>
      </div>
    );
  }
}

function SceneLoading() {
  return (
    <div
      role="status"
      className="flex min-h-[320px] flex-col items-center justify-center gap-3 bg-neutral-50 p-5 sm:min-h-[440px]"
    >
      <span
        aria-hidden="true"
        className="h-8 w-8 animate-spin rounded-full border-[3px] border-solid border-brand-100 border-t-brand-500 motion-reduce:animate-none"
      />

      <p className="!m-0 text-center text-sm text-muted">
        Loading restaurant visualization...
      </p>
    </div>
  );
}

export function SpatialView() {
  const {
    tables,
    floorTables,
    layout,
    mappingComplete,

    selectedTable,
    selectedTableId,
    selectTable,
    clearSelection,

    waiters,
    waitersLoading,
    waitersError,
    refreshWaiters,

    connected,
    ready,
    loading,
    error,
    lastTableUpdateAt,

    actionError,
    pendingAction,

    canManageTables,
    canPerformActions,

    validateAction,
    performAction,
    clearActionError,

    reconnect,
  } = useTables({
    loadWaiters: true,
  });

  const { refresh: refreshLive } = useLive();

  const [view, setView] =
    useState<ViewMode>("3d");

  const [sceneKey, setSceneKey] =
    useState(0);

  const [sceneWarning, setSceneWarning] =
    useState("");

  const [expanded, setExpanded] =
    useState(false);

  const [detailsOpen, setDetailsOpen] =
    useState(false);

  const [cleaningTableId, setCleaningTableId] =
    useState<string | null>(null);

  const [feedback, setFeedback] =
    useState<Feedback | null>(null);

  const [actionRunning, setActionRunning] =
    useState(false);

  const [refreshing, setRefreshing] =
    useState(false);

  const actionLock = useRef(false);
  const refreshLock = useRef(false);

  const busy =
    actionRunning || pendingAction !== null;

  const actionsEnabled =
    ready &&
    connected &&
    canPerformActions &&
    !loading &&
    !refreshing &&
    !busy;

  function showError(message: string) {
    setFeedback({
      type: "error",
      message,
    });
  }

  async function refreshRestaurant() {
    if (refreshLock.current || busy) return;

    refreshLock.current = true;

    setRefreshing(true);
    setFeedback(null);
    clearActionError();

    try {
      const requests: Promise<unknown>[] = [
        Promise.resolve().then(refreshLive),
      ];

      if (canManageTables) {
        requests.push(
          Promise.resolve().then(refreshWaiters)
        );
      }

      const results = await Promise.allSettled(
        requests
      );

      if (
        results.some(
          (result) => result.status === "rejected"
        )
      ) {
        showError(
          "Unable to refresh some restaurant information."
        );
      }
    } finally {
      refreshLock.current = false;
      setRefreshing(false);
    }
  }

  function changeView(nextView: ViewMode) {
    if (nextView === view) return;

    if (nextView === "3d") {
      setSceneWarning("");

      setSceneKey(
        (previous) => previous + 1
      );
    }

    setView(nextView);
  }

  function resetScene() {
    setSceneWarning("");

    setSceneKey(
      (previous) => previous + 1
    );
  }

  function handleSceneFallback() {
    setView("2d");

    setSceneWarning(
      "3D visualization is unavailable. Switched to the 2D floor plan."
    );
  }

  function openTable(table: RestaurantTable) {
    if (busy || actionLock.current) return;

    selectTable(table);
    clearActionError();

    setFeedback(null);
    setDetailsOpen(true);
  }

  function openTableById(tableId: string) {
    const table = tables.find(
      (item) => item.id === tableId
    );

    if (table) {
      openTable(table);
    }
  }

  function closeDetails() {
    if (busy || actionLock.current) return;

    setDetailsOpen(false);

    clearSelection();
    clearActionError();
  }

  async function handleAction(
    tableId: string,
    action: TableAction,
    waiterUsername?: string
  ) {
    if (
      actionLock.current ||
      !actionsEnabled
    ) {
      return;
    }

    const validationError = validateAction(
      tableId,
      action,
      waiterUsername
    );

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
        action,
        waiterUsername
      );

      if (!result.ok) {
        showError(result.error);
        return;
      }

      setFeedback({
        type: "success",
        message: `${tableId}: ${actionMessages[action]}`,
      });
    } catch {
      showError(
        "Unable to complete the table operation. Refresh before retrying."
      );
    } finally {
      actionLock.current = false;
      setActionRunning(false);
    }
  }

  function requestCleaning(tableId: string) {
    if (!actionsEnabled) return;

    const validationError = validateAction(
      tableId,
      "cleaned"
    );

    if (validationError) {
      showError(validationError);
      return;
    }

    setFeedback(null);
    setCleaningTableId(tableId);
  }

  async function confirmCleaning() {
    if (
      !cleaningTableId ||
      actionLock.current
    ) {
      return;
    }

    const tableId = cleaningTableId;

    setCleaningTableId(null);

    if (!actionsEnabled) {
      showError(
        "Table cleaning confirmation is currently unavailable."
      );

      return;
    }

    await handleAction(
      tableId,
      "cleaned"
    );
  }

  const onAssign =
    actionsEnabled &&
    canManageTables &&
    !waitersLoading &&
    !waitersError
      ? (tableId: string, username: string) =>
          void handleAction(
            tableId,
            "assign",
            username
          )
      : undefined;

  const onArrived = actionsEnabled
    ? (tableId: string) =>
        void handleAction(
          tableId,
          "arrived"
        )
    : undefined;

  const onServed = actionsEnabled
    ? (tableId: string) =>
        void handleAction(
          tableId,
          "served"
        )
    : undefined;

  const onCleaned = actionsEnabled
    ? requestCleaning
    : undefined;

  const selectedPendingAction =
    pendingAction?.tableId === selectedTableId
      ? pendingAction?.action ?? null
      : null;

  const detailError =
    feedback?.type === "error"
      ? feedback.message
      : actionError ?? waitersError;

  const displayedError =
    detailError ||
    (error
      ? "Unable to update restaurant information."
      : "");

  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0">

      {/* Page header */}
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="!m-0 text-2xl font-semibold tracking-tight text-heading sm:text-3xl">
            Spatial Intelligence
          </h1>

          <p className="!mb-0 !mt-2 text-sm leading-relaxed text-muted">
            Explore your restaurant through an
            interactive 3D view.
          </p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            role="status"
            className="inline-flex items-center gap-2 text-xs font-medium text-muted"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                connected
                  ? "bg-green-500"
                  : "bg-amber-500"
              }`}
            />

            {connected
              ? "Live updates"
              : loading
                ? "Connecting..."
                : "Disconnected"}
          </span>

          <Button
            type="button"
            variant="outline"
            loading={refreshing}
            loadingText="Refreshing..."
            disabled={busy}
            onClick={() =>
              void refreshRestaurant()
            }
          >
            Refresh
          </Button>

          <Link
            to="/floor"
            className="
              inline-flex min-h-[44px]
              items-center justify-center gap-2
              rounded-button bg-brand-500
              px-4 py-2.5 text-sm font-medium
              !text-white !no-underline
              hover:bg-brand-600
              focus-visible:outline
              focus-visible:outline-2
              focus-visible:outline-brand-500
            "
          >
            Live Floor
          </Link>
        </div>
      </header>

      {!connected && !loading && (
        <div
          role="status"
          className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3"
        >
          <p className="!m-0 text-sm leading-relaxed text-amber-800">
            Live connection unavailable.
            Table actions are disabled.
          </p>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={reconnect}
          >
            Reconnect
          </Button>
        </div>
      )}

      {ready && !mappingComplete && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-800"
        >
          Some tables could not be matched to
          the restaurant layout.
        </div>
      )}

      {sceneWarning && (
        <div
          role="status"
          className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
        >
          <p className="!m-0 min-w-0 break-words">
            {sceneWarning}
          </p>

          <button
            type="button"
            aria-label="Dismiss visualization warning"
            onClick={() =>
              setSceneWarning("")
            }
            className="!m-0 shrink-0 !border-0 !bg-transparent !p-1 !text-current !shadow-none"
          >
            <CloseIcon />
          </button>
        </div>
      )}

      {displayedError && (
        <div
          role="alert"
          className="break-words rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {displayedError}
        </div>
      )}

      {feedback?.type === "success" && (
        <div
          role="status"
          className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700"
        >
          <p className="!m-0 min-w-0 break-words">
            {feedback.message}
          </p>

          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setFeedback(null)}
            className="!m-0 shrink-0 !border-0 !bg-transparent !p-1 !text-current !shadow-none"
          >
            <CloseIcon />
          </button>
        </div>
      )}

      {/* Restaurant visualization */}
      <section className={`${panelClass} overflow-hidden`}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-neutral-100 p-3 sm:p-4">
          <div
            role="group"
            aria-label="Visualization mode"
            className="flex w-full gap-1 rounded-lg border border-neutral-200 p-1 sm:w-auto"
          >
            {(
              [
                ["3d", "3D View"],
                ["2d", "2D View"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() =>
                  changeView(value)
                }
                className={`!m-0 min-h-10 flex-1 !rounded-md !border-0 !px-4 !py-2 text-sm font-medium !shadow-none ${
                  view === value
                    ? "!bg-brand-50 !text-brand-600"
                    : "!bg-transparent !text-neutral-600 hover:!bg-neutral-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {view === "3d" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!layout || busy}
                  onClick={resetScene}
                >
                  Reset view
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={expanded}
                  onClick={() =>
                    setExpanded(
                      (previous) => !previous
                    )
                  }
                >
                  {expanded
                    ? "Restore view"
                    : "Expand view"}
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="w-full min-w-0 bg-neutral-50">
          {!layout ? (
            loading ? (
              <SceneLoading />
            ) : (
              <div className="flex min-h-[320px] items-center justify-center p-6 text-center text-sm text-muted">
                Restaurant layout is unavailable.
              </div>
            )
          ) : view === "3d" ? (
            <SceneBoundary
              key={sceneKey}
              onFallback={handleSceneFallback}
            >
              <Suspense fallback={<SceneLoading />}>
                <RestaurantScene
                  tables={floorTables}
                  width={layout.width}
                  height={layout.height}
                  entrance={layout.door}
                  loading={loading}
                  connected={connected}
                  selectedTableId={selectedTableId}
                  onTableSelect={openTable}
                  onFallback={handleSceneFallback}
                  showLabels
                  showChairs
                  showShadows
                  showAIIndicators={false}
                  expanded={expanded}
                />
              </Suspense>
            </SceneBoundary>
          ) : (
            <div className="min-w-0 p-3 sm:p-4">
              <FloorPlan2D
                tables={floorTables}
                width={layout.width}
                height={layout.height}
                entrance={layout.door}
                loading={loading}
                connected={connected}
                selectedTableId={selectedTableId}
                onTableSelect={openTable}
                showChairs
                showAIIndicators={false}
              />
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-neutral-100 p-3 sm:p-4">
          <p className="!m-0 min-w-0 text-xs leading-relaxed text-muted">
            {view === "3d"
              ? "Rotate, zoom or select a table to view its details."
              : "Select a table to view its details."}
          </p>

          {ready && tables.length > 0 && (
            <select
              aria-label="Select a restaurant table"
              value={selectedTableId ?? ""}
              disabled={busy}
              onChange={(event) => {
                const tableId =
                  event.target.value;

                if (tableId) {
                  openTableById(tableId);
                }
              }}
              className="
                !m-0 !min-h-[44px] !w-full
                min-w-0 !rounded-lg
                !border !border-solid
                !border-neutral-200 !bg-white
                !px-3 text-base sm:!w-auto
                sm:max-w-[240px] sm:text-sm
                !text-heading outline-none
                focus:!border-brand-500
                disabled:opacity-50
              "
            >
              <option value="">
                Select table
              </option>

              {tables.map((table) => (
                <option
                  key={table.id}
                  value={table.id}
                >
                  {table.name || table.id}
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-muted">
        <span>
          Furniture placement is illustrative.
        </span>

        {lastTableUpdateAt && (
          <span>
            Last table update:{" "}
            {formatTime(lastTableUpdateAt)}
          </span>
        )}
      </div>

      {/* Shared table details and service operations */}
      <TableDetails
        open={
          detailsOpen &&
          Boolean(selectedTable) &&
          cleaningTableId === null
        }
        table={selectedTable}
        onClose={closeDetails}
        connected={connected}
        loading={loading}
        waiters={waiters}
        waitersLoading={waitersLoading}
        pendingAction={selectedPendingAction}
        actionError={detailError}
        refreshing={refreshing}
        onRefresh={() =>
          void refreshRestaurant()
        }
        onAssign={onAssign}
        onArrived={onArrived}
        onServed={onServed}
        onCleaned={onCleaned}
      />

      <ConfirmDialog
        open={cleaningTableId !== null}
        title="Confirm table cleaning"
        message={`Confirm that ${
          cleaningTableId ?? "this table"
        } has been cleaned and is ready for the next guests.`}
        confirmText="Confirm cleaning"
        cancelText="Cancel"
        onConfirm={() =>
          void confirmCleaning()
        }
        onCancel={() =>
          setCleaningTableId(null)
        }
      />
    </main>
  );
}

function formatTime(value: string): string {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Unavailable";
  }

  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
    >
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

export default SpatialView;
