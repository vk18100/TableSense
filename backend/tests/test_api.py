import os
import tempfile
from datetime import datetime, timedelta

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["FORECAST_FILE"] = f"{_tmp}/none.json"
os.environ["AUTH_ENABLED"] = "false"
os.environ["ALERT_CHECK_SECONDS"] = "3600"

import pytest
from fastapi.testclient import TestClient

from app import config
from app.main import app
from app.db import Base, SessionLocal, engine as db_engine
from app.analytics import OFFSET
from app.live import apply_event, store, utcnow
from app.alerts import engine as alerts
from app.models import CleaningAssignment
from app.schemas import EventIn


@pytest.fixture()
def client():
    # Each API test starts with an empty database. Without this, old visits
    # and table states leak between tests and can make analytics time ranges
    # invalid or order-dependent.
    Base.metadata.drop_all(db_engine)
    alerts.reset()
    with TestClient(app) as c:
        yield c


def ev(table, state, minutes_ago=0, people=2, dishes=False):
    ts = (utcnow() - timedelta(minutes=minutes_ago)).isoformat() + "Z"
    return {"table_id": table, "state": state, "people_count": people, "dishes_detected": dishes, "confidence": 0.9, "ts": ts}


def test_health_and_layout(client, monkeypatch):
    monkeypatch.setattr(config, "LAYOUT_FILE", config.BASE_DIR / "layout.json")
    assert client.get("/api/health").json()["ok"]
    tables = client.get("/api/layout").json()["tables"]
    assert len(tables) == 6
    assert next(table for table in tables if table["id"] == "T03")["seats"] == 4


def test_event_updates_state(client):
    assert client.post("/api/events", json=ev("T02", "OCCUPIED")).status_code == 200
    t = {x["table_id"]: x for x in client.get("/api/tables").json()["tables"]}
    assert t["T02"]["state"] == "OCCUPIED" and t["T02"]["people_count"] == 2
    assert t["T01"]["state"] == "FREE"


def test_bad_event_rejected(client):
    assert client.post("/api/events", json={"table_id": "T01", "state": "NOPE"}).status_code == 422


def test_service_due_and_served(client):
    client.post("/api/events", json=ev("T03", "OCCUPIED", minutes_ago=15))
    t = {x["table_id"]: x for x in client.get("/api/tables").json()["tables"]}["T03"]
    assert t["state"] == "SERVICE_DUE" and t["service_due"]
    assert client.post("/api/tables/T03/served").status_code == 200
    t = {x["table_id"]: x for x in client.get("/api/tables").json()["tables"]}["T03"]
    assert t["state"] == "OCCUPIED" and not t["service_due"]


def test_alerts_fire_once_and_resolve(client):
    db = __import__("app.db", fromlist=["SessionLocal"]).SessionLocal()
    client.post("/api/events", json=ev("T04", "OCCUPIED", minutes_ago=14))
    new, changed = alerts.evaluate(db)
    assert any(a["type"] == "service_due" and a["table_id"] == "T04" for a in new)
    new2, _ = alerts.evaluate(db)
    assert not [a for a in new2 if a["table_id"] == "T04"]          # no duplicate
    client.post("/api/tables/T04/served")
    alerts.evaluate(db)
    assert not [a for a in alerts.active() if a["table_id"] == "T04" and a["type"] == "service_due"]
    db.close()


def test_needs_clearing_then_cleaned(client):
    client.post("/api/events", json=ev("T05", "NEEDS_CLEARING", minutes_ago=5, people=0, dishes=True))
    db = __import__("app.db", fromlist=["SessionLocal"]).SessionLocal()
    new, _ = alerts.evaluate(db)
    assert any(a["type"] == "needs_clearing" and a["table_id"] == "T05" for a in new)
    assert client.post("/api/tables/T05/cleaned").status_code == 200
    t = {x["table_id"]: x for x in client.get("/api/tables").json()["tables"]}["T05"]
    assert t["state"] == "READY"
    db.close()


def test_ready_event_clears_stale_cleaning_assignment(client):
    client.post("/api/events", json=ev("T02", "NEEDS_CLEARING", people=0, dishes=True))
    with SessionLocal() as db:
        db.add(CleaningAssignment(table_id="T02", waiter_username="waiter"))
        db.commit()

    with SessionLocal() as db:
        apply_event(
            db,
            EventIn(table_id="T02", state="READY", people_count=0),
            live=True,
        )
        assert db.get(CleaningAssignment, (1, "T02")) is None

    table = {
        t["table_id"]: t
        for t in client.get("/api/tables").json()["tables"]
    }["T02"]
    assert table["state"] == "READY"
    assert table["assigned_waiter"] is None


def test_visits_and_dining_time(client):
    client.post("/api/events", json=ev("T06", "OCCUPIED", minutes_ago=100))
    client.post("/api/events", json=ev("T06", "NEEDS_CLEARING", minutes_ago=40, people=0, dishes=True))
    d = client.get("/api/analytics/dining-time").json()
    assert d["count"] >= 1 and any(abs(r["minutes"] - 60) < 1 for r in d["recent"])


def test_bulk_and_hourly_and_staffing(client):
    # Construct the event at noon in the configured restaurant-local time zone.
    base = (
        (datetime.utcnow() + OFFSET)
        .replace(hour=12, minute=0, second=0, microsecond=0)
        - timedelta(days=2)
        - OFFSET
    )
    evs = []
    for i in range(4):
        tid = f"T0{i+1}"
        evs.append({"table_id": tid, "state": "OCCUPIED", "people_count": 2, "ts": base.isoformat() + "Z"})
        evs.append({"table_id": tid, "state": "NEEDS_CLEARING", "people_count": 0, "ts": (base + timedelta(hours=1)).isoformat() + "Z"})
    assert client.post("/api/events/bulk", json=evs).json()["count"] == 8
    h = client.get("/api/analytics/hourly").json()
    assert h["overall"]["12"] > 0
    s = client.get("/api/analytics/staffing").json()
    assert len(s["days"]) == 7 and s["days"][0]["hours"][0]["staff"] >= 1


def test_queue_and_settings(client):
    assert client.post("/api/heartbeat", json={"queue_count": 3}).status_code == 200
    q = client.get("/api/queue").json()
    assert q["queue_count"] == 3 and q["next_free_table"]
    r = client.put("/api/settings", json={"service_due_minutes": 5}).json()
    assert r["service_due_minutes"] == 5
    client.put("/api/settings", json={"service_due_minutes": 10})


def test_websocket_gets_snapshot(client):
    with client.websocket_connect("/ws") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "tables" and len(msg["data"]) == 6
        ws.receive_json()   # alerts
        client.post("/api/events", json=ev("T06", "OCCUPIED"))
        msg = ws.receive_json()
        assert {t["table_id"]: t for t in msg["data"]}["T06"]["state"] == "OCCUPIED"
