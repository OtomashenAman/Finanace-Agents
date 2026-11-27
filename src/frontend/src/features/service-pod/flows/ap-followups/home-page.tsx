import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { Mail, ShieldCheck } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

import type { ApInboxItem, ApTower, ApTowerRow } from "../../api"
import { Card, Empty, LoadError, Loading, Pill } from "../../components/bits"
import { JourneyStrip } from "../../components/case-steps"
import { WorkflowWorkspace } from "../../components/workspace"
import {
  useApDeleteTerms,
  useApHolds,
  useApInbox,
  useApIntake,
  useApPlaceHold,
  useApReleaseHold,
  useApSetTerms,
  useApTerms,
  useApTower,
  useIsPodAdmin,
} from "../../hooks"
import { formatDateTime } from "../../labels"
import { attempt } from "../../ui"
import { Kpi, Toolbar } from "../shared-ui"
import { day, dueIn, HOME_LABEL, money, SITUATION } from "./meta"
import { AP_STEPS } from "./steps"

type Tab = "inbox" | "tower" | "terms"
const TABS: [Tab, string][] = [
  ["inbox", "Candidate inbox"],
  ["tower", "Payment control tower"],
  ["terms", "Signed terms & holds"],
]

/** The workflow's home: candidate emails as cases, the Finance Admin's view of open AP by
 *  due date, and what Finance keeps beside the books (signed terms, holds). */
export function ApHomePage() {
  const [tab, setTab] = useState<Tab>("inbox")
  return (
    <WorkflowWorkspace workflow="ap_followups" homeLabel={HOME_LABEL}>
      <JourneyStrip workflow="ap_followups" home={HOME_LABEL} steps={AP_STEPS} />
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="AP views">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-medium",
              tab === key ? "border-primary bg-primary/10 text-primary" : "bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "inbox" && <Inbox />}
      {tab === "tower" && <ControlTower />}
      {tab === "terms" && <TermsAndHolds />}
    </WorkflowWorkspace>
  )
}

// --- candidate inbox ----------------------------------------------------------------------

type Filter = "all" | "review" | "reply" | "done"

function Inbox() {
  const { data = [], isPending, isError } = useApInbox()
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const groups: Record<Filter, (i: ApInboxItem) => boolean> = {
    all: () => true,
    review: (i) => i.open_tasks > 0,
    reply: (i) => !i.replied && i.case.status === "draft",
    done: (i) => i.replied || i.case.status !== "draft",
  }
  const q = search.trim().toLowerCase()
  const shown = data.filter(
    (i) => groups[filter](i) && (!q || `${i.candidate} ${i.from_email} ${i.invoices.join(" ")} ${i.subject}`.toLowerCase().includes(q)),
  )
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,0.6fr)]">
      <Card title="Candidate inbox" hint="Emails from candidates in the books open a case automatically from the mailbox. Each is matched, classified and drafted for approval.">
        {isPending && <Loading what="the inbox" />}
        {isError && <LoadError what="the inbox" />}
        {!isPending && (
          <Toolbar<Filter>
            search={search}
            onSearch={setSearch}
            placeholder="Search candidate or invoice…"
            filters={(
              [
                ["all", "All"],
                ["review", "Needs review"],
                ["reply", "To reply"],
                ["done", "Replied"],
              ] as const
            ).map(([key, label]) => ({ key, label, count: data.filter(groups[key]).length }))}
            active={filter}
            onFilter={setFilter}
          />
        )}
        {data.length === 0 && !isPending ? (
          <Empty icon={<Mail className="size-5" />}>No candidate emails yet. They appear here as they arrive, or log one by hand.</Empty>
        ) : (
          <ul className="divide-y">
            {shown.map((i) => {
              const meta = i.classification ? SITUATION[i.classification] : null
              return (
                <li key={i.case.id}>
                  <Link to={`/pod/cases/${i.case.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 py-2.5 hover:bg-secondary/40">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-brand-navy">{i.candidate}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {i.invoices.join(", ") || "no invoice number"}
                        {i.amount !== null && ` · ${money(i.amount, i.currency)}`}
                        {" · "}
                        {i.case.reference}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs">
                      {meta && <Pill label={meta.label} tone={meta.tone} />}
                      {i.due && <span className="text-muted-foreground">{day(i.due, true)}</span>}
                      {i.open_tasks > 0 && <Pill label={`${i.open_tasks} to review`} tone="warn" />}
                      {i.replied ? <Pill label="Replied" tone="good" /> : <Pill label="To reply" tone="neutral" />}
                    </span>
                  </Link>
                </li>
              )
            })}
            {shown.length === 0 && data.length > 0 && <li className="py-3 text-sm text-muted-foreground">Nothing matches.</li>}
          </ul>
        )}
      </Card>
      <LogEmail />
    </div>
  )
}

function LogEmail() {
  const intake = useApIntake()
  const navigate = useNavigate()
  const [from, setFrom] = useState("")
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  return (
    <Card title="Log an email" hint="A candidate email that came another way (forwarded, pasted): it is matched and classified like one from the mailbox.">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          void attempt(() => intake.mutateAsync({ from_email: from.trim(), subject: subject.trim(), body }), (c) => `${c.reference} opened.`).then(
            (c) => c && void navigate(`/pod/cases/${c.id}`),
          )
        }}
      >
        <Input type="email" required placeholder="From (the candidate's email)" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <Textarea required rows={5} placeholder="“Can you confirm when my invoice will be paid?”" value={body} onChange={(e) => setBody(e.target.value)} />
        <Button type="submit" size="sm" disabled={intake.isPending || !from.trim() || !body.trim()}>
          Open case
        </Button>
      </form>
    </Card>
  )
}

// --- payment control tower ------------------------------------------------------------------------

function ControlTower() {
  const { data, isPending, isError } = useApTower()
  if (isPending) return <Loading what="open AP" />
  if (isError) return <LoadError what="open AP" />
  if (!data.entities.length) return <Empty>No books with vendors and bills yet: refresh a QuickBooks source (bills and bill payments are read with it) or upload a QuickBooks Desktop export.</Empty>
  return <Tower t={data} />
}

function Tower({ t }: { t: ApTower }) {
  const cur = t.currency ?? ""
  const tile = (x: { amount: string; count: number }) => `${money(x.amount, cur)} · ${x.count}`
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Total open AP" value={tile(t.total_open)} />
        <Kpi label="Due in 7 days" value={tile(t.due_7_days)} />
        <Kpi label="Due today" value={tile(t.due_today)} />
        <Kpi label="Overdue" value={tile(t.overdue)} />
      </div>
      <p className="text-xs text-muted-foreground">
        As of {day(t.as_of)} · books {t.entities.join(", ")} as of {day(t.books_as_of)}. Due dates follow the signed terms where recorded, else QuickBooks'.
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.5fr)]">
        <Card title="Upcoming candidate payments" hint="Open bills by due date.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                  <th className="py-1.5 pr-3 font-semibold">Candidate / invoice</th>
                  <th className="py-1.5 pr-3 text-right font-semibold">Open</th>
                  <th className="py-1.5 pr-3 font-semibold">Terms</th>
                  <th className="py-1.5 pr-3 font-semibold">Due date</th>
                  <th className="py-1.5 pr-3 font-semibold">Status</th>
                  <th className="py-1.5 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {t.rows.map((r) => (
                  <TowerLine key={`${r.entity_id}-${r.bill_id}`} r={r} cur={cur} />
                ))}
              </tbody>
            </table>
          </div>
          {t.rows.length === 0 && <Empty>No open bills.</Empty>}
        </Card>
        <div className="space-y-4">
          <Card title="Payment calendar" hint="Next 14 days.">
            {t.calendar.length === 0 ? (
              <Empty>Nothing due.</Empty>
            ) : (
              <ul className="divide-y text-sm">
                {t.calendar.map((d) => (
                  <li key={d.day} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="font-medium">{day(d.day, true)}</span>
                    <span className="text-right tabular-nums">
                      {money(d.amount, cur)}
                      <span className="block text-xs text-muted-foreground">
                        {d.count} payment{d.count === 1 ? "" : "s"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Control">
            <p className="flex gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="size-4 shrink-0 text-emerald-600" aria-hidden />
              The AI reads QuickBooks and calculates due dates; it never initiates transfers or posts payments. The Finance Admin approves and executes payments, then the
              next QuickBooks refresh records them here.
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}

function TowerLine({ r, cur }: { r: ApTowerRow; cur: string }) {
  const admin = useIsPodAdmin()
  const place = useApPlaceHold()
  const [holding, setHolding] = useState(false)
  const [reason, setReason] = useState("")
  const meta = SITUATION[r.situation]
  return (
    <>
      <tr>
        <td className="py-2 pr-3">
          <span className="font-medium">{r.candidate}</span>
          <span className="block text-xs text-muted-foreground">
            {r.number}
            {Number(r.paid) > 0 && ` · ${money(r.paid, cur)} paid`}
          </span>
        </td>
        <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">{money(r.balance, cur)}</td>
        <td className="py-2 pr-3 text-xs">{r.terms ?? "-"}</td>
        <td className="py-2 pr-3 whitespace-nowrap">
          {day(r.due, true)}
          <span className="block text-xs text-muted-foreground">{dueIn(r.days_to_due)}</span>
        </td>
        <td className="py-2 pr-3">
          <Pill label={meta.label} tone={meta.tone} />
          {r.hold_reason && <span className="block max-w-[180px] truncate text-xs text-muted-foreground" title={r.hold_reason}>{r.hold_reason}</span>}
        </td>
        <td className="py-2 text-xs whitespace-nowrap">
          {r.case ? (
            <Link to={`/pod/cases/${r.case.id}`} className="font-semibold text-primary hover:underline">
              {r.case.reference}
            </Link>
          ) : (
            <span className="text-muted-foreground">-</span>
          )}
          {admin && r.situation !== "on_hold" && (
            <Button size="sm" variant="ghost" className="ml-1 h-7 px-2 text-xs" onClick={() => setHolding(!holding)}>
              Hold
            </Button>
          )}
        </td>
      </tr>
      {holding && (
        <tr>
          <td colSpan={6} className="pb-3">
            <div className="flex flex-wrap gap-2">
              <Input className="h-8 min-w-0 flex-1 text-sm" placeholder="Why is payment on hold? (kept with the hold; replies stay neutral)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button
                size="sm"
                disabled={place.isPending || reason.trim().length < 5}
                onClick={() =>
                  void attempt(() => place.mutateAsync({ entity_id: r.entity_id, bill_id: r.bill_id, reason: reason.trim() }), `Payment of ${r.number} on hold.`).then(
                    (ok) => ok && setHolding(false),
                  )
                }
              >
                Place hold
              </Button>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

// --- signed terms and holds ------------------------------------------------------------------------

function TermsAndHolds() {
  const admin = useIsPodAdmin()
  const tower = useApTower()
  const terms = useApTerms()
  const holds = useApHolds()
  const setTerms = useApSetTerms()
  const removeTerms = useApDeleteTerms()
  const release = useApReleaseHold()
  const [vendor, setVendor] = useState("")
  const [days, setDays] = useState("30")
  const [ref, setRef] = useState("")
  const [notes, setNotes] = useState<Record<string, string>>({})
  const candidates = [...new Map((tower.data?.rows ?? []).map((r) => [`${r.entity_id}|${r.vendor_id}`, r])).values()].sort((a, b) =>
    a.candidate.localeCompare(b.candidate),
  )
  const chosen = candidates.find((r) => `${r.entity_id}|${r.vendor_id}` === vendor)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
      <Card title="Signed payment terms" hint="From each candidate's signed agreement. They win over the Terms in QuickBooks and are shown as the evidence on every reply.">
        {terms.data?.length ? (
          <ul className="divide-y text-sm">
            {terms.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{t.vendor_name}</span> · Net {t.net_days}
                  <span className="block text-xs text-muted-foreground">
                    {t.agreement_ref} · {t.set_by}, {formatDateTime(t.updated_at)}
                  </span>
                </span>
                {admin && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={removeTerms.isPending} onClick={() => void attempt(() => removeTerms.mutateAsync(t.id), "Removed: QuickBooks' terms apply again.")}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty>None recorded: QuickBooks' terms are used.</Empty>
        )}
        {admin && (
          <form
            className="mt-3 grid gap-2 border-t pt-3 sm:grid-cols-[minmax(0,1fr)_6rem]"
            onSubmit={(e) => {
              e.preventDefault()
              if (!chosen) return
              void attempt(
                () => setTerms.mutateAsync({ entity_id: chosen.entity_id, vendor_id: chosen.vendor_id, net_days: Number(days), agreement_ref: ref.trim() }),
                `Signed terms saved for ${chosen.candidate}.`,
              ).then((ok) => ok && setRef(""))
            }}
          >
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={vendor} onChange={(e) => setVendor(e.target.value)} aria-label="Candidate">
              <option value="">Candidate with open bills…</option>
              {candidates.map((r) => (
                <option key={`${r.entity_id}|${r.vendor_id}`} value={`${r.entity_id}|${r.vendor_id}`}>
                  {r.candidate} ({r.entity_code})
                </option>
              ))}
            </select>
            <Input type="number" min={0} max={365} value={days} onChange={(e) => setDays(e.target.value)} aria-label="Net days" />
            <Input className="sm:col-span-2" placeholder="Agreement reference, e.g. MSA-2026-014 signed 3 Mar 2026" value={ref} onChange={(e) => setRef(e.target.value)} />
            <Button type="submit" size="sm" className="sm:col-span-2 sm:justify-self-start" disabled={!chosen || ref.trim().length < 3 || setTerms.isPending}>
              Save signed terms
            </Button>
          </form>
        )}
      </Card>
      <Card title="Payment holds" hint="Approved holds: replies about these bills stay neutral until released. Place one from the control tower.">
        {holds.data?.length ? (
          <ul className="divide-y text-sm">
            {holds.data.map((h) => (
              <li key={h.id} className="space-y-1 py-2">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{h.bill_number}</span>
                  <Pill label={h.released_at ? "Released" : "On hold"} tone={h.released_at ? "neutral" : "warn"} />
                </p>
                <p className="text-xs">{h.reason}</p>
                <p className="text-xs text-muted-foreground">
                  {h.placed_by}, {formatDateTime(h.created_at)}
                  {h.released_at && ` · released by ${h.released_by}, ${formatDateTime(h.released_at)}: ${h.release_note}`}
                </p>
                {admin && !h.released_at && (
                  <div className="flex gap-2">
                    <Input className="h-8 text-sm" placeholder="Why release it?" value={notes[h.id] ?? ""} onChange={(e) => setNotes({ ...notes, [h.id]: e.target.value })} />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={release.isPending || (notes[h.id] ?? "").trim().length < 3}
                      onClick={() => void attempt(() => release.mutateAsync({ id: h.id, note: (notes[h.id] ?? "").trim() }), "Hold released.")}
                    >
                      Release
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No holds.</Empty>
        )}
      </Card>
    </div>
  )
}
