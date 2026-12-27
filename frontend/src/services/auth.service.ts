import { api } from "./api";
import { endpoints } from "../config/endpoints";

import type {
  LoginRequest,
  LoginResponse,
  CurrentUserResponse,
  AuthHealthResponse,
} from "../types/auth.types";

async function login(
  credentials: LoginRequest,
  signal?: AbortSignal
): Promise<LoginResponse> {
  const username = credentials.username.trim();

  if (!username || !credentials.password) {
    throw new Error("Username and password are required.");
  }

  return api<LoginResponse>(endpoints.auth.login, {
    method: "POST",
    signal,
    body: {
      username,
      password: credentials.password,
    },
  });
}

async function getCurrentUser(
  signal?: AbortSignal
): Promise<CurrentUserResponse> {
  return api<CurrentUserResponse>(endpoints.auth.me, {
    method: "GET",
    signal,
  });
}

async function getAuthStatus(
  signal?: AbortSignal
): Promise<AuthHealthResponse> {
  return api<AuthHealthResponse>(endpoints.health, {
    method: "GET",
    signal,
  });
}

const authService = {
  login,
  getCurrentUser,
  getAuthStatus,
};

export default authService;
export { authService };