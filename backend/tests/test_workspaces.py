"""Exercise the real authentication dependencies, isolated from auth-disabled API tests."""
import os
import re
import secrets
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path


def test_restaurant_workspaces(tmp_path):
    backend = Path(__file__).resolve().parents[1]
    env = dict(os.environ, PYTHONPATH=str(backend) + os.pathsep + os.getenv("PYTHONPATH", ""),
               DATABASE_URL=f"sqlite:///{tmp_path / 'teams.db'}", AUTH_ENABLED="true",
               SEED_USERS="true", CAMERA_LOCAL_DEMO="0", ALLOW_RESTAURANT_SIGNUP="true",
               PASSWORD_RESET_SECRET=secrets.token_hex(32), JWT_SECRET=secrets.token_hex(32),
               EMAIL_PROVIDER="brevo", BREVO_API_KEY="fake", RESEND_API_KEY="", RESET_EMAIL_FROM="test@example.org",
               ALERT_CHECK_SECONDS="3600", MANAGER_PASSWORD=secrets.token_urlsafe(18))
    subprocess.run([sys.executable, str(Path(__file__).resolve())], env=env, cwd=backend,
                   check=True, timeout=60)


def exercise(client, mail):
    from app.alerts import alerts_for
    from app.db import SessionLocal
    from app.tenancy import bind

    def request(method, path, headers=None, data=None, status=200):
        response = client.request(method, "/api/" + path, headers=headers, json=data)
        assert response.status_code == status, (path, response.status_code, status)
        return response.json()

    def get(path, headers, status=200):
        return request("GET", path, headers, status=status)

    pw = secrets.token_urlsafe(16)

    def login(email, status=200):
        result = request("POST", "login", data={"username": email, "password": pw}, status=status)
        if status == 200:
            return {"Authorization": "Bearer " + result["token"]}

    def signup(email, name, count):
        request("POST", "restaurants/code", data={"email": email}, status=202)
        inbox, message = mail.pop()
        assert inbox == email
        code = re.search(r"\b\d{6}\b", message)[0]
        payload = dict(email=email, full_name="Test Owner", restaurant_name=name,
                       table_count=count, password=pw, code=code)
        request("POST", "restaurants/code", data={"email": email}, status=429)
        request("POST", "restaurants", data=dict(payload, code="wrong"), status=400)
        request("POST", "restaurants", data=payload, status=201)
        request("POST", "restaurants", data=payload, status=400)
        owner = login(email)
        assert get("me", owner)["is_owner"] and get("me", owner)["restaurant_name"] == name
        assert len(get("layout", owner)["tables"]) == count
        return owner

    def invite(sender, email, role):
        data = dict(email=email, role=role)
        request("POST", "team/invitations", sender, data, 202)
        inbox, message = mail.pop()
        assert inbox == email and role in message
        code = re.search(r"invitation code: (\S+)", message)[1]
        assert code not in str(get("team", sender))
        return dict(username=email, password=pw, invite_code=code)

    os.environ["ALLOW_RESTAURANT_SIGNUP"] = "false"
    request("POST", "restaurants/code", data={"email": "blocked@example.org"}, status=503)
    assert not mail
    os.environ["ALLOW_RESTAURANT_SIGNUP"] = "true"
    address = "limit@example.org"
    request("POST", "restaurants/code", data={"email": address}, status=202)
    code = re.search(r"\b\d{6}\b", mail.pop()[1])[0]
    body = dict(email=address, full_name="Test", restaurant_name="Limit", table_count=1, password=pw)
    for attempt in ["wrong"] * 5 + [code]:
        request("POST", "restaurants", data=dict(body, code=attempt), status=400)

    a = signup("owner@example.org", "North", 2)
    b = signup("second@example.org", "South", 3)
    rid = get("me", a)["restaurant_id"]
    assert rid != get("me", b)["restaurant_id"]
    request("POST", "invitations", a, status=403)
    pending = invite(a, "cancel@example.org", "waiter")
    iid = get("team", a)["invitations"][0]["id"]
    request("DELETE", "team/invitations/" + iid, b, status=404)
    request("DELETE", "team/invitations/" + iid, a)
    request("POST", "register", data=pending, status=400)
    mgr = invite(a, "lead@example.org", "manager")
    request("POST", "register", data=mgr, status=201)
    manager = login(mgr["username"])
    assert get("me", manager)["role"] == "manager" and not get("me", manager)["is_owner"]
    request("POST", "team/invitations", manager, dict(email="new@example.org", role="manager"), 403)
    request("POST", "workspace/keys/agent", manager, status=403)
    waiter = invite(manager, "staff@example.org", "waiter")
    request("POST", "register", data=dict(waiter, username="other@example.org"), status=400)
    result = request("POST", "register", data=dict(waiter, role="manager", restaurant_id=1), status=201)
    assert result["role"] == "waiter"
    request("POST", "register", data=waiter, status=400)
    w = login(waiter["username"])
    assert get("me", w)["restaurant_id"] == rid
    for path in ("team", "cameras", "analytics/hourly", "queue", "settings"):
        get(path, w, 403)
    assert get("waiters", b) == []
    assert get("waiters", manager) == [{"username": waiter["username"]}]
    request("PUT", "settings", a, {"service_due_minutes": 11})
    assert get("settings", b)["service_due_minutes"] != 11
    assert get("settings", manager)["service_due_minutes"] == 11
    floor = {"tables": [{"shape": "round", "seats": 2}] * 3}
    request("PUT", "workspace/floor", w, floor, 403)
    request("PUT", "workspace/floor", manager, floor)
    assert get("layout", a)["tables"][0]["seats"] == 2
    assert get("layout", b)["tables"][0]["seats"] == 4

    def new_key(owner, kind):
        return request("POST", "workspace/keys/" + kind, owner)["key"]

    old = new_key(a, "ingest")
    key = {"X-API-Key": new_key(a, "ingest")}
    request("POST", "heartbeat", {"X-API-Key": old}, {"queue_count": 1}, 401)
    request("POST", "heartbeat", key, {"queue_count": 7})
    start = datetime.utcnow() - timedelta(minutes=18)
    seat = dict(table_id="T01", state="OCCUPIED", people_count=2, ts=start.isoformat())
    request("POST", "events", key, dict(seat, table_id="T04"), 422)
    request("POST", "events", key, seat)
    request("POST", "events", key, dict(seat, table_id="T03"))
    request("PUT", "workspace/floor", manager, {"tables": floor["tables"][:2]}, 409)
    assert get("tables", b)["tables"][0]["state"] == "FREE"
    assert get("tables", b)["queue_count"] == 0
    assert get("tables", a)["queue_count"] == 7
    assert not get("tables", w)["tables"]
    with SessionLocal() as db:
        bind(db, rid)
        alerts_for(db).evaluate(db)
    assert get("alerts", a) and not get("alerts", b)
    assert get("alerts", w) == []
    with client.websocket_connect("/ws") as socket:
        socket.send_text(w["Authorization"][7:])
        assert socket.receive_json()["data"] == []
        assert socket.receive_json()["data"] == []
        request("POST", "tables/T01/assign", manager, {"waiter_username": waiter["username"]})
        frame = socket.receive_json()
        assert [t["table_id"] for t in frame["data"]] == ["T01"] and frame["queue_count"] == 0
    assert [t["id"] for t in get("layout", w)["tables"]] == ["T01"]
    assert [x["type"] for x in get("alerts", w)] == ["service_due"]
    request("POST", "tables/T03/served", w, status=403)
    request("POST", "tables/T01/arrived", w)
    request("POST", "tables/T01/served", w)
    request("POST", "events", key, {"table_id": "T03", "state": "FREE"})
    assert get("analytics/dining-time", a)["count"] == 1
    assert get("analytics/dining-time", b)["count"] == 0

    for owner, name in [(a, "North"), (b, "South")]:
        bearer = {"Authorization": "Bearer " + new_key(owner, "agent")}
        with client.websocket_connect("/ws/camera-agent", headers=bearer) as socket:
            socket.send_json({"sources": [{"key": "front", "label": "Front", "kind": "rtsp"}],
                              "can_publish": True})
            assert socket.receive_json()["mode"] == "stop"
            camera = request("POST", "cameras", owner, {"source": "front", "name": name}, 201)
            assert [c["name"] for c in get("cameras", owner)["cameras"]] == [name]
            request("DELETE", "cameras/" + camera["id"], b if owner == a else a, status=404)
            new_key(owner, "agent")
            assert socket.receive()["type"] == "websocket.close"
    from app.models import PushSub
    from sqlalchemy import select
    request("POST", "push/subscribe", w, {"subscription": {"endpoint": "https://example.org/push"}})
    with SessionLocal() as db:
        assert db.scalar(select(PushSub.restaurant_id)) == rid
    member_path = "team/members/" + str(get("me", w)["user_id"])
    request("DELETE", member_path, b, status=404)
    request("DELETE", "team/members/" + str(get("me", a)["user_id"]), manager, status=403)
    request("DELETE", member_path, manager)
    with SessionLocal() as db:
        assert db.scalar(select(PushSub)) is None
    get("tables", w, 401)
    login(waiter["username"], 401)
    assert get("tables", a)["tables"][0]["assigned_waiter"] is None
    request("DELETE", "team/members/" + str(get("me", manager)["user_id"]), a)
    get("team", manager, 401)
    assert len(get("team", a)["members"]) == 1


if __name__ == "__main__":
    import httpx
    from fastapi.testclient import TestClient
    from app import recovery_mail
    from app.main import app

    outbox = []

    def capture_email(url, *, headers, json, **kwargs):
        assert url == "https://api.brevo.com/v3/smtp/email"
        assert headers == {"api-key": "fake"}
        assert len(json["to"]) == 1
        outbox.append((json["to"][0]["email"], json["textContent"]))
        return httpx.Response(201)

    recovery_mail.httpx.post = capture_email
    with TestClient(app) as c:
        exercise(c, outbox)
