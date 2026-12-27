export const TOKEN_KEY = "ts_token";

interface ApiOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(
    message: string,
    status: number,
    details?: unknown
  ) {
    super(message);

    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

function setToken(token: string): void {
  try {
    if (token.trim()) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Storage may be unavailable.
  }
}

function clearToken(): void {
  setToken("");
}

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export function expireSession(token: string): void {
  if (!token || getToken() !== token) return;
  clearToken();
  window.dispatchEvent(new Event("ts-logout"));
}

function getErrorMessage(
  details: unknown,
  fallback: string
): string {
  if (
    typeof details === "string" &&
    details.trim()
  ) {
    return details.trim().slice(0, 500);
  }

  if (Array.isArray(details)) {
    const messages = details
      .filter(isRecord)
      .map((error) => {
        if (typeof error.msg !== "string") {
          return "";
        }

        const field = Array.isArray(error.loc)
          ? error.loc
              .filter(
                (part) =>
                  (typeof part === "string" ||
                    typeof part === "number") &&
                  part !== "body"
              )
              .join(".")
          : "";

        return field
          ? `${field}: ${error.msg}`
          : error.msg;
      })
      .filter(Boolean);

    if (messages.length > 0) {
      return messages.join("; ").slice(0, 500);
    }
  }

  return fallback;
}

function getDefaultError(status: number): string {
  switch (status) {
    case 400:
      return "Invalid request.";

    case 401:
      return "Authentication failed. Please sign in.";

    case 403:
      return "You do not have permission to perform this action.";

    case 404:
      return "The requested resource was not found.";

    case 409:
      return "The request conflicts with the current information.";

    case 422:
      return "Please check the submitted information.";

    case 429:
      return "Too many requests. Please try again later.";

    default:
      return status >= 500
        ? "The server is temporarily unable to process your request."
        : `Request failed (${status}).`;
  }
}

function resolveApiUrl(path: string): URL {
  let url: URL;

  try {
    url = new URL(
      path,
      window.location.origin
    );
  } catch {
    throw new ApiError(
      "Invalid API endpoint.",
      0
    );
  }

  // Authentication credentials must stay within the application.
  if (
    url.origin !== window.location.origin ||
    !url.pathname.startsWith("/api/") ||
    url.username ||
    url.password
  ) {
    throw new ApiError(
      "Invalid API endpoint.",
      0
    );
  }

  url.hash = "";

  return url;
}

async function api<T = unknown>(
  path: string,
  options: ApiOptions = {}
): Promise<T> {
  const url = resolveApiUrl(path);

  const method = (
    options.method ||
    (options.body !== undefined ? "POST" : "GET")
  ).toUpperCase();

  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  const token = getToken();

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let body: string | undefined;

  if (options.body !== undefined) {
    if (method === "GET" || method === "HEAD") {
      throw new ApiError(
        `${method} requests cannot contain a request body.`,
        0
      );
    }

    try {
      body = JSON.stringify(options.body);
    } catch {
      throw new ApiError(
        "Invalid request data.",
        0
      );
    }

    headers["Content-Type"] = "application/json";
  }

  let response: Response;

  try {
    response = await fetch(url.href, {
      method,
      headers,
      body,
      signal: options.signal,

      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (
      options.signal?.aborted ||
      (error instanceof Error &&
        error.name === "AbortError")
    ) {
      throw error;
    }

    throw new ApiError(
      "Unable to connect to the server. Please check your connection.",
      0
    );
  }

  // A response from an older session must not sign out a new account.
  if (response.status === 401 && url.pathname !== "/api/login") {
    expireSession(token);
  }

  if (!response.ok) {
    let details: unknown;

    try {
      const data: unknown = await response.json();

      if (isRecord(data)) {
        details = data.detail ?? data.message;
      }
    } catch {
      details = undefined;
    }

    const fallback = getDefaultError(
      response.status
    );

    // Avoid exposing internal server errors to users.
    if (response.status >= 500) {
      throw new ApiError(
        fallback,
        response.status
      );
    }

    const message = getErrorMessage(
      details,
      fallback
    );

    throw new ApiError(
      message,
      response.status,
      details
    );
  }

  if (
    response.status === 204 ||
    response.status === 205 ||
    method === "HEAD"
  ) {
    return undefined as T;
  }

  const content = await response.text();

  if (!content.trim()) {
    return undefined as T;
  }

  try {
    return JSON.parse(content) as T;
  } catch {
    throw new ApiError(
      "The server returned an invalid response.",
      response.status
    );
  }
}

export default api;

export {
  api,
  ApiError,
  getToken,
  setToken,
  clearToken,
};

export type { ApiOptions };