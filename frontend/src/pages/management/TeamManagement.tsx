import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { useTables } from "../../hooks/useTables";
import { useLive } from "../../live";

import TeamAccess from "../../components/management/TeamAccess";
import Button from "../../components/ui/Button";
import ConfirmDialog from "../../components/common/ConfirmDialog";

import { STATE_COLOR, STATE_LABEL } from "../../types";
import type { Table } from "../../types";

type TaskFilter =
  | "all"
  | "unassigned"
  | "service"
  | "cleaning";

interface Assignment {
  tableId: string;
  username: string;
}

interface Feedback {
  type: "success" | "error";
  message: string;
}

const panelClass =
  "min-w-0 rounded-card border border-neutral-200 bg-white p-4 sm:p-5";

const inputClass = [
  "!m-0 !min-h-[44px] !w-full min-w-0",
  "!rounded-lg !border !border-solid",
  "!border-neutral-200 !bg-white !px-3",
  "text-base sm:text-sm !text-heading",
  "outline-none focus:!border-brand-500",
  "disabled:cursor-not-allowed disabled:opacity-50",
].join(" ");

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

function isAssignable(table: Table) {
  return isOccupied(table) || needsCleaning(table);
}

function getPriority(table: Table) {
  if (needsService(table) && table.service_due) return 0;
  if (needsCleaning(table)) return 1;
  if (needsService(table)) return 2;

  return 3;
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <article className={panelClass}>
      <p className="!m-0 break-words text-sm text-muted">
        {label}
      </p>

      <p className="!mb-0 !mt-3 text-2xl font-semibold tabular-nums text-heading sm:text-3xl">
        {value}
      </p>
    </article>
  );
}

function EmptyState({
  message,
}: {
  message: string;
}) {
  return (
    <div
      role="status"
      className="rounded-lg bg-neutral-50 px-4 py-8 text-center text-sm text-muted"
    >
      {message}
    </div>
  );
}

function StatusBadge({
  state,
}: {
  state: Table["state"];
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-neutral-200 px-2.5 py-1 text-xs text-heading">
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full"
        style={{
          backgroundColor:
            STATE_COLOR[state] ?? "#a3a3a3",
        }}
      />

      <span className="break-words">
        {STATE_LABEL[state] ?? "Unknown"}
      </span>
    </span>
  );
}

export function TeamManagement() {
  const {
    liveTables,
    waiters,
    waitersLoading,
    waitersError,

    ready,
    connected,
    loading,
    error,

    canManageTables,
    canPerformActions,

    pendingAction,
    actionError,

    validateAction,
    performAction,
    clearActionError,

    refreshWaiters,
    reconnect,
  } = useTables({
    loadWaiters: true,
  });

  const { refresh: refreshLive } = useLive();

  const [staffSearch, setStaffSearch] =
    useState("");

  const [taskSearch, setTaskSearch] =
    useState("");

  const [taskFilter, setTaskFilter] =
    useState<TaskFilter>("all");

  const [selectedWaiters, setSelectedWaiters] =
    useState<Record<string, string>>({});

  const [confirmation, setConfirmation] =
    useState<Assignment | null>(null);

  const [feedback, setFeedback] =
    useState<Feedback | null>(null);

  const [assigning, setAssigning] =
    useState(false);

  const [refreshing, setRefreshing] =
    useState(false);

  const actionLock = useRef(false);
  const refreshLock = useRef(false);

  const busy =
    assigning || pendingAction !== null;

  const staffReady =
    !waitersLoading && !waitersError;

  const actionsEnabled =
    ready &&
    connected &&
    staffReady &&
    canManageTables &&
    canPerformActions &&
    !loading &&
    !refreshing &&
    !busy;

  const activeTables = useMemo(
    () => liveTables.filter(isAssignable),
    [liveTables]
  );

  // Derive staff workload from existing table assignments.
  const staff = useMemo(() => {
    const assignments = new Map<string, Table[]>();

    for (const table of activeTables) {
      if (!table.assigned_waiter) continue;

      const assigned =
        assignments.get(table.assigned_waiter) ?? [];

      assigned.push(table);

      assignments.set(
        table.assigned_waiter,
        assigned
      );
    }

    return waiters
      .map((waiter) => {
        const assigned =
          assignments.get(waiter.username) ?? [];

        return {
          username: waiter.username,
          assigned,
          serviceCount:
            assigned.filter(needsService).length,
          cleaningCount:
            assigned.filter(needsCleaning).length,
        };
      })
      .sort((first, second) =>
        first.username.localeCompare(
          second.username
        )
      );
  }, [waiters, activeTables]);

  const visibleStaff = useMemo(() => {
    const query =
      staffSearch.trim().toLowerCase();

    return staff.filter((waiter) =>
      waiter.username.toLowerCase().includes(query)
    );
  }, [staff, staffSearch]);

  const assignmentOptions = useMemo(
    () =>
      [...staff].sort(
        (first, second) =>
          first.assigned.length -
            second.assigned.length ||
          first.username.localeCompare(
            second.username
          )
      ),
    [staff]
  );

  const visibleTasks = useMemo(() => {
    const query =
      taskSearch.trim().toLowerCase();

    return activeTables
      .filter((table) => {
        const matchesFilter =
          taskFilter === "all" ||
          (
            taskFilter === "unassigned" &&
            !table.assigned_waiter
          ) ||
          (
            taskFilter === "service" &&
            needsService(table)
          ) ||
          (
            taskFilter === "cleaning" &&
            needsCleaning(table)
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
      })
      .sort(
        (first, second) =>
          getPriority(first) -
            getPriority(second) ||
          Number(Boolean(first.assigned_waiter)) -
            Number(Boolean(second.assigned_waiter)) ||
          first.table_id.localeCompare(
            second.table_id,
            undefined,
            { numeric: true }
          )
      );
  }, [
    activeTables,
    taskSearch,
    taskFilter,
  ]);

  const assignedStaffCount = staff.filter(
    (waiter) => waiter.assigned.length > 0
  ).length;

  const unassignedService = activeTables.filter(
    (table) =>
      needsService(table) &&
      !table.assigned_waiter
  ).length;

  const unassignedCleaning = activeTables.filter(
    (table) =>
      needsCleaning(table) &&
      !table.assigned_waiter
  ).length;

  function showError(message: string) {
    setFeedback({
      type: "error",
      message,
    });
  }

  async function refreshTeam() {
    if (refreshLock.current || busy) return;

    refreshLock.current = true;

    setRefreshing(true);
    setFeedback(null);

    clearActionError();

    try {
      const results = await Promise.allSettled([
        Promise.resolve().then(refreshLive),
        Promise.resolve().then(refreshWaiters),
      ]);

      if (
        results.some(
          (result) => result.status === "rejected"
        )
      ) {
        showError(
          "Unable to refresh some team information."
        );
      }
    } catch {
      showError(
        "Unable to refresh team information."
      );
    } finally {
      refreshLock.current = false;
      setRefreshing(false);
    }
  }

  function requestAssignment(tableId: string) {
    if (!actionsEnabled) return;

    const username =
      selectedWaiters[tableId]?.trim();

    if (!username) return;

    const validationError = validateAction(
      tableId,
      "assign",
      username
    );

    if (validationError) {
      showError(validationError);
      return;
    }

    clearActionError();
    setFeedback(null);

    setConfirmation({
      tableId,
      username,
    });
  }

  async function confirmAssignment() {
    if (
      !confirmation ||
      actionLock.current
    ) {
      return;
    }

    const { tableId, username } = confirmation;

    if (!actionsEnabled) {
      setConfirmation(null);

      showError(
        "Assignment is currently unavailable."
      );

      return;
    }

    const validationError = validateAction(
      tableId,
      "assign",
      username
    );

    if (validationError) {
      setConfirmation(null);
      showError(validationError);

      return;
    }

    actionLock.current = true;

    // Close the confirmation before submitting the request.
    setConfirmation(null);
    setAssigning(true);
    setFeedback(null);

    clearActionError();

    try {
      const result = await performAction(
        tableId,
        "assign",
        username
      );

      if (!result.ok) {
        showError(result.error);
        return;
      }

      setFeedback({
        type: "success",
        message: `${tableId} assigned to ${username}.`,
      });

      setSelectedWaiters((previous) => {
        const next = { ...previous };

        delete next[tableId];

        return next;
      });
    } catch {
      showError(
        "Unable to complete the assignment. Refresh before retrying."
      );
    } finally {
      actionLock.current = false;
      setAssigning(false);
    }
  }

  if (!canManageTables) {
    return (
      <section className={`${panelClass} text-center`}>
        <h2 className="!m-0 text-lg font-semibold text-heading">
          Access denied
        </h2>

        <p className="!mb-4 !mt-2 text-sm text-muted">
          Only managers can manage staff assignments.
        </p>

        <Link
          to="/waiter"
          className="text-sm font-medium !text-brand-600"
        >
          Back to dashboard
        </Link>
      </section>
    );
  }

  const displayedError =
    actionError ||
    waitersError ||
    (error
      ? "Unable to update team information."
      : "");

  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="!m-0 text-2xl font-semibold tracking-tight text-heading sm:text-3xl">
            Team Management
          </h1>

          <p className="!mb-0 !mt-2 text-sm text-muted">
            Manage waiters and table assignments.
          </p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            loading={refreshing}
            loadingText="Refreshing..."
            disabled={busy || waitersLoading}
            onClick={() => void refreshTeam()}
          >
            Refresh
          </Button>

          <a
            href="#access"
            className="
              inline-flex min-h-[44px]
              items-center justify-center
              rounded-button bg-brand-500
              px-4 py-2.5 text-sm font-medium
              !text-white !no-underline
              hover:bg-brand-600
              focus-visible:outline
              focus-visible:outline-2
              focus-visible:outline-brand-500
            "
          >
            Invite staff
          </a>
        </div>
      </header>

      <TeamAccess onChange={refreshTeam} refreshing={refreshing} />

      {!connected && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3"
        >
          <p className="!m-0 min-w-0 text-sm text-amber-800">
            Live connection unavailable.
            Assignments are disabled.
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

      {displayedError && (
        <div
          role="alert"
          className="min-w-0 break-words rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {displayedError}
        </div>
      )}

      {feedback &&
        feedback.message !== displayedError && (
          <div
            role={
              feedback.type === "error"
                ? "alert"
                : "status"
            }
            className={`flex min-w-0 items-start justify-between gap-3 rounded-lg border p-3 text-sm ${
              feedback.type === "success"
                ? "border-green-200 bg-green-50 text-green-700"
                : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            <p className="!m-0 min-w-0 flex-1 break-words">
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

      <section
        aria-label="Team overview"
        className="
          grid min-w-0
          grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))]
          gap-3 sm:gap-4
        "
      >
        <Metric
          label="Registered waiters"
          value={
            staffReady ? staff.length : "—"
          }
        />

        <Metric
          label="Assigned waiters"
          value={
            staffReady && ready
              ? assignedStaffCount
              : "—"
          }
        />

        <Metric
          label="Unassigned service"
          value={
            ready ? unassignedService : "—"
          }
        />

        <Metric
          label="Unassigned cleaning"
          value={
            ready ? unassignedCleaning : "—"
          }
        />
      </section>

      {/* Registered staff and current workload */}
      <section
        className={panelClass}
        aria-busy={waitersLoading}
      >
        <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h2 className="!m-0 text-lg font-semibold text-heading">
            Staff Directory
          </h2>

          <div className="w-full min-w-0 sm:max-w-[260px]">
            <input
              type="search"
              aria-label="Search staff"
              placeholder="Search waiters..."
              value={staffSearch}
              onChange={(event) =>
                setStaffSearch(event.target.value)
              }
              className={inputClass}
            />
          </div>
        </div>

        {waitersLoading ? (
          <EmptyState message="Loading staff..." />
        ) : waitersError ? (
          <EmptyState message="Staff information unavailable." />
        ) : visibleStaff.length === 0 ? (
          <EmptyState
            message={
              staffSearch.trim()
                ? "No matching waiters."
                : "No registered waiters."
            }
          />
        ) : (
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
            {visibleStaff.map((waiter) => (
              <article
                key={waiter.username}
                className="min-w-0 rounded-xl border border-neutral-200 p-4"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    aria-hidden="true"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700"
                  >
                    {waiter.username
                      .charAt(0)
                      .toUpperCase()}
                  </div>

                  <div className="min-w-0">
                    <h3 className="!m-0 break-all text-sm font-semibold text-heading">
                      {waiter.username}
                    </h3>

                    <p className="!mb-0 !mt-1 text-xs text-muted">
                      Restaurant Waiter
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-neutral-50 p-3">
                  {[
                    {
                      label: "Assigned",
                      value: waiter.assigned.length,
                    },
                    {
                      label: "Service",
                      value: waiter.serviceCount,
                    },
                    {
                      label: "Cleaning",
                      value: waiter.cleaningCount,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="min-w-0"
                    >
                      <p className="!m-0 break-words text-[11px] text-muted">
                        {item.label}
                      </p>

                      <p className="!mb-0 !mt-1 text-lg font-semibold tabular-nums text-heading">
                        {ready ? item.value : "—"}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 border-t border-neutral-100 pt-3">
                  <p className="!m-0 text-xs font-medium text-muted">
                    Assigned tables
                  </p>

                  {!ready ? (
                    <p className="!mb-0 !mt-2 text-xs text-muted">
                      Information unavailable
                    </p>
                  ) : waiter.assigned.length === 0 ? (
                    <p className="!mb-0 !mt-2 text-xs text-muted">
                      No current assignments
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {waiter.assigned.map((table) => (
                        <span
                          key={table.table_id}
                          className="max-w-full break-all rounded-md bg-neutral-100 px-2.5 py-1 text-xs text-heading"
                        >
                          {table.table_id}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Assign and reassign waiters */}
      <section
        className={panelClass}
        aria-busy={loading || busy}
      >
        <h2 className="!m-0 text-lg font-semibold text-heading">
          Table Assignments
        </h2>

        <div className="my-4 flex min-w-0 flex-wrap gap-3">
          <div className="min-w-0 flex-[1_1_200px]">
            <input
              type="search"
              aria-label="Search assignments"
              placeholder="Search table or waiter..."
              value={taskSearch}
              onChange={(event) =>
                setTaskSearch(event.target.value)
              }
              className={inputClass}
            />
          </div>

          <div className="min-w-0 flex-[1_1_160px] sm:max-w-[200px]">
            <select
              aria-label="Filter assignments"
              value={taskFilter}
              onChange={(event) =>
                setTaskFilter(
                  event.target.value as TaskFilter
                )
              }
              className={inputClass}
            >
              <option value="all">
                All active tables
              </option>

              <option value="unassigned">
                Unassigned
              </option>

              <option value="service">
                Service
              </option>

              <option value="cleaning">
                Cleaning
              </option>
            </select>
          </div>
        </div>

        {!ready ? (
          <EmptyState
            message={
              loading
                ? "Loading table assignments..."
                : "Table information unavailable."
            }
          />
        ) : visibleTasks.length === 0 ? (
          <EmptyState message="No matching assignments." />
        ) : (
          <div className="divide-y divide-neutral-100">
            {visibleTasks.map((table) => {
              const selected =
                selectedWaiters[table.table_id] ?? "";

              const validSelection = staff.some(
                (waiter) =>
                  waiter.username === selected &&
                  selected !== table.assigned_waiter
              );

              const pending =
                pendingAction?.tableId ===
                table.table_id;

              const remaining =
                table.response_remaining_seconds;

              return (
                <article
                  key={table.table_id}
                  className="flex min-w-0 flex-wrap items-center gap-4 py-4"
                >
                  <div className="min-w-0 flex-[1_1_200px]">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="!m-0 break-all text-sm font-semibold text-heading">
                        {table.table_id}
                      </h3>

                      <StatusBadge
                        state={table.state}
                      />
                    </div>

                    <p className="!mb-0 !mt-2 break-all text-xs text-muted">
                      Waiter:{" "}
                      {table.assigned_waiter === undefined
                        ? "Unavailable"
                        : table.assigned_waiter ||
                          "Unassigned"}
                    </p>

                    {needsService(table) &&
                      !table.waiter_arrived_at &&
                      typeof remaining === "number" &&
                      Number.isFinite(remaining) && (
                        <p className="!mb-0 !mt-1 text-xs text-amber-700">
                          Response remaining:{" "}
                          {Math.max(
                            0,
                            Math.floor(remaining)
                          )}
                          s
                        </p>
                      )}
                  </div>

                  <div className="flex min-w-0 flex-[1_1_300px] flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-[1_1_180px]">
                      <select
                        aria-label={`Assign waiter to ${table.table_id}`}
                        value={
                          validSelection ? selected : ""
                        }
                        disabled={!actionsEnabled}
                        onChange={(event) => {
                          const username =
                            event.target.value;

                          setSelectedWaiters(
                            (previous) => ({
                              ...previous,
                              [table.table_id]: username,
                            })
                          );

                          setFeedback(null);
                          clearActionError();
                        }}
                        className={inputClass}
                      >
                        <option value="">
                          Select waiter
                        </option>

                        {assignmentOptions.map(
                          (waiter) => (
                            <option
                              key={waiter.username}
                              value={waiter.username}
                              disabled={
                                waiter.username ===
                                table.assigned_waiter
                              }
                            >
                              {waiter.username} (
                              {waiter.assigned.length} assigned)
                            </option>
                          )
                        )}
                      </select>
                    </div>

                    <Button
                      type="button"
                      disabled={
                        !actionsEnabled ||
                        !validSelection
                      }
                      loading={pending}
                      loadingText="Saving..."
                      onClick={() =>
                        requestAssignment(
                          table.table_id
                        )
                      }
                      className="w-full sm:w-auto"
                    >
                      {table.assigned_waiter
                        ? "Reassign"
                        : "Assign"}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmation !== null}
        title="Confirm assignment"
        message={
          confirmation
            ? `Assign ${confirmation.username} to ${confirmation.tableId}?`
            : ""
        }
        confirmText="Confirm"
        cancelText="Cancel"
        onConfirm={() => {
          void confirmAssignment();
        }}
        onCancel={() => {
          if (!actionLock.current) {
            setConfirmation(null);
          }
        }}
      />
    </main>
  );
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
      className="h-4 w-4"
    >
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

export default TeamManagement;