"""The customer trail: one customer's journey through every agent, end to end."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from src.app.service_pod.core.cases.models import CaseStatus
from src.app.service_pod.core.workflows import WorkflowKey

# "source": what the books (the latest snapshot) say, not an agent's work
Agent = Literal["source", "ar_collections", "bank_recon", "fpa_trend", "treasury", "reporting"]
StageStatus = Literal["done", "in_progress", "not_started"]


class TrailCase(BaseModel):
    id: uuid.UUID
    reference: str
    workflow: WorkflowKey
    title: str
    status: CaseStatus
    summary: str | None


class TrailInvoice(BaseModel):
    id: str
    number: str
    txn_date: date | None
    due_date: date | None
    original_amount: Decimal | None
    balance: Decimal | None  # None: not in the latest source
    status: Literal["paid", "open", "overdue", "unknown"]
    days_overdue: int
    promised: Decimal  # approved promises
    received: Decimal  # applied by bank reconciliation
    case_ids: list[uuid.UUID]  # every case that touched it


class TrailStage(BaseModel):
    """One step of the journey: invoiced, chased, promised, paid, reconciled, forecast,
    reported. `agent` is who does it."""

    key: str
    label: str
    agent: Agent
    status: StageStatus
    detail: str  # plain language


class TrailEvent(BaseModel):
    at: datetime
    date_only: bool  # a date from the books (no time of day)
    agent: Agent
    kind: str
    title: str
    detail: str | None = None
    amount: Decimal | None = None
    case_id: uuid.UUID | None = None
    case_reference: str | None = None
    invoice_numbers: list[str] = []


class CustomerTrail(BaseModel):
    entity_id: uuid.UUID
    customer_id: str
    name: str
    email: str | None
    currency: str | None
    as_of: date | None  # the latest source's date
    summary: list[str]  # plain-language sentences, one per agent
    stages: list[TrailStage]
    invoices: list[TrailInvoice]
    cases: list[TrailCase]
    events: list[TrailEvent]  # oldest first
