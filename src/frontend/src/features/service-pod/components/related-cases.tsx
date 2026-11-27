import { Link } from "react-router"
import { Route } from "lucide-react"

import type { CaseDetail } from "../api"
import { CASE_STATUS, customerTrailPath, WORKFLOW_SHORT } from "../labels"
import { Card, Pill } from "./bits"

/** The customer's whole journey across the agents (cases about one customer only) */
export function TrailLink({ c }: { c: CaseDetail }) {
  const customerId = c.selection.customer_id
  if (typeof customerId !== "string" || !customerId) return null
  return (
    <Link
      to={customerTrailPath(c.entity.id, customerId)}
      className="inline-flex items-center gap-1 rounded-md border border-border/80 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/5"
    >
      <Route className="size-3.5" aria-hidden /> Customer trail
    </Link>
  )
}

/** Other workflows' cases about the same customer: the bank receipt that pays an AR
 *  promise, or the promises a receipt relates to. */
export function RelatedCases({ c }: { c: CaseDetail }) {
  if (c.related_cases.length === 0) return null
  return (
    <Card title="Related cases" hint="Same customer, other workflows." actions={<TrailLink c={c} />}>
      <ul className="divide-y text-sm">
        {c.related_cases.map((r) => {
          const [label, tone] = CASE_STATUS[r.status]
          return (
            <li key={r.id} className="py-2">
              <p className="flex flex-wrap items-center gap-2">
                <Link to={`/pod/cases/${r.id}`} className="font-semibold text-primary hover:underline">
                  {r.reference}
                </Link>
                <span className="text-xs text-muted-foreground">{WORKFLOW_SHORT[r.workflow]}</span>
                <Pill label={label} tone={tone} />
              </p>
              {r.summary && <p className="mt-0.5 text-xs">{r.summary}</p>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
