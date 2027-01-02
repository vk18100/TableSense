"""Verified owner onboarding, email-bound invitations and restaurant administration."""
import hmac
import math
import os
import secrets
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy import DateTime, Integer, String, delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import recovery_mail
from .account_models import AccountProfile, PasswordReset, RecoveryQuota, StaffInvitation
from .accounts import device, enabled, revoke_all
from .alerts import hub, snapshot_message
from .camera_routes import Camera, station_for
from .db import Base, get_db
from .live import layout, store_for
from .models import CleaningAssignment, Restaurant, User, Visit
from .oauth_models import SocialIdentity
from .recovery import RecoveryRoute, digest, take_slot
from .security import suspended, hash_password, now_utc, record_activity, require_role
from .tenancy import new_connection_key, scope

router = APIRouter(prefix="/api", route_class=RecoveryRoute)
manager = require_role("manager")


class OwnerVerification(Base):
    __tablename__ = "owner_verifications"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    nonce: Mapped[str] = mapped_column(String(32))
    proof: Mapped[str] = mapped_column(String(64))
    remaining: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)


class Invitation(Base):
    __tablename__ = "restaurant_invitations"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    restaurant_id: Mapped[int] = mapped_column(Integer, index=True)
    sender_id: Mapped[int] = mapped_column(Integer)
    email: Mapped[str] = mapped_column(String(64))
    role: Mapped[str] = mapped_column(String(16))
    proof: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)


class Address(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=64)

    def normalized(self):
        email = self.email.strip().lower()
        if not recovery_mail.valid_mailbox(email):
            raise HTTPException(422, "Enter a valid email address.")
        return email


class Owner(Address):
    full_name: str = Field(min_length=1, max_length=100)
    restaurant_name: str = Field(min_length=1, max_length=80)
    table_count: int = Field(ge=1, le=50)
    password: SecretStr
    code: SecretStr


class Invite(Address):
    role: Literal["manager", "waiter"]


class FloorTable(BaseModel):
    shape: Literal["round", "rect"]
    seats: int = Field(ge=1, le=12)


class Floor(BaseModel):
    tables: list[FloorTable] = Field(min_length=1, max_length=50)


def make_floor(tables):
    columns = min(6, max(2, math.ceil(math.sqrt(len(tables) * 1.4))))
    w = max(600, columns * 185)
    h = max(400, math.ceil(len(tables) / columns) * 185 + 65)
    return {
        "width": w, "height": h, "door": {"x": w // 2, "y": h - 25},
        "tables": [
            {"id": f"T{i+1:02d}", "x": int((i % columns + .5) * w / columns),
             "y": 95 + 185 * (i // columns), **table.model_dump()}
            for i, table in enumerate(tables)
        ],
    }


def signup_allowed():
    return recovery_mail.configured() and os.getenv("ALLOW_RESTAURANT_SIGNUP", "true").lower() == "true"


def require_signup():
    if not signup_allowed():
        raise HTTPException(503, "Restaurant registration is unavailable.")


def limited(db, key, count, seconds):
    if not take_slot(db, key, count, seconds):
        raise HTTPException(429, "Too many requests. Please wait before trying again.")


@router.post("/restaurants/code", status_code=202)
def owner_code(body: Address, request: Request, tasks: BackgroundTasks, db: Session = Depends(get_db)):
    require_signup()
    email = body.normalized()
    now = now_utc()
    db.execute(delete(RecoveryQuota).where(RecoveryQuota.expires_at <= now))
    db.execute(delete(OwnerVerification).where(OwnerVerification.expires_at <= now))
    limited(db, digest("owner-ip", request.client.host if request.client else "unknown"), 10, 900)
    limited(db, digest("owner-minute", email), 1, 60)
    limited(db, digest("owner-hour", email), 5, 3600)
    code = f"{secrets.randbelow(1_000_000):06d}"
    nonce = secrets.token_hex(16)
    key = digest("owner", email)
    db.execute(delete(OwnerVerification).where(OwnerVerification.key == key))
    db.add(OwnerVerification(key=key, nonce=nonce, proof=digest("signup", key, nonce, code),
                             remaining=5, expires_at=now + timedelta(minutes=10)))
    db.commit()
    tasks.add_task(recovery_mail.send_email, email, "Verify your TableSense restaurant account",
                   f"Your code to create a restaurant is {code}. It expires in 10 minutes. "
                   "Do not share it. If you did not request this code, ignore this email.")
    return {"resend_seconds": 60}


@router.post("/restaurants", status_code=201)
def create_restaurant(body: Owner, request: Request, db: Session = Depends(get_db)):
    require_signup()
    email = body.normalized()
    password = body.password.get_secret_value()
    if not body.full_name.strip() or not body.restaurant_name.strip() or not body.restaurant_name.isprintable():
        raise HTTPException(422, "Enter your full name and restaurant name.")
    if not 8 <= len(password) <= 128 or not password.strip():
        raise HTTPException(422, "Use 8–128 characters for your password.")
    key = digest("owner", email)
    code = body.code.get_secret_value()
    verification = db.scalar(update(OwnerVerification).where(
        OwnerVerification.key == key, OwnerVerification.remaining > 0,
        OwnerVerification.expires_at > now_utc(),
    ).values(remaining=OwnerVerification.remaining - 1).returning(OwnerVerification))
    if not verification or len(code) != 6 or not hmac.compare_digest(
        verification.proof, digest("signup", key, verification.nonce, code)
    ):
        db.commit()
        raise HTTPException(400, "Incorrect or expired code. Check your latest email.")
    db.delete(verification)
    if db.scalar(select(User).where(User.username == email)):
        db.commit()
        raise HTTPException(409, "This email already has an account. Sign in or contact your owner.")
    floor = make_floor([FloorTable(shape="rect", seats=4) for _ in range(body.table_count)])
    restaurant = Restaurant(name=body.restaurant_name.strip(), floor=floor)
    db.add(restaurant)
    try:
        db.flush()
        user = User(restaurant_id=restaurant.id, username=email, role="manager",
                    is_owner=True, password_hash=hash_password(password))
        db.add(user)
        db.flush()
        db.add(AccountProfile(user_id=user.id, full_name=body.full_name.strip(), email=email))
        record_activity(db, user.id, "RESTAURANT_CREATED", device(request))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This account already exists.")
    return {"ok": True}


def may_manage(identity, role):
    if role == "manager" and not identity.get("is_owner"):
        raise HTTPException(403, "Only the restaurant owner can manage other managers.")


@router.get("/team")
def team(user=Depends(manager), db: Session = Depends(get_db)):
    enabled()
    members = db.scalars(select(User).filter_by(restaurant_id=scope(db), disabled=False)
                         .order_by(User.is_owner.desc(), User.username)).all()
    invites = db.scalars(select(Invitation).where(
        Invitation.restaurant_id == scope(db), Invitation.expires_at > now_utc())).all()
    return {
        "email_enabled": recovery_mail.configured(),
        "members": [dict(id=m.id, username=m.username, role=m.role, owner=m.is_owner,
                         can_remove=m.id != user["user_id"] and not m.is_owner
                         and (m.role == "waiter" or user["is_owner"])) for m in members],
        "invitations": [dict(id=i.id, email=i.email, role=i.role) for i in invites
                        if i.role == "waiter" or user["is_owner"]],
    }


@router.post("/team/invitations", status_code=202)
def invite(body: Invite, tasks: BackgroundTasks, user=Depends(manager), db: Session = Depends(get_db)):
    enabled()
    may_manage(user, body.role)
    if not recovery_mail.configured():
        raise HTTPException(503, "Email invitations are unavailable.")
    rid, email = scope(db), body.normalized()
    if db.scalar(select(User).filter_by(restaurant_id=rid, username=email, disabled=False)):
        raise HTTPException(409, "This person is already on your team.")
    limited(db, digest("team", str(rid)), 50, 3600)
    limited(db, digest("invite-minute", email), 1, 60)
    limited(db, digest("invite-hour", email), 5, 3600)
    db.execute(delete(Invitation).where(Invitation.expires_at <= now_utc()))
    db.execute(delete(Invitation).filter_by(restaurant_id=rid, email=email, role=body.role))
    code = secrets.token_urlsafe(18)
    invitation = Invitation(id=secrets.token_hex(16), restaurant_id=rid, sender_id=user["user_id"],
                            email=email, role=body.role, proof=digest("invite", email, code),
                            expires_at=now_utc() + timedelta(hours=24))
    db.add(invitation)
    record_activity(db, user["user_id"], "INVITATION_CREATED")
    db.commit()
    origin = os.getenv("APP_ORIGIN", "").rstrip("/")
    instruction = f"Open {origin}/register" if origin.startswith("https://") else "Open TableSense and select Join your team"
    tasks.add_task(recovery_mail.send_email, email, "Your TableSense team invitation",
                   f"You’ve been invited to join {user['restaurant_name']} as a {body.role}.\n\n"
                   f"{instruction}. Enter this email and invitation code: {code}\n\n"
                   "The code is private, valid once and expires in 24 hours. Ignore unexpected invitations.")
    return {"ok": True}


@router.delete("/team/invitations/{invite_id}")
def cancel_invite(invite_id: str, user=Depends(manager), db: Session = Depends(get_db)):
    enabled()
    row = db.scalar(select(Invitation).filter_by(id=invite_id, restaurant_id=scope(db)))
    if not row:
        raise HTTPException(404, "Invitation not found.")
    may_manage(user, row.role)
    db.delete(row)
    db.commit()
    return {"ok": True}


def accept_invite(db, email, password, code, request):
    """The recipient proves mailbox access. The sender controls the role and workspace."""
    if not recovery_mail.configured():
        raise HTTPException(503, "Email invitations are unavailable.")
    invitation = db.scalar(delete(Invitation).where(
        Invitation.email == email, Invitation.proof == digest("invite", email, code),
        Invitation.expires_at > now_utc(),
    ).returning(Invitation))
    if not invitation:
        raise HTTPException(400, "Invalid, expired or used invitation.")
    sender = db.get(User, invitation.sender_id)
    if (not sender or sender.disabled or suspended(db, sender) or sender.restaurant_id != invitation.restaurant_id or
            sender.role != "manager" or (invitation.role == "manager" and not sender.is_owner)):
        raise HTTPException(400, "This invitation is no longer active.")
    member = db.scalar(select(User).filter_by(username=email))
    if member:
        if not member.disabled or member.platform_suspended or member.restaurant_id != invitation.restaurant_id or member.is_owner:
            raise HTTPException(409, "This email is already registered. Sign in or contact the owner.")
        if member.role == "manager" and not sender.is_owner:
            raise HTTPException(403, "Only the owner can restore this account.")
        member.password_hash = hash_password(password)
        member.disabled = False
        member.role = invitation.role
        db.execute(delete(SocialIdentity).filter_by(user_id=member.id))
    else:
        member = User(username=email, role=invitation.role, restaurant_id=invitation.restaurant_id,
                      password_hash=hash_password(password))
        db.add(member)
    try:
        db.flush()
        if not db.get(AccountProfile, member.id):
            db.add(AccountProfile(user_id=member.id, email=email))
        record_activity(db, member.id, "TEAM_JOINED", device(request))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This account already exists.")
    return {"ok": True, "username": email, "role": member.role}


@router.delete("/team/members/{member_id}")
async def remove_member(member_id: int, user=Depends(manager), db: Session = Depends(get_db)):
    enabled()
    rid = scope(db)
    target = db.scalar(select(User).filter_by(id=member_id, restaurant_id=rid, disabled=False))
    if not target:
        raise HTTPException(404, "Team member not found.")
    if target.id == user["user_id"] or target.is_owner:
        raise HTTPException(403, "The owner and your own account cannot be removed.")
    may_manage(user, target.role)
    target.disabled = True
    revoke_all(db, member_id)
    db.execute(delete(Invitation).where(
        (Invitation.sender_id == target.id) |
        ((Invitation.restaurant_id == rid) & (Invitation.email == target.username))))
    db.execute(delete(StaffInvitation).filter_by(created_by=member_id))
    db.execute(delete(PasswordReset).filter_by(user_id=member_id))
    release_assignments(db, rid, target.username)
    record_activity(db, member_id, "TEAM_ACCESS_REMOVED")
    db.commit()
    await refresh_assignments(db, target.username)
    return {"ok": True}


def release_assignments(db, rid, username):
    db.execute(delete(CleaningAssignment).filter_by(restaurant_id=rid, waiter_username=username))
    db.execute(update(Visit).filter_by(restaurant_id=rid, assigned_waiter=username, end=None)
               .values(assigned_waiter=None, waiter_arrived_at=None))


async def refresh_assignments(db, username):
    for table in store_for(db).tables.values():
        if table["assigned_waiter"] == username:
            table.update(assigned_waiter=None, waiter_arrived_at=None)
    await hub.broadcast(db, snapshot_message(db))


@router.post("/workspace/keys/{kind}")
async def rotate_key(kind: Literal["agent", "ingest"], response: Response,
                     user=Depends(manager), db: Session = Depends(get_db)):
    enabled()
    if not user["is_owner"]:
        raise HTTPException(403, "Only the owner can replace a connection key.")
    restaurant = db.get(Restaurant, scope(db))
    raw, tag = new_connection_key(kind)
    setattr(restaurant, kind + "_hash", tag)
    record_activity(db, user["user_id"], "KEY_ROTATED_" + kind.upper())
    db.commit()
    if kind == "agent":
        station = station_for(scope(db))
        old = station.socket
        station.socket = None
        station.sources = {}
        station.can_publish = False
        station.reset()
        if old:
            try:
                await old.close(code=1008)
            except RuntimeError:
                pass
    response.headers["Cache-Control"] = "no-store"
    return {"key": raw}


@router.put("/workspace/floor")
async def save_floor(body: Floor, user=Depends(manager), db: Session = Depends(get_db)):
    enabled()
    rid = scope(db)
    before = layout(db)
    current = store_for(db)
    if station_for(rid).active:
        raise HTTPException(409, "Stop camera detection before changing the floor.")
    floor = make_floor(body.tables)
    old_ids = [t["id"] for t in before["tables"]]
    if old_ids != [f"T{i+1:02d}" for i in range(len(old_ids))]:
        raise HTTPException(409, "The current floor uses custom table IDs. Keep the existing layout.")
    removed = set(old_ids[len(body.tables):])
    if any(current.tables[t]["state"] not in ("FREE", "READY") for t in removed):
        raise HTTPException(409, "Only free tables can be removed.")
    if removed and any(removed.intersection(camera.mapping.get("zones", {}))
                       for camera in db.scalars(select(Camera).filter_by(restaurant_id=rid))):
        raise HTTPException(409, "Unmap removed tables in Cameras first.")
    if len(body.tables) == len(old_ids):
        floor = {**before, "tables": [{**old, **new.model_dump()}
                                      for old, new in zip(before["tables"], body.tables)]}
    db.get(Restaurant, rid).floor = floor
    db.commit()
    for tid in removed:
        current.tables.pop(tid, None)
    for table in floor["tables"]:
        current.tables.setdefault(table["id"], current._blank())
    await hub.broadcast(db, snapshot_message(db))
    return floor
