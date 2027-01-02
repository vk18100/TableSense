"""Restaurant scoping for authenticated requests, camera agents and existing data."""
import base64
import binascii
import hashlib
import hmac
import secrets

from sqlalchemy import inspect, select, text

from .db import Base
from .models import Restaurant, User

LEGACY = 1


def bind(db, restaurant_id: int):
    if not isinstance(restaurant_id, int) or restaurant_id < 1:
        raise RuntimeError("Invalid restaurant")
    current = db.info.get("restaurant_id")
    if current is not None and current != restaurant_id:
        raise RuntimeError("Cannot switch a database session to another restaurant")
    db.info["restaurant_id"] = restaurant_id


def scope(db) -> int:
    # Standalone import scripts use the original floor. HTTP sessions start unbound.
    rid = db.info.get("restaurant_id", LEGACY)
    if rid is None:
        raise RuntimeError("Restaurant required")
    return rid


def connection_tag(key: str, kind: str) -> str:
    """Verify a random 256-bit connection key against a purpose-specific HMAC."""
    return hmac.digest(key.encode(), f"tablesense:{kind}:v2".encode(), "sha256").hex()


def new_connection_key(kind: str) -> tuple[str, str]:
    key = f"ts_{kind}_" + secrets.token_urlsafe(32)
    return key, connection_tag(key, kind)


def _is_device_token(encoded: str) -> bool:
    """Accept only the canonical unpadded spelling produced by token_urlsafe(32)."""
    if len(encoded) != 43 or not encoded.isascii():
        return False
    try:
        data = base64.b64decode(encoded + "=", altchars=b"-_", validate=True)
    except binascii.Error:
        return False
    if len(data) != 32:
        return False
    canonical = base64.urlsafe_b64encode(data).rstrip(b"=")
    return hmac.compare_digest(canonical, encoded.encode("ascii"))


def connection_owner(db, key: str, kind: str):
    column = {"agent": Restaurant.agent_hash, "ingest": Restaurant.ingest_hash}[kind]
    prefix = f"ts_{kind}_"
    if len(key) == len(prefix) + 43 and key.startswith(prefix) and _is_device_token(key[len(prefix):]):
        tag = connection_tag(key, kind)
    elif _is_device_token(key):
        # Read-only compatibility for previously issued token_urlsafe(32) keys.
        tag = hashlib.sha256(key.encode()).hexdigest()
    else:
        return None
    return db.scalar(select(Restaurant.id).where(column == tag, Restaurant.platform_suspended.is_(False)))


def initialize_schema(engine):
    """Additive bootstrap for SQLite and PostgreSQL, before any ORM reads."""
    with engine.begin() as conn:
        metadata = inspect(conn)
        for table, additions in {
            "restaurants": {"platform_suspended": "BOOLEAN NOT NULL DEFAULT FALSE"},
            "users": {"platform_suspended": "BOOLEAN NOT NULL DEFAULT FALSE",
                      "restaurant_id": "INTEGER NOT NULL DEFAULT 1",
                      "is_owner": "BOOLEAN NOT NULL DEFAULT FALSE",
                      "disabled": "BOOLEAN NOT NULL DEFAULT FALSE"},
            "events": {"restaurant_id": "INTEGER NOT NULL DEFAULT 1"},
            "visits": {"restaurant_id": "INTEGER NOT NULL DEFAULT 1"},
            "push_subscriptions": {"restaurant_id": "INTEGER NOT NULL DEFAULT 1", "user_id": "INTEGER",
                                   "session_id": "VARCHAR(64)"},
        }.items():
            if not metadata.has_table(table):
                continue
            existing = {c["name"] for c in metadata.get_columns(table)}
            for key, definition in additions.items():
                if key not in existing:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {key} {definition}"))
        Base.metadata.create_all(conn)
        for table in ("visits", "events"):
            conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table}_restaurant_table ON {table} (restaurant_id, table_id)"))


def bootstrap_restaurant(db):
    if db.get(Restaurant, LEGACY):
        return
    restaurant = Restaurant(id=LEGACY, name="Restaurant workspace")
    db.add(restaurant)
    db.flush()
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT setval(pg_get_serial_sequence('restaurants', 'id'), "
                        "(SELECT max(id) FROM restaurants))"))
    # Copy the three tables with formerly global unique keys. Keep the originals for backup.
    metadata = inspect(db.connection())
    for source, target, columns in [
        ("settings", "restaurant_settings", "key, value"),
        ("cleaning_assignments", "restaurant_cleaning", "table_id, waiter_username, assigned_at"),
        ("camera_profiles", "restaurant_cameras", "id, name, source, kind, mapping"),
    ]:
        if metadata.has_table(source):
            db.execute(text(f"INSERT INTO {target} (restaurant_id, {columns}) SELECT 1, {columns} FROM {source}"))
    owner = db.scalar(select(User).filter_by(restaurant_id=LEGACY, role="manager", disabled=False)
                      .order_by((User.username == "manager").desc(), User.id).limit(1))
    if owner:
        owner.is_owner = True
    db.commit()
