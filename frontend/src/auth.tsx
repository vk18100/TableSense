import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ReactNode,
} from "react";

import authService from "./services/auth.service";
import { api, ApiError, clearToken, getToken, setToken, TOKEN_KEY } from "./api";
import type { User, AuthContextValue, SessionNotice } from "./types/auth.types";

interface AuthProviderProps {
  children: ReactNode;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isValidUser(value: unknown): value is User {
  if (!value || typeof value !== "object") return false;
  const user = value as Record<string, unknown>;
  return (
    typeof user.username === "string" &&
    user.username.trim().length > 0 &&
    (user.role === "manager" || user.role === "waiter")
  );
}

function sessionUser({ username, role, restaurant_name, restaurant_id, is_owner, is_super_admin }: User): User {
  return { username, role, restaurant_name, restaurant_id, is_owner, is_super_admin };
}

function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(true);
  const [restaurantSignup, setRestaurantSignup] = useState(false);
  const [notice, setNotice] = useState<SessionNotice>(null);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const version = useRef(0);
  const restoring = useRef<AbortController | null>(null);
  const signingIn = useRef(false);
  const activeToken = useRef("");

  const endSession = useCallback((reason: SessionNotice) => {
    version.current++;
    restoring.current?.abort();
    activeToken.current = "";
    setUser(null);
    setNotice(reason);
    setRestoreFailed(false);
    setReady(true);
  }, []);

  const restoreSession = useCallback(async () => {
    restoring.current?.abort();
    const controller = new AbortController();
    restoring.current = controller;
    const { signal } = controller;
    const request = ++version.current;
    const token = getToken();
    activeToken.current = token;
    const isCurrent = () => request === version.current && getToken() === token;

    setUser(null);
    setReady(false);
    setNotice(null);
    setRestoreFailed(false);
    const timer = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const health = await authService.getAuthStatus(signal);
      if (!isCurrent()) return;
      if (typeof health?.auth_enabled !== "boolean") {
        throw new Error("Invalid sign-in configuration.");
      }
      setAuthEnabled(health.auth_enabled);
      setRestaurantSignup(health.restaurant_signup === true);
      if (health.auth_enabled && !token) return;

      const current = await authService.getCurrentUser(signal);
      if (!isCurrent()) return;
      if (!isValidUser(current)) throw new Error("Invalid account response.");
      setUser(sessionUser(current));
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof ApiError && error.status === 401) {
        clearToken();
        endSession("expired");
      } else {
        // A network failure says nothing about the validity of the session.
        setRestoreFailed(true);
      }
    } finally {
      window.clearTimeout(timer);
      if (restoring.current === controller) restoring.current = null;
      if (isCurrent()) setReady(true);
    }
  }, [endSession]);

  useEffect(() => {
    function unauthorized() {
      // The API client already removed the rejected token.
      if (!getToken()) endSession("expired");
    }

    function syncSession() {
      const token = getToken();
      if (token === activeToken.current) return;
      if (token) void restoreSession();
      else endSession("signed-out");
    }

    function onStorage(event: StorageEvent) {
      if (event.key === TOKEN_KEY || event.key === null) syncSession();
    }

    window.addEventListener("ts-logout", unauthorized);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", syncSession);
    void restoreSession();
    return () => {
      version.current++;
      restoring.current?.abort();
      window.removeEventListener("ts-logout", unauthorized);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", syncSession);
    };
  }, [endSession, restoreSession]);

  const login = useCallback(async (username: string, password: string, signal?: AbortSignal) => {
    if (signingIn.current) throw new Error("Sign-in is already in progress.");
    signingIn.current = true;
    restoring.current?.abort();
    const request = ++version.current;
    const token = getToken();
    try {
      const response = await authService.login({ username, password }, signal);
      if (signal?.aborted || request !== version.current || getToken() !== token) {
        throw new Error("Your session changed. Please try again.");
      }
      if (!isValidUser(response) || typeof response.token !== "string" ||
          !response.token.trim() || /[\s\x00-\x1F\x7F]/.test(response.token)) {
        throw new Error("Unable to verify your account. Please try again.");
      }
      setToken(response.token);
      if (getToken() !== response.token) {
        throw new Error("Allow site storage in your browser to sign in.");
      }
      activeToken.current = response.token;
      setNotice(null);
      setAuthEnabled(true);
      setUser(sessionUser(response));
    } finally {
      signingIn.current = false;
    }
  }, []);

  const logout = useCallback(async () => {
    const token = getToken();
    if (!authEnabled || token !== activeToken.current) return;

    // Capture the old token in the request, then release the UI immediately.
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const request = token
      ? api("/api/logout", { method: "POST", signal: controller.signal })
      : Promise.resolve();
    clearToken();
    endSession("signed-out");
    const signedOutVersion = version.current;
    try {
      await request;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      if (version.current === signedOutVersion && !getToken()) setNotice("local-only");
    } finally {
      window.clearTimeout(timer);
    }
  }, [authEnabled, endSession]);

  return (
    <AuthContext.Provider value={{
      user, ready, authEnabled, restaurantSignup, login, logout, notice, restoreFailed, retrySession: restoreSession,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}

export { AuthProvider, useAuth };
export type { AuthContextValue, AuthProviderProps };
