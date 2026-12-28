import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ReactNode } from "react";

import { expireSession, getToken } from "./api";
import { useAuth } from "./auth";

import { tableService } from "./services/table.service";

import {
  WEBSOCKET_CONFIG,
  createInitialLiveState,
  parseWebSocketMessage,
} from "./types/websocket.types";

import type {
  LiveState,
  WebSocketConnectionInfo,
  WebSocketConnectionState,
} from "./types/websocket.types";


// Preserve the existing useLive() interface while
// exposing additional connection and refresh information.

export interface LiveContextValue extends LiveState {
  refresh: () => Promise<void>;

  reconnect: () => void;
}

interface LiveProviderProps {
  children: ReactNode;
}


const POLL_INTERVAL = 2_000;

const LAYOUT_REFRESH_INTERVAL = 60_000;

const CONNECTION_TIMEOUT = 10_000;

const REQUEST_TIMEOUT = 10_000;


const LiveContext = createContext<LiveContextValue>({
  ...createInitialLiveState(),

  refresh: async () => {},

  reconnect: () => {},
});


export function useLive(): LiveContextValue {
  return useContext(LiveContext);
}


// Build the original backend WebSocket URL.
// Keep authentication tokens on the same origin.

function getWebSocketUrl(token: string): string {
  const url = new URL(
    WEBSOCKET_CONFIG.path,
    window.location.origin
  );

  url.protocol =
    window.location.protocol === "https:"
      ? "wss:"
      : "ws:";

  if (token) {
    url.searchParams.set("token", token);
  }

  return url.toString();
}


function getErrorMessage(
  error: unknown
): string {
  return error instanceof Error
    ? error.message
    : "Unable to retrieve restaurant information.";
}


function now(): string {
  return new Date().toISOString();
}


export function LiveProvider({
  children,
}: LiveProviderProps) {
  const {
    user,
    ready: authReady,
    authEnabled,
  } = useAuth();

  const username = user?.username;
  const role = user?.role;

  const [state, setState] = useState<LiveState>(
    createInitialLiveState
  );

  const refreshRef = useRef<
    () => Promise<void>
  >(async () => {});

  const reconnectRef = useRef<
    () => void
  >(() => {});


  const refresh = useCallback(async () => {
    await refreshRef.current();
  }, []);


  const reconnect = useCallback(() => {
    reconnectRef.current();
  }, []);


  useEffect(() => {
    setState(createInitialLiveState());

    if (!authReady) {
      return;
    }

    if (authEnabled && !username) {
      setState((previous) => ({
        ...previous,
        loading: false,
      }));

      return;
    }

    // Each effect owns its own lifecycle.
    // Old callbacks cannot update a newly mounted provider.

    let disposed = false;

    let socket: WebSocket | null = null;

    let reconnectTimer: number | undefined;

    let connectionTimer: number | undefined;

    let heartbeatTimer: number | undefined;

    let pollTimer: number | undefined;

    let layoutTimer: number | undefined;

    let reconnectAttempts = 0;

    let unauthorized = false;

    let tablesReceived = false;

    let alertsReceived = false;

    let layoutReceived = false;

    let socketTablesReceived = false;

    let socketAlertsReceived = false;


    // Version counters prevent older HTTP responses
    // from replacing newer WebSocket snapshots.

    let tableVersion = 0;

    let alertVersion = 0;

    let layoutVersion = 0;


    let refreshPromise: Promise<void> | null = null;

    let layoutPromise: Promise<void> | null = null;


    const activeRequests =
      new Set<AbortController>();


    function updateState(
      update: (previous: LiveState) => LiveState
    ) {
      if (!disposed) {
        setState(update);
      }
    }


    function updateReadiness() {
      const ready =
        tablesReceived &&
        alertsReceived &&
        layoutReceived;

      updateState((previous) => ({
        ...previous,

        ready,

        loading: false,

        error: ready
          ? null
          : previous.error,
      }));
    }


    function updateConnection(
      status: WebSocketConnectionState,

      changes: Partial<
        WebSocketConnectionInfo
      > = {}
    ) {
      const connected =
        status === "connected";

      updateState((previous) => ({
        ...previous,

        connected,

        connection: {
          ...previous.connection,

          ...changes,

          state: status,

          connected,

          reconnectAttempts,
        },
      }));
    }


    function reportError(
      message: string
    ) {
      updateState((previous) => ({
        ...previous,

        error: message,

        loading: false,
      }));
    }


    function isCurrentSocket(
      candidate: WebSocket
    ): boolean {
      return (
        !disposed &&
        socket === candidate
      );
    }


    function isSocketOpen(): boolean {
      return (
        socket?.readyState ===
        WebSocket.OPEN
      );
    }


    function clearReconnectTimer() {
      if (reconnectTimer !== undefined) {
        window.clearTimeout(
          reconnectTimer
        );

        reconnectTimer = undefined;
      }
    }


    function clearConnectionTimer() {
      if (connectionTimer !== undefined) {
        window.clearTimeout(
          connectionTimer
        );

        connectionTimer = undefined;
      }
    }


    function clearHeartbeat() {
      if (heartbeatTimer !== undefined) {
        window.clearInterval(
          heartbeatTimer
        );

        heartbeatTimer = undefined;
      }
    }


    function closeSocket() {
      clearConnectionTimer();

      clearHeartbeat();

      const current = socket;

      socket = null;

      if (!current) {
        return;
      }

      // Detach callbacks before closing.
      // Cleanup must never schedule a reconnection.

      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;

      if (
        current.readyState === WebSocket.OPEN ||
        current.readyState === WebSocket.CONNECTING
      ) {
        current.close();
      }
    }


    async function runRequest<T>(
      request: (
        signal: AbortSignal
      ) => Promise<T>
    ): Promise<T> {
      const controller =
        new AbortController();

      activeRequests.add(controller);

      const timeout = window.setTimeout(
        () => controller.abort(),
        REQUEST_TIMEOUT
      );

      try {
        return await request(
          controller.signal
        );
      } finally {
        window.clearTimeout(timeout);

        activeRequests.delete(
          controller
        );
      }
    }


    // Load the original backend layout.
    // No frontend-generated table coordinates are used.

    function refreshLayout(): Promise<void> {
      if (disposed || unauthorized) {
        return Promise.resolve();
      }

      if (layoutPromise) {
        return layoutPromise;
      }

      const version = ++layoutVersion;

      layoutPromise = (async () => {
        try {
          const layout = await runRequest(
            tableService.getLayout
          );

          if (
            disposed ||
            version !== layoutVersion
          ) {
            return;
          }

          layoutReceived = true;

          updateState((previous) => ({
            ...previous,
            layout,
          }));

          updateReadiness();
        } catch (error) {
          if (!disposed) {
            reportError(
              getErrorMessage(error)
            );
          }
        } finally {
          layoutPromise = null;
        }
      })();

      return layoutPromise;
    }


    let visibleTableIds: string | undefined;

    function syncVisibleTables(tables: { table_id: string }[]) {
      const ids = tables.map(table => table.table_id).join(",");
      if (visibleTableIds !== undefined && ids !== visibleTableIds) {
        void refreshLayout();
        if (role === "waiter") void refreshAlerts();
      }
      visibleTableIds = ids;
    }

    // REST fallback for table and queue snapshots.

    async function refreshTables() {
      if (disposed || unauthorized) {
        return;
      }

      const version = tableVersion;

      try {
        const response = await runRequest(
          tableService.getTables
        );

        if (
          disposed ||
          version !== tableVersion
        ) {
          return;
        }

        tableVersion++;

        tablesReceived = true;
        syncVisibleTables(response.tables);

        updateState((previous) => ({
          ...previous,

          tables: response.tables,

          queueCount: response.queue_count,

          lastTableUpdateAt: now(),
        }));

        updateReadiness();
      } catch (error) {
        if (
          !disposed &&
          version === tableVersion
        ) {
          reportError(
            getErrorMessage(error)
          );
        }
      }
    }


    // REST fallback for alerts.

    async function refreshAlerts() {
      if (disposed || unauthorized) {
        return;
      }

      const version = alertVersion;

      try {
        const alerts = await runRequest(
          tableService.getAlerts
        );

        if (
          disposed ||
          version !== alertVersion
        ) {
          return;
        }

        alertVersion++;

        alertsReceived = true;

        updateState((previous) => ({
          ...previous,

          alerts,

          lastAlertUpdateAt: now(),
        }));

        updateReadiness();
      } catch (error) {
        if (
          !disposed &&
          version === alertVersion
        ) {
          reportError(
            getErrorMessage(error)
          );
        }
      }
    }


    // Prevent overlapping polling requests.

    function refreshLiveData(
      force = false
    ): Promise<void> {
      if (disposed || unauthorized) {
        return Promise.resolve();
      }

      if (refreshPromise) {
        return refreshPromise;
      }

      const requests: Promise<void>[] = [];

      const connected = isSocketOpen();

      if (
        force ||
        !connected ||
        !socketTablesReceived
      ) {
        requests.push(
          refreshTables()
        );
      }

      if (
        force ||
        !connected ||
        !socketAlertsReceived
      ) {
        requests.push(
          refreshAlerts()
        );
      }

      if (
        force ||
        !layoutReceived
      ) {
        requests.push(
          refreshLayout()
        );
      }

      if (requests.length === 0) {
        return Promise.resolve();
      }

      refreshPromise = Promise.allSettled(
        requests
      )
        .then(() => {
          if (!disposed) {
            updateReadiness();
          }
        })
        .finally(() => {
          refreshPromise = null;
        });

      return refreshPromise;
    }


    // Only one reconnect timer may exist.

    function scheduleReconnect() {
      if (
        disposed ||
        unauthorized ||
        reconnectTimer !== undefined
      ) {
        return;
      }

      const delay = Math.min(
        WEBSOCKET_CONFIG.initialReconnectDelay *
          2 ** Math.min(reconnectAttempts, 10),

        WEBSOCKET_CONFIG.maxReconnectDelay
      );

      reconnectAttempts++;

      updateConnection("reconnecting");

      reconnectTimer = window.setTimeout(
        () => {
          reconnectTimer = undefined;

          connect();
        },
        delay
      );
    }


    // The original backend accepts plain text "ping".
    // It does not require a JSON heartbeat payload.

    function startHeartbeat(
      current: WebSocket
    ) {
      clearHeartbeat();

      heartbeatTimer = window.setInterval(
        () => {
          if (
            !isCurrentSocket(current) ||
            current.readyState !== WebSocket.OPEN
          ) {
            return;
          }

          try {
            current.send(
              WEBSOCKET_CONFIG.heartbeatMessage
            );
          } catch {
            current.close();
          }
        },

        WEBSOCKET_CONFIG.heartbeatInterval
      );
    }


    function connect() {
      if (disposed || unauthorized) {
        return;
      }

      if (
        socket?.readyState === WebSocket.OPEN ||
        socket?.readyState === WebSocket.CONNECTING
      ) {
        return;
      }

      clearReconnectTimer();

      closeSocket();

      const token = authEnabled ? getToken() : "";
      if (authEnabled && !token) {
        unauthorized = true;

        updateConnection("unauthorized", {
          error: "Authentication is required.",
        });

        return;
      }

      socketTablesReceived = false;

      socketAlertsReceived = false;

      updateConnection(
        reconnectAttempts > 0
          ? "reconnecting"
          : "connecting",

        {
          error: null,
          closeCode: null,
        }
      );

      let current: WebSocket;

      try {
        current = new WebSocket(
          getWebSocketUrl(token)
        );
      } catch {
        updateConnection("error", {
          error: "Unable to open the live connection.",
        });

        scheduleReconnect();

        return;
      }

      socket = current;


      connectionTimer = window.setTimeout(
        () => {
          if (
            isCurrentSocket(current) &&
            current.readyState === WebSocket.CONNECTING
          ) {
            closeSocket();

            updateConnection("error", {
              error: "Live connection timed out.",
            });

            void refreshLiveData();

            scheduleReconnect();
          }
        },

        CONNECTION_TIMEOUT
      );


      current.onopen = () => {
        if (!isCurrentSocket(current)) {
          return;
        }

        clearConnectionTimer();

        reconnectAttempts = 0;

        updateConnection("connected", {
          lastConnectedAt: now(),

          error: null,

          closeCode: null,
        });

        startHeartbeat(current);
      };


      current.onmessage = (event) => {
        if (!isCurrentSocket(current)) {
          return;
        }

        const result =
          parseWebSocketMessage(event.data);

        if (!result.ok) {
          // Reject malformed data without clearing
          // the last valid restaurant snapshot.

          console.warn(
            "TableSense live message rejected:",
            result.reason
          );

          return;
        }

        const message = result.message;

        const timestamp = now();


        if (message.type === "tables") {
          tableVersion++;

          tablesReceived = true;

          socketTablesReceived = true;
          syncVisibleTables(message.data);

          updateState((previous) => ({
            ...previous,

            tables: message.data,

            queueCount: message.queue_count,

            lastTableUpdateAt: timestamp,

            connection: {
              ...previous.connection,

              lastMessageAt: timestamp,
            },
          }));
        }


        if (message.type === "alerts") {
          alertVersion++;

          alertsReceived = true;

          socketAlertsReceived = true;

          updateState((previous) => ({
            ...previous,

            alerts: message.data,

            lastAlertUpdateAt: timestamp,

            connection: {
              ...previous.connection,

              lastMessageAt: timestamp,
            },
          }));
        }

        updateReadiness();
      };


      current.onerror = () => {
        if (!isCurrentSocket(current)) {
          return;
        }

        updateConnection("error", {
          error: "The live connection encountered an error.",
        });

        // The close handler manages reconnection.
        current.close();
      };


      current.onclose = (event) => {
        if (!isCurrentSocket(current)) {
          return;
        }

        clearConnectionTimer();

        clearHeartbeat();

        socket = null;

        socketTablesReceived = false;

        socketAlertsReceived = false;

        if (
          event.code ===
          WEBSOCKET_CONFIG.unauthorizedCloseCode
        ) {
          expireSession(token);
          unauthorized = true;

          updateConnection("unauthorized", {
            closeCode: event.code,

            lastDisconnectedAt: now(),

            error: "The live session is unauthorized.",
          });

          return;
        }

        updateConnection("disconnected", {
          closeCode: event.code,

          lastDisconnectedAt: now(),
        });

        // Keep the last known data visible and
        // retrieve updated snapshots through REST.

        void refreshLiveData();

        scheduleReconnect();
      };
    }


    // Allow pages to request a manual refresh.

    refreshRef.current = () => {
      return refreshLiveData(true);
    };


    reconnectRef.current = () => {
      if (disposed) {
        return;
      }

      unauthorized = false;

      reconnectAttempts = 0;

      clearReconnectTimer();

      closeSocket();

      updateConnection("connecting");

      connect();

      void refreshLiveData(true);
    };


    // Recover promptly when the browser reconnects.

    function handleOnline() {
      if (disposed || unauthorized) {
        return;
      }

      clearReconnectTimer();

      connect();

      void refreshLiveData();
    }


    function handleOffline() {
      if (disposed) {
        return;
      }

      clearReconnectTimer();

      closeSocket();

      socketTablesReceived = false;

      socketAlertsReceived = false;

      updateConnection("disconnected", {
        lastDisconnectedAt: now(),

        error: "The browser is offline.",
      });
    }


    window.addEventListener(
      "online",
      handleOnline
    );

    window.addEventListener(
      "offline",
      handleOffline
    );


    // Initial REST snapshot and WebSocket connection.

    void refreshLiveData(true);

    connect();


    // REST polling is used when live snapshots
    // are unavailable or the socket is disconnected.

    pollTimer = window.setInterval(
      () => {
        if (
          !disposed &&
          !unauthorized &&
          navigator.onLine
        ) {
          void refreshLiveData();
        }
      },

      POLL_INTERVAL
    );


    // Layout changes are retrieved through REST.
    // The original backend does not broadcast layout messages.

    layoutTimer = window.setInterval(
      () => {
        if (
          !disposed &&
          !unauthorized &&
          navigator.onLine
        ) {
          void refreshLayout();
        }
      },

      LAYOUT_REFRESH_INTERVAL
    );


    // StrictMode-safe cleanup.

    return () => {
      disposed = true;

      tableVersion++;

      alertVersion++;

      layoutVersion++;

      clearReconnectTimer();

      clearConnectionTimer();

      clearHeartbeat();

      if (pollTimer !== undefined) {
        window.clearInterval(
          pollTimer
        );
      }

      if (layoutTimer !== undefined) {
        window.clearInterval(
          layoutTimer
        );
      }

      for (const controller of activeRequests) {
        controller.abort();
      }

      activeRequests.clear();

      window.removeEventListener(
        "online",
        handleOnline
      );

      window.removeEventListener(
        "offline",
        handleOffline
      );

      closeSocket();

      refreshRef.current = async () => {};

      reconnectRef.current = () => {};
    };
  }, [
    authReady,
    authEnabled,
    username,
    role,
  ]);


  return (
    <LiveContext.Provider
      value={{
        ...state,

        refresh,

        reconnect,
      }}
    >
      {children}
    </LiveContext.Provider>
  );
}

export default LiveProvider;