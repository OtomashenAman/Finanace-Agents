"""AP Payment Follow-ups: the case selection, the actions' payloads and the screens."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

from src.app.service_pod.core.cases.models import CaseStatus


class ApSelection(BaseModel):
    """One candidate email. vendor_id None: the sender isn't a candidate in the books."""

    vendor_id: str | None = Field(default=None, max_length=100)
    from_email: EmailStr
    subject: str = Field(default="", max_length=300)
    body: str = Field(default="", max_length=20_000)
    received_at: datetime | None = None
    cited: list[str] = Field(default_factory=list, max_length=20)  # invoice numbers it cites
    disputed: bool = False
    read_by: Literal["ai", "fixed", "person"] = "person"


# --- actions ----------------------------------------------------------------------------


class RematchPayload(BaseModel):
    """A person corrects the reading: the invoice numbers asked about, a dispute or not."""

    invoice_numbers: list[str] = Field(default_factory=list, max_length=20)
    disputed: bool = False


class EscalatePayload(BaseModel):
    reason: str = Field(min_length=5, max_length=2000)


# --- intake -------------------------------------------------------------------------------


class IntakeIn(BaseModel):
    """An email logged by hand (forwarded or pasted)."""

    from_email: EmailStr
    subject: str = Field(default="", max_length=300)
    body: str = Field(min_length=1, max_length=20_000)
    entity_id: uuid.UUID | None = None  # None: wherever the sender is a candidate


# --- supplier terms and holds -------------------------------------------------------------


class TermsIn(BaseModel):
    entity_id: uuid.UUID
    vendor_id: str = Field(min_length=1, max_length=100)
    net_days: int = Field(ge=0, le=365)
    agreement_ref: str = Field(min_length=3, max_length=300)
    note: str | None = Field(default=None, max_length=2000)


class TermsOut(BaseModel):
    id: uuid.UUID
    entity_id: uuid.UUID
    vendor_id: str
    vendor_name: str
    net_days: int
    agreement_ref: str
    note: str | None
    set_by: str
    updated_at: datetime


class HoldIn(BaseModel):
    entity_id: uuid.UUID
    bill_id: str = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=5, max_length=2000)


class ReleaseIn(BaseModel):
    note: str = Field(min_length=3, max_length=2000)


class HoldOut(BaseModel):
    id: uuid.UUID
    entity_id: uuid.UUID
    bill_id: str
    bill_number: str
    vendor_id: str
    reason: str
    placed_by: str
    created_at: datetime
    released_at: datetime | None
    released_by: str | None
    release_note: str | None


# --- the inbox and the control tower --------------------------------------------------------


class CaseLink(BaseModel):
    id: uuid.UUID
    reference: str
    status: CaseStatus


class InboxItem(BaseModel):
    case: CaseLink
    candidate: str
    from_email: str
    subject: str
    received_at: datetime | None
    invoices: list[str]
    amount: Decimal | None  # of the first invoice
    currency: str
    classification: str | None
    label: str
    due: date | None  # of the first invoice
    replied: bool
    open_tasks: int


class TowerRow(BaseModel):
    entity_id: uuid.UUID
    entity_code: str
    vendor_id: str
    candidate: str
    bill_id: str
    number: str
    amount: Decimal
    balance: Decimal
    paid: Decimal
    terms: str | None
    terms_source: str
    received: date
    due: date | None
    days_to_due: int | None
    situation: str
    label: str
    hold_reason: str | None
    case: CaseLink | None  # an open follow-up about it


class TowerTile(BaseModel):
    amount: Decimal
    count: int


class TowerDay(BaseModel):
    day: date
    amount: Decimal
    count: int


class Tower(BaseModel):
    as_of: date
    books_as_of: date | None
    currency: str | None
    total_open: TowerTile
    due_7_days: TowerTile  # after today, within a week
    due_today: TowerTile
    overdue: TowerTile
    rows: list[TowerRow]  # open bills, by due date
    calendar: list[TowerDay]  # the next 14 days with something due
    entities: list[str]  # the books it read (entity codes)
