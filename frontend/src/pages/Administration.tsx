import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import ConfirmDialog from "../components/common/ConfirmDialog";

const tabs = {
  restaurants: "Restaurants",
  users: "Users",
  activity: "Security activity",
};
type Tab = keyof typeof tabs;
type Directory = Exclude<Tab, "activity">;
type Entry = { id: number; name: string; suspended: boolean; protected: boolean; removed?: boolean };
type Restaurant = Entry & { members: number; online: boolean };
type Member = Entry & {
  restaurant: string;
  restaurant_suspended: boolean;
  is_owner: boolean;
  role: "manager" | "waiter";
};
type Event = {
  id: number;
  action: string;
  name: string;
  target: string;
  restaurant: string;
  created_at: string;
};
type Overview = {
  restaurants: number;
  suspended: number;
  managers: number;
  waiters: number;
  connected: number;
  checked_at: string;
  items: (Restaurant | Member | Event)[];
  total: number;
  page_size: number;
};

const events: Record<string, string> = {
  LOGIN_FAILED: "Sign-in failed",
  LOGIN_SUCCESS: "Signed in",
  USER_SUSPENDED: "User suspended",
  USER_REACTIVATED: "User reactivated",
  RESTAURANT_SUSPENDED: "Restaurant suspended",
  RESTAURANT_REACTIVATED: "Restaurant reactivated",
};

const icons = {
  restaurant: "M3 10v11h18V10M2 10l2-7h16l2 7a3 3 0 0 1-5 2 3 3 0 0 1-5 0 3 3 0 0 1-5 0 3 3 0 0 1-5-2M9 21v-5h6v5",
  manager: "M12 3 3 7v5q1 6 9 10 8-4 9-10V7z M8 12l3 3 5-6",
  staff: "M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 3a4 4 0 0 1 0 8M18 14q4 1 4 5v2",
  camera: "M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M16 10l6-4v12l-6-4",
  refresh: "M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 16-1l1 2M3 14l1 2a8.5 8.5 0 0 0 16-1",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>;
}

const button = "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-solid border-neutral-200 bg-white px-3 py-2 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-40";
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Stats({ data }: { data: Overview }) {
  const cards = [
    ["restaurant", "Restaurants", data.restaurants, `${data.suspended} suspended`, "bg-brand-50 text-brand-700"],
    ["manager", "Managers", data.managers, "Includes owners", "bg-violet-50 text-violet-700"],
    ["staff", "Waiters", data.waiters, "Across all restaurants", "bg-sky-50 text-sky-700"],
    ["camera", "Camera agents", data.connected, "Connected to this server", "bg-teal-50 text-teal-700"],
  ] as const;
  return <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
    {cards.map(([icon, title, value, detail, shade]) => (
      <div key={title} className="rounded-2xl border border-solid border-neutral-200 bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between gap-1 text-sm font-medium text-neutral-600">
          {title}
          <span className={`hidden rounded-xl p-2 sm:block ${shade}`}><Icon name={icon} /></span>
        </div>
        <div className="my-1 text-3xl font-bold tracking-tight">{value}</div>
        <div className="text-xs text-neutral-500">{detail}</div>
      </div>
    ))}
  </div>;
}

function ActivityRow({ item }: { item: Event }) {
  const login = item.action.startsWith("LOGIN_");
  const context = login ? item.restaurant : item.action.startsWith("RESTAURANT_")
    ? `By ${item.name}` : `${item.restaurant} · By ${item.name}`;
  const warning = item.action === "LOGIN_FAILED" || item.action.endsWith("_SUSPENDED");
  const date = new Date(item.created_at);
  return <li className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-4 text-sm">
    <span className={`w-48 font-semibold ${warning ? "text-red-700" : "text-emerald-700"}`}>
      {events[item.action] ?? item.action}
    </span>
    <div className="min-w-0 flex-auto break-words [overflow-wrap:anywhere]">
      <span className="font-medium">{item.target}</span>
      <p className="mb-0 mt-1 text-xs text-neutral-600">{context}</p>
    </div>
    <time className="text-xs text-neutral-500" dateTime={item.created_at}>
      {date.toLocaleDateString()} · {time.format(date)}
    </time>
  </li>;
}

type Selection = { kind: Directory; item: Entry };

function AccountRow({ item, select }: { item: Restaurant | Member; select: (row: Selection) => void }) {
  const restaurant = "members" in item;
  const paused = !restaurant && item.restaurant_suspended;
  const status = item.removed ? "Removed by team" : item.suspended ? "Suspended" : paused ? "Restaurant suspended" : "Active";
  return <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-3 px-4 py-4 text-sm sm:px-5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_10rem_7rem]">
    <div className="flex min-w-0 items-center gap-3">
      <span className="hidden shrink-0 rounded-xl bg-neutral-100 p-2.5 text-neutral-600 sm:inline-flex">
        <Icon name={restaurant ? "restaurant" : item.role === "manager" ? "manager" : "staff"} />
      </span>
      <div className="min-w-0">
        <div className="font-semibold [overflow-wrap:anywhere]">{item.name}</div>
        <div className="mt-1 text-xs text-neutral-500">
          {restaurant ? `${item.members} ${item.members === 1 ? "member" : "members"}`
            : item.is_owner ? "Owner" : item.role === "manager" ? "Manager" : "Waiter"}
        </div>
      </div>
    </div>
    <span className="col-start-1 row-start-2 text-xs text-neutral-600 [overflow-wrap:anywhere] md:col-auto md:row-auto md:text-sm">
      {restaurant ? (item.online ? "Agent connected" : "Agent offline") : item.restaurant}
    </span>
    <span className={`inline-flex items-center gap-1.5 justify-self-end rounded-full px-2.5 py-1 text-xs font-medium md:justify-self-start ${
      item.suspended || paused ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"
    }`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />{status}
    </span>
    {item.protected
      ? <span className="justify-self-end text-xs text-neutral-500">{restaurant ? "Your restaurant" : "Your account"}</span>
      : <button className={`${button} justify-self-end ${item.suspended ? "text-emerald-800" : "text-red-700"}`}
          onClick={() => select({ item, kind: restaurant ? "restaurants" : "users" })}>
          {item.removed ? "Lift suspension" : item.suspended ? "Reactivate" : "Suspend"}
        </button>}
  </li>;
}

export default function Administration() {
  const [tab, setTab] = useState<Tab>("restaurants");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selection, setSelection] = useState<Selection>();
  const [loading, setLoading] = useState(true);
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const result = await api<Overview>("/api/admin/overview", {
          method: "POST", body: { tab, page, search }, signal,
        });
        if (signal.aborted) return;
        if (!result.items.length && page > 1) {
          setPage(1);
          return;
        }
        setData(result);
      } catch (e) {
        if (signal.aborted) return;
        setData(undefined);
        setError(e instanceof ApiError ? e.message : "Could not reach TableSense. Try refreshing.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [tab, page, search, revision]);

  async function save() {
    if (!selection) return;
    const { kind, item } = selection;
    try {
      await api(`/api/admin/${kind}/${item.id}`, {
        method: "PATCH", body: { suspended: !item.suspended },
      });
      setNotice(item.removed ? "Suspension lifted. Team membership remains removed."
        : `${item.name} ${item.suspended ? "reactivated" : "suspended"}.`);
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "Change could not be confirmed. Check the current status.");
    }
    setSelection(undefined);
    refresh();
  }

  const pages = data ? Math.ceil(data.total / data.page_size) : 0;
  const restoring = selection?.item.suspended;
  const workspace = selection?.kind === "restaurants";
  const removed = selection?.item.removed;
  const action = removed ? "Lift suspension" : restoring ? "Reactivate" : "Suspend";
  const consequence = removed
    ? "This user will still need a new invitation from the restaurant to regain access."
    : restoring
    ? workspace ? "Members can sign in again unless individually suspended." : "Sign-in requires an active restaurant."
    : workspace
      ? "All members will be signed out. Invitations will be cancelled and camera connections will stop."
      : "This user will be signed out. Pending invitations they sent and any open waiter assignments will be cleared.";

  return <div className="mx-auto max-w-7xl space-y-4 text-heading sm:space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="m-0 text-2xl font-bold tracking-tight sm:text-3xl">Platform overview</h2>
        {data && <p className="mb-0 mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-600">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          API and database online <span aria-hidden="true">·</span> Checked {time.format(new Date(data.checked_at))}
        </p>}
      </div>
      <button className={button} onClick={refresh} disabled={loading}><Icon name="refresh" />Refresh</button>
    </header>
    {data && <Stats data={data} />}
    {notice && <div role="status" className="rounded-xl bg-brand-50 p-4 text-sm text-brand-900 [overflow-wrap:anywhere]">{notice}</div>}
    <section className="overflow-hidden rounded-2xl border border-solid border-neutral-200 bg-white" aria-label="Platform records">
      <div className="flex flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-neutral-200 p-4 sm:p-5">
        <div className="flex flex-wrap gap-1 rounded-xl bg-neutral-100 p-1">
          {(Object.keys(tabs) as Tab[]).map(key => <button key={key} aria-pressed={tab === key}
            className={`cursor-pointer rounded-lg border-0 px-1.5 py-2 text-xs font-semibold sm:px-3 sm:text-sm ${tab === key
              ? "bg-white text-brand-700 shadow-sm" : "bg-transparent text-neutral-600 hover:bg-neutral-50"}`}
            onClick={() => { setTab(key); setSearch(""); setPage(1); setNotice(""); }}>
            {tabs[key]}
          </button>)}
        </div>
        <label className="flex w-full items-center gap-2 rounded-xl border border-solid border-neutral-200 px-3 py-2 text-neutral-500 focus-within:border-brand-500 sm:w-64">
          <Icon name="search" />
          <input type="search" aria-label="Search records" maxLength={80} value={search}
            placeholder={tab === "restaurants" ? "Search restaurants" : "Search user or restaurant"}
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-heading outline-none"
            onChange={e => { setSearch(e.target.value); setPage(1); setNotice(""); }} />
        </label>
      </div>
      {error ? <p role="alert" className="p-6 text-sm text-red-700">{error}</p>
        : loading || !data ? <p role="status" className="p-6 text-sm text-neutral-500">Loading records…</p>
        : <>
          {!data.total && <p className="p-8 text-center text-sm text-neutral-500">No matching records.</p>}
          <ul className="m-0 list-none p-0 [&>li+li]:border-0 [&>li+li]:border-t [&>li+li]:border-solid [&>li+li]:border-neutral-100">
            {data.items.map(item => "action" in item
              ? <ActivityRow key={`${item.action}-${item.id}`} item={item} />
              : <AccountRow key={item.id} item={item} select={setSelection} />)}
          </ul>
          <footer className="flex items-center justify-between gap-2 border-0 border-t border-solid border-neutral-100 px-4 py-3 text-xs text-neutral-600 sm:px-5">
            <span>{data.total} {data.total === 1 ? "record" : "records"}</span>
            {pages > 1 && <div className="flex items-center gap-2">
              <button className={button} disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
              {page} / {pages}
              <button className={button} disabled={page === pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>}
          </footer>
        </>}
    </section>
    {selection && <ConfirmDialog open title={removed ? "Lift suspension?" : `${action} ${workspace ? "restaurant" : "user"}?`}
      message={`${selection.item.name} — ${consequence}${restoring ? "" : " Push alerts will need to be enabled again."}`}
      confirmText={action} variant={restoring ? "default" : "danger"}
      onCancel={() => setSelection(undefined)} onConfirm={save} />}
  </div>;
}
