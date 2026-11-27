"""AP Payment Follow-ups: a case is one candidate email. The engine works out where each
invoice stands from the books and the signed terms; the reply carries those facts between
AI (or fixed) wording; anything a person must decide becomes a review task for the Finance
Admin. The case closes once the reply has gone and nothing is left to resolve."""

from datetime import date
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.app.common.clock import utcnow
from src.app.core.llm.base import LLMProvider
from src.app.service_pod.common import drafting, selection
from src.app.service_pod.common.canonical import plain
from src.app.service_pod.core.cases import progress, system
from src.app.service_pod.core.cases.exceptions import CaseActionError
from src.app.service_pod.core.cases.models import (
    LOCKED_STATUSES,
    CaseStatus,
    PodCase,
    PodReviewTask,
    ReviewTaskKind,
    ReviewTaskStatus,
)
from src.app.service_pod.core.cases.service import DRAFT, ActionSpec, Ctx, need_status
from src.app.service_pod.core.hooks import Composed
from src.app.service_pod.core.snapshots import service as snapshots
from src.app.service_pod.core.snapshots.contract import SnapshotDocument
from src.app.service_pod.core.snapshots.models import PodSnapshot
from src.app.service_pod.flows.ap_followups import engine
from src.app.service_pod.flows.ap_followups.engine import Situation
from src.app.service_pod.flows.ap_followups.models import PodApHold, PodSupplierTerms
from src.app.service_pod.flows.ap_followups.schemas import (
    ApSelection,
    EscalatePayload,
    RematchPayload,
)

REPLY = "payment_status_reply"
PURPOSES = {REPLY: "Payment status reply"}
# What a person adds to a case survives a recalculation (a newer source, a corrected reading)
KEPT = ("escalation",)

_TASK_KIND = {
    Situation.DISPUTE: ReviewTaskKind.DISPUTE,
    Situation.UNKNOWN_SENDER: ReviewTaskKind.AMBIGUITY,
    Situation.DUPLICATE: ReviewTaskKind.AMBIGUITY,
}


def today() -> date:
    return utcnow().date()


async def signed_terms(
    session: AsyncSession, entity_id: Any, vendor_id: str | None
) -> dict[str, Any] | None:
    if vendor_id is None:
        return None
    row = await session.scalar(
        select(PodSupplierTerms).where(
            PodSupplierTerms.entity_id == entity_id, PodSupplierTerms.vendor_id == vendor_id
        )
    )
    if row is None:
        return None
    return {"net_days": row.net_days, "agreement_ref": row.agreement_ref}


async def active_holds(session: AsyncSession, entity_id: Any) -> dict[str, dict[str, Any]]:
    rows = await session.scalars(
        select(PodApHold).where(PodApHold.entity_id == entity_id, PodApHold.released_at.is_(None))
    )
    return {h.bill_id: {"reason": h.reason, "since": h.created_at} for h in rows}


async def compute(
    session: AsyncSession, case: PodCase, doc: SnapshotDocument, sel: ApSelection
) -> dict[str, Any]:
    state = engine.evaluate(
        doc,
        sel.vendor_id,
        sel.cited,
        sel.disputed,
        await signed_terms(session, case.entity_id, sel.vendor_id),
        await active_holds(session, case.entity_id),
        today(),
    )
    previous = case.state or {}
    out: dict[str, Any] = plain({**state, **{k: previous[k] for k in KEPT if k in previous}})
    return out


async def on_create(
    session: AsyncSession, case: PodCase, doc: SnapshotDocument, refresh: bool
) -> None:
    sel = selection.parse_selection(ApSelection, case.selection)
    case.state = await compute(session, case, doc, sel)


async def after_create(session: AsyncSession, case: PodCase) -> None:
    """What a person must decide before the reply goes becomes a review task."""
    await raise_review_tasks(session, case)


async def raise_review_tasks(session: AsyncSession, case: PodCase) -> None:
    """One open task per finding (a recalculation doesn't raise the same one twice)."""
    findings = _findings(case.state)
    already = set(
        await session.scalars(
            select(PodReviewTask.subject).where(
                PodReviewTask.case_id == case.id,
                PodReviewTask.status == ReviewTaskStatus.OPEN,
            )
        )
    )
    for s in engine.PRIORITY:
        if s in findings and s in engine.NEEDS_REVIEW and engine.LABELS[s] not in already:
            system.raise_task(
                session,
                case,
                _TASK_KIND.get(s, ReviewTaskKind.OTHER),
                engine.NEEDS_REVIEW[s],
                subject=engine.LABELS[s],
            )


def _findings(state: dict[str, Any]) -> set[Situation]:
    found = {Situation(b["situation"]) for b in state.get("bills", [])}
    if state.get("vendor") is None:
        found.add(Situation.UNKNOWN_SENDER)
    if state.get("missing"):
        found.add(Situation.MISSING)
    if state.get("duplicates"):
        found.add(Situation.DUPLICATE)
    if state.get("disputed"):
        found.add(Situation.DISPUTE)
    return found


async def blockers(c: Ctx) -> list[str]:
    if c.case.status in (CaseStatus.APPROVED, CaseStatus.COMPLETED):
        return []
    p = await progress.progress(c.session, c.case, REPLY)
    if not p.request_sent:
        return ["Send the reply to the candidate first (or cancel the case with the reason)."]
    return []


# --- the reply ------------------------------------------------------------------------------


async def facts(
    session: AsyncSession, case: PodCase, purpose: str, numbers: list[str] | None = None
) -> str | None:
    """The figures and the position on each invoice, from the books and the terms."""
    s = case.state
    currency = str(s.get("currency") or "")
    rows = [("Invoice", "Amount", "Received", "Terms", "Due date", "Open balance")]
    lines: list[str] = []
    for b in s.get("bills", []):
        rows.append(
            (
                str(b["number"]),
                engine.money(b["amount"], currency),
                engine.nice(b.get("received")),
                str(b.get("terms") or "-"),
                engine.nice(b.get("due")),
                engine.money(b["balance"], currency),
            )
        )
        lines.append(f"{b['number']}: {engine.bill_sentence(b, currency)}")
    for number in s.get("missing", []):
        lines.append(
            f"{number}: we can't find this invoice in our records. Please send us a copy of it."
        )
    for number in s.get("duplicates", {}):
        lines.append(f"{number}: we are checking this invoice against our records.")
    block = drafting.table(rows) + "\n\n" if len(rows) > 1 else ""
    return block + "\n".join(lines) if lines else (block or None)


_ASK = {
    Situation.NOT_DUE: "Reassure them their invoice is in order and not yet due; it will be paid "
    "in line with the signed terms.",
    Situation.DUE_SOON: "Confirm the invoice is due soon and will be processed under the terms.",
    Situation.DUE_TODAY: "Confirm the invoice is due; don't promise a payment date.",
    Situation.OVERDUE: "Apologise that the invoice is past due and say it has been flagged as a "
    "priority with the finance team.",
    Situation.PARTIAL: "Acknowledge the part already paid; the outstanding balance is listed.",
    Situation.PAID: "Confirm the payment; the details are listed.",
    Situation.ON_HOLD: "Explain neutrally that the invoice is under review; give no reason.",
    Situation.TERMS_UNKNOWN: "Say the due date is being confirmed and you'll update them.",
    Situation.MISSING: "Ask politely for a copy of the invoice that can't be found.",
    Situation.DUPLICATE: "Say the invoice is being checked against the records.",
    Situation.DISPUTE: "Acknowledge their concern neutrally; say it is being reviewed by the "
    "finance team and you'll come back to them. Admit nothing.",
    Situation.UNKNOWN_SENDER: "Thank them and ask which company they invoice and the invoice "
    "number, as their address isn't on file. Share no invoice details.",
}


async def compose(
    session: AsyncSession,
    case: PodCase,
    purpose: str,
    llm: LLMProvider,
    only: list[str] | None = None,
) -> Composed:
    sel = selection.parse_selection(ApSelection, case.selection)
    s = case.state
    vendor = s.get("vendor") or {}
    name = vendor.get("name") or str(sel.from_email)
    first = name.split()[0] if vendor else "there"
    fact_block = await facts(session, case, purpose)
    classification = Situation(s["classification"]) if s.get("classification") else None
    ask = (
        _ASK.get(classification, "Reply to their payment question.")
        if classification
        else ("Reply to their payment question.")
    )
    subject = sel.subject.strip()
    if subject and not subject.lower().startswith("re:"):
        subject = f"Re: {subject}"
    return await drafting.compose(
        llm,
        # The reply goes to the candidate's address on file, else back to the sender
        to_email=vendor.get("email") or str(sel.from_email),
        to_name=name,
        subject=(subject or "Your invoice payment status")[:300],
        fact_block=fact_block or "",
        ask=ask,
        template_opening=f"Hi {first},\n\nThank you for your email. We have checked your "
        "invoice details against our records:",
        template_closing="We will keep you updated if anything changes.\n\nKind regards,",
    )


async def stage(session: AsyncSession, case: PodCase) -> str:
    """review -> reply -> close, as the case page's steps."""
    if case.status == CaseStatus.APPROVED:
        return "close"
    p = await progress.progress(session, case, REPLY)
    if p.request_sent:
        return "close"
    return "review" if p.open_tasks else "reply"


async def phase(session: AsyncSession, case: PodCase, blockers: list[str]) -> str:
    p = await progress.progress(session, case, REPLY)
    if p.open_tasks:
        return "review"
    if not p.request_sent:
        return "compose"
    return "ready"


async def summary(session: AsyncSession, case: PodCase) -> str | None:
    """e.g. "CAND-INV-1048 · Not due · due 19 Nov 2026"."""
    s = case.state
    bills = s.get("bills", [])
    numbers = ", ".join(b["number"] for b in bills) or ", ".join(s.get("missing", [])) or "-"
    due = f" · due {engine.nice(bills[0]['due'])}" if bills and bills[0].get("due") else ""
    return f"{numbers} · {s.get('label', '-')}{due}"


# --- actions ----------------------------------------------------------------------------------


async def _document(c: Ctx) -> SnapshotDocument:
    snap = await c.session.get(PodSnapshot, c.case.snapshot_id)
    assert snap is not None  # noqa: S101 - RESTRICT foreign key
    return snapshots.document(snap)


async def _rematch(c: Ctx, p: BaseModel) -> tuple[str, bool]:
    assert isinstance(p, RematchPayload)  # noqa: S101
    sel = selection.parse_selection(ApSelection, c.case.selection)
    sel = sel.model_copy(
        update={
            "cited": [n.strip() for n in p.invoice_numbers if n.strip()],
            "disputed": p.disputed,
            "read_by": "person",
        }
    )
    c.case.selection = plain(sel.model_dump(mode="json"))
    c.case.state = await compute(c.session, c.case, await _document(c), sel)
    await raise_review_tasks(c.session, c.case)
    cited = ", ".join(sel.cited) or "no invoice number"
    return f"Corrected the reading: {cited}{', disputed' if p.disputed else ''}", True


async def _escalate(c: Ctx, p: BaseModel) -> tuple[str, bool]:
    assert isinstance(p, EscalatePayload)  # noqa: S101
    if c.case.status in LOCKED_STATUSES:
        raise CaseActionError(f"{c.case.reference} is {c.case.status.value}.")
    system.raise_task(
        c.session,
        c.case,
        ReviewTaskKind.OTHER,
        f"Escalated to the Finance Admin by {c.user.full_name}: {p.reason.strip()}",
        subject="Escalated",
    )
    c.case.state = plain(
        {
            **c.case.state,
            "escalation": {"by": c.user.full_name, "at": utcnow(), "reason": p.reason.strip()},
        }
    )
    return f"Escalated to the Finance Admin: {p.reason.strip()}", True


ACTIONS = {
    "rematch": ActionSpec(
        RematchPayload, lambda c: need_status(c, DRAFT, "correct the reading"), _rematch
    ),
    "escalate": ActionSpec(EscalatePayload, lambda c: need_status(c, DRAFT, "escalate"), _escalate),
}
