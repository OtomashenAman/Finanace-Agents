import type { ApSituation, CaseDetail } from "../../api"
import type { Tone } from "../../labels"

export const HOME_LABEL = "Inbox & control tower"
export const REPLY = "payment_status_reply"
export const QUERY = "candidate_query"

export const PURPOSES: Record<string, string> = {
  [REPLY]: "Payment status reply",
}

/** How each situation shows, and what the policy says to do (deck: Scenario handling) */
export const SITUATION: Record<ApSituation, { label: string; tone: Tone; policy: string }> = {
  not_due: { label: "Not due", tone: "good", policy: "Confirm the contractual due date; reassure the candidate." },
  due_soon: { label: "Due soon", tone: "info", policy: "Confirm it is due soon; state an expected processing date only if approved." },
  due_today: { label: "Due today", tone: "warn", policy: "Confirm it is due; state an expected processing date only if approved." },
  overdue: { label: "Overdue", tone: "bad", policy: "Apologise, flag priority and route to the Finance Admin for payment status." },
  partial: { label: "Part-paid", tone: "info", policy: "Acknowledge the paid amount; state the verified outstanding balance." },
  paid: { label: "Paid", tone: "good", policy: "Confirm only after the payment is recorded / bank-verified." },
  on_hold: { label: "On hold", tone: "warn", policy: "Explain the review status neutrally; route for human resolution." },
  terms_unknown: { label: "Terms unknown", tone: "warn", policy: "Don't guess a due date: record the signed terms or confirm the date." },
  unknown_sender: { label: "Unknown sender", tone: "bad", policy: "Share nothing until the sender is confirmed as the candidate." },
  missing: { label: "Missing invoice", tone: "warn", policy: "Do not guess; request a copy of the invoice." },
  duplicate: { label: "Duplicate match", tone: "warn", policy: "Do not guess; resolve which record the invoice is." },
  dispute: { label: "Dispute", tone: "bad", policy: "Acknowledge neutrally; route for human resolution. Admit nothing." },
}

export interface ApBill {
  id: string
  number: string
  amount: string
  balance: string
  paid: string
  received: string
  terms: string | null
  terms_days: number | null
  terms_source: string
  agreement_ref: string | null
  quickbooks_due: string | null
  due: string | null
  days_to_due: number | null
  situation: ApSituation
  hold: { reason: string } | null
  payments: { date: string; amount: string; reference: string | null }[]
  notes: string[]
}

export interface ApState {
  as_of: string
  books_as_of: string
  currency: string
  vendor: { id: string; name: string; email: string | null; terms: string | null } | null
  cited: string[]
  bills: ApBill[]
  missing: string[]
  duplicates: Record<string, string[]>
  disputed: boolean
  classification: ApSituation | null
  label: string
  match_confidence: string
  review: string[]
  escalation?: { by: string; at: string; reason: string } | null
}

export interface ApSelectionView {
  from_email: string
  subject: string
  body: string
  received_at: string | null
  cited: string[]
  disputed: boolean
  read_by: "ai" | "fixed" | "person"
}

export const apState = (c: CaseDetail) => c.state as unknown as ApState
export const apSelection = (c: CaseDetail) => c.selection as unknown as ApSelectionView

export function money(v: string | number | null | undefined, currency: string): string {
  if (v === null || v === undefined) return "-"
  return `${currency} ${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** "2026-11-19" -> "19 Nov 2026" (short: "19 Nov") */
export function day(iso: string | null | undefined, short = false): string {
  if (!iso) return "-"
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${short ? "" : ` ${y}`}`
}

/** "13 days until due", "Due today", "4 days overdue" */
export function dueIn(days: number | null): string {
  if (days === null) return "No due date"
  if (days === 0) return "Due today"
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`
  return `${days} day${days === 1 ? "" : "s"} until due`
}
