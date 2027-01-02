// Shared types used across the TableSense application.

export type UserRole = "manager" | "waiter";

export type TState =
  | "FREE"
  | "OCCUPIED"
  | "SERVICE_DUE"
  | "EATING"
  | "NEEDS_CLEARING"
  | "READY";

export type AlertLevel = "info" | "warning" | "critical";

export type LayoutShape = "round" | "rect";

export type TableServiceAction =
  | "assign"
  | "arrived"
  | "served"
  | "cleaned";


// Authentication

export interface User {
  username: string;
  role: UserRole;
  restaurant_id?: number;
  restaurant_name?: string;
  is_owner?: boolean;
  is_super_admin?: boolean;
}


// Restaurant tables

export interface Table {
  table_id: string;
  state: TState;
  raw_state: TState;

  since: string | null;
  seated_since: string | null;
  seated_seconds: number;

  service_due: boolean;
  served: boolean;

  people_count: number;
  dishes_detected: boolean;
  confidence: number;

  assigned_waiter?: string | null;
  waiter_arrived_at?: string | null;
  response_remaining_seconds?: number;
}

export interface TableSnapshot extends Table {
  assigned_waiter: string | null;
  waiter_arrived_at: string | null;
  response_remaining_seconds: number;
}

export interface TablesResponse {
  tables: TableSnapshot[];
  queue_count: number;
}


// Alerts

export interface Alert {
  id: number;
  type: string;
  level: AlertLevel;
  role: string;
  table_id: string;
  message: string;
  ts: string;
  resolved: boolean;
}


// Restaurant layout

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface LayoutTable extends LayoutPoint {
  id: string;
  shape: LayoutShape;
  seats: number;
}

export interface Layout {
  width: number;
  height: number;
  door: LayoutPoint;
  tables: LayoutTable[];
}


// Waiting queue

export interface QueueInfo {
  queue_count: number;
  next_free_table: string | null;
  eta_minutes: number | null;
  median_dining_minutes: number;
}


// Waiter management

export interface Waiter {
  username: string;
}

export interface AssignWaiterRequest {
  waiter_username: string;
}


// Table status labels

export const STATE_LABEL: Record<TState, string> = {
  FREE: "Free",
  OCCUPIED: "Occupied",
  SERVICE_DUE: "Needs service",
  EATING: "Eating",
  NEEDS_CLEARING: "To clear",
  READY: "Ready",
};


// Shared status colors for 2D and 3D views.

export const STATE_COLOR: Record<TState, string> = {
  FREE: "#22c55e",
  OCCUPIED: "#3b82f6",
  SERVICE_DUE: "#ef4444",
  EATING: "#6366f1",
  NEEDS_CLEARING: "#f59e0b",
  READY: "#14b8a6",
};