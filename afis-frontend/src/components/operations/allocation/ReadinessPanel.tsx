import { DeliveryTimeline } from "@/components/operations/analysis/DeliveryTimeline";
import type { DecisionCheck, Timeline } from "@/components/operations/analysis/types";
import { readinessRows, type ReadinessQualifier } from "./derive";

const CHIP: Record<ReadinessQualifier, { text: string; style: string }> = {
  estimate: { text: "Estimate", style: "bg-primary/20 text-primary" },
  configured: { text: "Configured", style: "bg-success/20 text-success" },
  assumption: { text: "Assumption", style: "bg-primary/15 text-primary" },
  unknown: { text: "Unknown", style: "bg-muted text-muted-foreground" },
  "not-estimable": { text: "Not yet estimable", style: "bg-warning/20 text-warning" },
};

/** Readiness, durations and delivery for the selected option; never a precise date without the inputs. */
export function ReadinessPanel({ timeline, deliveryCheck, missing }: { timeline: Timeline | null; deliveryCheck?: DecisionCheck; missing: string[] }) {
  const rows = readinessRows(timeline);
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-border/40" aria-label="Delivery readiness">
        {rows.map((r) => (
          <div key={r.label} className="grid grid-cols-1 sm:grid-cols-[11rem_1fr] gap-1 py-2 text-sm">
            <dt className="text-xs text-muted-foreground">{r.label}</dt>
            <dd>
              <span className="text-foreground">{r.value}</span>
              <span className={`ml-2 status-badge ${CHIP[r.qualifier].style}`}>{CHIP[r.qualifier].text}</span>
              <div className="text-xs text-muted-foreground">{r.note}</div>
            </dd>
          </div>
        ))}
      </dl>
      {timeline && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-primary">Timeline view</summary>
          <div className="mt-3"><DeliveryTimeline timeline={timeline} check={deliveryCheck} /></div>
        </details>
      )}
      {missing.length > 0 && (
        <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs">
          <p className="text-warning font-medium">Missing inputs and uncertainty ({missing.length})</p>
          <ul className="list-disc pl-4 mt-1 space-y-0.5 text-foreground">{missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
