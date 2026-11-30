import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";

interface Dining { count: number; mean: number; median: number; p90: number; by_table: { table_id: string; count: number; median: number }[]; histogram: { bucket: string; count: number }[] }
interface Hourly { hours: number[]; weekday_hour: Record<string, Record<string, number>>; overall: Record<string, number>; busiest_hour: number | null }
interface Staffing { source: string; tables_per_waiter: number; days: { date: string; weekday: string; hours: { hour: number; expected_tables: number; staff: number }[] }[] }
interface TablePerformance {
  period_days: number;
  total_tables: number;
  available_table_hours: number;
  occupied_table_hours: number;
  utilization_percent: number;
  completed_visits: number;
  turnover_per_table: number;
  by_table: { table_id: string; occupied_hours: number; utilization_percent: number; completed_visits: number }[];
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const BLUE = "#3b82f6", AMBER = "#f59e0b", GRID = "#243556", AXIS = "#9fb0d0";
const tip = { contentStyle: { background: "#0f2147", border: "1px solid #243556", borderRadius: 8, color: "#e6edff" }, cursor: { fill: "#ffffff10" } };

export default function Analytics() {
  const [dining, setDining] = useState<Dining | null>(null);
  const [hourly, setHourly] = useState<Hourly | null>(null);
  const [staff, setStaff] = useState<Staffing | null>(null);
  const [performance, setPerformance] = useState<TablePerformance | null>(null);
  const [wd, setWd] = useState<string>("all");
  const [sd, setSd] = useState(0);
  const [err, setErr] = useState("");

  useEffect(() => {
    Promise.all([
      api<Dining>("/api/analytics/dining-time"),
      api<Hourly>("/api/analytics/hourly"),
      api<Staffing>("/api/analytics/staffing"),
      api<TablePerformance>("/api/analytics/table-performance"),
    ])
      .then(([d, h, s, p]) => {
        setDining(d);
        setHourly(h);
        setStaff(s);
        setPerformance(p);
      })
      .catch((e) => setErr(e.message));
  }, []);

  if (err) return <p className="muted">Could not load analytics: {err}</p>;
  if (!dining || !hourly || !staff || !performance) return <p className="muted">Loading...</p>;

  const hasHistory = dining.count > 0;
  const src = wd === "all" ? hourly.overall : hourly.weekday_hour[wd] || {};
  const hdata = hourly.hours.map((h) => ({ hour: `${h}:00`, tables: +(src[String(h)] ?? 0).toFixed(2) }));
  const hmax = Math.max(...hdata.map((d) => d.tables), 0.001);
  const day = staff.days[sd] || staff.days[0];
  const sdata = day ? day.hours.map((h) => ({ hour: `${h.hour}:00`, staff: h.staff, expected: h.expected_tables })) : [];
  const smax = Math.max(...sdata.map((d) => d.staff), 1);

  return (
    <div className="analytics">
      <section className="card">
        <div className="card-head">
          <h3>Table utilization · last {performance.period_days} days</h3>
          <span className="pill">{performance.total_tables} tables</span>
        </div>
        <div className="stats cards4">
          <div><b>{performance.utilization_percent.toFixed(1)}%</b><span>utilization</span></div>
          <div><b>{performance.occupied_table_hours.toFixed(1)} h</b><span>occupied time</span></div>
          <div><b>{performance.completed_visits}</b><span>completed visits</span></div>
          <div><b>{performance.turnover_per_table.toFixed(2)}</b><span>visits per table</span></div>
        </div>
        {performance.by_table.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Table</th><th>Occupied hours</th><th>Utilization</th><th>Completed visits</th></tr></thead>
              <tbody>
                {performance.by_table.map((t) => (
                  <tr key={t.table_id}>
                    <td><strong>{t.table_id}</strong></td>
                    <td>{t.occupied_hours.toFixed(2)} h</td>
                    <td>{t.utilization_percent.toFixed(1)}%</td>
                    <td>{t.completed_visits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">Utilization is calculated from recorded customer visits and configured restaurant opening hours. It is zero until real or imported visit history exists.</p>
      </section>

      {!hasHistory ? (
        <section className="card">
          <h2>No completed dining history yet</h2>
          <p className="muted">Live table monitoring can work without historical visits. Dining-time, busy-hour, and staffing charts will populate as visits are recorded and closed.</p>
        </section>
      ) : (
        <>
          <div className="stats cards4">
            <div className="card"><b>{dining.median} min</b><span>median dining time</span></div>
            <div className="card"><b>{dining.mean} min</b><span>average</span></div>
            <div className="card"><b>{dining.p90} min</b><span>90% of groups finish within</span></div>
            <div className="card"><b>{hourly.busiest_hour !== null ? `${hourly.busiest_hour}:00` : "-"}</b><span>busiest hour</span></div>
          </div>

          <section className="card">
            <div className="card-head">
              <h3>Busy hours - average tables occupied</h3>
              <div className="tabs">
                {["all", "0", "1", "2", "3", "4", "5", "6"].map((k) => (
                  <button key={k} className={wd === k ? "on" : ""} onClick={() => setWd(k)}>{k === "all" ? "All" : DAYS[+k]}</button>
                ))}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={hdata}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="hour" stroke={AXIS} /><YAxis stroke={AXIS} />
                <Tooltip {...tip} />
                <Bar dataKey="tables" radius={[6, 6, 0, 0]}>{hdata.map((d, i) => <Cell key={i} fill={d.tables >= hmax * 0.85 ? AMBER : BLUE} />)}</Bar>
              </BarChart>
            </ResponsiveContainer>
            <p className="muted small">Amber = peak hours (within 15% of the busiest).</p>
          </section>

          <section className="card">
            <div className="card-head">
              <h3>Right staff per hour</h3>
              <div className="tabs">
                {staff.days.map((d, i) => <button key={d.date} className={sd === i ? "on" : ""} onClick={() => setSd(i)}>{d.weekday}</button>)}
              </div>
            </div>
            {day && <ResponsiveContainer width="100%" height={240}>
              <BarChart data={sdata}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="hour" stroke={AXIS} /><YAxis allowDecimals={false} stroke={AXIS} />
                <Tooltip {...tip} formatter={(v: number, n: string) => [v, n === "staff" ? "waiters needed" : "expected tables"]} />
                <Bar dataKey="staff" radius={[6, 6, 0, 0]}>{sdata.map((d, i) => <Cell key={i} fill={d.staff === smax ? AMBER : BLUE} />)}</Bar>
              </BarChart>
            </ResponsiveContainer>}
            <p className="muted small">{day ? day.date : "No forecast date"} - forecast by <b>{staff.source}</b>, {staff.tables_per_waiter} tables per waiter.</p>
          </section>

          <div className="two">
            <section className="card">
              <h3>How long groups stay</h3>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={dining.histogram}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="bucket" stroke={AXIS} /><YAxis stroke={AXIS} />
                  <Tooltip {...tip} /><Bar dataKey="count" fill={BLUE} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <p className="muted small">Minutes per visit - {dining.count} visits.</p>
            </section>
            <section className="card">
              <h3>Median dining time per table</h3>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={dining.by_table}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="table_id" stroke={AXIS} /><YAxis stroke={AXIS} />
                  <Tooltip {...tip} /><Bar dataKey="median" fill={BLUE} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <p className="muted small">Minutes.</p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
