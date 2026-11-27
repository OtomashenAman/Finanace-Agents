import type { FlowUi } from "../types"
import { ApHomePage } from "./home-page"
import { HOME_LABEL, PURPOSES } from "./meta"
import { ApStats } from "./stats"
import { AP_STEPS, apNextAction } from "./steps"

export const apFollowups: FlowUi = {
  purposes: PURPOSES,
  steps: AP_STEPS,
  nextAction: apNextAction,
  showsCommitments: false,
  ownsPosting: false,
  home: { label: HOME_LABEL, Page: ApHomePage },
  Stats: ApStats,
}
