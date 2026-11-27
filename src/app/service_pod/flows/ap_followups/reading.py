"""What a candidate's email asks: the invoice numbers it cites and whether it disputes
something. The AI reads it when configured; every number it returns must appear in the email.
Without the AI (or when its reading is refused), a fixed reading: the candidate's own bill
numbers found in the text, invoice-like tokens, and dispute wording."""

import logging
import re
from typing import Literal

from pydantic import BaseModel, Field

from src.app.core.llm.base import LLMError, LLMProvider
from src.app.service_pod.common import ai
from src.app.service_pod.flows.ap_followups.engine import norm_number

PROMPT_VERSION = "ap_query/v1"
log = logging.getLogger(__name__)

# "Invoice no. INV-1066", "bill #1048", "#A-77": an invoice-like token has a digit in it
_TOKEN = re.compile(
    r"(?:\b(?:invoice|inv|bill)\b|#)\s*(?:no\.?|number|num)?\s*[:#-]?\s*"
    r"([A-Z0-9][A-Z0-9\-/]*\d[A-Z0-9\-/]*)",
    re.IGNORECASE,
)
_DISPUTE = re.compile(
    r"\b(dispute|disputed|incorrect|wrong (?:amount|rate|hours)|short[- ]?paid|underpaid|"
    r"not (?:the )?(?:right|correct) amount|overcharged|deduct(?:ed|ion))\b",
    re.IGNORECASE,
)


class QueryReading(BaseModel):
    invoice_numbers: list[str] = Field(
        description="Invoice / bill numbers the email mentions, exactly as written; none if "
        "it mentions none"
    )
    intent: Literal["status", "dispute", "other"] = Field(
        description="status: when will it be paid / was it paid; dispute: disagrees with an "
        "amount, a deduction or a rejection; other: anything else"
    )


def _problems(reading: QueryReading, text: str) -> list[str]:
    flat = norm_number(text)
    return [
        f"{n} isn't in the email" for n in reading.invoice_numbers if norm_number(n) not in flat
    ]


def known_in(text: str, known_numbers: list[str]) -> list[str]:
    """The candidate's own bill numbers that appear in the email."""
    flat = norm_number(text)
    return [n for n in known_numbers if len(norm_number(n)) >= 3 and norm_number(n) in flat]


def fixed_reading(text: str, known_numbers: list[str]) -> tuple[list[str], bool]:
    found = known_in(text, known_numbers)
    tokens = [m.strip("-/") for m in _TOKEN.findall(text)]
    # A token that is (part of) a known number is that number, not a second one
    extra = [t for t in tokens if not any(norm_number(t) in norm_number(k) for k in found)]
    cited = list(dict.fromkeys([*found, *extra]))
    return cited, bool(_DISPUTE.search(text))


async def read_query(
    llm: LLMProvider, subject: str, body: str, known_numbers: list[str]
) -> tuple[list[str], bool, str]:
    """(cited invoice numbers, disputed, how it was read: "ai" or "fixed")."""
    text = f"{subject}\n{body}"
    try:
        result = await ai.extract(
            llm,
            system=(
                "You read an email a contractor or supplier sent to the finance team about "
                "their invoices. List the invoice numbers it mentions, exactly as written, "
                "and say what it asks. Don't invent numbers."
            ),
            user=f"Subject: {subject}\n\n{body[:8000]}",
            schema=QueryReading,
            prompt_version=PROMPT_VERSION,
            validate=lambda r: _problems(r, text),
        )
    except (LLMError, ai.AiOutputRejectedError) as exc:
        log.info("AP query read without AI: %s", exc)
        cited, disputed = fixed_reading(text, known_numbers)
        return cited, disputed, "fixed"
    cited = list(dict.fromkeys(n.strip() for n in result.output.invoice_numbers if n.strip()))
    # The candidate's own numbers in the text count even if the model left one out
    known = known_in(text, known_numbers)
    cited = list(dict.fromkeys([*cited, *(k for k in known if k not in cited)]))
    return cited, result.output.intent == "dispute" or bool(_DISPUTE.search(text)), "ai"
