import { useId, useState, type ReactNode } from "react"
import { FlaskConical, Info, LoaderCircle, Sparkles } from "lucide-react"

import { Alert } from "@/components/ui/alert"
import { Button, type ButtonProps } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import type { WorkflowKey } from "../api"
import { AI_AGENTS, TONE_CLASSES, type Tone } from "../labels"

/** Live pulsing status dot for AI telemetry */
export function LivePulse({
  color = "emerald",
  label,
  className,
}: {
  color?: "emerald" | "violet" | "amber" | "sky"
  label?: string
  className?: string
}) {
  const colorMap = {
    emerald: "bg-emerald-500",
    violet: "bg-violet-500",
    amber: "bg-amber-500",
    sky: "bg-sky-500",
  }
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", className)}>
      <span className="relative flex size-2">
        <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-75", colorMap[color])} />
        <span className={cn("relative inline-flex size-2 rounded-full", colorMap[color])} />
      </span>
      {label && <span>{label}</span>}
    </span>
  )
}

export function Pill({ label, tone }: { label: string; tone: Tone }) {
  return <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shadow-2xs", TONE_CLASSES[tone])}>{label}</span>
}

/** Visual badge for AI suggestions / actions with sparkles */
export function AiBadge({
  label = "AI Suggestion",
  confidence,
  className,
}: {
  label?: string
  confidence?: string | number
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-violet-200/90 bg-gradient-to-r from-violet-50 to-indigo-50/80 px-2 py-0.5 text-[11px] font-semibold text-violet-800 shadow-2xs dark:border-violet-800/60 dark:from-violet-950/60 dark:to-indigo-950/40 dark:text-violet-300",
        className,
      )}
    >
      <Sparkles className="size-3 text-violet-600 dark:text-violet-400" aria-hidden />
      <span>{label}</span>
      {confidence !== undefined && (
        <span className="ml-0.5 rounded bg-violet-200/60 px-1 py-0.2 text-[10px] font-bold text-violet-900 dark:bg-violet-800/60 dark:text-violet-200">
          {typeof confidence === "number" ? `${Math.round(confidence * 100)}%` : confidence}
        </span>
      )}
    </span>
  )
}

/** Visual chip showing specific AI agent metadata */
export function AgentBadge({
  workflow,
  showRole = false,
  className,
}: {
  workflow: WorkflowKey
  showRole?: boolean
  className?: string
}) {
  const agent = AI_AGENTS[workflow]
  if (!agent) return null
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium shadow-2xs",
        agent.toneColor,
        className,
      )}
      title={`${agent.name} (${agent.role}): ${agent.description}`}
    >
      <span className="text-xs leading-none">{agent.avatar}</span>
      <span className="font-semibold">{agent.name}</span>
      {showRole && <span className="text-[10px] opacity-75">· {agent.role}</span>}
    </span>
  )
}

export function DemoBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300"
      title="Fictional demonstration data, never the company's books"
    >
      <FlaskConical className="size-3" aria-hidden />
      DEMO DATA
    </span>
  )
}

/** AI-accented card with subtle glowing border */
export function AiCard({
  title,
  hint,
  badge,
  actions,
  children,
  className,
}: {
  title: string
  hint?: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-xl border border-ai-border bg-gradient-to-b from-card to-ai-soft/60 p-4 pl-5 shadow-[0_1px_2px_rgb(76_47_184/0.05),0_10px_28px_-14px_rgb(76_47_184/0.25)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-gradient-to-b before:from-ai before:to-indigo-400 dark:border-violet-900/50 dark:to-violet-950/10",
        className,
      )}
      aria-label={title}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-border/60 pb-2.5">
        <div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>
            {badge ?? <AiBadge label="AI" />}
            {hint && <HintToggle hint={hint} />}
          </div>
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}

export function Card({
  title,
  hint,
  actions,
  children,
  className,
}: {
  title: string
  hint?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("rounded-xl border border-border/80 bg-card p-4 shadow-2xs", className)} aria-label={title}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
          <h2 className="text-sm font-semibold tracking-tight text-brand-navy dark:text-foreground">{title}</h2>
          {hint && <HintToggle hint={hint} />}
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 gap-2 text-xs text-muted-foreground" role="status">
      <LoaderCircle className="size-6 animate-spin text-primary" aria-hidden />
      <span>Loading {what}…</span>
    </div>
  )
}

export function LoadError({ what }: { what: string }) {
  return <Alert>Couldn't load {what}. Refresh the page to try again.</Alert>
}

/** Nothing to show: one quiet line (an icon only when the caller gives one). */
export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
      {icon && <span className="text-muted-foreground/70 [&_svg]:size-4">{icon}</span>}
      <span>{children}</span>
    </p>
  )
}

/** A card's explanation, folded behind an (i): the screen shows what matters, the why is a
 *  click away. */
export function HintToggle({ hint }: { hint: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={open ? "Hide explanation" : "What is this?"}
        className="rounded-full p-0.5 text-muted-foreground/70 hover:text-foreground"
      >
        <Info className="size-3.5" aria-hidden />
      </button>
      {open && (
        <p id={id} className="basis-full text-xs leading-normal text-muted-foreground">
          {hint}
        </p>
      )}
    </>
  )
}

/** A button for a server-guarded action: disabled with the server's reason as its tooltip. */
export function GuardedButton({
  reason,
  children,
  ...props
}: ButtonProps & { reason: string | null | undefined }) {
  const blocked = reason !== null && reason !== undefined
  return (
    <span title={blocked ? reason : undefined} className="inline-flex">
      <Button size="sm" disabled={blocked || props.disabled} {...props}>
        {children}
      </Button>
    </span>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium text-brand-navy">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}
