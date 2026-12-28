from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class SellerNotification(Base):
    __tablename__ = 'seller_notification'
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_slug: Mapped[str] = mapped_column(String(120), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    payload_json: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class NotificationReader(Base):
    """Members of one shop read the same list at their own pace."""
    __tablename__ = 'seller_notification_reader'
    shop_slug: Mapped[str] = mapped_column(String(120), primary_key=True)
    user_id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    last_read_id: Mapped[int]


class ShopWatch(Base):
    """What the last scan saw, so that only changes are announced."""
    __tablename__ = 'seller_shop_watch'
    shop_slug: Mapped[str] = mapped_column(String(120), primary_key=True)
    state_json: Mapped[str] = mapped_column(Text)
    checked_at: Mapped[datetime] = mapped_column(DateTime)


class PushDevice(Base):
    """A phone belongs to one signed-in session and is forgotten with it."""
    __tablename__ = 'seller_push_device'
    token: Mapped[str] = mapped_column(String(200), primary_key=True)
    session_hash: Mapped[str] = mapped_column(String(64), ForeignKey('seller_session.token_hash', ondelete='CASCADE'), index=True)
    language: Mapped[str] = mapped_column(String(2))
    created_at: Mapped[datetime] = mapped_column(DateTime)
