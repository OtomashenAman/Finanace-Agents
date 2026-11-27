"""AI (LLM) call monitoring for Finance Admins, computed on every request from both places
model calls are recorded: run_narratives (Agent Catalog: each one explains a run) and
ai_calls (Service POD and Finance POD agents: reading replies and statements, drafting mail,
commentary). Tokens, latency, failures and guard notes; nothing here changes data.
"""

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import (
    Date,
    Select,
    String,
    Subquery,
    cast,
    func,
    literal,
    null,
    select,
    union_all,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from src.app.agent_catalog.models import Agent
from src.app.agent_catalog.runs.models import AgentRun, RunNarrative
from src.app.common.clock import utcnow
from src.app.monitoring.models import AiCall
from src.app.monitoring.schemas import (
    LlmBreakdown,
    LlmCall,
    LlmCallRun,
    LlmDay,
    LlmSummary,
    LlmTotals,
)

RECENT = 20
FAILED = ("failed", "rejected")

# ai_calls' purpose is its prompt version ("ar_reply/v2"): the part before "/" names it
PURPOSES = {
    "ap_query": "AP Follow-ups · reading candidate emails",
    "ar_reply": "AR Collections · reading replies",
    "bank_reply": "Bank Reconciliation · reading replies",
    "bank_statement": "Bank statements · reading",
    "pod_wording": "Service POD · email drafting",
    "pod_email_assist": "Service POD · email assistant",
    "fpa_commentary": "FP&A / Reporting · commentary",
    "fpod_client_onboarding": "Finance POD · client onboarding",
    "fpod_vendor_query": "Finance POD · vendor queries",
    "fpod_coding": "Finance POD · invoice coding",
    "fpod_draft": "Finance POD · drafting",
    "fpod_invoice": "Finance POD · invoice capture",
}


def _purpose_label(key: str) -> str:
    return PURPOSES.get(key, key.replace("_", " ").capitalize())


def _calls() -> Subquery:
    """Every model call, from both tables, in one shape."""
    narratives = (
        select(
            RunNarrative.id.label("id"),
            RunNarrative.created_at.label("created_at"),
            cast(RunNarrative.status, String).label("status"),
            RunNarrative.provider.label("provider"),
            RunNarrative.model.label("model"),
            RunNarrative.prompt_version.label("prompt_version"),
            RunNarrative.input_tokens.label("input_tokens"),
            RunNarrative.output_tokens.label("output_tokens"),
            RunNarrative.cached_tokens.label("cached_tokens"),
            RunNarrative.latency_ms.label("latency_ms"),
            RunNarrative.guard_warnings.label("guard_warnings"),
            RunNarrative.error.label("error"),
            Agent.key.label("source_key"),
            Agent.short_name.label("source_name"),
            AgentRun.id.label("run_id"),
            AgentRun.reference_sql().label("run_reference"),
        )
        .join(AgentRun, AgentRun.id == RunNarrative.run_id)
        .join(Agent, Agent.id == AgentRun.agent_id)
    )
    purpose_key = func.split_part(AiCall.purpose, "/", 1)
    pod = select(
        AiCall.id,
        AiCall.created_at,
        cast(AiCall.status, String),
        AiCall.provider,
        AiCall.model,
        AiCall.purpose,
        AiCall.input_tokens,
        AiCall.output_tokens,
        AiCall.cached_tokens,
        AiCall.latency_ms,
        cast(literal("[]"), JSONB),
        AiCall.error,
        purpose_key,
        purpose_key,
        null(),
        null(),
    )
    return union_all(narratives, pod).subquery("calls")


def _ms(value: Any) -> int | None:
    return round(value) if value is not None else None


def _aggregates(c: Subquery) -> tuple[Any, ...]:
    return (
        func.count(),
        func.count().filter(c.c.status.in_(FAILED)),
        func.coalesce(func.sum(c.c.input_tokens), 0),
        func.coalesce(func.sum(c.c.output_tokens), 0),
        func.avg(c.c.latency_ms),
    )


def _call_out(row: Any) -> LlmCall:
    is_run = row.run_id is not None
    return LlmCall(
        id=row.id,
        created_at=row.created_at,
        status=row.status,
        provider=row.provider,
        model=row.model,
        prompt_version=row.prompt_version,
        source=row.source_name if is_run else _purpose_label(row.source_key),
        run=LlmCallRun(
            id=row.run_id,
            reference=row.run_reference,
            agent_key=row.source_key,
            agent_name=row.source_name,
        )
        if is_run
        else None,
        input_tokens=row.input_tokens,
        output_tokens=row.output_tokens,
        latency_ms=row.latency_ms,
        guard_warnings=list(row.guard_warnings or []),
        error=row.error,
    )


def _recent(c: Subquery, since: datetime) -> Select[Any]:
    return select(c).where(c.c.created_at >= since).order_by(c.c.created_at.desc()).limit(RECENT)


async def health_line(session: AsyncSession) -> str:
    """For the admin overview, e.g. "Guarded · 42 calls, 2% failed (7 days)"."""
    c = _calls()
    since = utcnow() - timedelta(days=7)
    calls, failed = (
        await session.execute(
            select(func.count(), func.count().filter(c.c.status.in_(FAILED))).where(
                c.c.created_at >= since
            )
        )
    ).one()
    if not calls:
        return "Guarded · no calls in 7 days"
    return f"Guarded · {calls} calls, {failed / calls:.0%} failed (7 days)"


async def summary(session: AsyncSession, days: int) -> LlmSummary:
    c = _calls()
    now = utcnow()
    today = now.astimezone(UTC).date()
    first_day = today - timedelta(days=days - 1)
    since = datetime.combine(first_day, datetime.min.time(), UTC)
    in_window = c.c.created_at >= since
    p95 = func.percentile_cont(0.95).within_group(c.c.latency_ms)
    warned = func.jsonb_array_length(c.c.guard_warnings) > 0

    row = (
        await session.execute(
            select(
                *_aggregates(c),
                func.count().filter(c.c.status == "ok"),
                func.count().filter(c.c.status == "not_configured"),
                func.count().filter(warned),
                func.coalesce(func.sum(c.c.cached_tokens), 0),
                p95,
            ).where(in_window)
        )
    ).one()
    (
        calls,
        failed,
        tokens_in,
        tokens_out,
        avg_latency,
        ok,
        not_configured,
        flagged,
        cached,
        p95_ms,
    ) = row
    totals = LlmTotals(
        calls=calls,
        ok=ok,
        failed=failed,
        not_configured=not_configured,
        failure_rate=failed / calls if calls else 0.0,
        with_guard_warnings=flagged,
        input_tokens=tokens_in,
        output_tokens=tokens_out,
        cached_tokens=cached,
        avg_latency_ms=_ms(avg_latency),
        p95_latency_ms=_ms(p95_ms),
    )

    day = cast(func.timezone("UTC", c.c.created_at), Date)
    per_day = {
        d: (n, f, i, o, p)
        for d, n, f, i, o, _avg, p in await session.execute(
            select(day, *_aggregates(c), p95).where(in_window).group_by(day)
        )
    }
    daily = []
    for offset in range(days):
        d = first_day + timedelta(days=offset)
        n, f, i, o, p = per_day.get(d, (0, 0, 0, 0, None))
        daily.append(
            LlmDay(day=d, calls=n, failed=f, input_tokens=i, output_tokens=o, p95_latency_ms=_ms(p))
        )

    by_model = [
        LlmBreakdown(
            key=model,
            label=f"{model} ({provider})",
            calls=n,
            failed=f,
            input_tokens=i,
            output_tokens=o,
            avg_latency_ms=_ms(a),
        )
        for model, provider, n, f, i, o, a in await session.execute(
            select(c.c.model, c.c.provider, *_aggregates(c))
            .where(in_window)
            .group_by(c.c.model, c.c.provider)
            .order_by(func.count().desc())
        )
    ]
    is_run = c.c.run_id.is_not(None)
    by_agent = [
        LlmBreakdown(
            key=key,
            label=name if from_run else _purpose_label(key),
            calls=n,
            failed=f,
            input_tokens=i,
            output_tokens=o,
            avg_latency_ms=_ms(a),
        )
        for key, name, from_run, n, f, i, o, a in await session.execute(
            select(c.c.source_key, c.c.source_name, is_run, *_aggregates(c))
            .where(in_window)
            .group_by(c.c.source_key, c.c.source_name, is_run)
            .order_by(func.count().desc())
        )
    ]

    failures = await session.execute(
        _recent(c, since).where(c.c.status.in_((*FAILED, "not_configured")))
    )
    recent = await session.execute(_recent(c, since))
    return LlmSummary(
        days=days,
        since=since,
        totals=totals,
        daily=daily,
        by_model=by_model,
        by_agent=by_agent,
        recent_failures=[_call_out(r) for r in failures],
        recent_calls=[_call_out(r) for r in recent],
    )
