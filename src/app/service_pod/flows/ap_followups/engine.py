"""Where a candidate's invoice stands, from the books alone (no AI).

For each bill: the payment terms (the signed agreement recorded in the app wins, then the
Terms on the bill in QuickBooks, then the vendor's), the contractual due date (bill date +
net days; QuickBooks' own due date only when no terms are known), what was paid, any approved
hold, and one situation. For the case: whether the sender is a known candidate, which invoice
numbers they cite match a bill (exact number, or uniquely by its digits), which match none or
more than one, and the overall classification the reply and the review follow.

The sentences the reply carries for each bill are written here, from the figures: the AI
only writes the greeting and the closing, so it can't promise a date the terms don't give.
"""

import re
from datetime import date
from decimal import Decimal
from enum import StrEnum
from typing import Any

from src.app.service_pod.core.snapshots.contract import Bill, BillPayment, SnapshotDocument, Vendor

DUE_SOON_DAYS = 3
_NET = re.compile(r"\bnet\s*(\d{1,3})\b", re.IGNORECASE)
_DIGITS = re.compile(r"\d+")


class Situation(StrEnum):
    """One bill (the first eight) or the whole query (the rest)."""

    NOT_DUE = "not_due"
    DUE_SOON = "due_soon"
    DUE_TODAY = "due_today"
    OVERDUE = "overdue"
    PARTIAL = "partial"
    PAID = "paid"
    ON_HOLD = "on_hold"
    TERMS_UNKNOWN = "terms_unknown"
    UNKNOWN_SENDER = "unknown_sender"
    MISSING = "missing"
    DUPLICATE = "duplicate"
    DISPUTE = "dispute"


LABELS = {
    Situation.NOT_DUE: "Not due",
    Situation.DUE_SOON: "Due soon",
    Situation.DUE_TODAY: "Due today",
    Situation.OVERDUE: "Overdue",
    Situation.PARTIAL: "Part-paid",
    Situation.PAID: "Paid",
    Situation.ON_HOLD: "On hold",
    Situation.TERMS_UNKNOWN: "Terms unknown",
    Situation.UNKNOWN_SENDER: "Unknown sender",
    Situation.MISSING: "Missing invoice",
    Situation.DUPLICATE: "Duplicate match",
    Situation.DISPUTE: "Dispute",
}

# The query's classification: the most serious situation among its bills and findings
PRIORITY = [
    Situation.DISPUTE,
    Situation.UNKNOWN_SENDER,
    Situation.MISSING,
    Situation.DUPLICATE,
    Situation.ON_HOLD,
    Situation.TERMS_UNKNOWN,
    Situation.OVERDUE,
    Situation.PARTIAL,
    Situation.DUE_TODAY,
    Situation.DUE_SOON,
    Situation.NOT_DUE,
    Situation.PAID,
]

# A person must look before the reply goes (deck: route to the Finance Admin)
NEEDS_REVIEW = {
    Situation.DISPUTE: "The candidate disputes the invoice or the amount: a person resolves it.",
    Situation.UNKNOWN_SENDER: "The sender isn't a candidate / supplier in the books: confirm who "
    "they are before anything about an invoice is shared.",
    Situation.DUPLICATE: "An invoice number matches more than one bill: resolve which one it is.",
    Situation.ON_HOLD: "Payment is on an approved hold: the reply stays neutral; a person resolves "
    "the hold.",
    Situation.TERMS_UNKNOWN: "No payment terms are known for a bill: record the signed terms for "
    "this supplier, or confirm the due date.",
    Situation.OVERDUE: "An invoice is past its contractual due date: the Finance Admin confirms "
    "its payment status.",
}


def norm_number(number: str) -> str:
    return re.sub(r"[^a-z0-9]", "", number.lower())


def money(value: Decimal | str | float, currency: str) -> str:
    return f"{currency} {Decimal(str(value)):,.2f}"


def nice(day: date | str | None) -> str:
    if day is None:
        return "-"
    d = day if isinstance(day, date) else date.fromisoformat(str(day)[:10])
    return f"{d.day} {d.strftime('%b %Y')}"


def terms_of(
    bill: Bill, vendor: Vendor | None, signed: dict[str, Any] | None
) -> tuple[int | None, str | None, str]:
    """(net days, label, where they come from)."""
    if signed is not None:
        return int(signed["net_days"]), f"Net {signed['net_days']}", "signed agreement"
    for days, name, source in (
        (bill.terms_days, bill.terms, "QuickBooks bill"),
        (
            vendor.terms_days if vendor else None,
            vendor.terms if vendor else None,
            "QuickBooks vendor",
        ),
    ):
        if days is not None:
            return days, name or f"Net {days}", source
        if name and (m := _NET.search(name)):
            return int(m[1]), name, source
    return None, bill.terms or (vendor.terms if vendor else None), "none"


def evaluate_bill(
    bill: Bill,
    vendor: Vendor | None,
    signed: dict[str, Any] | None,
    hold: dict[str, Any] | None,
    payments: list[BillPayment],
    today: date,
) -> dict[str, Any]:
    days, label, source = terms_of(bill, vendor, signed)
    contractual = date.fromordinal(bill.txn_date.toordinal() + days) if days is not None else None
    due = contractual or bill.due_date
    paid = bill.amount - bill.balance
    paid_by = [
        {"date": p.date, "amount": a.amount, "reference": p.reference}
        for p in sorted(payments, key=lambda p: p.date)
        for a in p.applied
        if a.bill_id == bill.id
    ]
    if bill.balance <= 0:
        situation = Situation.PAID
    elif hold is not None:
        situation = Situation.ON_HOLD
    elif due is None:
        situation = Situation.TERMS_UNKNOWN
    elif due < today:
        situation = Situation.OVERDUE
    elif paid > 0:
        situation = Situation.PARTIAL
    elif due == today:
        situation = Situation.DUE_TODAY
    elif (due - today).days <= DUE_SOON_DAYS:
        situation = Situation.DUE_SOON
    else:
        situation = Situation.NOT_DUE
    notes = []
    if contractual and bill.due_date and contractual != bill.due_date:
        notes.append(
            f"QuickBooks shows due {nice(bill.due_date)}; the {source} terms give "
            f"{nice(contractual)}, which is used."
        )
    if days is None and bill.due_date:
        notes.append("No terms known: QuickBooks' own due date is used.")
    return {
        "id": bill.id,
        "number": bill.number,
        "amount": bill.amount,
        "balance": bill.balance,
        "paid": paid,
        "received": bill.txn_date,
        "terms": label,
        "terms_days": days,
        "terms_source": source,
        "agreement_ref": signed.get("agreement_ref") if signed else None,
        "quickbooks_due": bill.due_date,
        "due": due,
        "days_to_due": (due - today).days if due else None,
        "situation": situation.value,
        "hold": hold,
        "payments": paid_by,
        "notes": notes,
    }


def _match(number: str, bills: list[Bill]) -> tuple[list[Bill], str]:
    """The vendor's bills a cited number means, and how sure: "number" (the same number),
    "digits" (only one bill carries those digits at its end), or "" (none)."""
    key = norm_number(number)
    exact = [b for b in bills if norm_number(b.number) == key]
    if exact:
        return exact, "number"
    digits = "".join(_DIGITS.findall(number))
    if len(digits) >= 3:
        by_digits = [b for b in bills if "".join(_DIGITS.findall(b.number)).endswith(digits)]
        if len(by_digits) == 1:
            return by_digits, "digits"
    return [], ""


def evaluate(
    doc: SnapshotDocument,
    vendor_id: str | None,
    cited: list[str],
    disputed: bool,
    signed: dict[str, Any] | None,
    holds: dict[str, dict[str, Any]],
    today: date,
) -> dict[str, Any]:
    vendors = {v.id: v for v in doc.vendors or []}
    vendor = vendors.get(vendor_id) if vendor_id else None
    bills = [b for b in doc.bills or [] if vendor is not None and b.vendor_id == vendor.id]
    found: list[Bill] = []
    missing: list[str] = []
    duplicates: dict[str, list[str]] = {}
    how: set[str] = set()
    for number in dict.fromkeys(cited):
        matched, by = _match(number, bills)
        if not matched:
            missing.append(number)
        elif len(matched) > 1:
            duplicates[number] = [b.number for b in matched]
            found.extend(matched)
        else:
            found.extend(matched)
            how.add(by)
    if not cited and vendor is not None:
        # No number given: what's open, else the latest bill (they may ask about a paid one)
        found = sorted((b for b in bills if b.balance > 0), key=lambda b: b.txn_date)
        if not found and bills:
            found = [max(bills, key=lambda b: b.txn_date)]
    unique = list({b.id: b for b in found}.values())
    payments = [
        p for p in doc.bill_payments or [] if vendor is not None and p.vendor_id == vendor.id
    ]
    rows = [evaluate_bill(b, vendor, signed, holds.get(b.id), payments, today) for b in unique]
    findings = {Situation(r["situation"]) for r in rows}
    if vendor is None:
        findings.add(Situation.UNKNOWN_SENDER)
    if missing:
        findings.add(Situation.MISSING)
    if duplicates:
        findings.add(Situation.DUPLICATE)
    if disputed:
        findings.add(Situation.DISPUTE)
    classification = next((s for s in PRIORITY if s in findings), None)
    if vendor is None:
        confidence = "none: the sender isn't a candidate in the books"
    elif not cited:
        confidence = "sender only: no invoice number in the email"
    elif how == {"number"} and not missing:
        confidence = "high: sender + invoice number"
    elif found:
        confidence = "medium: sender + invoice digits"
    else:
        confidence = "low: sender only, the invoice cited isn't on record"
    return {
        "as_of": today,
        "books_as_of": doc.as_of,
        "currency": doc.currency,
        "vendor": (
            {"id": vendor.id, "name": vendor.name, "email": vendor.email, "terms": vendor.terms}
            if vendor
            else None
        ),
        "cited": cited,
        "bills": rows,
        "missing": missing,
        "duplicates": duplicates,
        "disputed": disputed,
        "classification": classification.value if classification else None,
        "label": LABELS[classification] if classification else "Nothing found",
        "match_confidence": confidence,
        "review": [NEEDS_REVIEW[s] for s in PRIORITY if s in findings and s in NEEDS_REVIEW],
        "total_open": sum((Decimal(str(r["balance"])) for r in rows), Decimal(0)),
    }


def bill_sentence(row: dict[str, Any], currency: str) -> str:
    """What the reply says about one bill: only figures from the books and the terms."""
    s = Situation(row["situation"])
    terms = f"the agreed {row['terms']} terms" if row.get("terms") else "the agreed terms"
    due, received = nice(row.get("due")), nice(row.get("received"))
    balance = money(row["balance"], currency)
    if s == Situation.PAID:
        last = row["payments"][-1] if row["payments"] else None
        if last:
            ref = f" (reference {last['reference']})" if last.get("reference") else ""
            return f"Paid in full: {money(last['amount'], currency)} on {nice(last['date'])}{ref}."
        return "Recorded as paid in full in our books."
    if s == Situation.ON_HOLD:
        return "This invoice is under review; we will update you once the review is complete."
    if s == Situation.TERMS_UNKNOWN:
        return "We are confirming its due date and will update you shortly."
    if s == Situation.OVERDUE:
        return (
            f"It was due on {due} under {terms}. We have flagged it as a priority with our "
            f"finance team. Open balance: {balance}."
        )
    if s == Situation.PARTIAL:
        paid = money(row["paid"], currency)
        return f"{paid} has been paid; {balance} remains open, due on {due} under {terms}."
    if s == Situation.DUE_TODAY:
        return f"It is due today, {due}, under {terms} (received {received})."
    if s == Situation.DUE_SOON:
        return (
            f"It is due on {due} under {terms} (received {received}): in {row['days_to_due']} days."
        )
    return (
        f"It is not yet due. It was received on {received} and, under {terms}, payment is "
        f"due on {due}."
    )
