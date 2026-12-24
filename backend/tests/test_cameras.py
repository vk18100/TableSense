"""Isolated camera tests. No access to the restaurant database or hardware."""
import asyncio
import base64
import secrets

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from starlette.websockets import WebSocketDisconnect

from app import camera_routes as cameras
from app import security, live
from app.db import Base, get_db
from app.models import Event


@pytest.fixture
def station(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/cameras.db", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    def database():
        with sessions() as session:
            yield session

    key = secrets.token_hex(32)
    monkeypatch.setenv("CAMERA_AGENT_KEY", key)
    monkeypatch.delenv("CAMERA_LOCAL_DEMO", raising=False)
    monkeypatch.setattr(cameras.config, "AUTH_ENABLED", True)
    monkeypatch.setattr(cameras.config, "INGEST_API_KEY", secrets.token_hex(32))
    monkeypatch.setattr(cameras, "SessionLocal", sessions)
    monkeypatch.setattr(cameras, "station", cameras.Station())
    monkeypatch.setattr(live, "store", live.LiveStore())
    monkeypatch.setattr(cameras, "store", live.store)
    app = FastAPI()
    app.include_router(cameras.router)
    app.dependency_overrides[get_db] = database
    app.dependency_overrides[security.current_user] = lambda: {"role": "manager"}
    with TestClient(app) as client:
        yield client, {"Authorization": "Bearer " + key}
    engine.dispose()


def test_roles_and_disabled_auth(station, monkeypatch):
    c, headers = station
    c.app.dependency_overrides.pop(security.current_user)
    assert c.get("/api/cameras").status_code == 401
    assert c.get("/api/cameras/x/preview").status_code == 401
    c.app.dependency_overrides[security.current_user] = lambda: {"role": "waiter"}
    assert c.get("/api/cameras?watch=x").status_code == 403
    assert c.get("/api/cameras/x/preview").status_code == 403
    assert c.post("/api/cameras", json={"name":"Bar","source":"bar"}).status_code == 403
    monkeypatch.setattr(cameras.config, "AUTH_ENABLED", False)
    c.app.dependency_overrides.pop(security.current_user)
    assert c.get("/api/cameras").status_code == 403
    with pytest.raises(WebSocketDisconnect), c.websocket_connect("/ws/camera-agent", headers=headers):
        pass


def test_agent_credential_and_origin(station):
    c, headers = station
    for invalid in ({}, {**headers, "Origin": "https://example.com"}):
        with pytest.raises(WebSocketDisconnect), c.websocket_connect("/ws/camera-agent", headers=invalid):
            pass
    assert not c.get("/api/cameras").json()["online"]
    assert c.post("/api/cameras", json={"name":"Front","source":"unknown"}).status_code == 409
    assert c.post("/api/cameras", json={"name":"Front","source":"rtsp://example.com/a"}).status_code == 422


def test_invalid_zones_and_timeout(station):
    for name, pts in [
        ("T99", [[0,0],[1,1],[2,0]]), ("T01", [[0,0],[1,1]]),
        ("T01", [[0,0],[30,30],[0,25],[25,0]]), ("T01", [[0,0],[55,1],[5,50]]),
    ]:
        with pytest.raises(cameras.HTTPException):
            cameras.validate_mapping(cameras.Mapping(frame_size=(50,50), zones={name:pts}))
    current = cameras.station
    current.reset(cameras.Camera(id="manual", source="cam", mapping={}), "preview")
    current.last_watch -= 21
    current.expire()
    assert not current.active


@pytest.mark.parametrize("kind,publish", [("video", True), ("rtsp", True), ("webcam", False)])
def test_camera_workflow(station, kind, publish):
    c, headers = station
    path = "/api/cameras"
    event = {"table_id":"T01","people_count":2,"state":"OCCUPIED"}
    with c.websocket_connect("/ws/camera-agent", headers=headers) as ws:
        ws.send_json({"sources":[{"key":"front","label":"Front","kind":kind}], "can_publish":True})
        last = ws.receive_json()

        def exchange(status, **values):
            nonlocal last
            ws.send_json({"revision":last["revision"], "status":status, **values})
            last = ws.receive_json()

        body = {"source":"front","name":"Dining room"}
        camera_id = c.post(path,json=body).json()["id"]
        assert c.post(path,json=body).status_code == 409
        route = path + "/" + camera_id
        cmd = route + "/control"
        settings = {"mode":"detect","publish":publish}
        assert c.post(cmd,json=settings).status_code == 409
        assert c.post(cmd,json={"mode":"preview"}).is_success
        exchange("idle")
        jpeg = base64.b64encode(b"\xff\xd8\xfftest\xff\xd9").decode()
        exchange("preview", jpeg=jpeg, events=[event])
        assert c.get(path).json()["jpeg"] is None
        watched = c.get(path,params={"watch":camera_id})
        assert watched.json()["jpeg"] == jpeg and "no-store" in watched.headers["cache-control"]
        assert c.post(cmd,json=settings).status_code == 422
        mapping = {"frame_size":[100,100],"zones":{"T01":[[0,0],[40,0],[40,40]], "QUEUE":[[50,0],[60,10],[60,0]]}}
        assert c.put(route+"/zones",json=mapping).is_success
        if kind == "video":
            assert c.post(cmd,json=settings).status_code == 403
            return
        assert c.post(cmd,json=settings).is_success
        exchange("preview", jpeg=jpeg)
        assert last["mode"] == "detect"
        assert c.delete(route).status_code == 409
        assert c.put(route+"/zones",json=mapping).status_code == 409
        exchange("detecting", events=[event,dict(event,table_id="T02")], queue=3)
        assert c.post(cmd,json={"mode":"stop"}).is_success
        exchange("detecting", events=[event], queue=4)
        assert last["mode"] == "stop"
        with cameras.SessionLocal() as db:
            saved = db.scalars(select(Event)).all()
            assert len(saved) == int(publish)
            if publish:
                assert saved[0].camera_id == camera_id and saved[0].table_id == "T01"
        assert live.store.queue_count == (3 if publish else 0)
        assert c.delete(route).is_success
    assert not c.get(path).json()["online"]


def test_preview_skips_old_images_and_stops_on_new_revision(station):
    current = cameras.station
    current.reset(cameras.Camera(id="front", source="front", mapping={}), "preview")

    def push(number):
        jpeg = base64.b64encode(b"\xff\xd8\xff" + bytes([number]) + b"\xff\xd9").decode()
        current.accept(cameras.Report(revision=current.revision, status="preview", jpeg=jpeg))
        return jpeg + "\n"

    async def read():
        frames = cameras.preview_frames(current.revision, "test")
        first = push(1)
        assert await anext(frames) == first
        push(2)
        third = push(3)
        assert await anext(frames) == third
        current.reset()
        with pytest.raises(StopAsyncIteration):
            await anext(frames)

    asyncio.run(read())


def test_preview_ends_if_manager_session_expires(station, monkeypatch):
    current = cameras.station
    current.reset(cameras.Camera(id="front", source="front", mapping={}), "detect")
    monkeypatch.setattr(cameras, "decode_token", lambda token: None)

    async def read():
        frames = cameras.preview_frames(current.revision, "expired")
        jpeg = base64.b64encode(b"\xff\xd8\xffa\xff\xd9").decode()
        current.accept(cameras.Report(revision=current.revision, status="detecting", jpeg=jpeg))
        assert await anext(frames) == jpeg + "\n"
        later = cameras.monotonic() + 5.1
        monkeypatch.setattr(cameras, "monotonic", lambda: later)
        current.new_frame.set()
        with pytest.raises(StopAsyncIteration):
            await anext(frames)

    asyncio.run(read())
