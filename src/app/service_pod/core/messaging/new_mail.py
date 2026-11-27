"""Inbox mail that answers no message a case sent: a workflow may take it in as a new case
(e.g. a candidate asking when their invoice will be paid). Workflows register a handler;
the mailbox reader offers each such email to them in turn. Nothing here imports the flows."""

from collections.abc import Awaitable, Callable
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from src.app.core.llm.base import LLMProvider
from src.app.service_pod.core.messaging.inbound import ParsedReply

# (session, sender address) -> whether the handler takes mail from them: checked before the
# email is downloaded, so unrelated inbox mail (newsletters...) is never fetched
Wants = Callable[[AsyncSession, str], Awaitable[bool]]
# (session, the parsed email, its raw MIME, when it arrived, llm) -> True: taken in (commits)
Take = Callable[[AsyncSession, ParsedReply, str, datetime, LLMProvider], Awaitable[bool]]
HANDLERS: list[tuple[Wants, Take]] = []


def on_new_mail(wants: Wants) -> Callable[[Take], Take]:
    def register(take: Take) -> Take:
        HANDLERS.append((wants, take))
        return take

    return register
