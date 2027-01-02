"""WebSocket hub, alert rules and Web Push."""
import asyncio
import json
import logging
from datetime import datetime

from fastapi import WebSocket
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .live import get_settings, iso, store_for, utcnow
from .tenancy import scope, LEGACY
from .security import decode_token
from .models import PushSub, User
from .account_models import AccountSession

log = logging.getLogger("tablesense.alerts")


def visible(message, user, store):
    if user["role"] == "manager":
        return message
    if message["type"] == "tables":
        rows = [t for t in message["data"] if t["assigned_waiter"] == user["username"]]
        return {"type": "tables", "data": rows, "queue_count": 0}
    allowed = {tid for tid, table in store.tables.items() if table["assigned_waiter"] == user["username"]}
    return {"type": "alerts", "data": [a for a in message["data"]
            if a["table_id"] in allowed and a["role"] == "waiter"]}


class Hub:
    def __init__(self):
        self.clients = {}

    def connect(self, ws, user, token):
        # Only authenticated connections may join a restaurant's broadcast list.
        self.clients[ws] = (user, token)

    def disconnect(self, ws):
        self.clients.pop(ws, None)

    async def broadcast(self, db, message):
        rid = scope(db)
        for ws, (user, token) in list(self.clients.items()):
            if user["restaurant_id"] != rid:
                continue
            try:
                if config.AUTH_ENABLED:
                    current = await asyncio.to_thread(decode_token, token)
                    if not current or current["restaurant_id"] != rid or current["role"] != user["role"]:
                        self.disconnect(ws)
                        await ws.close(code=4401)
                        continue
                await ws.send_json(visible(message, user, store_for(db)))
            except Exception:
                self.disconnect(ws)


hub = Hub()


class AlertEngine:
    def __init__(self):
        self.alerts: list[dict] = []          # newest last, capped
        self.fired: dict[tuple, dict] = {}    # key -> alert (active episodes)
        self.last_states: dict[str, str] = {}
        self.counter = 0

    def reset(self):
        self.alerts.clear(); self.fired.clear(); self.last_states.clear(); self.counter = 0

    def active(self) -> list[dict]:
        return [a for a in self.alerts if not a["resolved"]][-30:]

    def evaluate(self, db: Session, now: datetime | None = None) -> tuple[list[dict], bool]:
        """Returns (new_alerts, changed). Pure logic, easy to test."""
        now = now or utcnow()
        store = store_for(db)
        st = get_settings(db)
        snap = store.snapshot(db, now)
        queue = store.queue(now)
        desired: dict[tuple, tuple[str, str, str, str]] = {}   # key -> (type, level, role, message)
        for t in snap:
            tid = t["table_id"]
            tobj = store.tables.get(tid) or {}
            since = tobj.get("since")
            if t["service_due"]:
                mins = t["seated_seconds"] // 60
                desired[(tid, "service_due", t["seated_since"])] = (
                    "service_due", "warning", "waiter", f"{tid} waiting {mins} min - needs service")
                if t["seated_seconds"] >= (st["service_due_minutes"] + st["escalate_minutes"]) * 60:
                    desired[(tid, "escalated", t["seated_since"])] = (
                        "escalated", "critical", "manager", f"{tid} still not served after {mins} min")
            if t["raw_state"] == "NEEDS_CLEARING" and since and (now - since).total_seconds() >= st["clearing_alert_minutes"] * 60:
                desired[(tid, "needs_clearing", t["since"])] = (
                    "needs_clearing", "info", "waiter", f"{tid} needs clearing")
            if t["raw_state"] in ("READY", "FREE") and queue > 0:
                desired[(tid, "seat_guests", t["since"])] = (
                    "seat_guests", "info", "waiter", f"{tid} is ready - {queue} guest(s) waiting")
        new, changed = [], False
        for key, (typ, level, role, msg) in desired.items():
            if key not in self.fired:
                self.counter += 1
                a = {"id": self.counter, "type": typ, "level": level, "role": role, "table_id": key[0],
                     "message": msg, "ts": iso(now), "resolved": False}
                self.fired[key] = a
                self.alerts.append(a)
                new.append(a)
                changed = True
        for key, a in list(self.fired.items()):
            if key not in desired:
                a["resolved"] = True
                del self.fired[key]
                changed = True
        self.alerts = self.alerts[-200:]
        return new, changed

    def states_changed(self, db: Session, now: datetime | None = None) -> bool:
        cur = {t["table_id"]: t["state"] for t in store_for(db).snapshot(db, now)}
        if cur != self.last_states:
            self.last_states = cur
            return True
        return False


engine = AlertEngine()
_engines: dict[int, AlertEngine] = {}


def alerts_for(db):
    rid = scope(db)
    if rid == LEGACY:
        return engine
    if rid not in _engines:
        _engines[rid] = AlertEngine()
    return _engines[rid]


def reset_engines():
    engine.reset()
    _engines.clear()



def snapshot_message(db: Session) -> dict:
    store = store_for(db)
    return {"type": "tables", "data": store.snapshot(db), "queue_count": store.queue()}


async def push_all(db: Session, alert: dict):
    if not (config.VAPID_PRIVATE_KEY and config.VAPID_PUBLIC_KEY):
        return
    assigned = store_for(db).tables.get(alert["table_id"], {}).get("assigned_waiter")
    targets = db.scalars(select(PushSub).join(User, PushSub.user_id == User.id)
        .join(AccountSession, AccountSession.id == PushSub.session_id).where(
        AccountSession.user_id == User.id, AccountSession.revoked_at.is_(None), AccountSession.expires_at > utcnow(),
        PushSub.restaurant_id == scope(db), User.restaurant_id == scope(db), User.disabled.is_(False),
        (User.role == "manager") | ((User.username == assigned) & (alert["role"] == "waiter")),
    )).all()
    payload = json.dumps({"title": "TableSense", "body": alert["message"], "table_id": alert["table_id"]})
    for s in targets:
        try:
            await asyncio.to_thread(_send, s.subscription, payload)
        except Exception as ex:     # 404/410 = subscription gone
            log.warning("push failed (%s) - removing subscription", ex)
            db.delete(s); db.commit()


def _send(subscription: dict, payload: str):
    from pywebpush import webpush
    webpush(subscription_info=subscription, data=payload, vapid_private_key=config.VAPID_PRIVATE_KEY,
            vapid_claims={"sub": config.VAPID_SUBJECT}, ttl=60)
