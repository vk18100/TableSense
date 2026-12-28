import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../api";
import { useAuth } from "../../auth";
import AuthLayout from "../../layouts/AuthLayout";

const field = "mt-1.5 block !min-h-[46px] !w-full !rounded-xl !border !border-neutral-200 !bg-white !px-3 !py-2.5 !text-base !font-normal !text-heading focus:!border-orange-500 focus:!ring-2 focus:!ring-orange-100 sm:!text-sm";
const link = "font-semibold text-brand-700 hover:underline disabled:text-neutral-500";

export default function CreateRestaurant() {
  const { restaurantSignup } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [restaurant, setRestaurant] = useState("");
  const [email, setEmail] = useState("");
  const [tables, setTables] = useState("6");
  const [verify, setVerify] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setError("");
    if (!name.trim() || !restaurant.trim()) return setError("Enter your name and restaurant name.");
    setBusy(true);
    try {
      if (!verify || !event) {
        const result = await api<{ resend_seconds: number }>("/api/restaurants/code", {
          method: "POST", body: { email: email.trim() },
        });
        setCode("");
        setVerify(true);
        setCooldown(result.resend_seconds);
      } else {
        if (password !== confirm) return setError("Passwords do not match.");
        await api("/api/restaurants", {
          method: "POST",
          body: { email: email.trim(), full_name: name.trim(), restaurant_name: restaurant.trim(),
            table_count: Number(tables), code, password },
        });
        navigate("/login", { replace: true, state: { registered: true } });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout variant="register">
      <div className="text-center">
        <p className="m-0 text-xs font-semibold text-brand-700">Restaurant owner · Step {verify ? 2 : 1} of 2</p>
        <h1 className="mb-0 mt-2 text-3xl font-bold tracking-tight">{verify ? "Verify your email" : "Create your workspace"}</h1>
        <p className="mb-6 mt-2 break-words text-sm text-neutral-600">
          {!restaurantSignup ? "New restaurant registration is currently closed."
            : verify ? <>Enter the code sent to <strong>{email}</strong>. It expires in 10 minutes.</>
            : "Set up your restaurant, then invite your team."}
        </p>
      </div>
      {restaurantSignup && (
        <form onSubmit={submit} aria-busy={busy} className="space-y-4 text-sm font-medium text-heading">
          <fieldset disabled={busy} className="m-0 min-w-0 space-y-3 border-0 p-0">
            {verify ? (
              <div key="verify" className="space-y-3">
                <label className="block">Verification code
                  <input autoFocus required autoComplete="one-time-code" className={field + " text-center tracking-[.4em]"}
                    inputMode="numeric" placeholder="000000" pattern="[0-9]{6}" value={code}
                    onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                </label>
                <div className="flex justify-between text-xs">
                  <button type="button" className={link} onClick={() => {
                    setVerify(false); setError(""); setPassword(""); setConfirm(""); setCode("");
                  }}>Edit details</button>
                  <button type="button" className={link} disabled={cooldown > 0} onClick={() => void submit()}>
                    {cooldown ? `Resend in ${cooldown}s` : "Resend code"}
                  </button>
                </div>
                <label className="block">Create password
                  <input className={field} type="password" required autoComplete="new-password" minLength={8} maxLength={128}
                    placeholder="At least 8 characters" value={password} onChange={e => setPassword(e.target.value)} />
                </label>
                <label className="block">Confirm password
                  <input className={field} type="password" required autoComplete="new-password"
                    value={confirm} onChange={e => setConfirm(e.target.value)} />
                </label>
              </div>
            ) : (
              <div key="details" className="space-y-3">
                <label className="block">Full name
                  <input className={field} autoComplete="name" required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
                </label>
                <label className="block">Work email
                  <input className={field} type="email" required autoComplete="email" maxLength={64} value={email} onChange={e => setEmail(e.target.value)} />
                </label>
                <div className="grid grid-cols-[1fr_90px] gap-3">
                  <label className="block min-w-0">Restaurant name
                    <input className={field} required autoComplete="organization" maxLength={80} value={restaurant} onChange={e => setRestaurant(e.target.value)} />
                  </label>
                  <label className="block">Tables
                    <input className={field} type="number" required min={1} max={50} value={tables} onChange={e => setTables(e.target.value)} />
                  </label>
                </div>
                <p className="text-xs font-normal text-neutral-500">You can adjust table shapes and seats later in Settings.</p>
              </div>
            )}
          </fieldset>
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
          <button disabled={busy} className="min-h-[48px] w-full rounded-xl bg-brand-700 font-semibold text-white hover:bg-brand-800 disabled:opacity-60">
            {busy ? "Please wait…" : verify ? "Create workspace" : "Send verification code"}
          </button>
        </form>
      )}
      <div className="mt-6 flex justify-center gap-5 text-sm">
        <Link to="/login" className={link}>Back to sign in</Link>
        <Link to="/register" className={link}>Join your team</Link>
      </div>
    </AuthLayout>
  );
}
