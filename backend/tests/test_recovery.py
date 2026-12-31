"""Exercise password recovery using an isolated database and an in-memory outbox."""
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import sessionmaker

from app import config, recovery, recovery_mail, security
from app.account_models import AccountActivity, AccountProfile, AccountSession, PasswordReset, RecoveryQuota
from app.db import Base, get_db
from app.models import User

REQUEST = "/api/auth/forgot-password"
VERIFY = "/api/auth/verify-otp"
RESET = "/api/auth/reset-password"
EMAIL = "staff@example.org"


@pytest.fixture
def station(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/reset.db", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(recovery, "SessionLocal", sessions)
    monkeypatch.setattr(security, "SessionLocal", sessions)
    monkeypatch.delenv("CAMERA_LOCAL_DEMO", raising=False)
    for key, value in dict(
        AUTH_ENABLED=True, JWT_SECRET=secrets.token_hex(32),
        PASSWORD_RESET_SECRET=secrets.token_hex(32), EMAIL_PROVIDER="resend", RESEND_API_KEY="test-only",
        RESET_EMAIL_FROM="team@example.org", MANAGER_RECOVERY_EMAIL="owner@example.org",
        WAITER_RECOVERY_EMAIL="",
    ).items():
        monkeypatch.setattr(config, key, value)
    with sessions() as db:
        for i, username in enumerate([EMAIL, "manager", "waiter"], start=1):
            db.add(User(id=i, username=username, role="manager" if i == 2 else "waiter",
                        password_hash=security.hash_password("current-password")))
        db.flush()
        db.add(AccountProfile(user_id=2, email="other@example.org"))
        db.commit()

    def database():
        with sessions() as db:
            yield db

    outbox = []
    monkeypatch.setattr(recovery_mail, "send_email", lambda *args: outbox.append(args))
    app = FastAPI()
    app.include_router(recovery.router)
    app.dependency_overrides[get_db] = database
    with TestClient(app) as client:
        yield client, sessions, outbox
    engine.dispose()


def request_code(client, outbox, username=EMAIL):
    response = client.post(REQUEST, json={"username": username})
    assert response.status_code == 202
    assert response.headers["cache-control"] == "no-store"
    code = re.search(r"\b\d{6}\b", outbox[-1][2]).group()
    assert code not in response.text
    return code


def verify(client, code, username=EMAIL):
    return client.post(VERIFY, json={"username": username, "code": code})


def reset(client, ticket, password="a-new-password", username=EMAIL):
    return client.post(RESET, json={"username": username, "ticket": ticket, "new_password": password})


def test_recovery_revokes_all_sessions_and_requires_fresh_login(station):
    client, sessions, outbox = station
    tokens = [security.make_token(EMAIL, "waiter") for _ in range(2)]
    other = security.make_token("manager", "manager")
    code = request_code(client, outbox, " STAFF@EXAMPLE.ORG ")
    assert outbox[-1][0] == EMAIL
    with sessions() as db:
        assert len(db.get(PasswordReset, 1).code_digest) == 64
    assert verify(client, code, "manager").status_code == 400
    response = verify(client, code)
    assert response.headers["cache-control"] == "no-store"
    ticket = response.json()["ticket"]
    assert verify(client, code).status_code == 400
    with sessions() as db:
        row = db.get(PasswordReset, 1)
        assert row.code_digest is None and row.ticket_digest != ticket
    assert reset(client, ticket, username="manager").status_code == 400
    assert reset(client, ticket, "short").status_code == 422
    assert reset(client, ticket, "current-password").status_code == 422
    assert reset(client, ticket).json() == {"ok": True}
    assert reset(client, ticket).status_code == 400
    assert len(outbox) == 2 and "changed" in outbox[-1][1]
    assert all(security.decode_token(t) is None for t in tokens)
    assert security.decode_token(other)["role"] == "manager"
    with sessions() as db:
        user = db.get(User, 1)
        assert security.verify_password("a-new-password", user.password_hash)
        assert not security.verify_password("current-password", user.password_hash)
        assert db.get(PasswordReset, 1) is None
        assert all(s.revoked_at for s in db.scalars(select(AccountSession).filter_by(user_id=1)))
        assert db.scalar(select(AccountActivity).filter_by(action="PASSWORD_RESET")).user_id == 1


def test_resend_and_private_recipients(station, monkeypatch):
    client, sessions, outbox = station
    monkeypatch.setattr(recovery.secrets, "randbelow", lambda n: len(outbox) + 1)
    responses = [client.post(REQUEST, json={"username": name}) for name in
                 ["manager", "unknown", "waiter", "manager", "other@example.org"]]
    assert all(r.status_code == 202 and r.json() == responses[0].json() for r in responses)
    assert [message[0] for message in outbox] == ["owner@example.org"]
    with sessions() as db:
        db.execute(update(RecoveryQuota).where(RecoveryQuota.key == recovery.digest("resend", "2"))
                   .values(expires_at=security.now_utc() - timedelta(seconds=1)))
        db.commit()
    new = request_code(client, outbox, "manager")
    assert new == "000002"
    assert verify(client, "000001", "manager").status_code == 400
    assert verify(client, new, "manager").status_code == 200


def test_quota_when_insert_rowcount_is_unknown(station, monkeypatch):
    _, sessions, _ = station
    # PostgreSQL with psycopg can report -1 even after a successful insert.
    monkeypatch.setattr(CursorResult, "rowcount", -1)
    with sessions() as db:
        assert recovery.take_slot(db, "test", 2, 60)
        assert recovery.take_slot(db, "test", 2, 60)
        assert not recovery.take_slot(db, "test", 2, 60)
        assert db.get(RecoveryQuota, "test").count == 2


def test_concurrent_requests_share_one_quota_slot(station):
    _, sessions, _ = station

    def reserve(_):
        with sessions.begin() as db:
            return recovery.take_slot(db, "shared", 1, 60)

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sum(pool.map(reserve, range(4))) == 1


def test_exhausted_attempts_and_throttle(station):
    client, sessions, outbox = station
    code = request_code(client, outbox)
    wrong = f"{(int(code)+1)%1_000_000:06d}"
    for _ in range(5):
        assert verify(client, wrong).status_code == 400
    assert verify(client, code).status_code == 400
    for _ in range(9):
        assert client.post(REQUEST, json={"username": EMAIL}).status_code == 202
    assert client.post(REQUEST, json={"username": "unknown"}).status_code == 429
    assert len(outbox) == 1


@pytest.mark.parametrize("step", ["code", "ticket"])
@pytest.mark.parametrize("change", ["expired", "password", "mailbox"])
def test_invalidated_proofs(station, monkeypatch, step, change):
    client, sessions, outbox = station
    code = request_code(client, outbox, "manager")
    if step == "ticket":
        ticket = verify(client, code, "manager").json()["ticket"]
    with sessions() as db:
        if change == "expired":
            db.get(PasswordReset, 2).expires_at = security.now_utc() - timedelta(seconds=1)
        elif change == "password":
            db.get(User, 2).password_hash = security.hash_password("changed-elsewhere")
        else:
            monkeypatch.setattr(config, "MANAGER_RECOVERY_EMAIL", "different@example.org")
        db.commit()
    response = verify(client, code, "manager") if step == "code" else reset(client, ticket, username="manager")
    assert response.status_code == 400


def test_simultaneous_exchanges_and_resets(station):
    client, _, outbox = station
    code = request_code(client, outbox)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: verify(client, code), range(2)))
        assert sorted(r.status_code for r in responses) == [200, 400]
        ticket = next(r.json()["ticket"] for r in responses if r.status_code == 200)
        results = list(pool.map(lambda _: reset(client, ticket), range(2)))
        assert sorted(r.status_code for r in results) == [200, 400]


def test_disabled_and_malformed_requests(station, monkeypatch):
    client, _, outbox = station
    malformed = client.post(RESET, json={"ticket": "never-return-this", "new_password": "test-value"})
    assert malformed.status_code == 422
    assert "never-return-this" not in malformed.text and "test-value" not in malformed.text
    for key, value in [("AUTH_ENABLED", False), ("PASSWORD_RESET_SECRET", ""), ("RESEND_API_KEY", "")]:
        with monkeypatch.context() as m:
            m.setattr(config, key, value)
            assert client.post(REQUEST, json={"username": EMAIL}).status_code == 503
    monkeypatch.setenv("CAMERA_LOCAL_DEMO", "1")
    assert client.post(REQUEST, json={"username": EMAIL}).status_code == 503
    assert not outbox


@pytest.mark.parametrize("provider", ["resend", "brevo"])
def test_mail_transport_and_failure_privacy(monkeypatch, caplog, provider):
    from types import SimpleNamespace

    monkeypatch.delenv("CAMERA_LOCAL_DEMO", raising=False)
    monkeypatch.setattr(config, "AUTH_ENABLED", True)
    monkeypatch.setattr(config, "PASSWORD_RESET_SECRET", secrets.token_hex(32))
    monkeypatch.setattr(config, "RESET_EMAIL_FROM", "auth@example.org")
    monkeypatch.setattr(config, "EMAIL_PROVIDER", provider)
    monkeypatch.setattr(config, "RESEND_API_KEY", "fake-test-key")
    monkeypatch.setattr(config, "BREVO_API_KEY", "other-test-key")
    sent = []

    def post(url, **options):
        sent.append((url, options))
        return SimpleNamespace(is_success=False, status_code=403, text="private-response")

    monkeypatch.setattr(recovery_mail.httpx, "post", post)
    recovery_mail.send_email(EMAIL + ",other@example.org", "subject", "123456")
    assert not sent
    recovery_mail.send_email(EMAIL, "subject", "123456")
    (url, options), = sent
    if provider == "brevo":
        assert url == "https://api.brevo.com/v3/smtp/email"
        assert options["headers"] == {"api-key": "other-test-key"}
        assert options["json"] == {
            "sender": {"name": "TableSense", "email": "auth@example.org"},
            "to": [{"email": EMAIL}], "subject": "subject", "textContent": "123456",
        }
    else:
        assert url == "https://api.resend.com/emails"
        assert options["headers"] == {"Authorization": "Bearer fake-test-key"}
        assert options["json"] == {
            "from": "TableSense <auth@example.org>", "to": [EMAIL],
            "subject": "subject", "text": "123456",
        }
    assert not options["follow_redirects"]
    assert "403" in caplog.text
    for value in [EMAIL, "fake-test-key", "other-test-key", "123456", "private-response"]:
        assert value not in caplog.text


@pytest.mark.parametrize("provider, key", [
    ("brevo", ""), ("brevo", "  "), ("brevo", "bad\nheader"), ("unknown", "test"),
])
def test_invalid_provider_or_key_never_falls_back_to_resend(station, monkeypatch, provider, key):
    client, _, outbox = station
    monkeypatch.setattr(config, "EMAIL_PROVIDER", provider)
    monkeypatch.setattr(config, "BREVO_API_KEY", key)
    assert not recovery_mail.configured()
    assert client.post(REQUEST, json={"username": EMAIL}).status_code == 503
    assert not outbox


def test_brevo_timeout_does_not_leak_the_request(monkeypatch, caplog):
    monkeypatch.delenv("CAMERA_LOCAL_DEMO", raising=False)
    monkeypatch.setattr(config, "AUTH_ENABLED", True)
    monkeypatch.setattr(config, "PASSWORD_RESET_SECRET", secrets.token_hex(32))
    monkeypatch.setattr(config, "RESET_EMAIL_FROM", "auth@example.org")
    monkeypatch.setattr(config, "EMAIL_PROVIDER", "brevo")
    monkeypatch.setattr(config, "BREVO_API_KEY", "test-only")
    calls = []

    def timeout(url, **options):
        calls.append(url)
        raise recovery_mail.httpx.ReadTimeout("private transport detail")

    monkeypatch.setattr(recovery_mail.httpx, "post", timeout)
    recovery_mail.send_email(EMAIL, "subject", "123456")
    assert calls == ["https://api.brevo.com/v3/smtp/email"]
    assert "could not be confirmed" in caplog.text
    assert "private transport detail" not in caplog.text


def test_hourly_account_limit(station):
    client, sessions, outbox = station
    for _ in range(6):
        assert client.post(REQUEST, json={"username": EMAIL}).status_code == 202
        with sessions() as db:
            db.execute(update(RecoveryQuota).where(RecoveryQuota.key == recovery.digest("resend", "1"))
                       .values(expires_at=security.now_utc() - timedelta(seconds=1)))
            db.commit()
    assert len(outbox) == 5
