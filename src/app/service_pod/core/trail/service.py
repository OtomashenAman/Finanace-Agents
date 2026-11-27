"""One customer, every agent: the invoices in the books, the collections chase, the promises,
the bank receipts and their reconciliation, the cash forecast and the reported revenue,
joined into one timeline with a plain-language summary ("every dot connected").

Read-only. Links are what the cases already record: the customer id on AR and bank cases,
their invoice ids, the AR case behind each treasury tranche, and the customer's name among
the FP&A / Reporting revenue drivers (matched like bank payers: "Acme, Inc." == "acme").
Only the cases the viewer may see are used (their workflows and legal entities).
"""

import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.app.core.errors import AppError
from src.app.service_pod.common.matching import customer_key
from src.app.service_pod.core.access.service import PodAccess, case_scope, snapshot_scope
from src.app.service_pod.core.cases.models import (
    CaseStatus,
    CommitmentStatus,
    PodCase,
    PodCommitment,
)
from src.app.service_pod.core.hooks import hooks_for
from src.app.service_pod.core.messaging.models import Direction, MessageStatus, PodMessage
from src.app.service_pod.core.snapshots import service as snapshots
from src.app.service_pod.core.snapshots.contract import Collection, SnapshotDocument
from src.app.service_pod.core.snapshots.models import PodSnapshot
from src.app.service_pod.core.tasks.models import PodPostingTask, TaskStatus
from src.app.service_pod.core.trail.schemas import (
    CustomerTrail,
    StageStatus,
    TrailCase,
    TrailEvent,
    TrailInvoice,
    TrailStage,
)
from src.app.service_pod.core.workflows import WorkflowKey


class CustomerNotFoundError(AppError):
    # Also for a legal entity the viewer can't see: don't reveal it exists
    status_code = 404
    code = "pod_customer_not_found"
    message = "No such customer in your sources or cases."


ZERO = Decimal(0)
REVENUE_WORKFLOWS = (WorkflowKey.FPA_TREND, WorkflowKey.REPORTING)
AGENT_NAMES = {
    WorkflowKey.AR_COLLECTIONS: "AR Collections",
    WorkflowKey.BANK_RECON: "Bank Reconciliation",
    WorkflowKey.TREASURY: "Treasury",
    WorkflowKey.FPA_TREND: "FP&A Trend Intelligence",
    WorkflowKey.REPORTING: "Financial Reporting",
}


def _at(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=UTC)


def _dec(value: Any) -> Decimal:
    return Decimal(str(value)) if value is not None else ZERO


def _date(value: Any) -> date | None:
    if value is None or isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _money(value: Decimal, currency: str | None) -> str:
    return f"{currency + ' ' if currency else ''}{value:,.2f}"


def _plural(n: int, word: str, many: str | None = None) -> str:
    return f"{n} {word if n == 1 else many or word + 's'}"


async def _latest_source(
    session: AsyncSession, entity_id: uuid.UUID
) -> tuple[PodSnapshot, SnapshotDocument] | None:
    """The newest source of the entity that has its customers and invoices."""
    query = (
        select(PodSnapshot)
        .where(
            PodSnapshot.entity_id == entity_id,
            PodSnapshot.id.not_in(snapshots.archived_ids()),
            *snapshot_scope(),
        )
        .order_by(PodSnapshot.created_at.desc())
        .limit(50)
    )
    for snap in await session.scalars(query):
        if {Collection.CUSTOMERS, Collection.INVOICES} <= {Collection(c) for c in snap.coverage}:
            return snap, snapshots.document(snap)
    return None


def _drivers_for(case: PodCase, key: str) -> list[dict[str, Any]]:
    """The customer's revenue movements in an FP&A / Reporting case."""
    out = []
    for change in case.state.get("changes") or []:
        for d in change.get("revenue_drivers") or []:
            if customer_key(str(d.get("counterparty") or "")) == key:
                out.append({"from": change.get("from"), "to": change.get("to"), **d})
    return out


async def customer_trail(
    session: AsyncSession, access: PodAccess, entity_id: uuid.UUID, customer_id: str
) -> CustomerTrail:
    if access.entity_ids is not None and entity_id not in access.entity_ids:
        raise CustomerNotFoundError()
    source = await _latest_source(session, entity_id)
    doc = source[1] if source else None
    customer = (
        next((c for c in (doc.customers or []) if c.id == customer_id), None) if doc else None
    )

    # The cases about this customer: AR and bank recon say so in their selection
    own = list(
        await session.scalars(
            select(PodCase)
            .where(
                PodCase.entity_id == entity_id,
                PodCase.workflow.in_((WorkflowKey.AR_COLLECTIONS, WorkflowKey.BANK_RECON)),
                PodCase.selection["customer_id"].astext == customer_id,
                PodCase.status != CaseStatus.CANCELLED,
                *case_scope(),
            )
            .order_by(PodCase.created_at)
        )
    )
    name = customer.name if customer else None
    if name is None:
        named = next((c for c in own if (c.state.get("customer") or {}).get("name")), None)
        name = named.state["customer"]["name"] if named else None
    if name is None:
        raise CustomerNotFoundError()
    key = customer_key(name)
    email = customer.email if customer else (own[0].state.get("customer") or {}).get("email")
    currency = doc.currency if doc else next((c.state.get("currency") for c in own), None)

    ar = [c for c in own if c.workflow == WorkflowKey.AR_COLLECTIONS]
    bank = [c for c in own if c.workflow == WorkflowKey.BANK_RECON]
    ar_ids = {str(c.id) for c in ar}

    # Treasury tranches from this customer's AR promises; FP&A / Reporting revenue drivers
    others = list(
        await session.scalars(
            select(PodCase)
            .where(
                PodCase.entity_id == entity_id,
                PodCase.workflow.in_((WorkflowKey.TREASURY, *REVENUE_WORKFLOWS)),
                PodCase.status != CaseStatus.CANCELLED,
                *case_scope(),
            )
            .order_by(PodCase.created_at)
        )
    )
    treasury = [
        (c, [r for r in c.state.get("receipts") or [] if r.get("case_id") in ar_ids])
        for c in others
        if c.workflow == WorkflowKey.TREASURY
    ]
    treasury = [(c, rows) for c, rows in treasury if rows]
    revenue = [
        (c, drivers)
        for c in others
        if c.workflow in REVENUE_WORKFLOWS and (drivers := _drivers_for(c, key))
    ]
    cases = [*own, *(c for c, _ in treasury), *(c for c, _ in revenue)]

    commitments = list(
        await session.scalars(
            select(PodCommitment)
            .where(PodCommitment.case_id.in_([c.id for c in ar]))
            .order_by(PodCommitment.created_at)
        )
    )
    messages = list(
        await session.scalars(
            select(PodMessage)
            .where(PodMessage.case_id.in_([c.id for c in own]))
            .order_by(PodMessage.created_at)
        )
    )
    postings = list(
        await session.scalars(
            select(PodPostingTask)
            .where(PodPostingTask.case_id.in_([c.id for c in bank]))
            .order_by(PodPostingTask.created_at)
        )
    )
    by_id = {c.id: c for c in cases}

    events: list[TrailEvent] = []
    invoice_cases: dict[str, set[uuid.UUID]] = defaultdict(set)
    promised: dict[str, Decimal] = defaultdict(Decimal)
    received: dict[str, Decimal] = defaultdict(Decimal)

    # --- the books -----------------------------------------------------------------------
    invoices = [i for i in (doc.invoices or []) if i.customer_id == customer_id] if doc else []
    numbers = {i.id: i.number for i in invoices}
    for inv in invoices:
        events.append(
            TrailEvent(
                at=_at(inv.txn_date),
                date_only=True,
                agent="source",
                kind="invoice_issued",
                title=f"Invoice {inv.number} issued",
                detail=f"{_money(inv.original_amount, currency)}, due {inv.due_date.isoformat()}",
                amount=inv.original_amount,
                invoice_numbers=[inv.number],
            )
        )
    payments = [p for p in (doc.payments or []) if p.customer_id == customer_id] if doc else []
    for p in payments:
        applied = [numbers.get(a.invoice_id, a.invoice_id) for a in p.allocations]
        events.append(
            TrailEvent(
                at=_at(p.date),
                date_only=True,
                agent="source",
                kind="payment_recorded",
                title=f"Payment {p.reference} in the books",
                detail=f"Applied to {', '.join(applied)}"
                if applied
                else "Not applied to an invoice",
                amount=p.amount,
                invoice_numbers=applied,
            )
        )

    # --- AR collections ------------------------------------------------------------------
    for c in ar:
        inv_ids = [str(i) for i in c.selection.get("invoice_ids") or []]
        nums = [str(i.get("number")) for i in c.state.get("invoices") or []] or inv_ids
        for i in inv_ids:
            invoice_cases[i].add(c.id)
        events.append(
            TrailEvent(
                at=c.created_at,
                date_only=False,
                agent="ar_collections",
                kind="case_opened",
                title=f"Collections started ({c.reference})",
                detail=f"Chasing {', '.join(nums)}"
                + (
                    f": {_money(_dec(c.state.get('total_open')), currency)} open"
                    if c.state.get("total_open") is not None
                    else ""
                ),
                case_id=c.id,
                case_reference=c.reference,
                invoice_numbers=nums,
            )
        )
        if c.completed_at:
            events.append(
                TrailEvent(
                    at=c.completed_at,
                    date_only=False,
                    agent="ar_collections",
                    kind="case_completed",
                    title=f"Collections case {c.reference} completed",
                    case_id=c.id,
                    case_reference=c.reference,
                )
            )
    for m in messages:
        case = by_id[m.case_id]
        if m.direction == Direction.OUTBOUND and m.status == MessageStatus.SENT and m.sent_at:
            title = "Email sent" if m.audience != "internal" else "Internal email sent"
            events.append(
                TrailEvent(
                    at=m.sent_at,
                    date_only=False,
                    agent=case.workflow.value,
                    kind="email_sent",
                    title=f"{title} to {m.to_name or m.to_email}",
                    detail=m.subject,
                    case_id=case.id,
                    case_reference=case.reference,
                    invoice_numbers=list(m.invoice_numbers or []),
                )
            )
        elif m.direction == Direction.INBOUND:
            events.append(
                TrailEvent(
                    at=m.created_at,
                    date_only=False,
                    agent=case.workflow.value,
                    kind="reply_received",
                    title=f"Reply from {m.from_email or 'the customer'}",
                    detail=m.subject,
                    case_id=case.id,
                    case_reference=case.reference,
                    invoice_numbers=list(m.invoice_numbers or []),
                )
            )
    for x in commitments:
        case = by_id[x.case_id]
        invoice_cases[x.invoice_id].add(case.id)
        if x.status == CommitmentStatus.APPROVED:
            promised[x.invoice_id] += x.amount
        when = f" by {x.expected_date.isoformat()}" if x.expected_date else " (no date given)"
        events.append(
            TrailEvent(
                at=x.created_at,
                date_only=False,
                agent="ar_collections",
                kind="promise_made",
                title=f"Promised {_money(x.amount, currency)} for {x.invoice_number}{when}",
                detail=f"“{x.quote}”" if x.quote else None,
                amount=x.amount,
                case_id=case.id,
                case_reference=case.reference,
                invoice_numbers=[x.invoice_number],
            )
        )
        if x.decided_at and x.status in (CommitmentStatus.APPROVED, CommitmentStatus.REJECTED):
            events.append(
                TrailEvent(
                    at=x.decided_at,
                    date_only=False,
                    agent="ar_collections",
                    kind=f"promise_{x.status.value}",
                    title=f"Promise for {x.invoice_number} {x.status.value}",
                    amount=x.amount,
                    case_id=case.id,
                    case_reference=case.reference,
                    invoice_numbers=[x.invoice_number],
                )
            )

    # --- bank reconciliation -------------------------------------------------------------
    for c in bank:
        receipt = c.state.get("receipt") or {}
        lines = (c.state.get("allocation") or {}).get("lines") or []
        for line in lines:
            invoice_cases[str(line["invoice_id"])].add(c.id)
        if c.status in (CaseStatus.APPROVED, CaseStatus.COMPLETED):
            for line in lines:
                received[str(line["invoice_id"])] += _dec(line["amount"])
        allocated = ", ".join(
            f"{line['invoice_number']} ({_money(_dec(line['amount']), currency)})" for line in lines
        )
        events.append(
            TrailEvent(
                at=_at(d) if (d := _date(receipt.get("date"))) else c.created_at,
                date_only=d is not None,
                agent="bank_recon",
                kind="receipt_matched",
                title=f"Bank receipt {receipt.get('reference', c.reference)} from "
                f"{receipt.get('payer', 'the customer')} matched ({c.reference})",
                detail=f"Applied to {allocated}"
                if allocated
                else "Waiting for the customer to say which invoices it pays",
                amount=_dec(receipt.get("amount")) if receipt.get("amount") is not None else None,
                case_id=c.id,
                case_reference=c.reference,
                invoice_numbers=[str(line["invoice_number"]) for line in lines],
            )
        )
    for t in postings:
        case = by_id[t.case_id]
        if t.recorded_at:
            events.append(
                TrailEvent(
                    at=t.recorded_at,
                    date_only=False,
                    agent="bank_recon",
                    kind="payment_posted",
                    title=f"Payment recorded in QuickBooks ({t.external_txn_id or t.reference})",
                    case_id=case.id,
                    case_reference=case.reference,
                )
            )
        if t.verified_at:
            events.append(
                TrailEvent(
                    at=t.verified_at,
                    date_only=False,
                    agent="bank_recon",
                    kind="payment_verified",
                    title="Posting verified in a fresh export of the books",
                    case_id=case.id,
                    case_reference=case.reference,
                )
            )

    # --- treasury ------------------------------------------------------------------------
    for c, rows in treasury:
        used = [r for r in rows if not r.get("rejected")]
        left_out = [r for r in rows if r.get("rejected")]
        detail = "; ".join(
            [
                *(
                    f"{r['invoice_number']}: {_money(_dec(r['amount']), currency)} expected "
                    f"{r['date']}"
                    for r in used
                ),
                *(f"{r['invoice_number']} left out: {r['rejected']}" for r in left_out),
            ]
        )
        events.append(
            TrailEvent(
                at=c.created_at,
                date_only=False,
                agent="treasury",
                kind="forecast",
                title=f"{_plural(len(used), 'promise')} in the cash forecast ({c.reference})"
                if used
                else f"Promises left out of the cash forecast ({c.reference})",
                detail=detail,
                amount=sum((_dec(r["amount"]) for r in used), ZERO) if used else None,
                case_id=c.id,
                case_reference=c.reference,
                invoice_numbers=[str(r["invoice_number"]) for r in rows],
            )
        )

    # --- FP&A and reporting --------------------------------------------------------------
    for c, drivers in revenue:
        moves = "; ".join(
            f"{d['from']} → {d['to']}: {'+' if _dec(d['change']) > 0 else ''}"
            f"{_money(_dec(d['change']), c.state.get('currency') or currency)}"
            for d in drivers
        )
        events.append(
            TrailEvent(
                at=c.created_at,
                date_only=False,
                agent=c.workflow.value,
                kind="revenue_reported",
                title=f"Revenue from {name} analysed in {AGENT_NAMES[c.workflow]} ({c.reference})",
                detail=moves,
                case_id=c.id,
                case_reference=c.reference,
            )
        )

    events.sort(key=lambda e: (e.at, e.kind))

    # --- invoices ------------------------------------------------------------------------
    as_of = doc.as_of if doc else None
    rows = []
    for inv in invoices:
        overdue = max(0, (as_of - inv.due_date).days) if as_of else 0
        status = "paid" if inv.balance <= 0 else "overdue" if overdue > 0 else "open"
        rows.append(
            TrailInvoice(
                id=inv.id,
                number=inv.number,
                txn_date=inv.txn_date,
                due_date=inv.due_date,
                original_amount=inv.original_amount,
                balance=inv.balance,
                status=status,
                days_overdue=overdue if status == "overdue" else 0,
                promised=promised.get(inv.id, ZERO),
                received=received.get(inv.id, ZERO),
                case_ids=sorted(invoice_cases.get(inv.id, set()), key=str),
            )
        )
    # Invoices a case chased that the latest source no longer lists
    known = {i.id for i in invoices}
    for c in ar:
        for i in c.state.get("invoices") or []:
            if str(i.get("id")) in known:
                continue
            known.add(str(i.get("id")))
            rows.append(
                TrailInvoice(
                    id=str(i.get("id")),
                    number=str(i.get("number")),
                    txn_date=_date(i.get("txn_date")),
                    due_date=_date(i.get("due_date")),
                    original_amount=_dec(i["original_amount"])
                    if i.get("original_amount")
                    else None,
                    balance=None,
                    status="unknown",
                    days_overdue=0,
                    promised=promised.get(str(i.get("id")), ZERO),
                    received=received.get(str(i.get("id")), ZERO),
                    case_ids=sorted(invoice_cases.get(str(i.get("id")), set()), key=str),
                )
            )

    trail_cases = []
    for c in cases:
        summarize = hooks_for(c.workflow).summary
        trail_cases.append(
            TrailCase(
                id=c.id,
                reference=c.reference,
                workflow=c.workflow,
                title=c.title,
                status=c.status,
                summary=await summarize(session, c) if summarize else None,
            )
        )

    stages, summary = _story(
        access,
        name,
        currency,
        rows,
        ar,
        bank,
        commitments,
        messages,
        postings,
        payments,
        treasury,
        revenue,
    )
    return CustomerTrail(
        entity_id=entity_id,
        customer_id=customer_id,
        name=name,
        email=email,
        currency=currency,
        as_of=as_of,
        summary=summary,
        stages=stages,
        invoices=rows,
        cases=trail_cases,
        events=events,
    )


def _story(
    access: PodAccess,
    name: str,
    currency: str | None,
    invoices: list[TrailInvoice],
    ar: list[PodCase],
    bank: list[PodCase],
    commitments: list[PodCommitment],
    messages: list[PodMessage],
    postings: list[PodPostingTask],
    payments: list[Any],
    treasury: list[tuple[PodCase, list[dict[str, Any]]]],
    revenue: list[tuple[PodCase, list[dict[str, Any]]]],
) -> tuple[list[TrailStage], list[str]]:
    """The journey's steps and a plain-language sentence for each agent."""
    stages: list[TrailStage] = []
    summary: list[str] = []

    def m(value: Decimal) -> str:
        return _money(value, currency)

    open_rows = [i for i in invoices if i.status in ("open", "overdue")]
    overdue = [i for i in invoices if i.status == "overdue"]
    open_total = sum((i.balance or ZERO for i in open_rows), ZERO)
    if invoices:
        line = f"{name} has {_plural(len(invoices), 'invoice')} in the books"
        line += (
            f": {m(open_total)} still open" + (f", {len(overdue)} overdue" if overdue else "") + "."
            if open_rows
            else ", all paid."
        )
    else:
        line = f"The latest books have no invoices for {name}."
    summary.append(line)
    stages.append(
        TrailStage(
            key="invoiced",
            label="Invoiced",
            agent="source",
            status="done" if invoices else "not_started",
            detail=f"{_plural(len(invoices), 'invoice')}" if invoices else "No invoices",
        )
    )

    def allowed(w: WorkflowKey) -> bool:
        return access.allows(w)

    if allowed(WorkflowKey.AR_COLLECTIONS):
        sent = [
            x
            for x in messages
            if x.direction == Direction.OUTBOUND and x.status == MessageStatus.SENT
        ]
        replies = [x for x in messages if x.direction == Direction.INBOUND]
        ar_sent = [x for x in sent if any(x.case_id == c.id for c in ar)]
        ar_replies = [x for x in replies if any(x.case_id == c.id for c in ar)]
        replies_text = _plural(len(ar_replies), "reply", "replies")
        chased: StageStatus = "done" if ar_sent else "in_progress" if ar else "not_started"
        stages.append(
            TrailStage(
                key="chased",
                label="Chased",
                agent="ar_collections",
                status=chased,
                detail=f"{_plural(len(ar_sent), 'email')} sent, {replies_text}"
                if ar
                else "No collections case",
            )
        )
        approved = [x for x in commitments if x.status == CommitmentStatus.APPROVED]
        proposed = [x for x in commitments if x.status == CommitmentStatus.PROPOSED]
        stages.append(
            TrailStage(
                key="promised",
                label="Promised",
                agent="ar_collections",
                status="done" if approved else "in_progress" if proposed else "not_started",
                detail=f"{m(sum((x.amount for x in approved), ZERO))} approved"
                + (f", {len(proposed)} waiting for approval" if proposed else "")
                if commitments
                else "No promise yet",
            )
        )
        if ar:
            line = (
                f"AR Collections chased {name} in {_plural(len(ar), 'case')}: "
                f"{_plural(len(ar_sent), 'email')} sent and {replies_text} received"
            )
            if approved:
                line += f"; {name} promised {m(sum((x.amount for x in approved), ZERO))}"
            line += "."
        else:
            line = f"AR Collections hasn't chased {name}."
        summary.append(line)

    paid_in_books = sum((p.amount for p in payments), ZERO)
    stages.append(
        TrailStage(
            key="paid",
            label="Paid",
            agent="source",
            status="done" if payments else "not_started",
            detail=f"{m(paid_in_books)} in {_plural(len(payments), 'payment')}"
            if payments
            else "No payment in the books",
        )
    )

    if allowed(WorkflowKey.BANK_RECON):
        verified = [t for t in postings if t.status == TaskStatus.VERIFIED]
        recorded = [t for t in postings if t.status == TaskStatus.RECORDED_UNVERIFIED]
        status: StageStatus = (
            "done" if verified and not recorded else "in_progress" if bank else "not_started"
        )
        stages.append(
            TrailStage(
                key="reconciled",
                label="Reconciled",
                agent="bank_recon",
                status=status,
                detail=f"{_plural(len(bank), 'receipt')}: {len(verified)} verified, "
                f"{len(recorded)} recorded"
                if bank
                else "No bank receipt matched",
            )
        )
        received = sum((_dec((c.state.get("receipt") or {}).get("amount")) for c in bank), ZERO)
        summary.append(
            f"Bank Reconciliation matched {_plural(len(bank), 'bank receipt')} "
            f"({m(received)}) to {name}; {len(verified)} posted and verified in the books."
            if bank
            else f"Bank Reconciliation hasn't matched a receipt from {name}."
        )

    if allowed(WorkflowKey.TREASURY):
        used = [r for _, rows in treasury for r in rows if not r.get("rejected")]
        stages.append(
            TrailStage(
                key="forecast",
                label="Forecast",
                agent="treasury",
                status="done" if used else "in_progress" if treasury else "not_started",
                detail=f"{m(sum((_dec(r['amount']) for r in used), ZERO))} expected"
                if used
                else "Not in a cash forecast",
            )
        )
        summary.append(
            f"Treasury counts {m(sum((_dec(r['amount']) for r in used), ZERO))} of {name}'s "
            f"promises in {_plural(len(treasury), 'cash forecast')}."
            if used
            else f"Treasury has no promise from {name} in a cash forecast."
        )

    if allowed(WorkflowKey.FPA_TREND) or allowed(WorkflowKey.REPORTING):
        stages.append(
            TrailStage(
                key="reported",
                label="Reported",
                agent="fpa_trend"
                if any(c.workflow == WorkflowKey.FPA_TREND for c, _ in revenue) or not revenue
                else "reporting",
                status="done" if revenue else "not_started",
                detail=f"A revenue driver in {_plural(len(revenue), 'analysis', 'analyses')}"
                if revenue
                else "Not a revenue driver yet",
            )
        )
        summary.append(
            f"{name} is a named revenue driver in "
            + ", ".join(f"{c.reference} ({AGENT_NAMES[c.workflow]})" for c, _ in revenue)
            + "."
            if revenue
            else f"{name} hasn't been a named revenue driver in FP&A or Reporting."
        )
    return stages, summary
