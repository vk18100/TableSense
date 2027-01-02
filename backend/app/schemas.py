from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, field_validator

State = Literal["FREE", "OCCUPIED", "SERVICE_DUE", "EATING", "NEEDS_CLEARING", "READY"]


def to_naive_utc(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


class EventIn(BaseModel):
    """THE CONTRACT. Vishal's vision code sends exactly this to POST /api/events."""
    camera_id: str = "cam1"
    table_id: str
    state: State
    people_count: int = Field(0, ge=0)
    dishes_detected: bool = False
    confidence: float = Field(1.0, ge=0, le=1)
    ts: datetime | None = None

    @field_validator("ts")
    @classmethod
    def _utc(cls, v):
        return to_naive_utc(v) if v else v


class HeartbeatIn(BaseModel):
    camera_id: str = "cam1"
    queue_count: int = Field(0, ge=0)
    ts: datetime | None = None


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=1024, repr=False)


class SettingsIn(BaseModel):
    service_due_minutes: float | None = Field(None, gt=0)
    clearing_alert_minutes: float | None = Field(None, gt=0)
    escalate_minutes: float | None = Field(None, gt=0)
    tables_per_waiter: float | None = Field(None, gt=0)
    open_hour: float | None = Field(None, ge=0, le=23)
    close_hour: float | None = Field(None, ge=1, le=24)


class PushSubIn(BaseModel):
    subscription: dict
    role: str = "waiter"
