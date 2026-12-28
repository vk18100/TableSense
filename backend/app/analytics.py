"""Analytics computed from stored visits. Vishal owns this file's maths; Sristi's charts read the JSON."""
import json
import math
import statistics
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .live import get_settings, layout, store_for, utcnow
from .tenancy import LEGACY, scope
from .models import Visit

OFFSET = timedelta(minutes=config.LOCAL_UTC_OFFSET_MIN)


def _closed_visits(db: Session, start: datetime, end: datetime):
    return list(db.scalars(select(Visit).where(Visit.restaurant_id == scope(db)).where(Visit.start >= start, Visit.start <= end, Visit.end.is_not(None))))


def dining_time(db: Session, days: int = 28) -> dict:
    end = utcnow(); start = end - timedelta(days=days)
    vs = [(v, (v.end - v.start).total_seconds() / 60) for v in _closed_visits(db, start, end)]
    vs = [(v, m) for v, m in vs if 1 <= m <= 300]
    mins = sorted(m for _, m in vs)
    if not mins:
        return {"count": 0, "mean": 0, "median": 0, "p90": 0, "by_table": [], "recent": [], "histogram": []}
    by_t = defaultdict(list)
    for v, m in vs:
        by_t[v.table_id].append(m)
    buckets = [(0, 20), (20, 40), (40, 60), (60, 80), (80, 100), (100, 301)]
    hist = [{"bucket": f"{a}-{b}" if b < 301 else f"{a}+", "count": sum(1 for m in mins if a <= m < b)} for a, b in buckets]
    recent = sorted(vs, key=lambda x: x[0].start, reverse=True)[:30]
    return {
        "count": len(mins), "mean": round(statistics.mean(mins), 1), "median": round(statistics.median(mins), 1),
        "p90": round(mins[int(0.9 * (len(mins) - 1))], 1),
        "by_table": [{"table_id": k, "count": len(m), "median": round(statistics.median(m), 1)} for k, m in sorted(by_t.items())],
        "recent": [{"table_id": v.table_id, "start": v.start.isoformat() + "Z", "minutes": round(m, 1), "people": v.people} for v, m in recent],
        "histogram": hist,
    }


def median_dining_minutes(db: Session, default: float = 45.0) -> float:
    d = dining_time(db)
    return d["median"] if d["count"] >= 5 else default


def occupancy_by_hour(db: Session, start: datetime, end: datetime) -> dict:
    """{(local_date, hour): occupied table-hours} from visits overlapping [start, end]."""
    now = utcnow()
    visits = db.scalars(select(Visit).where(Visit.restaurant_id == scope(db)).where(Visit.start <= end, (Visit.end.is_(None)) | (Visit.end >= start)))
    occ: dict = defaultdict(float)
    for v in visits:
        a = max(v.start, start); b = min(v.end or now, end)
        cur = a
        while cur < b:
            local = cur + OFFSET
            hour_end_local = local.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
            seg_end = min(b, hour_end_local - OFFSET)
            occ[(local.date(), local.hour)] += (seg_end - cur).total_seconds() / 3600
            cur = seg_end
    return occ


def series(db: Session, days: int = 56) -> list[dict]:
    """Hourly occupied-table series (used by analytics/forecast.py)."""
    end = utcnow(); start = end - timedelta(days=days)
    occ = occupancy_by_hour(db, start, end)
    return [{"ts_local": f"{d.isoformat()}T{h:02d}:00", "occupied_tables": round(v, 3)} for (d, h), v in sorted(occ.items())]


def hourly(db: Session, days: int = 56) -> dict:
    st = get_settings(db)
    end = utcnow(); start = end - timedelta(days=days)
    occ = occupancy_by_hour(db, start, end)
    hours = list(range(int(st["open_hour"]), int(st["close_hour"])))
    if not occ:
        return {"hours": hours, "weekday_hour": {}, "overall": {}, "busiest_hour": None}
    dates = sorted({d for d, _ in occ})
    first, last = dates[0], dates[-1]
    n_by_wd = defaultdict(int)
    d = first
    while d <= last:
        n_by_wd[d.weekday()] += 1; d += timedelta(days=1)
    wd_hour = {str(w): {str(h): 0.0 for h in hours} for w in range(7)}
    tot = {str(h): 0.0 for h in hours}
    for (d, h), v in occ.items():
        if h in hours:
            wd_hour[str(d.weekday())][str(h)] += v / n_by_wd[d.weekday()]
            tot[str(h)] += v
    ndays = max(1, (last - first).days + 1)
    overall = {h: round(v / ndays, 2) for h, v in tot.items()}
    wd_hour = {w: {h: round(v, 2) for h, v in hh.items()} for w, hh in wd_hour.items()}
    busiest = max(overall, key=overall.get) if overall else None
    return {"hours": hours, "weekday_hour": wd_hour, "overall": overall, "busiest_hour": int(busiest) if busiest else None}


def _load_forecast() -> dict | None:
    try:
        d = json.loads(config.FORECAST_FILE.read_text())
        return {e["ts_local"]: e["expected_tables"] for e in d["hourly"]}, d.get("model", "forecast.json")
    except Exception:
        return None


def staffing(db: Session) -> dict:
    st = get_settings(db)
    per = st["tables_per_waiter"]
    hours = list(range(int(st["open_hour"]), int(st["close_hour"])))
    h = hourly(db)
    ext = _load_forecast() if scope(db) == LEGACY else None
    source = ext[1] if ext else "seasonal-average"
    today = (utcnow() + OFFSET).date()
    days = []
    for i in range(7):
        d = today + timedelta(days=i)
        row = []
        for hr in hours:
            key = f"{d.isoformat()}T{hr:02d}:00"
            if ext and key in ext[0]:
                exp = ext[0][key]
            else:
                exp = h["weekday_hour"].get(str(d.weekday()), {}).get(str(hr), 0.0) if h["weekday_hour"] else 0.0
            row.append({"hour": hr, "expected_tables": round(exp, 2), "staff": max(1, math.ceil(exp / per - 1e-9))})
        days.append({"date": d.isoformat(), "weekday": d.strftime("%a"), "hours": row})
    return {"source": source, "tables_per_waiter": per, "days": days}


def queue_info(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    store = store_for(db)
    q = store.queue(now)
    med = median_dining_minutes(db)
    best = None
    for t in store.snapshot(db, now):
        s = t["raw_state"]
        if s in ("FREE", "READY"):
            eta = 0.0
        elif s == "NEEDS_CLEARING":
            eta = 3.0
        else:
            eta = max(1.0, med - t["seated_seconds"] / 60)
        if best is None or eta < best[1]:
            best = (t["table_id"], eta)
    return {"queue_count": q, "next_free_table": best[0] if best else None,
            "eta_minutes": round(best[1]) if best else None, "median_dining_minutes": med}



def table_performance(db: Session, days: int = 28) -> dict:
    """Table utilization and completed-visit metrics for the selected period."""
    end = utcnow()
    start = end - timedelta(days=days)

    table_ids = [
        table["id"]
        for table in layout(db).get("tables", [])
        if "id" in table
    ]
    total_tables = len(table_ids)

    settings = get_settings(db)
    open_hour = int(settings["open_hour"])
    close_hour = int(settings["close_hour"])

    if total_tables == 0 or close_hour <= open_hour:
        return {
            "period_days": days,
            "total_tables": total_tables,
            "available_table_hours": 0,
            "occupied_table_hours": 0,
            "utilization_percent": 0,
            "completed_visits": 0,
            "turnover_per_table": 0,
            "by_table": [],
        }

    visits = list(db.scalars(
        select(Visit).where(Visit.restaurant_id == scope(db)).where(
            Visit.table_id.in_(table_ids),
            Visit.start <= end,
            (Visit.end.is_(None)) | (Visit.end >= start)
        )
    ))

    occupied_seconds = defaultdict(float)
    completed_by_table = defaultdict(int)

    for visit in visits:
        visit_start = max(visit.start, start)
        visit_end = min(visit.end or end, end)

        if visit_end <= visit_start:
            continue

        occupied_seconds[visit.table_id] += (
            visit_end - visit_start
        ).total_seconds()

        if visit.end is not None and start <= visit.end <= end:
            completed_by_table[visit.table_id] += 1

    available_hours_per_table = 0.0
    current_day = (start + OFFSET).date()
    last_day = (end + OFFSET).date()

    while current_day <= last_day:
        day_start = (
            datetime.combine(current_day, datetime.min.time())
            + timedelta(hours=open_hour) - OFFSET
        )
        day_end = (
            datetime.combine(current_day, datetime.min.time())
            + timedelta(hours=close_hour) - OFFSET
        )

        overlap_start = max(start, day_start)
        overlap_end = min(end, day_end)

        if overlap_end > overlap_start:
            available_hours_per_table += (
                overlap_end - overlap_start
            ).total_seconds() / 3600

        current_day += timedelta(days=1)

    total_available = available_hours_per_table * total_tables
    total_occupied = sum(occupied_seconds.values()) / 3600

    utilization = (
        total_occupied / total_available * 100
        if total_available else 0
    )

    completed = sum(completed_by_table.values())

    by_table = []
    for table_id in table_ids:
        occupied = occupied_seconds[table_id] / 3600
        table_utilization = (
            occupied / available_hours_per_table * 100
            if available_hours_per_table else 0
        )

        by_table.append({
            "table_id": table_id,
            "occupied_hours": round(occupied, 2),
            "utilization_percent": round(table_utilization, 2),
            "completed_visits": completed_by_table[table_id],
        })

    return {
        "period_days": days,
        "total_tables": total_tables,
        "available_table_hours": round(total_available, 2),
        "occupied_table_hours": round(total_occupied, 2),
        "utilization_percent": round(utilization, 2),
        "completed_visits": completed,
        "turnover_per_table": round(completed / total_tables, 2),
        "by_table": by_table,
    }
