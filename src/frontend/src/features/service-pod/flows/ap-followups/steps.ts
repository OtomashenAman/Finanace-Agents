import type { CaseDetail } from "../../api"
import { caseNext, emailNext, isLocked, pendingEmails, sentSummary } from "../next"
import type { FlowStep, NextAction } from "../types"
import { apState, day, REPLY } from "./meta"
import { CloseCase, MatchAndEvidence, ReplyToCandidate } from "./step-bodies"

export const AP_STEPS: FlowStep[] = [
  {
    key: "review",
    label: "Match & evidence",
    badge: (c) => c.review_tasks.filter((t) => t.status === "open").length,
    summary: (c) => {
      const s = apState(c)
      const first = s.bills[0]
      return `${s.vendor?.name ?? "Unknown sender"} · ${s.label}${first?.due ? ` · due ${day(first.due)}` : ""}`
    },
    Body: MatchAndEvidence,
  },
  {
    key: "reply",
    label: "Reply",
    badge: (c) => pendingEmails(c, [REPLY]),
    summary: (c) => sentSummary(c, [REPLY]),
    Body: ReplyToCandidate,
  },
  {
    key: "close",
    label: "Close",
    summary: (c) => `Case ${c.status}`,
    Body: CloseCase,
  },
]

/** The one next action: settle what needs a person, reply, then close. */
export function apNextAction(c: CaseDetail): NextAction {
  if (isLocked(c)) return caseNext(c, "close")
  const open = c.review_tasks.filter((t) => t.status === "open")
  const sent = c.messages.some((m) => m.direction === "outbound" && m.purpose === REPLY && m.status === "sent")
  if (!sent && open.length)
    return {
      text: `Review ${open.length} item${open.length > 1 ? "s" : ""} before replying: ${open[0]!.subject ?? "see the evidence"}`,
      step: "review",
      kind: "do",
      phase: "review",
    }
  if (!sent) {
    const mail = emailNext(c, [REPLY], "reply", "reply to the candidate")
    return mail ?? { text: `Draft the reply: ${apState(c).label.toLowerCase()}`, step: "reply", kind: "do", phase: "compose" }
  }
  if (open.length)
    return { text: `Resolve ${open.length} open review item${open.length > 1 ? "s" : ""}, then close`, step: "review", kind: "do", phase: "review" }
  return caseNext(c, "close")
}
