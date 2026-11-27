"""The customer trail: one customer's invoices, collections, promises and the rest, joined."""

import uuid
from itertools import pairwise
from typing import Any

from httpx import AsyncClient

from src.app.entities.models import LegalEntity
from tests.service_pod.conftest import act


async def _ok(r: Any) -> dict[str, Any]:
    assert r.status_code == 200, r.text
    return r.json()  # type: ignore[no-any-return]


async def test_customer_trail_connects_the_agents(
    pod: AsyncClient, entity: LegalEntity, answered_ar_case: dict[str, Any]
) -> None:
    case = answered_ar_case
    case = await _ok(
        await act(
            pod,
            case,
            "propose_commitment",
            invoice_id="I101",
            amount="9000",
            expected_date="2026-11-20",
            quote="We will pay 9,000 on 20 November.",
        )
    )
    (promise,) = case["commitments"]
    case = await _ok(
        await act(pod, case, "decide_commitment", commitment_id=promise["id"], decision="approved")
    )

    r = await pod.get(f"/api/v1/pod/trail/customers/C1?entity_id={entity.id}")
    trail = await _ok(r)
    assert trail["name"] == "Harbor Distribution"
    assert [c["id"] for c in trail["cases"]] == [case["id"]]

    stages = {s["key"]: s for s in trail["stages"]}
    assert stages["invoiced"]["status"] == "done"
    assert stages["chased"]["status"] == "done"
    assert stages["promised"]["status"] == "done"
    assert stages["reconciled"]["status"] == "not_started"

    kinds = [e["kind"] for e in trail["events"]]
    for kind in ("invoice_issued", "case_opened", "email_sent", "reply_received"):
        assert kind in kinds, kind
    assert kinds.index("promise_made") < kinds.index("promise_approved")
    assert all(a["at"] <= b["at"] for a, b in pairwise(trail["events"]))

    i101 = next(i for i in trail["invoices"] if i["id"] == "I101")
    assert i101["promised"] == "9000.00" and case["id"] in i101["case_ids"]
    assert any("Harbor Distribution promised" in line for line in trail["summary"])

    # Invoice lines elsewhere name the customer too
    dashboard = (await pod.get("/api/v1/pod/dashboard")).json()
    promises = [p for key in ("due_this_week", "overdue_promises") for p in dashboard.get(key, [])]
    assert all(p.get("customer") == "Harbor Distribution" for p in promises)


async def test_unknown_customer_or_entity(pod: AsyncClient, entity: LegalEntity) -> None:
    r = await pod.get(f"/api/v1/pod/trail/customers/NOPE?entity_id={entity.id}")
    assert r.status_code == 404
    r = await pod.get(f"/api/v1/pod/trail/customers/C1?entity_id={uuid.uuid4()}")
    assert r.status_code == 404
