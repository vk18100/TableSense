"""Platform permissions use a separate database and disposable accounts."""
import secrets
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import sessionmaker

from app import admin, camera_routes, config, live, main, recovery, security
from app.account_models import AccountSession, PasswordReset
from app.db import get_db
from app.models import CleaningAssignment, PushSub, Restaurant, User
from app.tenancy import connection_owner, initialize_schema, new_connection_key, scope

GRANT = "1:owner@example.test"
OVERVIEW = "/api/admin/overview"


@pytest.fixture
def platform(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/admin.db", connect_args={"check_same_thread": False})
    initialize_schema(engine)
    initialize_schema(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    for module in (admin, security, camera_routes):
        monkeypatch.setattr(module, "SessionLocal", sessions)
    monkeypatch.setattr(config, "AUTH_ENABLED", True)
    monkeypatch.setattr(config, "JWT_SECRET", secrets.token_hex(32))
    monkeypatch.setattr(config, "PLATFORM_ADMIN_ACCOUNT", GRANT)
    monkeypatch.setattr(live, "_stores", {})
    monkeypatch.setattr(camera_routes, "_stations", {})
    password = secrets.token_urlsafe(24)
    hashed = security.hash_password(password)
    with sessions.begin() as db:
        db.add_all([Restaurant(id=1, name="Home"),
                    Restaurant(id=2, name="Green Cafe", floor=live.layout())])
        for uid, name, rid, role, owner in [
            (1, "owner", 1, "manager", True), (2, "other", 2, "manager", True),
            (3, "staff", 2, "waiter", False), (4, "manager", 2, "manager", False),
            (5, "removed", 2, "waiter", False), (6, "unverified", 1, "manager", True),
        ]:
            db.add(User(id=uid, restaurant_id=rid, username=name + "@example.test",
                        password_hash=hashed, role=role, is_owner=owner, disabled=uid == 5))
        db.flush()
        for uid in (1, 2):
            security.record_activity(db, uid, "RESTAURANT_CREATED")

    def database():
        with sessions() as db:
            db.info["restaurant_id"] = None
            yield db

    app = FastAPI()
    app.include_router(main.login_router)
    app.include_router(admin.router)
    app.get("/api/me")(main.me)
    app.dependency_overrides[get_db] = database
    with TestClient(app) as client:
        yield client, sessions, password
    engine.dispose()


def sign_in(client, password, name="owner"):
    return client.post("/api/login", json={"username": name + "@example.test", "password": password})


def headers(client, password, name="owner"):
    return {"Authorization": "Bearer " + sign_in(client, password, name).json()["token"]}


def test_admin_requires_verified_owner_new_session_and_exact_grant(platform, monkeypatch):
    client, _, password = platform
    assert client.post(OVERVIEW, json={}).status_code == 401
    for name, grant in [("owner", ""), ("owner", "2:owner@example.test"), ("other", GRANT),
                        ("manager", "4:manager@example.test"), ("staff", "3:staff@example.test"),
                        ("unverified", "6:unverified@example.test")]:
        monkeypatch.setattr(config, "PLATFORM_ADMIN_ACCOUNT", grant)
        token = headers(client, password, name)
        assert client.post(OVERVIEW, headers=token, json={}).status_code == 403
        assert client.patch("/api/admin/users/1", headers=token, json={"suspended": True}).status_code == 403
    monkeypatch.setattr(config, "PLATFORM_ADMIN_ACCOUNT", "")
    old = headers(client, password)
    monkeypatch.setattr(config, "PLATFORM_ADMIN_ACCOUNT", GRANT)
    assert client.post(OVERVIEW, headers=old, json={}).status_code == 403
    token = headers(client, password)
    me = client.get("/api/me", headers=token).json()
    assert me["is_super_admin"] and me["role"] == "manager" and me["restaurant_id"] == 1
    monkeypatch.setattr(config, "PLATFORM_ADMIN_ACCOUNT", "")
    assert client.post(OVERVIEW, headers=token, json={}).status_code == 403
    monkeypatch.setattr(config, "AUTH_ENABLED", False)
    assert client.post(OVERVIEW, json={}).status_code == 403


def test_summary_search_and_privacy(platform):
    client, sessions, password = platform
    client.headers.update(headers(client, password))
    with sessions.begin() as db:
        for index in range(3, 15):
            db.add(Restaurant(id=index, name=f"New {index}"))
    response = client.post(OVERVIEW, json={})
    assert "no-store" in response.headers["cache-control"]
    counts = response.json()
    assert (counts["restaurants"], counts["managers"], counts["waiters"]) == (14, 4, 1)
    assert len(counts["items"]) == 10
    assert len(client.post(OVERVIEW, json={"page": 2}).json()["items"]) == 4
    assert client.post(OVERVIEW, json={"search": "%"}).json()["total"] == 0
    users = client.post(OVERVIEW, json={"tab": "users", "search": "GREEN"}).json()
    assert users["total"] == 3
    assert set(users["items"][0]) == {"id", "name", "restaurant_id", "restaurant", "role",
                                      "is_owner", "protected", "suspended", "restaurant_suspended", "removed"}
    assert client.post(OVERVIEW, json={"tab": "sessions"}).status_code == 422


def test_no_self_lockout_promotion_or_stale_write(platform):
    client, sessions, password = platform
    client.headers.update(headers(client, password))
    for path, status in [("users/1", 403), ("restaurants/1", 403), ("users/5", 404), ("users/99", 404)]:
        assert client.patch("/api/admin/" + path, json={"suspended": True}).status_code == status
    path = "/api/admin/users/2"
    assert client.patch(path, json={"suspended": False, "role": "manager"}).status_code == 422
    assert client.patch(path, json={"suspended": "true"}).status_code == 422
    with sessions.begin() as db:
        db.execute(update(AccountSession).values(created_at=security.now_utc() - timedelta(minutes=16)))
    assert client.patch(path, json={"suspended": True}).status_code == 403
    assert client.post(OVERVIEW, json={}).status_code == 200


def test_suspension_revokes_access_and_logs_actor_only_once(platform):
    client, sessions, password = platform
    manager = headers(client, password, "other")
    waiter = headers(client, password, "staff")
    client.headers.update(headers(client, password))
    key, tag = new_connection_key("agent")
    ingest, ingest_tag = new_connection_key("ingest")
    with sessions.begin() as db:
        workspace = db.get(Restaurant, 2)
        workspace.agent_hash, workspace.ingest_hash = tag, ingest_tag
        db.add(CleaningAssignment(restaurant_id=2, table_id="T01", waiter_username="staff@example.test"))
        db.add(PushSub(restaurant_id=2, user_id=3, endpoint="https://example.test", subscription={}))
        db.add(PasswordReset(user_id=3, nonce="test", attempts_left=1,
                             expires_at=security.now_utc() + timedelta(minutes=1)))

    class Connection:
        closed = False

        async def close(self, code):
            self.closed = code == 1008

    agent = Connection()
    camera_routes.station_for(2).socket = agent

    def change(path, value):
        response = client.patch("/api/admin/" + path, json={"suspended": value})
        assert response.status_code == 200, response.text
        return response.json()["changed"]

    assert change("users/3", True)
    assert not change("users/3", True)
    assert client.get("/api/me", headers=waiter).status_code == 401
    assert client.get("/api/me", headers=manager).status_code == 200
    assert sign_in(client, password, "staff").status_code == 401
    with sessions() as db:
        assert db.get(PasswordReset, 3) is None
        assert db.scalar(select(PushSub)) is None
        assert db.scalar(select(CleaningAssignment)) is None
        assert recovery.lookup(db, "staff@example.test") is None
    assert change("restaurants/2", True)
    assert agent.closed and not camera_routes.online_restaurants()
    assert client.get("/api/me", headers=manager).status_code == 401
    assert sign_in(client, password, "other").status_code == 401
    with sessions() as db:
        assert connection_owner(db, key, "agent") is None
        assert connection_owner(db, ingest, "ingest") is None
        assert recovery.lookup(db, "other@example.test") is None
    assert change("restaurants/2", False)
    assert client.get("/api/me", headers=manager).status_code == 401
    assert sign_in(client, password, "other").status_code == 200
    assert sign_in(client, password, "staff").status_code == 401
    assert change("users/3", False)
    assert client.get("/api/me", headers=waiter).status_code == 401
    assert sign_in(client, password, "staff").status_code == 200
    with sessions() as db:
        security.check_ingest_key(ingest, db)
        assert scope(db) == 2
    activity = client.post(OVERVIEW, json={"tab": "activity", "search": "Green"}).json()["items"]
    changes = [row for row in activity if not row["action"].startswith("LOGIN")]
    assert len(changes) == 4
    assert all(row["name"] == "owner@example.test" and "device" not in row for row in changes)
    assert {row["action"] for row in activity} >= {"LOGIN_SUCCESS", "LOGIN_FAILED", "USER_SUSPENDED"}


def test_lifting_suspension_never_restores_team_membership(platform):
    client, sessions, password = platform
    client.headers.update(headers(client, password))
    with sessions.begin() as db:
        db.get(User, 5).platform_suspended = True
    body = {"tab": "users", "search": "removed"}
    assert client.post(OVERVIEW, json=body).json()["items"][0]["removed"]
    response = client.patch("/api/admin/users/5", json={"suspended": False})
    assert response.json() == {"changed": True}
    assert client.post(OVERVIEW, json=body).json()["total"] == 0
    assert sign_in(client, password, "removed").status_code == 401
