"""Shared, database-backed limits for sign-in and email verification."""
import hmac
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import delete, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from . import config
from .account_models import RecoveryQuota
from .security import now_utc

LOGIN_WINDOW = 300
ACCOUNT_LIMIT = 5
CLIENT_LIMIT = 60


def take_slot(db: Session, key: str, limit: int, seconds: int) -> bool:
    """Reserve one slot atomically across app workers on either supported database."""
    now = now_utc()
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else postgres_insert
    db.execute(delete(RecoveryQuota).where(RecoveryQuota.key == key, RecoveryQuota.expires_at <= now))
    statement = insert(RecoveryQuota).values(key=key, count=1, expires_at=now + timedelta(seconds=seconds))
    reserve = statement.on_conflict_do_update(
        index_elements=[RecoveryQuota.key], set_={"count": RecoveryQuota.count + 1},
        where=RecoveryQuota.count < limit,
    )
    # INSERT rowcount can be unknown. Only a successful reservation returns a row.
    return db.scalar(reserve.returning(RecoveryQuota.count)) is not None


def _login_key(kind: str, value: str) -> str:
    data = f"login:{kind}:{value}".encode()
    return hmac.digest(config.JWT_SECRET.encode(), data, "sha256").hex()


def clear_account_limit(db: Session, username: str):
    key = _login_key("account", username.strip().casefold())
    db.execute(delete(RecoveryQuota).where(RecoveryQuota.key == key))


def reserve_login(db: Session, username: str, client: str) -> str:
    """Reserve before checking credentials so concurrent workers share one budget."""
    client_key = _login_key("client", client)
    account_key = _login_key("account", username.strip().casefold())
    db.execute(delete(RecoveryQuota).where(RecoveryQuota.expires_at <= now_utc()))
    if not take_slot(db, client_key, CLIENT_LIMIT, LOGIN_WINDOW) or not take_slot(
        db, account_key, ACCOUNT_LIMIT, LOGIN_WINDOW
    ):
        db.rollback()
        raise HTTPException(
            429, "Too many sign-in attempts. Retry in five minutes.",
            headers={"Retry-After": str(LOGIN_WINDOW), "Cache-Control": "no-store"},
        )
    db.commit()
    return client_key


def login_succeeded(db: Session, username: str, client_key: str):
    # Do not erase another account's failures on a shared restaurant network.
    db.execute(update(RecoveryQuota).where(
        RecoveryQuota.key == client_key, RecoveryQuota.count > 0,
    ).values(count=RecoveryQuota.count - 1))
    clear_account_limit(db, username)
