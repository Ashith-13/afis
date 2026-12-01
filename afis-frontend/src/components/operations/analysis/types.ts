/**
 * Shapes of the operator analysis payloads (GET /api/operations/bookings/:id/workspace and /plan).
 * The planning assessment is computed by bookingPlanService from AFIS wagon records and the
 * network graph; the decision timeline and checks by decisionRecommendationService.
 */

export interface Candidate {
  /** "not-available": an OR-Tools move whose wagon is no longer recorded as available. */
  wagonId: string; wagonNumber: string; wagonType: string; basis: "confirmed" | "predicted" | "not-available";
  emptyAt: string; emptyFrom?: string; positioningKm: number; arrivesAtOrigin: string; evidence: string; capacityTonnes?: number;
}

export interface Coverage {
  wagonType: string; wagonsRequired: number; payloadTonnes: number; payloadSource?: string; confirmedAtOrigin: number; heldForEarlierBookings: number;
  coveredByDispatch: { confirmed: number; predicted: number }; shortageAtDispatch: number; fleetShortfall: number;
  earliestCompleteRake: string | null; waitingDays: number | null; positioningMoves: number; positioningKm: number;
  status: "covered-confirmed" | "covered-with-predictions" | "short-on-date" | "cannot-cover";
  excluded: { reason: string; count: number }[];
}

/**
 * The rail network the plan's distances come from (backend planningNetwork.ts): the stored rail
 * edges the OR-Tools run also uses, else the hubs.json corridors.
 */
export interface NetworkSummary {
  source: "openstreetmap" | "hubs-json" | "mixed" | "unrecorded";
  storedEdges: boolean; label: string; phrase: string; sourceText: string; caveat: string;
  corridors: number; dataTimestamp: string | null; attribution: string | null; fingerprint: string;
}

export interface Plan {
  plannable: boolean; reason?: string; origin?: string; destination?: string; dispatchDate: string | null; computedAt: string;
  network?: NetworkSummary;
  missingData: string[]; assumptions: string[]; notModelled: string[];
  optimisation: { method: string; note: string };
  options?: Coverage[]; primaryWagonType?: string;
  rakeCandidate?: { wagonType: string; wagons: Candidate[]; totalCapacityTonnes: number };
  delivery?: {
    routeFound: boolean; status: "on-time" | "tight" | "late" | "unknown"; note?: string; distanceKm?: number; eta?: string;
    etaIsLowerBound?: boolean; excludedSteps?: string[];
    marginDays?: number | null; uncertainty?: string;
    observed?: { samples: number; earliestEta: string; latestEta: string } | null;
  };
  routes?: { stations: string[]; distanceKm: number; transitHours: number; extraKmVsShortest: number }[];
  yard?: { configuredCapacity: number; wagonsRecordedAtOrigin: number; incomingForThisRake: number; status: "ok" | "warning"; source: string } | null;
  recommendation?: { summary: string; reasons: string[]; basis: string };
  dataTimestamps?: { wagons: string | null };
}

export type CheckOutcome = "pass" | "fail" | "review" | "not-evaluated";
export type EvidenceBasis = "recorded" | "estimated" | "configured-assumption" | "manual" | "missing";

export interface DecisionCheck {
  id: string; label: string; outcome: CheckOutcome; detail: string; source: string; basis: EvidenceBasis; asOf?: string;
}

export interface TimelineStep { label: string; hours: number | null; at?: string; basis: EvidenceBasis; note?: string }

export interface Timeline {
  requestedDispatch: string | null;
  requiredDelivery: string | null;
  steps: TimelineStep[];
  /** False when a step before departure has no recorded duration: dates are then lower bounds. */
  estimateComplete: boolean;
  earliestDispatch: string | null;
  estimatedDispatch: string | null;
  estimatedDeliveryEarliest: string | null;
  estimatedDeliveryLatest: string | null;
  deliveryWindowBasis: string;
  delayDaysVsRequestedDispatch: number | null;
  deliveryMarginDays: number | null;
  bestCaseMarginDays: number | null;
  excludedSteps: string[];
}

export interface Proposal {
  proposedDispatchDate: string;
  lowerBound?: boolean;
  excludedSteps?: string[];
  revisedDeliveryEarliest: string | null;
  revisedDeliveryLatest: string | null;
  delayDays: number | null;
  deliveryMarginDays: number | null;
  bestCaseMarginDays?: number | null;
}

export type RecommendationKind = "approve" | "await" | "reject" | "review" | "none";

export interface Recommendation {
  recommendation: RecommendationKind;
  statusLabel?: string;
  headline: string;
  reasons: string[];
  alternatives: { kind: string; detail: string }[];
  nextAction: string | null;
  proposal: Proposal | null;
  checks: DecisionCheck[];
  timeline: Timeline | null;
  missingData: string[];
  assumptions: string[];
  notModelled?: string[];
  planUnavailable?: string | null;
  basis: string;
  computedAt: string;
}
