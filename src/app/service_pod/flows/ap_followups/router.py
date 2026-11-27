import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, status

from src.app.common.context import RequestContextDep
from src.app.common.schemas import ErrorResponse
from src.app.core.db import SessionDep
from src.app.core.llm.base import LLMProvider
from src.app.core.llm.factory import get_llm_provider
from src.app.service_pod.core.access.service import PodAccessDep, for_workflow
from src.app.service_pod.core.cases.schemas import CaseDetail
from src.app.service_pod.core.cases.service import get_case
from src.app.service_pod.core.workflows import WorkflowKey
from src.app.service_pod.flows.ap_followups import intake, views
from src.app.service_pod.flows.ap_followups.schemas import (
    HoldIn,
    HoldOut,
    InboxItem,
    IntakeIn,
    ReleaseIn,
    TermsIn,
    TermsOut,
    Tower,
)

# Every endpoint here is this workflow's: only people given it
router = APIRouter(
    prefix="/ap",
    tags=["service pod: AP payment follow-ups"],
    dependencies=[for_workflow(WorkflowKey.AP_FOLLOWUPS)],
)

_ERRORS: dict[int | str, dict[str, Any]] = {
    code: {"model": ErrorResponse} for code in (403, 404, 409, 422)
}
LlmDep = Annotated[LLMProvider, Depends(get_llm_provider)]


@router.get("/inbox", response_model=list[InboxItem], responses=_ERRORS)
async def ap_inbox(
    session: SessionDep, _: PodAccessDep, include_closed: bool = False
) -> list[InboxItem]:
    """Candidate emails as cases, newest first, with where each stands."""
    return await views.inbox(session, include_closed)


@router.post(
    "/intake", response_model=CaseDetail, status_code=status.HTTP_201_CREATED, responses=_ERRORS
)
async def ap_intake(
    body: IntakeIn,
    session: SessionDep,
    access: PodAccessDep,
    ctx: RequestContextDep,
    llm: LlmDep,
) -> CaseDetail:
    """Log a candidate's email by hand (forwarded or pasted): matched, read and opened."""
    case = await intake.open_case(
        session,
        llm,
        from_email=str(body.from_email),
        subject=body.subject,
        body=body.body,
        message_id=None,
        raw=None,
        received_at=None,
        actor_id=access.user.id,
        ctx=ctx,
        entity_id=body.entity_id,
    )
    assert case is not None  # noqa: S101 - by hand, a case always opens (or it raises)
    return await get_case(session, access, case.id)


@router.get("/tower", response_model=Tower, responses=_ERRORS)
async def ap_tower(
    session: SessionDep, _: PodAccessDep, entity_id: Annotated[uuid.UUID | None, Query()] = None
) -> Tower:
    """The payment control tower: open AP by due date, today / 7 days / overdue, 14 days."""
    return await views.tower(session, entity_id)


@router.get("/terms", response_model=list[TermsOut], responses=_ERRORS)
async def ap_terms(session: SessionDep, access: PodAccessDep) -> list[TermsOut]:
    return await views.list_terms(session, access)


@router.put("/terms", response_model=TermsOut, responses=_ERRORS)
async def ap_set_terms(
    body: TermsIn, session: SessionDep, access: PodAccessDep, ctx: RequestContextDep
) -> TermsOut:
    """Record a supplier's signed payment terms (Finance Admin); they win over QuickBooks'."""
    return await views.set_terms(session, access, body, ctx)


@router.delete("/terms/{terms_id}", status_code=status.HTTP_204_NO_CONTENT, responses=_ERRORS)
async def ap_delete_terms(
    terms_id: uuid.UUID, session: SessionDep, access: PodAccessDep, ctx: RequestContextDep
) -> None:
    await views.delete_terms(session, access, terms_id, ctx)


@router.get("/holds", response_model=list[HoldOut], responses=_ERRORS)
async def ap_holds(session: SessionDep, access: PodAccessDep) -> list[HoldOut]:
    return await views.list_holds(session, access)


@router.post(
    "/holds", response_model=HoldOut, status_code=status.HTTP_201_CREATED, responses=_ERRORS
)
async def ap_place_hold(
    body: HoldIn, session: SessionDep, access: PodAccessDep, ctx: RequestContextDep
) -> HoldOut:
    """Hold a bill's payment (Finance Admin): its replies stay neutral until released."""
    return await views.place_hold(session, access, body, ctx)


@router.post("/holds/{hold_id}/release", response_model=HoldOut, responses=_ERRORS)
async def ap_release_hold(
    hold_id: uuid.UUID,
    body: ReleaseIn,
    session: SessionDep,
    access: PodAccessDep,
    ctx: RequestContextDep,
) -> HoldOut:
    return await views.release_hold(session, access, hold_id, body, ctx)
