"""What Finance keeps beside the books for accounts payable: the signed payment terms per
supplier (they win over the Terms on the bill in QuickBooks) and approved payment holds."""

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from src.app.common.models import Base, TimestampMixin, UUIDPrimaryKeyMixin


class PodSupplierTerms(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The payment terms of a supplier / candidate's signed agreement."""

    __tablename__ = "pod_ap_supplier_terms"
    __table_args__ = (UniqueConstraint("entity_id", "vendor_id"),)

    entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("legal_entities.id", ondelete="CASCADE"), index=True
    )
    vendor_id: Mapped[str] = mapped_column(String(100))  # the books' vendor id
    vendor_name: Mapped[str] = mapped_column(String(200))
    net_days: Mapped[int]  # due this many days after the bill date
    agreement_ref: Mapped[str] = mapped_column(String(300))  # e.g. "MSA-2026-014, signed 3 Mar"
    note: Mapped[str | None] = mapped_column(Text)
    set_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))


class PodApHold(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An approved hold on paying a bill (dispute, missing documents...). Released, it stays
    as history."""

    __tablename__ = "pod_ap_holds"

    entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("legal_entities.id", ondelete="CASCADE"), index=True
    )
    bill_id: Mapped[str] = mapped_column(String(100), index=True)
    bill_number: Mapped[str] = mapped_column(String(100))
    vendor_id: Mapped[str] = mapped_column(String(100))
    reason: Mapped[str] = mapped_column(Text)
    placed_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    released_at: Mapped[datetime | None]
    released_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    release_note: Mapped[str | None] = mapped_column(Text)
