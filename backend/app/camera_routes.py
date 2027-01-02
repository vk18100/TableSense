"""One isolated station and one active camera per restaurant."""
import asyncio
import base64
import binascii
import hmac
import os
from time import monotonic
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import JSON, String, UniqueConstraint, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import config
from .alerts import hub, snapshot_message
from .db import Base, SessionLocal, get_db
from .live import apply_event, layout, store, store_for, utcnow
from .tenancy import LEGACY, scope, bind, connection_owner
from .models import Restaurant, RestaurantRow
from .schemas import EventIn
from .security import bearer_scheme, decode_token, require_role

router = APIRouter()
manager = require_role("manager")


def authenticated_manager(user: dict = Depends(manager)):
    if not config.AUTH_ENABLED:
        raise HTTPException(403, "Enable authentication to use cameras.")
    return user


panel = APIRouter(prefix="/api/cameras", dependencies=[Depends(authenticated_manager)])


class Camera(RestaurantRow, Base):
    __tablename__ = "restaurant_cameras"
    __table_args__ = (UniqueConstraint("restaurant_id", "source"),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(64))
    source: Mapped[str] = mapped_column(String(48))
    kind: Mapped[str] = mapped_column(String(12))
    mapping: Mapped[dict] = mapped_column(JSON)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Source(StrictModel):
    key: str = Field(pattern=r"^[a-z0-9_-]{1,48}$")
    label: str = Field(min_length=1, max_length=80, pattern=r"^[^@:/\\]+$")
    kind: Literal["webcam", "video", "rtsp"]


class Hello(StrictModel):
    sources: list[Source] = Field(min_length=1, max_length=32)
    can_publish: bool = False


class Profile(StrictModel):
    name: str = Field(min_length=1, max_length=64, pattern=r"^[^@:/\\]+$")
    source: str = Field(pattern=r"^[a-z0-9_-]{1,48}$")


class Mapping(StrictModel):
    frame_size: tuple[int, int]
    zones: dict[str, list[tuple[int, int]]] = Field(max_length=100)


class Control(StrictModel):
    mode: Literal["preview", "detect", "stop"]
    publish: bool = False


class Report(StrictModel):
    revision: str = Field(max_length=32)
    status: Literal["idle", "opening", "preview", "loading", "detecting", "retrying",
                    "ended", "camera_error", "model_error", "pipeline_error"]
    fps: float = Field(default=0, ge=0, le=240, allow_inf_nan=False)
    jpeg: str | None = Field(default=None, max_length=350000)
    events: list[EventIn] = Field(default_factory=list, max_length=100)
    queue: int | None = Field(default=None, ge=0, le=10000)
    counts: dict[str, int] = Field(default_factory=dict, max_length=100)


def table_ids(db=None):
    return [str(table["id"]) for table in layout(db)["tables"]]


def cross(a, b, c):
    return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])


def intersects(a, b, c, d):
    for i in (0, 1):
        if max(a[i], b[i]) < min(c[i], d[i]) or max(c[i], d[i]) < min(a[i], b[i]):
            return False
    return cross(a,b,c)*cross(a,b,d) <= 0 and cross(c,d,a)*cross(c,d,b) <= 0


def validate_mapping(mapping: Mapping, db=None):
    w, h = mapping.frame_size
    allowed = set(table_ids(db)) | {"DOOR", "QUEUE"}
    if not (1 <= w <= 16384 and 1 <= h <= 16384) or not mapping.zones.keys() <= allowed:
        raise HTTPException(422, "Use the current floor's table IDs and a valid frame size.")
    for key, points in mapping.zones.items():
        if len(points) > 3 and points[0] == points[-1]:
            points.pop()
        n = len(points)
        if not 3 <= n <= 64 or any(not (0 <= x <= w and 0 <= y <= h) for x,y in points):
            raise HTTPException(422, f"{key} needs 3–64 points within the image.")
        edges = list(zip(points, points[1:] + points[:1]))
        area = abs(sum(x*y2-y*x2 for (x,y),(x2,y2) in edges))
        if len(set(points)) != n or area < 2 or any(
            intersects(*edges[i], *edges[j]) for i in range(n)
            for j in range(i+2,n) if not (i == 0 and j == n-1)
        ):
            raise HTTPException(422, f"Redraw {key} without crossing its edges.")


class Station:
    def __init__(self):
        self.new_frame = asyncio.Event()
        self.socket = None
        self.sources = {}
        self.can_publish = False
        self.reset()

    def reset(self, camera=None, mode="stop", publish=False):
        self.new_frame.set()
        self.new_frame = asyncio.Event()
        self.revision = uuid4().hex
        self.active = camera.id if camera else None
        self.command = dict(revision=self.revision, mode=mode, publish=publish)
        if camera:
            self.command.update(id=camera.id, source=camera.source, mapping=camera.mapping)
        self.status = "opening" if camera else "idle"
        self.frame = None
        self.frame_at = 0
        self.last_watch = monotonic() if camera else 0
        self.counts = {}
        self.queue = None
        self.fps = 0
        self.heartbeat = 0

    def expire(self):
        now = monotonic()
        if now - self.last_watch > 4 or now - self.frame_at > 6:
            self.frame = None
        if self.command["mode"] == "preview" and now - self.last_watch > 20:
            self.reset()

    def accept(self, report: Report):
        if report.revision != self.revision or not self.active:
            return False
        self.status = report.status
        self.fps = report.fps
        self.counts = report.counts
        self.queue = report.queue
        if report.status not in ("preview","detecting"):
            self.frame = None
            return False
        if report.jpeg and monotonic() - self.last_watch < 4:
            raw = base64.b64decode(report.jpeg, validate=True)
            if not raw.startswith(b'\xff\xd8\xff') or not raw.endswith(b'\xff\xd9'):
                raise ValueError("Expected a JPEG")
            self.frame = report.jpeg
            self.frame_at = monotonic()
            self.new_frame.set()
            self.new_frame = asyncio.Event()
        return self.command["publish"] and report.status == "detecting"


station = Station()
_stations: dict[int, Station] = {}


def station_for(rid: int):
    if rid == LEGACY:
        return station
    if rid not in _stations:
        _stations[rid] = Station()
    return _stations[rid]


def online_restaurants():
    connections = {LEGACY: station, **_stations}
    return {rid for rid, agent in connections.items() if agent.socket is not None}


async def disconnect_agent(rid):
    agent = station if rid == LEGACY else _stations.get(rid)
    if agent is None:
        return
    socket = agent.socket
    agent.socket = None
    agent.sources = {}
    agent.can_publish = False
    agent.reset()
    if socket is not None:
        try:
            await socket.close(code=1008)
        except (RuntimeError, WebSocketDisconnect, OSError):
            pass


def publishing_enabled(db):
    if scope(db) != LEGACY or config.INGEST_API_KEY:
        return True
    restaurant = db.get(Restaurant, LEGACY)
    return bool(restaurant and (restaurant.ingest_hash or restaurant.agent_hash))


def agent_restaurant(ws):
    if not config.AUTH_ENABLED or ws.headers.get("origin"):
        return None
    auth = ws.headers.get("authorization", "")
    if not auth.startswith("Bearer ") or len(auth) < 39:
        return None
    key = auth[7:]
    with SessionLocal() as db:
        rid = connection_owner(db, key, "agent")
        if rid:
            return rid
        if agent_key() and hmac.compare_digest(key.encode(), agent_key().encode()):
            legacy = db.get(Restaurant, LEGACY)
            if not legacy or (not legacy.agent_hash and not legacy.platform_suspended):
                return LEGACY
    return None


def agent_key():
    key = os.getenv("CAMERA_AGENT_KEY", "").strip()
    return key if len(key) >= 32 and key.isascii() else ""


def find_camera(db, camera_id):
    row = db.get(Camera, camera_id)
    if row is None or row.restaurant_id != scope(db):
        raise HTTPException(404, "Camera not found.")
    return row


@panel.get("")
async def overview(response: Response, watch: str = "", db: Session = Depends(get_db)):
    station = station_for(scope(db))
    response.headers["Cache-Control"] = "private, no-store"
    station.expire()
    watching = watch and watch == station.active
    if watching:
        station.last_watch = monotonic()
    cameras = db.scalars(select(Camera).filter_by(restaurant_id=scope(db)).order_by(Camera.name)).all()
    return {
        "local_demo": os.getenv("CAMERA_LOCAL_DEMO") == "1",
        "configured": bool((scope(db) == LEGACY and agent_key()) or getattr(db.get(Restaurant, scope(db)), "agent_hash", None)), "online": station.socket is not None,
        "sources": list(station.sources.values()), "tables": table_ids(db),
        "can_publish": station.can_publish and publishing_enabled(db),
        "cameras": [dict(id=c.id, name=c.name, kind=c.kind, source=c.source,
                         mapping=c.mapping) for c in cameras],
        "active": station.active, "mode": station.command["mode"], "revision": station.revision,
        "publishing": station.command["publish"], "status": station.status,
        "fps": station.fps, "counts": station.counts, "queue": station.queue,
        "jpeg": station.frame if watching else None,
    }


async def preview_frames(revision: str, token: str, rid: int = LEGACY):
    """Wake all viewers on a new image. Slow readers skip superseded frames."""
    station = station_for(rid)
    check_at = monotonic() + 5
    last = None
    while station.revision == revision:
        if monotonic() >= check_at:
            user = await asyncio.to_thread(decode_token, token)
            if not config.AUTH_ENABLED or not user or user["role"] != "manager" or user["restaurant_id"] != rid:
                return
            check_at = monotonic() + 5
        station.expire()
        if station.revision != revision or station.status not in ("preview", "detecting"):
            return
        station.last_watch = monotonic()
        changed = station.new_frame
        if station.frame is not None and last != station.frame_at:
            last = station.frame_at
            yield station.frame + "\n"
        try:
            await asyncio.wait_for(changed.wait(), timeout=1)
        except asyncio.TimeoutError:
            pass


@panel.get("/{camera_id}/preview")
async def watch_preview(camera_id: str, db: Session = Depends(get_db), credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)):
    station = station_for(scope(db))
    station.expire()
    if not credentials:
        raise HTTPException(401, "Login required.")
    if station.active != camera_id or station.status not in ("preview", "detecting"):
        raise HTTPException(409, "Camera is not streaming.")
    return StreamingResponse(
        preview_frames(station.revision, credentials.credentials, scope(db)),
        media_type="text/plain",
        headers={"Cache-Control": "private, no-store", "X-Accel-Buffering": "no",
                 "X-Content-Type-Options": "nosniff"},
    )


@panel.post("", status_code=201)
async def add_camera(body: Profile, db: Session = Depends(get_db)):
    station = station_for(scope(db))
    source = station.sources.get(body.source)
    if not source:
        raise HTTPException(409, "Choose a source registered on the connected PC.")
    row = Camera(restaurant_id=scope(db), id=uuid4().hex, name=body.name, source=source.key, kind=source.kind,
                 mapping={"frame_size": [1280, 720], "zones": {}})
    try:
        db.add(row)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This source is already connected.")
    return {"id": row.id}


@panel.put("/{camera_id}/zones")
async def zones(camera_id: str, body: Mapping, db: Session = Depends(get_db)):
    station = station_for(scope(db))
    camera = find_camera(db, camera_id)
    if station.active == camera_id and station.command["mode"] == "detect":
        raise HTTPException(409, "Stop detection before editing zones.")
    validate_mapping(body, db)
    camera.mapping = body.model_dump(mode="json")
    db.commit()
    return {"ok": True}


@panel.delete("/{camera_id}")
async def remove(camera_id: str, db: Session = Depends(get_db)):
    station = station_for(scope(db))
    if station.active == camera_id:
        raise HTTPException(409, "Stop the camera first.")
    db.delete(find_camera(db, camera_id))
    db.commit()
    return {"ok": True}


@panel.post("/{camera_id}/control")
async def control(camera_id: str, body: Control, db: Session = Depends(get_db)):
    station = station_for(scope(db))
    camera = find_camera(db, camera_id)
    station.expire()
    if body.mode == "stop":
        if station.active == camera.id:
            station.reset()
        return {"ok": True}
    src = station.sources.get(camera.source)
    if not src or src.kind != camera.kind:
        raise HTTPException(409, "This source is offline.")
    if station.active and station.active != camera.id:
        raise HTTPException(409, "Stop the active camera before switching sources.")
    if body.publish and (body.mode != "detect" or not station.can_publish or not publishing_enabled(db)):
        raise HTTPException(403, "Live Floor publishing is disabled for this station.")
    if station.command["mode"] == "detect":
        raise HTTPException(409, "Stop detection first.")
    if body.mode == "detect":
        if station.active != camera.id or station.status != "preview" or station.frame is None:
            raise HTTPException(409, "Check a fresh preview before starting detection.")
        mapping = Mapping.model_validate(camera.mapping)
        validate_mapping(mapping, db)
        if not mapping.zones.keys() & set(table_ids(db)):
            raise HTTPException(422, "Map at least one table first.")
        if body.publish and camera.kind == "video" and os.getenv("CAMERA_LOCAL_DEMO") != "1":
            raise HTTPException(403, "Recordings cannot update the live restaurant.")
    station.reset(camera, body.mode, body.publish)
    return {"ok": True}


async def publish(report, rid):
    station = station_for(rid)
    mapping = station.command["mapping"]["zones"]
    queue_enabled = "QUEUE" in mapping or "DOOR" in mapping
    if not report.events and (not queue_enabled or report.queue is None):
        return
    with SessionLocal() as db:
        workspace = db.get(Restaurant, rid)
        if workspace and workspace.platform_suspended:
            return
        bind(db, rid)
        store = store_for(db)
        changed = queue_enabled and report.queue is not None and (
            report.queue != store.queue_count or monotonic() - station.heartbeat >= 5)
        if not report.events and not changed:
            return
        for event in report.events:
            if event.table_id not in mapping or event.table_id in {"DOOR","QUEUE"}:
                continue
            event.camera_id = station.active
            event.ts = utcnow()
            apply_event(db, event, live=True)
        if changed:
            store.queue_count = report.queue
            store.queue_updated = utcnow()
            station.heartbeat = monotonic()
        await hub.broadcast(db, snapshot_message(db))


@router.websocket("/ws/camera-agent")
async def connect_agent(ws: WebSocket):
    # Agents use a dedicated credential. Never put camera URLs or secrets in query strings.
    rid = agent_restaurant(ws)
    if not rid:
        await ws.close(code=1008)
        return
    station = station_for(rid)
    await ws.accept()
    try:
        hello = Hello.model_validate_json(await asyncio.wait_for(ws.receive_text(), 8))
        if station.socket or agent_restaurant(ws) != rid or len({s.key for s in hello.sources}) != len(hello.sources):
            await ws.close(code=1008)
            return
        station.socket = ws
        station.sources = {s.key: s for s in hello.sources}
        station.can_publish = hello.can_publish
        while True:
            station.expire()
            await ws.send_json({**station.command, "watch": monotonic() - station.last_watch < 4})
            data = await asyncio.wait_for(ws.receive_text(), 12)
            if station.socket is not ws:
                return
            if len(data) > 450000:
                raise ValueError("Oversized camera packet")
            report = Report.model_validate_json(data)
            station.expire()
            if station.accept(report):
                await publish(report, rid)
    except WebSocketDisconnect:
        pass
    except (ValidationError, TimeoutError, ValueError, binascii.Error):
        await ws.close(code=1008)
    finally:
        if station.socket is ws:
            station.reset()
            station.socket = None
            station.sources = {}
            station.can_publish = False


router.include_router(panel)
