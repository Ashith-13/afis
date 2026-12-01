/**
 * Pure display helpers for the wagon allocation page. They only regroup server results; every
 * number comes from the allocation endpoints, the planning assessment or the decision timeline.
 */
import type { Timeline } from "@/components/operations/analysis/types";
import { fmtWhen } from "@/components/operations/analysis/derive";
import type { Alternative, Overview, ProposalMove, WagonFilters } from "./types";

export type Tone = "primary" | "success" | "warning" | "danger" | "muted";

export const TONE_TEXT: Record<Tone, string> = {
  primary: "text-primary", success: "text-success", warning: "text-warning", danger: "text-red-300", muted: "text-muted-foreground",
};

export function kpiTiles(o: Overview) {
  const m = o.metrics;
  return [
    { key: "empty", label: "Total empty wagons", value: m.totalEmptyWagons.value, tone: "primary" as Tone, definition: m.totalEmptyWagons.definition },
    { key: "eligible", label: "Eligible for allocation", value: m.eligibleForAllocation.value, tone: "success" as Tone, definition: m.eligibleForAllocation.definition },
    { key: "inspection", label: "Under inspection", value: m.underInspection.value, tone: "warning" as Tone, definition: m.underInspection.definition },
    { key: "committed", label: "Committed / unavailable", value: m.committedOrUnavailable.value, tone: "danger" as Tone, definition: m.committedOrUnavailable.definition },
    { key: "demands", label: "Open freight demands", value: m.openDemands.value, tone: "primary" as Tone, definition: m.openDemands.definition },
    {
      key: "tonnes", label: "Tonnes awaiting allocation", value: m.tonnesAwaitingAllocation.value, tone: "primary" as Tone,
      definition: `${m.tonnesAwaitingAllocation.definition}${m.tonnesAwaitingAllocation.excludedNonTonneDemands ? ` ${m.tonnesAwaitingAllocation.excludedNonTonneDemands} demand(s) not in tonnes are excluded.` : ""}`,
    },
  ];
}

export type ReadinessQualifier = "estimate" | "configured" | "unknown" | "assumption" | "not-estimable";

export interface ReadinessRow { label: string; value: string; qualifier: ReadinessQualifier; note: string }

/**
 * Readiness and delivery rows for one alternative. A step without a recorded or configured duration
 * is "unknown"; while any step is unknown the delivery is "Not yet estimable" (with the earliest
 * possible date shown only as a lower bound).
 */
export function readinessRows(t: Timeline | null): ReadinessRow[] {
  if (!t) {
    return [{ label: "Delivery estimate", value: "Not yet estimable", qualifier: "not-estimable", note: "No readiness timeline for this option (no route, or the run has no time dimension)." }];
  }
  const step = (prefix: string) => t.steps.find((s) => s.label.startsWith(prefix));
  const ready = step("Last wagon");
  const formation = step("Rake formation");
  const loading = step("Loading");
  const journey = step("Journey");
  const duration = (s: typeof formation, what: string): ReadinessRow => s && s.hours !== null && s.basis !== "missing"
    ? { label: what, value: `${s.hours} h`, qualifier: "configured", note: "Configured planning assumption, not a measured value" }
    : { label: what, value: "Unknown", qualifier: "unknown", note: "No recorded or configured duration" };
  const rows: ReadinessRow[] = [
    ready?.at
      ? { label: "Expected wagon readiness", value: fmtWhen(ready.at), qualifier: "estimate", note: ready.note || "Positioning from recorded locations" }
      : { label: "Expected wagon readiness", value: "Not estimable", qualifier: "not-estimable", note: ready?.note || "The rake cannot be completed from the recorded fleet" },
    duration(formation, "Rake formation & shunting"),
    { ...duration(formation, "Inspection"), note: formation && formation.hours !== null ? "Included in the formation step; no separate record" : "No recorded or configured duration (part of the formation step)" },
    duration(loading, "Loading"),
    journey && journey.hours !== null
      ? { label: "Route transit estimate", value: `${journey.hours} h`, qualifier: "assumption", note: journey.note || "Planning-speed assumption" }
      : { label: "Route transit estimate", value: "Not estimable", qualifier: "not-estimable", note: "No route on the network graph" },
  ];
  if (t.estimateComplete && t.estimatedDeliveryEarliest) {
    rows.push({
      label: "Delivery estimate",
      value: t.estimatedDeliveryLatest ? `${fmtWhen(t.estimatedDeliveryEarliest)} – ${fmtWhen(t.estimatedDeliveryLatest)}` : fmtWhen(t.estimatedDeliveryEarliest),
      qualifier: "estimate",
      note: t.deliveryWindowBasis,
    });
  } else {
    rows.push({
      label: "Delivery estimate",
      value: "Not yet estimable",
      qualifier: "not-estimable",
      note: t.estimatedDeliveryEarliest
        ? `Earliest possible: not before ${fmtWhen(t.estimatedDeliveryEarliest)}. Missing: ${t.excludedSteps.join(", ")}.`
        : `Missing: ${t.excludedSteps.join(", ") || "a complete rake"}.`,
    });
  }
  return rows;
}

/** What the decision panel will act on, and whether it covers the demand (the server re-checks). */
export function proposalCoverage(moves: ProposalMove[] | Alternative["wagons"], wagonsRequired?: number) {
  const count = moves.length;
  const notAvailable = moves.filter((m) => ("recordedStatus" in m && m.recordedStatus && m.recordedStatus !== "available") || m.basis === "not-available" || m.basis === "predicted").length;
  return {
    count,
    wagonsRequired: wagonsRequired ?? null,
    covers: wagonsRequired === undefined ? null : count >= wagonsRequired,
    notAvailable,
  };
}

/** Query string for the wagon list; empty values are omitted. */
export function wagonQuery(f: WagonFilters): string {
  const params = new URLSearchParams();
  (Object.keys(f) as (keyof WagonFilters)[]).forEach((k) => { const v = f[k]; if (v) params.set(k, v); });
  return params.toString();
}

export const FITNESS_LABEL: Record<string, string> = { fit: "Fit (recorded)", "due-soon": "Maintenance due ≤ 7 days", overdue: "Maintenance overdue", unknown: "Fitness unknown" };
export const TASK_LABEL: Record<string, string> = {
  "fitness-verification": "Wagon fitness verification",
  "yard-coordination": "Yard coordination",
  "positioning-follow-up": "Positioning follow-up",
  "rake-preparation": "Rake preparation",
  "missing-data": "Missing-data resolution",
};
