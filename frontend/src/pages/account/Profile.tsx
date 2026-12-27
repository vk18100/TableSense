import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  Link,
  useLocation,
} from "react-router-dom";

import { api } from "../../api";
import { useAuth } from "../../hooks/useAuth";

import ProviderLogin from "../../components/auth/ProviderLogin";
import AccountActivity from "./AccountActivity";

interface ProfileData {
  username: string;
  role: "manager" | "waiter";
  full_name: string;
  email: string;
  phone: string;
}

interface Session {
  id: string;
  device: string;
  created_at: string;
  expires_at: string;
  current: boolean;
}

interface Invitation {
  invite_code: string;
  expires_at: string;
}

type ProfileField = "full_name" | "email" | "phone";

type ConfirmationAction =
  | { type: "session"; id: string }
  | { type: "all-sessions" }
  | null;

const REQUEST_TIMEOUT = 15000;

const panelClass =
  "w-full min-w-0 rounded-card border border-neutral-200 bg-white p-4 sm:p-6";

const formClass =
  "!m-0 !mt-5 !w-full !max-w-none space-y-5 !border-0 !bg-transparent !p-0 !shadow-none";

const inputClass = [
  "!m-0 block min-h-[48px] !w-full min-w-0",
  "!rounded-input !border !border-solid",
  "!border-neutral-200 !bg-white",
  "!px-3.5 !py-3 text-base sm:text-sm",
  "!text-heading placeholder:text-neutral-400",
  "outline-none focus:!border-brand-500",
  "focus:ring-2 focus:ring-brand-100",
  "disabled:cursor-not-allowed disabled:opacity-60",
].join(" ");

const baseButtonClass = [
  "!m-0 inline-flex min-h-[44px] max-w-full",
  "items-center justify-center gap-2",
  "!rounded-button !px-4 !py-2.5",
  "text-sm font-medium !shadow-none",
  "transition-colors duration-150",
  "focus-visible:outline focus-visible:outline-2",
  "focus-visible:outline-offset-2",
  "focus-visible:outline-brand-500",
  "disabled:cursor-not-allowed disabled:opacity-50",
  "motion-reduce:transition-none",
].join(" ");

const primaryButtonClass = [
  baseButtonClass,
  "!border-0 !bg-brand-500 !text-white",
  "enabled:hover:!bg-brand-600",
].join(" ");

const secondaryButtonClass = [
  baseButtonClass,
  "!border !border-solid !border-neutral-200",
  "!bg-white !text-heading",
  "enabled:hover:!bg-neutral-50",
].join(" ");

const dangerButtonClass = [
  baseButtonClass,
  "!border !border-solid !border-red-200",
  "!bg-red-50 !text-red-700",
  "enabled:hover:!bg-red-100",
].join(" ");

const profileFields: {
  key: ProfileField;
  label: string;
  type: string;
  maxLength: number;
  autoComplete: string;
}[] = [
  {
    key: "full_name",
    label: "Full name",
    type: "text",
    maxLength: 100,
    autoComplete: "name",
  },
  {
    key: "email",
    label: "Contact email",
    type: "email",
    maxLength: 254,
    autoComplete: "email",
  },
  {
    key: "phone",
    label: "Phone number",
    type: "tel",
    maxLength: 25,
    autoComplete: "tel",
  },
];

function formatDate(value: string): string {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "Date unavailable";
  }

  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);

  if (!words.length) return "U";

  const first = Array.from(words[0])[0] ?? "";

  const last =
    words.length > 1
      ? Array.from(words[words.length - 1])[0] ?? ""
      : "";

  return `${first}${last}`.toUpperCase();
}

function isValidProfile(
  value: unknown,
  username: string
): value is ProfileData {
  if (!value || typeof value !== "object") {
    return false;
  }

  const profile = value as Partial<ProfileData>;

  return (
    profile.username === username &&
    (
      profile.role === "manager" ||
      profile.role === "waiter"
    ) &&
    typeof profile.full_name === "string" &&
    typeof profile.email === "string" &&
    typeof profile.phone === "string"
  );
}

function isValidSession(value: unknown): value is Session {
  if (!value || typeof value !== "object") {
    return false;
  }

  const session = value as Partial<Session>;

  return (
    typeof session.id === "string" &&
    session.id.length > 0 &&
    typeof session.device === "string" &&
    typeof session.created_at === "string" &&
    typeof session.expires_at === "string" &&
    typeof session.current === "boolean"
  );
}

function isValidInvitation(
  value: unknown
): value is Invitation {
  if (!value || typeof value !== "object") {
    return false;
  }

  const invitation = value as Partial<Invitation>;

  return (
    typeof invitation.invite_code === "string" &&
    invitation.invite_code.trim().length > 0 &&
    typeof invitation.expires_at === "string" &&
    Number.isFinite(
      Date.parse(invitation.expires_at)
    )
  );
}

function PageHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className="min-w-0">
      <h1 className="!m-0 break-words text-2xl font-semibold tracking-tight text-heading sm:text-3xl">
        {title}
      </h1>

      <p className="!mb-0 !mt-2 text-sm leading-relaxed text-muted">
        {description}
      </p>
    </header>
  );
}

function Notice({
  message,
  error = false,
}: {
  message: string;
  error?: boolean;
}) {
  if (!message) return null;

  return (
    <div
      role={error ? "alert" : "status"}
      className={`min-w-0 rounded-lg border p-3 text-sm leading-relaxed break-words ${
        error
          ? "border-red-100 bg-red-50 text-red-700"
          : "border-green-100 bg-green-50 text-green-700"
      }`}
    >
      {message}
    </div>
  );
}

function LoadingState({
  label = "Loading...",
}: {
  label?: string;
}) {
  return (
    <div
      role="status"
      className="flex min-h-[140px] min-w-0 flex-col items-center justify-center gap-3 px-4 py-8 text-center"
    >
      <span
        aria-hidden="true"
        className="h-6 w-6 shrink-0 animate-spin rounded-full border-[3px] border-solid border-brand-100 border-t-brand-500 motion-reduce:animate-none"
      />

      <span className="text-sm text-muted">
        {label}
      </span>
    </div>
  );
}

function UnavailableState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <section className={panelClass}>
      <div className="flex min-h-[160px] flex-col items-center justify-center gap-3 text-center">
        <h2 className="!m-0 text-base font-semibold text-heading">
          {title}
        </h2>

        <p className="!m-0 max-w-sm text-sm leading-relaxed text-muted">
          {description}
        </p>
      </div>
    </section>
  );
}

export default function Profile() {
  const { user, authEnabled } = useAuth();
  const location = useLocation();

  const pathname =
    location.pathname.replace(/\/+$/, "") || "/";

  if (!user) return null;

  if (pathname === "/account/activity") {
    return <AccountActivity />;
  }

  const isSecurity =
    pathname === "/account/security";

  if (!authEnabled) {
    return (
      <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0">
        <PageHeading
          title={
            isSecurity ? "Security" : "My Profile"
          }
          description={
            isSecurity
              ? "Manage your password and signed-in devices."
              : "Manage your personal information."
          }
        />

        <UnavailableState
          title="Account information unavailable"
          description="Account settings are currently unavailable."
        />
      </main>
    );
  }

  const accountKey = `${user.username}:${user.role}`;

  // Preserve compatibility with existing account routes.
  if (isSecurity) {
    return (
      <SecurityPage
        key={`security:${accountKey}`}
        isManager={user.role === "manager"}
      />
    );
  }

  return (
    <PersonalProfile
      key={`profile:${accountKey}`}
      username={user.username}
      role={user.role}
    />
  );
}

function PersonalProfile({
  username,
  role,
}: {
  username: string;
  role: "manager" | "waiter";
}) {
  const [profile, setProfile] =
    useState<ProfileData | null>(null);

  const [draft, setDraft] =
    useState<ProfileData | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [version, setVersion] = useState(0);

  const mountedRef = useRef(false);
  const saveLock = useRef(false);

  const mutationController =
    useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;

      mutationController.current?.abort();
      mutationController.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    let active = true;

    const timeout = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT
    );

    async function loadProfile() {
      setLoading(true);
      setError("");

      try {
        const response = await api<ProfileData>(
          "/api/profile",
          {
            signal: controller.signal,
          }
        );

        if (!active) return;

        if (controller.signal.aborted) {
          throw new Error("Request timed out");
        }

        if (!isValidProfile(response, username)) {
          throw new Error("Invalid profile response");
        }

        setProfile(response);
        setDraft({ ...response });
      } catch {
        if (!active) return;

        setError(
          controller.signal.aborted
            ? "The request timed out. Please try again."
            : "Unable to load your profile."
        );
      } finally {
        window.clearTimeout(timeout);

        if (active) {
          setLoading(false);
        }
      }
    }

    void loadProfile();

    return () => {
      active = false;

      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [username, version]);

  const dirty =
    profile !== null &&
    draft !== null &&
    profileFields.some(
      ({ key }) => draft[key] !== profile[key]
    );

  const locked = loading || saving;

  const displayName =
    profile?.full_name.trim() || username;

  function refreshProfile() {
    if (locked || saveLock.current) return;

    setNotice("");
    setLoading(true);

    setVersion((previous) => previous + 1);
  }

  function updateField(
    field: ProfileField,
    value: string
  ) {
    setDraft((previous) =>
      previous
        ? {
            ...previous,
            [field]: value,
          }
        : null
    );

    setNotice("");
  }

  function discardChanges() {
    if (!profile || locked) return;

    setDraft({ ...profile });
    setError("");
    setNotice("");
  }

  async function saveProfile(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (
      !draft ||
      !dirty ||
      locked ||
      saveLock.current
    ) {
      return;
    }

    saveLock.current = true;

    const controller = new AbortController();

    mutationController.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT
    );

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const result = await api<ProfileData>(
        "/api/profile",
        {
          method: "PUT",
          body: {
            full_name: draft.full_name.trim(),
            email: draft.email.trim(),
            phone: draft.phone.trim(),
          },
          signal: controller.signal,
        }
      );

      if (
        !mountedRef.current ||
        mutationController.current !== controller
      ) {
        return;
      }

      if (controller.signal.aborted) {
        throw new Error("Request timed out");
      }

      if (!isValidProfile(result, username)) {
        throw new Error("Invalid profile response");
      }

      setProfile(result);
      setDraft({ ...result });

      setNotice("Your profile has been saved.");
    } catch {
      if (mountedRef.current) {
        setError(
          controller.signal.aborted
            ? "The request timed out. Refresh your profile before retrying."
            : "Unable to save your profile. Please try again."
        );
      }
    } finally {
      window.clearTimeout(timeout);

      if (
        mutationController.current === controller
      ) {
        mutationController.current = null;
      }

      saveLock.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0 sm:space-y-6">
      <PageHeading
        title="My Profile"
        description="View and update your personal information."
      />

      <section className={panelClass}>
        <div className="flex min-w-0 flex-wrap items-center gap-4 sm:gap-5">
          <div
            aria-hidden="true"
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xl font-semibold text-brand-700 sm:h-20 sm:w-20 sm:text-2xl"
          >
            {getInitials(displayName)}
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="!m-0 break-words text-lg font-semibold text-heading sm:text-xl">
              {displayName}
            </h2>

            <p className="!mb-0 !mt-1 text-sm text-muted">
              {role === "manager"
                ? "Restaurant Manager"
                : "Waiter"}
            </p>

            <p className="!mb-0 !mt-1 break-all text-xs text-muted">
              {username}
            </p>
          </div>
        </div>
      </section>

      <Notice message={error} error />
      <Notice message={notice} />

      <section
        className={panelClass}
        aria-busy={locked}
      >
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="!m-0 text-base font-semibold text-heading sm:text-lg">
              Personal information
            </h2>

            <p className="!mb-0 !mt-1.5 text-sm leading-relaxed text-muted">
              Keep your contact information up to date.
            </p>
          </div>

          <button
            type="button"
            disabled={locked || dirty}
            onClick={refreshProfile}
            className={`${secondaryButtonClass} w-full sm:w-auto`}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {!draft ? (
          loading ? (
            <LoadingState label="Loading your profile..." />
          ) : (
            <div className="flex min-h-[160px] flex-col items-center justify-center gap-3 text-center">
              <p className="!m-0 text-sm text-muted">
                Your profile is unavailable.
              </p>

              <button
                type="button"
                onClick={refreshProfile}
                className={secondaryButtonClass}
              >
                Try again
              </button>
            </div>
          )
        ) : (
          <form
            onSubmit={saveProfile}
            className={formClass}
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 sm:gap-5">
              {profileFields.map((field) => (
                <label
                  key={field.key}
                  className="!m-0 !flex min-w-0 flex-col gap-2 text-sm font-medium text-heading"
                >
                  {field.label}

                  <input
                    name={field.key}
                    type={field.type}
                    autoComplete={field.autoComplete}
                    maxLength={field.maxLength}
                    value={draft[field.key]}
                    disabled={locked}
                    onChange={(event) =>
                      updateField(
                        field.key,
                        event.target.value
                      )
                    }
                    className={inputClass}
                  />
                </label>
              ))}

              <label className="!m-0 !flex min-w-0 flex-col gap-2 text-sm font-medium text-heading">
                Username

                <input
                  name="username"
                  autoComplete="username"
                  value={draft.username}
                  readOnly
                  className={`${inputClass} !bg-neutral-50`}
                />

                <span className="text-xs font-normal text-muted">
                  Your sign-in username cannot be changed here.
                </span>
              </label>
            </div>

            <p className="!m-0 text-xs leading-relaxed text-muted">
              Your contact email is unverified and does not
              change your sign-in username.
            </p>

            <div className="flex min-w-0 flex-col gap-2 border-t border-neutral-100 pt-5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={locked || !dirty}
                onClick={discardChanges}
                className={secondaryButtonClass}
              >
                Discard changes
              </button>

              <button
                type="submit"
                disabled={locked || !dirty}
                aria-busy={saving}
                className={primaryButtonClass}
              >
                {saving ? "Saving..." : "Save profile"}
              </button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}

function SecurityPage({
  isManager,
}: {
  isManager: boolean;
}) {
  const { logout } = useAuth();

  const [sessions, setSessions] =
    useState<Session[] | null>(null);

  const [currentPassword, setCurrentPassword] =
    useState("");

  const [newPassword, setNewPassword] =
    useState("");

  const [confirmation, setConfirmation] =
    useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [version, setVersion] = useState(0);

  const [confirmAction, setConfirmAction] =
    useState<ConfirmationAction>(null);

  const mountedRef = useRef(false);
  const actionLock = useRef(false);

  const actionController =
    useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;

      actionController.current?.abort();
      actionController.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    let active = true;

    const timeout = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT
    );

    async function loadSessions() {
      setLoading(true);

      try {
        const response = await api<Session[]>(
          "/api/account/sessions",
          {
            signal: controller.signal,
          }
        );

        if (!active) return;

        if (controller.signal.aborted) {
          throw new Error("Request timed out");
        }

        if (
          !Array.isArray(response) ||
          !response.every(isValidSession)
        ) {
          throw new Error("Invalid session response");
        }

        const uniqueSessions = new Map(
          response.map((session) => [
            session.id,
            session,
          ])
        );

        setSessions(
          Array.from(uniqueSessions.values()).sort(
            (first, second) =>
              Number(second.current) -
              Number(first.current)
          )
        );
      } catch {
        if (!active) return;

        setError(
          controller.signal.aborted
            ? "The session request timed out."
            : "Unable to load your signed-in devices."
        );
      } finally {
        window.clearTimeout(timeout);

        if (active) {
          setLoading(false);
        }
      }
    }

    void loadSessions();

    return () => {
      active = false;

      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [version]);

  async function runAction(
    action: (signal: AbortSignal) => Promise<void>,
    fallback: string
  ) {
    if (
      actionLock.current ||
      !mountedRef.current
    ) {
      return;
    }

    actionLock.current = true;

    const controller = new AbortController();

    actionController.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT
    );

    setSaving(true);
    setNotice("");
    setError("");

    try {
      await action(controller.signal);
    } catch {
      if (mountedRef.current) {
        setError(
          controller.signal.aborted
            ? "The request timed out. Check your account before retrying."
            : fallback
        );
      }
    } finally {
      window.clearTimeout(timeout);

      if (
        actionController.current === controller
      ) {
        actionController.current = null;
      }

      actionLock.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  function changePassword(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (saving || actionLock.current) return;

    setError("");
    setNotice("");

    if (!currentPassword) {
      setError("Enter your current password.");
      return;
    }

    if (
      newPassword.length < 8 ||
      newPassword.length > 128
    ) {
      setError(
        "Your new password must contain 8–128 characters."
      );

      return;
    }

    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return;
    }

    if (currentPassword === newPassword) {
      setError(
        "Choose a password different from your current password."
      );

      return;
    }

    void runAction(
      async (signal) => {
        const response = await api<{ ok: boolean }>(
          "/api/account/password",
          {
            method: "POST",
            body: {
              current_password: currentPassword,
              new_password: newPassword,
            },
            signal,
          }
        );

        if (response?.ok !== true) {
          throw new Error("Password change not confirmed");
        }

        if (!mountedRef.current || signal.aborted) {
          return;
        }

        setCurrentPassword("");
        setNewPassword("");
        setConfirmation("");

        await logout();
      },
      "Unable to change your password. Check your current password and try again."
    );
  }

  function revokeSession() {
    if (
      !confirmAction ||
      saving ||
      actionLock.current
    ) {
      return;
    }

    const selectedAction = confirmAction;

    setConfirmAction(null);

    void runAction(
      async (signal) => {
        const revokeAll =
          selectedAction.type === "all-sessions";

        const path = revokeAll
          ? "/api/account/sessions/revoke-all"
          : `/api/account/sessions/${encodeURIComponent(
              selectedAction.id
            )}`;

        const response = await api<{ ok: boolean }>(
          path,
          {
            method: revokeAll ? "POST" : "DELETE",
            signal,
          }
        );

        if (response?.ok !== true) {
          throw new Error("Session revocation not confirmed");
        }

        if (!mountedRef.current || signal.aborted) {
          return;
        }

        if (revokeAll) {
          await logout();
          return;
        }

        setNotice("Session signed out successfully.");
        setVersion((previous) => previous + 1);
      },
      "Unable to sign out the selected session."
    );
  }

  function refreshSessions() {
    if (loading || saving) return;

    setError("");
    setLoading(true);

    setVersion((previous) => previous + 1);
  }

  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0 sm:space-y-6">
      <PageHeading
        title="Security"
        description="Manage your password, connected accounts and signed-in devices."
      />

      <Notice message={error} error />
      <Notice message={notice} />

      <section
        className={panelClass}
        aria-busy={saving}
      >
        <h2 className="!m-0 text-base font-semibold text-heading sm:text-lg">
          Change password
        </h2>

        <p className="!mb-0 !mt-2 text-sm leading-relaxed text-muted">
          Changing your password will sign you out
          of your current session.
        </p>

        <form
          onSubmit={changePassword}
          className={formClass}
        >
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            <label className="!m-0 !flex min-w-0 flex-col gap-2 text-sm font-medium text-heading lg:col-span-2">
              Current password

              <input
                type="password"
                name="current_password"
                autoComplete="current-password"
                required
                disabled={saving}
                value={currentPassword}
                onChange={(event) =>
                  setCurrentPassword(
                    event.target.value
                  )
                }
                className={inputClass}
              />
            </label>

            <label className="!m-0 !flex min-w-0 flex-col gap-2 text-sm font-medium text-heading">
              New password

              <input
                type="password"
                name="new_password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                disabled={saving}
                value={newPassword}
                onChange={(event) =>
                  setNewPassword(
                    event.target.value
                  )
                }
                className={inputClass}
              />

              <span className="text-xs font-normal text-muted">
                Use 8–128 characters.
              </span>
            </label>

            <label className="!m-0 !flex min-w-0 flex-col gap-2 text-sm font-medium text-heading">
              Confirm new password

              <input
                type="password"
                name="confirm_password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                disabled={saving}
                value={confirmation}
                onChange={(event) =>
                  setConfirmation(
                    event.target.value
                  )
                }
                className={inputClass}
              />
            </label>
          </div>

          <div className="flex justify-end border-t border-neutral-100 pt-4">
            <button
              type="submit"
              disabled={
                saving ||
                !currentPassword ||
                !newPassword ||
                !confirmation
              }
              className={`${primaryButtonClass} w-full sm:w-auto`}
            >
              Update password
            </button>
          </div>
        </form>
      </section>

      <ProviderLogin
        mode="link"
        disabled={saving}
      />

      <section
        className={panelClass}
        aria-busy={loading || saving}
      >
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="!m-0 text-base font-semibold text-heading sm:text-lg">
              Active sessions
            </h2>

            <p className="!mb-0 !mt-1.5 text-sm leading-relaxed text-muted">
              Review and manage your signed-in browser sessions.
            </p>
          </div>

          <button
            type="button"
            disabled={loading || saving}
            onClick={refreshSessions}
            className={`${secondaryButtonClass} w-full sm:w-auto`}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        <div className="mt-5 min-w-0 overflow-hidden rounded-xl border border-neutral-200">
          {loading && sessions === null ? (
            <LoadingState label="Loading sessions..." />
          ) : sessions === null ? (
            <div className="px-4 py-8 text-center">
              <p className="!m-0 text-sm text-muted">
                Session information is unavailable.
              </p>
            </div>
          ) : sessions.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="!m-0 text-sm text-muted">
                No active sessions found.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {sessions.map((session) => (
                <article
                  key={session.id}
                  className="flex min-w-0 flex-wrap items-start gap-3 p-4"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-muted">
                    <DeviceIcon />
                  </div>

                  <div className="min-w-0 flex-[1_1_180px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="!m-0 text-sm font-semibold text-heading">
                        {session.current
                          ? "Current session"
                          : "Browser session"}
                      </h3>

                      {session.current && (
                        <span className="rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-medium text-green-700">
                          This session
                        </span>
                      )}
                    </div>

                    <p className="!mb-0 !mt-1.5 break-all text-xs leading-relaxed text-muted">
                      {session.device || "Unknown browser"}
                    </p>

                    <p className="!mb-0 !mt-2 break-words text-xs text-muted">
                      Signed in:{" "}
                      {formatDate(session.created_at)}
                    </p>

                    <p className="!mb-0 !mt-1 break-words text-xs text-muted">
                      Expires:{" "}
                      {formatDate(session.expires_at)}
                    </p>
                  </div>

                  {!session.current && (
                    <button
                      type="button"
                      disabled={saving || loading}
                      onClick={() =>
                        setConfirmAction({
                          type: "session",
                          id: session.id,
                        })
                      }
                      className={`${secondaryButtonClass} w-full sm:w-auto`}
                    >
                      Sign out
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>

        <div className="mt-5 flex min-w-0 flex-col items-start justify-between gap-3 border-t border-neutral-100 pt-5 sm:flex-row sm:items-center">
          <p className="!m-0 max-w-md text-xs leading-relaxed text-muted">
            Sign out all sessions, including the
            one you are currently using.
          </p>

          <button
            type="button"
            disabled={saving || loading}
            onClick={() =>
              setConfirmAction({
                type: "all-sessions",
              })
            }
            className={`${dangerButtonClass} w-full shrink-0 sm:w-auto`}
          >
            Sign out everywhere
          </button>
        </div>
      </section>

      {isManager && (
        <StaffInvitation
          disabled={saving}
        />
      )}

      {confirmAction && (
        <SessionConfirmation
          revokeAll={
            confirmAction.type === "all-sessions"
          }
          onCancel={() => setConfirmAction(null)}
          onConfirm={revokeSession}
        />
      )}
    </main>
  );
}

// Retained until Team Management owns the invitation workflow.
function StaffInvitation({
  disabled = false,
}: {
  disabled?: boolean;
}) {
  const [invitation, setInvitation] =
    useState<Invitation | null>(null);

  const [creating, setCreating] = useState(false);

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const mountedRef = useRef(false);
  const requestLock = useRef(false);

  const controllerRef =
    useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;

      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const expired =
    invitation !== null &&
    Date.parse(invitation.expires_at) <= Date.now();

  async function generateInvitation() {
    if (
      disabled ||
      creating ||
      requestLock.current
    ) {
      return;
    }

    requestLock.current = true;

    const controller = new AbortController();

    controllerRef.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT
    );

    setCreating(true);
    setError("");
    setNotice("");

    try {
      const response = await api<Invitation>(
        "/api/invitations",
        {
          method: "POST",
          signal: controller.signal,
        }
      );

      if (
        !mountedRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      if (!isValidInvitation(response)) {
        throw new Error("Invalid invitation");
      }

      setInvitation(response);
      setNotice("Invitation created.");
    } catch {
      if (mountedRef.current) {
        setError(
          controller.signal.aborted
            ? "The invitation request timed out."
            : "Unable to create an invitation."
        );
      }
    } finally {
      window.clearTimeout(timeout);

      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }

      requestLock.current = false;

      if (mountedRef.current) {
        setCreating(false);
      }
    }
  }

  async function copyInvitation() {
    if (!invitation || disabled || creating) {
      return;
    }

    if (
      Date.parse(invitation.expires_at) <= Date.now()
    ) {
      setNotice("");
      setError("This invitation has expired.");
      return;
    }

    try {
      await navigator.clipboard.writeText(
        invitation.invite_code
      );

      if (mountedRef.current) {
        setError("");
        setNotice("Invitation code copied.");
      }
    } catch {
      if (mountedRef.current) {
        setNotice("");
        setError(
          "Unable to copy automatically. Select and copy the code manually."
        );
      }
    }
  }

  return (
    <section className={panelClass}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="!m-0 text-base font-semibold text-heading sm:text-lg">
            Staff invitations
          </h2>

          <p className="!mb-0 !mt-1.5 text-sm leading-relaxed text-muted">
            Create a single-use waiter registration code.
          </p>
        </div>

        <Link
          to="/team"
          className="text-sm font-medium !text-brand-600 !no-underline hover:underline"
        >
          Team Management
        </Link>
      </div>

      <div className="mt-4 space-y-3">
        <Notice message={error} error />
        <Notice message={notice} />

        <button
          type="button"
          disabled={disabled || creating}
          onClick={() => void generateInvitation()}
          className={`${primaryButtonClass} w-full sm:w-auto`}
        >
          {creating
            ? "Creating invitation..."
            : "Generate invitation"}
        </button>

        {invitation && (
          <div className="min-w-0 space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
            <p className="!m-0 text-xs font-medium text-muted">
              Invitation code
            </p>

            <code className="block select-all break-all text-base font-semibold text-heading">
              {invitation.invite_code}
            </code>

            <p className="!m-0 break-words text-xs leading-relaxed text-muted">
              Expires:{" "}
              {formatDate(invitation.expires_at)}
            </p>

            <p className="!m-0 text-xs leading-relaxed text-muted">
              Share this code privately with the intended waiter.
            </p>

            {expired ? (
              <p className="!m-0 text-xs font-medium text-red-700">
                This invitation has expired.
              </p>
            ) : (
              <button
                type="button"
                disabled={disabled || creating}
                onClick={() => void copyInvitation()}
                className={secondaryButtonClass}
              >
                Copy code
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function SessionConfirmation({
  revokeAll,
  onCancel,
  onConfirm,
}: {
  revokeAll: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef =
    useRef<HTMLDialogElement>(null);

  const cancelRef =
    useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (!dialog.open) {
      dialog.showModal();
    }

    cancelRef.current?.focus();

    return () => {
      if (dialog.open) {
        dialog.close();
      }

      if (previousFocus?.isConnected) {
        previousFocus.focus({
          preventScroll: true,
        });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={
        revokeAll
          ? "Sign out everywhere"
          : "Sign out session"
      }
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border-0 bg-white p-0 text-heading shadow-panel backdrop:bg-black/50"
    >
      <div className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 sm:p-6">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-red-600">
          <SecurityIcon />
        </div>

        <h2 className="!m-0 text-lg font-semibold text-heading">
          {revokeAll
            ? "Sign out everywhere?"
            : "Sign out this session?"}
        </h2>

        <p className="!mb-0 !mt-2 text-sm leading-relaxed text-muted">
          {revokeAll
            ? "All active sessions, including this one, will be signed out."
            : "The selected browser session will lose access to your account."}
        </p>

        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className={secondaryButtonClass}
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={onConfirm}
            className={dangerButtonClass}
          >
            {revokeAll
              ? "Sign out all sessions"
              : "Sign out"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function DeviceIcon() {
  return (
    <svg
      className="h-5 w-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="4"
        width="18"
        height="13"
        rx="2"
      />

      <path d="M12 17v4M8 21h8" />
    </svg>
  );
}

function SecurityIcon() {
  return (
    <svg
      className="h-6 w-6 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />

      <path d="M12 8v5M12 17h.01" />
    </svg>
  );
}