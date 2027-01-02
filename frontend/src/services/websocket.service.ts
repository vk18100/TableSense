import { getToken } from "./api";
import { authenticateSocket, buildWebSocketUrl } from "./liveSocket";

export { buildWebSocketUrl } from "./liveSocket";

import {
  WEBSOCKET_CONFIG,
  parseWebSocketMessage,
  createInitialConnectionInfo,
} from "../types/websocket.types";

import type {
  WebSocketOptions,
  WebSocketHandlers,
  WebSocketConnectionInfo,
  WebSocketMessage,
} from "../types/websocket.types";


// Keep invalid timer settings from creating
// excessively frequent connection attempts.

function positiveNumber(
  value: number | undefined,
  fallback: number
): number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0
  )
    ? value
    : fallback;
}


// Shared WebSocket connection manager.

export class WebSocketService {
  private socket: WebSocket | null = null;

  private heartbeatTimer: number | null = null;

  private reconnectTimer: number | null = null;

  private connectionTimer: number | null = null;

  private active = false;

  // Each connection receives its own generation.
  // Old socket callbacks cannot update a new session.
  private generation = 0;

  private connection =
    createInitialConnectionInfo();

  private handlers: WebSocketHandlers;

  private readonly options: WebSocketOptions;

  private readonly heartbeatInterval: number;

  private readonly initialReconnectDelay: number;

  private readonly maxReconnectDelay: number;

  private readonly connectionTimeout = 15_000;

  private reconnectDelay: number;


  constructor(
    options: WebSocketOptions = {},
    handlers: WebSocketHandlers = {}
  ) {
    this.options = options;
    this.handlers = handlers;

    this.heartbeatInterval = Math.max(
      1_000,
      positiveNumber(
        options.heartbeatInterval,
        WEBSOCKET_CONFIG.heartbeatInterval
      )
    );

    this.initialReconnectDelay = Math.max(
      500,
      positiveNumber(
        options.initialReconnectDelay,
        WEBSOCKET_CONFIG.initialReconnectDelay
      )
    );

    this.maxReconnectDelay = Math.max(
      this.initialReconnectDelay,
      positiveNumber(
        options.maxReconnectDelay,
        WEBSOCKET_CONFIG.maxReconnectDelay
      )
    );

    this.reconnectDelay =
      this.initialReconnectDelay;
  }


  // Update callbacks without opening another socket.

  setHandlers(
    handlers: WebSocketHandlers
  ): void {
    this.handlers = handlers;
  }


  getConnectionInfo():
    WebSocketConnectionInfo {
    return {
      ...this.connection,
    };
  }


  isConnected(): boolean {
    return (
      this.active &&
      this.connection.connected &&
      this.socket?.readyState === WebSocket.OPEN
    );
  }


  isActive(): boolean {
    return this.active;
  }


  // Start only one connection per service instance.

  connect(): void {
    if (this.active) {
      return;
    }

    this.active = true;

    this.reconnectDelay =
      this.initialReconnectDelay;

    this.updateConnection({
      state: "connecting",
      connected: false,
      reconnectAttempts: 0,
      closeCode: null,
      error: null,
    });

    if (!this.active) {
      return;
    }

    this.openSocket();
  }


  // Create a new socket using the latest session token.

  private openSocket(): void {
    if (!this.active || this.socket) {
      return;
    }

    this.clearReconnectTimer();

    const generation = ++this.generation;

    let url: string;
    let token: string | null;

    try {
      token = this.options.getToken
        ? this.options.getToken()
        : getToken();

      url = buildWebSocketUrl(this.options.url);
    } catch {
      this.active = false;

      this.reportError(
        new Error(
          "Unable to configure the live connection."
        )
      );

      return;
    }

    let socket: WebSocket;

    try {
      socket = new WebSocket(url);
    } catch {
      this.reportError(
        new Error(
          "Unable to create the live connection."
        )
      );

      this.scheduleReconnect();

      return;
    }

    this.socket = socket;

    this.startConnectionTimeout(
      socket,
      generation
    );


    let ready = false;
    socket.onopen = () => {
      if (this.isCurrentSocket(socket, generation)) authenticateSocket(socket, token);
    };

    const authenticated = () => {
      if (
        !this.isCurrentSocket(
          socket,
          generation
        )
      ) {
        return;
      }

      this.clearConnectionTimer();

      this.reconnectDelay =
        this.initialReconnectDelay;

      this.updateConnection({
        state: "connected",

        connected: true,

        reconnectAttempts: 0,

        lastConnectedAt:
          new Date().toISOString(),

        closeCode: null,

        error: null,
      });

      if (
        !this.isCurrentSocket(
          socket,
          generation
        )
      ) {
        return;
      }

      this.startHeartbeat(
        socket,
        generation
      );

      this.handlers.onOpen?.();
    };


    // Validate every incoming backend message.

    socket.onmessage = (event) => {
      if (
        !this.isCurrentSocket(
          socket,
          generation
        )
      ) {
        return;
      }

      const result =
        parseWebSocketMessage(event.data);

      if (!result.ok) {
        this.handlers.onInvalidMessage?.(
          result.reason
        );

        return;
      }

      if (!ready) {
        ready = true;
        authenticated();
        if (!this.isCurrentSocket(socket, generation)) return;
      }

      this.updateConnection({
        lastMessageAt:
          new Date().toISOString(),
      });

      if (
        this.isCurrentSocket(
          socket,
          generation
        )
      ) {
        this.dispatchMessage(result.message);
      }
    };


    // Browser WebSocket errors do not expose
    // detailed HTTP handshake information.

    socket.onerror = () => {
      if (
        !this.isCurrentSocket(
          socket,
          generation
        )
      ) {
        return;
      }

      this.reportError(
        new Error(
          "The live connection encountered an error."
        )
      );

      // The close event handles reconnection.
      // Do not create another socket here.
    };


    // Handle disconnects and session rejection.

    socket.onclose = (event) => {
      if (
        !this.isCurrentSocket(
          socket,
          generation
        )
      ) {
        return;
      }

      this.clearHeartbeatTimer();
      this.clearConnectionTimer();

      this.detachSocketHandlers(socket);

      this.socket = null;

      const unauthorized =
        event.code ===
        WEBSOCKET_CONFIG.unauthorizedCloseCode;

      if (unauthorized) {
        this.active = false;

        this.clearReconnectTimer();

        this.updateConnection({
          state: "unauthorized",

          connected: false,

          lastDisconnectedAt:
            new Date().toISOString(),

          closeCode: event.code,

          error: "The live session was rejected.",
        });

        this.handlers.onClose?.(event);

        this.handlers.onUnauthorized?.();

        return;
      }

      this.updateConnection({
        state: "disconnected",

        connected: false,

        lastDisconnectedAt:
          new Date().toISOString(),

        closeCode: event.code,
      });

      this.handlers.onClose?.(event);

      this.scheduleReconnect();
    };
  }


  // Dispatch only messages supported by the
  // existing Python backend.

  private dispatchMessage(
    message: WebSocketMessage
  ): void {
    const generation = this.generation;

    this.handlers.onMessage?.(message);

    if (
      !this.active ||
      generation !== this.generation
    ) {
      return;
    }

    switch (message.type) {
      case "tables":
        this.handlers.onTables?.(message);
        break;

      case "alerts":
        this.handlers.onAlerts?.(message);
        break;
    }
  }


  // Prevent stale socket callbacks after logout,
  // reconnect or React StrictMode cleanup.

  private isCurrentSocket(
    socket: WebSocket,
    generation: number
  ): boolean {
    return (
      this.active &&
      this.socket === socket &&
      this.generation === generation
    );
  }


  // Existing backend accepts a plain text "ping".
  // It does not provide a corresponding pong message.

  private startHeartbeat(
    socket: WebSocket,
    generation: number
  ): void {
    this.clearHeartbeatTimer();

    this.heartbeatTimer =
      window.setInterval(() => {
        if (
          !this.isCurrentSocket(
            socket,
            generation
          )
        ) {
          return;
        }

        if (
          socket.readyState !== WebSocket.OPEN
        ) {
          return;
        }

        try {
          socket.send(
            WEBSOCKET_CONFIG.heartbeatMessage
          );
        } catch {
          this.reportError(
            new Error(
              "Unable to send the live heartbeat."
            )
          );

          if (
            this.isCurrentSocket(
              socket,
              generation
            )
          ) {
            this.releaseSocket();
            this.scheduleReconnect();
          }
        }
      }, this.heartbeatInterval);
  }


  // Keep the deadline active until the first authenticated update.

  private startConnectionTimeout(
    socket: WebSocket,
    generation: number
  ): void {
    this.clearConnectionTimer();

    this.connectionTimer =
      window.setTimeout(() => {
        this.connectionTimer = null;

        if (
          !this.isCurrentSocket(
            socket,
            generation
          )
        ) {
          return;
        }

        this.releaseSocket();

        this.reportError(
          new Error(
            "The live connection timed out."
          )
        );

        this.scheduleReconnect();
      }, this.connectionTimeout);
  }


  // Reconnect with exponential backoff.
  // Default sequence: 1s, 2s, 4s, 8s, 10s.

  private scheduleReconnect(): void {
    if (
      !this.active ||
      this.socket ||
      this.reconnectTimer !== null
    ) {
      return;
    }

    if (
      this.options.autoReconnect === false
    ) {
      this.active = false;

      this.updateConnection({
        state: "disconnected",
        connected: false,
      });

      return;
    }

    const delay = this.reconnectDelay;

    this.reconnectDelay = Math.min(
      delay * 2,
      this.maxReconnectDelay
    );

    const generation = this.generation;

    this.reconnectTimer =
      window.setTimeout(() => {
        this.reconnectTimer = null;

        if (
          !this.active ||
          generation !== this.generation
        ) {
          return;
        }

        this.openSocket();
      }, delay);

    this.updateConnection({
      state: "reconnecting",

      connected: false,

      reconnectAttempts:
        this.connection.reconnectAttempts + 1,
    });
  }


  // Manually restart the live connection.

  reconnect(): void {
    this.disconnect();

    this.connect();
  }


  // Stop the connection and all background timers.
  // Safe to call more than once.

  disconnect(): void {
    this.active = false;

    this.clearReconnectTimer();

    this.releaseSocket();

    this.reconnectDelay =
      this.initialReconnectDelay;

    this.updateConnection({
      state: "disconnected",

      connected: false,

      reconnectAttempts: 0,

      lastDisconnectedAt:
        new Date().toISOString(),

      closeCode: null,

      error: null,
    });
  }


  // Remove all socket callbacks before closing.
  // This prevents cleanup from scheduling a reconnect.

  private releaseSocket(): void {
    this.generation++;

    this.clearHeartbeatTimer();
    this.clearConnectionTimer();

    const socket = this.socket;

    this.socket = null;

    if (!socket) {
      return;
    }

    this.detachSocketHandlers(socket);

    if (
      socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING
    ) {
      socket.close(
        1000,
        "Client disconnected"
      );
    }
  }


  private detachSocketHandlers(
    socket: WebSocket
  ): void {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
  }


  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(
        this.heartbeatTimer
      );

      this.heartbeatTimer = null;
    }
  }


  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(
        this.reconnectTimer
      );

      this.reconnectTimer = null;
    }
  }


  private clearConnectionTimer(): void {
    if (this.connectionTimer !== null) {
      window.clearTimeout(
        this.connectionTimer
      );

      this.connectionTimer = null;
    }
  }


  // Keep connection metadata separate from
  // actual restaurant and AI/ML information.

  private updateConnection(
    changes: Partial<WebSocketConnectionInfo>
  ): void {
    this.connection = {
      ...this.connection,
      ...changes,
    };

    this.handlers.onConnectionChange?.(
      this.getConnectionInfo()
    );
  }


  private reportError(
    error: Error
  ): void {
    this.updateConnection({
      state: "error",

      connected: this.isConnected(),

      error: error.message,
    });

    this.handlers.onError?.(error);
  }


  // Final cleanup when the provider is unmounted.

  destroy(): void {
    this.handlers = {};

    this.disconnect();
  }
}


// Create one service instance inside LiveProvider.
// Individual pages must not create their own connections.

export function createWebSocketService(
  options: WebSocketOptions = {},
  handlers: WebSocketHandlers = {}
): WebSocketService {
  return new WebSocketService(
    options,
    handlers
  );
}

export default WebSocketService;