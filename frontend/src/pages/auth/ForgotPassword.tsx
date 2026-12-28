import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { api, ApiError } from "../../api";
import AuthLayout from "../../layouts/AuthLayout";

type Step = "account" | "code" | "password";
type Delivery = { resend_seconds: number; expires_in: number };
type Verification = { ticket: string; expires_in: number };

const steps = {
  account: { number: 1, title: "Forgot your password?", action: "Send code", busy: "Sending…" },
  code: { number: 2, title: "Check your email", action: "Verify code", busy: "Verifying…" },
  password: { number: 3, title: "Set a new password", action: "Update password", busy: "Updating…" },
};

const inputClass = [
  "m-0 block min-h-[48px] w-full min-w-0 rounded-xl border border-solid border-neutral-300",
  "bg-white px-4 py-3 text-base text-heading placeholder:text-neutral-400 sm:text-sm",
  "hover:border-neutral-400 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10",
  "outline-none disabled:opacity-70 motion-safe:transition-colors",
].join(" ");
const linkClass = "text-sm font-semibold text-brand-700 no-underline hover:underline";
const textButton = linkClass + " cursor-pointer border-0 bg-transparent p-0 disabled:cursor-default disabled:text-neutral-500 disabled:no-underline";

export default function ForgotPassword() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("account");
  const [username, setUsername] = useState(typeof state?.username === "string" ? state.username : "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState<Step>();
  const busy = pending !== undefined;
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  // A refresh discards the reset permission. Never put it in history or browser storage.
  const ticket = useRef("");
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const lastDelivery = useRef({ name: "", resendAt: 0, expiresAt: 0 });
  const current = steps[step];
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const expired = expiresAt > 0 && now >= expiresAt;

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (step === "code") codeField.current?.focus();
    else heading.current?.focus({ preventScroll: true });
  }, [step]);
  useEffect(() => {
    if (!expiresAt || expired) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt, expired]);

  function startOver() {
    ticket.current = "";
    setPassword("");
    setConfirmation("");
    setVisible(false);
    setCode("");
    setError("");
    setStatus("");
    setExpiresAt(0);
    setStep("account");
  }

  async function submit(action: Step) {
    if (request.current) return;
    setError("");
    setStatus("");
    const name = username.trim();
    if (action === "account" && (!name || name.length > 64)) {
      setError("Enter your sign-in email or username.");
      return;
    }
    const previous = lastDelivery.current;
    if (action === "account" && previous.name === name.toLowerCase() && Date.now() < previous.resendAt) {
      setNow(Date.now());
      setResendAt(previous.resendAt);
      setExpiresAt(previous.expiresAt);
      setStep("code");
      setStatus("Use the code you just requested.");
      return;
    }
    if (action === "code" && code.length !== 6) {
      setError("Enter all six digits of the code.");
      codeField.current?.focus();
      return;
    }
    if (action === "password") {
      if (Array.from(password).length < 8 || Array.from(password).length > 128 || !password.trim()) {
        setError("Use 8–128 characters for your new password.");
        return;
      }
      if (password !== confirmation) {
        setError("The passwords don’t match. Please try again.");
        return;
      }
      setVisible(false);
    }
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setPending(action);
    const deadline = window.setTimeout(() => controller.abort(), 30_000);
    try {
      if (action === "account") {
        const delivery = await api<Delivery>("/api/auth/forgot-password", {
          body: { username: name }, signal,
        });
        const time = Date.now();
        setNow(time);
        setCode("");
        lastDelivery.current = {
          name: name.toLowerCase(),
          resendAt: time + delivery.resend_seconds * 1000,
          expiresAt: time + delivery.expires_in * 1000,
        };
        setResendAt(lastDelivery.current.resendAt);
        setExpiresAt(lastDelivery.current.expiresAt);
        if (step === "code") {
          setStatus("Code requested. Check your inbox and spam folder.");
          codeField.current?.focus();
        }
        setStep("code");
      } else if (action === "code") {
        const result = await api<Verification>("/api/auth/verify-otp", {
          body: { username: name, code }, signal,
        });
        ticket.current = result.ticket;
        lastDelivery.current.resendAt = 0;
        setCode("");
        setExpiresAt(Date.now() + result.expires_in * 1000);
        setStep("password");
      } else {
        await api("/api/auth/reset-password", {
          body: { username: name, ticket: ticket.current, new_password: password }, signal,
        });
        ticket.current = "";
        navigate("/login", { replace: true, state: { passwordReset: true, from: state?.from } });
      }
    } catch (err) {
      if (signal.aborted) {
        setError("The request timed out. Please try again.");
      } else if (err instanceof ApiError && err.status === 503) {
        setError("Email recovery is unavailable. Contact your restaurant administrator.");
      } else if (err instanceof ApiError && action === "password" && err.status === 400) {
        startOver();
        setError("This reset has expired. Request a new code to continue.");
      } else {
        setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
        if (action === "code") codeField.current?.select();
      }
    } finally {
      window.clearTimeout(deadline);
      request.current = null;
      setPending(undefined);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!expired) void submit(step);
  }

  return (
    <AuthLayout>
      <div className="w-full min-w-0">
        <div className="mb-6 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-brand-700">Account recovery</span>
          <span className="text-xs font-medium text-neutral-500">Step {current.number} of 3</span>
        </div>
        <div key={step} className="motion-safe:animate-fade-in">
          <h1 ref={heading} tabIndex={-1} className="m-0 text-3xl font-bold tracking-tight text-heading outline-none sm:text-4xl">
            {current.title}
          </h1>
          <p className="mb-6 mt-3 text-sm leading-relaxed text-neutral-600" id="instructions">
            {step === "account" && "Enter your sign-in email or username. We’ll send a one-time code to your recovery email."}
            {step === "code" && "If your account is set up for recovery, you’ll receive a six-digit code. It expires in 10 minutes."}
            {step === "password" && "Use 8–128 characters. Updating your password will sign you out on all devices."}
          </p>
          <form onSubmit={onSubmit} noValidate aria-busy={busy} className="m-0 flex flex-col gap-5"
            onChange={() => { setError(""); setStatus(""); }}>
            {step === "account" && (
              <label className="flex flex-col gap-2 text-sm font-semibold text-heading">
                Email or username
                <input className={inputClass + " font-normal"} required autoComplete="username"
                  name="username" autoCapitalize="none" spellCheck={false} readOnly={busy}
                  placeholder="Enter your email or username" aria-describedby="instructions feedback"
                  value={username} onChange={event => setUsername(event.target.value)} />
              </label>
            )}

            {step === "code" && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="otp" className="text-sm font-semibold text-heading">Verification code</label>
                  <button type="button" className={textButton} disabled={busy} onClick={startOver}>Change account</button>
                </div>
                <input ref={codeField} type="text" id="otp" name="otp" autoComplete="one-time-code"
                  inputMode="numeric" pattern="[0-9]{6}" required placeholder="000000"
                  aria-describedby="instructions feedback" readOnly={busy || expired}
                  className={inputClass + " !py-3 text-center font-mono !text-2xl font-semibold tracking-[0.42em] [text-indent:0.42em] placeholder:text-neutral-300"}
                  value={code} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))} />
              </div>
            )}

            {step === "password" && (
              <>
                <input className="sr-only" name="username" autoComplete="username" value={username} readOnly tabIndex={-1} aria-label="Username" />
                <label className="flex flex-col gap-2 text-sm font-semibold text-heading">
                  New password
                  <input name="new-password" type={visible ? "text" : "password"} required autoComplete="new-password"
                    readOnly={busy || expired} className={inputClass + " font-normal"} value={password}
                    aria-describedby="instructions feedback" onChange={event => setPassword(event.target.value)} />
                </label>
                <label className="flex flex-col gap-2 text-sm font-semibold text-heading">
                  Confirm new password
                  <input name="confirm-password" type={visible ? "text" : "password"} required autoComplete="new-password"
                    readOnly={busy || expired} className={inputClass + " font-normal"} value={confirmation}
                    aria-describedby="feedback" onChange={event => setConfirmation(event.target.value)} />
                </label>
                <label className="flex cursor-pointer !flex-row items-center gap-2 text-sm text-neutral-600">
                  <input type="checkbox" className="h-4 w-4 cursor-pointer accent-brand-600"
                    checked={visible} disabled={busy} onChange={event => setVisible(event.target.checked)} />
                  Show passwords
                </label>
              </>
            )}
            <div id="feedback" aria-live="polite" className="empty:hidden">
              {error || expired ? (
                <span role="alert" className="text-sm font-medium text-red-700">
                  {error || (step === "code" ? "Your code has expired. Request a new one." : "This reset has expired. Start again.")}
                </span>
              ) : status ? <span className="text-sm text-green-700">{status}</span> : null}
            </div>
            <button type="submit" disabled={busy || expired}
              className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#cb4817] px-4 py-3 text-sm font-semibold text-white shadow-sm enabled:hover:bg-brand-700 enabled:active:scale-[0.99] disabled:opacity-70 motion-safe:transition motion-reduce:transform-none">
              {busy && <span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-solid border-white/40 border-t-white motion-safe:animate-spin" />}
              {pending ? steps[pending].busy : current.action}
            </button>
            {step === "code" && (
              <div className="flex flex-wrap items-center justify-center gap-x-1 text-sm text-neutral-600">
                Didn’t get a code?
                <button type="button" className={textButton} disabled={busy || remaining > 0}
                  onClick={() => void submit("account")}>
                  {remaining > 0 ? "Resend in " + remaining + "s" : "Resend code"}
                </button>
              </div>
            )}
            {step === "password" && expired && (
              <button type="button" className={textButton} disabled={busy} onClick={startOver}>Start again</button>
            )}
          </form>
        </div>
        <div className="mt-7 text-center">
          <Link to="/login" replace state={{ from: state?.from }}
            className="inline-flex items-center gap-2 text-sm font-semibold text-neutral-600 no-underline hover:text-brand-700">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 12H4m7 7-7-7 7-7" />
            </svg>
            Back to sign in
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}
