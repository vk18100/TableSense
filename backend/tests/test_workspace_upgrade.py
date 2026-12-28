"""Check an existing single-restaurant installation can be upgraded and restarted."""
import json
import sqlite3

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session


def test_legacy_restaurant_survives_restart(tmp_path):
    from app.camera_routes import Camera
    from app.models import CleaningAssignment, Event, PushSub, Restaurant, Setting, User, Visit
    from app.tenancy import bootstrap_restaurant, initialize_schema

    path = tmp_path / "original.db"
    mapping = {"frame_size": [640, 480], "zones": {"T01": [[0, 0], [0, 1], [1, 1]]}}
    with sqlite3.connect(path) as conn:
        conn.executescript("""
            CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT, role TEXT);
            INSERT INTO users VALUES (11, 'manager', 'existing-hash', 'manager'), (12, 'waiter', 'other-hash', 'waiter');
            CREATE TABLE events (id INTEGER PRIMARY KEY, table_id TEXT);
            INSERT INTO events VALUES (1, 'T01');
            CREATE TABLE visits (id INTEGER PRIMARY KEY, table_id TEXT);
            INSERT INTO visits VALUES (1, 'T01');
            CREATE TABLE push_subscriptions (id INTEGER PRIMARY KEY, endpoint TEXT);
            INSERT INTO push_subscriptions VALUES (1, 'test');
            CREATE TABLE settings (key TEXT PRIMARY KEY, value FLOAT);
            INSERT INTO settings VALUES ('tables_per_waiter', 3);
            CREATE TABLE cleaning_assignments (table_id TEXT PRIMARY KEY, waiter_username TEXT, assigned_at DATETIME);
            INSERT INTO cleaning_assignments VALUES ('T01', 'waiter', CURRENT_TIMESTAMP);
            CREATE TABLE camera_profiles (id TEXT PRIMARY KEY, name TEXT, source TEXT UNIQUE, kind TEXT, mapping JSON);
        """)
        conn.execute("INSERT INTO camera_profiles VALUES ('123','Dining','front','rtsp',?)", (json.dumps(mapping),))

    engine = create_engine("sqlite:///" + path.as_posix())
    for expected in (3, 7):
        initialize_schema(engine)
        with Session(engine) as db:
            bootstrap_restaurant(db)
            assert db.get(User, 11).is_owner and db.get(User, 11).password_hash == "existing-hash"
            assert not db.get(User, 12).is_owner and db.get(User, 12).restaurant_id == 1
            assert db.scalar(select(Restaurant.id)) == 1
            assert db.scalar(select(Event.restaurant_id)) == db.scalar(select(Visit.restaurant_id)) == 1
            assert db.scalar(select(PushSub.user_id)) is None
            assert db.get(Camera, "123").mapping == mapping
            assert db.get(CleaningAssignment, (1, "T01")).waiter_username == "waiter"
            setting = db.get(Setting, (1, "tables_per_waiter"))
            assert setting.value == expected
            setting.value = 7
            db.commit()
    engine.dispose()
