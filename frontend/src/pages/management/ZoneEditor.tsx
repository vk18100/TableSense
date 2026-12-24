import { useState, type MouseEvent } from "react";
import Button from "../../components/ui/Button";
import Modal from "../../components/ui/Modal";
import demoZones from "./demoZones.json";

type Point = [number, number];
export type Mapping = {
  frame_size: [number, number];
  zones: Record<string, Point[]>;
};

type Props = {
  frame: string;
  mapping: Mapping;
  tables: string[];
  demo: boolean;
  saving: boolean;
  error: string;
  close: () => void;
  save: (value: Mapping) => void;
};

function readMapping(value: {frame_size: number[]; zones: Record<string, number[][]>}, names: string[]): Mapping {
  const [w, h] = value.frame_size;
  if (![w, h].every(n => Number.isInteger(n) && n > 0 && n <= 16384)) throw Error();
  const zones: Mapping["zones"] = {};
  for (const [key, points] of Object.entries(value.zones)) {
    if (!names.includes(key) || !Array.isArray(points) || points.length > 65) throw Error();
    for (const p of points) {
      if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isInteger) ||
          p[0] < 0 || p[0] > w || p[1] < 0 || p[1] > h) throw Error();
    }
    const last = points[points.length - 1];
    const closed = points.length > 3 && Math.hypot(last[0]-points[0][0], last[1]-points[0][1]) <= 7;
    zones[key] = (closed ? points.slice(0, -1) : points).map(([x,y]) => [x,y]);
  }
  return { frame_size: [w, h], zones };
}

export default function ZoneEditor(props: Props) {
  const names = [...props.tables, "DOOR", "QUEUE"];
  const [selected, select] = useState(names[0]);
  const [mapping, setMapping] = useState(props.mapping);
  const [error, setError] = useState("");
  const [w, h] = mapping.frame_size;
  const points = mapping.zones[selected] ?? [];
  const unfinished = Object.keys(mapping.zones).filter(key => mapping.zones[key].length < 3);
  const scale = Math.min(w / 840, h / 480);

  function replace(next: Point[]) {
    const zones = { ...mapping.zones };
    if (next.length) zones[selected] = next;
    else delete zones[selected];
    setMapping({ ...mapping, zones });
    setError("");
  }

  function add(event: MouseEvent<SVGSVGElement>) {
    if (points.length >= 64) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(w * (event.clientX - rect.left) / rect.width);
    const y = Math.round(h * (event.clientY - rect.top) / rect.height);
    replace([...points, [x, y]]);
  }

  async function loadZones(file: File) {
    try {
      if (file.size > 180000) throw Error();
      setMapping(readMapping(JSON.parse(await file.text()), names));
      setError("");
    } catch {
      setError("Choose a TableSense zones JSON for this floor with a valid frame size.");
    }
  }

  return (
    <Modal open title="Map camera zones" size="2xl" onClose={props.close}
      closeOnBackdrop={false} loading={props.saving}
      description="Pick a zone and click its corners on the paused frame. Each outline closes automatically."
      footer={<>
        <Button variant="outline" disabled={props.saving} onClick={props.close}>Cancel</Button>
        <Button loading={props.saving} disabled={!!unfinished.length} onClick={() => props.save(mapping)}>Save zones</Button>
      </>}>
      <div className="flex flex-wrap gap-2 pb-4">
        {names.map(name => (
          <Button key={name} size="sm" aria-pressed={name === selected}
            variant={name === selected ? "primary" : "outline"} onClick={() => select(name)}>
            {name}{mapping.zones[name]?.length >= 3 ? " ✓" : ""}
          </Button>
        ))}
      </div>
      <div className="relative overflow-hidden rounded-xl bg-neutral-900">
        <img src={props.frame} alt="Calibration frame" draggable={false} className="block w-full select-none" />
        <svg viewBox={["0", "0", w, h].join(" ")} preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full cursor-crosshair touch-manipulation"
          role="img" aria-label={"Draw " + selected} onClick={add}>
          {Object.entries(mapping.zones).map(([name, vertices]) => {
            if (!vertices.length) return null;
            const color = name === selected ? "#ff873b" : "#66f5ce";
            return <g key={name}>
              <polygon points={vertices.map(p => p.join(",")).join(" ")} fill={color}
                fillOpacity={0.22} stroke={color} strokeWidth={2 * scale} />
              {vertices.map(([x,y], index) =>
                <circle key={index} cx={x} cy={y} r={4 * scale} fill={color} stroke="white" strokeWidth={scale} />)}
              <text x={Math.min(w - 55 * scale, vertices[0][0])} y={Math.max(17 * scale, vertices[0][1] - 9 * scale)}
                fill="white" stroke="#171717" strokeWidth={4 * scale} paintOrder="stroke" fontWeight="700" fontSize={14 * scale}>{name}</text>
            </g>;
          })}
        </svg>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm font-medium">{selected} · {points.length} points</span>
        <Button variant="outline" size="sm" disabled={!points.length} onClick={() => replace(points.slice(0,-1))}>Undo point</Button>
        <Button variant="outline" size="sm" disabled={!points.length} onClick={() => replace([])}>Clear zone</Button>
        {props.demo && <Button variant="secondary" size="sm" onClick={() => setMapping(readMapping(demoZones, Object.keys(demoZones.zones)))}>Use demo zones</Button>}
      </div>
      <label className="mt-4 block text-sm font-medium">Import existing zones
        <input className="mt-1 block w-full !bg-white !p-2 !text-xs !text-neutral-700" type="file" accept=".json"
          onChange={e => {
            const file = e.target.files?.[0];
            if (file) void loadZones(file);
            e.target.value = "";
          }} />
      </label>
      {unfinished.length > 0 && <p className="mt-2 text-sm text-amber-700">Add at least 3 points or clear {unfinished.join(", ")}.</p>}
      {(error || props.error) && <p role="alert" className="mt-2 text-sm text-red-700">{error || props.error}</p>}
    </Modal>
  );
}
