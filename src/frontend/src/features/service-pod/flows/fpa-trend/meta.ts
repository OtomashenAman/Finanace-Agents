import type { CaseDetail } from "../../api"

export const HOME_LABEL = "Periods"

type Amount = string

export interface FpaMetric {
  period: string
  revenue: Amount
  cost_of_services: Amount
  operating_expense: Amount
  gross_profit: Amount
  total_operating_cost: Amount
  operating_profit: Amount
  margin_pct: Amount | null
  other_income: Amount | null
  other_expense: Amount | null
}

export interface FpaTxn {
  id: string
  type: string
  /** The vendor (bills) or customer (invoices); missing on cases computed before it was kept */
  counterparty?: string | null
  date: string
  period: string
  amount: Amount
  document_ref: string | null
  gl_line_id: string | null
}

export interface FpaContributor {
  counterparty: string
  change: Amount
  transactions: FpaTxn[]
}

export interface FpaCostAccount {
  account_id: string
  account: string
  classification: string
  prior: Amount
  current: Amount
  change: Amount
  contributors: FpaContributor[]
}

interface Move {
  change: Amount
  pct: Amount | null
}

export interface FpaChange {
  from: string
  to: string
  revenue: Move
  cost_of_services: Move
  operating_expense: Move
  total_operating_cost: Move
  operating_profit: Move
  margin_pp_exact: Amount | null
  margin_pp_displayed: Amount | null
  outlier: boolean
  bridge: {
    from_profit: Amount
    revenue: Amount
    cost_of_services: Amount
    operating_expense: Amount
    to_profit: Amount
    reconciles: boolean
  }
  revenue_drivers: FpaContributor[]
  cost_drivers: FpaCostAccount[]
  unexplained: { account_id: string; account: string; gl_delta: Amount; transaction_delta: Amount; difference: Amount }[]
}

export interface FpaFact {
  id: string
  label: string
  value: string
}

export interface FpaStatement {
  text: string
  fact_ids: string[]
}

export interface FpaCorrection {
  id: string
  status: "proposed" | "withdrawn"
  period: string
  evidence_gl_line_id: string
  rationale: string
  lines: { account_id: string; debit: Amount; credit: Amount; memo: string | null }[]
  proposed_by: string
  proposed_at: string
}

export interface FpaState {
  months: string[]
  business_unit: string | null
  currency: string
  basis: string
  metrics: FpaMetric[]
  changes: FpaChange[]
  yoy: { period: string; prior_period: string; revenue_prior: Amount; revenue_pct: Amount | null }[]
  seasonality: { observations: number; indices: Record<string, Amount> } | null
  mapping: { account_id: string; account: string; number: string | null; classification: string; counted_as: string }[]
  issues: DataIssue[]
  /** A person's resolve / dismiss, by issue key */
  issue_reviews?: Record<string, IssueReview> | null
  caveats: string[]
  commentary?: {
    by: "ai" | "hand"
    author?: string
    written_at: string
    highlights: FpaStatement[]
    facts: FpaFact[]
    provenance?: { model: string; prompt_version: string }
  } | null
  /** The AI's open questions and checks (v3 commentary) */
  follow_ups?: (FpaStatement & { kind: "question" | "validate" | "investigate" })[] | null
  /** Older commentary's follow-ups (before questions and checks were merged) */
  recommended_actions?: (FpaStatement & { kind: "validate" | "investigate" | "approve" })[] | null
  mapping_review?: { by: string; at: string; note: string | null; accounts: number } | null
  corrections?: FpaCorrection[]
}

export const fpaState = (c: CaseDetail) => c.state as unknown as FpaState

export const num = (v: Amount | null | undefined) => (v === null || v === undefined ? null : Number(v))

/** "USD 540,000" (whole units: the trend pack is in currency units) */
export function amount(v: Amount | null | undefined, currency: string): string {
  const n = num(v)
  return n === null ? "-" : `${currency} ${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
}

/** "+USD 60,000" / "−USD 8,000" */
export function signed(v: Amount, currency: string): string {
  const n = Number(v)
  const abs = Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${currency} ${abs}`
}

/** "+12.5%", or "n/a" for a zero baseline (never divided by zero) */
export function pct(v: Amount | null, digits = 1): string {
  if (v === null) return "n/a"
  const n = Number(v)
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(digits)}%`
}

export function marginLabel(v: Amount | null): string {
  return v === null ? "n/a" : `${Number(v).toFixed(1)}%`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** "2026-09" -> "Sep 2026" (short: "Sep") */
export function monthLabel(period: string, short = false): string {
  const name = MONTHS[Number(period.slice(5, 7)) - 1] ?? period
  return short ? name : `${name} ${period.slice(0, 4)}`
}

/** A problem the engine found in the source data (blocking: holds the sign-off) */
export interface DataIssue {
  key?: string
  code: string
  detail: string
  blocking: boolean
}

/** Human in the loop: a person resolved (handled it) or dismissed (not a real problem) an issue */
export interface IssueReview {
  decision: "resolved" | "dismissed"
  reason: string
  by: string
  at: string
  /** The issue's text when reviewed: the review holds only while it reads the same */
  detail: string
}

type WithIssues = { issues: DataIssue[]; issue_reviews?: Record<string, IssueReview> | null }

/** Cases computed before issues had keys: the code and text (as the server does) */
export const issueKey = (i: DataIssue) => i.key ?? `${i.code}:${i.detail}`

export function issueReview(s: WithIssues, i: DataIssue): IssueReview | null {
  const r = s.issue_reviews?.[issueKey(i)]
  return r && r.detail === i.detail ? r : null
}

/** Blocking issues nobody has resolved or dismissed */
export const blockingIssues = (s: WithIssues) => s.issues.filter((i) => i.blocking && !issueReview(s, i))
