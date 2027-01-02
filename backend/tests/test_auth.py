import os
import subprocess
import sys
import textwrap


def test_auth_roles_and_ingest_key(tmp_path):
    # Run in a fresh interpreter: the rest of the test suite may already have
    # imported app modules, so in-process reloads can duplicate SQLAlchemy tables.
    script = textwrap.dedent(
        """
        from fastapi.testclient import TestClient
        from app.main import app

        with TestClient(app) as c:
            assert c.get("/api/tables").status_code == 401

            waiter_response = c.post(
                "/api/login",
                json={"username": "waiter", "password": "waiter123"},
            )
            manager_response = c.post(
                "/api/login",
                json={"username": "manager", "password": "manager123"},
            )
            assert waiter_response.status_code == 200, waiter_response.text
            assert manager_response.status_code == 200, manager_response.text

            w = waiter_response.json()
            m = manager_response.json()

            assert c.post(
                "/api/login",
                json={"username": "waiter", "password": "bad"},
            ).status_code == 401

            hw = {"Authorization": f"Bearer {w['token']}"}
            hm = {"Authorization": f"Bearer {m['token']}"}

            assert c.get("/api/tables", headers=hw).status_code == 200
            assert c.get("/api/analytics/hourly", headers=hw).status_code == 403
            assert c.get("/api/analytics/hourly", headers=hm).status_code == 200

            event = {"table_id": "T01", "state": "OCCUPIED", "people_count": 1}
            assert c.post("/api/events", json=event).status_code == 401
            ingest = c.post(
                "/api/events",
                json=event,
                headers={"X-API-Key": "k123"},
            )
            assert ingest.status_code == 200, ingest.text

            # Manager assigns a cleaning task; only that waiter may complete it.
            cleaning_event = c.post(
                "/api/events",
                json={
                    "table_id": "T02",
                    "state": "NEEDS_CLEARING",
                    "people_count": 0,
                    "dishes_detected": True,
                },
                headers={"X-API-Key": "k123"},
            )
            assert cleaning_event.status_code == 200, cleaning_event.text

            unassigned_clean = c.post(
                "/api/tables/T02/cleaned",
                headers=hw,
            )
            assert unassigned_clean.status_code == 403

            assignment = c.post(
                "/api/tables/T02/assign",
                json={"waiter_username": "waiter"},
                headers=hm,
            )
            assert assignment.status_code == 200, assignment.text

            snapshot = c.get("/api/tables", headers=hw).json()
            t02 = next(t for t in snapshot["tables"] if t["table_id"] == "T02")
            assert t02["assigned_waiter"] == "waiter"

            cleaned = c.post("/api/tables/T02/cleaned", headers=hw)
            assert cleaned.status_code == 200, cleaned.text
            # A completed task disappears from the waiter's feed.
            assert c.get("/api/tables", headers=hw).json()["tables"] == []
            snapshot = c.get("/api/tables", headers=hm).json()
            t02 = next(t for t in snapshot["tables"] if t["table_id"] == "T02")
            assert t02["state"] == "READY"
            assert t02["assigned_waiter"] is None

            with c.websocket_connect("/ws") as ws:
                ws.send_text("invalid")
                closed = ws.receive()
                assert closed["type"] == "websocket.close" and closed["code"] == 4401

            with c.websocket_connect("/ws") as ws:
                ws.send_text(m["token"])
                assert ws.receive_json()["type"] == "tables"
        """
    )

    env = os.environ.copy()
    env.update(
        {
            "DATABASE_URL": f"sqlite:///{tmp_path / 'auth.db'}",
            "AUTH_ENABLED": "true",
            "SEED_USERS": "true",
            "MANAGER_PASSWORD": "manager123",
            "WAITER_PASSWORD": "waiter123",
            "JWT_SECRET": "test-only-secret",
            "INGEST_API_KEY": "k123",
            "ALERT_CHECK_SECONDS": "3600",
        }
    )

    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=os.path.dirname(os.path.dirname(__file__)),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, (
        f"Auth integration subprocess failed.\\n"
        f"STDOUT:\\n{result.stdout}\\nSTDERR:\\n{result.stderr}"
    )
