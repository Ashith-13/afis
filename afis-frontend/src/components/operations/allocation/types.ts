/** Payload shapes of the wagon allocation endpoints (/api/operations/allocation/*, /api/operations/tasks). */
import type { Candidate, Coverage, NetworkSummary, Plan, Recommendation, Timeline } from "@/components/operations/analysis/types";

export interface Metric { value: number; definition: string; excludedNonTonneDemands?: number }

export interface Overview {
  computedAt: string;
  wagonRecordsUpdatedAt: string | null;
  source: string;
  metrics: {
    totalEmptyWagons: Metric; eligibleForAllocation: Metric; underInspection: Metric;
    committedOrUnavailable: Metric; openDemands: Metric; tonnesAwaitingAllocation: Metric;
  };
}

export type Fitness = "fit" | "due-soon" | "overdue" | "unknown";

export interface WagonRow {
  id: string; wagonNumber: string; wagonType: string; capacityTonnes: number;
  status: "available" | "assigned" | "maintenance" | "in-transit";
  recordedLocation: string; station: string | null; zone: string | null; fitness: Fitness;
  nextMaintenanceDue: string | null; eligible: boolean; ineligibleReasons: string[]; recordedAt: string | null;
}

export interface WagonFilters { type?: string; commodity?: string; zone?: string; station?: string; status?: string; fitness?: string }

export interface WagonList {
  computedAt: string; total: number; truncated: boolean; wagons: WagonRow[]; compatibleTypes: string[] | null;
  byStation: {
    station: string; zone: string | null; total: number; eligible: number; maintenance: number; committed: number;
    /** False for a recorded location that is not an AFIS network station (e.g. en route). */
    onNetwork?: boolean;
    /** Recorded available but not eligible. */
    other?: number;
    lastRecordedAt?: string | null;
  }[];
  facets: { types: string[]; zones: string[]; stations: string[]; commodities: string[]; statuses: string[]; fitness: string[] };
  recordedPositionsNote: string; verification: string;
}

export type TaskType = "fitness-verification" | "yard-coordination" | "positioning-follow-up" | "rake-preparation" | "missing-data";

export interface InsightTask { type: TaskType; title: string; detail: string; station?: string; wagonNumbers?: string[]; freightRequestId?: string; bookingRef?: string; dedupeKey: string }

export interface Insight {
  id: string;
  kind: "idle" | "fulfil" | "positioning" | "empty-movement" | "inspection" | "constraint";
  severity: "info" | "warning" | "critical";
  title: string; detail: string; basis: string;
  links: ({ label: string; type: "wagons"; filter: WagonFilters } | { label: string; type: "demand"; bookingId: string; bookingRef?: string })[];
  task?: InsightTask;
}

export interface Alternative {
  id: string;
  source: "planning-assessment" | "or-tools";
  label: string;
  wagonType: string | null;
  recommended: boolean;
  status?: Coverage["status"];
  wagonsRequired?: number;
  payloadTonnes?: number;
  wagonsFound: number;
  readyByDispatch?: number;
  unmetWagons?: number;
  unmetTonnes?: number;
  emptyKm: number;
  positioningOrigins: { station: string; wagons: number; km: number }[];
  readiness: string | null;
  waitingDays?: number | null;
  tradeOffs: string[];
  coverage?: Coverage;
  wagons: Candidate[];
  timeline: Timeline | null;
  runId?: string; solverStatus?: string; runStatus?: string; runAt?: string;
  /** OR-Tools rows: the network the run's distance matrix came from (null when not recorded). */
  network?: NetworkSummary | null;
}

export interface ProposalMove {
  wagonId: string; wagonNumber: string; wagonType: string; capacityTonnes?: number; fromStation: string; toStation: string;
  emptyKm: number | null; basis: string; recordedStatus?: string; arrivesAtOrigin?: string;
}

export interface Proposal {
  _id: string; status: "draft" | "pending" | "applied" | "rejected"; revision: number; wagonType?: string;
  source?: "planning-assessment" | "or-tools"; solverStatus?: string; note?: string; rejectionReason?: string;
  moves: ProposalMove[]; createdAt: string; updatedAt: string;
  history?: { action: string; byName?: string; at: string; reason?: string; details?: Record<string, unknown> }[];
}

export interface OperationalTask {
  _id: string; type: TaskType; title: string; detail?: string; status: "open" | "in-progress" | "done" | "cancelled";
  dueAt?: string; bookingRef?: string; freightRequestId?: string; station?: string; wagonNumbers: string[]; revision: number;
  overdue?: boolean; history: { action: string; byName?: string; at: string; note?: string; toStatus?: string }[];
}

export interface DemandAllocation {
  computedAt: string;
  booking: {
    _id: string; bookingRef?: string; status: string; commodityType: string; quantity: number; unit: string;
    sourceStation: string; destinationStation: string; priority?: string;
    requestedDispatchDate: string | null; currentDispatchDate: string | null; requiredDeliveryDate: string | null;
    assignedWagons: string[]; allocatable: boolean;
  };
  recommendation: Recommendation | null;
  plan: Plan | null;
  alternatives: Alternative[];
  openProposal: Proposal | null;
  proposals: Proposal[];
  tasks: OperationalTask[];
  workflow: { step: string; state: "completed" | "in-progress" | "pending"; note?: string }[];
}

export interface DemandRow {
  _id: string; bookingRef?: string; companyName?: string; commodityType: string; quantity: number; unit?: string;
  sourceStation: string; destinationStation: string; preferredDate?: string; requiredDeliveryDate?: string;
  priority?: string; status: string;
}

export interface AllocationRunResult {
  optimizationRunId: string; solverStatus: string; optimalityStatement?: string; moves: { assignedRequestId?: string }[];
  unassignedRequests?: string[]; inputs?: Record<string, unknown>; requiresOperatorApproval?: boolean;
}
