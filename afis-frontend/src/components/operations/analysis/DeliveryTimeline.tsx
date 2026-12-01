import type { DecisionCheck, Timeline } from "./types";
import { deliveryVerdict, fmtShort, fmtWhen, timelineMarkers, type Marker } from "./derive";

const DOT: Record<Marker["key"], string> = {
  requested: "bg-muted-foreground",
  ready: "bg-primary",
  dispatch: "bg-primary",
  delivery: "bg-success",
  required: "bg-foreground",
};
const VERDICT_CHIP = {
  estimate: "bg-success/20 text-success",
  incomplete: "bg-warning/20 text-warning",
  late: "bg-destructive/30 text-red-300",
  "not-evaluated": "bg-muted text-muted-foreground",
} as const;

/**
 * Requested dispatch, wagons at origin, dispatch, delivery and required delivery on one axis.
 * Incomplete estimates are drawn as "not before" points with an open end, never as a window.
 */
export function DeliveryTimeline({ timeline, check }: { timeline: Timeline | null; check?: DecisionCheck }) {
  const verdict = deliveryVerdict(timeline, check);
  if (!timeline) {
    return (
      <div className="space-y-2">
        <span className={`status-badge ${VERDICT_CHIP["not-evaluated"]}`}>Not evaluated</span>
        <p className="text-xs text-muted-foreground">{check?.detail || "No planning estimate is available for this request."}</p>
      </div>
    );
  }
  const markers = timelineMarkers(timeline);
  const times = markers.flatMap((m) => [Date.parse(m.at), m.until ? Date.parse(m.until) : NaN]).filter(Number.isFinite);
  const min = Math.min(...times);
  const max = Math.max(...times);
  const open = !timeline.estimateComplete;
  // Leave room on the right for the open end of a "not before" estimate.
  const span = Math.max(1, (max - min) / (open ? 0.8 : 0.96));
  const pct = (iso: string) => 2 + ((Date.parse(iso) - min) / span) * 96;
  const pos = (iso: string) => `${pct(iso)}%`;
  const delivery = markers.find((m) => m.key === "delivery");
  const late = verdict.kind === "late";
  // Points closer than 3 % of the axis share one dot labelled with all their numbers (e.g. "2·3").
  const dots: { at: string; numbers: number[]; marker: Marker }[] = [];
  markers.forEach((m, i) => {
    const near = dots.find((d) => Math.abs(pct(d.at) - pct(m.at)) < 3);
    if (near) near.numbers.push(i + 1);
    else dots.push({ at: m.at, numbers: [i + 1], marker: m });
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`status-badge ${VERDICT_CHIP[verdict.kind]}`}>{verdict.title}</span>
        {open && <span className="text-xs text-muted-foreground">Unknown: {timeline.excludedSteps.join(", ")}</span>}
      </div>

      <div className="relative h-14" aria-hidden="true">
        <div className="absolute left-0 right-0 top-6 h-0.5 bg-border" />
        {delivery && (
          delivery.qualifier === "not-before" ? (
            <div className={`absolute top-[22px] h-2.5 rounded-r-full bg-gradient-to-r ${late ? "from-red-400/70" : "from-warning/70"} to-transparent`}
              style={{ left: pos(delivery.at), right: 0 }} />
          ) : delivery.until ? (
            <div className="absolute top-[22px] h-2.5 rounded-full bg-success/50" style={{ left: pos(delivery.at), width: `calc(${pos(delivery.until)} - ${pos(delivery.at)})` }} />
          ) : null
        )}
        {dots.map(({ at, numbers, marker: m }) => (
          <div key={m.key} className="absolute top-0 -translate-x-1/2 flex flex-col items-center" style={{ left: pos(at) }}>
            <span className="text-[10px] font-mono text-muted-foreground whitespace-nowrap">{numbers.join("·")}</span>
            <span className={`mt-1 h-3 w-3 rounded-full ring-2 ring-background ${m.key === "required" && late ? "bg-red-400" : m.qualifier === "not-before" ? "bg-warning" : DOT[m.key]}`} />
          </div>
        ))}
      </div>

      <ol className="space-y-1.5" aria-label="Delivery timeline">
        {markers.map((m, i) => (
          <li key={m.key} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5 w-4 shrink-0 text-right font-mono text-[11px] text-muted-foreground">{i + 1}</span>
            <div>
              <span className="text-foreground">
                {m.qualifier === "not-before" ? "Not before " : ""}{m.key === "delivery" && m.until ? `${fmtShort(m.at)} – ${fmtShort(m.until)}` : fmtShort(m.at)} · {m.label}
              </span>
              <span className={`ml-2 status-badge ${m.qualifier === "recorded" ? "bg-muted text-muted-foreground" : m.qualifier === "estimate" ? "bg-primary/20 text-primary" : "bg-warning/20 text-warning"}`}>
                {m.qualifier === "recorded" ? "Recorded" : m.qualifier === "estimate" ? "Estimate" : "Lower bound"}
              </span>
              <div className="text-xs text-muted-foreground">{m.note}{m.key === "ready" ? ` (${fmtWhen(m.at)})` : ""}</div>
            </div>
          </li>
        ))}
      </ol>
      <p className={`text-xs ${late ? "text-red-300" : "text-muted-foreground"}`}>{verdict.detail}</p>
    </div>
  );
}
