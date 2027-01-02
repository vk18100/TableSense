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


def _canonical_token(encoded: str) -> bytes | None:
    """Accept only the canonical unpadded spelling produced by token_urlsafe(32)."""
    if len(encoded) != 43 or not encoded.isascii():
        return None
    try:
        data = base64.b64decode(encoded + "=", altchars=b"-_", validate=True)
    except binascii.Error:
        return None
    if len(data) != 32:
        return None
    canonical = base64.urlsafe_b64encode(data).rstrip(b"=")
    return canonical if hmac.compare_digest(canonical, encoded.encode("ascii")) else None


def connection_owner(db, key: str, kind: str):
    column = {"agent": Restaurant.agent_hash, "ingest": Restaurant.ingest_hash}[kind]
    prefix = f"ts_{kind}_"
    if len(key) == 43:
        # Read only the original fingerprints of random 256-bit device tokens.
        # Human passwords use a salted KDF in security.py.
        canonical = _canonical_token(key)
        if canonical is None:
            return None
        tag = hashlib.sha256(canonical).hexdigest()
    elif key.startswith(prefix) and _canonical_token(key[len(prefix):]) is not None:
        tag = connection_tag(key, kind)
    else:
        return None
    return db.scalar(select(Restaurant.id).where(column == tag))


def initialize_schema(engine):
    """Additive bootstrap for SQLite and PostgreSQL, before any ORM reads."""
    with engine.begin() as conn:
        metadata = inspect(conn)
        for table, additions in {
            "users": {"restaurant_id": "INTEGER NOT NULL DEFAULT 1",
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
