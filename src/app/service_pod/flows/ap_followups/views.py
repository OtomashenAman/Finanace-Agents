"""The workflow's screens: the candidate inbox, the Finance Admin's payment control tower,
and what Finance records beside the books (signed supplier terms, approved holds)."""

import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.app.audit.service import record_event
from src.app.common.clock import utcnow
from src.app.common.context import RequestContext
from src.app.core.errors import AppError
from src.app.service_pod.common.people import names
from src.app.service_pod.core.access.service import PodAccess, case_scope, require_admin
from src.app.service_pod.core.cases.models import (
    LOCKED_STATUSES,
    CaseStatus,
    PodCase,
    PodReviewTask,
    ReviewTaskStatus,
)
from src.app.service_pod.core.messaging.models import Direction, MessageStatus, PodMessage
from src.app.service_pod.core.workflows import WorkflowKey
from src.app.service_pod.flows.ap_followups import engine
from src.app.service_pod.flows.ap_followups import service as ap
from src.app.service_pod.flows.ap_followups.engine import Situation
from src.app.service_pod.flows.ap_followups.intake import latest_books
from src.app.service_pod.flows.ap_followups.models import PodApHold, PodSupplierTerms
from src.app.service_pod.flows.ap_followups.schemas import (
    CaseLink,
    HoldIn,
    HoldOut,
    InboxItem,
    ReleaseIn,
    TermsIn,
    TermsOut,
    Tower,
    TowerDay,
    TowerRow,
    TowerTile,
)

CALENDAR_DAYS = 14


class ApNotFoundError(AppError):
    status_code = 404
    code = "ap_not_found"
    message = "Not found in the books you can see."


class HoldConflictError(AppError):
    status_code = 409
    code = "ap_hold_conflict"
    message = "This bill already has an active hold."


async def _open_cases(session: AsyncSession) -> list[PodCase]:
    return list(
        await session.scalars(
            select(PodCase)
            .where(
                PodCase.workflow == WorkflowKey.AP_FOLLOWUPS,
                PodCase.status.not_in(LOCKED_STATUSES),
                *case_scope(),
            )
            .order_by(PodCase.created_at.desc())
        )
    )


async def inbox(session: AsyncSession, include_closed: bool = False) -> list[InboxItem]:
    """Every candidate email as a case, newest first, with where it stands."""
    query = select(PodCase).where(PodCase.workflow == WorkflowKey.AP_FOLLOWUPS, *case_scope())
    if not include_closed:
        query = query.where(PodCase.status != CaseStatus.CANCELLED)
    cases = list(await session.scalars(query.order_by(PodCase.created_at.desc()).limit(300)))
    ids = [c.id for c in cases]
    replied = set(
        await session.scalars(
            select(PodMessage.case_id).where(
                PodMessage.case_id.in_(ids),
                PodMessage.direction == Direction.OUTBOUND,
                PodMessage.purpose == ap.REPLY,
                PodMessage.status == MessageStatus.SENT,
            )
        )
    )
    tasks = dict(
        (
            await session.execute(
                select(PodReviewTask.case_id, func.count())
                .where(
                    PodReviewTask.case_id.in_(ids), PodReviewTask.status == ReviewTaskStatus.OPEN
                )
                .group_by(PodReviewTask.case_id)
            )
        ).all()
    )
    out = []
    for c in cases:
        s, sel = c.state, c.selection
        bills = s.get("bills", [])
        first = bills[0] if bills else None
        out.append(
            InboxItem(
                case=CaseLink(id=c.id, reference=c.reference, status=c.status),
                candidate=(s.get("vendor") or {}).get("name") or str(sel.get("from_email")),
                from_email=str(sel.get("from_email", "")),
                subject=str(sel.get("subject", "")),
                received_at=sel.get("received_at"),
                invoices=[b["number"] for b in bills] or list(s.get("missing", [])),
                amount=Decimal(str(first["amount"])) if first else None,
                currency=str(s.get("currency") or ""),
                classification=s.get("classification"),
                label=str(s.get("label", "")),
                due=first.get("due") if first else None,
                replied=c.id in replied,
                open_tasks=tasks.get(c.id, 0),
            )
        )
    return out


def _tile(rows: list[TowerRow]) -> TowerTile:
    return TowerTile(amount=sum((r.balance for r in rows), Decimal(0)), count=len(rows))


async def tower(session: AsyncSession, entity_id: uuid.UUID | None) -> Tower:
    """Open AP by due date across the books the viewer sees: what is payable, how much and
    when. Due dates follow the signed terms (else the bill's / vendor's in QuickBooks)."""
    now = ap.today()
    books = await latest_books(session, entity_id)
    by_bill: dict[str, CaseLink] = {}
    for c in await _open_cases(session):
        for b in c.state.get("bills", []):
            by_bill.setdefault(
                f"{c.entity_id}:{b['id']}",
                CaseLink(id=c.id, reference=c.reference, status=c.status),
            )
    rows: list[TowerRow] = []
    currencies = set()
    for b in books:
        doc, entity = b.doc, b.snapshot.entity_id
        currencies.add(doc.currency)
        vendors = {v.id: v for v in doc.vendors or []}
        signed = {
            t.vendor_id: {"net_days": t.net_days, "agreement_ref": t.agreement_ref}
            for t in await session.scalars(
                select(PodSupplierTerms).where(PodSupplierTerms.entity_id == entity)
            )
        }
        holds = {
            h.bill_id: {"reason": h.reason}
            for h in await session.scalars(
                select(PodApHold).where(
                    PodApHold.entity_id == entity, PodApHold.released_at.is_(None)
                )
            )
        }
        for bill in doc.bills or []:
            if bill.balance <= 0:
                continue
            vendor = vendors.get(bill.vendor_id)
            r = engine.evaluate_bill(
                bill, vendor, signed.get(bill.vendor_id), holds.get(bill.id), [], now
            )
            rows.append(
                TowerRow(
                    entity_id=entity,
                    entity_code=doc.entity,
                    vendor_id=bill.vendor_id,
                    candidate=vendor.name if vendor else bill.vendor_id,
                    bill_id=bill.id,
                    number=bill.number,
                    amount=bill.amount,
                    balance=bill.balance,
                    paid=r["paid"],
                    terms=r["terms"],
                    terms_source=r["terms_source"],
                    received=bill.txn_date,
                    due=r["due"],
                    days_to_due=r["days_to_due"],
                    situation=r["situation"],
                    label=engine.LABELS[Situation(r["situation"])],
                    hold_reason=(r["hold"] or {}).get("reason"),
                    case=by_bill.get(f"{entity}:{bill.id}"),
                )
            )
    rows.sort(key=lambda r: (r.due is None, r.due or date.max, r.candidate))
    with_due = [r for r in rows if r.days_to_due is not None]
    calendar: dict[date, list[TowerRow]] = {}
    for row in with_due:
        if row.due and 0 <= (row.due - now).days < CALENDAR_DAYS:
            calendar.setdefault(row.due, []).append(row)
    return Tower(
        as_of=now,
        books_as_of=max((b.doc.as_of for b in books), default=None),
        currency=currencies.pop() if len(currencies) == 1 else None,
        total_open=_tile(rows),
        due_7_days=_tile([r for r in with_due if 0 < (r.days_to_due or 0) <= 7]),
        due_today=_tile([r for r in with_due if r.days_to_due == 0]),
        overdue=_tile([r for r in with_due if (r.days_to_due or 0) < 0]),
        rows=rows,
        calendar=[
            TowerDay(day=d, amount=_tile(rs).amount, count=len(rs))
            for d, rs in sorted(calendar.items())
        ],
        entities=sorted(b.doc.entity for b in books),
    )


# --- signed terms -----------------------------------------------------------------------------


async def _terms_out(session: AsyncSession, rows: list[PodSupplierTerms]) -> list[TermsOut]:
    people = await names(session, (r.set_by for r in rows))
    return [
        TermsOut(
            id=r.id,
            entity_id=r.entity_id,
            vendor_id=r.vendor_id,
            vendor_name=r.vendor_name,
            net_days=r.net_days,
            agreement_ref=r.agreement_ref,
            note=r.note,
            set_by=people.get(r.set_by, "?"),
            updated_at=r.updated_at,
        )
        for r in rows
    ]


def _visible(access: PodAccess, entity_id: uuid.UUID) -> None:
    if access.entity_ids is not None and entity_id not in access.entity_ids:
        raise ApNotFoundError


async def list_terms(session: AsyncSession, access: PodAccess) -> list[TermsOut]:
    query = select(PodSupplierTerms).order_by(PodSupplierTerms.vendor_name)
    if access.entity_ids is not None:
        query = query.where(PodSupplierTerms.entity_id.in_(access.entity_ids))
    return await _terms_out(session, list(await session.scalars(query)))


async def set_terms(
    session: AsyncSession, access: PodAccess, body: TermsIn, ctx: RequestContext
) -> TermsOut:
    """The signed agreement's terms for a supplier (Finance Admin): they win over QuickBooks'."""
    require_admin(access)
    _visible(access, body.entity_id)
    books = await latest_books(session, body.entity_id)
    vendor = next((v for b in books for v in b.doc.vendors or [] if v.id == body.vendor_id), None)
    if vendor is None:
        raise ApNotFoundError("That vendor isn't in the entity's latest books.")
    row = await session.scalar(
        select(PodSupplierTerms).where(
            PodSupplierTerms.entity_id == body.entity_id,
            PodSupplierTerms.vendor_id == body.vendor_id,
        )
    )
    if row is None:
        row = PodSupplierTerms(entity_id=body.entity_id, vendor_id=body.vendor_id)
        session.add(row)
    row.vendor_name = vendor.name
    row.net_days = body.net_days
    row.agreement_ref = body.agreement_ref.strip()
    row.note = (body.note or "").strip() or None
    row.set_by = access.user.id
    record_event(
        session,
        "pod.ap_terms_set",
        ctx,
        actor_id=access.user.id,
        summary=f"Signed terms for {vendor.name}: Net {body.net_days} ({row.agreement_ref})",
    )
    await session.commit()
    await session.refresh(row)
    return (await _terms_out(session, [row]))[0]


async def delete_terms(
    session: AsyncSession, access: PodAccess, terms_id: uuid.UUID, ctx: RequestContext
) -> None:
    require_admin(access)
    row = await session.get(PodSupplierTerms, terms_id)
    if row is None:
        raise ApNotFoundError
    _visible(access, row.entity_id)
    record_event(
        session,
        "pod.ap_terms_removed",
        ctx,
        actor_id=access.user.id,
        summary=f"Removed the signed terms for {row.vendor_name}: QuickBooks' terms apply again",
    )
    await session.delete(row)
    await session.commit()


# --- holds ---------------------------------------------------------------------------------------


async def _holds_out(session: AsyncSession, rows: list[PodApHold]) -> list[HoldOut]:
    people = await names(
        session, [r.placed_by for r in rows] + [r.released_by for r in rows if r.released_by]
    )
    return [
        HoldOut(
            id=r.id,
            entity_id=r.entity_id,
            bill_id=r.bill_id,
            bill_number=r.bill_number,
            vendor_id=r.vendor_id,
            reason=r.reason,
            placed_by=people.get(r.placed_by, "?"),
            created_at=r.created_at,
            released_at=r.released_at,
            released_by=people.get(r.released_by) if r.released_by else None,
            release_note=r.release_note,
        )
        for r in rows
    ]


async def list_holds(session: AsyncSession, access: PodAccess) -> list[HoldOut]:
    query = select(PodApHold).order_by(PodApHold.created_at.desc()).limit(300)
    if access.entity_ids is not None:
        query = query.where(PodApHold.entity_id.in_(access.entity_ids))
    return await _holds_out(session, list(await session.scalars(query)))


async def place_hold(
    session: AsyncSession, access: PodAccess, body: HoldIn, ctx: RequestContext
) -> HoldOut:
    """An approved hold on paying a bill (Finance Admin). Replies about it stay neutral."""
    require_admin(access)
    _visible(access, body.entity_id)
    books = await latest_books(session, body.entity_id)
    bill = next((x for b in books for x in b.doc.bills or [] if x.id == body.bill_id), None)
    if bill is None:
        raise ApNotFoundError("That bill isn't in the entity's latest books.")
    active = await session.scalar(
        select(PodApHold.id).where(
            PodApHold.entity_id == body.entity_id,
            PodApHold.bill_id == body.bill_id,
            PodApHold.released_at.is_(None),
        )
    )
    if active is not None:
        raise HoldConflictError
    row = PodApHold(
        entity_id=body.entity_id,
        bill_id=bill.id,
        bill_number=bill.number,
        vendor_id=bill.vendor_id,
        reason=body.reason.strip(),
        placed_by=access.user.id,
    )
    session.add(row)
    record_event(
        session,
        "pod.ap_hold_placed",
        ctx,
        actor_id=access.user.id,
        summary=f"Hold on paying bill {bill.number}: {row.reason}",
    )
    await session.commit()
    await session.refresh(row)
    return (await _holds_out(session, [row]))[0]


async def release_hold(
    session: AsyncSession,
    access: PodAccess,
    hold_id: uuid.UUID,
    body: ReleaseIn,
    ctx: RequestContext,
) -> HoldOut:
    require_admin(access)
    row = await session.get(PodApHold, hold_id, with_for_update=True)
    if row is None:
        raise ApNotFoundError
    _visible(access, row.entity_id)
    if row.released_at is not None:
        raise HoldConflictError("This hold is already released.")
    row.released_at = utcnow()
    row.released_by = access.user.id
    row.release_note = body.note.strip()
    record_event(
        session,
        "pod.ap_hold_released",
        ctx,
        actor_id=access.user.id,
        summary=f"Released the hold on bill {row.bill_number}: {row.release_note}",
    )
    await session.commit()
    await session.refresh(row)
    return (await _holds_out(session, [row]))[0]
