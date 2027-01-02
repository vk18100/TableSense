import hashlib
import re
import secrets
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from . import config, recovery_mail
from .db import get_db
from .tenancy import LEGACY, scope
from .models import PushSub, Restaurant, User
from .account_models import AccountProfile, AccountActivity, AccountSession, StaffInvitation
from .security import current_user, hash_password, verify_password, now_utc, record_activity

router = APIRouter(prefix="/api")

class ProfileBody(BaseModel):
    full_name: str = Field(max_length=100)
    email: str = Field(max_length=254)
    phone: str = Field(max_length=25)

class RegisterBody(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=128)
    invite_code: str = Field(min_length=1, max_length=200)

class PasswordBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=128)


def enabled():
    if not config.AUTH_ENABLED:
        raise HTTPException(403, "Authentication must be enabled")


def account(identity=Depends(current_user), db=Depends(get_db)):
    enabled()
    user = db.scalar(select(User).filter_by(id=identity["user_id"], restaurant_id=scope(db), disabled=False))
    if not user:
        raise HTTPException(404, "Account not found")
    return user


def device(request):
    return request.headers.get("user-agent", "")[:300]


def iso(value):
    return value.isoformat() + "Z"


def digest(code):
    return hashlib.sha256(code.encode()).hexdigest()


def profile_json(user, row):
    return {"username": user.username, "role": user.role,
            **{key: getattr(row, key) if row else "" for key in ("full_name", "email", "phone")}}


@router.get("/profile")
def profile(user=Depends(account), db=Depends(get_db)):
    return profile_json(user, db.get(AccountProfile, user.id))


@router.put("/profile")
def save_profile(body: ProfileBody, request: Request, user=Depends(account), db=Depends(get_db)):
    fields = {key: value.strip() for key, value in body.model_dump().items()}
    if fields["email"] and not recovery_mail.valid_mailbox(fields["email"]):
        raise HTTPException(422, "Invalid contact email")
    if fields["phone"] and not re.fullmatch(r"[+0-9() -]{7,25}", fields["phone"]):
        raise HTTPException(422, "Invalid phone number")
    row = db.get(AccountProfile, user.id)
    if row is None:
        row = AccountProfile(user_id=user.id)
        db.add(row)
    for key, value in fields.items():
        setattr(row, key, value)
    record_activity(db, user.id, "PROFILE_UPDATED", device(request))
    db.commit()
    return profile_json(user, row)


@router.get("/account/activity")
def activity(user=Depends(account), db=Depends(get_db)):
    rows = db.scalars(select(AccountActivity).where(AccountActivity.user_id == user.id)
                      .order_by(AccountActivity.created_at.desc(), AccountActivity.id.desc()).limit(100))
    return [{"id": row.id, "action": row.action, "device": row.device, "created_at": iso(row.created_at)} for row in rows]


@router.get("/account/sessions")
def sessions(user=Depends(account), identity=Depends(current_user), db=Depends(get_db)):
    rows = db.scalars(select(AccountSession).where(AccountSession.user_id == user.id,
                      AccountSession.revoked_at.is_(None), AccountSession.expires_at > now_utc())
                      .order_by(AccountSession.created_at.desc()))
    return [{"id": row.id, "device": row.device, "created_at": iso(row.created_at),
             "expires_at": iso(row.expires_at), "current": row.id == identity["session_id"]} for row in rows]


def revoke_all(db, user_id):
    db.execute(delete(PushSub).filter_by(user_id=user_id))
    db.execute(update(AccountSession).where(AccountSession.user_id == user_id,
               AccountSession.revoked_at.is_(None)).values(revoked_at=now_utc()))


@router.post("/account/password")
def password(body: PasswordBody, request: Request, user=Depends(account), db=Depends(get_db)):
    old = user.password_hash
    if not verify_password(body.current_password, old):
        raise HTTPException(400, "Current password is incorrect")
    if verify_password(body.new_password, old):
        raise HTTPException(400, "Choose a different password")
    result = db.execute(update(User).where(User.id == user.id, User.password_hash == old)
                        .values(password_hash=hash_password(body.new_password)))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Password changed elsewhere")
    revoke_all(db, user.id)
    record_activity(db, user.id, "PASSWORD_CHANGED", device(request))
    db.commit()
    return {"ok": True}


@router.post("/account/sessions/revoke-all")
def signout_all(request: Request, user=Depends(account), db=Depends(get_db)):
    revoke_all(db, user.id)
    record_activity(db, user.id, "ALL_SESSIONS_REVOKED", device(request))
    db.commit()
    return {"ok": True}


@router.delete("/account/sessions/{sid}")
def signout_session(sid: str, request: Request, user=Depends(account), identity=Depends(current_user), db=Depends(get_db)):
    row = db.get(AccountSession, sid)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Session not found")
    if sid == identity["session_id"]:
        raise HTTPException(400, "Use Sign out for your current session")
    if row.revoked_at is None:
        row.revoked_at = now_utc()
        db.execute(delete(PushSub).filter_by(session_id=row.id))
        record_activity(db, user.id, "SESSION_REVOKED", device(request))
        db.commit()
    return {"ok": True}


@router.post("/logout")
def logout(request: Request, user=Depends(account), identity=Depends(current_user), db=Depends(get_db)):
    row = db.get(AccountSession, identity["session_id"])
    if row and row.revoked_at is None:
        row.revoked_at = now_utc()
        db.execute(delete(PushSub).filter_by(session_id=row.id))
        record_activity(db, user.id, "LOGOUT", device(request))
        db.commit()
    return {"ok": True}


@router.post("/invitations")
def invitation(request: Request, user=Depends(account), db=Depends(get_db)):
    if user.role != "manager":
        raise HTTPException(403, "Manager access required")
    if scope(db) != LEGACY or recovery_mail.configured():
        raise HTTPException(403, "Use an email invitation from Team Management.")
    code = secrets.token_urlsafe(32)
    expiry = now_utc() + timedelta(hours=24)
    db.add(StaffInvitation(code_hash=digest(code), created_by=user.id, expires_at=expiry))
    record_activity(db, user.id, "INVITATION_CREATED", device(request))
    db.commit()
    return {"invite_code": code, "expires_at": iso(expiry)}


@router.post("/register", status_code=201)
def register(body: RegisterBody, request: Request, db=Depends(get_db)):
    enabled()
    email = body.username.strip().lower()
    if not recovery_mail.valid_mailbox(email):
        raise HTTPException(422, "Invalid email")
    if recovery_mail.configured() or len(body.invite_code.strip()) == 24:
        from .workspaces import accept_invite
        return accept_invite(db, email, body.password, body.invite_code.strip(), request)
    if db.scalar(select(User).where(User.username == email)):
        raise HTTPException(409, "Account already exists")
    now = now_utc()
    workspace = db.get(Restaurant, LEGACY)
    if workspace and workspace.platform_suspended:
        raise HTTPException(400, "This invitation is no longer active.")
    legacy_managers = select(User.id).filter_by(restaurant_id=LEGACY, role="manager",
                                                disabled=False, platform_suspended=False)
    result = db.execute(update(StaffInvitation).where(StaffInvitation.created_by.in_(legacy_managers),
                        StaffInvitation.code_hash == digest(body.invite_code.strip()),
                        StaffInvitation.used_at.is_(None), StaffInvitation.expires_at > now).values(used_at=now))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(400, "Invalid, expired or used invitation")
    try:
        user = User(username=email, password_hash=hash_password(body.password), role="waiter")
        db.add(user)
        db.flush()
        db.add(AccountProfile(user_id=user.id, email=email, full_name="", phone=""))
        record_activity(db, user.id, "ACCOUNT_CREATED", device(request))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Account already exists")
    return {"ok": True, "username": email, "role": "waiter"}
