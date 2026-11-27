"""AP Payment Follow-ups with the deck's six candidates (Invoice-to-Response, Candidate
Email Triage, Payment Control Tower), as of 6 Nov 2026. The AI is a fake; every rule after
it is the real code."""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from src.app.auth.models import UserRole
from src.app.core.llm.base import LLMError
from src.app.entities.models import LegalEntity
from src.app.service_pod.core.messaging.inbound import ParsedReply
from src.app.service_pod.core.snapshots.contract import SnapshotDocument
from src.app.service_pod.flows.ap_followups import engine, intake
from src.app.service_pod.flows.ap_followups import service as ap_service
from tests.conftest import ClientFactory, FakeLLM, MakeUser
from tests.service_pod.conftest import act, import_snapshot, snapshot_payload

TODAY = date(2026, 11, 6)
CHECKS = {"recipient": True, "mapping": True, "tone": True}
AARAV = "aarav.mehta@example.com"


def _vendor(vid: str, name: str, email: str, terms: str, days: int) -> dict[str, Any]:
    return {"id": vid, "name": name, "email": email, "terms": terms, "terms_days": days}


def _bill(bid: str, number: str, vendor: str, txn: str, amount: str, **kw: Any) -> dict[str, Any]:
    return {
        "id": bid,
        "number": number,
        "vendor_id": vendor,
        "txn_date": txn,
        "amount": amount,
        "balance": kw.pop("balance", amount),
        **kw,
    }


AP = {
    "vendors": [
        _vendor("V1", "Aarav Mehta", AARAV, "Net 30", 30),
        _vendor("V2", "Mia Chen", "mia.chen@example.com", "Net 15", 15),
        _vendor("V3", "Rohan Das", "rohan.das@example.com", "Net 30", 30),
        _vendor("V4", "Sara Khan", "sara.khan@example.com", "Net 30", 30),
        _vendor("V5", "Noah Patel", "noah.patel@example.com", "Net 15", 15),
        _vendor("V6", "Lina Roy", "lina.roy@example.com", "Net 30", 30),
    ],
    "bills": [
        # QuickBooks shows a later due date than the signed Net 30 gives: the terms win
        _bill("B1048", "CAND-INV-1048", "V1", "2026-10-20", "4800.00", due_date="2026-11-30"),
        _bill("B1001", "CAND-INV-1001", "V1", "2026-08-01", "4000.00", balance="0.00"),
        _bill("B1052", "INV-1052", "V2", "2026-10-22", "3200.00"),
        _bill("B1031", "INV-1031", "V3", "2026-10-03", "6500.00"),
        _bill("B1060", "INV-1060", "V4", "2026-10-22", "2100.00"),
        _bill("B1019", "INV-1019", "V5", "2026-10-26", "1900.00", balance="1000.00"),
        _bill("B1072", "INV-1072", "V6", "2026-10-15", "5000.00"),
    ],
    "bill_payments": [
        {
            "id": "P1",
            "vendor_id": "V5",
            "date": "2026-11-01",
            "amount": "900.00",
            "reference": "CHK-881",
            "applied": [{"bill_id": "B1019", "amount": "900.00"}],
        },
        {
            "id": "P2",
            "vendor_id": "V1",
            "date": "2026-08-31",
            "amount": "4000.00",
            "reference": "ACH-5521",
            "applied": [{"bill_id": "B1001", "amount": "4000.00"}],
        },
    ],
}


@pytest.fixture(autouse=True)
def on_the_6th(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ap_service, "today", lambda: TODAY)


@pytest.fixture
async def books(pod: AsyncClient, entity: LegalEntity) -> dict[str, Any]:
    r = await import_snapshot(pod, entity, snapshot_payload(**AP))
    assert r.status_code == 201, r.text
    return r.json()["snapshot"]  # type: ignore[no-any-return]


def _doc() -> SnapshotDocument:
    return SnapshotDocument.model_validate(snapshot_payload(**AP))


def _eval(vendor: str | None, cited: list[str], **kw: Any) -> dict[str, Any]:
    return engine.evaluate(
        _doc(), vendor, cited, kw.get("disputed", False), kw.get("signed"), kw.get("holds", {}),
        TODAY,
    )  # fmt: skip


# --- the rules -----------------------------------------------------------------------------


def test_each_candidates_situation() -> None:
    aarav = _eval("V1", ["CAND-INV-1048"])
    (b,) = aarav["bills"]
    assert (b["situation"], b["due"], b["days_to_due"]) == ("not_due", date(2026, 11, 19), 13)
    assert b["terms_source"] == "QuickBooks vendor"  # the bill has none of its own
    assert "QuickBooks shows due 30 Nov 2026" in b["notes"][0]
    assert aarav["match_confidence"].startswith("high")
    assert "not yet due" in engine.bill_sentence(b, "USD")
    assert "19 Nov 2026" in engine.bill_sentence(b, "USD")

    assert _eval("V2", ["INV-1052"])["classification"] == "due_today"
    assert _eval("V3", ["INV-1031"])["classification"] == "overdue"
    noah = _eval("V5", ["INV-1019"])
    assert noah["classification"] == "partial"
    assert noah["bills"][0]["payments"][0]["reference"] == "CHK-881"
    held = _eval("V6", ["INV-1072"], holds={"B1072": {"reason": "Timesheet query"}})
    assert held["classification"] == "on_hold"
    assert "under review" in engine.bill_sentence(held["bills"][0], "USD")
    paid = _eval("V1", ["CAND-INV-1001"])
    assert paid["classification"] == "paid"
    assert "ACH-5521" in engine.bill_sentence(paid["bills"][0], "USD")


def test_matching_finds_missing_duplicate_unknown_and_digits() -> None:
    sara = _eval("V4", ["INV-1066"])
    assert (sara["classification"], sara["missing"]) == ("missing", ["INV-1066"])
    # "1048" alone uniquely ends one of Aarav's bills
    by_digits = _eval("V1", ["1048"])
    assert by_digits["bills"][0]["number"] == "CAND-INV-1048"
    assert by_digits["match_confidence"].startswith("medium")
    # Someone else's invoice number is never matched for this sender
    assert _eval("V1", ["INV-1031"])["missing"] == ["INV-1031"]
    stranger = _eval(None, ["INV-1031"])
    assert (stranger["classification"], stranger["bills"]) == ("unknown_sender", [])
    # No number: what's open
    assert [x["number"] for x in _eval("V1", [])["bills"]] == ["CAND-INV-1048"]
    disputed = _eval("V5", ["INV-1019"], disputed=True)
    assert disputed["classification"] == "dispute"


def test_signed_terms_win_over_quickbooks() -> None:
    signed = {"net_days": 45, "agreement_ref": "MSA-2026-014"}
    (b,) = _eval("V1", ["CAND-INV-1048"], signed=signed)["bills"]
    assert (b["due"], b["terms"], b["terms_source"]) == (
        date(2026, 12, 4),
        "Net 45",
        "signed agreement",
    )


# --- the case ----------------------------------------------------------------------------


async def _intake(pod: AsyncClient, sender: str, subject: str, body: str) -> Any:
    return await pod.post(
        "/api/v1/pod/ap/intake", json={"from_email": sender, "subject": subject, "body": body}
    )


async def test_an_email_becomes_a_case_a_reply_and_closes(
    pod: AsyncClient, books: dict[str, Any], fake_llm: FakeLLM
) -> None:
    fake_llm.queue = [{"invoice_numbers": ["CAND-INV-1048"], "intent": "status"}]
    r = await _intake(
        pod, AARAV, "Payment of invoice", "Hi, can you confirm when my invoice CAND-INV-1048 "
        "will be paid?"
    )  # fmt: skip
    assert r.status_code == 201, r.text
    case = r.json()
    assert case["reference"].startswith("AP-")
    assert case["state"]["classification"] == "not_due"
    assert case["review_tasks"] == []
    assert case["selection"]["read_by"] == "ai"
    assert [(m["direction"], m["purpose"]) for m in case["messages"]] == [
        ("inbound", "candidate_query")
    ]

    # The same email again: the same case, not a second one
    fake_llm.queue = [{"invoice_numbers": ["CAND-INV-1048"], "intent": "status"}]
    again = await _intake(
        pod, AARAV, "Payment of invoice", "Hi, can you confirm when my invoice CAND-INV-1048 "
        "will be paid?"
    )  # fmt: skip
    assert again.json()["id"] == case["id"]

    fake_llm.output = {"opening": "Hi Aarav,\n\nThanks for checking in.", "closing": "Regards,"}
    r = await pod.post(
        f"/api/v1/pod/cases/{case['id']}/messages/compose",
        json={"purpose": "payment_status_reply"},
    )
    assert r.status_code == 200, r.text
    draft = r.json()
    assert draft["to_email"] == AARAV
    assert draft["subject"] == "Re: Payment of invoice"
    assert "not yet due" in draft["body"] and "19 Nov 2026" in draft["body"]
    assert "Net 30" in draft["body"]
    assert blockers(await _case(pod, case["id"]))  # nothing sent yet

    msg = (
        await pod.post(
            f"/api/v1/pod/cases/{case['id']}/messages",
            json={
                "audience": "customer",
                "purpose": "payment_status_reply",
                "to_email": draft["to_email"],
                "subject": draft["subject"],
                "body": draft["body"],
            },
        )
    ).json()
    sent = await pod.post(
        f"/api/v1/pod/messages/{msg['id']}/send",
        json={"expected_version": msg["version"], "checks": CHECKS},
    )
    assert sent.json()["status"] == "sent", sent.text
    case = await _case(pod, case["id"])
    assert case["blockers"] == []
    assert (await act(pod, case, "approve")).status_code == 200


async def _case(pod: AsyncClient, case_id: str) -> Any:
    return (await pod.get(f"/api/v1/pod/cases/{case_id}")).json()


def blockers(case: dict[str, Any]) -> list[str]:
    return case["blockers"]  # type: ignore[no-any-return]


async def test_exceptions_go_to_review(
    pod: AsyncClient, books: dict[str, Any], entity: LegalEntity, fake_llm: FakeLLM
) -> None:
    fake_llm.error = LLMError("no AI today")  # read without it: the fixed reading
    rohan = (await _intake(pod, "rohan.das@example.com", "INV-1031", "Still unpaid?")).json()
    assert rohan["state"]["classification"] == "overdue"
    assert [t["subject"] for t in rohan["review_tasks"]] == ["Overdue"]
    assert rohan["selection"]["read_by"] == "fixed"

    sara = (await _intake(pod, "sara.khan@example.com", "Invoice INV-1066", "Paid yet?")).json()
    assert sara["state"]["missing"] == ["INV-1066"]

    noah = (
        await _intake(
            pod,
            "noah.patel@example.com",
            "INV-1019",
            "The amount paid is incorrect, I was short paid.",
        )
    ).json()
    assert noah["state"]["classification"] == "dispute"
    assert noah["review_tasks"][0]["kind"] == "dispute"

    stranger = (await _intake(pod, "who@else.example", "INV-1031", "When?")).json()
    assert stranger["state"]["classification"] == "unknown_sender"
    assert stranger["state"]["bills"] == []  # nothing about Rohan's bill is shared

    # A person corrects the reading: Sara meant INV-1060
    case = await _case(pod, sara["id"])
    r = await act(pod, case, "rematch", invoice_numbers=["INV-1060"], disputed=False)
    assert r.status_code == 200, r.text
    assert r.json()["state"]["classification"] == "not_due"

    r = await act(pod, r.json(), "escalate", reason="Candidate is a key contractor")
    assert any(t["subject"] == "Escalated" for t in r.json()["review_tasks"])


async def test_mailbox_opens_cases_only_for_candidates(
    db: AsyncSession, pod: AsyncClient, books: dict[str, Any], fake_llm: FakeLLM
) -> None:
    fake_llm.error = LLMError("no AI")
    when = datetime(2026, 11, 6, 9, tzinfo=UTC)

    def mail(sender: str, mid: str) -> ParsedReply:
        return ParsedReply(sender, "Invoice INV-1052", "When will INV-1052 be paid?", mid, [])

    assert await intake.from_mailbox(
        db, mail("mia.chen@example.com", "<m1@x>"), "raw", when, fake_llm
    )
    assert await intake.from_mailbox(
        db, mail("mia.chen@example.com", "<m1@x>"), "raw", when, fake_llm
    )
    assert not await intake.from_mailbox(
        db, mail("spam@else.example", "<m2@x>"), "raw", when, fake_llm
    )
    inbox = (await pod.get("/api/v1/pod/ap/inbox")).json()
    assert [(i["candidate"], i["label"]) for i in inbox] == [("Mia Chen", "Due today")]


async def test_terms_holds_and_the_control_tower(
    pod: AsyncClient,
    books: dict[str, Any],
    entity: LegalEntity,
    make_user: MakeUser,
    signed_in_client: ClientFactory,
) -> None:
    tower = (await pod.get("/api/v1/pod/ap/tower")).json()
    assert tower["total_open"]["count"] == 6
    assert Decimal(tower["total_open"]["amount"]) == Decimal("22600")
    assert (tower["due_today"]["count"], tower["overdue"]["count"]) == (1, 1)
    assert Decimal(tower["due_7_days"]["amount"]) == 1000  # Noah's balance, due on the 10th
    assert [r["number"] for r in tower["rows"]][:2] == ["INV-1031", "INV-1052"]
    assert [d["day"] for d in tower["calendar"]] == [
        "2026-11-06", "2026-11-10", "2026-11-14", "2026-11-19"
    ]  # fmt: skip

    hold = await pod.post(
        "/api/v1/pod/ap/holds",
        json={"entity_id": str(entity.id), "bill_id": "B1072", "reason": "Timesheets disputed"},
    )
    assert hold.status_code == 201, hold.text
    again = await pod.post(
        "/api/v1/pod/ap/holds",
        json={"entity_id": str(entity.id), "bill_id": "B1072", "reason": "Second hold"},
    )
    assert again.status_code == 409
    rows = {r["number"]: r for r in (await pod.get("/api/v1/pod/ap/tower")).json()["rows"]}
    assert rows["INV-1072"]["situation"] == "on_hold"

    terms = await pod.put(
        "/api/v1/pod/ap/terms",
        json={
            "entity_id": str(entity.id),
            "vendor_id": "V1",
            "net_days": 45,
            "agreement_ref": "MSA-2026-014 signed 3 Mar 2026",
        },
    )
    assert terms.status_code == 200, terms.text
    rows = {r["number"]: r for r in (await pod.get("/api/v1/pod/ap/tower")).json()["rows"]}
    assert (rows["CAND-INV-1048"]["due"], rows["CAND-INV-1048"]["terms_source"]) == (
        "2026-12-04",
        "signed agreement",
    )

    accountant = await make_user("ap.clerk@example.com", UserRole.ACCOUNTANT)
    clerk = await signed_in_client(accountant)
    r = await clerk.put(
        "/api/v1/pod/ap/terms",
        json={
            "entity_id": str(entity.id),
            "vendor_id": "V1",
            "net_days": 10,
            "agreement_ref": "x" * 5,
        },
    )
    assert r.status_code == 403  # signed terms and holds are the Finance Admin's
