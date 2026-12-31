"""Email OTP -> short-lived reset ticket -> password change."""
import hmac
import secrets
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from . import config, recovery_mail
from .account_models import PasswordReset, RecoveryQuota
from .accounts import device, revoke_all
from .db import SessionLocal, get_db
from .models import User
from .security import hash_password, now_utc, record_activity, verify_password

CODE_MINUTES = 10
TICKET_MINUTES = 5
RESEND_SECONDS = 60
MAX_ATTEMPTS = 5
INVALID_CODE = "That code is incorrect or expired. Check your latest email or request a new code."
INVALID_TICKET = "This reset has expired. Please request a new code."


class RecoveryRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)


class CodeRequest(RecoveryRequest):
    code: SecretStr


class NewPassword(RecoveryRequest):
    ticket: SecretStr
    new_password: SecretStr


def digest(*parts: str) -> str:
    return hmac.digest(config.PASSWORD_RESET_SECRET.encode(), "\0".join(parts).encode(), "sha256").hex()


def recipient(user: User) -> str:
    # Contact emails in /profile are editable and unverified.
    if user.username == user.role == "manager":
        address = config.MANAGER_RECOVERY_EMAIL
    elif user.username == user.role == "waiter":
        address = config.WAITER_RECOVERY_EMAIL
    else:
        address = user.username
    return address if recovery_mail.MAILBOX.fullmatch(address) else ""


def proof(user: User, nonce: str, purpose: str, value: str) -> str:
    # A password or recovery mailbox change invalidates outstanding proofs.
    return digest(purpose, str(user.id), user.password_hash, recipient(user), nonce, value)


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


def guard(request: Request, response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    if not recovery_mail.configured():
        raise HTTPException(503, "Email recovery is not configured.")
    ip = request.client.host if request.client else "unknown"
    now = now_utc()
    db.execute(delete(RecoveryQuota).where(RecoveryQuota.expires_at <= now))
    db.execute(delete(PasswordReset).where(PasswordReset.expires_at <= now))
    action = request.scope["route"].path
    limit = 10 if action.endswith("/forgot-password") else 50
    if not take_slot(db, digest("client", action, ip), limit, 900):
        raise HTTPException(429, "Too many attempts. Try again in 15 minutes.")
    db.commit()


class RecoveryRoute(APIRoute):
    """Do not echo a malformed password, ticket or code in a validation error."""
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                return await handler(request)
            except RequestValidationError:
                raise HTTPException(422, "Check the submitted fields.") from None

        return handle


router = APIRouter(prefix="/api/auth", dependencies=[Depends(guard)], route_class=RecoveryRoute)


def lookup(db: Session, username: str) -> User | None:
    return db.scalar(select(User).where(User.username == username.strip().lower(), User.disabled.is_(False)))


def issue_code(username: str):
    # Do both the account lookup and the email call after the public response.
    with SessionLocal() as db:
        user = lookup(db, username)
        if not user or not (address := recipient(user)):
            return
        if not take_slot(db, digest("resend", str(user.id)), 1, RESEND_SECONDS):
            return
        if not take_slot(db, digest("hour", str(user.id)), 5, 3600):
            return
        code = f"{secrets.randbelow(1_000_000):06d}"
        nonce = secrets.token_hex(16)
        db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
        db.add(PasswordReset(
            user_id=user.id, nonce=nonce, code_digest=proof(user, nonce, "otp", code),
            attempts_left=MAX_ATTEMPTS, expires_at=now_utc() + timedelta(minutes=CODE_MINUTES),
        ))
        db.commit()

    recovery_mail.send_email(
        address, "Your TableSense password reset code",
        f"Your one-time code is {code}. It expires in {CODE_MINUTES} minutes.\n\n"
        "Enter it only in TableSense. Never share it with anyone. "
        "If you did not request a password reset, ignore this email.",
    )


@router.post("/forgot-password", status_code=202)
def request_reset(body: RecoveryRequest, tasks: BackgroundTasks):
    tasks.add_task(issue_code, body.username)
    return {"accepted": True, "resend_seconds": RESEND_SECONDS, "expires_in": CODE_MINUTES * 60}


@router.post("/verify-otp")
def verify_code(body: CodeRequest, db: Session = Depends(get_db)):
    code = body.code.get_secret_value()
    if len(code) != 6 or not code.isascii() or not code.isdigit():
        raise HTTPException(400, INVALID_CODE)
    user = lookup(db, body.username)
    if not user:
        raise HTTPException(400, INVALID_CODE)

    # The conditional write serializes attempts and prevents duplicate exchanges.
    row = db.scalar(update(PasswordReset).where(
        PasswordReset.user_id == user.id, PasswordReset.expires_at > now_utc(),
        PasswordReset.code_digest.is_not(None), PasswordReset.attempts_left > 0,
    ).values(attempts_left=PasswordReset.attempts_left - 1).returning(PasswordReset))
    if not row or not hmac.compare_digest(row.code_digest, proof(user, row.nonce, "otp", code)):
        db.commit()
        raise HTTPException(400, INVALID_CODE)
    ticket = secrets.token_urlsafe(32)
    row.code_digest = None
    row.ticket_digest = proof(user, row.nonce, "ticket", ticket)
    row.expires_at = now_utc() + timedelta(minutes=TICKET_MINUTES)
    db.commit()
    return {"ticket": ticket, "expires_in": TICKET_MINUTES * 60}


@router.post("/reset-password")
def reset_password(body: NewPassword, request: Request, tasks: BackgroundTasks,
                   db: Session = Depends(get_db)):
    new_password = body.new_password.get_secret_value()
    ticket = body.ticket.get_secret_value()
    if not 8 <= len(new_password) <= 128 or not new_password.strip():
        raise HTTPException(422, "Use 8–128 characters for your new password.")
    user = lookup(db, body.username)
    row = db.get(PasswordReset, user.id) if user else None
    if not row or not row.ticket_digest or len(ticket) != 43 or row.expires_at <= now_utc():
        raise HTTPException(400, INVALID_TICKET)
    expected = proof(user, row.nonce, "ticket", ticket)
    if not hmac.compare_digest(expected, row.ticket_digest):
        raise HTTPException(400, INVALID_TICKET)
    if verify_password(new_password, user.password_hash):
        raise HTTPException(422, "Choose a password different from your previous one.")

    password_hash = hash_password(new_password)
    claimed = db.execute(delete(PasswordReset).where(
        PasswordReset.user_id == user.id, PasswordReset.ticket_digest == expected,
        PasswordReset.expires_at > now_utc(),
    ))
    if claimed.rowcount != 1:
        raise HTTPException(400, INVALID_TICKET)
    changed = db.execute(update(User).where(
        User.id == user.id, User.password_hash == user.password_hash,
    ).values(password_hash=password_hash))
    if changed.rowcount != 1:
        raise HTTPException(400, INVALID_TICKET)
    revoke_all(db, user.id)
    record_activity(db, user.id, "PASSWORD_RESET", device(request))
    db.commit()
    tasks.add_task(
        recovery_mail.send_email, recipient(user), "Your TableSense password was changed",
        "Your password was reset and existing sessions have been signed out. "
        "If this wasn’t you, contact your restaurant administrator immediately.",
    )
    return {"ok": True}
