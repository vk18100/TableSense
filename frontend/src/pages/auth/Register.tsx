import {
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  Link,
  useNavigate,
} from "react-router-dom";

import { api } from "../../api";
import AuthLayout from "../../layouts/AuthLayout";

interface RegisterResponse {
  ok: boolean;
}

const inputClass = [
  "!m-0 !block !min-h-[44px] !w-full min-w-0",
  "!rounded-xl !border !border-solid",
  "!border-neutral-200 !bg-white",
  "!px-4 !py-2.5 text-base sm:!text-sm",
  "!text-neutral-900 outline-none",
  "placeholder:text-neutral-400",
  "focus:!border-orange-500 focus:!ring-2",
  "focus:!ring-orange-100",
  "disabled:cursor-not-allowed disabled:opacity-60",
  "transition-colors motion-reduce:transition-none",
].join(" ");

const toggleClass = [
  "!absolute right-1 top-1/2 !m-0",
  "inline-flex !h-10 !w-10",
  "-translate-y-1/2 items-center justify-center",
  "!rounded-lg !border-0",
  "!bg-transparent !p-0",
  "!text-neutral-500 !shadow-none",
  "enabled:hover:!text-orange-600",
  "focus-visible:outline focus-visible:outline-2",
  "focus-visible:outline-orange-500",
  "disabled:cursor-not-allowed disabled:opacity-50",
].join(" ");

const labelClass =
  "!m-0 text-sm font-medium text-neutral-800";

export function Register() {
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [inviteCode, setInviteCode] =
    useState("");

  const [showPassword, setShowPassword] =
    useState(false);

  const [showConfirmPassword, setShowConfirmPassword] =
    useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const submitting = useRef(false);

  const passwordsDoNotMatch =
    confirmPassword.length > 0 &&
    password !== confirmPassword;

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (submitting.current) return;

    const cleanEmail = email.trim();
    const cleanInviteCode = inviteCode.trim();

    setError("");

    if (
      !cleanEmail ||
      !password ||
      !confirmPassword ||
      !cleanInviteCode
    ) {
      setError(
        "Please complete all required fields."
      );

      return;
    }

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
    ) {
      setError(
        "Please enter a valid email address."
      );

      return;
    }

    if (password.length < 8) {
      setError(
        "Password must contain at least 8 characters."
      );

      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    submitting.current = true;

    setLoading(true);
    setShowPassword(false);
    setShowConfirmPassword(false);

    try {
      // The existing registration API uses email as the username.
      const response = await api<RegisterResponse>(
        "/api/register",
        {
          method: "POST",
          body: {
            username: cleanEmail,
            password,
            invite_code: cleanInviteCode,
          },
        }
      );

      if (response?.ok !== true) {
        throw new Error(
          "Account creation was not confirmed."
        );
      }

      setPassword("");
      setConfirmPassword("");
      setInviteCode("");

      navigate("/login", {
        replace: true,
        state: { registered: true },
      });
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim()
          ? err.message
          : "Unable to create your account. Please try again."
      );
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <AuthLayout variant="register">
      <div className="flex w-full min-w-0 flex-col gap-5">
        <div className="text-center">
          <p className="!m-0 text-xs font-semibold tracking-wide text-orange-600">
            Get started with TableSense
          </p>

          <h1 className="!mb-0 !mt-2 text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
            Join your team
          </h1>

          <p className="!mb-0 !mt-2 text-sm leading-relaxed text-neutral-500">
            Use the email address your manager invited.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          aria-busy={loading}
          className="!m-0 flex w-full min-w-0 flex-col gap-3.5"
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="email"
              className={labelClass}
            >
              Email address
            </label>

            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Enter your email address"
              value={email}
              disabled={loading}
              required
              onChange={(event) => {
                setEmail(event.target.value);
                setError("");
              }}
              className={inputClass}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="password"
              className={labelClass}
            >
              Password
            </label>

            <div className="relative w-full min-w-0">
              <input
                id="password"
                name="password"
                type={
                  showPassword
                    ? "text"
                    : "password"
                }
                autoComplete="new-password"
                placeholder="Create a password"
                value={password}
                disabled={loading}
                minLength={8}
                required
                aria-describedby="password-hint"
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError("");
                }}
                className={`${inputClass} !pr-12`}
              />

              <button
                type="button"
                disabled={loading}
                aria-label={
                  showPassword
                    ? "Hide password"
                    : "Show password"
                }
                aria-controls="password"
                aria-pressed={showPassword}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() =>
                  setShowPassword(
                    (visible) => !visible
                  )
                }
                className={toggleClass}
              >
                <EyeIcon visible={showPassword} />
              </button>
            </div>

            <p
              id="password-hint"
              className="!m-0 text-xs leading-relaxed text-neutral-500"
            >
              Use at least 8 characters.
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="confirm-password"
              className={labelClass}
            >
              Confirm password
            </label>

            <div className="relative w-full min-w-0">
              <input
                id="confirm-password"
                name="confirmPassword"
                type={
                  showConfirmPassword
                    ? "text"
                    : "password"
                }
                autoComplete="new-password"
                placeholder="Confirm your password"
                value={confirmPassword}
                disabled={loading}
                required
                aria-invalid={
                  passwordsDoNotMatch || undefined
                }
                aria-describedby={
                  passwordsDoNotMatch
                    ? "password-mismatch"
                    : undefined
                }
                onChange={(event) => {
                  setConfirmPassword(
                    event.target.value
                  );

                  setError("");
                }}
                className={`${inputClass} !pr-12 ${
                  passwordsDoNotMatch
                    ? "!border-red-500 focus:!border-red-500 focus:!ring-red-100"
                    : ""
                }`}
              />

              <button
                type="button"
                disabled={loading}
                aria-label={
                  showConfirmPassword
                    ? "Hide confirmation password"
                    : "Show confirmation password"
                }
                aria-controls="confirm-password"
                aria-pressed={showConfirmPassword}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() =>
                  setShowConfirmPassword(
                    (visible) => !visible
                  )
                }
                className={toggleClass}
              >
                <EyeIcon
                  visible={showConfirmPassword}
                />
              </button>
            </div>

            {passwordsDoNotMatch && (
              <p
                id="password-mismatch"
                className="!m-0 text-xs leading-relaxed text-red-600"
              >
                Passwords do not match.
              </p>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="invite-code"
              className={labelClass}
            >
              Invitation code
            </label>

            <input
              id="invite-code"
              name="inviteCode"
              type="password"
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Enter your invitation code"
              value={inviteCode}
              disabled={loading}
              required
              aria-describedby="invitation-hint"
              onChange={(event) => {
                setInviteCode(event.target.value);
                setError("");
              }}
              className={inputClass}
            />

            <p
              id="invitation-hint"
              className="!m-0 text-xs leading-relaxed text-neutral-500"
            >
              Paste the one-time code from your invitation.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="min-w-0 break-words rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={
              loading || passwordsDoNotMatch
            }
            className="
              !m-0 inline-flex !min-h-[44px]
              !w-full items-center justify-center
              gap-2 !rounded-xl !border-0
              !bg-[#f36b36] !px-4 !py-2.5
              text-sm font-semibold !text-white
              shadow-sm transition-colors
              enabled:hover:!bg-[#e65a25]
              focus-visible:outline
              focus-visible:outline-2
              focus-visible:outline-offset-2
              focus-visible:outline-orange-500
              disabled:cursor-not-allowed
              disabled:opacity-60
              motion-reduce:transition-none
            "
          >
            {loading && (
              <span
                aria-hidden="true"
                className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none"
              />
            )}

            {loading
              ? "Creating account..."
              : "Continue with email"}
          </button>
        </form>

        <p className="!m-0 break-words text-center text-sm leading-relaxed text-neutral-500">
          Already have an account?{" "}

          <Link
            to="/login"
            className="font-semibold !text-orange-600 no-underline hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500"
          >
            Sign in
          </Link>
        </p>

        <div className="flex min-w-0 items-center justify-center gap-1.5 text-center text-xs text-neutral-400">
          <LockIcon />

          <span>
            Invitation-only registration
          </span>
        </div>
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
      className="h-3.5 w-3.5 shrink-0"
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

export default Register;