"""Model calls made outside the Agent Catalog (whose calls are its run narratives): the
Service POD and Finance POD agents' reading, drafting and commentary. One row per call, so
the AI monitoring page sees every model call the app makes."""

from enum import StrEnum

from sqlalchemy import Index, String
from sqlalchemy.orm import Mapped, mapped_column

from src.app.common.models import Base, CreatedAtMixin, UUIDPrimaryKeyMixin, enum_check, string_enum


class AiCallStatus(StrEnum):
    OK = "ok"
    FAILED = "failed"  # the provider failed: network, refusal, invalid output
    REJECTED = "rejected"  # the model answered but the answer failed the checks: unused
    NOT_CONFIGURED = "not_configured"


class AiCall(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """One model call: what for, the outcome, tokens and time. No prompt or answer kept:
    those may hold customer mail; the case keeps what it used."""

    __tablename__ = "ai_calls"
    __table_args__ = (
        enum_check("status", AiCallStatus),
        Index("ix_ai_calls_created_at", "created_at"),
    )

    purpose: Mapped[str] = mapped_column(String(100), index=True)  # the prompt version
    status: Mapped[AiCallStatus] = mapped_column(string_enum(AiCallStatus, 16))
    provider: Mapped[str] = mapped_column(String(50))
    model: Mapped[str] = mapped_column(String(100))
    error: Mapped[str | None] = mapped_column(String(500))
    input_tokens: Mapped[int | None]
    output_tokens: Mapped[int | None]
    cached_tokens: Mapped[int | None]
    latency_ms: Mapped[int | None]
