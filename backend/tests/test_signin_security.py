"""Sign-in limits and live-data access use only disposable local credentials."""
import hashlib
import secrets
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import sessionmaker
from starlette.websockets import WebSocketDisconnect

from app import config, main, rate_limits, security
from app.account_models import RecoveryQuota
from app.db import Base, get_db
from app.models import Restaurant, User
from app.recovery_mail import valid_mailbox
from app.tenancy import connection_owner, new_connection_key


@pytest.fixture
def signin(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/signin.db", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(config, "AUTH_ENABLED", True)
    monkeypatch.setattr(config, "JWT_SECRET", secrets.token_hex(32))
    monkeypatch.setattr(security, "SessionLocal", sessions)
    monkeypatch.setattr(main, "SessionLocal", sessions)
    password = secrets.token_urlsafe(18)
    with sessions.begin() as db:
        db.add(Restaurant(id=1, name="Cafe"))
        db.add(User(username="staff@example.org", role="waiter", password_hash=security.hash_password(password)))

    def database():
        with sessions() as db:
            yield db

    app = FastAPI()
    app.include_router(main.login_router)
    app.websocket("/ws")(main.ws_endpoint)
    app.dependency_overrides[get_db] = database
    monkeypatch.setenv("APP_ORIGIN", "https://STAFF.example.org:443/")
    monkeypatch.setenv("CORS_ORIGINS", "*, https://app.example.org, null, https://bad.example/path")
    monkeypatch.setattr(config, "BROWSER_ORIGINS", config.browser_origins())
    cors = next(m for m in main.app.user_middleware if m.cls is CORSMiddleware)
    app.add_middleware(cors.cls, **{**cors.kwargs, "allow_origins": config.BROWSER_ORIGINS})
    with TestClient(app) as client:
        yield client, sessions, password
    engine.dispose()


def login(client, password, username="staff@example.org"):
    return client.post("/api/login", json={"username": username, "password": password})


def test_login_budget_is_shared_across_email_case_and_expires(signin):
    client, sessions, password = signin
    for i in range(rate_limits.ACCOUNT_LIMIT):
        email = "STAFF@example.org" if i % 2 else " staff@example.org "
        assert login(client, "wrong", email).status_code == 401
    blocked = login(client, password)
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) == rate_limits.LOGIN_WINDOW
    assert blocked.headers["cache-control"] == "no-store"
    with sessions.begin() as db:
        assert all("@" not in key for key in db.scalars(select(RecoveryQuota.key)))
        db.execute(update(RecoveryQuota).values(expires_at=security.now_utc() - timedelta(seconds=1)))
    result = login(client, password)
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"


def test_success_resets_only_own_failures(signin, monkeypatch):
    client, _, password = signin
    monkeypatch.setattr(rate_limits, "ACCOUNT_LIMIT", 2)
    monkeypatch.setattr(rate_limits, "CLIENT_LIMIT", 3)
    assert login(client, "wrong").status_code == 401
    assert login(client, password).status_code == 200
    assert login(client, "wrong").status_code == 401
    assert login(client, "wrong", "other").status_code == 401
    assert login(client, password).status_code == 429


def test_limits_also_apply_to_unknown_users_and_validation_hides_password(signin):
    client, _, password = signin
    result = login(client, password, "")
    assert result.status_code == 422 and password not in result.text
    for _ in range(rate_limits.ACCOUNT_LIMIT):
        assert login(client, "wrong", "unknown").status_code == 401
    assert login(client, "wrong", "unknown").status_code == 429
    assert login(client, password).status_code == 200


def test_exact_browser_origins_only(signin):
    client, _, _ = signin
    assert config.BROWSER_ORIGINS == ["https://app.example.org", "https://staff.example.org"]
    for origin in [*config.BROWSER_ORIGINS, "https://other.example.org", "null"]:
        response = client.options("/api/login", headers={
            "Origin": origin, "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization, Content-Type",
        })
        if origin in config.BROWSER_ORIGINS:
            assert response.headers["access-control-allow-origin"] == origin
        else:
            assert "access-control-allow-origin" not in response.headers
            with pytest.raises(WebSocketDisconnect) as refused:
                with client.websocket_connect("/ws", headers={"Origin": origin}):
                    pytest.fail("Unexpected cross-origin socket")
            assert refused.value.code == 4403


def test_ws_rejects_query_string_auth_and_waits_for_valid_first_frame(signin, monkeypatch):
    client, _, password = signin
    with pytest.raises(WebSocketDisconnect) as refused:
        with client.websocket_connect("/ws?token=obsolete"):
            pytest.fail("Query-string authentication should be disabled")
    assert refused.value.code == 4401
    with client.websocket_connect("/ws") as ws:
        ws.send_bytes(b"invalid")
        assert ws.receive()["code"] == 4401
    token = login(client, password).json()["token"]
    with client.websocket_connect("/ws", headers={"Origin": "https://app.example.org"}) as ws:
        ws.send_text(token)
        assert ws.receive_json()["type"] == "tables"
        assert ws.receive_json()["type"] == "alerts"
    monkeypatch.setattr(main, "WS_AUTH_TIMEOUT", 0.05)
    with client.websocket_connect("/ws") as ws:
        assert ws.receive()["code"] == 4408


@pytest.mark.parametrize("kind", ["ingest", "agent"])
def test_no_key_rotation_is_needed_for_existing_installations(signin, kind):
    _, sessions, _ = signin
    legacy = secrets.token_urlsafe(32)
    other = "agent" if kind == "ingest" else "ingest"
    new, tag = new_connection_key(other)
    with sessions.begin() as db:
        restaurant = db.get(Restaurant, 1)
        setattr(restaurant, kind + "_hash", hashlib.sha256(legacy.encode()).hexdigest())
        setattr(restaurant, other + "_hash", tag)
        db.flush()
        assert new != tag and len(tag) == 64
        assert connection_owner(db, legacy, kind) == 1
        assert connection_owner(db, new, other) == 1
        assert connection_owner(db, new, kind) is None
        assert connection_owner(db, legacy, other) is None
        assert connection_owner(db, tag, other) is None
        assert not db.dirty


def test_invalid_device_tokens_are_rejected_before_lookup():
    # The last two bits of a 32-byte token's last base64 digit must be zero.
    for invalid in ("A" * 42 + "B", "A" * 42 + "=", "+" * 43, "é" * 43,
                    "A" * 42, "A" * 44, "!" * 43):
        for prefix in ("", "ts_agent_"):
            assert connection_owner(None, prefix + invalid, "agent") is None


def test_mailbox_accepts_one_address_and_plus_aliases():
    assert valid_mailbox("staff+weekend@example.co.in")
    for invalid in ("user", "a@b", "a@@example.org", "a@b..org", "a..b@example.org",
                    "a@example.org\nother@example.org", "staff@example.org,other@example.org"):
        assert not valid_mailbox(invalid)
