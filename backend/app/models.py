from datetime import datetime

from sqlalchemy import false, JSON, Boolean, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class Restaurant(Base):
    __tablename__ = "restaurants"
    platform_suspended: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    floor: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    agent_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    ingest_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)


class RestaurantRow:
    restaurant_id: Mapped[int] = mapped_column(Integer, default=1)


class Event(RestaurantRow, Base):
    """Every state change sent by the vision system (the contract)."""
    __tablename__ = "events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    camera_id: Mapped[str] = mapped_column(String(32), default="cam1")
    table_id: Mapped[str] = mapped_column(String(16), index=True)
    state: Mapped[str] = mapped_column(String(24))
    people_count: Mapped[int] = mapped_column(Integer, default=0)
    dishes_detected: Mapped[bool] = mapped_column(Boolean, default=False)
    confidence: Mapped[float] = mapped_column(Float, default=1.0)
    ts: Mapped[datetime] = mapped_column(DateTime, index=True)   # naive UTC


class Visit(RestaurantRow, Base):
    """One group sitting at one table: start = guests seated, end = guests left."""
    __tablename__ = "visits"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    table_id: Mapped[str] = mapped_column(String(16), index=True)
    start: Mapped[datetime] = mapped_column(DateTime, index=True)
    end: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    people: Mapped[int] = mapped_column(Integer, default=1)

    assigned_waiter: Mapped[str | None] = mapped_column(String(64), nullable=True)
    waiter_arrived_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Setting(Base):
    __tablename__ = "restaurant_settings"
    restaurant_id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[float] = mapped_column(Float)


class User(RestaurantRow, Base):
    __tablename__ = "users"
    platform_suspended: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    is_owner: Mapped[bool] = mapped_column(Boolean, default=False)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    role: Mapped[str] = mapped_column(String(16))   # manager | waiter


class PushSub(RestaurantRow, Base):
    __tablename__ = "push_subscriptions"
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    session_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    subscription: Mapped[dict] = mapped_column(JSON)
    role: Mapped[str] = mapped_column(String(16), default="waiter")


class CleaningAssignment(Base):
    """Persistent waiter assignment for a table awaiting cleaning."""
    __tablename__ = "restaurant_cleaning"
    restaurant_id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    table_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    waiter_username: Mapped[str] = mapped_column(String(64), index=True)
    assigned_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
