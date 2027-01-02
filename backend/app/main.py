
import asyncio
import os
from contextlib import asynccontextmanager

from datetime import timedelta
from pydantic import BaseModel, Field

from fastapi import (
    APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response,
    WebSocket, WebSocketDisconnect
)
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import analytics, config
from .alerts import alerts_for, reset_engines, hub, push_all, snapshot_message, visible
from .tenancy import LEGACY, bind, scope, bootstrap_restaurant, initialize_schema
from .db import SessionLocal, engine, get_db
from .live import apply_event, get_settings, layout, store_for, reset_stores, utcnow
from .models import CleaningAssignment, PushSub, Setting, User, Visit, Restaurant
from .schemas import EventIn, HeartbeatIn, LoginIn, PushSubIn, SettingsIn
from .admin import router as admin_router
from .security import (
    suspended,
    check_ingest_key, current_user, decode_token,
    hash_password, make_token, require_role, verify_password, issue_session, record_activity, identity
)

from .accounts import router as accounts_router
from .workspaces import router as workspace_router, signup_allowed
from .recovery import RecoveryRoute, router as recovery_router
from .rate_limits import reserve_login, login_succeeded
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
        username="manager", is_owner=True,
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
        select(Visit).where(Visit.restaurant_id == scope(db))
        .where(
            Visit.table_id == table_id,
            Visit.end.is_(None)
        )
        .order_by(Visit.start.desc())
        .limit(1)
    ).first()


async def alert_loop():
    while True:
        await asyncio.sleep(config.ALERT_CHECK_SECONDS)
        try:
            with SessionLocal() as db:
                ids = db.scalars(select(Restaurant.id).filter_by(platform_suspended=False)).all() if config.AUTH_ENABLED else [LEGACY]
        except Exception as ex:
            print("restaurant lookup error", type(ex).__name__)
            continue
        for rid in ids:
            try:
                with SessionLocal() as db:
                    bind(db, rid)
                    engine = alerts_for(db)
                    new, changed = engine.evaluate(db)
                    if engine.states_changed(db):
                        await hub.broadcast(db, snapshot_message(db))
                    if changed:
                        await hub.broadcast(db, {"type": "alerts", "data": engine.active()})
                    for alert in new:
                        await push_all(db, alert)
            except Exception as ex:
                print("alert loop error", rid, type(ex).__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    os.makedirs(config.BASE_DIR.parent / "data", exist_ok=True)
    initialize_schema(engine)
    reset_stores()
    reset_engines()

    with SessionLocal() as db:
        bootstrap_restaurant(db)
        seed_users(db)
        store_for(db).load_from_db(db)

    task = asyncio.create_task(alert_loop())

    yield

    task.cancel()

app = FastAPI(
    title="TableSense API",
    version="1.0",
    lifespan=lifespan
)

app.include_router(admin_router)
app.include_router(camera_router)
app.include_router(accounts_router)
app.include_router(workspace_router)
app.include_router(recovery_router)
app.include_router(oauth_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.BROWSER_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key"]
)


# ---------- public ----------

@app.get("/api/health")
def health():
    return {
        "ok": True,
        "auth_enabled": config.AUTH_ENABLED,
        "restaurant_signup": signup_allowed(),
        "time": utcnow().isoformat() + "Z"
    }


# Reuse the credential-safe validation response used by password recovery.
login_router = APIRouter(route_class=RecoveryRoute)
_DUMMY_PASSWORD_HASH = "00" * 16 + "$" + "00" * 32


@login_router.post("/api/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    username = body.username.strip()
    client = request.client.host if request.client else "unknown"
    client_key = reserve_login(db, username, client)
    u = db.scalar(select(User).where(User.username == username))
    if not u and "@" in username:
        u = db.scalar(select(User).where(User.username == username.lower()))
    device = request.headers.get("user-agent", "")[:300]
    valid = verify_password(body.password, u.password_hash if u else _DUMMY_PASSWORD_HASH)
    if not u or u.disabled or not valid or suspended(db, u):
        if u:
            record_activity(db, u.id, "LOGIN_FAILED", device)
            db.commit()
        raise HTTPException(401, "Wrong username or password")
    login_succeeded(db, username, client_key)
    return {"token": issue_session(db, u, device), **identity(db, u)}


app.include_router(login_router)


@app.get("/api/me")
def me(user: dict = Depends(current_user)):
    return user


def validate_table(db, table_id):
    if table_id not in store_for(db).tables:
        raise HTTPException(422, "Unknown table for this restaurant")


# ---------- ingest (from vision) ----------

@app.post("/api/events", dependencies=[Depends(check_ingest_key)])
async def post_event(e: EventIn, db: Session = Depends(get_db)):
    validate_table(db, e.table_id)
    apply_event(db, e, live=True)
    await hub.broadcast(db, snapshot_message(db))
    return {"ok": True}


@app.post("/api/events/bulk", dependencies=[Depends(check_ingest_key)])
def post_bulk(events: list[EventIn], db: Session = Depends(get_db)):
    """History import. Does not touch live state."""
    if len(events) > 5000:
        raise HTTPException(413, "Max 5000 events per call")

    for e in sorted(events, key=lambda x: x.ts or utcnow()):
        validate_table(db, e.table_id)
        apply_event(db, e, live=False, commit=False)

    db.commit()
    return {"ok": True, "count": len(events)}


@app.post("/api/heartbeat", dependencies=[Depends(check_ingest_key)])
async def heartbeat(h: HeartbeatIn, db: Session = Depends(get_db)):
    store = store_for(db)
    store.queue_count = h.queue_count
    store.queue_updated = utcnow()

    await hub.broadcast(db, snapshot_message(db))
    return {"ok": True}


# ---------- live data ----------

@app.get("/api/layout")
def get_layout(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    floor = layout(db)
    if user["role"] == "waiter":
        ids = {t["table_id"] for t in get_tables(db, user)["tables"]}
        return {**floor, "tables": [t for t in floor["tables"] if t["id"] in ids]}
    return floor


@app.get("/api/tables")
def get_tables(db: Session = Depends(get_db), user: dict = Depends(current_user)):
    msg = visible(snapshot_message(db), user, store_for(db))
    return {"tables": msg["data"], "queue_count": msg["queue_count"]}


@app.get("/api/alerts")
def get_alerts(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    msg = {"type": "alerts", "data": alerts_for(db).active()}
    return visible(msg, user, store_for(db))["data"]


@app.get("/api/queue")
def get_queue(
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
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
        .where(User.restaurant_id == scope(db), User.role == "waiter", User.disabled.is_(False), User.platform_suspended.is_(False))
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
    table = store_for(db).tables.get(table_id)

    if table is None:
        raise HTTPException(404, "Unknown table")

    if table["state"] not in {"OCCUPIED", "EATING", "SERVICE_DUE", "NEEDS_CLEARING"}:
        raise HTTPException(400, "Waiter can only be assigned to an occupied or cleaning table")

    waiter = db.scalars(
        select(User).where(
            User.restaurant_id == scope(db), User.disabled.is_(False), User.platform_suspended.is_(False),
            User.username == body.waiter_username,
            User.role == "waiter"
        )
    ).first()

    if waiter is None:
        raise HTTPException(404, "Waiter not found")

    if table["state"] == "NEEDS_CLEARING":
        assignment = db.get(CleaningAssignment, (scope(db), table_id))
        if assignment is None:
            assignment = CleaningAssignment(
                restaurant_id=scope(db),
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
                restaurant_id=scope(db),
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

    await hub.broadcast(db, snapshot_message(db))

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
    table = store_for(db).tables.get(table_id)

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

    await hub.broadcast(db, snapshot_message(db))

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
    table = store_for(db).tables.get(table_id)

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

    await hub.broadcast(db, snapshot_message(db))

    return {"ok": True, "by": user["username"]}


@app.post("/api/tables/{table_id}/cleaned")
async def cleaned(
    table_id: str,
    db: Session = Depends(get_db),
    user: dict = Depends(STAFF)
):
    table = store_for(db).tables.get(table_id)

    if table is None:
        raise HTTPException(404, "Unknown table")

    if table["state"] != "NEEDS_CLEARING":
        raise HTTPException(400, "Only tables needing clearing can be marked clean")

    assignment = db.get(CleaningAssignment, (scope(db), table_id))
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

    await hub.broadcast(db, snapshot_message(db))

    return {"ok": True, "by": user["username"]}


# ---------- settings ----------

@app.get("/api/settings")
def read_settings(
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    return get_settings(db)


@app.put("/api/settings")
def write_settings(
    body: SettingsIn,
    db: Session = Depends(get_db),
    _: dict = Depends(MANAGER)
):
    for k, v in body.model_dump(exclude_none=True).items():
        row = db.get(Setting, (scope(db), k))

        if row:
            row.value = v
        else:
            db.add(Setting(restaurant_id=scope(db), key=k, value=v))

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

    if not ep or not user.get("user_id"):
        raise HTTPException(422, "Bad subscription")

    row = db.scalars(
        select(PushSub).where(PushSub.endpoint == ep)
    ).first()

    if row:
        if row.user_id is not None and row.user_id != user["user_id"]:
            raise HTTPException(409, "Device registered to a different account")
        row.user_id = user["user_id"]
        row.session_id = user["session_id"]
        row.restaurant_id = scope(db)
        row.subscription = body.subscription
        row.role = user["role"]
    else:
        db.add(PushSub(
            endpoint=ep, user_id=user["user_id"], session_id=user["session_id"], restaurant_id=scope(db),
            subscription=body.subscription,
            role=user["role"]
        ))

    db.commit()
    return {"ok": True}


# ---------- websocket ----------

WS_AUTH_TIMEOUT = 5


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    origin = ws.headers.get("origin")
    scheme = "https" if ws.url.scheme == "wss" else "http"
    same_origin = f"{scheme}://{ws.url.netloc}"
    if origin is not None and origin != same_origin and origin not in config.BROWSER_ORIGINS:
        await ws.close(code=4403)
        return
    if "token" in ws.query_params:
        await ws.close(code=4401)
        return

    await ws.accept()
    token = None
    if config.AUTH_ENABLED:
        # Keep bearer tokens out of access logs and enforce a short authentication deadline.
        try:
            frame = await asyncio.wait_for(ws.receive(), timeout=WS_AUTH_TIMEOUT)
        except asyncio.TimeoutError:
            await ws.close(code=4408)
            return
        if frame["type"] == "websocket.disconnect":
            return
        token = frame.get("text")
        if not token or len(token) > 4096:
            await ws.close(code=4401)
            return
        user = await asyncio.to_thread(decode_token, token)
        if not user:
            await ws.close(code=4401)
            return
    else:
        user = {"username": "dev", "role": "manager", "restaurant_id": LEGACY}

    hub.connect(ws, user, token)

    try:
        with SessionLocal() as db:
            bind(db, user["restaurant_id"])
            await ws.send_json(visible(snapshot_message(db), user, store_for(db)))
            await ws.send_json({"type": "alerts", "data": get_alerts(user, db)})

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

