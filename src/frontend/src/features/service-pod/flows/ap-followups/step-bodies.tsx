import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

import type { CaseDetail } from "../../api"
import { Card, Empty, Pill } from "../../components/bits"
import { Messages } from "../../components/case-messages"
import { Decisions, ReviewTasks } from "../../components/case-sections"
import { formatDateTime } from "../../labels"
import { useRunAction } from "../../use-run-action"
import type { ApBill, ApState } from "./meta"
import { apSelection, apState, day, dueIn, money, PURPOSES, QUERY, REPLY, SITUATION } from "./meta"

const SOURCE: Record<string, string> = {
  "signed agreement": "Signed agreement",
  "QuickBooks bill": "QuickBooks bill",
  "QuickBooks vendor": "QuickBooks vendor record",
  none: "No terms on record",
}

// --- 1. match & evidence ------------------------------------------------------------------

export function MatchAndEvidence({ c }: { c: CaseDetail }) {
  const s = apState(c)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      <div className="min-w-0 space-y-4">
        <CandidateEmail c={c} />
        <Decision s={s} />
        {s.bills.map((b) => (
          <BillRecord key={b.id} b={b} s={s} />
        ))}
        {(s.missing.length > 0 || Object.keys(s.duplicates).length > 0) && (
          <Card title="Not matched" hint="Never guessed: the reply asks for a copy, or a person resolves it.">
            <ul className="space-y-1 text-sm">
              {s.missing.map((n) => (
                <li key={n}>
                  <span className="font-mono font-medium">{n}</span>: no bill with this number for {s.vendor?.name ?? "this sender"}
                </li>
              ))}
              {Object.entries(s.duplicates).map(([n, matches]) => (
                <li key={n}>
                  <span className="font-mono font-medium">{n}</span>: matches {matches.join(", ")}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {s.bills.length === 0 && s.missing.length === 0 && s.vendor && <Empty>No bill for this candidate in the books.</Empty>}
      </div>
      <div className="min-w-0 space-y-4">
        <Match c={c} s={s} />
        <ReviewTasks c={c} />
        <CorrectReading c={c} />
        <Escalate c={c} s={s} />
      </div>
    </div>
  )
}

function CandidateEmail({ c }: { c: CaseDetail }) {
  const sel = apSelection(c)
  const original = c.messages.find((m) => m.direction === "inbound" && m.purpose === QUERY)
  return (
    <Card title="Candidate email" hint={`From ${sel.from_email}${sel.received_at ? ` · ${formatDateTime(sel.received_at)}` : ""}`}>
      <p className="text-sm font-semibold">{sel.subject || "(no subject)"}</p>
      <p className="mt-1.5 max-h-56 overflow-y-auto text-sm whitespace-pre-wrap text-muted-foreground">{original?.body ?? sel.body}</p>
    </Card>
  )
}

function Decision({ s }: { s: ApState }) {
  if (!s.classification) return null
  const meta = SITUATION[s.classification]
  const first = s.bills[0]
  return (
    <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Decision</span>
        <Pill label={meta.label} tone={meta.tone} />
        {first?.due && <span className="text-xs text-muted-foreground">{dueIn(first.days_to_due)}</span>}
      </p>
      <p className="mt-1 text-sm">
        {first && s.classification === first.situation ? (
          <>
            {first.number} is <span className="font-semibold">{meta.label.toLowerCase()}</span> as of {day(s.as_of)}
            {first.due && (
              <>
                {" "}
                · due {day(first.due)} under {first.terms ?? "the terms"} ({SOURCE[first.terms_source] ?? first.terms_source})
              </>
            )}
            .
          </>
        ) : (
          <>{meta.label}: a person decides before the reply goes.</>
        )}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Policy:</span> {meta.policy}
      </p>
    </div>
  )
}

function BillRecord({ b, s }: { b: ApBill; s: ApState }) {
  const meta = SITUATION[b.situation]
  const cur = s.currency
  const rows: [string, string][] = [
    ["Candidate", s.vendor?.name ?? "-"],
    ["Invoice", b.number],
    ["Invoice amount", money(b.amount, cur)],
    ["Submitted / received", day(b.received)],
    ["Terms", `${b.terms ?? "-"} · ${SOURCE[b.terms_source] ?? b.terms_source}${b.agreement_ref ? ` (${b.agreement_ref})` : ""}`],
    ["Contractual due date", day(b.due)],
    ["QuickBooks due date", day(b.quickbooks_due)],
    ["Paid", money(b.paid, cur)],
    ["Open balance", money(b.balance, cur)],
  ]
  return (
    <Card title="QuickBooks invoice record" hint={`From the books as of ${day(s.books_as_of)} · read-only`} actions={<Pill label={meta.label} tone={meta.tone} />}>
      <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 font-medium break-words tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {b.payments.length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t pt-2 text-xs">
          {b.payments.map((p, i) => (
            <li key={i}>
              Paid {money(p.amount, cur)} on {day(p.date)}
              {p.reference && <> · ref {p.reference}</>}
            </li>
          ))}
        </ul>
      )}
      {b.hold && <p className="mt-2 text-xs text-amber-800">On an approved hold: {b.hold.reason}</p>}
      {b.notes.map((n) => (
        <p key={n} className="mt-2 text-xs text-muted-foreground">
          {n}
        </p>
      ))}
    </Card>
  )
}

function Match({ c, s }: { c: CaseDetail; s: ApState }) {
  const sel = apSelection(c)
  const read = { ai: "read by AI, checked against the email", fixed: "read without AI (fixed rules)", person: "set by a person" }[sel.read_by]
  return (
    <Card title="Match">
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Candidate</dt>
        <dd className="font-medium">{s.vendor?.name ?? "Not in the books"}</dd>
        <dt className="text-muted-foreground">Email on file</dt>
        <dd className="break-all">{s.vendor?.email ?? "-"}</dd>
        <dt className="text-muted-foreground">Confidence</dt>
        <dd>{s.match_confidence}</dd>
        <dt className="text-muted-foreground">Invoices cited</dt>
        <dd className="font-mono text-xs">{s.cited.join(", ") || "none"}</dd>
        <dt className="text-muted-foreground">Reading</dt>
        <dd className="text-xs">
          {read}
          {s.disputed && <Pill label="Dispute" tone="bad" />}
        </dd>
      </dl>
    </Card>
  )
}

function CorrectReading({ c }: { c: CaseDetail }) {
  const { run, pending } = useRunAction(c)
  const s = apState(c)
  const [numbers, setNumbers] = useState(s.cited.join(", "))
  const [disputed, setDisputed] = useState(s.disputed)
  if (c.allowed_actions.rematch !== null) return null
  return (
    <Card title="Correct the reading" hint="If the invoice numbers or the dispute were read wrong, fix them: everything is recalculated.">
      <div className="space-y-2">
        <Input value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="Invoice numbers, comma separated" aria-label="Invoice numbers" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={disputed} onChange={(e) => setDisputed(e.target.checked)} />
          The candidate disputes something
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() =>
            void run(
              "rematch",
              {
                invoice_numbers: numbers
                  .split(/[,\s]+/)
                  .map((n) => n.trim())
                  .filter(Boolean),
                disputed,
              },
              "Recalculated.",
            )
          }
        >
          Recalculate
        </Button>
      </div>
    </Card>
  )
}

function Escalate({ c, s }: { c: CaseDetail; s: ApState }) {
  const { run, pending } = useRunAction(c)
  const [reason, setReason] = useState("")
  if (s.escalation)
    return (
      <Card title="Escalated">
        <p className="text-sm">{s.escalation.reason}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {s.escalation.by} · {formatDateTime(s.escalation.at)}
        </p>
      </Card>
    )
  if (c.allowed_actions.escalate !== null) return null
  return (
    <Card title="Escalate" hint="Route it to the Finance Admin as a review item (payment status, a hold, anything you can't answer).">
      <div className="space-y-2">
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why, e.g. Candidate says the payment was promised for last Friday." />
        <Button size="sm" variant="outline" disabled={pending || reason.trim().length < 5} onClick={() => void run("escalate", { reason: reason.trim() }, "Escalated.")}>
          Escalate to Finance Admin
        </Button>
      </div>
    </Card>
  )
}

// --- 2. reply ---------------------------------------------------------------------------------

export function ReplyToCandidate({ c }: { c: CaseDetail }) {
  const s = apState(c)
  return (
    <div className="space-y-4">
      {s.review.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {s.review.join(" ")}
        </div>
      )}
      <Messages
        c={c}
        title="Reply to the candidate"
        hint="The invoice facts and the position on each come from the books and the terms and stay locked; the AI writes only the greeting and closing. No payment promise beyond the verified contractual date."
        filter={(m) => m.purpose !== QUERY}
        importReplies
        purposes={PURPOSES}
        defaultPurpose={REPLY}
        empty="No reply yet: suggest a draft below."
      />
    </div>
  )
}

// --- 3. close --------------------------------------------------------------------------------

export function CloseCase({ c }: { c: CaseDetail }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Decisions c={c} />
      <ReviewTasks c={c} />
    </div>
  )
}
