import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";

import { ApiError } from "../../api";
import { useAuth } from "../../auth";
import AuthLayout from "../../layouts/AuthLayout";
import ProviderLogin from "../../components/auth/ProviderLogin";

const inputClass = [
  "m-0 block min-h-[48px] w-full min-w-0 rounded-xl border border-solid",
  "bg-white py-3 pl-11 pr-4 text-base sm:text-sm text-heading outline-none",
  "placeholder:text-neutral-400 disabled:opacity-70",
  "focus:ring-4 focus:ring-brand-500/10 motion-safe:transition-colors",
].join(" ");

const notices = {
  "signed-out": "You’re signed out of this browser.",
  "local-only": "Signed out here. The server didn’t confirm sign-out.",
  expired: "Your session ended. Sign in again to continue.",
};

type Field = "username" | "password";

export function Login() {
  const { login, notice, restaurantSignup } = useAuth();
  const { state } = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState<Field>();
  const request = useRef<AbortController | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (!invalid || loading) return;
    const field = invalid === "username" ? nameField : passwordField;
    field.current?.focus();
    field.current?.select();
  }, [invalid, loading]);

  function resetError() {
    setInvalid(undefined);
    setError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    resetError();
    if (!username.trim() || !password) {
      setInvalid(!username.trim() ? "username" : "password");
      setError(!username.trim() ? "Enter your email or username." : "Enter your password.");
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setShowPassword(false);
    const progress = window.setTimeout(() => setSlow(true), 4000);
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    try {
      await login(username.trim(), password, controller.signal);
    } catch (err) {
      if (controller.signal.aborted) {
        setError("Sign-in timed out. Please try again.");
      } else if (err instanceof ApiError && err.status === 401) {
        setInvalid("password");
        setError("Check your username and password and try again.");
      } else if (err instanceof ApiError && err.status === 429) {
        setError("Too many attempts. Please wait five minutes before trying again.");
      } else if (err instanceof ApiError) {
        setError("Can’t reach TableSense. Check your connection and retry.");
      } else {
        setError(err instanceof Error ? err.message : "Unable to sign in. Please try again.");
      }
    } finally {
      window.clearTimeout(progress);
      window.clearTimeout(timeout);
      request.current = null;
      setSlow(false);
      setLoading(false);
    }
  }

  const feedback = state?.passwordReset
    ? "Password updated. Sign in with your new password."
    : state?.registered ? "Account created. Sign in to continue." : notice ? notices[notice] : "";
  const warning = !state?.passwordReset && !state?.registered && (notice === "expired" || notice === "local-only");
  const showNotice = feedback && !username && !loading;
  const border = (field: Field) => invalid === field
    ? "border-red-500 focus:ring-red-100"
    : "border-neutral-300 hover:border-neutral-400 focus:border-brand-500";

  return (
    <AuthLayout variant="login">
      <div className="w-full min-w-0 motion-safe:animate-fade-in">
        <h1 className="m-0 text-3xl font-bold tracking-tight text-heading sm:text-4xl">
          Welcome back
        </h1>
        <div className="mb-5 mt-2 min-h-[2.75rem] text-sm leading-relaxed" id="login-feedback">
          {error ? (
            <span role="alert" className="font-medium text-red-700">{error}</span>
          ) : (
            <span role="status" className={slow || !showNotice ? "text-neutral-600" :
              warning ? "text-amber-800" : "text-green-700"}>
              {slow ? "Still connecting. This may take a moment." :
                showNotice ? feedback : "Sign in to your restaurant workspace."}
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} noValidate aria-busy={loading} className="m-0 flex flex-col gap-5">
          <div>
            <label htmlFor="username" className="text-sm font-semibold text-heading">Email or username</label>
            <div className="relative mt-2">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round"
                className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-neutral-500">
                <circle cx="12" cy="8" r="4" />
                <path d="M4.5 21v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1" />
              </svg>
              <input
                id="username" name="username" ref={nameField}
                autoComplete="username" autoCapitalize="none" spellCheck={false}
                placeholder="Enter your email or username" value={username}
                disabled={loading} required aria-invalid={invalid === "username"}
                aria-describedby={invalid === "username" ? "login-feedback" : undefined}
                onChange={event => { setUsername(event.target.value); resetError(); }}
                className={inputClass + " " + border("username")}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="password" className="text-sm font-semibold text-heading">Password</label>
              <Link to="/forgot-password" state={{ username: username.trim(), from: state?.from }}
                className="text-sm font-semibold text-brand-700 no-underline hover:underline">
                Forgot password?
              </Link>
            </div>
            <div className="relative mt-2">
              <LockIcon />
              <input
                id="password" name="password" ref={passwordField}
                type={showPassword ? "text" : "password"} autoComplete="current-password"
                placeholder="Enter your password" value={password} disabled={loading}
                required aria-invalid={invalid === "password"}
                aria-describedby={invalid === "password" ? "login-feedback" : undefined}
                onKeyUp={event => setCapsLock(event.getModifierState("CapsLock"))}
                onBlur={() => setCapsLock(false)}
                onChange={event => { setPassword(event.target.value); resetError(); }}
                className={inputClass + " !pr-12 " + border("password")}
              />
              <button
                type="button" disabled={loading}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-controls="password" aria-pressed={showPassword}
                onMouseDown={event => event.preventDefault()}
                onClick={() => setShowPassword(value => !value)}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-neutral-500 hover:bg-neutral-50 hover:text-brand-700"
              >
                <EyeIcon visible={showPassword} />
              </button>
            </div>
            {capsLock && <span role="status" className="block pt-1 text-xs text-amber-800">Caps Lock is on</span>}
          </div>

          <button
            type="submit" disabled={loading} aria-live="polite"
            className="mt-1 flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#cb4817] px-4 py-3 text-sm font-semibold text-white shadow-sm enabled:hover:bg-brand-700 enabled:active:scale-[0.99] disabled:cursor-wait motion-safe:transition motion-reduce:transform-none"
          >
            {loading ? (
              <>
                <span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-solid border-white/40 border-t-white motion-safe:animate-spin" />
                Signing in…
              </>
            ) : (
              <>
                Sign in
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                  <path d="M4 12h16m-6-6 6 6-6 6" />
                </svg>
              </>
            )}
          </button>
        </form>

        <ProviderLogin mode="login" disabled={loading} />
        {restaurantSignup && (
          <p className="mb-0 mt-6 text-center text-sm text-neutral-600">
            New restaurant?{" "}
            <Link to="/create-restaurant" className="font-semibold text-brand-700 no-underline hover:underline">
              Create workspace
            </Link>
          </p>
        )}
        <p className="mb-0 mt-3 text-center text-sm text-neutral-600">
          Have an invitation?{" "}
          <Link to="/register" className="font-semibold text-brand-700 no-underline hover:underline">
            Join your team
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}

function EyeIcon({
  visible,
}: {
  visible: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5 shrink-0"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />

      <circle cx="12" cy="12" r="3" />

      {!visible && (
        <path d="m3 3 18 18" />
      )}
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-neutral-500"
    >
      <rect
        x="5"
        y="10"
        width="14"
        height="11"
        rx="2"
      />

      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

export default Login;
