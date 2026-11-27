"""bill payment records: payments made to suppliers, synced from the books

Revision ID: 4b8e1c2d9f30
Revises: 88b39cb090ed
Create Date: 2026-11-27 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = '4b8e1c2d9f30'
down_revision: Union[str, Sequence[str], None] = '88b39cb090ed'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


OLD_TYPES = (
    "vendor", "bill", "purchase_order", "account", "customer", "invoice", "payment", "expense",
    "account_balance", "subledger_total", "period_result",
)
NEW_TYPES = (*OLD_TYPES, "bill_payment")


def _check(types: tuple[str, ...]) -> str:
    return "record_type IN ({})".format(", ".join(f"'{t}'" for t in types))


def upgrade() -> None:
    """Upgrade schema."""
    # The CHECK constraint lists the allowed record types (autogenerate doesn't see changes)
    op.drop_constraint(op.f("ck_finance_records_record_type"), "finance_records", type_="check")
    op.create_check_constraint("record_type", "finance_records", _check(NEW_TYPES))


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM finance_records WHERE record_type = 'bill_payment'")
    op.drop_constraint(op.f("ck_finance_records_record_type"), "finance_records", type_="check")
    op.create_check_constraint("record_type", "finance_records", _check(OLD_TYPES))
