"""Restricted platform operations. Restaurant APIs retain their normal scope."""
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import DateTime, Integer, String, delete, func, select, union_all, update
from sqlalchemy.orm import Mapped, mapped_column, aliased

from . import config
from .account_models import AccountActivity, AccountSession, PasswordReset, StaffInvitation
from .camera_routes import disconnect_agent, online_restaurants
from .db import Base, SessionLocal, get_db
from .models import PushSub, Restaurant, User
from .security import current_user, now_utc
from .tenancy import bind
from .workspaces import Invitation, refresh_assignments, release_assignments


class AdminAction(Base):
    __tablename__ = "platform_audit"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_id: Mapped[int] = mapped_column(Integer)
    restaurant_id: Mapped[int] = mapped_column(Integer)
    target_user_id: Mapped[int | None] = mapped_column(Integer)
    action: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime, index=True)


def require_admin(response: Response, user=Depends(current_user)):
    response.headers["Cache-Control"] = "private, no-store"
    if not config.AUTH_ENABLED or not user.get("is_super_admin"):
        raise HTTPException(403, "Platform administrator access required.")
    return user


router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])
PAGE_SIZE = 10


class View(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tab: Literal["restaurants", "users", "activity"] = "restaurants"
    search: str = Field(default="", max_length=80)
    page: int = Field(default=1, ge=1, le=1000000)


class AccessChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    suspended: StrictBool


def directory(tab):
    if tab == "restaurants":
        members = select(User.restaurant_id, func.count().label("members")).where(
            User.disabled.is_(False)).group_by(User.restaurant_id).subquery()
        return select(
            Restaurant.id, Restaurant.name, Restaurant.platform_suspended.label("suspended"),
            func.coalesce(members.c.members, 0).label("members")
        ).outerjoin(members, members.c.restaurant_id == Restaurant.id)
    if tab == "users":
        return select(
            User.id, User.username.label("name"), User.restaurant_id, User.disabled.label("removed"),
            Restaurant.name.label("restaurant"), User.role, User.is_owner,
            User.platform_suspended.label("suspended"),
            Restaurant.platform_suspended.label("restaurant_suspended")
        ).join(Restaurant, User.restaurant_id == Restaurant.id).where(
            User.disabled.is_(False) | User.platform_suspended.is_(True))

    target = aliased(User)
    logins = select(
        AccountActivity.id, User.username.label("name"), Restaurant.name.label("restaurant"),
        AccountActivity.action, AccountActivity.created_at, User.username.label("target")
    ).join(User, AccountActivity.user_id == User.id).join(
        Restaurant, Restaurant.id == User.restaurant_id
    ).where(AccountActivity.action.in_(["LOGIN_SUCCESS", "LOGIN_FAILED"]))
    changes = select(
        AdminAction.id, User.username, Restaurant.name, AdminAction.action,
        AdminAction.created_at, func.coalesce(target.username, Restaurant.name)
    ).join(User, AdminAction.actor_id == User.id).join(
        Restaurant, AdminAction.restaurant_id == Restaurant.id
    ).outerjoin(target, AdminAction.target_user_id == target.id)
    return union_all(logins, changes)


# Keep searches (often an email address) out of URLs and access logs.
@router.post("/overview")
def overview(view: View, user=Depends(require_admin), db=Depends(get_db)):
    agents = online_restaurants()
    total, suspended = db.execute(select(
        func.count(Restaurant.id),
        func.count(Restaurant.id).filter(Restaurant.platform_suspended.is_(True))
    )).one()
    roles = dict(db.execute(select(User.role, func.count()).where(
        User.disabled.is_(False)).group_by(User.role)).all())
    rows = directory(view.tab).subquery()
    query = select(rows)
    term = view.search.strip().lower()
    if term:
        match = func.lower(rows.c.name).contains(term, autoescape=True)
        if view.tab != "restaurants":
            match |= func.lower(rows.c.restaurant).contains(term, autoescape=True)
        if view.tab == "activity":
            match |= func.lower(rows.c.target).contains(term, autoescape=True)
        query = query.where(match)
    count = db.scalar(select(func.count()).select_from(query.subquery()))
    if view.tab == "activity":
        query = query.order_by(rows.c.created_at.desc(), rows.c.action)
    items = []
    for result in db.execute(query.order_by(rows.c.id.desc()).offset(
            (view.page - 1) * PAGE_SIZE).limit(PAGE_SIZE)).mappings():
        item = dict(result)
        if view.tab == "restaurants":
            item["online"] = item["id"] in agents
            item["protected"] = item["id"] == user["restaurant_id"]
        elif view.tab == "users":
            item["protected"] = item["id"] == user["user_id"]
        else:
            item["created_at"] = item["created_at"].replace(tzinfo=timezone.utc)
        items.append(item)
    return {"restaurants": total, "suspended": suspended, "managers": roles.get("manager", 0),
            "waiters": roles.get("waiter", 0), "connected": len(agents),
            "checked_at": datetime.now(timezone.utc), "items": items,
            "total": count, "page_size": PAGE_SIZE}


def revoke_access(db, ids):
    db.execute(update(AccountSession).where(
        AccountSession.user_id.in_(ids), AccountSession.revoked_at.is_(None)
    ).values(revoked_at=now_utc()))
    for model in (PushSub, PasswordReset):
        db.execute(delete(model).where(model.user_id.in_(ids)))
    db.execute(delete(StaffInvitation).where(StaffInvitation.created_by.in_(ids)))
    db.execute(delete(Invitation).where(Invitation.sender_id.in_(ids)))


@router.patch("/{kind}/{target_id}")
async def change_access(kind: Literal["restaurants", "users"], target_id: int, change: AccessChange,
                        user=Depends(require_admin), db=Depends(get_db)):
    session = db.get(AccountSession, user["session_id"])
    if not session or session.revoked_at or session.created_at < now_utc() - timedelta(minutes=15):
        raise HTTPException(403, "Sign out and sign in again before changing access.")
    workspace = kind == "restaurants"
    if target_id == user["restaurant_id" if workspace else "user_id"]:
        raise HTTPException(403, "You cannot suspend your own account or restaurant.")
    model = Restaurant if workspace else User
    target = db.get(model, target_id, with_for_update=True)
    if not target or (not workspace and target.disabled and not target.platform_suspended):
        raise HTTPException(404, "Record not found.")
    if target.platform_suspended == change.suspended:
        return {"changed": False}
    rid = target.id if workspace else target.restaurant_id
    target.platform_suspended = change.suspended
    release = not workspace and change.suspended and target.role == "waiter"
    if change.suspended:
        ids = select(User.id).where(User.restaurant_id == rid) if workspace else [target.id]
        revoke_access(db, ids)
        if workspace:
            db.execute(delete(PushSub).filter_by(restaurant_id=rid))
        if release:
            release_assignments(db, rid, target.username)
    subject = "RESTAURANT" if workspace else "USER"
    action = "SUSPENDED" if change.suspended else "REACTIVATED"
    db.add(AdminAction(actor_id=user["user_id"], restaurant_id=rid,
                       target_user_id=None if workspace else target.id,
                       action=f"{subject}_{action}", created_at=now_utc()))
    db.commit()
    if workspace and change.suspended:
        await disconnect_agent(rid)
    if release:
        # Never switch the acting administrator's database session across tenants.
        with SessionLocal() as local:
            bind(local, rid)
            await refresh_assignments(local, target.username)
    return {"changed": True}
