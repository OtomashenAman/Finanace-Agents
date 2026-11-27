"""Record a model call in ai_calls, in its own transaction: a call that fails, or whose
answer is rejected, rolls back the caller's work but must still show on the monitoring
page. Recording never breaks the call it records."""

import logging

from src.app.core.db import get_sessionmaker
from src.app.monitoring.models import AiCall, AiCallStatus

log = logging.getLogger(__name__)


async def record_call(
    *,
    purpose: str,
    status: AiCallStatus,
    provider: str,
    model: str,
    error: str | None = None,
    input_tokens: int | None = None,
    output_tokens: int | None = None,
    cached_tokens: int | None = None,
    latency_ms: int | None = None,
) -> None:
    try:
        async with get_sessionmaker()() as session:
            session.add(
                AiCall(
                    purpose=purpose[:100],
                    status=status,
                    provider=provider[:50],
                    model=model[:100],
                    error=error[:500] if error else None,
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                    cached_tokens=cached_tokens,
                    latency_ms=latency_ms,
                )
            )
            await session.commit()
    except Exception:  # monitoring must never fail the work it watches
        log.exception("couldn't record an AI call (%s)", purpose)
