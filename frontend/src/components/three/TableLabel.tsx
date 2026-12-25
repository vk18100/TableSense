import { memo } from "react";
import { Html } from "@react-three/drei";
import { useThree } from "@react-three/fiber";

import { STATE_COLOR, STATE_LABEL } from "../../types";

import {
  getReportedConfidencePercent,
} from "../../types/table.types";

import type { FloorTable } from "../../types/table.types";

export type TableLabelMode =
  | "auto"
  | "compact"
  | "detailed"
  | "hidden";

export type LabelPosition = [number, number, number];

export interface TableLabelProps {
  table: FloorTable;
  position?: LabelPosition;
  mode?: TableLabelMode;
  selected?: boolean;
  connected?: boolean;
  visible?: boolean;
  showGuests?: boolean;
  showCapacity?: boolean;
  showWaiter?: boolean;
  showDishes?: boolean;
  showConfidence?: boolean;
  showDuration?: boolean;
  distanceFactor?: number;
  onSelect?: (table: FloorTable) => void;
  className?: string;
}

const DEFAULT_POSITION: LabelPosition = [0, 1.5, 0];

const UNKNOWN_COLOR = "#A3A3A3";
const OFFLINE_COLOR = "#94A3B8";

function isValidCapacity(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0
  );
}

function isValidGuestCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0
  );
}

export function formatTableDuration(
  seconds?: number | null
): string {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds < 0
  ) {
    return "Unavailable";
  }

  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;

  return `${total}s`;
}

export function formatGuestCount(
  guestCount: number,
  capacity?: number | null
): string {
  if (!isValidGuestCount(guestCount)) {
    return "Unavailable";
  }

  return isValidCapacity(capacity)
    ? `${guestCount} / ${capacity}`
    : String(guestCount);
}

export function resolveTableLabelMode(
  mode: TableLabelMode,
  selected: boolean,
  viewportWidth: number
): Exclude<TableLabelMode, "auto"> {
  if (mode !== "auto") return mode;

  if (selected) return "detailed";

  return viewportWidth < 768
    ? "compact"
    : "detailed";
}

function getTableName(table: FloorTable) {
  return table.name?.trim() || table.id;
}

function getStateLabel(table: FloorTable) {
  return STATE_LABEL[table.state] ?? "Unknown";
}

function getWaiterLabel(table: FloorTable) {
  if (table.waiter === undefined) {
    return "Unavailable";
  }

  return table.waiter ?? "Unassigned";
}

function getDishesLabel(table: FloorTable) {
  if (table.dishesPresent === true) {
    return "Detected";
  }

  if (table.dishesPresent === false) {
    return "Not detected";
  }

  return "Unavailable";
}

interface StatusIndicatorProps {
  color: string;
  connected: boolean;
}

export const StatusIndicator = memo(function StatusIndicator({
  color,
  connected,
}: StatusIndicatorProps) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{
        backgroundColor: connected
          ? color
          : OFFLINE_COLOR,
      }}
    />
  );
});

interface LabelInfoRowProps {
  label: string;
  value: string;
  warning?: boolean;
}

export const LabelInfoRow = memo(function LabelInfoRow({
  label,
  value,
  warning = false,
}: LabelInfoRowProps) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <span className="min-w-0 break-words text-[11px] leading-relaxed text-muted">
        {label}
      </span>

      <span
        title={value}
        className={`max-w-[110px] min-w-0 break-words text-right text-[11px] font-medium leading-relaxed tabular-nums ${
          warning
            ? "text-red-600"
            : "text-heading"
        }`}
      >
        {value}
      </span>
    </div>
  );
});

interface CompactLabelProps {
  table: FloorTable;
  color: string;
  connected: boolean;
  selected: boolean;
  showGuests: boolean;
  showCapacity: boolean;
}

export const CompactTableLabel = memo(
  function CompactTableLabel({
    table,
    color,
    connected,
    selected,
    showGuests,
    showCapacity,
  }: CompactLabelProps) {
    const tableName = getTableName(table);

    const guestLabel = formatGuestCount(
      table.guestCount,
      showCapacity ? table.capacity : undefined
    );

    const capacityLabel = isValidCapacity(table.capacity)
      ? `${table.capacity} seats`
      : "Capacity unavailable";

    return (
      <div
        className={`w-max min-w-[92px] max-w-[150px] rounded-lg border bg-white px-1.5 py-1 text-center shadow-sm ${
          selected
            ? "border-brand-500 ring-2 ring-brand-100"
            : "border-neutral-200"
        }`}
      >
        <div className="flex min-w-0 items-center justify-center gap-1">
          <StatusIndicator
            color={color}
            connected={connected}
          />

          <span
            title={tableName}
            className="min-w-0 truncate text-[13px] font-semibold leading-4 text-heading"
          >
            {tableName}
          </span>

          {showGuests && (
            <span className="shrink-0 text-xs leading-4 tabular-nums text-neutral-600">
              {guestLabel === "Unavailable" ? "—" : guestLabel}
            </span>
          )}
        </div>

        <p className="mb-0 mt-0.5 break-words text-xs font-medium leading-4 text-heading">
          {getStateLabel(table)}
        </p>

        {!showGuests && showCapacity && (
          <p className="mb-0 mt-1 text-[10px] text-muted">
            {capacityLabel}
          </p>
        )}

        {!connected && (
          <p className="mb-0 mt-1.5 text-[10px] font-medium text-amber-700">
            Last received data
          </p>
        )}
      </div>
    );
  }
);

interface DetailedLabelProps extends CompactLabelProps {
  showWaiter: boolean;
  showDishes: boolean;
  showConfidence: boolean;
  showDuration: boolean;
}

export const DetailedTableLabel = memo(
  function DetailedTableLabel({
    table,
    color,
    connected,
    selected,
    showGuests,
    showCapacity,
    showWaiter,
    showDishes,
    showConfidence,
    showDuration,
  }: DetailedLabelProps) {
    const tableName = getTableName(table);

    const confidence = getReportedConfidencePercent(
      table.confidence
    );

    const validConfidence =
      typeof confidence === "number" &&
      Number.isFinite(confidence) &&
      confidence >= 0 &&
      confidence <= 100;

    const capacity = isValidCapacity(table.capacity)
      ? table.capacity
      : null;

    const overCapacity =
      capacity !== null &&
      isValidGuestCount(table.guestCount) &&
      table.guestCount > capacity;

    const isOccupied =
      table.state === "OCCUPIED" ||
      table.state === "SERVICE_DUE" ||
      table.state === "EATING";

    const needsCleaning =
      table.state === "NEEDS_CLEARING";

    const needsService =
      table.state === "SERVICE_DUE" ||
      table.serviceDue === true;

    const hasDetails =
      showGuests ||
      showCapacity ||
      showWaiter ||
      showDishes ||
      showConfidence ||
      (showDuration && isOccupied);

    return (
      <div
        className={`w-[172px] max-w-full overflow-hidden rounded-xl border bg-white text-left shadow-sm ${
          selected
            ? "border-brand-500 ring-2 ring-brand-100"
            : "border-neutral-200"
        }`}
      >
        <div
          aria-hidden="true"
          className="h-[3px] w-full"
          style={{
            backgroundColor: connected
              ? color
              : OFFLINE_COLOR,
          }}
        />

        <div className="min-w-0 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <StatusIndicator
              color={color}
              connected={connected}
            />

            <span
              title={tableName}
              className="min-w-0 flex-1 truncate text-xs font-semibold text-heading"
            >
              {tableName}
            </span>
          </div>

          <p className="mb-0 mt-1.5 break-words text-[11px] font-medium leading-snug text-heading">
            {getStateLabel(table)}
          </p>

          {hasDetails && (
            <div className="mt-2.5 min-w-0 space-y-1.5 border-t border-neutral-100 pt-2.5">
              {showGuests && (
                <LabelInfoRow
                  label="Guests"
                  value={formatGuestCount(
                    table.guestCount,
                    showCapacity
                      ? table.capacity
                      : undefined
                  )}
                  warning={overCapacity}
                />
              )}

              {!showGuests && showCapacity && (
                <LabelInfoRow
                  label="Capacity"
                  value={
                    capacity === null
                      ? "Unavailable"
                      : `${capacity} seats`
                  }
                />
              )}

              {showWaiter && (
                <LabelInfoRow
                  label="Waiter"
                  value={getWaiterLabel(table)}
                />
              )}

              {showDishes && (
                <LabelInfoRow
                  label="Dishes"
                  value={getDishesLabel(table)}
                />
              )}

              {showDuration && isOccupied && (
                <LabelInfoRow
                  label="Seated"
                  value={formatTableDuration(
                    table.seatedSeconds
                  )}
                />
              )}

              {showConfidence && (
                <LabelInfoRow
                  label="Event confidence"
                  value={
                    validConfidence
                      ? `${confidence}%`
                      : "Unavailable"
                  }
                />
              )}
            </div>
          )}

          {needsCleaning ? (
            <p className="mb-0 mt-2.5 rounded-md bg-amber-50 px-2 py-1.5 text-[10px] font-medium leading-snug text-amber-700">
              Cleaning required
            </p>
          ) : needsService ? (
            <p className="mb-0 mt-2.5 rounded-md bg-red-50 px-2 py-1.5 text-[10px] font-medium leading-snug text-red-600">
              Service required
            </p>
          ) : null}

          {showGuests && overCapacity && (
            <p className="mb-0 mt-2 text-[10px] leading-snug text-red-600">
              Seating capacity exceeded
            </p>
          )}
        </div>

        {!connected && (
          <div className="flex items-center gap-1.5 border-t border-amber-100 bg-amber-50 px-3 py-1.5 text-[10px] font-medium text-amber-700">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
            />

            Last received data
          </div>
        )}
      </div>
    );
  }
);

export const TableLabel = memo(function TableLabel({
  table,
  position = DEFAULT_POSITION,
  mode = "auto",
  selected = false,
  connected = true,
  visible = true,
  showGuests = true,
  showCapacity = true,
  showWaiter = true,
  showDishes = true,
  showConfidence = false,
  showDuration = true,
  distanceFactor = 10,
  onSelect,
  className = "",
}: TableLabelProps) {
  const viewportWidth = useThree(
    (state) => state.size.width
  );

  const displayMode = resolveTableLabelMode(
    mode,
    selected,
    viewportWidth
  );

  const color =
    STATE_COLOR[table.state] ?? UNKNOWN_COLOR;

  const labelDistance =
    Number.isFinite(distanceFactor) &&
    distanceFactor > 0
      ? distanceFactor
      : 10;

  if (
    !visible ||
    displayMode === "hidden" ||
    position.length !== 3 ||
    !position.every(Number.isFinite)
  ) {
    return null;
  }

  const markerOnly = displayMode === "compact" && viewportWidth < 640;
  const labelContent =
    markerOnly ? (
      <span className="flex h-5 w-10 items-center justify-center gap-1 rounded-md border border-neutral-200 bg-white text-[10px] font-semibold text-heading shadow-sm">
        <StatusIndicator color={color} connected={connected} />
        <span className="truncate">{table.id}</span>
      </span>
    ) : displayMode === "compact" ? (
      <CompactTableLabel
        table={table}
        color={color}
        connected={connected}
        selected={selected}
        showGuests={showGuests}
        showCapacity={showCapacity}
      />
    ) : (
      <DetailedTableLabel
        table={table}
        color={color}
        connected={connected}
        selected={selected}
        showGuests={showGuests}
        showCapacity={showCapacity}
        showWaiter={showWaiter}
        showDishes={showDishes}
        showConfidence={showConfidence}
        showDuration={showDuration}
      />
    );

  const guestLabel = formatGuestCount(
    table.guestCount,
    showCapacity ? table.capacity : undefined
  );

  const accessibleLabel = [
    `Table ${getTableName(table)}`,
    getStateLabel(table),
    showGuests
      ? guestLabel === "Unavailable"
        ? "Guest count unavailable"
        : `${guestLabel} guests`
      : "",
    !connected ? "Last received data" : "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Html
      position={position}
      center
      distanceFactor={markerOnly ? undefined : labelDistance}
      zIndexRange={
        selected ? [100, 51] : [50, 0]
      }
      style={{
        pointerEvents: onSelect ? "auto" : "none",
        userSelect: "none",
      }}
    >
      {onSelect ? (
        <button
          type="button"
          aria-label={accessibleLabel}
          title={accessibleLabel}
          aria-pressed={selected}
          className={`!m-0 block cursor-pointer !rounded-xl !border-0 !bg-transparent !p-0 text-left !shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${className}`}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(table);
          }}
        >
          {labelContent}
        </button>
      ) : (
        <div className={className}>
          {labelContent}
        </div>
      )}
    </Html>
  );
});

export default TableLabel;