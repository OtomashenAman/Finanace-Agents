import uuid

from fastapi import APIRouter, Path, Query

from src.app.core.db import SessionDep
from src.app.service_pod.core.access.service import PodAccessDep
from src.app.service_pod.core.trail import service
from src.app.service_pod.core.trail.schemas import CustomerTrail

router = APIRouter(tags=["service pod: customer trail"])


@router.get("/trail/customers/{customer_id}", response_model=CustomerTrail)
async def customer_trail(
    session: SessionDep,
    access: PodAccessDep,
    entity_id: uuid.UUID = Query(),
    customer_id: str = Path(min_length=1, max_length=100),
) -> CustomerTrail:
    """One customer end to end: invoices, collections, promises, bank receipts, the cash
    forecast and reported revenue, as one timeline with a plain-language summary."""
    return await service.customer_trail(session, access, entity_id, customer_id)
