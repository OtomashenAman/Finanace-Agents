import { Link, Navigate, useParams } from "react-router"
import { ArrowRight } from "lucide-react"

import { LoadError, Loading } from "./components/bits"
import { FLOW_UI } from "./flows"
import { useWorkflows } from "./hooks"
import { AI_AGENTS, WORKFLOW_SLUG, workflowFromSlug } from "./labels"

/** One card per workflow that has its screens (where its cases start); the rest are listed
 *  as coming. */
export function WorkflowCards() {
  const { data: workflows = [], isPending, isError } = useWorkflows()
  const built = workflows.filter((w) => FLOW_UI[w.key]?.home)
  const coming = workflows.filter((w) => !FLOW_UI[w.key]?.home)

  return (
    <>
      {isPending && <Loading what="workflows" />}
      {isError && <LoadError what="workflows" />}
      <ul className={`grid gap-4 md:grid-cols-2 ${built.length > 2 ? "xl:grid-cols-3" : ""}`}>
        {built.map((w) => {
          const flow = FLOW_UI[w.key]
          const agent = AI_AGENTS[w.key]
          return (
            <li key={w.key}>
              <Link
                to={`/pod/${WORKFLOW_SLUG[w.key]}`}
                title={w.description}
                className="group flex h-full flex-col gap-3 rounded-xl border border-border/80 bg-card p-4 shadow-2xs transition-colors hover:border-primary/50"
              >
                <p className="flex items-center gap-2.5">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-secondary/80 text-base" aria-hidden>
                    {agent?.avatar ?? "⚡"}
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-semibold text-foreground group-hover:text-primary">{w.name}</span>
                  <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
                </p>
                {flow?.Stats && <flow.Stats />}
              </Link>
            </li>
          )
        })}
      </ul>
      {coming.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">Coming soon: {coming.map((w) => w.name).join(" · ")}</p>
      )}
    </>
  )
}

/** /pod/<slug>: the workflow's own home screen, or its cases when it has none yet. */
export function WorkflowHomePage() {
  const { slug } = useParams()
  const key = workflowFromSlug(slug)
  if (!key) return <Navigate to="/pod" replace />
  const Home = FLOW_UI[key]?.home?.Page
  return Home ? <Home /> : <Navigate to={`/pod/cases?workflow=${slug}`} replace />
}
