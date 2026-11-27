/**
 * One folder per workflow, mirroring src/app/service_pod/flows on the backend.
 * Adding a workflow's screens: create flows/<workflow>/ with its case panel, home page and card
 * stats, export its FlowUi from index.ts and add it here. Routes (/pod/<slug>, /pod/<slug>/cases),
 * the Workflows card and the case page pick it up; the POD tabs never change.
 * Workflows without an entry still work: a card, a cases list and the generic case screens.
 */
import type { WorkflowKey } from "../api"
import { apFollowups } from "./ap-followups"
import { arCollections } from "./ar-collections"
import { bankRecon } from "./bank-recon"
import { fpaTrend } from "./fpa-trend"
import { reporting } from "./reporting"
import { treasury } from "./treasury"
import type { FlowUi } from "./types"

export const FLOW_UI: Partial<Record<WorkflowKey, FlowUi>> = {
  ap_followups: apFollowups,
  ar_collections: arCollections,
  bank_recon: bankRecon,
  fpa_trend: fpaTrend,
  reporting,
  treasury,
}
