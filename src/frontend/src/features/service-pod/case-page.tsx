import { Link, useParams } from "react-router"
import { ArrowLeft } from "lucide-react"

import type { CaseDetail } from "./api"
import { DemoBadge, LoadError, Loading, Pill } from "./components/bits"
import { CaseAudit, CaseData, PostingTasks } from "./components/case-extras"
import { Artifacts, Messages } from "./components/case-messages"
import { Commitments, Decisions, OwnedActions, ReviewTasks } from "./components/case-sections"
import { CaseSteps } from "./components/case-steps"
import { PodPage } from "./components/pod-page"
import { RefreshSource } from "./components/refresh-source"
import { RelatedCases, TrailLink } from "./components/related-cases"
import { FLOW_UI } from "./flows"
import type { NextAction } from "./flows/types"
import { useCase } from "./hooks"
import { CASE_PHASE, CASE_STATUS, formatDateTime, WORKFLOW_SHORT, WORKFLOW_SLUG } from "./labels"

/** One line under the page title: back to the workflow's cases, where the case stands, and
 *  which books it reads. */
function CaseMeta({ c, next }: { c: CaseDetail; next?: NextAction }) {
  const [label, tone] = next ? CASE_PHASE[next.phase] : CASE_STATUS[c.status]
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <Link to={`/pod/${WORKFLOW_SLUG[c.workflow]}/cases`} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> {WORKFLOW_SHORT[c.workflow]}
      </Link>
      <Pill label={label} tone={tone} />
      {c.is_demo && <DemoBadge />}
      <TrailLink c={c} />
      <span className="ml-auto text-xs text-muted-foreground">
        {c.snapshot.company_name} ({c.entity.code}) · books as of {c.snapshot.as_of} · opened by {c.owner.name}
      </span>
    </div>
  )
}

/** One case: where it stands, the one thing to do next, then its steps. */
export function CasePage() {
  const { caseId } = useParams()
  const { data: c, isPending, isError } = useCase(caseId)
  const flow = c ? FLOW_UI[c.workflow] : undefined
  const next = c && flow?.steps && flow.nextAction ? flow.nextAction(c) : undefined
  return (
    <PodPage title={c ? c.title : "Case"} subtitle={c ? `${c.reference} · updated ${formatDateTime(c.updated_at)}` : undefined}>
      {isPending && <Loading what="the case" />}
      {isError && <LoadError what="this case (it may not exist or isn't yours)" />}
      {c && (
        <div className="space-y-4">
          <CaseMeta c={c} next={next} />
          <RefreshSource c={c} />
          {flow?.steps && next ? (
            <CaseSteps key={c.id} c={c} steps={flow.steps} next={next} ownsPosting={flow.ownsPosting} aside={<RelatedCases c={c} />} />
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
              <div className="space-y-6">
                {flow?.CasePanel && <flow.CasePanel c={c} />}
                <ReviewTasks c={c} />
                <Messages c={c} purposes={flow?.purposes} ReplyPanel={flow?.ReplyPanel} />
                {(flow?.showsCommitments ?? true) && <Commitments c={c} />}
                <OwnedActions c={c} />
                <Artifacts c={c} />
                {!flow?.ownsPosting && <PostingTasks c={c} />}
                <CaseData c={c} />
                <CaseAudit c={c} />
              </div>
              <div className="space-y-6 xl:sticky xl:top-4 xl:self-start">
                <Decisions c={c} />
                <RelatedCases c={c} />
              </div>
            </div>
          )}
        </div>
      )}
    </PodPage>
  )
}
