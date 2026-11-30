import importlib
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/auth.db"
os.environ["AUTH_ENABLED"] = "true"
os.environ["INGEST_API_KEY"] = "k123"
os.environ["ALERT_CHECK_SECONDS"] = "3600"


def test_auth_roles_and_ingest_key():
    # Reload the complete dependency chain so every module uses the same
    # temporary database engine, SQLAlchemy Base, and mapped model classes.
    from app import config
    importlib.reload(config)

    from app import db
    importlib.reload(db)

    from app import models
    importlib.reload(models)

    from app import live
    importlib.reload(live)

    from app import alerts
    importlib.reload(alerts)

    from app import analytics
    importlib.reload(analytics)

    from app import security
    importlib.reload(security)

    import app.main as main
    importlib.reload(main)

    from fastapi.testclient import TestClient

    with TestClient(main.app) as c:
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

        ev = {"table_id": "T01", "state": "OCCUPIED", "people_count": 1}
        assert c.post("/api/events", json=ev).status_code == 401
        assert c.post(
            "/api/events",
            json=ev,
            headers={"X-API-Key": "k123"},
        ).status_code == 200

        try:
            with c.websocket_connect("/ws"):
                assert False, "ws should be refused"
        except Exception:
            pass

        with c.websocket_connect(f"/ws?token={m['token']}") as ws:
            assert ws.receive_json()["type"] == "tables"
