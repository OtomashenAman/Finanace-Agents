import { useMutation, useQuery } from "@tanstack/react-query"

import { useCurrentUser } from "@/features/auth/hooks"
import { isAdmin } from "@/features/auth/roles"

import { podApi, type Collection, type MessageStatus, type TaskStatus } from "./api"

/** Signing off (approving, sending email, approving documents, removing sources) is the
 *  Finance Admin's; everyone else in the Service POD prepares */
export function useIsPodAdmin(): boolean {
  return isAdmin(useCurrentUser().data)
}

/** Every Service POD query starts with this key, and every POD change refreshes them all:
 *  a reply, an approval or a posting moves cases, the inbox and the task queue together. */
export const POD_TAG = "pod"
const invalidates = [POD_TAG] as const

export function useWorkflows() {
  return useQuery({ queryKey: [POD_TAG, "workflows"], queryFn: podApi.workflows, staleTime: 60_000 })
}

export function useEmailStatus(enabled = true) {
  return useQuery({ queryKey: [POD_TAG, "email-status"], queryFn: podApi.emailStatus, enabled, staleTime: 60_000 })
}

export function useSnapshots(includeArchived = false) {
  return useQuery({ queryKey: [POD_TAG, "snapshots", includeArchived], queryFn: () => podApi.snapshots(includeArchived) })
}

export function useSnapshotRows(id: string | null, collection: Collection | null) {
  return useQuery({
    queryKey: [POD_TAG, "snapshot-rows", id, collection],
    queryFn: () => podApi.snapshotRows(id!, collection!),
    enabled: Boolean(id && collection),
  })
}

export function useCases(filters: { workflow?: string | null; status?: string | null }) {
  return useQuery({ queryKey: [POD_TAG, "cases", filters], queryFn: () => podApi.cases(filters) })
}

export function useCase(id: string | undefined) {
  // Replies arrive from the mailbox in the background: refresh while the case is on screen
  return useQuery({
    queryKey: [POD_TAG, "case", id],
    queryFn: () => podApi.case(id!),
    enabled: Boolean(id),
    refetchInterval: 30_000,
  })
}

export function useReviewQueue() {
  return useQuery({ queryKey: [POD_TAG, "review-queue"], queryFn: podApi.reviewQueue })
}

export function useMessages(status?: MessageStatus | null) {
  return useQuery({ queryKey: [POD_TAG, "messages", status ?? null], queryFn: () => podApi.messages(status) })
}

export function useTasks(status?: TaskStatus | null) {
  return useQuery({ queryKey: [POD_TAG, "tasks", status ?? null], queryFn: () => podApi.tasks(status) })
}

const EMAIL_TO_ACT: MessageStatus[] = ["draft", "send_failed", "send_unknown"]
const POSTING_TO_ACT: TaskStatus[] = ["proposed", "recorded_unverified"]

/** Everything waiting on the Finance Admin: open review tasks, emails to send or settle, and
 *  QuickBooks postings to record or verify. */
export function useMyQueue() {
  const reviews = useReviewQueue()
  const messages = useMessages(null)
  const tasks = useTasks(null)
  const dashboard = useDashboard()
  // Sign-offs, sending email and QuickBooks postings are the Finance Admin's: a preparer's
  // queue holds only the review tasks they can settle
  const admin = useIsPodAdmin()
  // Cases whose work is done and wait only for the sign-off (dashboard phase "ready")
  const signoffs = admin ? (dashboard.data?.open ?? []).filter((c) => c.phase === "ready") : []
  const emails = admin
    ? (messages.data ?? []).filter((m) => m.direction === "outbound" && EMAIL_TO_ACT.includes(m.status))
    : []
  const postings = admin ? (tasks.data ?? []).filter((t) => POSTING_TO_ACT.includes(t.status)) : []
  const reviewItems = reviews.data ?? []
  return {
    reviews: reviewItems,
    emails,
    postings,
    signoffs,
    messages: messages.data ?? [],
    count: reviewItems.length + emails.length + postings.length + signoffs.length,
    isPending: reviews.isPending || messages.isPending || tasks.isPending,
    isError: reviews.isError || messages.isError || tasks.isError,
  }
}

export function useArPortfolio() {
  return useQuery({ queryKey: [POD_TAG, "ar-portfolio"], queryFn: podApi.arPortfolio })
}

export function useDashboard() {
  return useQuery({ queryKey: [POD_TAG, "dashboard"], queryFn: podApi.dashboard, refetchInterval: 60_000 })
}

/** One customer through every agent */
export function useCustomerTrail(entityId: string | undefined, customerId: string | undefined) {
  return useQuery({
    queryKey: [POD_TAG, "trail", entityId, customerId],
    queryFn: () => podApi.customerTrail(entityId!, customerId!),
    enabled: Boolean(entityId && customerId),
  })
}

export function useFpaPeriods() {
  return useQuery({ queryKey: [POD_TAG, "fpa-periods"], queryFn: podApi.fpaPeriods })
}

export function useFpaBreakdown(args: { caseId: string; period: string }) {
  return useQuery({ queryKey: [POD_TAG, "fpa-breakdown", args], queryFn: () => podApi.fpaBreakdown(args) })
}

export function useFpaDrill(args: { caseId: string; accountId: string; period: string } | null) {
  return useQuery({
    queryKey: [POD_TAG, "fpa-drill", args],
    queryFn: () => podApi.fpaDrill(args!),
    enabled: args !== null,
  })
}

export function useSnapshotDependents(id: string | null) {
  return useQuery({ queryKey: [POD_TAG, "dependents", id], queryFn: () => podApi.snapshotDependents(id!), enabled: id !== null })
}

export function useSourceDependents(sourceId: string | null) {
  return useQuery({ queryKey: [POD_TAG, "source-dependents", sourceId], queryFn: () => podApi.sourceDependents(sourceId!), enabled: sourceId !== null })
}

export function useUserData(userId: string | null) {
  return useQuery({ queryKey: [POD_TAG, "user-data", userId], queryFn: () => podApi.userData(userId!), enabled: userId !== null })
}

export function useTreasurySources() {
  return useQuery({ queryKey: [POD_TAG, "treasury-sources"], queryFn: podApi.treasurySources })
}

export function useReportMonths() {
  return useQuery({ queryKey: [POD_TAG, "report-months"], queryFn: podApi.reportMonths })
}

export function useReportPacks(caseId: string) {
  return useQuery({ queryKey: [POD_TAG, "report-packs", caseId], queryFn: () => podApi.reportPacks(caseId) })
}

export function useBankWorklist() {
  return useQuery({ queryKey: [POD_TAG, "bank-worklist"], queryFn: podApi.bankWorklist })
}

function usePodMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  return useMutation({ mutationFn: fn, meta: { invalidates } })
}

export const useImportJson = () => usePodMutation(podApi.importJson)
export const useImportQuickBooks = () => usePodMutation(podApi.importQuickBooks)
export const useImportBankStatement = () => usePodMutation(podApi.importBankStatement)
export const useCreateCase = () => usePodMutation(podApi.createCase)
export const useCaseAction = () => usePodMutation(podApi.caseAction)
export const useFpaCommentary = () => usePodMutation(podApi.fpaCommentary)
export const useExportPack = () => usePodMutation(podApi.exportPack)
export const usePurgeSnapshot = () => usePodMutation(podApi.purgeSnapshot)
// The user ends up deactivated: the admin users list refreshes too
export const useRemoveUserData = () =>
  useMutation({ mutationFn: podApi.removeUserData, meta: { invalidates: [POD_TAG, "users"] } })
export const useCreateDraft = () => usePodMutation(podApi.createDraft)
export const useUpdateMessage = () => usePodMutation(podApi.updateMessage)
export const useSendMessage = () => usePodMutation(podApi.sendMessage)
export const useImportQbxml = () => usePodMutation(podApi.importQbxml)
export const useArchiveSnapshot = () => usePodMutation(podApi.archiveSnapshot)
export const useRestoreSnapshot = () => usePodMutation(podApi.restoreSnapshot)
export const useDeleteSnapshot = () => usePodMutation(podApi.deleteSnapshot)
/** A suggested draft: nothing is saved, so nothing to refresh */
export const useCompose = () => useMutation({ mutationFn: podApi.compose })
export const useAssist = () => useMutation({ mutationFn: podApi.assist })
export function useEmailTemplate(caseId: string, enabled = true) {
  return useQuery({ queryKey: [POD_TAG, "template", caseId], queryFn: () => podApi.template(caseId), enabled })
}
export const useSaveTemplate = () => usePodMutation(podApi.saveTemplate)
export const useDeleteTemplate = () => usePodMutation(podApi.deleteTemplate)
export const useReconcile = () => usePodMutation(podApi.reconcile)
export const useImportReply = () => usePodMutation(podApi.importReply)
export const useUploadArtifact = () => usePodMutation(podApi.uploadArtifact)
export const useDecideArtifact = () => usePodMutation(podApi.decideArtifact)
export const useProposeTask = () => usePodMutation(podApi.proposeTask)
export const useTaskAction = () => usePodMutation(podApi.taskAction)

// --- AP Payment Follow-ups ------------------------------------------------------------------

export function useApInbox(includeClosed = false) {
  return useQuery({ queryKey: [POD_TAG, "ap-inbox", includeClosed], queryFn: () => podApi.apInbox(includeClosed), refetchInterval: 60_000 })
}

export function useApTower(entityId?: string | null) {
  return useQuery({ queryKey: [POD_TAG, "ap-tower", entityId ?? null], queryFn: () => podApi.apTower(entityId) })
}

export function useApTerms() {
  return useQuery({ queryKey: [POD_TAG, "ap-terms"], queryFn: podApi.apTerms })
}

export function useApHolds() {
  return useQuery({ queryKey: [POD_TAG, "ap-holds"], queryFn: podApi.apHolds })
}

export const useApIntake = () => usePodMutation(podApi.apIntake)
export const useApSetTerms = () => usePodMutation(podApi.apSetTerms)
export const useApDeleteTerms = () => usePodMutation(podApi.apDeleteTerms)
export const useApPlaceHold = () => usePodMutation(podApi.apPlaceHold)
export const useApReleaseHold = () => usePodMutation(podApi.apReleaseHold)
