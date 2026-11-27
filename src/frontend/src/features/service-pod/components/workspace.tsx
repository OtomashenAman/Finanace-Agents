import type { ReactNode } from "react"
import { NavLink } from "react-router"

import { cn } from "@/lib/utils"

import type { WorkflowKey } from "../api"
import { useWorkflows } from "../hooks"
import { WORKFLOW_SHORT, WORKFLOW_SLUG } from "../labels"
import { PodPage } from "./pod-page"

interface WorkflowWorkspaceProps {
  workflow: WorkflowKey
  /** Label of the workflow's own home screen (Portfolio, Unapplied cash...); none: cases only */
  homeLabel?: string
  children: ReactNode
}

const subTab = ({ isActive }: { isActive: boolean }) =>
  cn(
    "-mb-px border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors",
    isActive ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
  )

export function WorkflowWorkspace({ workflow, homeLabel, children }: WorkflowWorkspaceProps) {
  const { data: workflows } = useWorkflows()
  const spec = workflows?.find((w) => w.key === workflow)
  const slug = WORKFLOW_SLUG[workflow]
  return (
    <PodPage title={spec?.name ?? WORKFLOW_SHORT[workflow]} subtitle={spec?.description}>
      <nav aria-label={`${spec?.name ?? WORKFLOW_SHORT[workflow]} screens`} className="mb-5 flex gap-1 border-b">
        {homeLabel && (
          <NavLink to={`/pod/${slug}`} end className={subTab}>
            {homeLabel}
          </NavLink>
        )}
        <NavLink to={`/pod/${slug}/cases`} className={subTab}>
          Cases
        </NavLink>
      </nav>
      {children}
    </PodPage>
  )
}
