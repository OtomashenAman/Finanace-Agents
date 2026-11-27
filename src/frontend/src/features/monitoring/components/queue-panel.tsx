import { Link } from "react-router"
import { LoaderCircle, RotateCw } from "lucide-react"
import { toast } from "sonner"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Panel } from "@/features/agent-catalog/workspace/components/panel"
import { formatDateTime } from "@/features/agent-catalog/workspace/format"
import { errorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"

import type { QueueJob, RecurringCheck } from "../api"
import { useQueue, useRetryJob } from "../hooks"

const KIND_LABELS: Record<string, string> = {
  "run.narrative": "AI explanation",
  "quickbooks.writeback": "QuickBooks write-back",
  "pod.read_mailbox": "Reading customer replies (Microsoft 365 mailbox)",
  "pod.send_message": "Sending email",
  "pod.extract_reply": "Reading a reply with AI",
  "pod.refresh_snapshots": "Refreshing QuickBooks data",
  "audit.purge": "Audit retention clean-up",
  "data_source.history": "Data source history",
  "fpod.monthly_statements": "Monthly client statements",
}

const CHECK_STATUS: Record<RecurringCheck["status"], { label: string; tone: string; say: (c: RecurringCheck) => string }> = {
  healthy: {
    label: "Working",
    tone: "bg-emerald-50 text-emerald-800",
    say: (c) => (c.failed_24h ? `Working. ${c.failed_24h} of ${c.runs_24h} runs in 24 h hit a passing error; the next run caught up each time.` : "Working, no errors in 24 h."),
  },
  blip: {
    label: "Blip",
    tone: "bg-amber-50 text-amber-800",
    say: (c) => `The last ${c.failing_streak === 1 ? "run" : `${c.failing_streak} runs`} failed; it tries again every ${every(c.interval_seconds)}. Only act if this turns into "Failing".`,
  },
  failing: {
    label: "Failing",
    tone: "bg-red-50 text-red-800",
    say: (c) => `${c.failing_streak} runs in a row have failed. Nothing is being read until it works again: see the error.`,
  },
  idle: { label: "Not run yet", tone: "bg-muted text-muted-foreground", say: () => "Hasn't run yet: check that the worker is running." },
}

function every(seconds: number): string {
  return seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} min`
}

/** Periodic jobs: one line each saying whether it works now, not one row per failed run. */
function Checks({ checks }: { checks: RecurringCheck[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-brand-navy">Recurring checks</h3>
      <ul className="divide-y rounded-lg border">
        {checks.map((c) => {
          const s = CHECK_STATUS[c.status]
          return (
            <li key={c.kind} className="space-y-1 px-3 py-2.5 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded px-2 py-0.5 text-xs font-medium", s.tone)}>{s.label}</span>
                <span className="font-medium">{KIND_LABELS[c.kind] ?? c.kind}</span>
                <span className="text-xs text-muted-foreground">every {every(c.interval_seconds)}</span>
              </p>
              <p className="text-xs">{s.say(c)}</p>
              <p className="text-xs text-muted-foreground">
                Last worked {c.last_success_at ? formatDateTime(c.last_success_at) : "never"}
                {c.last_failure_at && <> · last error {formatDateTime(c.last_failure_at)}</>}
              </p>
              {c.last_error && c.status !== "healthy" && <p className="text-xs break-words text-red-800">{c.last_error}</p>}
              {c.last_error && c.status === "healthy" && (
                <p className="text-xs break-words text-muted-foreground" title={c.last_error}>
                  Last passing error: {c.last_error.slice(0, 160)}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function wait(seconds: number | null): string {
  if (seconds === null) return "—"
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`
  return `${(seconds / 3600).toFixed(1)} h`
}

function JobsTable({ jobs, retry }: { jobs: QueueJob[]; retry?: boolean }) {
  const retryJob = useRetryJob()
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b text-left text-xs tracking-wide text-muted-foreground uppercase">
            <th className="py-2 pr-4 font-semibold">Job</th>
            <th className="py-2 pr-4 font-semibold">Run</th>
            <th className="py-2 pr-4 text-right font-semibold">Attempts</th>
            <th className="py-2 pr-4 font-semibold">{retry ? "Gave up" : "Next try"}</th>
            <th className="py-2 pr-4 font-semibold">Last error</th>
            {retry && <th className="py-2 font-semibold" aria-label="Actions" />}
          </tr>
        </thead>
        <tbody className="divide-y">
          {jobs.map((j) => (
            <tr key={j.id}>
              <td className="py-2.5 pr-4">{KIND_LABELS[j.kind] ?? j.kind}</td>
              <td className="py-2.5 pr-4">
                {j.run_link ? (
                  <Link to={j.run_link} className="font-medium text-primary hover:underline">
                    {j.run_reference}
                  </Link>
                ) : (
                  "—"
                )}
              </td>
              <td className="py-2.5 pr-4 text-right tabular-nums">
                {j.attempts}/{j.max_attempts}
              </td>
              <td className="py-2.5 pr-4 whitespace-nowrap text-muted-foreground">
                {formatDateTime(retry ? j.finished_at : j.run_after)}
              </td>
              <td className="max-w-[320px] py-2.5 pr-4 text-red-800">{j.last_error ?? "—"}</td>
              {retry && (
                <td className="py-2.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={retryJob.isPending}
                    onClick={() =>
                      retryJob.mutate(j.id, {
                        onSuccess: () => toast.success("Queued again"),
                        onError: (error) => toast.error(errorMessage(error, "Couldn't retry the job")),
                      })
                    }
                  >
                    <RotateCw aria-hidden />
                    Retry
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Background queue health (PDF p.5 "queue failures"): waiting, running, retrying, failed. */
export function QueuePanel() {
  const { data, isPending, isError } = useQueue()

  return (
    <Panel title="Background jobs">
      {isPending && <LoaderCircle className="size-5 animate-spin text-primary" aria-label="Loading" />}
      {isError && <Alert>Couldn't load the job queue.</Alert>}
      {data && (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {[
              ["Waiting", String(data.queued), false, undefined],
              ["Running", String(data.running), false, undefined],
              ["Longest wait", wait(data.oldest_queued_seconds), (data.oldest_queued_seconds ?? 0) > 300, undefined],
              ["Done (24 h)", String(data.succeeded_24h), false, undefined],
              ["Failed (24 h)", String(data.failed_24h), data.failures.length > 0 || data.checks.some((c) => c.status === "failing"), `${data.failed.toLocaleString()} since the start`],
            ].map(([label, value, bad, hint]) => (
              <div key={String(label)}>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</dt>
                <dd className={cn("mt-1 text-xl font-bold tabular-nums text-brand-navy", bad && "text-red-800")}>{value}</dd>
                {hint && <dd className="text-[11px] text-muted-foreground">{hint}</dd>}
              </div>
            ))}
          </dl>
          {(data.oldest_queued_seconds ?? 0) > 300 && (
            <Alert>Jobs have been waiting over 5 minutes: check that the worker is running (python -m src.app.cli.worker).</Alert>
          )}
          {data.checks.length > 0 && <Checks checks={data.checks} />}
          {data.failures.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-brand-navy">Failed (gave up)</h3>
              <JobsTable jobs={data.failures} retry />
            </div>
          )}
          {data.retrying.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-brand-navy">Retrying</h3>
              <JobsTable jobs={data.retrying} />
            </div>
          )}
          {!data.failures.length && !data.retrying.length && (
            <p className="text-sm text-muted-foreground">No one-off job failed or is retrying.</p>
          )}
        </div>
      )}
    </Panel>
  )
}
