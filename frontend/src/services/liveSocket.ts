import { WEBSOCKET_CONFIG } from "../types/websocket.types";

// Build the existing backend WebSocket URL.
// Use the Vite proxy by default.

export function buildWebSocketUrl(
  customUrl?: string
): string {
  const url = new URL(
    customUrl || WEBSOCKET_CONFIG.path,
    window.location.origin
  );

  if (url.protocol === "http:") {
    url.protocol = "ws:";
  }

  if (url.protocol === "https:") {
    url.protocol = "wss:";
  }

  if (
    url.protocol !== "ws:" &&
    url.protocol !== "wss:"
  ) {
    throw new Error(
      "Invalid WebSocket protocol."
    );
  }

  const expectedProtocol =
    window.location.protocol === "https:"
      ? "wss:"
      : "ws:";

  // Prevent sending the session token to an
  // unexpected external server.
  if (
    url.host !== window.location.host ||
    url.protocol !== expectedProtocol
  ) {
    throw new Error(
      "WebSocket must use the application origin."
    );
  }

  if (url.username || url.password) {
    throw new Error(
      "WebSocket URL must not contain credentials."
    );
  }

  url.hash = "";
  url.searchParams.delete("token");

  return url.toString();
}


// This must be the first frame. The server sends no restaurant data until it succeeds.
export function authenticateSocket(socket: WebSocket, token?: string | null) {
  if (!token) return;
  try {
    socket.send(token);
  } catch {
    socket.close();
  }
}
