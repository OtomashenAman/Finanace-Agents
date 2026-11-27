"""A candidate's email becomes a case: from the mailbox (the worker) or logged by hand.

The sender is matched to a vendor by the email address on file in the latest books of each
legal entity (several entities: the one whose bills the email cites). The email is read for
the invoice numbers it cites and a dispute, the case is opened on those books, and the email
is kept on the case as its first message, so the reply and any answer thread under it.

From the mailbox, only a known candidate's email opens a case; anything else is left alone.
By hand, an unknown sender still opens one (the review asks who they are).
"""

import hashlib
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.app.audit.service import record_event
from src.app.auth.models import User, UserRole
from src.app.common.clock import utcnow
from src.app.common.context import RequestContext
from src.app.core.config import get_settings
from src.app.core.llm.base import LLMProvider
from src.app.service_pod.common.canonical import plain
from src.app.service_pod.core.access.service import snapshot_scope
from src.app.service_pod.core.cases.exceptions import CaseSelectionError
from src.app.service_pod.core.cases.models import CaseStatus, PodCase
from src.app.service_pod.core.messaging.inbound import ParsedReply
from src.app.service_pod.core.messaging.models import Direction, MessageStatus, PodMessage
from src.app.service_pod.core.messaging.new_mail import on_new_mail
from src.app.service_pod.core.snapshots import service as snapshots
from src.app.service_pod.core.snapshots.contract import Collection, SnapshotDocument, Vendor
from src.app.service_pod.core.snapshots.models import PodSnapshot
from src.app.service_pod.core.workflows import WorkflowKey
from src.app.service_pod.flows.ap_followups import service
from src.app.service_pod.flows.ap_followups.engine import norm_number
from src.app.service_pod.flows.ap_followups.reading import read_query
from src.app.service_pod.flows.ap_followups.schemas import ApSelection

QUERY = "candidate_query"  # the purpose of the candidate's own email on the case
log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Books:
    snapshot: PodSnapshot
    doc: SnapshotDocument


async def latest_books(session: AsyncSession, entity_id: uuid.UUID | None = None) -> list[Books]:
    """The newest source of each legal entity that has vendors and bills (the viewer's)."""
    query = (
        select(PodSnapshot)
        .where(PodSnapshot.id.not_in(snapshots.archived_ids()), *snapshot_scope())
        .order_by(PodSnapshot.created_at.desc())
        .limit(200)
    )
    if entity_id is not None:
        query = query.where(PodSnapshot.entity_id == entity_id)
    seen: set[uuid.UUID] = set()
    out = []
    for snap in await session.scalars(query):
        covered = {Collection(c) for c in snap.coverage}
        if snap.entity_id in seen or not {Collection.VENDORS, Collection.BILLS} <= covered:
            continue
        seen.add(snap.entity_id)
        out.append(Books(snap, snapshots.document(snap)))
    return out


def _vendor_by_email(doc: SnapshotDocument, address: str) -> Vendor | None:
    return next(
        (v for v in doc.vendors or [] if v.email and v.email.lower() == address.lower()), None
    )


async def _owner(session: AsyncSession, actor_id: uuid.UUID | None) -> uuid.UUID | None:
    """Who a case from the mailbox belongs to: the first active Finance Admin."""
    if actor_id is not None:
        return actor_id
    return await session.scalar(
        select(User.id)
        .where(User.role == UserRole.FINANCE_ADMIN, User.is_active.is_(True))
        .order_by(User.created_at)
        .limit(1)
    )


async def open_case(
    session: AsyncSession,
    llm: LLMProvider,
    *,
    from_email: str,
    subject: str,
    body: str,
    message_id: str | None,
    raw: str | None,
    received_at: datetime | None,
    actor_id: uuid.UUID | None,
    ctx: RequestContext,
    entity_id: uuid.UUID | None = None,
) -> PodCase | None:
    """The case for this email (an email already taken in returns its case). None: from the
    mailbox and the sender isn't a candidate. Commits."""
    address = from_email.strip().lower()
    content_sha = hashlib.sha256(f"{address}\n{subject}\n{body}".encode()).hexdigest()
    message_id = message_id or f"<logged-{content_sha}@finance-pod>"
    existing = await session.scalar(
        select(PodMessage).where(
            PodMessage.purpose == QUERY,
            PodMessage.direction == Direction.INBOUND,
            PodMessage.internet_message_id == message_id,
        )
    )
    if existing is not None:
        return await session.get(PodCase, existing.case_id)

    books = await latest_books(session, entity_id)
    if not books:
        if actor_id is None:
            return None
        raise CaseSelectionError(
            "No source has vendors and bills yet: import QuickBooks accounts payable first."
        )
    matches = [(b, v) for b in books if (v := _vendor_by_email(b.doc, address)) is not None]
    if not matches and actor_id is None:
        log.info("mailbox: %s isn't a candidate in the books; left alone", address)
        return None

    # Read against the candidate's own bill numbers (the first entity's, refined below)
    def numbers(b: Books, v: Vendor | None) -> list[str]:
        return [x.number for x in b.doc.bills or [] if v is not None and x.vendor_id == v.id]

    first_books, first_vendor = matches[0] if matches else (books[0], None)
    cited, disputed, read_by = await read_query(
        llm, subject, body, numbers(first_books, first_vendor)
    )
    chosen, vendor = first_books, first_vendor
    if len(matches) > 1 and cited:
        # Several entities know this candidate: the one whose bills the email cites
        wanted = {norm_number(n) for n in cited}
        for b, v in matches:
            if wanted & {norm_number(n) for n in numbers(b, v)}:
                chosen, vendor = b, v
                break

    owner = await _owner(session, actor_id)
    if owner is None:
        log.warning("AP intake: no active Finance Admin to own a case from %s", address)
        return None
    sel = ApSelection(
        vendor_id=vendor.id if vendor else None,
        from_email=address,
        subject=subject[:300],
        body=body[:20_000],
        received_at=received_at,
        cited=cited[:20],
        disputed=disputed,
        read_by=read_by,
    )
    who = vendor.name if vendor else address
    case = PodCase(
        workflow=WorkflowKey.AP_FOLLOWUPS,
        entity_id=chosen.snapshot.entity_id,
        snapshot_id=chosen.snapshot.id,
        snapshot_sha=chosen.snapshot.sha256,
        owner_id=owner,
        title=f"{who}: {subject or 'payment question'}"[:200],
        status=CaseStatus.DRAFT,
        selection=plain(sel.model_dump(mode="json")),
        state={},
    )
    await service.on_create(session, case, chosen.doc, False)
    session.add(case)
    await session.flush()
    await service.after_create(session, case)
    session.add(
        PodMessage(
            case_id=case.id,
            direction=Direction.INBOUND,
            purpose=QUERY,
            status=MessageStatus.RECEIVED,
            to_email="",
            from_email=address,
            subject=subject[:300],
            body=body,
            artifact_ids=[],
            internet_message_id=message_id,
            thread_evidence="new",
            content_sha256=content_sha,
            raw=raw or body,
            received_at=received_at or utcnow(),
            created_by=actor_id,
        )
    )
    record_event(
        session,
        "pod.case_created",
        ctx,
        actor_id=actor_id,
        run=case.reference,
        case_id=str(case.id),
        workflow=WorkflowKey.AP_FOLLOWUPS.value,
        snapshot_sha=chosen.snapshot.sha256,
        summary=f"Opened {case.reference} (AP Payment Follow-ups) from {address}'s email: "
        f"{case.state.get('label')}",
    )
    await session.commit()
    return case


_MAILBOX = RequestContext(ip=None, user_agent="mailbox reader")


async def is_candidate(session: AsyncSession, sender: str) -> bool:
    """Whether mail from this address can open a case: a vendor's email in the latest books."""
    if not get_settings().ap_mailbox_intake:
        return False
    return any(_vendor_by_email(b.doc, sender) is not None for b in await latest_books(session))


@on_new_mail(is_candidate)
async def from_mailbox(
    session: AsyncSession, parsed: ParsedReply, raw: str, received_at: datetime, llm: LLMProvider
) -> bool:
    """A candidate's new email from the mailbox opens a case (anyone else's is left alone)."""
    if not get_settings().ap_mailbox_intake:
        return False
    case = await open_case(
        session,
        llm,
        from_email=parsed.from_email,
        subject=parsed.subject,
        body=parsed.body,
        message_id=parsed.message_id,
        raw=raw,
        received_at=received_at,
        actor_id=None,
        ctx=_MAILBOX,
    )
    return case is not None
