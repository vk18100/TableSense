import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import WorkspaceSetup from "../components/management/WorkspaceSetup";
import { api } from "../api";
import { useAuth } from "../hooks/useAuth";

interface RestaurantSettings {
  service_due_minutes: number;
  clearing_alert_minutes: number;
  escalate_minutes: number;
  tables_per_waiter: number;
  open_hour: number;
  close_hour: number;
}

type SettingKey = keyof RestaurantSettings;
type SettingsDraft = Record<SettingKey, string>;
type FieldErrors = Partial<Record<SettingKey, string>>;

interface Feedback {
  type: "success" | "error";
  message: string;
}

const settingKeys: SettingKey[] = [
  "service_due_minutes",
  "clearing_alert_minutes",
  "escalate_minutes",
  "tables_per_waiter",
  "open_hour",
  "close_hour",
];

const numericFields = [
  {
    key: "service_due_minutes",
    label: "Service alert threshold",
    description:
      "Time a seated table can wait before a service alert is triggered.",
    unit: "min",
  },
  {
    key: "clearing_alert_minutes",
    label: "Cleaning alert delay",
    description:
      "Time before a table requiring cleaning generates an alert.",
    unit: "min",
  },
  {
    key: "escalate_minutes",
    label: "Manager escalation delay",
    description:
      "Delay before an unresolved service alert is escalated.",
    unit: "min",
  },
] as const;

const inputClass =
  "!m-0 !h-11 !w-full !rounded-xl !border !border-solid !border-neutral-200 !bg-white !px-3 text-sm !text-neutral-900 outline-none transition focus:!border-orange-500 focus:!ring-2 focus:!ring-orange-100 disabled:opacity-60";

const secondaryButton =
  "!m-0 inline-flex items-center justify-center gap-2 !rounded-xl !border !border-solid !border-neutral-200 !bg-white !px-4 !py-2.5 text-sm font-medium !text-neutral-700 !shadow-none hover:!bg-neutral-50 disabled:opacity-50";

const primaryButton =
  "!m-0 inline-flex items-center justify-center gap-2 !rounded-xl !border-0 !bg-[#f36b36] !px-5 !py-3 text-sm font-semibold !text-white !shadow-none hover:!bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50";


function isSettings(
  value: unknown
): value is RestaurantSettings {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  const settings = value as Record<string, unknown>;

  return settingKeys.every(
    (key) =>
      typeof settings[key] === "number" &&
      Number.isFinite(settings[key])
  );
}

function toDraft(
  settings: RestaurantSettings
): SettingsDraft {
  return {
    service_due_minutes: String(
      settings.service_due_minutes
    ),
    clearing_alert_minutes: String(
      settings.clearing_alert_minutes
    ),
    escalate_minutes: String(
      settings.escalate_minutes
    ),
    tables_per_waiter: String(
      settings.tables_per_waiter
    ),
    open_hour: String(settings.open_hour),
    close_hour: String(settings.close_hour),
  };
}

function toSettings(
  draft: SettingsDraft
): RestaurantSettings {
  return {
    service_due_minutes: Number(
      draft.service_due_minutes
    ),
    clearing_alert_minutes: Number(
      draft.clearing_alert_minutes
    ),
    escalate_minutes: Number(
      draft.escalate_minutes
    ),
    tables_per_waiter: Number(
      draft.tables_per_waiter
    ),
    open_hour: Number(draft.open_hour),
    close_hour: Number(draft.close_hour),
  };
}

function validateSettings(
  draft: SettingsDraft
): FieldErrors {
  const errors: FieldErrors = {};
  const values = toSettings(draft);

  for (const key of settingKeys) {
    if (
      !draft[key].trim() ||
      !Number.isFinite(values[key])
    ) {
      errors[key] = "Enter a valid number.";
    }
  }

  const positiveFields: SettingKey[] = [
    "service_due_minutes",
    "clearing_alert_minutes",
    "escalate_minutes",
    "tables_per_waiter",
  ];

  for (const key of positiveFields) {
    if (!errors[key] && values[key] <= 0) {
      errors[key] = "Value must be greater than zero.";
    }
  }

  if (
    !errors.open_hour &&
    (
      !Number.isInteger(values.open_hour) ||
      values.open_hour < 0 ||
      values.open_hour > 23
    )
  ) {
    errors.open_hour = "Select a valid opening time.";
  }

  if (
    !errors.close_hour &&
    (
      !Number.isInteger(values.close_hour) ||
      values.close_hour < 1 ||
      values.close_hour > 24
    )
  ) {
    errors.close_hour = "Select a valid closing time.";
  }

  if (
    !errors.open_hour &&
    !errors.close_hour &&
    values.close_hour <= values.open_hour
  ) {
    errors.close_hour =
      "Closing time must be after opening time.";
  }

  return errors;
}

function formatHour(hour: number) {
  if (hour === 24) return "12:00 AM (next day)";

  return `${hour % 12 || 12}:00 ${
    hour >= 12 ? "PM" : "AM"
  }`;
}

function formatDate(value: string | null) {
  if (!value) return "Not available";

  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}


export function Settings() {
  const { user, authEnabled, ready } = useAuth();

  const canManage =
    ready &&
    (!authEnabled || user?.role === "manager");

  const [saved, setSaved] =
    useState<RestaurantSettings | null>(null);

  const [draft, setDraft] =
    useState<SettingsDraft | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [errors, setErrors] =
    useState<FieldErrors>({});

  const [feedback, setFeedback] =
    useState<Feedback | null>(null);

  const [reloadVersion, setReloadVersion] =
    useState(0);

  const [requiresReload, setRequiresReload] =
    useState(false);

  const [lastFetched, setLastFetched] =
    useState<string | null>(null);

  const [lastSaved, setLastSaved] =
    useState<string | null>(null);

  const saveLock = useRef(false);

  const saveController =
    useRef<AbortController | null>(null);

  const busy = loading || saving;

  const dirty =
    draft !== null &&
    saved !== null &&
    settingKeys.some(
      (key) => draft[key] !== String(saved[key])
    );


  // Load the actual restaurant configuration.

  useEffect(() => {
    if (!canManage) return;

    const controller = new AbortController();
    let active = true;

    const timeout = window.setTimeout(
      () => controller.abort(),
      15000
    );

    async function loadSettings() {
      setLoading(true);
      setFeedback(null);

      try {
        const response = await api<unknown>(
          "/api/settings",
          {
            signal: controller.signal,
          }
        );

        if (!isSettings(response)) {
          throw new Error(
            "Invalid settings response from the server."
          );
        }

        if (!active) return;

        setSaved(response);
        setDraft(toDraft(response));
        setErrors({});
        setRequiresReload(false);
        setLastFetched(new Date().toISOString());

      } catch (error) {
        if (!active) return;

        setRequiresReload(true);

        setFeedback({
          type: "error",
          message: controller.signal.aborted
            ? "Settings request timed out. Please reload."
            : error instanceof Error
              ? error.message
              : "Unable to load restaurant settings.",
        });

      } finally {
        window.clearTimeout(timeout);

        if (active) {
          setLoading(false);
        }
      }
    }

    void loadSettings();

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [canManage, reloadVersion]);


  useEffect(() => {
    return () => {
      saveController.current?.abort();
    };
  }, []);


  // Warn before refreshing with unsaved changes.

  useEffect(() => {
    if (!dirty && !saving) return;

    function handleBeforeUnload(
      event: BeforeUnloadEvent
    ) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener(
      "beforeunload",
      handleBeforeUnload
    );

    return () => {
      window.removeEventListener(
        "beforeunload",
        handleBeforeUnload
      );
    };
  }, [dirty, saving]);


  function updateField(
    key: SettingKey,
    value: string
  ) {
    if (busy || requiresReload) return;

    setDraft((previous) =>
      previous
        ? { ...previous, [key]: value }
        : null
    );

    setErrors((previous) => {
      const next = { ...previous };

      delete next[key];

      if (
        key === "open_hour" ||
        key === "close_hour"
      ) {
        delete next.close_hour;
      }

      return next;
    });

    setFeedback(null);
  }

  function discardChanges() {
    if (!saved || busy || requiresReload) return;

    setDraft(toDraft(saved));
    setErrors({});
    setFeedback(null);
  }

  function reloadSettings() {
    if (busy) return;

    if (
      dirty &&
      !window.confirm(
        "Reload settings and discard unsaved changes?"
      )
    ) {
      return;
    }

    setLoading(true);

    setReloadVersion(
      (previous) => previous + 1
    );
  }


  // Submit changed fields only.

  async function saveSettings(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (
      !canManage ||
      !draft ||
      !saved ||
      !dirty ||
      busy ||
      requiresReload ||
      saveLock.current
    ) {
      return;
    }

    const validation = validateSettings(draft);

    setErrors(validation);

    if (Object.keys(validation).length > 0) {
      setFeedback({
        type: "error",
        message:
          "Please correct the highlighted settings.",
      });

      return;
    }

    const values = toSettings(draft);

    const changes: Partial<RestaurantSettings> = {};

    for (const key of settingKeys) {
      if (values[key] !== saved[key]) {
        changes[key] = values[key];
      }
    }

    if (Object.keys(changes).length === 0) {
      setDraft(toDraft(saved));
      return;
    }

    saveLock.current = true;

    setSaving(true);
    setFeedback(null);

    const controller = new AbortController();

    saveController.current = controller;

    const timeout = window.setTimeout(
      () => controller.abort(),
      15000
    );

    try {
      const response = await api<unknown>(
        "/api/settings",
        {
          method: "PUT",
          body: changes,
          signal: controller.signal,
        }
      );

      if (!isSettings(response)) {
        throw new Error(
          "Unexpected response from the server."
        );
      }

      const confirmed = settingKeys.every(
        (key) =>
          changes[key] === undefined ||
          response[key] === changes[key]
      );

      setSaved(response);
      setDraft(toDraft(response));
      setErrors({});

      const timestamp = new Date().toISOString();

      setLastFetched(timestamp);

      if (!confirmed) {
        setFeedback({
          type: "error",
          message:
            "The server returned different values. Review the stored configuration.",
        });

        return;
      }

      setLastSaved(timestamp);
      setRequiresReload(false);

      setFeedback({
        type: "success",
        message:
          "Restaurant settings saved successfully.",
      });

    } catch (error) {
      // A timed-out write may already have reached the server.

      setRequiresReload(true);

      setFeedback({
        type: "error",
        message: controller.signal.aborted
          ? "Save request timed out. Reload before trying again."
          : `${
              error instanceof Error
                ? error.message
                : "Unable to save settings."
            } Reload before trying again.`,
      });

    } finally {
      window.clearTimeout(timeout);

      if (saveController.current === controller) {
        saveController.current = null;
      }

      saveLock.current = false;
      setSaving(false);
    }
  }


  if (!ready) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-10 text-center text-sm text-neutral-500">
        Checking permissions...
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-10 text-center">
        <h2 className="!m-0 text-xl font-semibold">
          Manager access required
        </h2>

        <p className="!mb-0 !mt-2 text-sm text-neutral-500">
          You do not have permission to modify
          restaurant settings.
        </p>
      </div>
    );
  }


  const preview = draft
    ? toSettings(draft)
    : null;

  const operatingDuration =
    preview &&
    draft?.open_hour.trim() &&
    draft?.close_hour.trim() &&
    Number.isInteger(preview.open_hour) &&
    Number.isInteger(preview.close_hour) &&
    preview.open_hour >= 0 &&
    preview.open_hour <= 23 &&
    preview.close_hour <= 24 &&
    preview.close_hour > preview.open_hour
      ? preview.close_hour - preview.open_hour
      : null;

  const disabled = busy || requiresReload;


  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-6 !p-0">

      <header className="flex flex-wrap items-center justify-between gap-4">

        <div>
          <h1 className="!m-0 text-3xl font-bold tracking-tight text-neutral-900">
            Settings
          </h1>

          <p className="!mb-0 !mt-2 text-sm text-neutral-500">
            Manage restaurant operations and configuration.
          </p>
        </div>

        <button
          type="button"
          onClick={reloadSettings}
          disabled={busy}
          className={secondaryButton}
        >
          <Icon
            name="refresh"
            className={loading ? "animate-spin" : ""}
          />

          {loading ? "Loading..." : "Reload"}
        </button>

      </header>


      {!authEnabled && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700"
        >
          Development mode: backend authentication
          is disabled.
        </div>
      )}


      {feedback && (
        <div
          role={
            feedback.type === "error"
              ? "alert"
              : "status"
          }
          className={`flex items-center gap-3 rounded-xl border p-4 text-sm ${
            feedback.type === "success"
              ? "border-green-200 bg-green-50 text-green-700"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <Icon
            name={
              feedback.type === "success"
                ? "check"
                : "alert"
            }
          />

          <span>{feedback.message}</span>
        </div>
      )}


      {requiresReload && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700"
        >
          Reload the configuration before making
          further changes.
        </div>
      )}


      {authEnabled && user?.role === "manager" && <WorkspaceSetup />}

      {loading && !draft ? (

        <div
          role="status"
          className="flex items-center justify-center gap-3 rounded-2xl border border-neutral-200 bg-white p-12"
        >
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-orange-100 border-t-orange-500" />

          <span className="text-sm text-neutral-500">
            Loading restaurant settings...
          </span>
        </div>

      ) : !draft ? (

        <section className="rounded-2xl border border-neutral-200 bg-white p-10 text-center">

          <h2 className="!m-0 text-lg font-semibold">
            Settings unavailable
          </h2>

          <p className="!mb-0 !mt-2 text-sm text-neutral-500">
            Restaurant configuration could not be loaded.
          </p>

          <button
            type="button"
            onClick={reloadSettings}
            className={`${secondaryButton} !mt-5`}
          >
            Try again
          </button>

        </section>

      ) : (

        <form
          noValidate
          onSubmit={saveSettings}
          aria-busy={busy}
          className="!m-0 !w-full !max-w-none space-y-5 !border-0 !bg-transparent !p-0 !shadow-none"
        >

          <div className="grid min-w-0 grid-cols-1 items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_300px]">

            <div className="min-w-0 space-y-5">

              <SettingsPanel
                title="Restaurant Operations"
                description="Configure the daily restaurant schedule."
                icon="clock"
              >

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">

                  <HourField
                    name="open_hour"
                    label="Opening time"
                    value={draft.open_hour}
                    error={errors.open_hour}
                    disabled={disabled}
                    onChange={updateField}
                  />

                  <HourField
                    name="close_hour"
                    label="Closing time"
                    value={draft.close_hour}
                    error={errors.close_hour}
                    disabled={disabled}
                    onChange={updateField}
                  />

                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-50 p-4">

                  <span className="text-sm font-medium text-neutral-600">
                    Daily operating duration
                  </span>

                  <span className="text-xl font-bold text-neutral-900">
                    {operatingDuration === null
                      ? "—"
                      : `${operatingDuration} hrs`}
                  </span>

                </div>

                <p className="!mb-0 !mt-3 text-xs leading-relaxed text-neutral-500">
                  Operating hours are used in restaurant
                  analytics and staffing forecasts.
                  Overnight schedules are not supported
                  by this form.
                </p>

              </SettingsPanel>


              <SettingsPanel
                title="Service & Alert Rules"
                description="Configure operational alert thresholds."
                icon="bell"
              >

                <div className="divide-y divide-neutral-100">

                  {numericFields.map((field) => (
                    <NumberField
                      key={field.key}
                      name={field.key}
                      label={field.label}
                      description={field.description}
                      unit={field.unit}
                      value={draft[field.key]}
                      error={errors[field.key]}
                      disabled={disabled}
                      onChange={updateField}
                    />
                  ))}

                </div>

                <p className="!mb-0 !mt-4 rounded-xl bg-neutral-50 p-4 text-xs leading-relaxed text-neutral-500">
                  These rules affect operational alerts,
                  not AI detection thresholds or trained
                  models.
                </p>

              </SettingsPanel>


              <SettingsPanel
                title="Staffing Configuration"
                description="Configure restaurant staffing preferences."
                icon="users"
              >

                <NumberField
                  name="tables_per_waiter"
                  label="Tables per waiter"
                  description="Table-to-waiter ratio used when calculating recommended staffing."
                  unit="tables"
                  value={draft.tables_per_waiter}
                  error={errors.tables_per_waiter}
                  disabled={disabled}
                  onChange={updateField}
                />

              </SettingsPanel>

            </div>


            <aside className="min-w-0">

              <SettingsPanel
                title="Configuration Status"
                description="Current configuration information."
                icon="settings"
              >

                <div className="divide-y divide-neutral-100">

                  <StatusRow
                    label="Status"
                    value={
                      requiresReload
                        ? "Reload required"
                        : saving
                          ? "Saving"
                          : loading
                            ? "Loading"
                            : dirty
                              ? "Unsaved changes"
                              : "Up to date"
                    }
                  />

                  <StatusRow
                    label="Last fetched"
                    value={formatDate(lastFetched)}
                  />

                  <StatusRow
                    label="Last saved this session"
                    value={
                      lastSaved
                        ? formatDate(lastSaved)
                        : "Not saved yet"
                    }
                  />

                </div>

              </SettingsPanel>

            </aside>

          </div>


          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5">

            <div>

              <p className="!m-0 text-sm font-semibold text-neutral-800">
                {requiresReload
                  ? "Reload required"
                  : dirty
                    ? "Unsaved changes"
                    : "Configuration up to date"}
              </p>

              <p className="!mb-0 !mt-1 text-xs text-neutral-500">
                {requiresReload
                  ? "Verify stored values before editing."
                  : dirty
                    ? "Save to apply your updated settings."
                    : "There are no pending changes."}
              </p>

            </div>

            <div className="flex flex-wrap items-center gap-2">

              <button
                type="button"
                onClick={discardChanges}
                disabled={
                  !dirty || busy || requiresReload
                }
                className={secondaryButton}
              >
                Discard changes
              </button>

              <button
                type="submit"
                disabled={
                  !dirty || busy || requiresReload
                }
                className={primaryButton}
              >
                <Icon name="save" />

                {saving
                  ? "Saving..."
                  : "Save changes"}
              </button>

            </div>

          </div>

        </form>

      )}

    </main>
  );
}


// Reusable configuration panel.

function SettingsPanel({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-neutral-200 bg-white">

      <div className="flex items-center gap-3 border-b border-neutral-100 p-5">

        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
          <Icon name={icon} />
        </div>

        <div className="min-w-0">

          <h2 className="!m-0 text-base font-semibold text-neutral-900">
            {title}
          </h2>

          <p className="!mb-0 !mt-1 text-xs leading-relaxed text-neutral-500">
            {description}
          </p>

        </div>

      </div>

      <div className="p-4 sm:p-5">
        {children}
      </div>

    </section>
  );
}


// Numeric settings input.

function NumberField({
  name,
  label,
  description,
  unit,
  value,
  error,
  disabled,
  onChange,
}: {
  name: SettingKey;
  label: string;
  description: string;
  unit: string;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (
    key: SettingKey,
    value: string
  ) => void;
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_150px]">

      <div>

        <label
          htmlFor={name}
          className="!m-0 block text-sm font-semibold text-neutral-800"
        >
          {label}
        </label>

        <p
          id={`${name}-description`}
          className="!mb-0 !mt-1.5 text-xs leading-relaxed text-neutral-500"
        >
          {description}
        </p>

      </div>

      <div className="min-w-0">

        <div className="relative">

          <input
            id={name}
            name={name}
            type="number"
            step="any"
            min={0}
            inputMode="decimal"
            value={value}
            disabled={disabled}
            aria-invalid={Boolean(error)}
            aria-describedby={
              error
                ? `${name}-description ${name}-error`
                : `${name}-description`
            }
            onChange={(event) =>
              onChange(name, event.target.value)
            }
            className={`${inputClass} !pr-14 ${
              error ? "!border-red-400" : ""
            }`}
          />

          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400">
            {unit}
          </span>

        </div>

        {error && (
          <p
            id={`${name}-error`}
            className="!mb-0 !mt-2 text-xs text-red-600"
          >
            {error}
          </p>
        )}

      </div>

    </div>
  );
}


// Hour selection uses the existing backend hour format.

function HourField({
  name,
  label,
  value,
  error,
  disabled,
  onChange,
}: {
  name: "open_hour" | "close_hour";
  label: string;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (
    key: SettingKey,
    value: string
  ) => void;
}) {
  const firstHour =
    name === "open_hour" ? 0 : 1;

  const hours = Array.from(
    { length: 24 },
    (_, index) => index + firstHour
  );

  const supported = hours.some(
    (hour) => String(hour) === value
  );

  return (
    <div className="min-w-0 space-y-2">

      <label
        htmlFor={name}
        className="!m-0 block text-sm font-semibold text-neutral-800"
      >
        {label}
      </label>

      <select
        id={name}
        name={name}
        value={value}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        aria-describedby={
          error ? `${name}-error` : undefined
        }
        onChange={(event) =>
          onChange(name, event.target.value)
        }
        className={`${inputClass} ${
          error ? "!border-red-400" : ""
        }`}
      >

        {!supported && (
          <option value={value}>
            Select a valid hour
          </option>
        )}

        {hours.map((hour) => (
          <option
            key={hour}
            value={String(hour)}
          >
            {formatHour(hour)}
          </option>
        ))}

      </select>

      {error && (
        <p
          id={`${name}-error`}
          className="!m-0 text-xs text-red-600"
        >
          {error}
        </p>
      )}

    </div>
  );
}


function StatusRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-4">

      <span className="text-xs text-neutral-500">
        {label}
      </span>

      <span className="min-w-0 break-words text-right text-xs font-semibold text-neutral-800">
        {value}
      </span>

    </div>
  );
}


// Local icons keep the page dependency-free.

type IconName =
  | "clock"
  | "bell"
  | "users"
  | "settings"
  | "refresh"
  | "save"
  | "check"
  | "alert";

const iconPaths: Record<IconName, ReactNode> = {
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),

  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </>
  ),

  users: (
    <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 21v-3a6 6 0 0 1 12 0v3" />
      <path d="M17 4a3 3 0 0 1 0 6M18 13a5 5 0 0 1 3 5v3" />
    </>
  ),

  settings: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
      <circle cx="9" cy="7" r="2" fill="white" />
      <circle cx="15" cy="12" r="2" fill="white" />
      <circle cx="9" cy="17" r="2" fill="white" />
    </>
  ),

  refresh: (
    <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />
  ),

  save: (
    <>
      <path d="M4 3h13l4 4v14H3V3h1Z" />
      <path d="M7 3v6h10V3M7 21v-8h10v8" />
    </>
  ),

  check: (
    <path d="m5 12 4 4L19 6" />
  ),

  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16h.01" />
    </>
  ),
};

function Icon({
  name,
  className = "",
}: {
  name: IconName;
  className?: string;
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
      className={`h-5 w-5 shrink-0 ${className}`}
    >
      {iconPaths[name]}
    </svg>
  );
}

export default Settings;