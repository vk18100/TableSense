import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLive } from "../../live";
import type { Layout, LayoutShape, LayoutTable } from "../../types";
import Button from "../ui/Button";
import ConfirmDialog from "../common/ConfirmDialog";

type Table = Pick<LayoutTable, "shape" | "seats">;
type KeyKind = "agent" | "ingest";
const labels = { agent: "camera", ingest: "event API" };
const input = "!h-10 !min-w-0 !rounded-lg !border !border-neutral-200 !bg-white !px-2 !py-1 !text-sm !text-heading";

export default function WorkspaceSetup() {
  const { user } = useAuth();
  const { refresh } = useLive();
  const [tables, setTables] = useState<Table[]>([]);
  const [rotation, setRotation] = useState<KeyKind>();
  const [secret, setSecret] = useState<{ kind: KeyKind; key: string }>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<Layout>("/api/layout", { signal: controller.signal })
      .then(layout => setTables(layout.tables.map(({ shape, seats }) => ({ shape, seats }))))
      .catch(() => { if (!controller.signal.aborted) setError("Unable to load the floor."); });
    return () => controller.abort();
  }, []);

  function edit(index: number, update: Partial<Table>) {
    setNotice("");
    setTables(current => current.map((t, i) => i === index ? { ...t, ...update } : t));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setNotice("");
    setError("");
    try {
      await api("/api/workspace/floor", { method: "PUT", body: { tables } });
      await refresh();
      setNotice("Floor saved. Map any new tables in Cameras.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the floor.");
    } finally {
      setSaving(false);
    }
  }

  async function rotate() {
    if (!rotation) return;
    setError("");
    setNotice("");
    try {
      const { key } = await api<{ key: string }>(`/api/workspace/keys/${rotation}`, { method: "POST" });
      setSecret({ kind: rotation, key });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate a key.");
    } finally {
      setRotation(undefined);
    }
  }

  return (
    <section className="min-w-0 rounded-card border border-neutral-200 bg-white p-4 text-sm sm:p-5">
      <h2 className="m-0 break-words text-lg font-semibold">{user?.restaurant_name}</h2>
      <details className="mt-2">
        <summary className="cursor-pointer py-2 font-semibold text-brand-700">Floor setup · {tables.length} {tables.length === 1 ? "table" : "tables"}</summary>
        <form onSubmit={save} className="space-y-3">
          <p className="text-muted">Adding or removing tables rearranges the grid. Stop detection before saving.</p>
          <fieldset disabled={saving} className="m-0 grid max-h-80 min-w-0 gap-3 overflow-y-auto border-0 p-0 lg:grid-cols-2">
            {tables.map((table, i) => {
              const id = `T${String(i + 1).padStart(2, "0")}`;
              return (
                <div key={id} className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
                  <strong>{id}</strong>
                  <select className={input} value={table.shape} aria-label={`${id} shape`}
                    onChange={e => edit(i, { shape: e.target.value as LayoutShape })}>
                    <option value="rect">Rectangle</option><option value="round">Round</option>
                  </select>
                  <select className={input} value={table.seats} aria-label={`${id} seats`}
                    onChange={e => edit(i, { seats: Number(e.target.value) })}>
                    {Array.from({ length: 12 }, (_, j) => <option value={j + 1} key={j}>{j + 1} {j ? "seats" : "seat"}</option>)}
                  </select>
                </div>
              );
            })}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={saving || !tables.length || tables.length >= 50}
              onClick={() => setTables([...tables, { shape: "rect", seats: 4 }])}>Add table</Button>
            <Button type="button" variant="outline" disabled={saving || tables.length < 2}
              onClick={() => setTables(tables.slice(0, -1))}>Remove last</Button>
            <Button type="submit" loading={saving} disabled={!tables.length}>Save floor</Button>
          </div>
        </form>
      </details>
      {user?.is_owner && (
        <details className="mt-1 border-t border-neutral-100" onToggle={e => { if (!e.currentTarget.open) setSecret(undefined); }}>
          <summary className="cursor-pointer py-3 font-semibold text-brand-700">Camera and event API keys</summary>
          <p className="mb-3 text-muted">Use the camera key with the restaurant PC. The event API key is only for direct event uploads.</p>
          <div className="flex flex-wrap gap-2">
            {(["agent", "ingest"] as const).map(kind => (
              <Button type="button" key={kind} variant="outline" disabled={!!secret}
                onClick={() => setRotation(kind)}>Generate {labels[kind]} key</Button>
            ))}
          </div>
          {secret && (
            <div className="mt-3 space-y-2 rounded-lg bg-amber-50 p-3">
              <p>Save this {labels[secret.kind]} key privately now. It will only be shown once.</p>
              <input aria-label="New connection key" readOnly className={input + " w-full font-mono"}
                onFocus={e => e.target.select()} value={secret.key} />
              <button type="button" className="font-semibold text-brand-700" onClick={() => setSecret(undefined)}>Done, hide key</button>
            </div>
          )}
          <ConfirmDialog open={!!rotation} title="Generate a new key?" variant="danger" confirmText="Generate key"
            message="The old key will stop working immediately. Reconnect your device with the new key."
            onConfirm={rotate} onCancel={() => setRotation(undefined)} />
        </details>
      )}
      {notice && <p role="status" className="mt-2 text-green-800">{notice}</p>}
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
    </section>
  );
}
