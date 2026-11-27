import { useApTower } from "../../hooks"
import { StatList } from "../shared-stats"
import { money } from "./meta"

export function ApStats() {
  const { data, isPending } = useApTower()
  if (data && !data.entities.length) return <p className="text-xs text-muted-foreground">No AP data yet.</p>
  const cur = data?.currency ?? ""
  return (
    <StatList
      loading={isPending}
      items={[
        ["Open AP", data ? money(data.total_open.amount, cur) : "-"],
        ["Due today", data ? data.due_today.count : "-"],
        ["Overdue", data ? data.overdue.count : "-"],
      ]}
    />
  )
}
