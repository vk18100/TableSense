
"""Live table state (in memory, rebuilt from the DB at start) + event processing."""

import json
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .tenancy import scope, LEGACY
from .models import Restaurant, CleaningAssignment, Event, Setting, Visit
from .schemas import EventIn


OCC_STATES = {"OCCUPIED", "SERVICE_DUE", "EATING"}


def utcnow() -> datetime:
    return datetime.utcnow()


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() + "Z" if dt else None


def get_settings(db: Session) -> dict:
    s = dict(config.DEFAULT_SETTINGS)
    for row in db.scalars(select(Setting).filter_by(restaurant_id=scope(db))):
        s[row.key] = row.value
    return s


def layout(db=None) -> dict:
    if db is not None:
        restaurant = db.get(Restaurant, scope(db))
        if restaurant and restaurant.floor:
            return restaurant.floor
        if scope(db) != LEGACY:
            raise RuntimeError("Missing restaurant floor")
    return json.loads(config.LAYOUT_FILE.read_text(encoding="utf-8"))


class LiveStore:
    def __init__(self):
        self.tables: dict[str, dict] = {}
        self.queue_count = 0
        self.queue_updated: datetime | None = None

    def reset(self):
        self.tables.clear()
        self.queue_count = 0
        self.queue_updated = None

    def _blank(self):
        return {
            "state": "FREE",
            "since": None,
            "visit_start": None,
            "people_count": 0,
            "dishes_detected": False,
            "confidence": 1.0,
            "served": False,
            "assigned_waiter": None,
            "waiter_arrived_at": None,
        }

    def load_from_db(self, db: Session):
        self.reset()

        valid_ids = {t["id"] for t in layout(db)["tables"]}

        for tid in valid_ids:
            self.tables[tid] = self._blank()

            e = db.scalars(
                select(Event).where(Event.restaurant_id == scope(db))
                .where(Event.table_id == tid)
                .order_by(Event.ts.desc())
                .limit(1)
            ).first()

            if e is None:
                continue

            v = db.scalars(
                select(Visit).where(Visit.restaurant_id == scope(db))
                .where(
                    Visit.table_id == tid,
                    Visit.end.is_(None)
                )
                .order_by(Visit.start.desc())
                .limit(1)
            ).first()

            self.tables[tid] = {
                "state": e.state,
                "since": e.ts,
                "visit_start": v.start if v else None,
                "people_count": e.people_count,
                "dishes_detected": e.dishes_detected,
                "confidence": e.confidence,
                "served": False,
                "assigned_waiter": v.assigned_waiter if v else None,
                "waiter_arrived_at": v.waiter_arrived_at if v else None,
            }
            if e.state == "NEEDS_CLEARING":
                cleaning = db.get(CleaningAssignment, (scope(db), tid))
                self.tables[tid]["assigned_waiter"] = cleaning.waiter_username if cleaning else None

    def snapshot(self, db: Session, now: datetime | None = None) -> list[dict]:
        now = now or utcnow()
        st = get_settings(db)
        out = []

        ids = [t["id"] for t in layout(db)["tables"]]

        for tid in ids:
            t = self.tables.get(tid) or self._blank()
            if t["state"] == "NEEDS_CLEARING":
                cleaning = db.get(CleaningAssignment, (scope(db), tid))
                t["assigned_waiter"] = cleaning.waiter_username if cleaning else None

            seated = (
                int((now - t["visit_start"]).total_seconds())
                if t["visit_start"] else 0
            )

            response_limit = int(st["service_due_minutes"] * 60)

            due = (
                t["state"] in OCC_STATES
                and not t["served"]
                and t["waiter_arrived_at"] is None
                and t["visit_start"] is not None
                and seated >= response_limit
            )

            remaining = (
                max(0, response_limit - seated)
                if t["visit_start"]
                and not t["served"]
                and t["waiter_arrived_at"] is None
                else 0
            )

            out.append({
                "table_id": tid,
                "state": "SERVICE_DUE" if due else t["state"],
                "raw_state": t["state"],
                "since": iso(t["since"]),
                "seated_since": iso(t["visit_start"]),
                "seated_seconds": seated,
                "service_due": due,
                "served": t["served"],
                "people_count": t["people_count"],
                "dishes_detected": t["dishes_detected"],
                "confidence": t["confidence"],
                "assigned_waiter": t["assigned_waiter"],
                "waiter_arrived_at": iso(t["waiter_arrived_at"]),
                "response_remaining_seconds": remaining,
            })

        return out

    def queue(self, now: datetime | None = None) -> int:
        now = now or utcnow()

        if (
            self.queue_updated
            and (now - self.queue_updated) < timedelta(seconds=120)
        ):
            return self.queue_count

        return 0


store = LiveStore()
_stores: dict[int, LiveStore] = {}


def store_for(db: Session) -> LiveStore:
    rid = scope(db)
    if rid == LEGACY:
        return store
    if rid not in _stores:
        current = LiveStore()
        current.load_from_db(db)
        _stores.setdefault(rid, current)
    return _stores[rid]


def reset_stores():
    _stores.clear()
    store.reset()



def apply_event(
    db: Session,
    e: EventIn,
    live: bool = True,
    commit: bool = True
) -> dict:
    store = store_for(db)
    ts = e.ts or utcnow()
    state = "OCCUPIED" if e.state == "SERVICE_DUE" else e.state

    # Save event.
    db.add(Event(
        restaurant_id=scope(db),
        camera_id=e.camera_id,
        table_id=e.table_id,
        state=state,
        people_count=e.people_count,
        dishes_detected=e.dishes_detected,
        confidence=e.confidence,
        ts=ts,
    ))

    # Find the current open customer visit.
    open_visit = db.scalars(
        select(Visit).where(Visit.restaurant_id == scope(db))
        .where(
            Visit.table_id == e.table_id,
            Visit.end.is_(None)
        )
        .order_by(Visit.start.desc())
        .limit(1)
    ).first()

    # Occupied states: create or update the visit.
    if state in OCC_STATES:
        if open_visit is None:
            open_visit = Visit(
                restaurant_id=scope(db),
                table_id=e.table_id,
                start=ts,
                people=max(1, e.people_count),
            )
            db.add(open_visit)
        else:
            open_visit.people = max(open_visit.people, e.people_count)

    # Customers have left: close the dining visit.
    # Cleaning is a separate operational stage.
    elif state == "NEEDS_CLEARING":
        if open_visit is not None:
            open_visit.end = ts

    # READY/FREE: close any visit that is still open.
    else:
        if open_visit is not None:
            open_visit.end = ts

    # A cleaning assignment is valid only while the table is NEEDS_CLEARING.
    # Camera-generated READY/FREE (or a new occupied cycle) must not leave a
    # stale waiter assignment attached to the next cleaning cycle.
    if state != "NEEDS_CLEARING":
        cleaning_assignment = db.get(CleaningAssignment, (scope(db), e.table_id))
        if cleaning_assignment is not None:
            db.delete(cleaning_assignment)

    if commit:
        db.commit()
    else:
        db.flush()

    # Update in-memory live state.
    if live:
        cur = store.tables.setdefault(e.table_id, store._blank())
        previous_state = cur["state"]
        changed = previous_state != state

        if changed:
            cur["since"] = ts

        if state in OCC_STATES:
            # A new dining visit begins after FREE/READY/NEEDS_CLEARING.
            # Reset service and assignment metadata even if the previous
            # visit_start timestamp remains in memory.
            if previous_state not in OCC_STATES or cur["visit_start"] is None:
                cur["visit_start"] = open_visit.start
                cur["served"] = False
                cur["assigned_waiter"] = None
                cur["waiter_arrived_at"] = None

        elif state == "NEEDS_CLEARING":
            # Preserve the cleaning assignment until READY/FREE is received.
            # The customer dining visit has already ended in the database.
            pass

        else:
            # Reset waiter information when the table is clean or free.
            cur["visit_start"] = None
            cur["served"] = False
            cur["assigned_waiter"] = None
            cur["waiter_arrived_at"] = None

        cur.update(
            state=state,
            people_count=e.people_count,
            dishes_detected=e.dishes_detected,
            confidence=e.confidence,
        )

        if cur["since"] is None:
            cur["since"] = ts

    return {"table_id": e.table_id, "state": state}
