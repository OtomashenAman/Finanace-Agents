import { useState, type ReactNode } from "react"
import { ChevronDown, Download, Search, Sparkles } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { apiDownload } from "@/lib/api"
import { cn } from "@/lib/utils"

import type { CaseDetail, FpaBreakdown } from "../../api"
import { AiBadge, AiCard, Card, Empty, Pill } from "../../components/bits"
import { OwnedActions, ReviewTasks } from "../../components/case-sections"
import { TaskRow } from "../../components/case-extras"
import { TaskActions } from "../../components/task-actions"
import { useFpaBreakdown, useFpaCommentary, useFpaDrill } from "../../hooks"
import { formatDateTime } from "../../labels"
import { attempt, selectClass } from "../../ui"
import { useRunAction } from "../../use-run-action"
import { CheckRow } from "../shared-ui"
import { BridgeChart, TrendChart } from "./charts"
import type { DataIssue, FpaChange, FpaContributor, FpaCostAccount, FpaFact, FpaMetric, FpaState } from "./meta"
import { amount, blockingIssues, fpaState, issueKey, issueReview, marginLabel, monthLabel, pct, signed } from "./meta"

/** A figure tile sized for four across the case column (amounts stay on one line). */
export function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-3">
      <p className="truncate text-[11px] tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="mt-1 truncate text-lg font-bold text-brand-navy tabular-nums" title={value}>
        {value}
      </p>
    </div>
  )
}

const COUNTED: Record<string, string> = {
  revenue: "Revenue",
  cost_of_services: "Cost of services",
  operating_expense: "Operating expenses",
  other_income: "Other income (not operating)",
  other_expense: "Other expense (not operating)",
}

// --- 1. period & data -------------------------------------------------------------------

export function PeriodAndData({ c }: { c: CaseDetail }) {
  const s = fpaState(c)
  const open = blockingIssues(s)
  const has = (code: string) => s.issues.some((i) => i.blocking && i.code === code)
  const check = (code: string) => (open.some((i) => i.code === code) ? "failed" : "done")
  const missing = (period: string) => open.some((i) => i.code === "missing_category" && i.detail.startsWith(period))
  return (
    <>
      <Card
        title="Period and source"
        hint={`${monthLabel(s.months[0]!)} to ${monthLabel(s.months[s.months.length - 1]!)} · ${s.basis} basis · ${s.currency}${s.business_unit ? ` · ${s.business_unit}` : " · whole company"}`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="py-1.5 pr-3 font-semibold">Month</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Revenue</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Cost of services</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Operating exp.</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Operating profit</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Margin</th>
                <th className="py-1.5 font-semibold">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {s.metrics.map((m) => (
                <tr key={m.period}>
                  <td className="py-1.5 pr-3 font-medium">{monthLabel(m.period)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{amount(m.revenue, s.currency)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{amount(m.cost_of_services, s.currency)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{amount(m.operating_expense, s.currency)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{amount(m.operating_profit, s.currency)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{marginLabel(m.margin_pct)}</td>
                  <td className="py-1.5 text-xs">
                    {missing(m.period) ? <Pill label="Category missing" tone="bad" /> : <Pill label="Income · COGS · Expense" tone="good" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Data checks"
        hint="Nothing missing is filled in: a category with no row, or a GL movement the transactions don't explain, blocks the sign-off until the source is corrected or a person resolves or dismisses it with a reason."
      >
        <ul className="text-sm">
          <CheckRow state={check("missing_category")} label="Categories">
            {!has("missing_category")
              ? "Every month has Income, Cost of goods sold and Expense rows"
              : check("missing_category") === "failed"
                ? "A month lacks a category row"
                : "A month lacks a category row: settled by a person (below)"}
          </CheckRow>
          <CheckRow state={check("unexplained_delta")} label="Reconciliation">
            {!has("unexplained_delta")
              ? "Every account's GL movement equals its Posted transactions"
              : check("unexplained_delta") === "failed"
                ? "A GL movement isn't explained by its Posted transactions"
                : "A GL movement isn't explained by its Posted transactions: settled by a person (below)"}
          </CheckRow>
          <CheckRow state={s.changes.every((x) => x.bridge.reconciles) ? "done" : "failed"} label="Profit bridge">
            Revenue, cost of services and operating expense changes add up to the profit change
          </CheckRow>
        </ul>
        <DataIssues c={c} s={s} />
        {s.caveats.length > 0 && (
          <ul className="mt-3 list-disc space-y-1 border-t pt-3 pl-5 text-xs text-amber-800">
            {s.caveats.map((cv) => (
              <li key={cv}>{cv}</li>
            ))}
          </ul>
        )}
      </Card>

      <MappingReview c={c} s={s} />
    </>
  )
}

export function DataIssues({ c, s }: { c: CaseDetail; s: FpaState }) {
  const issues = s.issues.filter((i) => i.blocking)
  if (issues.length === 0) return null
  return (
    <ul className="mt-3 space-y-2 border-t pt-3">
      {issues.map((i) => (
        <IssueRow key={issueKey(i)} c={c} s={s} issue={i} />
      ))}
    </ul>
  )
}

function IssueRow({
  c,
  s,
  issue,
}: {
  c: CaseDetail
  s: FpaState
  issue: DataIssue
}) {
  const { run, pending } = useRunAction(c)
  const [deciding, setDeciding] = useState<"resolved" | "dismissed" | null>(
    null,
  )
  const [reason, setReason] = useState("")
  const review = issueReview(s, issue)
  const key = issueKey(issue)
  const canReview = c.allowed_actions.review_issue === null
  const canReopen = c.allowed_actions.reopen_issue === null

  async function decide() {
    if (!deciding) return
    const ok = await run(
      "review_issue",
      { issue_key: key, decision: deciding, reason: reason.trim() },
      deciding === "resolved" ? "Issue resolved." : "Issue dismissed.",
    )
    if (ok !== undefined) {
      setDeciding(null)
      setReason("")
    }
  }

  if (review) {
    return (
      <li className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 flex-1 text-muted-foreground line-through decoration-muted-foreground/50">
            {issue.detail}
          </p>
          <Pill
            label={review.decision === "resolved" ? "Resolved" : "Dismissed"}
            tone={review.decision === "resolved" ? "good" : "neutral"}
          />
        </div>
        <p className="mt-1 text-xs">
          <span className="font-medium">Reason:</span> {review.reason}
        </p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {review.decision === "resolved" ? "Resolved" : "Dismissed"} by{" "}
            {review.by} · {formatDateTime(review.at)}
          </span>
          {canReopen && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={pending}
              onClick={() =>
                void run("reopen_issue", { issue_key: key }, "Issue reopened.")
              }
            >
              Reopen
            </Button>
          )}
        </div>
      </li>
    )
  }

  return (
    <li className="rounded-md border border-red-200 bg-red-50/60 px-3 py-2 text-sm dark:border-red-900 dark:bg-red-950/30">
      <p className="text-red-800 dark:text-red-300">{issue.detail}</p>
      {canReview && !deciding && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => setDeciding("resolved")}
          >
            Resolve
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={() => setDeciding("dismissed")}
          >
            Dismiss
          </Button>
        </div>
      )}
      {deciding && (
        <div className="mt-2 space-y-2">
          <Textarea
            autoFocus
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              deciding === "resolved"
                ? "How was it handled? e.g. Explained by the controller: the July accrual was booked in August."
                : "Why is it not a real problem? e.g. No cost of services that month; a zero row will be added."
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-7 text-xs"
              disabled={pending || reason.trim().length < 10}
              onClick={() => void decide()}
            >
              {deciding === "resolved" ? "Resolve issue" : "Dismiss issue"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setDeciding(null)}
            >
              Cancel
            </Button>
            <span className="text-xs text-muted-foreground">
              {reason.trim().length < 10 ? "At least 10 characters. " : ""}Your
              name, the time and the reason are kept in the audit log.
            </span>
          </div>
        </div>
      )}
    </li>
  )
}

function MappingReview({ c, s }: { c: CaseDetail; s: FpaState }) {
  const { run, pending } = useRunAction(c)
  const [note, setNote] = useState("")
  const review = s.mapping_review
  return (
    <Card title="Account mapping" hint="Where each account the figures use is counted. Review it once against the chart of accounts.">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground uppercase">
            <th className="py-1.5 pr-3 font-semibold">Account</th>
            <th className="py-1.5 pr-3 font-semibold">QuickBooks type</th>
            <th className="py-1.5 font-semibold">Counted as</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {s.mapping.map((m) => (
            <tr key={m.account_id}>
              <td className="py-1.5 pr-3">
                {m.number && <span className="mr-1.5 text-muted-foreground">{m.number}</span>}
                {m.account}
              </td>
              <td className="py-1.5 pr-3 text-xs">{m.classification}</td>
              <td className="py-1.5 text-xs">{COUNTED[m.counted_as] ?? m.counted_as}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {review ? (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          Reviewed by {review.by} · {formatDateTime(review.at)}
          {review.note && <> · {review.note}</>}
        </p>
      ) : (
        c.allowed_actions.confirm_mapping === null && (
          <div className="mt-3 flex gap-2 border-t pt-3">
            <Input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" variant="outline" disabled={pending} onClick={() => void run("confirm_mapping", { note: note || null }, "Mapping reviewed.")}>
              Mark reviewed
            </Button>
          </div>
        )
      )}
    </Card>
  )
}

// --- 2. trends & drivers ----------------------------------------------------------------

type View = "overview" | "watch" | "revenue" | "costs" | "margin" | "workings"
const VIEWS: [View, string][] = [
  ["overview", "Overview"],
  ["watch", "Margin & cost watch"],
  ["revenue", "Revenue drivers"],
  ["costs", "Cost drivers"],
  ["margin", "Margin bridge"],
  ["workings", "How it's calculated"],
]

export function TrendsAndDrivers({ c }: { c: CaseDetail }) {
  const s = fpaState(c)
  const [view, setView] = useState<View>("overview")
  const [pair, setPair] = useState(s.changes.length - 1)
  const change = s.changes[Math.min(pair, s.changes.length - 1)]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Analysis">
          {VIEWS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium",
                view === key ? "border-primary bg-primary/10 text-primary" : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {view !== "overview" && view !== "workings" && s.changes.length > 1 && (
          <select className={cn(selectClass, "h-8 w-auto text-xs")} value={pair} onChange={(e) => setPair(Number(e.target.value))} aria-label="Months compared">
            {s.changes.map((ch, i) => (
              <option key={ch.to} value={i}>
                {monthLabel(ch.from, true)} → {monthLabel(ch.to)}
              </option>
            ))}
          </select>
        )}
      </div>
      {view === "overview" && <Overview s={s} />}
      {view === "revenue" && change && <RevenueDrivers c={c} s={s} change={change} />}
      {view === "costs" && change && <CostDrivers c={c} s={s} change={change} />}
      {view === "margin" && change && <MarginBridge s={s} change={change} />}
      {view === "workings" && <Workings c={c} s={s} />}
      {view === "watch" && change && <MarginWatch c={c} s={s} change={change} />}
      {!s.commentary && <CommentaryCta c={c} />}
    </div>
  )
}

function Overview({ s }: { s: FpaState }) {
  const last = s.metrics[s.metrics.length - 1]!
  const change = s.changes[s.changes.length - 1]
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Revenue ${monthLabel(last.period, true)}`} value={amount(last.revenue, s.currency)} />
        <Kpi label="Operating costs" value={amount(last.total_operating_cost, s.currency)} />
        <Kpi label="Operating profit" value={amount(last.operating_profit, s.currency)} />
        <Kpi label="Operating margin" value={marginLabel(last.margin_pct)} />
      </div>
      <Card title="Monthly trend" hint={'Hover a month for its figures. "How it\'s calculated" shows how each one is built from the GL.'}>
        <TrendChart metrics={s.metrics} currency={s.currency} />
      </Card>
      {change && (
        <Card title={`${monthLabel(change.from)} → ${monthLabel(change.to)}`}>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">Revenue</dt>
              <dd className="font-semibold tabular-nums">
                {signed(change.revenue.change, s.currency)} ({pct(change.revenue.pct)})
                {change.outlier && <Pill label="Outlier ≥ 10%" tone="warn" />}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Total operating cost</dt>
              <dd className="font-semibold tabular-nums">
                {signed(change.total_operating_cost.change, s.currency)} ({pct(change.total_operating_cost.pct)})
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Operating margin shift</dt>
              <dd className="font-semibold tabular-nums">
                {change.margin_pp_exact === null ? "undefined" : `${pct(change.margin_pp_exact, 2).replace("%", "")} pp`}
                <span className="block text-xs font-normal text-muted-foreground">
                  exact; {change.margin_pp_displayed === null ? "-" : `${pct(change.margin_pp_displayed, 1).replace("%", "")} pp`} between the rounded margins
                </span>
              </dd>
            </div>
          </dl>
        </Card>
      )}
      {s.yoy.length > 0 && (
        <Card title="Year on year" hint="Only for months whose prior-year month is in the source.">
          <ul className="divide-y text-sm">
            {s.yoy.map((y) => (
              <li key={y.period} className="flex justify-between py-1.5">
                <span>
                  {monthLabel(y.period)} vs {monthLabel(y.prior_period)}
                </span>
                <span className="font-semibold tabular-nums">{pct(y.revenue_pct)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}

function ChangeTiles({ prior, current, change, pctValue, currency, from, to }: { prior: string; current: string; change: string; pctValue: string | null; currency: string; from: string; to: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Kpi label={monthLabel(from)} value={amount(prior, currency)} />
      <Kpi label={monthLabel(to)} value={amount(current, currency)} />
      <Kpi label="Change" value={signed(change, currency)} />
      <Kpi label="Change %" value={pct(pctValue)} />
    </div>
  )
}

/** A contributor row is one counterparty, except the folded "N others" */
const grouped = (d: FpaContributor) => !/^\d+ others$/.test(d.counterparty) && !d.counterparty.startsWith("(no ")

function Contributors({ rows, currency, current }: { rows: FpaContributor[]; currency: string; current: string }) {
  const [open, setOpen] = useState<string | null>(null)
  if (!rows.length) return <Empty>No transactions moved this.</Empty>
  return (
    <ul className="divide-y">
      {rows.map((d) => (
        <li key={d.counterparty} className="py-2 text-sm">
          <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(open === d.counterparty ? null : d.counterparty)} aria-expanded={open === d.counterparty}>
            <span className="min-w-0 flex-1 truncate font-medium">{d.counterparty}</span>
            <span className={cn("font-semibold tabular-nums", Number(d.change) < 0 && "text-red-800")}>{signed(d.change, currency)}</span>
            <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open === d.counterparty && "rotate-180")} aria-hidden />
          </button>
          {open === d.counterparty && (
            <table className="mt-2 w-full text-xs">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 pr-2 font-medium">Transaction</th>
                  <th className="py-1 pr-2 font-medium">Type</th>
                  <th className="py-1 pr-2 font-medium">Vendor / customer</th>
                  <th className="py-1 pr-2 font-medium">Date</th>
                  <th className="py-1 pr-2 text-right font-medium">Amount</th>
                  <th className="py-1 font-medium">GL line</th>
                </tr>
              </thead>
              <tbody>
                {d.transactions.map((t) => (
                  <tr key={t.id} className={t.period === current ? "" : "text-muted-foreground"}>
                    <td className="py-0.5 pr-2 font-mono">{t.document_ref ?? t.id}</td>
                    <td className="py-0.5 pr-2">{t.type}</td>
                    <td className="max-w-[160px] truncate py-0.5 pr-2" title={t.counterparty ?? undefined}>
                      {t.counterparty ?? (grouped(d) ? d.counterparty : "-")}
                    </td>
                    <td className="py-0.5 pr-2">{t.date}</td>
                    <td className="py-0.5 pr-2 text-right tabular-nums">{amount(t.amount, currency)}</td>
                    <td className="py-0.5 font-mono">{t.gl_line_id ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </li>
      ))}
    </ul>
  )
}

function EvidenceButton({ c }: { c: CaseDetail }) {
  return (
    <Button size="sm" variant="outline" onClick={() => void apiDownload(`/pod/fpa/cases/${c.id}/evidence.csv`, `${c.reference}-evidence.csv`)}>
      <Download /> Export evidence
    </Button>
  )
}

function RevenueDrivers({ c, s, change }: { c: CaseDetail; s: FpaState; change: FpaChange }) {
  const prior = s.metrics.find((m) => m.period === change.from)!
  const current = s.metrics.find((m) => m.period === change.to)!
  return (
    <>
      <ChangeTiles prior={prior.revenue} current={current.revenue} change={change.revenue.change} pctValue={change.revenue.pct} currency={s.currency} from={change.from} to={change.to} />
      <Card title="Who moved revenue" hint="Each customer's Posted invoices and credit memos this month minus last month (credit memos keep their sign)." actions={<EvidenceButton c={c} />}>
        <Contributors rows={change.revenue_drivers} currency={s.currency} current={change.to} />
        <p className="mt-2 flex justify-between border-t pt-2 text-sm font-semibold">
          <span>Net revenue change</span>
          <span className="tabular-nums">{signed(change.revenue.change, s.currency)}</span>
        </p>
      </Card>
      <Unexplained change={change} currency={s.currency} />
    </>
  )
}

function CostDrivers({ c, s, change }: { c: CaseDetail; s: FpaState; change: FpaChange }) {
  const prior = s.metrics.find((m) => m.period === change.from)!
  const current = s.metrics.find((m) => m.period === change.to)!
  const [drill, setDrill] = useState<string | null>(null)
  return (
    <>
      <ChangeTiles prior={prior.total_operating_cost} current={current.total_operating_cost} change={change.total_operating_cost.change} pctValue={change.total_operating_cost.pct} currency={s.currency} from={change.from} to={change.to} />
      <Card title="Which accounts moved costs" hint="By account, with the vendors and transactions behind each." actions={<EvidenceButton c={c} />}>
        <ul className="divide-y">
          {change.cost_drivers.map((a) => (
            <li key={a.account_id} className="py-2.5 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{a.account}</span>
                <span className="text-xs text-muted-foreground">{a.classification === "CostOfGoodsSold" ? "Cost of services" : "Operating expense"}</span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {amount(a.prior, s.currency)} → {amount(a.current, s.currency)}
                </span>
                <span className={cn("w-28 text-right font-semibold tabular-nums", Number(a.change) < 0 && "text-red-800")}>{signed(a.change, s.currency)}</span>
                <Button size="sm" variant="ghost" onClick={() => setDrill(drill === a.account_id ? null : a.account_id)} aria-label={`Trace ${a.account} in the GL`}>
                  <Search />
                </Button>
              </p>
              <div className="mt-1 pl-4">
                <Contributors rows={a.contributors} currency={s.currency} current={change.to} />
              </div>
              {drill === a.account_id && <Drill caseId={c.id} accountId={a.account_id} period={change.to} currency={s.currency} />}
            </li>
          ))}
        </ul>
      </Card>
      <Unexplained change={change} currency={s.currency} />
    </>
  )
}

/** Trace one account's GL line to every transaction (any status) in the source. */
function Drill({ caseId, accountId, period, currency }: { caseId: string; accountId: string; period: string; currency: string }) {
  const { data, isPending } = useFpaDrill({ caseId, accountId, period })
  if (isPending) return <p className="mt-2 text-xs text-muted-foreground">Loading…</p>
  if (!data) return null
  return (
    <div className="mt-2 rounded-md bg-secondary/40 p-3 text-xs">
      <p className="mb-1 font-semibold">
        GL {monthLabel(period)}: {data.gl_lines.map((g) => `${g.id} ${amount(g.amount, currency)} (${g.report_id})`).join(", ") || "no line"}
      </p>
      <ul className="space-y-0.5">
        {data.transactions.map((t) => (
          <li key={t.id} className="flex gap-2">
            <span className="w-32 truncate font-mono">{t.document_ref ?? t.id}</span>
            <span className="w-24">{t.type}</span>
            <span className="flex-1 truncate">{t.counterparty}</span>
            <span className="tabular-nums">{amount(t.amount, currency)}</span>
            {t.status !== "Posted" && <Pill label={t.status} tone="warn" />}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Unexplained({ change, currency }: { change: FpaChange; currency: string }) {
  if (!change.unexplained.length) return null
  return (
    <Card title="Not explained by transactions" hint="These block the sign-off until the source evidence is corrected.">
      <ul className="divide-y text-sm">
        {change.unexplained.map((u) => (
          <li key={u.account_id} className="flex justify-between py-1.5 text-red-800">
            <span>{u.account}</span>
            <span className="tabular-nums">
              GL {signed(u.gl_delta, currency)} vs transactions {signed(u.transaction_delta, currency)}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function MarginBridge({ s, change }: { s: FpaState; change: FpaChange }) {
  const prior = s.metrics.find((m) => m.period === change.from)!
  const current = s.metrics.find((m) => m.period === change.to)!
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-4">
        <Kpi label="Profit change" value={signed(change.operating_profit.change, s.currency)} />
        <Kpi label="Margin shift (exact)" value={change.margin_pp_exact === null ? "undefined" : `${pct(change.margin_pp_exact, 2).replace("%", "")} pp`} />
        <Kpi label="Revenue effect" value={signed(change.bridge.revenue, s.currency)} />
        <Kpi label="Cost effect" value={signed(String(Number(change.bridge.cost_of_services) + Number(change.bridge.operating_expense)), s.currency)} />
      </div>
      <Card title="Operating profit bridge" hint={change.bridge.reconciles ? "The components add up to the profit change exactly." : "The components don't reconcile: check the source."}>
        <BridgeChart change={change} currency={s.currency} />
      </Card>
      <Card title="Margin interpretation">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">{monthLabel(change.from)} margin</dt>
            <dd className="tabular-nums">
              {amount(prior.operating_profit, s.currency)} / {amount(prior.revenue, s.currency)} = {marginLabel(prior.margin_pct)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{monthLabel(change.to)} margin</dt>
            <dd className="tabular-nums">
              {amount(current.operating_profit, s.currency)} / {amount(current.revenue, s.currency)} = {marginLabel(current.margin_pct)}
            </dd>
          </div>
        </dl>
      </Card>
    </>
  )
}

// --- how each figure is calculated ------------------------------------------------------

const GROUPS: { key: keyof FpaBreakdown["totals"]; label: string; qb: string; operating: boolean }[] = [
  { key: "revenue", label: "Revenue", qb: "Income", operating: true },
  { key: "cost_of_services", label: "Cost of services", qb: "Cost of Goods Sold", operating: true },
  { key: "operating_expense", label: "Operating expense", qb: "Expense", operating: true },
  { key: "other_income", label: "Other income", qb: "Other Income", operating: false },
  { key: "other_expense", label: "Other expense", qb: "Other Expense", operating: false },
]

/** One formula line: name = formula = numbers = result */
function Formula({ name, formula, numbers, result, note }: { name: string; formula: string; numbers: string; result: string; note?: string }) {
  return (
    <li className="grid gap-x-3 gap-y-0.5 py-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
      <span className="font-medium">{name}</span>
      <span className="min-w-0 text-xs text-muted-foreground">
        = {formula}
        <span className="block text-foreground tabular-nums">= {numbers}</span>
        {note && <span className="block text-amber-800">{note}</span>}
      </span>
      <span className="font-semibold tabular-nums sm:text-right">{result}</span>
    </li>
  )
}

/** Every figure of a month, from the GL lines up: the accounts in each group (click one for
 *  its GL lines and transactions), then the formulas, then the change from the month before. */
function Workings({ c, s }: { c: CaseDetail; s: FpaState }) {
  const [period, setPeriod] = useState(s.months[s.months.length - 1]!)
  const [trace, setTrace] = useState<string | null>(null)
  const [showZero, setShowZero] = useState(false)
  const { data, isPending, isError } = useFpaBreakdown({ caseId: c.id, period })
  const zeros = data ? data.lines.filter((l) => Number(l.amount) === 0).length : 0
  const m = s.metrics.find((x) => x.period === period)!
  const i = s.months.indexOf(period)
  const prior = i > 0 ? s.metrics.find((x) => x.period === s.months[i - 1]) : undefined
  const cur = s.currency
  const a = (v: string | null | undefined) => amount(v, cur)

  return (
    <div className="space-y-4">
      <Card title="How each figure is calculated" hint="Every figure comes from the GL lines of the case's source, summed by account type. Nothing is estimated or filled in.">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Month">
          {s.months.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={p === period}
              onClick={() => {
                setPeriod(p)
                setTrace(null)
              }}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs",
                p === period ? "border-primary bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {monthLabel(p)}
            </button>
          ))}
        </div>
      </Card>

      <Card title={`1. ${monthLabel(period)}: from the GL`} hint="Each account's GL amount for the month, grouped by its QuickBooks type. Trace an account to see its GL lines and transactions.">
        {isPending && <p className="text-xs text-muted-foreground">Loading…</p>}
        {isError && <p className="text-xs text-red-800">Couldn't load the accounts for this month.</p>}
        {data && zeros > 0 && (
          <label className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />
            Show the {zeros} account{zeros === 1 ? "" : "s"} at zero this month
          </label>
        )}
        {data && (
          <div className="space-y-4">
            {GROUPS.filter((g) => g.operating || data.lines.some((l) => l.counted_as === g.key)).map((g) => {
              const all = data.lines.filter((l) => l.counted_as === g.key)
              const lines = showZero ? all : all.filter((l) => Number(l.amount) !== 0)
              const total = data.totals[g.key]
              const trend = g.operating ? m[g.key as "revenue" | "cost_of_services" | "operating_expense"] : null
              const matches = !g.operating || Number(total ?? 0) === Number(trend)
              return (
                <section key={g.key}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-1">
                    <h4 className="text-sm font-semibold">
                      {g.label}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        = sum of {all.length} {g.qb} account{all.length === 1 ? "" : "s"}
                        {all.length > lines.length && ` (${all.length - lines.length} at zero hidden)`}
                        {!g.operating && " (shown, not in operating figures)"}
                      </span>
                    </h4>
                    <span className="flex items-center gap-2 text-sm font-semibold tabular-nums">
                      {total === null ? <Pill label="No row: blocks sign-off" tone="bad" /> : a(total)}
                      {g.operating && total !== null && <Pill label={matches ? "= trend figure" : "≠ trend figure"} tone={matches ? "good" : "bad"} />}
                    </span>
                  </div>
                  {lines.length > 0 && (
                    <ul className="divide-y text-sm">
                      {lines.map((l) => (
                        <li key={l.account_id} className="py-1.5">
                          <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate">
                              {l.number && <span className="mr-1.5 text-muted-foreground">{l.number}</span>}
                              {l.account}
                            </span>
                            <span className="tabular-nums">{a(l.amount)}</span>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => setTrace(trace === l.account_id ? null : l.account_id)}
                              aria-expanded={trace === l.account_id}
                            >
                              <Search className="mr-1 size-3.5" aria-hidden />
                              Trace
                            </Button>
                          </div>
                          {trace === l.account_id && <Drill caseId={c.id} accountId={l.account_id} period={period} currency={cur} />}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </Card>

      <Card title={`2. ${monthLabel(period)}: the formulas`} hint="The figures on the trend chart and tiles, worked through.">
        <ul className="divide-y text-sm">
          <Formula name="Gross profit" formula="Revenue − Cost of services" numbers={`${a(m.revenue)} − ${a(m.cost_of_services)}`} result={a(m.gross_profit)} />
          <Formula name="Total operating cost" formula="Cost of services + Operating expense" numbers={`${a(m.cost_of_services)} + ${a(m.operating_expense)}`} result={a(m.total_operating_cost)} />
          <Formula
            name="Operating profit"
            formula="Revenue − Cost of services − Operating expense"
            numbers={`${a(m.revenue)} − ${a(m.cost_of_services)} − ${a(m.operating_expense)}`}
            result={a(m.operating_profit)}
          />
          <Formula
            name="Operating margin"
            formula="Operating profit ÷ Revenue × 100"
            numbers={`${a(m.operating_profit)} ÷ ${a(m.revenue)} × 100`}
            result={marginLabel(m.margin_pct)}
            note={m.margin_pct === null ? "Revenue is zero, so the margin is undefined (never divided by zero)." : undefined}
          />
        </ul>
        {(m.other_income !== null || m.other_expense !== null) && (
          <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
            {[m.other_income !== null && `Other income (${a(m.other_income)})`, m.other_expense !== null && `other expense (${a(m.other_expense)})`]
              .filter(Boolean)
              .join(" and ")
              .replace(/^o/, "O")}{" "}
            {m.other_income !== null && m.other_expense !== null ? "are" : "is"} not operating: left out of every figure above.
          </p>
        )}
      </Card>

      {prior && (
        <Card title={`3. ${monthLabel(prior.period)} → ${monthLabel(period)}: the change`} hint="Change = this month − the month before. % = change ÷ the month before × 100 (undefined when the month before is zero).">
          <ul className="divide-y text-sm">
            {(
              [
                ["Revenue", "revenue"],
                ["Total operating cost", "total_operating_cost"],
                ["Operating profit", "operating_profit"],
              ] as const
            ).map(([label, key]) => {
              const diff = Number(m[key]) - Number(prior[key])
              const base = Number(prior[key])
              return (
                <Formula
                  key={key}
                  name={label}
                  formula={`${monthLabel(period, true)} − ${monthLabel(prior.period, true)}`}
                  numbers={`${a(m[key])} − ${a(prior[key])}${base === 0 ? "" : ` (${signed(String(diff), cur)} ÷ ${a(String(Math.abs(base)))} × 100 = ${pct(String((100 * diff) / Math.abs(base)))})`}`}
                  result={signed(String(diff), cur)}
                  note={base === 0 ? "The month before is zero: no % change." : undefined}
                />
              )
            })}
            <Formula
              name="Margin shift"
              formula={`${monthLabel(period, true)} margin − ${monthLabel(prior.period, true)} margin`}
              numbers={`${marginLabel(m.margin_pct)} − ${marginLabel(prior.margin_pct)}`}
              result={
                m.margin_pct === null || prior.margin_pct === null
                  ? "undefined"
                  : `${pct(String(Number(m.margin_pct) - Number(prior.margin_pct)), 2).replace("%", "")} pp`
              }
            />
          </ul>
          <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
            Who moved each figure (customers, vendors, transactions) is under Revenue drivers and Cost drivers.
          </p>
        </Card>
      )}
    </div>
  )
}

// --- margin & cost watch: how it has been, what changed, how to fix and monitor ----------

const WATCH_KEY = "fpa-watch-rules"
type WatchRules = { marginDrop: number; cosRise: number }

function loadRules(): WatchRules {
  try {
    const raw = localStorage.getItem(WATCH_KEY)
    if (raw) return { marginDrop: 2, cosRise: 2, ...(JSON.parse(raw) as Partial<WatchRules>) }
  } catch {
    // private window or blocked storage: the defaults
  }
  return { marginDrop: 2, cosRise: 2 }
}

/** Share of revenue in %, or null when revenue is zero */
const share = (part: string, revenue: string) => (Number(revenue) === 0 ? null : (100 * Number(part)) / Number(revenue))
const ratio = (v: number | null) => (v === null ? "undefined" : `${v.toFixed(1)}%`)
const pp = (v: number | null) => (v === null ? "undefined" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} pp`)
/** "USD 405" with no sign, for sentences that say rose / fell / up */
const plainAmount = (v: string, currency: string) => amount(String(Math.abs(Number(v))), currency)
const plainPct = (v: string | null) => (v === null ? "undefined" : `${Math.abs(Number(v)).toFixed(1)}%`)
const marginOf = (m: FpaMetric) => (m.margin_pct === null ? null : Number(m.margin_pct))

interface Suggestion {
  title: string
  why: string
}

function MarginWatch({ c, s, change }: { c: CaseDetail; s: FpaState; change: FpaChange }) {
  const { run, pending } = useRunAction(c)
  const [rules, setRules] = useState<WatchRules>(loadRules)
  const setRule = (k: keyof WatchRules, v: string) => {
    const next = { ...rules, [k]: Math.max(0, Number(v) || 0) }
    setRules(next)
    try {
      localStorage.setItem(WATCH_KEY, JSON.stringify(next))
    } catch {
      // not kept: fine for this visit
    }
  }
  const cur = s.currency
  const prior = s.metrics.find((m) => m.period === change.from)!
  const now = s.metrics.find((m) => m.period === change.to)!
  const m0 = marginOf(prior)
  const m1 = marginOf(now)
  const shift = m0 === null || m1 === null ? null : m1 - m0
  const cos0 = share(prior.cost_of_services, prior.revenue)
  const cos1 = share(now.cost_of_services, now.revenue)
  const opex0 = share(prior.operating_expense, prior.revenue)
  const opex1 = share(now.operating_expense, now.revenue)
  // margin = 100 − COS share − opex share, so the shift splits exactly into the two shares
  const cosEffect = cos0 === null || cos1 === null ? null : -(cos1 - cos0)
  const opexEffect = opex0 === null || opex1 === null ? null : -(opex1 - opex0)
  const revPct = change.revenue.pct === null ? null : Number(change.revenue.pct)
  const cosPct = change.cost_of_services.pct === null ? null : Number(change.cost_of_services.pct)

  // --- history, with the watch rules ---
  const history = s.metrics.map((m, i) => {
    const before = i > 0 ? s.metrics[i - 1] : undefined
    const mm = marginOf(m)
    const mb = before ? marginOf(before) : null
    const cs = share(m.cost_of_services, m.revenue)
    const cb = before ? share(before.cost_of_services, before.revenue) : null
    const marginMove = mm === null || mb === null ? null : mm - mb
    const cosMove = cs === null || cb === null ? null : cs - cb
    const flags: string[] = []
    if (marginMove !== null && marginMove <= -rules.marginDrop) flags.push("Margin down")
    if (cosMove !== null && cosMove >= rules.cosRise) flags.push("Cost share up")
    return { m, mm, cs, os: share(m.operating_expense, m.revenue), marginMove, flags }
  })
  const margins = history.map((h) => h.mm).filter((v): v is number => v !== null)
  const avg = margins.length ? margins.reduce((t, v) => t + v, 0) / margins.length : null
  const flagged = history.filter((h) => h.flags.length).length

  // --- what moved ---
  const costUp = change.cost_drivers.filter((a) => Number(a.change) > 0)
  const cosAccounts = costUp.filter((a) => a.classification === "CostOfGoodsSold").slice(0, 5)
  const opexAccounts = costUp.filter((a) => a.classification !== "CostOfGoodsSold").slice(0, 5)
  const lostCustomers = change.revenue_drivers.filter((d) => Number(d.change) < 0).slice(0, 3)
  const unexplained = new Set(change.unexplained.map((u) => u.account_id))
  const topVendor = (a: FpaCostAccount) => a.contributors.filter((d) => Number(d.change) > 0)[0]

  // --- headline ---
  const direction = shift === null ? "undefined" : shift < -0.05 ? "down" : shift > 0.05 ? "up" : "flat"
  const headline =
    shift === null
      ? `The margin can't be compared: revenue is zero in ${monthLabel(m0 === null ? prior.period : now.period)}.`
      : `From ${monthLabel(change.from)} to ${monthLabel(change.to)}, the operating margin ${
          direction === "flat" ? "held at" : direction === "down" ? "fell to" : "rose to"
        } ${ratio(m1)} (${pp(shift)}, from ${ratio(m0)}).`
  const why: string[] = []
  if (cosPct !== null && revPct !== null) {
    why.push(
      `Cost of services ${Number(change.cost_of_services.change) >= 0 ? "rose" : "fell"} ${plainAmount(change.cost_of_services.change, cur)} (${plainPct(change.cost_of_services.pct)}) while revenue ${
        Number(change.revenue.change) >= 0 ? "rose" : "fell"
      } ${plainAmount(change.revenue.change, cur)} (${plainPct(change.revenue.pct)})${cosPct > revPct ? ": costs grew faster than sales" : ""}.`,
    )
  }
  if (cos1 !== null) why.push(`Cost of services takes ${ratio(cos1)} of revenue, ${cos0 === null ? "" : `${cos1 > cos0 ? "up" : "down"} from ${ratio(cos0)}`}.`.replace(", .", "."))

  // --- how to fix and monitor ---
  const suggestions: Suggestion[] = []
  for (const a of cosAccounts) {
    const v = topVendor(a)
    suggestions.push({
      title: `Review ${a.account}: up ${plainAmount(a.change, cur)} in ${monthLabel(change.to)}${v ? `, mostly ${v.counterparty}` : ""}`,
      why: v
        ? `${v.counterparty} accounts for ${signed(v.change, cur)} of it. Check whether it's higher prices (renegotiate or pass on to customers), more volume (expected if sales grew) or a one-off or misposted bill.`
        : "Check whether it's higher prices, more volume or a one-off or misposted bill.",
    })
  }
  if (cosPct !== null && revPct !== null && cosPct > revPct + 5 && Number(change.cost_of_services.change) > 0) {
    suggestions.push({
      title: `Check pricing: cost of services ${pct(change.cost_of_services.pct)} vs revenue ${pct(change.revenue.pct)} in ${monthLabel(change.to)}`,
      why: "When delivery costs grow faster than sales, prices may need to rise or the delivery mix may have shifted toward lower-margin work.",
    })
  }
  for (const a of opexAccounts.slice(0, 2)) {
    suggestions.push({
      title: `Review ${a.account} (operating expense): up ${plainAmount(a.change, cur)} in ${monthLabel(change.to)}`,
      why: "Confirm it was approved and expected; flag it if it should recur or was a one-off.",
    })
  }
  for (const d of lostCustomers) {
    suggestions.push({
      title: `Ask why revenue from ${d.counterparty} fell ${plainAmount(d.change, cur)} in ${monthLabel(change.to)}`,
      why: "Lower sales spread fixed costs over less revenue. Check with sales or AR whether it's timing, a lost customer or a billing delay.",
    })
  }
  for (const a of [...cosAccounts, ...opexAccounts].filter((x) => unexplained.has(x.account_id))) {
    suggestions.push({
      title: `Fix the books for ${a.account}: its GL movement isn't explained by its transactions`,
      why: "The figure itself may be wrong. Propose a correcting journal under Finance Head sign-off, or resolve the data issue with a reason.",
    })
  }
  const taken = new Set(c.owned_actions.map((a) => a.title))
  const canTrack = c.allowed_actions.add_action === null

  return (
    <div className="space-y-4">
      <Card title="What happened" hint="Plain words first; the workings follow.">
        <div className="flex flex-wrap items-start gap-2">
          <Pill
            label={direction === "down" ? "Margin down" : direction === "up" ? "Margin up" : direction === "flat" ? "Margin steady" : "Margin undefined"}
            tone={direction === "down" ? "bad" : direction === "up" ? "good" : "neutral"}
          />
          <div className="min-w-0 flex-1 space-y-1 text-sm">
            <p className="font-medium">{headline}</p>
            {why.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </div>
      </Card>

      <Card
        title="How it has been"
        hint={`Average margin over the period: ${ratio(avg)}${flagged ? ` · ${flagged} month${flagged > 1 ? "s" : ""} flagged by the watch rules` : " · no month flagged"}.`}
      >
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Watch rules</span>
          <label className="flex items-center gap-1.5">
            Flag a margin drop of
            <Input type="number" min={0} step={0.5} value={rules.marginDrop} onChange={(e) => setRule("marginDrop", e.target.value)} className="h-7 w-16 text-xs" />
            pp or more
          </label>
          <label className="flex items-center gap-1.5">
            Flag a cost-of-services share rise of
            <Input type="number" min={0} step={0.5} value={rules.cosRise} onChange={(e) => setRule("cosRise", e.target.value)} className="h-7 w-16 text-xs" />
            pp or more
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="py-1.5 pr-3 font-semibold">Month</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Revenue</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Cost of services</th>
                <th className="py-1.5 pr-3 text-right font-semibold">COS share</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Opex share</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Margin</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Margin move</th>
                <th className="py-1.5 font-semibold">Watch</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {history.map((h) => (
                <tr key={h.m.period} className={h.m.period === change.to ? "bg-primary/5" : ""}>
                  <td className="py-1.5 pr-3 font-medium">{monthLabel(h.m.period)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{amount(h.m.revenue, cur)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{amount(h.m.cost_of_services, cur)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{ratio(h.cs)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{ratio(h.os)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{ratio(h.mm)}</td>
                  <td className={cn("py-1.5 pr-3 text-right tabular-nums", (h.marginMove ?? 0) < 0 && "text-red-800")}>{h.marginMove === null ? "-" : pp(h.marginMove)}</td>
                  <td className="py-1.5">
                    <span className="flex flex-wrap gap-1">
                      {h.flags.length ? h.flags.map((f) => <Pill key={f} label={f} tone={f === "Margin down" ? "bad" : "warn"} />) : <span className="text-xs text-muted-foreground">-</span>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">COS share = cost of services ÷ revenue. Opex share = operating expense ÷ revenue. Margin = 100% − COS share − opex share.</p>
      </Card>

      <Card title={`What changed: ${monthLabel(change.from)} → ${monthLabel(change.to)}`} hint="The margin shift splits exactly into the change in each cost's share of revenue.">
        <ul className="divide-y text-sm">
          <li className="grid gap-x-3 py-2 sm:grid-cols-[200px_minmax(0,1fr)_auto]">
            <span className="font-medium">Cost of services</span>
            <span className="text-xs text-muted-foreground">
              share of revenue {ratio(cos0)} → {ratio(cos1)}
            </span>
            <span className={cn("font-semibold tabular-nums sm:text-right", (cosEffect ?? 0) < 0 && "text-red-800")}>{pp(cosEffect)} on margin</span>
          </li>
          <li className="grid gap-x-3 py-2 sm:grid-cols-[200px_minmax(0,1fr)_auto]">
            <span className="font-medium">Operating expense</span>
            <span className="text-xs text-muted-foreground">
              share of revenue {ratio(opex0)} → {ratio(opex1)}
            </span>
            <span className={cn("font-semibold tabular-nums sm:text-right", (opexEffect ?? 0) < 0 && "text-red-800")}>{pp(opexEffect)} on margin</span>
          </li>
          <li className="grid gap-x-3 py-2 font-semibold sm:grid-cols-[200px_minmax(0,1fr)_auto]">
            <span>Margin shift</span>
            <span />
            <span className="tabular-nums sm:text-right">{pp(shift)}</span>
          </li>
        </ul>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <h4 className="mb-1 text-sm font-semibold">Cost of services accounts that rose</h4>
            {cosAccounts.length === 0 ? (
              <Empty>None rose.</Empty>
            ) : (
              <ul className="divide-y text-sm">
                {cosAccounts.map((a) => (
                  <MovedAccount key={a.account_id} a={a} cur={cur} unexplained={unexplained.has(a.account_id)} />
                ))}
              </ul>
            )}
          </div>
          <div className="min-w-0">
            <h4 className="mb-1 text-sm font-semibold">Operating expenses that rose</h4>
            {opexAccounts.length === 0 ? (
              <Empty>None rose.</Empty>
            ) : (
              <ul className="divide-y text-sm">
                {opexAccounts.map((a) => (
                  <MovedAccount key={a.account_id} a={a} cur={cur} unexplained={unexplained.has(a.account_id)} />
                ))}
              </ul>
            )}
          </div>
        </div>
        {lostCustomers.length > 0 && (
          <p className="mt-3 border-t pt-3 text-sm">
            <span className="font-semibold">Revenue that fell: </span>
            {lostCustomers.map((d) => `${d.counterparty} ${signed(d.change, cur)}`).join(" · ")}
          </p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Every transaction behind these is under Cost drivers and Revenue drivers, and in the evidence CSV.</p>
      </Card>

      <Card title="How to fix it and keep watching" hint="Checks worked out from the figures above, not by AI. Track one to give it an owner and a due date; its outcome is recorded when it's closed.">
        {suggestions.length === 0 ? (
          <Empty>Nothing to act on: no cost of services account rose and no customer's revenue fell.</Empty>
        ) : (
          <ul className="divide-y">
            {suggestions.map((sg) => {
              const title = sg.title.slice(0, 300)
              return (
                <li key={sg.title} className="flex flex-wrap items-start gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{sg.title}</p>
                    <p className="text-xs text-muted-foreground">{sg.why}</p>
                  </div>
                  {taken.has(title) ? (
                    <Pill label="Tracked" tone="good" />
                  ) : (
                    canTrack && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => void run("add_action", { title, owner_id: c.owner.id, due_date: inAWeek() }, "Tracked as an action.")}
                      >
                        Track as action
                      </Button>
                    )
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <div className="mt-3 space-y-1 border-t pt-3 text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">Monitoring:</span> the watch rules flag any month whose margin drops or whose cost-of-services share rises by more than you set. Tracked actions are listed
            under Owned actions with their owner, due date and outcome.
          </p>
          <p>Open the next period's case on a newer source to see whether the fix worked: its history table shows the months after this one.</p>
        </div>
      </Card>
      {c.owned_actions.length > 0 && <OwnedActions c={c} />}
    </div>
  )
}

function MovedAccount({ a, cur, unexplained }: { a: FpaCostAccount; cur: string; unexplained: boolean }) {
  const vendors = a.contributors.filter((d) => Number(d.change) > 0).slice(0, 2)
  return (
    <li className="py-1.5">
      <p className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{a.account}</span>
        {unexplained && <Pill label="GL ≠ transactions" tone="bad" />}
        <span className="font-semibold tabular-nums text-red-800">{signed(a.change, cur)}</span>
      </p>
      <p className="text-xs text-muted-foreground">
        {amount(a.prior, cur)} → {amount(a.current, cur)}
        {vendors.length > 0 && ` · ${vendors.map((v) => `${v.counterparty} ${signed(v.change, cur)}`).join(", ")}`}
      </p>
    </li>
  )
}

// --- 3. Finance Head sign-off ----------------------------------------------------------

function CommentaryCta({ c }: { c: CaseDetail }) {
  const draft = useFpaCommentary()
  const issues = blockingIssues(fpaState(c))
  if (c.status !== "draft") return null
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
      <span className="flex-1">
        {issues.length ? "Settle the data issues before writing the commentary." : "Reviewed the figures? Draft the commentary next."}
      </span>
      <Button
        size="sm"
        disabled={draft.isPending || issues.length > 0}
        onClick={() => void attempt(() => draft.mutateAsync({ caseId: c.id, version: c.version }), "Commentary drafted: check it in the sign-off step.")}
      >
        <Sparkles /> {draft.isPending ? "Drafting…" : "Draft with AI"}
      </Button>
    </div>
  )
}

/** The cited figures under a sentence: two shown, the rest on request. */
function FactChips({ ids, facts }: { ids: string[]; facts: Map<string, FpaFact> }) {
  const [all, setAll] = useState(false)
  if (!ids.length) return null
  const shown = all ? ids : ids.slice(0, 2)
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1.5">
      {shown.map((id) => {
        const f = facts.get(id)
        return (
          <span key={id} className="rounded bg-secondary px-1.5 py-0.5 text-xs" title={id}>
            {f ? `${f.label}: ${f.value}` : id}
          </span>
        )
      })}
      {ids.length > 2 && (
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => setAll(!all)}>
          {all ? "less" : `+${ids.length - 2} more`}
        </button>
      )}
    </p>
  )
}

/** A card that wears the AI look when the AI wrote its content */
function Framed({ ai, badge, ...props }: { ai: boolean; badge: ReactNode; title: string; hint?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return ai ? <AiCard badge={badge} {...props} /> : <Card {...props} />
}

export function Commentary({ c, s, title = "Finance Head commentary" }: { c: CaseDetail; s: FpaState; title?: string }) {
  const draft = useFpaCommentary()
  const { run, pending } = useRunAction(c)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState("")
  const cm = s.commentary
  const facts = new Map((cm?.facts ?? []).map((f) => [f.id, f]))
  const editable = c.status === "draft"
  const issues = blockingIssues(s).length > 0

  const save = () =>
    void run(
      "set_commentary",
      { highlights: text.split("\n").map((t) => t.trim()).filter((t) => t.length >= 3).map((t) => ({ text: t, fact_ids: [] })) },
      "Commentary saved.",
    ).then((r) => r && setEditing(false))

  return (
    <Framed
      ai={cm?.by === "ai"}
      badge={<AiBadge label="AI drafted · cited" />}
      title={title}
      hint="AI findings cite the engine's facts and never state a figure themselves; the cited values are shown beside them."
      actions={
        editable &&
        !editing && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={draft.isPending || issues} onClick={() => void attempt(() => draft.mutateAsync({ caseId: c.id, version: c.version }), "Commentary drafted.")}>
              <Sparkles /> {draft.isPending ? "Drafting…" : cm ? "Redraft with AI" : "Draft with AI"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setText((cm?.highlights ?? []).map((h) => h.text).join("\n"))
                setEditing(true)
              }}
            >
              {cm ? "Edit by hand" : "Write by hand"}
            </Button>
          </div>
        )
      }
    >
      {editing ? (
        <div className="space-y-2">
          <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="One finding per line" />
          <div className="flex gap-2">
            <Button size="sm" disabled={pending || !text.trim()} onClick={save}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : !cm ? (
        <Empty>{issues ? "Settle the data issues first." : "No commentary yet: draft it with AI or write it by hand."}</Empty>
      ) : (
        <>
          <ul className="space-y-3">
            {cm.highlights.map((h, i) => (
              <li key={i} className="text-sm">
                <p>{h.text}</p>
                <FactChips ids={h.fact_ids} facts={facts} />
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">
            {cm.by === "ai" ? `Drafted by AI (${cm.provenance?.model ?? "model"}, ${cm.provenance?.prompt_version ?? ""})` : `Written by ${cm.author ?? "hand"}`} · {formatDateTime(cm.written_at)}
          </p>
        </>
      )}
    </Framed>
  )
}

/** A week from now (YYYY-MM-DD): an adopted follow-up's due date */
function inAWeek(): string {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
}

const FOLLOW_UP: Record<string, [string, "info" | "warn" | "neutral"]> = {
  question: ["Question", "info"],
  validate: ["Validate", "info"],
  investigate: ["Investigate", "warn"],
}

/** The AI's open questions and checks: they don't block the sign-off; one can be tracked as
 *  an owned action. */
export function FollowUps({ c, s }: { c: CaseDetail; s: FpaState }) {
  const { run, pending } = useRunAction(c)
  const items = (s.follow_ups ?? s.recommended_actions ?? []).filter((f) => f.kind !== "approve")
  if (!items.length) return null
  const taken = new Set(c.owned_actions.map((a) => a.title))
  return (
    <AiCard badge={<AiBadge label="AI suggestions" />} title="Questions and follow-ups" hint="From the AI, for the reviewers. They don't block the sign-off; track one if someone should act on it.">
      <ul className="divide-y">
        {items.map((r) => {
          const [label, tone] = FOLLOW_UP[r.kind] ?? ["Follow-up", "neutral"]
          return (
            <li key={r.text} className="flex items-center gap-2 py-2 text-sm">
              <Pill label={label} tone={tone} />
              <span className="flex-1">{r.text}</span>
              {taken.has(r.text.slice(0, 200)) ? (
                <span className="text-xs text-muted-foreground">Tracked</span>
              ) : (
                c.allowed_actions.add_action === null && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => void run("add_action", { title: r.text.slice(0, 200), owner_id: c.owner.id, due_date: inAWeek() }, "Tracked as an action.")}
                  >
                    Track as action
                  </Button>
                )
              )}
            </li>
          )
        })}
      </ul>
    </AiCard>
  )
}

export function Corrections({ c, s }: { c: CaseDetail; s: FpaState }) {
  const { run, pending } = useRunAction(c)
  const [open, setOpen] = useState(false)
  const end = s.months[s.months.length - 1]!
  const [evidenceAccount, setEvidenceAccount] = useState("")
  const drill = useFpaDrill(evidenceAccount ? { caseId: c.id, accountId: evidenceAccount, period: end } : null)
  const [rationale, setRationale] = useState("")
  const [lines, setLines] = useState([
    { account_id: "", side: "debit", amount: "" },
    { account_id: "", side: "credit", amount: "" },
  ])
  const corrections = s.corrections ?? []
  const taskFor = (id: string) => c.posting_tasks.find((t) => t.reference === `${c.reference}-${id}`)
  const evidence = drill.data?.gl_lines[0]?.id
  const accounts = s.mapping

  return (
    <Card title="Corrections" hint="Only if the books are wrong: a balanced journal the Finance Admin posts in QuickBooks. A fresh source must prove it before the figures are recalculated.">
      {corrections.length === 0 && !open && <p className="text-sm text-muted-foreground">No correction proposed.</p>}
      <ul className="divide-y">
        {corrections.map((x) => {
          const task = taskFor(x.id)
          return (
            <li key={x.id} className="space-y-1.5 py-2.5 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{x.id}</span>
                <Pill label={x.status === "withdrawn" ? "Withdrawn" : task ? "Queued for posting" : "Proposed"} tone={x.status === "withdrawn" ? "neutral" : task ? "info" : "warn"} />
                <span className="text-xs text-muted-foreground">
                  {monthLabel(x.period)} · evidence {x.evidence_gl_line_id} · by {x.proposed_by}
                </span>
              </p>
              <p>{x.rationale}</p>
              <ul className="text-xs">
                {x.lines.map((l, i) => (
                  <li key={i} className="tabular-nums">
                    {accounts.find((a) => a.account_id === l.account_id)?.account ?? l.account_id}: {Number(l.debit) > 0 ? `Dr ${amount(l.debit, s.currency)}` : `Cr ${amount(l.credit, s.currency)}`}
                    {l.memo && <span className="text-muted-foreground"> · {l.memo}</span>}
                  </li>
                ))}
              </ul>
              {x.status === "proposed" && !task && c.allowed_actions.withdraw_correction === null && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => void run("withdraw_correction", { correction_id: x.id }, "Correction withdrawn.")}>
                  Withdraw
                </Button>
              )}
              {x.status === "proposed" && !task && c.allowed_actions.queue_correction === null && (
                <Button size="sm" disabled={pending} onClick={() => void run("queue_correction", { correction_id: x.id }, "Queued for the Finance Admin to post.")}>
                  Queue for posting
                </Button>
              )}
              {task && (
                <div className="rounded-md bg-secondary/40 p-2">
                  <TaskRow t={task} />
                  <TaskActions t={task} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {c.allowed_actions.propose_correction === null &&
        (open ? (
          <form
            className="mt-3 space-y-2 border-t pt-3"
            onSubmit={(e) => {
              e.preventDefault()
              void run(
                "propose_correction",
                {
                  period: end,
                  evidence_gl_line_id: evidence,
                  rationale,
                  lines: lines.map((l) => ({ account_id: l.account_id, [l.side]: l.amount })),
                },
                "Correction proposed.",
              ).then((r) => r && setOpen(false))
            }}
          >
            <p className="text-xs text-muted-foreground">Period: {monthLabel(end)} (the current period only)</p>
            <select className={selectClass} value={evidenceAccount} onChange={(e) => setEvidenceAccount(e.target.value)} aria-label="Evidence account">
              <option value="">GL evidence: the account that is wrong…</option>
              {accounts.map((a) => (
                <option key={a.account_id} value={a.account_id}>
                  {a.account}
                </option>
              ))}
            </select>
            {evidenceAccount && <p className="text-xs text-muted-foreground">Evidence: {evidence ?? "no GL line this month"}</p>}
            <Textarea rows={2} placeholder="Why the books are wrong (at least 20 characters)" value={rationale} onChange={(e) => setRationale(e.target.value)} />
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_110px_140px] gap-2">
                <select className={selectClass} value={l.account_id} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, account_id: e.target.value } : x)))} aria-label={`Line ${i + 1} account`}>
                  <option value="">Account…</option>
                  {accounts.map((a) => (
                    <option key={a.account_id} value={a.account_id}>
                      {a.account}
                    </option>
                  ))}
                </select>
                <select className={selectClass} value={l.side} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, side: e.target.value } : x)))} aria-label={`Line ${i + 1} side`}>
                  <option value="debit">Debit</option>
                  <option value="credit">Credit</option>
                </select>
                <Input inputMode="decimal" placeholder="Amount" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              </div>
            ))}
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setLines([...lines, { account_id: "", side: "debit", amount: "" }])}>
                + Line
              </Button>
              <Button type="submit" size="sm" disabled={pending || !evidence || rationale.trim().length < 20 || lines.some((l) => !l.account_id || !l.amount)}>
                Propose
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button size="sm" variant="ghost" className="mt-2 px-0 text-primary" onClick={() => setOpen(true)}>
            + Propose a correction
          </Button>
        ))}
    </Card>
  )
}

function Exports({ c }: { c: CaseDetail }) {
  const signed = ["approved", "completed"].includes(c.status) && c.approvals.some((a) => a.valid)
  return (
    <Card title="Export">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void apiDownload(`/pod/fpa/cases/${c.id}/evidence.csv`, `${c.reference}-evidence.csv`)}>
          <Download /> Evidence (CSV)
        </Button>
        <span title={signed ? undefined : "Available once the Finance Head has signed off"} className="inline-flex">
          <Button size="sm" variant="outline" disabled={!signed} onClick={() => void apiDownload(`/pod/fpa/cases/${c.id}/pack.json`, `${c.reference}-pack.json`)}>
            <Download /> Approved pack (JSON)
          </Button>
        </span>
      </div>
    </Card>
  )
}

export function SignOff({ c }: { c: CaseDetail }) {
  const s = fpaState(c)
  return (
    <>
      <Commentary c={c} s={s} />
      <FollowUps c={c} s={s} />
      {/* Only what really needs settling (or tracking): no empty cards */}
      {c.review_tasks.length > 0 && <ReviewTasks c={c} />}
      {c.owned_actions.length > 0 && <OwnedActions c={c} />}
      <Corrections c={c} s={s} />
      <Exports c={c} />
    </>
  )
}
