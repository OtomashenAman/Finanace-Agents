"""AP Payment Follow-ups (deck: Invoice-to-Response, Candidate Email Triage, Payment Control
Tower).

A case is one candidate / supplier email asking about payment. The sender is matched to a
vendor in the books, the invoices it cites to their bills, and each bill's position is worked
out from the books and the signed payment terms (engine, no AI): not due, due soon / today,
overdue, part-paid, paid, on hold, or terms unknown; missing / duplicate invoices, unknown
senders and disputes are flagged. The reply carries those facts between AI (or fixed) wording
and goes only once a person approves it. What needs a decision becomes a review task for the
Finance Admin, who also keeps the signed terms and payment holds, and sees all open AP by due
date in the control tower. The AI never initiates or promises a payment.

    spec.py     key, source data needed
    models.py   signed supplier terms, payment holds
    engine.py   due dates and situations (no AI)
    reading.py  the email -> invoice numbers, dispute
    intake.py   an email (mailbox or by hand) -> a case
    service.py  the case hooks: state, review tasks, the reply, actions
    views.py    inbox, control tower, terms, holds
    router.py   /pod/ap/...
"""

from src.app.service_pod.core.hooks import WorkflowHooks
from src.app.service_pod.core.registry import register
from src.app.service_pod.flows.ap_followups.router import router
from src.app.service_pod.flows.ap_followups.service import (
    ACTIONS,
    PURPOSES,
    after_create,
    blockers,
    compose,
    facts,
    on_create,
    phase,
    stage,
    summary,
)
from src.app.service_pod.flows.ap_followups.spec import SPEC

register(
    SPEC,
    WorkflowHooks(
        actions=ACTIONS,
        on_create=on_create,
        after_create=after_create,
        blockers=blockers,
        purposes=PURPOSES,
        facts=facts,
        compose=compose,
        stage=stage,
        phase=phase,
        summary=summary,
    ),
    router,
)
