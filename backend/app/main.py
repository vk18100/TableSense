
import asyncio
import os
from contextlib import asynccontextmanager

from datetime import timedelta
from pydantic import BaseModel, Field

from fastapi import (
    Depends, FastAPI, HTTPException, Query, Request,
    WebSocket, WebSocketDisconnect
)
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import analytics, config
from .alerts import engine as alert_engine, hub, push_all, snapshot_message
from .db import Base, SessionLocal, engine, get_db
from .live import apply_event, get_settings, layout, store, utcnow
from .models import CleaningAssignment, PushSub, Setting, User, Visit
from .schemas import EventIn, HeartbeatIn, LoginIn, PushSubIn, SettingsIn
from .security import (
    check_ingest_key, current_user, decode_token,
    hash_password, make_token, require_role, verify_password, issue_session, record_activity
)

from .accounts import router as accounts_router
from .recovery import router as recovery_router
from .camera_routes import router as camera_router
from .oauth import router as oauth_router
MANAGER = require_role("manager")
STAFF = require_role("manager", "waiter")


class WaiterAssignIn(BaseModel):
    waiter_username: str = Field(min_length=1, max_length=64)


def seed_users(db: Session):
    if not config.SEED_USERS or db.scalars(select(User)).first():
        return

    db.add(User(
        username="manager",
        password_hash=hash_password(config.MANAGER_PASSWORD),
        role="manager"
    ))
    db.add(User(
        username="waiter",
        password_hash=hash_password(config.WAITER_PASSWORD),
        role="waiter"
    ))
    db.commit()


def get_open_visit(db: Session, table_id: str):
    return db.scalars(
        select(Visit)
        .where(
            Visit.table_id == table_id,
            Visit.end.is_(None)
        )
        .order_by(Visit.start.desc())
        .limit(1)
    ).first()


async def alert_loop():
    while True:
        try:
            await asyncio.sleep(config.ALERT_CHECK_SECONDS)

            with SessionLocal() as db:
                new, changed = alert_engine.evaluate(db)
                state_changed = alert_engine.states_changed(db)

                if state_changed:
                    await hub.broadcast(snapshot_message(db))

                if changed:
                    await hub.broadcast({
                        "type": "alerts",
                        "data": alert_engine.active()
                    })

                for a in new:
                    await push_all(db, a)

        except asyncio.CancelledError:
            raise
        except Exception as ex:
            print("alert loop error:", ex)


@asynccontextmanager
async def lifespan(app: FastAPI):
    os.makedirs(config.BASE_DIR.parent / "data", exist_ok=True)
    Base.metadata.create_all(engine)

    with SessionLocal() as db:
        seed_users(db)
        store.load_from_db(db)

    task = asyncio.create_task(alert_loop())

    yield

    task.cancel()

app = FastAPI(
    title="TableSense API",
    version="1.0",
    lifespan=lifespan
)

app.include_router(camera_router)
app.include_router(accounts_router)
app.include_router(recovery_router)
app.include_router(oauth_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"]
)


# ---------- public ----------

@app.get("/api/health")
def health():
    return {
        "ok": True,
        "auth_enabled": config.AUTH_ENABLED,
        "time": utcnow().isoformat() + "Z"
    }


@app.post("/api/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    username = body.username.strip()
    u = db.scalar(select(User).where(User.username == username))
    if not u and "@" in username:
        u = db.scalar(select(User).where(User.username == username.lower()))
    device = request.headers.get("user-agent", "")[:300]
    if not u or not verify_password(body.password, u.password_hash):
        if u:
            record_activity(db, u.id, "LOGIN_FAILED", device)
            db.commit()
        raise HTTPException(401, "Wrong username or password")
    return {"token": issue_session(db, u, device), "username": u.username, "role": u.role}


@app.get("/api/me")
def me(user: dict = Depends(current_user)):
    return user


# ---------- ingest (from vision) ----------

@app.post("/api/events", dependencies=[Depends(check_ingest_key)])
async def post_event(e: EventIn, db: Session = Depends(get_db)):
    apply_event(db, e, live=True)
    await hub.broadcast(snapshot_message(db))
    return {"ok": True}


@app.post("/api/events/bulk", dependencies=[Depends(check_ingest_key)])
def post_bulk(events: list[EventIn], db: Session = Depends(get_db)):
    """History import. Does not touch live state."""
    if len(events) > 5000:
        raise HTTPException(413, "Max 5000 events per call")

    for e in sorted(events, key=lambda x: x.ts or utcnow()):
        apply_event(db, e, live=False, commit=False)

    db.commit()
    return {"ok": True, "count": len(events)}


@app.post("/api/heartbeat", dependencies=[Depends(check_ingest_key)])
async def heartbeat(h: HeartbeatIn, db: Session = Depends(get_db)):
    store.queue_count = h.queue_count
    store.queue_updated = utcnow()

    await hub.broadcast(snapshot_message(db))
    return {"ok": True}


# ---------- live data ----------

@app.get("/api/layout")
def get_layout(_: dict = Depends(current_user)):
    return layout()


@app.get("/api/tables")
def get_tables(
    db: Session = Depends(get_db),
    _: dict = Depends(current_user)
):
    return {
        "tables": store.snapshot(db),
        "queue_count": store.queue()
    }


@app.get("/api/alerts")
def get_alerts(_: dict = Depends(current_user)):
    return alert_engine.active()


@app.get("/api/queue")
def get_queue(
    db: Session = Depends(get_db),
    _: dict = Depends(current_user)
):
    return analytics.queue_info(db)


# ---------- waiter management ----------

@app.get("/api/waiters")
def get_waiters(
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    waiters = db.scalars(
        select(User)
        .where(User.role == "waiter")
        .order_by(User.username)
    ).all()

    return [
        {"username": w.username}
        for w in waiters
    ]


@app.post("/api/tables/{table_id}/assign")
async def assign_waiter(
    table_id: str,
    body: WaiterAssignIn,
    db: Session = Depends(get_db),
    user: dict = Depends(MANAGER)
):
    table = store.tables.get(table_id)

    if table is None:
        raise HTTPException(404, "Unknown table")

    if table["state"] not in {"OCCUPIED", "EATING", "SERVICE_DUE", "NEEDS_CLEARING"}:
        raise HTTPException(400, "Waiter can only be assigned to an occupied or cleaning table")

    waiter = db.scalars(
        select(User).where(
            User.username == body.waiter_username,
            User.role == "waiter"
        )
    ).first()

    if waiter is None:
        raise HTTPException(404, "Waiter not found")

    if table["state"] == "NEEDS_CLEARING":
        assignment = db.get(CleaningAssignment, table_id)
        if assignment is None:
            assignment = CleaningAssignment(
                table_id=table_id,
                waiter_username=waiter.username,
            )
            db.add(assignment)
        else:
            assignment.waiter_username = waiter.username
            assignment.assigned_at = utcnow()
        db.commit()
        table["assigned_waiter"] = waiter.username
    else:
        visit = get_open_visit(db, table_id)
        if visit is None:
            visit_start = table.get("visit_start") or table.get("since") or utcnow()
            visit = Visit(
                table_id=table_id,
                start=visit_start,
                people=max(1, table.get("people_count", 0)),
            )
            db.add(visit)
            db.flush()
            table["visit_start"] = visit_start
        visit.assigned_waiter = waiter.username
        db.commit()
        table["assigned_waiter"] = waiter.username

    await hub.broadcast(snapshot_message(db))

    return {
        "ok": True,
        "table_id": table_id,
        "assigned_waiter": waiter.username,
        "assigned_by": user["username"]
    }


@app.post("/api/tables/{table_id}/arrived")
async def waiter_arrived(
    table_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(STAFF)
):
    table = store.tables.get(table_id)

    if table is None:
        raise HTTPException(404, "Unknown table")

    visit = get_open_visit(db, table_id)

    if visit is None:
        raise HTTPException(400, "No active visit found")

    if user["role"] == "waiter":
        if visit.assigned_waiter != user["username"]:
            raise HTTPException(
                403,
                "This table is assigned to another waiter"
            )

    arrived_at = utcnow()
    visit.waiter_arrived_at = arrived_at
    db.commit()

    table["waiter_arrived_at"] = arrived_at

    await hub.broadcast(snapshot_message(db))

    return {
        "ok": True,
        "table_id": table_id,
        "arrived_at": arrived_at.isoformat() + "Z",
        "by": user["username"]
    }


@app.post("/api/tables/{table_id}/served")
async def served(
    table_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(STAFF)
):
    table = store.tables.get(table_id)

    if table is None:
        raise HTTPException(404, "Unknown table")

    visit = get_open_visit(db, table_id)

    if visit is None and user["role"] == "waiter":
        raise HTTPException(403, "This service task is not assigned to you")

    if visit is not None:
        if user["role"] == "waiter":
            if visit.assigned_waiter != user["username"]:
                raise HTTPException(
                    403,
                    "This table is assigned to another waiter"
                )

        if visit.waiter_arrived_at is None:
            visit.waiter_arrived_at = utcnow()

        db.commit()

    table["served"] = True
    if visit is not None:
        table["waiter_arrived_at"] = visit.waiter_arrived_at

    await hub.broadcast(snapshot_message(db))

    return {"ok": True, "by": user["username"]}


@app.post("/api/tables/{table_id}/cleaned")
async def cleaned(
    table_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(STAFF)
):
    table = store.tables.get(table_id)

    if table is None:
        raise HTTPException(404, "Unknown table")

    if table["state"] != "NEEDS_CLEARING":
        raise HTTPException(400, "Only tables needing clearing can be marked clean")

    assignment = db.get(CleaningAssignment, table_id)
    if user["role"] == "waiter":
        if assignment is None or assignment.waiter_username != user["username"]:
            raise HTTPException(403, "This cleaning task is not assigned to you")
    if assignment is not None:
        db.delete(assignment)

    apply_event(
        db,
        EventIn(
            table_id=table_id,
            state="READY",
            people_count=0,
            dishes_detected=False,
            confidence=1.0
        ),
        live=True
    )

    await hub.broadcast(snapshot_message(db))

    return {"ok": True, "by": user["username"]}


# ---------- settings ----------

@app.get("/api/settings")
def read_settings(
    db: Session = Depends(get_db),
    _: dict = Depends(current_user)
):
    return get_settings(db)


@app.put("/api/settings")
def write_settings(
    body: SettingsIn,
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    for k, v in body.model_dump(exclude_none=True).items():
        row = db.get(Setting, k)

        if row:
            row.value = v
        else:
            db.add(Setting(key=k, value=v))

    db.commit()
    return get_settings(db)


# ---------- analytics (manager) ----------

@app.get("/api/analytics/dining-time")
def a_dining(
    days: int = Query(28, ge=1, le=365),
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    return analytics.dining_time(db, days)


@app.get("/api/analytics/hourly")
def a_hourly(
    days: int = Query(56, ge=1, le=365),
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    return analytics.hourly(db, days)


@app.get("/api/analytics/staffing")
def a_staffing(
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    return analytics.staffing(db)


@app.get("/api/analytics/series")
def a_series(
    days: int = Query(56, ge=1, le=365),
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    return analytics.series(db, days)


@app.get("/api/analytics/table-performance")
def a_table_performance(
    days: int = Query(28, ge=1, le=365),
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    return analytics.table_performance(db, days)



# ---------- push ----------

@app.get("/api/push/vapid-public-key")
def vapid_key():
    return {"key": config.VAPID_PUBLIC_KEY}


@app.post("/api/push/subscribe")
def push_subscribe(
    body: PushSubIn,
    db: Session = Depends(get_db),
    user: dict = Depends(STAFF)
):
    ep = body.subscription.get("endpoint")

    if not ep:
        raise HTTPException(422, "Bad subscription")

    row = db.scalars(
        select(PushSub).where(PushSub.endpoint == ep)
    ).first()

    if row:
        row.subscription = body.subscription
        row.role = user["role"]
    else:
        db.add(PushSub(
            endpoint=ep,
            subscription=body.subscription,
            role=user["role"]
        ))

    db.commit()
    return {"ok": True}


# ---------- websocket ----------

@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket, token: str | None = None):
    if config.AUTH_ENABLED and not (token and decode_token(token)):
        await ws.close(code=4401)
        return

    await hub.connect(ws)

    try:
        with SessionLocal() as db:
            await ws.send_json(snapshot_message(db))
            await ws.send_json({
                "type": "alerts",
                "data": alert_engine.active()
            })

        while True:
            try:
                await asyncio.wait_for(ws.receive_text(), timeout=5)
            except asyncio.TimeoutError:
                pass
            if config.AUTH_ENABLED and not await asyncio.to_thread(decode_token, token or ""):
                await ws.close(code=4401)
                break

    except WebSocketDisconnect:
        pass

    finally:
        hub.disconnect(ws)

# ---------- production frontend ----------

from pathlib import Path
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

FRONTEND_DIST = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "dist"
)

if (FRONTEND_DIST / "index.html").is_file():

    app.mount(
        "/assets",
        StaticFiles(directory=FRONTEND_DIST / "assets"),
        name="frontend-assets",
    )

    @app.get("/", include_in_schema=False)
    @app.get("/{path:path}", include_in_schema=False)
    async def serve_frontend(path: str = ""):

        if path.split("/")[0] in {"api", "ws", "assets"}:
            raise HTTPException(404, "Not found")

        requested_file = (FRONTEND_DIST / path).resolve()

        if not requested_file.is_relative_to(FRONTEND_DIST):
            raise HTTPException(404, "Not found")

        if requested_file.is_file():
            return FileResponse(requested_file)

        if Path(path).suffix:
            raise HTTPException(404, "Not found")

        return FileResponse(
            FRONTEND_DIST / "index.html",
            headers={"Cache-Control": "no-cache"},
        )

