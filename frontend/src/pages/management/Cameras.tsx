import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import Button from "../../components/ui/Button";
import Badge from "../../components/ui/Badge";
import Modal from "../../components/ui/Modal";
import { useCameraPreview } from "./useCameraPreview";
import ZoneEditor, { type Mapping } from "./ZoneEditor";

type Kind = "webcam" | "video" | "rtsp";
type Source = { key: string; label: string; kind: Kind };
type Camera = { id: string; name: string; kind: Kind; source: string; mapping: Mapping };
type Station = {
  configured: boolean; online: boolean; can_publish: boolean; local_demo: boolean;
  sources: Source[]; cameras: Camera[]; tables: string[];
  revision: string; active: string | null; mode: "preview" | "detect" | "stop"; status: string;
  publishing: boolean; fps: number; jpeg: string | null;
  counts: Record<string, number>; queue: number | null;
};

const kinds = { webcam: "USB webcam", video: "Recording", rtsp: "RTSP camera" };
const messages: Record<string, string> = {
  opening: "Opening camera…", loading: "Loading the model on your PC…",
  retrying: "Waiting for the camera…", ended: "Recording finished. Stop to replay.",
  camera_error: "Could not read this source. Check the camera on your PC, then stop and retry.",
  model_error: "Check the model file in vision/config.yaml and the vision dependencies on your PC.",
  pipeline_error: "Detection stopped. Check the vision setup and saved zones on the PC.",
};
const field = "mt-2 block !w-full !rounded-xl !border !border-solid !border-neutral-200 !bg-white !p-3 !text-sm !text-neutral-900";
const base = "/api/cameras";

function message(error: unknown) {
  return error instanceof Error ? error.message : "Camera request failed. Try again.";
}

function CameraIcon() {
  return <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="5" width="14" height="14" rx="3" /><path d="m16 10 6-4v12l-6-4" />
  </svg>;
}

export default function Cameras() {
  const [data, setData] = useState<Station>();
  const [selected, select] = useState("");
  const [refresh, reload] = useState(0);
  const [network, setNetwork] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"add"|"zones"|"remove"|"start"|"setup"|null>(null);
  const [frozen, freeze] = useState("");
  const [source, choose] = useState("");
  const [name, rename] = useState("");
  const [publish, setPublish] = useState(false);

  const camera = data?.cameras.find(c => c.id === selected);
  const active = !!camera && camera.id === data?.active;
  const detecting = active && data?.mode === "detect";
  const playing = active && !network && (data.status === "preview" || data.status === "detecting");
  const stream = useCameraPreview(playing ? selected : "", data?.revision ?? "");
  const streaming = !!stream.firstJpeg;
  const jpeg = stream.firstJpeg ?? data?.jpeg;
  const frame = playing && jpeg ? "data:image/jpeg;base64," + jpeg : "";

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    let controller: AbortController | undefined;
    async function poll() {
      if (document.hidden || stopped) return;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 10000);
      let delay = 2200;
      try {
        const url = streaming ? base : base + "?watch=" + encodeURIComponent(selected);
        const state = await api<Station>(url, { signal: request.signal });
        if (stopped || request !== controller) return;
        setData(state);
        setNetwork("");
        if (state.cameras.length && !state.cameras.some(c => c.id === selected)) {
          select(state.active || state.cameras[0].id);
        }
        if (state.active === selected) delay = streaming ? 850 : 450;
      } catch (err) {
        if (!stopped && request === controller) {
          setNetwork(message(err));
          setData(previous => previous && { ...previous, jpeg: null });
          setDialog(null);
          freeze("");
        }
      } finally {
        window.clearTimeout(timeout);
        if (!stopped && request === controller) timer = window.setTimeout(poll, delay);
      }
    }
    function visibility() {
      window.clearTimeout(timer);
      controller?.abort();
      controller = undefined;
      if (!document.hidden) void poll();
      else {
        setData(previous => previous && { ...previous, jpeg: null });
        freeze("");
        setDialog(null);
      }
    }
    void poll();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stopped = true;
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [selected, refresh, streaming]);

  const available = data?.sources.filter(s => !data.cameras.some(c => c.source === s.key)) ?? [];
  const online = data?.online && !network;
  const connected = online && data.sources.some(s => s.key === camera?.source);
  const mapped = data?.tables.filter(key => camera?.mapping.zones[key]) ?? [];
  const allowPublish = !!data?.can_publish && (camera?.kind !== "video" || data.local_demo);
  const preview = !!frame && data?.status === "preview";
  const cameraPath = "/" + selected;
  const control = cameraPath + "/control";
  function close() {
    setDialog(null);
    freeze("");
    setError("");
  }

  async function send(path: string, body?: object, method = "POST") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{id?: string}>(base + path, { method, body });
      if (method === "DELETE") select("");
      if (result.id) select(result.id);
      close();
      reload(n => n + 1);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const feedback = error && <p className="!my-2 text-sm text-red-700" role="alert">{error}</p>;
  return (
    <main className="!m-0 w-full min-w-0 !max-w-none space-y-5 !p-0 text-neutral-900">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="!m-0 text-xs font-semibold uppercase tracking-wider text-orange-600">Live monitoring</p>
          <h1 className="!mb-0 !mt-1 text-3xl font-bold tracking-tight">Cameras</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge dot variant={online ? "success" : "default"}>{online ? "PC connected" : data ? "PC offline" : "Connecting"}</Badge>
          <Button disabled={!data || !!network || busy} onClick={() => {
            if (!online || !available.length) { setDialog("setup"); return; }
            setError(""); choose(available[0].key); rename(available[0].label); setDialog("add");
          }}>+ Add camera</Button>
        </div>
      </header>
      {network && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{network}</p>}
      {!dialog && feedback}
      {data && !online && !network && <section className="rounded-xl border border-solid border-orange-200 bg-orange-50 p-5 text-sm leading-relaxed text-orange-950">
        <strong>{data.configured ? "Connect the restaurant PC" : "Set up the camera connection"}</strong>
        <p className="!mb-0 !mt-1">{!data.configured && "Set CAMERA_AGENT_KEY on the server and on the restaurant PC. "}
          Choose Add camera for setup instructions. This page reconnects automatically.</p>
      </section>}
      {data && <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_285px]">
        <section className="min-w-0 overflow-hidden rounded-2xl border border-solid border-neutral-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 p-5">
            <h2 className="!m-0 break-all text-base font-semibold">{camera?.name ?? "Camera preview"}</h2>
            {camera && <Badge variant={active && frame ? "success" : "default"} dot>
              {active ? data.status.replace(/_/g," ") : connected ? "Standby" : "Offline"}
            </Badge>}
          </div>
          <div className="relative mx-4 flex aspect-video min-h-[190px] flex-col items-center justify-center overflow-hidden rounded-xl bg-neutral-900 text-center text-white">
            {frame && camera ? <img key={data?.revision} ref={stream.image} alt={camera.name + " preview"}
              src={frame} onLoad={stream.onLoad} decoding="async" draggable={false}
              className="absolute inset-0 h-full w-full transform-gpu object-contain [contain:strict]" /> :
              <div className="flex max-w-sm flex-col items-center gap-3 p-5 text-sm leading-relaxed text-neutral-300">
                <CameraIcon />
                {active ? messages[data.status] ?? "Waiting for a fresh frame…" :
                  !online ? "Waiting for the restaurant PC" :
                  !camera ? "Add an approved source to see the first frame." :
                  !connected ? "Enable this source on your PC." :
                  data.active ? "Stop the active camera before switching." : "Open a preview to check the camera angle."}
              </div>}
          </div>
          {camera && <div className="flex flex-wrap items-center gap-2 p-4">
            {!active ? <Button disabled={!connected || busy || !!data.active} onClick={() => void send(control, {mode:"preview"})}>Open preview</Button> :
              <Button variant="outline" disabled={busy || !!network} onClick={() => void send(control, {mode:"stop"})}>Stop</Button>}
            {preview && <Button variant="outline" disabled={busy} onClick={() => {
              setError("");
              freeze(stream.image.current?.src || frame);
              setDialog("zones");
            }}>Map zones</Button>}
            {preview && <Button disabled={busy || !mapped.length} onClick={() => { setError(""); setPublish(false); setDialog("start"); }}>Start detection</Button>}
            {detecting && <Badge variant={data.publishing ? "success" : "info"}>{data.publishing ? "Updating Live Floor" : "Preview only"}</Badge>}
            {frame && <span className="ml-auto text-xs tabular-nums text-neutral-600">
              Preview {stream.fps === undefined ? "…" : stream.fps.toFixed(1) + " fps"}
              {detecting && (data.fps > 0 ? " · AI " + data.fps.toFixed(1) + " fps" : " · AI warming up…")}
            </span>}
          </div>}
          <div className="px-5 pb-5 pt-3 text-sm leading-relaxed text-neutral-500">
            {camera && preview && !mapped.length ? "Map at least one table to enable detection." :
              detecting ? "Detection continues when you leave. Stop here to close the camera." :
              "Only managers can view frames. TableSense keeps the latest preview in memory and saves no video."}
          </div>
        </section>
        <aside className="flex min-w-0 flex-col gap-4">
          <section className="rounded-2xl border border-solid border-neutral-200 bg-white p-4">
            <h2 className="!m-0 text-base font-semibold">My cameras</h2>
            <div className="my-3 space-y-2">
              {data.cameras.map(c => <button type="button" key={c.id} aria-pressed={selected === c.id}
                onClick={() => { select(c.id); setError(""); }}
                className={"!m-0 flex w-full cursor-pointer items-center justify-between gap-2 !rounded-xl !border !border-solid !p-3 text-left !shadow-none " +
                  (selected === c.id ? "!border-orange-300 !bg-orange-50 !text-orange-950" : "!border-neutral-200 !bg-white !text-neutral-800")}>
                <span className="min-w-0"><span className="block break-all text-sm font-semibold">{c.name}</span>
                  <span className="block text-xs text-neutral-500">{kinds[c.kind]}</span></span>
                {data.active === c.id && <Badge variant="brand" size="sm">Selected on PC</Badge>}
              </button>)}
              {!data.cameras.length && <p className="text-sm text-neutral-500">No saved cameras yet.</p>}
            </div>
            <p className="!m-0 text-xs leading-relaxed text-neutral-500">One active camera at a time. {online && !available.length && "To add another, approve a source on the PC and restart its agent."}</p>
            {camera && !active && <Button size="sm" variant="ghost" className="mt-2 !text-red-700" disabled={busy || !!network} onClick={() => {setError(""); setDialog("remove");}}>Remove camera</Button>}
          </section>
          {camera && <section className="rounded-2xl border border-solid border-neutral-200 bg-white p-4">
            <h2 className="!m-0 text-base font-semibold">Mapped zones</h2>
            <p className="!mb-3 !mt-1 text-xs text-neutral-500">{mapped.length} of {data.tables.length} tables</p>
            <div className="flex flex-wrap gap-2">
              {Object.keys(camera.mapping.zones).map(key => <Badge key={key} variant="default">
                {key}{detecting && frame && key !== "DOOR" ? " · " + (key === "QUEUE" ? data.queue ?? "—" : data.counts[key] ?? "—") : ""}
              </Badge>)}
            </div>
            <Link className="mt-4 inline-flex text-sm font-semibold !text-orange-700" to="/floor">Open Live Floor →</Link>
          </section>}
        </aside>
      </div>}
      {dialog === "setup" && <Modal open title="Connect a camera" onClose={close}
        description="Register the source on a PC that can reach your camera. Its password stays on that PC.">
        {data?.local_demo ? <p className="text-sm leading-relaxed">Practice mode uses one source. Stop the local session with Ctrl+C, then run the launcher again to choose a different source.</p> :
          <ol className="list-decimal space-y-4 pl-5 text-sm leading-relaxed">
            <li>Open the TableSense folder on the restaurant PC and activate its Python environment.</li>
            <li>Run <code className="break-all">python -m camera_agent.setup</code>. Choose RTSP, webcam or a local recording.</li>
            <li>On first setup, set the same <code>CAMERA_AGENT_KEY</code> on the API and PC. Keep the camera address on the PC.</li>
            <li>Start or restart <code className="break-all">python -m camera_agent</code>. Come back here and choose Add camera.</li>
          </ol>}
        <Button className="mt-5" fullWidth onClick={close}>Done</Button>
      </Modal>}
      {dialog === "add" && <Modal open title="Add camera" onClose={close} loading={busy} description="Only sources approved on the connected PC appear here.">
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); void send("", {name:name.trim(), source}); }}>
          <label className="block text-sm font-medium">Camera source
            <select className={field} value={source} required onChange={e => {
              choose(e.target.value); rename(available.find(s => s.key === e.target.value)?.label ?? "");
            }}>
              {available.map(s => <option key={s.key} value={s.key}>{s.label} · {kinds[s.kind]}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Display name
            <input className={field} value={name} required maxLength={64} onChange={e => rename(e.target.value)} />
          </label>
          {feedback}
          <Button fullWidth type="submit" loading={busy} disabled={!name.trim() || !available.some(s => s.key === source)}>Save camera</Button>
        </form>
      </Modal>}
      {dialog === "zones" && frozen && data && camera && <ZoneEditor frame={frozen} mapping={camera.mapping}
        tables={data.tables} demo={camera.source === "demo"} close={close} error={error} saving={busy}
        save={value => void send(cameraPath + "/zones", value, "PUT")} />}
      {dialog === "start" && camera && <Modal open title="Start detection" onClose={close} loading={busy}>
        <p className="!mt-0 text-sm leading-relaxed">Run detection on <strong>{camera.name}</strong> using {mapped.length} mapped tables.
          {camera.kind === "video" && " Playback will start from the beginning."}</p>
        {allowPublish ? <label className="mb-5 flex !flex-row items-start gap-2 text-sm">
          <input type="checkbox" checked={publish} onChange={e => setPublish(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-orange-600" />
          {data?.local_demo ? "Update the local practice floor" : "Update Live Floor, visits and alerts. Stop any other publisher for these tables first."}
        </label> : <p className="mb-5 text-sm text-neutral-500">Preview only. This source cannot change Live Floor.</p>}
        {feedback}
        <Button fullWidth loading={busy} disabled={!preview} onClick={() => void send(control, {mode:"detect",publish:allowPublish && publish})}>Start AI</Button>
      </Modal>}
      {dialog === "remove" && camera && <Modal open title="Remove camera?" onClose={close} loading={busy}>
        <p className="!mt-0 text-sm">Remove {camera.name} and its zone mapping? The source on your PC will stay available.</p>
        {feedback}
        <Button fullWidth loading={busy} variant="danger" onClick={() => void send(cameraPath, undefined, "DELETE")}>Remove profile</Button>
      </Modal>}
    </main>
  );
}
