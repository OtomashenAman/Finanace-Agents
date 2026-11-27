import { useState } from "react"
import { Link, useParams } from "react-router"
import { ArrowLeft, Check, Circle, CircleDot } from "lucide-react"

import { cn } from "@/lib/utils"

import type { CustomerTrail, TrailAgent, TrailEvent, TrailInvoice, TrailStage } from "./api"
import { Card, Empty, LoadError, Loading, Pill } from "./components/bits"
import { PodPage } from "./components/pod-page"
import { useCustomerTrail } from "./hooks"
import { CASE_STATUS, formatDateTime, WORKFLOW_SHORT, type Tone } from "./labels"

const AGENT_LABEL: Record<TrailAgent, string> = { source: "Books (QuickBooks)", ...WORKFLOW_SHORT }

/** One color per agent, used on the journey, the timeline dots and the filter chips */
const AGENT_DOT: Record<TrailAgent, string> = {
  source: "bg-slate-400",
  ar_collections: "bg-sky-500",
  bank_recon: "bg-emerald-500",
  treasury: "bg-amber-500",
  fpa_trend: "bg-violet-500",
  reporting: "bg-fuchsia-500",
  ap_followups: "bg-orange-500",
}

const INVOICE_STATUS: Record<TrailInvoice["status"], [string, Tone]> = {
  paid: ["Paid", "good"],
  open: ["Open", "info"],
  overdue: ["Overdue", "bad"],
  unknown: ["Not in latest books", "neutral"],
}

const money = (v: string | null | undefined, currency: string | null) =>
  v === null || v === undefined
    ? "-"
    : `${currency ?? ""} ${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim()

const when = (e: TrailEvent) =>
  e.date_only ? new Date(e.at).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" }) : formatDateTime(e.at)

/** The journey left to right: invoiced → chased → promised → paid → reconciled → forecast →
 *  reported, each step a dot joined to the next, colored by how far it got. */
function Journey({ stages }: { stages: TrailStage[] }) {
  return (
    <ol className="grid gap-3 sm:flex sm:items-start sm:gap-0">
      {stages.map((s, i) => (
        <li key={s.key} className="relative flex gap-3 sm:flex-1 sm:flex-col sm:items-center sm:gap-1.5 sm:text-center">
          {i > 0 && (
            <span
              aria-hidden
              className={cn(
                "absolute hidden h-0.5 sm:top-3.5 sm:right-1/2 sm:block sm:w-full",
                s.status !== "not_started" && stages[i - 1]!.status !== "not_started" ? "bg-emerald-500/60" : "bg-border",
              )}
            />
          )}
          <span
            className={cn(
              "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border-2",
              s.status === "done" && "border-emerald-500 bg-emerald-500 text-white",
              s.status === "in_progress" && "border-amber-500 bg-card text-amber-600",
              s.status === "not_started" && "border-border bg-card text-muted-foreground",
            )}
          >
            {s.status === "done" ? <Check className="size-4" aria-hidden /> : s.status === "in_progress" ? <CircleDot className="size-4" aria-hidden /> : <Circle className="size-3" aria-hidden />}
          </span>
          <span className="min-w-0 sm:px-1">
            <span className="block text-sm font-semibold">{s.label}</span>
            <span className="block text-[11px] text-muted-foreground">{AGENT_LABEL[s.agent]}</span>
            <span className="block text-xs">{s.detail}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

function Timeline({ t }: { t: CustomerTrail }) {
  const agents = Array.from(new Set(t.events.map((e) => e.agent)))
  const [shown, setShown] = useState<Set<TrailAgent>>(new Set())
  const events = (shown.size ? t.events.filter((e) => shown.has(e.agent)) : t.events).slice().reverse()
  const toggle = (a: TrailAgent) =>
    setShown((prev) => {
      const next = new Set(prev)
      if (next.has(a)) next.delete(a)
      else next.add(a)
      return next
    })
  return (
    <Card title="Everything that happened" hint="Newest first. Each entry links to the case that did it.">
      {agents.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {agents.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => toggle(a)}
              aria-pressed={shown.has(a)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                shown.has(a) ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className={cn("size-2 rounded-full", AGENT_DOT[a])} aria-hidden />
              {AGENT_LABEL[a]}
            </button>
          ))}
        </div>
      )}
      {events.length === 0 ? (
        <Empty>Nothing yet.</Empty>
      ) : (
        <ol className="relative ml-1.5 border-l border-border pl-5">
          {events.map((e, i) => (
            <li key={`${e.kind}-${e.at}-${i}`} className="relative pb-4 last:pb-0">
              <span className={cn("absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-card", AGENT_DOT[e.agent])} aria-hidden />
              <p className="text-[11px] text-muted-foreground">
                {when(e)} · {AGENT_LABEL[e.agent]}
                {e.case_id && (
                  <>
                    {" · "}
                    <Link to={`/pod/cases/${e.case_id}`} className="font-semibold text-primary hover:underline">
                      {e.case_reference}
                    </Link>
                  </>
                )}
              </p>
              <p className="text-sm font-medium">{e.title}</p>
              {e.detail && <p className="text-xs break-words text-muted-foreground">{e.detail}</p>}
              {e.invoice_numbers.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-1">
                  {e.invoice_numbers.map((n) => (
                    <span key={n} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                      {n}
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}

function Invoices({ t }: { t: CustomerTrail }) {
  const refs = new Map(t.cases.map((c) => [c.id, c]))
  return (
    <Card title="Invoices" hint={t.as_of ? `Balances from the books as of ${t.as_of}.` : undefined}>
      {t.invoices.length === 0 ? (
        <Empty>No invoices for this customer.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="py-1.5 pr-3 font-semibold">Invoice</th>
                <th className="py-1.5 pr-3 font-semibold">Customer</th>
                <th className="py-1.5 pr-3 font-semibold">Status</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Open</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Promised</th>
                <th className="py-1.5 pr-3 text-right font-semibold">Received</th>
                <th className="py-1.5 font-semibold">Cases</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {t.invoices.map((inv) => {
                const [label, tone] = INVOICE_STATUS[inv.status]
                return (
                  <tr key={inv.id}>
                    <td className="py-1.5 pr-3">
                      <span className="font-medium">{inv.number}</span>
                      {inv.due_date && <span className="block text-[11px] whitespace-nowrap text-muted-foreground">due {inv.due_date}</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-xs">{t.name}</td>
                    <td className="py-1.5 pr-3">
                      <Pill label={inv.status === "overdue" ? `${label} ${inv.days_overdue} d` : label} tone={tone} />
                    </td>
                    <td className="py-1.5 pr-3 text-right whitespace-nowrap tabular-nums">{money(inv.balance, t.currency)}</td>
                    <td className="py-1.5 pr-3 text-right whitespace-nowrap tabular-nums">{Number(inv.promised) ? money(inv.promised, t.currency) : "-"}</td>
                    <td className="py-1.5 pr-3 text-right whitespace-nowrap tabular-nums">{Number(inv.received) ? money(inv.received, t.currency) : "-"}</td>
                    <td className="py-1.5 text-xs">
                      {inv.case_ids.length === 0
                        ? "-"
                        : inv.case_ids.map((id) => (
                            <Link key={id} to={`/pod/cases/${id}`} className="mr-1.5 font-semibold text-primary hover:underline">
                              {refs.get(id)?.reference ?? "case"}
                            </Link>
                          ))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function Cases({ t }: { t: CustomerTrail }) {
  return (
    <Card title="Cases across the agents" hint="Every case that touched this customer.">
      {t.cases.length === 0 ? (
        <Empty>No case yet.</Empty>
      ) : (
        <ul className="divide-y text-sm">
          {t.cases.map((c) => {
            const [label, tone] = CASE_STATUS[c.status]
            return (
              <li key={c.id} className="py-2">
                <p className="flex flex-wrap items-center gap-2">
                  <span className={cn("size-2 rounded-full", AGENT_DOT[c.workflow])} aria-hidden />
                  <Link to={`/pod/cases/${c.id}`} className="font-semibold text-primary hover:underline">
                    {c.reference}
                  </Link>
                  <span className="text-xs text-muted-foreground">{WORKFLOW_SHORT[c.workflow]}</span>
                  <Pill label={label} tone={tone} />
                </p>
                <p className="mt-0.5 text-xs">{c.summary ?? c.title}</p>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

/** One customer end to end: what the books say, what each agent did, joined in one place. */
export function CustomerTrailPage() {
  const { entityId, customerId } = useParams()
  const { data: t, isPending, isError } = useCustomerTrail(entityId, customerId)
  return (
    <PodPage title={t ? `${t.name} · customer trail` : "Customer trail"} subtitle="Every agent's work for one customer, connected end to end">
      {isPending && <Loading what="the customer trail" />}
      {isError && <LoadError what="this customer (it may not exist or isn't in your entities)" />}
      {t && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-4 py-3 shadow-2xs">
            <div className="min-w-0">
              <Link to="/pod/cases" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                <ArrowLeft className="size-3" aria-hidden /> Cases
              </Link>
              <h1 className="text-base font-bold tracking-tight text-brand-navy dark:text-foreground">{t.name}</h1>
              <p className="text-xs text-muted-foreground">
                {t.email ?? "No verified contact"}
                {t.as_of && <> · books as of {t.as_of}</>}
              </p>
            </div>
          </div>

          <Card title="In plain words">
            <ul className="space-y-1.5 text-sm">
              {t.summary.map((line) => (
                <li key={line} className="flex gap-2">
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="The journey" hint="Each step is one agent's part. Green: done · amber: under way · grey: not started.">
            <Journey stages={t.stages} />
          </Card>

          <Invoices t={t} />

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            <Timeline t={t} />
            <div className="min-w-0">
              <Cases t={t} />
            </div>
          </div>
        </div>
      )}
    </PodPage>
  )
}
