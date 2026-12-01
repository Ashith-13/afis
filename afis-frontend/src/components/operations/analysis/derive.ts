/**
 * Pure derivations for the request-analysis visuals. They only regroup what the planning
 * assessment and decision engine computed; no business rule is re-implemented here.
 */
import type { Candidate, CheckOutcome, Coverage, DecisionCheck, EvidenceBasis, NetworkSummary, RecommendationKind, Timeline, TimelineStep } from "./types";

/** Inline name of the network distances are computed on ("the AFIS network graph" for hubs.json). */
export const networkPhrase = (network?: NetworkSummary | null) => network?.phrase || "the AFIS network graph";

export const RECOMMENDATION_VIEW: Record<RecommendationKind, { label: string; style: string; ring: string }> = {
  approve: { label: "Approve", style: "text-success", ring: "border-success/40" },
  await: { label: "Await (delayed option)", style: "text-warning", ring: "border-warning/40" },
  reject: { label: "Reject", style: "text-red-300", ring: "border-red-400/40" },
  review: { label: "Operator review", style: "text-primary", ring: "border-primary/40" },
  none: { label: "No decision needed now", style: "text-muted-foreground", ring: "border-border/50" },
};

const HOUR_MS = 3_600_000;

export const fmtDay = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
export const fmtShort = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—";
export const fmtWhen = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

/** Status chip colours: readable on the dark operations theme (fail text is lighter than the token). */
export const OUTCOME: Record<CheckOutcome, { label: string; chip: string; dot: string }> = {
  pass: { label: "Passed", chip: "bg-success/20 text-success", dot: "bg-success" },
  review: { label: "Needs review", chip: "bg-warning/20 text-warning", dot: "bg-warning" },
  fail: { label: "Failed", chip: "bg-destructive/30 text-red-300", dot: "bg-red-400" },
  "not-evaluated": { label: "Not evaluated", chip: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/60" },
};
export const OUTCOME_ORDER: CheckOutcome[] = ["pass", "review", "fail", "not-evaluated"];

export const BASIS_LABEL: Record<EvidenceBasis, string> = {
  recorded: "Recorded",
  estimated: "Estimated",
  "configured-assumption": "Configured assumption",
  manual: "Manual step",
  missing: "Unavailable",
};

/** Analysis groups from the operator design; each check id belongs to one group. */
export const CHECK_GROUPS: { title: string; ids: string[] }[] = [
  { title: "Commodity and wagon compatibility", ids: ["compatibility", "wagons", "handling", "hazardous"] },
  { title: "Wagon availability", ids: ["availability", "positioning"] },
  { title: "Origin and destination feasibility", ids: ["loading", "formation", "route", "train-path"] },
  { title: "Delivery feasibility", ids: ["delivery"] },
  { title: "Company and documentation checks", ids: ["company", "requirements", "history"] },
];

export function tally(checks: DecisionCheck[]): Record<CheckOutcome, number> {
  const out: Record<CheckOutcome, number> = { pass: 0, review: 0, fail: 0, "not-evaluated": 0 };
  for (const c of checks) out[c.outcome] += 1;
  return out;
}

/**
 * Splits the wagons needed into what the planning assessment found: ready by the requested
 * dispatch from confirmed records, ready only through predicted releases, selected but arriving
 * after the dispatch date, and not found in the recorded fleet.
 */
export function wagonSegments(c: Coverage) {
  const confirmed = c.coveredByDispatch.confirmed;
  const predicted = c.coveredByDispatch.predicted;
  const missing = c.fleetShortfall;
  const late = Math.max(0, c.wagonsRequired - confirmed - predicted - missing);
  return { confirmed, predicted, late, missing, total: c.wagonsRequired };
}

export interface SourceGroup {
  station: string;
  km: number;
  count: number;
  confirmed: number;
  predicted: number;
  lastArrival: string;
}

/** Selected rake wagons grouped by the station where they are (or are predicted to be) empty. */
export function sourceGroups(wagons: Candidate[]): SourceGroup[] {
  const by = new Map<string, SourceGroup>();
  for (const w of wagons) {
    const g = by.get(w.emptyAt) || { station: w.emptyAt, km: w.positioningKm, count: 0, confirmed: 0, predicted: 0, lastArrival: w.arrivesAtOrigin };
    g.count += 1;
    if (w.basis === "confirmed") g.confirmed += 1; else if (w.basis === "predicted") g.predicted += 1;
    g.km = Math.max(g.km, w.positioningKm);
    if (Date.parse(w.arrivesAtOrigin) > Date.parse(g.lastArrival)) g.lastArrival = w.arrivesAtOrigin;
    by.set(w.emptyAt, g);
  }
  return [...by.values()].sort((a, b) => a.km - b.km || a.station.localeCompare(b.station));
}

export type WagonState = "at-origin" | "positioning" | "late" | "predicted" | "missing";

/** One state per wagon slot of the rake, in the order the assessment selected them. */
export function wagonStates(c: Coverage, wagons: Candidate[], dispatchCutoff: string | null): WagonState[] {
  const cutoff = dispatchCutoff ? Date.parse(dispatchCutoff) : null;
  const states: WagonState[] = wagons.slice(0, c.wagonsRequired).map((w) => {
    if (w.basis === "not-available") return "missing";
    if (w.basis === "predicted") return "predicted";
    if (w.positioningKm === 0) return "at-origin";
    return cutoff !== null && Date.parse(w.arrivesAtOrigin) > cutoff ? "late" : "positioning";
  });
  while (states.length < c.wagonsRequired) states.push("missing");
  return states;
}

/** Freshness of the wagon records behind the positions: age, and whether the engine flagged it. */
export function freshness(asOf: string | null | undefined, positioning: DecisionCheck | undefined, now = Date.now()) {
  const stale = Boolean(positioning && /older than|age is unknown/.test(positioning.detail)) || !asOf;
  if (!asOf) return { label: "Record age unknown", stale: true };
  const hours = Math.max(0, (now - Date.parse(asOf)) / HOUR_MS);
  const age = hours < 1 ? "under 1 h" : hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
  return { label: `Newest record ${age} old`, stale };
}

export interface Marker {
  key: "requested" | "ready" | "dispatch" | "delivery" | "required";
  label: string;
  at: string;
  /** Upper end of a window (delivery only). */
  until?: string | null;
  qualifier: "recorded" | "estimate" | "not-before";
  note: string;
}

/**
 * Timeline markers in date order. When the estimate is incomplete, dispatch and delivery are
 * "not before" bounds and the delivery has no upper end: nothing implies a precise promise.
 */
export function timelineMarkers(t: Timeline): Marker[] {
  const out: Marker[] = [];
  const bounded = t.estimateComplete;
  if (t.requestedDispatch) out.push({ key: "requested", label: "Requested dispatch", at: t.requestedDispatch, qualifier: "recorded", note: "Original customer request" });
  const ready = t.steps.find((s) => s.label.startsWith("Last wagon"))?.at;
  if (ready) out.push({ key: "ready", label: "Wagons at origin", at: ready, qualifier: "estimate", note: "Positioning from recorded locations at the planning speed" });
  if (t.earliestDispatch) {
    out.push({
      key: "dispatch",
      label: bounded ? "Estimated dispatch" : "Dispatch",
      at: t.earliestDispatch,
      qualifier: bounded ? "estimate" : "not-before",
      note: bounded ? "Includes the configured formation and loading durations" : `Excludes ${t.excludedSteps.join(", ")} (no recorded duration)`,
    });
  }
  if (t.estimatedDeliveryEarliest) {
    out.push({
      key: "delivery",
      label: bounded ? "Estimated delivery" : "Delivery",
      at: t.estimatedDeliveryEarliest,
      until: bounded ? t.estimatedDeliveryLatest : null,
      qualifier: bounded ? "estimate" : "not-before",
      note: bounded
        ? t.estimatedDeliveryLatest ? `Window from ${t.deliveryWindowBasis}` : `${t.deliveryWindowBasis}`
        : "No upper bound until the missing durations are known",
    });
  }
  if (t.requiredDelivery) out.push({ key: "required", label: "Required delivery", at: t.requiredDelivery, qualifier: "recorded", note: "Customer requirement" });
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * Preparation steps when there is no timeline (e.g. no route): read from the formation and
 * loading checks, so a configured duration is still shown and an unknown one stays unknown.
 */
export function stepsFromChecks(formation?: DecisionCheck, loading?: DecisionCheck): TimelineStep[] {
  const hours = (c: DecisionCheck | undefined, re: RegExp) => {
    const m = c && c.basis !== "missing" ? re.exec(c.detail) : null;
    return m ? Number(m[1]) : null;
  };
  const f = hours(formation, /^([\d.]+) h/);
  const l = hours(loading, /Loading duration: ([\d.]+) h/);
  return [
    { label: "Rake formation, shunting, inspection", hours: f, basis: f === null ? "missing" : "configured-assumption" },
    { label: "Loading preparation and loading", hours: l, basis: l === null ? "missing" : "configured-assumption" },
  ];
}

/** How the delivery estimate should be described, never stronger than the evidence. */
export function deliveryVerdict(t: Timeline | null, check?: DecisionCheck) {
  if (!t || !t.estimatedDeliveryEarliest) return { kind: "not-evaluated" as const, title: "Not evaluated", detail: check?.detail || "No planning estimate." };
  if (typeof t.bestCaseMarginDays === "number" && t.bestCaseMarginDays < 0) {
    return { kind: "late" as const, title: "Late even in the best case", detail: check?.detail || "" };
  }
  if (!t.estimateComplete) return { kind: "incomplete" as const, title: "Incomplete: lower bound only", detail: check?.detail || "" };
  return { kind: "estimate" as const, title: "Estimate", detail: check?.detail || "" };
}
