import { useState, type ReactNode } from "react"
import { useSearchParams } from "react-router"
import { ArrowRight, Check, CircleCheck, Hourglass } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import type { CaseDetail } from "../api"
import { useWorkflows } from "../hooks"
import { formatDateTime } from "../labels"
import { useRunAction } from "../use-run-action"
import type { FlowStep, NextAction } from "../flows/types"
import { CaseAudit, CaseData, PostingTasks } from "./case-extras"
import { Artifacts } from "./case-messages"
import { OwnedActions } from "./case-sections"

/** Before approving / completing: the reasons, folded under one line. */
function Reasons({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null
  return (
    <details className="group mt-2 text-xs">
      <summary className="cursor-pointer text-amber-800 marker:text-amber-700 hover:underline dark:text-amber-300">
        {items.length} thing{items.length > 1 ? "s" : ""} {title}
      </summary>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
        {items.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
    </details>
  )
}

/** The one thing to do now, with its button; approving and completing happen here. */
function NextCard({ c, next, onGo }: { c: CaseDetail; next: NextAction; onGo: (step: string) => void }) {
  const { run, pending } = useRunAction(c)
  const { data: workflows } = useWorkflows()
  const signoff = c.next_signoff ?? workflows?.find((w) => w.key === c.workflow)?.signoff_as ?? "Finance Admin"
  const a = c.allowed_actions
  const Icon = next.kind === "done" ? CircleCheck : next.kind === "wait" ? Hourglass : ArrowRight
  const canApprove = c.status === "draft" && a.approve === null
  const canComplete = c.status === "approved" && a.complete === null
  return (
    <section
      aria-label="Next step"
      className={cn(
        "rounded-xl border px-4 py-3",
        next.kind === "do" ? "border-primary/40 bg-primary/5 dark:bg-primary/10" : "border-border/80 bg-card",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 flex-1 items-start gap-2 text-sm">
          <Icon className={cn("mt-0.5 size-4 shrink-0", next.kind === "do" ? "text-primary" : "text-muted-foreground")} aria-hidden />
          <span>
            <span className="mr-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Next</span>
            <span className="font-medium text-foreground">{next.text}</span>
          </span>
        </p>
        {canApprove ? (
          <Button size="sm" disabled={pending} onClick={() => void run("approve", {}, signoff === "Finance Admin" ? "Case approved." : `Signed off as ${signoff}.`)}>
            {signoff === "Finance Admin" ? "Approve case" : `Sign off as ${signoff}`}
          </Button>
        ) : canComplete ? (
          <Button size="sm" disabled={pending} onClick={() => void run("complete", {}, "Case completed.")}>
            Complete case
          </Button>
        ) : (
          next.step &&
          next.kind === "do" && (
            <Button size="sm" variant="outline" onClick={() => onGo(next.step!)}>
              Open step <ArrowRight className="size-3.5" />
            </Button>
          )
        )}
      </div>
      {c.status === "draft" && !canApprove && <Reasons title="before you can approve" items={c.blockers} />}
      {c.status === "approved" && !canComplete && <Reasons title="before you can complete" items={c.completion_blockers} />}
      {c.approvals.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
          {c.approvals.map((ap) => (
            <li key={ap.id} className={ap.valid ? "" : "line-through"}>
              {ap.capacity === "Finance Admin" ? "Approved" : `Signed off as ${ap.capacity}`} by {ap.user.name} · {formatDateTime(ap.created_at)}
              {!ap.valid && " (changed since)"}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type StepState = "done" | "current" | "upcoming"

/** One step view at a time with clean top stepper and top action banner. */
export function CaseSteps({
  c,
  steps,
  next,
  ownsPosting,
  aside,
}: {
  c: CaseDetail
  steps: FlowStep[]
  next: NextAction
  ownsPosting: boolean
  /** More cards under "What's next" (e.g. related cases) */
  aside?: ReactNode
}) {
  const [params] = useSearchParams()
  const asked = params.get("step")
  const currentIdx = next.kind === "done" ? steps.length - 1 : Math.max(0, steps.findIndex((s) => s.key === next.step))
  
  // Default to asked step, or next action step, or first step
  const initialKey = asked ?? (next.step && steps.some((s) => s.key === next.step) ? next.step : steps[currentIdx]?.key ?? steps[0]?.key ?? "")
  const [activeKey, setActiveKey] = useState<string>(initialKey)
  
  const stateOf = (i: number): StepState => (i < currentIdx ? "done" : i === currentIdx ? "current" : "upcoming")
  const activeStepIdx = Math.max(0, steps.findIndex((s) => s.key === activeKey))
  const activeStep = steps[activeStepIdx] ?? steps[0]!

  const go = (key: string) => {
    setActiveKey(key)
  }

  return (
    <div className="space-y-4">
      <NextCard c={c} next={next} onGo={go} />

      <nav aria-label="Steps" className="flex overflow-x-auto border-b">
        {steps.map((s, i) => {
          const state = stateOf(i)
          const isSelected = s.key === activeKey
          const badge = s.badge?.(c) ?? 0
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => go(s.key)}
              aria-current={isSelected ? "step" : undefined}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors",
                isSelected ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "flex size-5 items-center justify-center rounded-full text-[11px] font-semibold",
                  state === "done" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200" : isSelected ? "bg-primary text-primary-foreground" : "bg-muted",
                )}
              >
                {state === "done" ? <Check className="size-3" aria-label="done" /> : i + 1}
              </span>
              {s.label}
              {badge > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">{badge}</span>}
            </button>
          )
        })}
      </nav>

      <div className="space-y-4">
        <section aria-label={activeStep.label} className="space-y-4">
          <activeStep.Body c={c} />
        </section>

        {/* Optional Aside Content (e.g. Related Cases) */}
        {aside && <div className="pt-2">{aside}</div>}

        {/* 4. COLLAPSIBLE TECHNICAL DETAILS & AUDIT */}
        <details className="group rounded-xl border border-border/80 bg-card">
          <summary className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
            <span>More: documents, follow-ups and history</span>
          </summary>
          <div className="space-y-4 border-t border-border/60 p-4">
            <Artifacts c={c} />
            <OwnedActions c={c} />
            {!ownsPosting && <PostingTasks c={c} />}
            <CaseData c={c} />
            <CaseAudit c={c} />
          </div>
        </details>
      </div>
    </div>
  )
}
