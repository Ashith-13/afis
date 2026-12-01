import { ClipboardCheck, Package, TrainFront } from "lucide-react";
import type { Candidate, Coverage, TimelineStep } from "./types";
import { fmtWhen, wagonStates, type WagonState } from "./derive";

const STATE: Record<WagonState, { label: string; tile: string }> = {
  "at-origin": { label: "At origin (recorded available)", tile: "bg-success" },
  positioning: { label: "Positioning, arrives by dispatch", tile: "bg-primary" },
  late: { label: "Positioning, arrives after dispatch", tile: "bg-primary/40 ring-1 ring-inset ring-primary" },
  predicted: { label: "Predicted release", tile: "bg-warning" },
  missing: { label: "Not found in recorded fleet", tile: "border border-dashed border-red-400/70" },
};

type StageState = "estimate" | "configured" | "unknown" | "blocked";
const STAGE_CHIP: Record<StageState, string> = {
  estimate: "bg-primary/20 text-primary",
  configured: "bg-success/20 text-success",
  unknown: "bg-muted text-muted-foreground",
  blocked: "bg-destructive/30 text-red-300",
};

/**
 * The rake as the planning assessment would form it: one tile per wagon slot, coloured by where the
 * wagon comes from, followed by the preparation stages. A stage without a recorded or configured
 * duration is shown as unknown, never as zero time.
 */
export function RakeFormation({
  coverage, wagons, dispatchCutoff, steps,
}: {
  coverage: Coverage;
  wagons: Candidate[];
  dispatchCutoff: string | null;
  steps: TimelineStep[];
}) {
  const states = wagonStates(coverage, wagons, dispatchCutoff);
  const counts = states.reduce<Record<string, number>>((m, s) => ({ ...m, [s]: (m[s] || 0) + 1 }), {});
  const step = (prefix: string) => steps.find((s) => s.label.startsWith(prefix));
  const formation = step("Rake formation");
  const loading = step("Loading");

  const stages: { icon: typeof TrainFront; title: string; state: StageState; value: string; note: string }[] = [
    {
      icon: TrainFront,
      title: "Assembly",
      state: coverage.earliestCompleteRake ? "estimate" : "blocked",
      value: coverage.earliestCompleteRake ? `Complete ${fmtWhen(coverage.earliestCompleteRake)}` : "Cannot complete",
      note: coverage.earliestCompleteRake ? "When the last selected wagon reaches the origin" : `${coverage.fleetShortfall} wagon(s) missing from the recorded fleet`,
    },
    stageFrom(ClipboardCheck, "Formation, shunting & inspection", formation),
    stageFrom(Package, "Loading", loading),
  ];

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap gap-1.5" role="list" aria-label={`Rake of ${coverage.wagonsRequired} ${coverage.wagonType} wagons`}>
          {states.map((s, i) => (
            <div key={i} role="listitem" aria-label={`Wagon ${i + 1}: ${STATE[s].label}`} title={`${wagons[i]?.wagonNumber || "Unfilled slot"}: ${STATE[s].label}`}
              className={`h-6 w-9 rounded-sm ${STATE[s].tile}`} />
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-muted-foreground" aria-label="Rake legend">
          {(Object.keys(STATE) as WagonState[]).filter((k) => counts[k]).map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <span className={`inline-block h-2.5 w-3.5 rounded-sm ${STATE[k].tile}`} aria-hidden="true" />
              {counts[k]} {STATE[k].label.toLowerCase()}
            </li>
          ))}
        </ul>
      </div>
      <ol className="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-label="Preparation stages">
        {stages.map((st) => (
          <li key={st.title} className="rounded-lg border border-border/50 p-3 text-center">
            <st.icon className="h-4 w-4 mx-auto text-muted-foreground" aria-hidden="true" />
            <div className="text-sm text-foreground mt-1">{st.title}</div>
            <span className={`status-badge mt-1 inline-block ${STAGE_CHIP[st.state]}`}>{st.state === "unknown" ? "Unknown" : st.state === "configured" ? "Configured" : st.state === "blocked" ? "Blocked" : "Estimate"}</span>
            <div className="text-xs text-foreground mt-1">{st.value}</div>
            <div className="text-[11px] text-muted-foreground">{st.note}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function stageFrom(icon: typeof TrainFront, title: string, s: TimelineStep | undefined) {
  if (!s || s.hours === null || s.basis === "missing") {
    return { icon, title, state: "unknown" as StageState, value: "Duration unknown", note: "No recorded or configured duration; not counted as zero" };
  }
  return { icon, title, state: "configured" as StageState, value: `${s.hours} h`, note: "Configured planning assumption, not a measured value" };
}
