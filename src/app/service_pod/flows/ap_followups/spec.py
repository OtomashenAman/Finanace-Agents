from src.app.service_pod.core.snapshots.contract import Collection
from src.app.service_pod.core.workflows import WorkflowKey, WorkflowSpec

SPEC = WorkflowSpec(
    key=WorkflowKey.AP_FOLLOWUPS,
    name="AP Payment Follow-ups",
    prefix="AP",
    description=(
        "Candidate and supplier payment questions answered from the bill in QuickBooks and "
        "the signed payment terms: matched, classified, drafted for approval."
    ),
    required=frozenset({Collection.VENDORS, Collection.BILLS}),
)
