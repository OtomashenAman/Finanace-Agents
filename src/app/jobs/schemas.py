import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel

from src.app.jobs.models import JobStatus


class KindCounts(BaseModel):
    kind: str
    queued: int
    running: int
    succeeded: int
    failed: int


class JobOut(BaseModel):
    id: uuid.UUID
    kind: str
    status: JobStatus
    attempts: int
    max_attempts: int
    last_error: str | None
    payload: dict[str, Any]
    created_at: datetime
    run_after: datetime
    finished_at: datetime | None
    # Where it came from, when it's about a run (for a link)
    run_reference: str | None
    run_link: str | None


class RecurringCheck(BaseModel):
    """A job the worker runs every N seconds (e.g. reading the mailbox). One failed run isn't
    an incident: the next run tries again. What matters is whether it works now."""

    kind: str
    interval_seconds: int
    # healthy: the last run worked · blip: the last 1-2 runs failed · failing: 3+ in a row ·
    # idle: hasn't run yet
    status: Literal["healthy", "blip", "failing", "idle"]
    last_success_at: datetime | None
    last_failure_at: datetime | None
    last_error: str | None
    failing_streak: int  # failed runs since the last one that worked
    runs_24h: int
    failed_24h: int


class QueueSummary(BaseModel):
    queued: int
    running: int
    failed: int  # all time
    failed_24h: int
    succeeded_24h: int
    oldest_queued_seconds: int | None  # how long the longest-waiting due job has waited
    by_kind: list[KindCounts]
    checks: list[RecurringCheck]  # the periodic jobs' health
    failures: list[JobOut]  # one-off jobs that failed for good, newest first
    retrying: list[JobOut]  # queued again after an error
