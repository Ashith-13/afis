import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RECOMMENDATION_VIEW, fmtDay, fmtWhen } from "@/components/operations/analysis/derive";
import type { AllocationRunResult, Alternative, DemandAllocation } from "./types";

const SHOWN = 8;
const BASIS: Record<string, { label: string; chip: string }> = {
  confirmed: { label: "Eligible", chip: "bg-success/20 text-success" },
  predicted: { label: "Predicted release", chip: "bg-warning/20 text-warning" },
  "not-available": { label: "Not available", chip: "bg-destructive/30 text-red-300" },
};

/** The selected demand, the engine's recommendation and the selected option's candidate wagons. */
export function RecommendationPanel({
  data, alternative, running, runResult, runError, onRun,
}: {
  data: DemandAllocation;
  alternative: Alternative | null;
  running: boolean;
  runResult: AllocationRunResult | null;
  runError: string | null;
  onRun: () => void;
}) {
  const b = data.booking;
  const rec = data.recommendation;
  const view = rec ? RECOMMENDATION_VIEW[rec.recommendation] || RECOMMENDATION_VIEW.none : null;
  const binding = (rec?.checks || []).filter((c) => c.outcome === "fail" || c.outcome === "review");
  const cov = alternative?.coverage;
  const wagons = alternative?.wagons || [];
  const canRun = b.status === "pending";
  const runMoves = runResult ? runResult.moves.filter((m) => String(m.assignedRequestId) === b._id).length : 0;

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div><dt>Demand</dt><dd className="font-mono text-primary">{b.bookingRef || b._id.slice(-6).toUpperCase()}</dd></div>
        <div><dt>Required</dt><dd className="text-foreground">{b.quantity.toLocaleString("en-IN")} {b.unit} {b.commodityType}</dd></div>
        <div><dt>Route</dt><dd className="text-foreground">{b.sourceStation} → {b.destinationStation}</dd></div>
        <div><dt>Dispatch / required by</dt><dd className="text-foreground">{fmtDay(b.currentDispatchDate)} / {fmtDay(b.requiredDeliveryDate)}</dd></div>
        <div><dt>Suggested wagons</dt><dd className="text-foreground">{alternative?.wagonsRequired ? `${alternative.wagonsRequired} × ${alternative.wagonType}` : alternative?.wagonType ? `${alternative.wagonsFound} × ${alternative.wagonType}` : "—"}</dd></div>
        <div><dt>Candidates found</dt><dd className="text-foreground">{alternative ? `${alternative.wagonsFound}${alternative.wagonsRequired ? ` of ${alternative.wagonsRequired}` : ""}` : "—"}</dd></div>
        <div><dt>Short on the dispatch date</dt><dd className={cov?.shortageAtDispatch ? "text-warning" : "text-foreground"}>{cov ? cov.shortageAtDispatch : "—"}</dd></div>
        <div><dt>Not in recorded fleet</dt><dd className={cov?.fleetShortfall ? "text-red-300" : "text-foreground"}>{cov ? cov.fleetShortfall : "—"}</dd></div>
      </dl>

      {rec && view && (
        <div className="rounded-lg border border-border/50 p-3">
          <p className={`text-sm font-semibold ${view.style}`}>Recommendation: {view.label}</p>
          <p className="text-xs mt-1 text-foreground">{rec.headline}</p>
          <p className="text-[11px] mt-1">Rule-based from recorded evidence · not a probability · you decide.</p>
        </div>
      )}

      <div className="rounded-lg bg-muted/30 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm text-foreground">OR-Tools allocation</p>
            <p className="text-[11px]">Runs the AFIS allocation model (SCIP) for this demand against wagons recorded as available.</p>
          </div>
          <Button type="button" size="sm" onClick={onRun} disabled={!canRun || running} title={canRun ? undefined : "Allocation runs consider requests awaiting review only"}>
            <Sparkles className="mr-1 h-3.5 w-3.5" aria-hidden="true" />{running ? "Running…" : "Run AI Allocation"}
          </Button>
        </div>
        {!canRun && <p className="text-[11px] text-warning">The OR-Tools run considers requests awaiting review only (this one is {b.status}).</p>}
        {runError && <p role="alert" className="text-xs text-red-300">{runError}</p>}
        {runResult && (
          <div className="text-xs space-y-1" aria-live="polite">
            <p><span className="status-badge bg-primary/15 text-primary mr-2">{runResult.solverStatus}</span>{runMoves ? `${runMoves} wagon move(s) proposed for this demand; listed as an option below.` : "No move proposed for this demand."}</p>
            {runResult.optimalityStatement && <p className="text-muted-foreground">{runResult.optimalityStatement}</p>}
          </div>
        )}
      </div>

      <div>
        <h3 className="kpi-label mb-2">Candidate wagons {alternative ? `· ${alternative.label}` : ""}</h3>
        {!alternative ? <p className="text-xs">{data.plan?.reason || rec?.planUnavailable || "No allocation option could be computed for this demand."}</p>
          : wagons.length === 0 ? <p className="text-xs">No compatible wagon could be selected from the recorded fleet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label="Candidate wagons">
              <thead>
                <tr className="text-muted-foreground border-b border-border/50">
                  {["Wagon ID", "Type", "Recorded location", "Distance to origin", "Reaches origin", "Status"].map((h) => <th key={h} scope="col" className="text-left py-1 pr-3 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {wagons.slice(0, SHOWN).map((w) => <CandidateRow key={w.wagonId || w.wagonNumber} w={w} />)}
              </tbody>
            </table>
            {wagons.length > SHOWN && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-primary">View all {wagons.length} wagons</summary>
                <table className="w-full text-xs mt-1"><tbody>{wagons.slice(SHOWN).map((w) => <CandidateRow key={w.wagonId || w.wagonNumber} w={w} />)}</tbody></table>
              </details>
            )}
          </div>
        )}
      </div>

      {cov && cov.excluded.length > 0 && (
        <p className="text-xs"><span className="text-foreground">Excluded {cov.wagonType}:</span> {cov.excluded.map((e) => `${e.count} ${e.reason}`).join(" · ")}</p>
      )}
      {(binding.length > 0 || (rec?.missingData?.length ?? 0) > 0) && (
        <details className="text-xs">
          <summary className="cursor-pointer text-foreground">Binding constraints ({binding.length}) and missing inputs ({rec?.missingData?.length ?? 0})</summary>
          <ul className="list-disc pl-4 mt-1 space-y-0.5">
            {binding.map((c) => <li key={c.id}><span className="text-foreground">{c.label}:</span> {c.detail}</li>)}
            {(rec?.missingData || []).map((m, i) => <li key={`m${i}`}>Missing: {m}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function CandidateRow({ w }: { w: Alternative["wagons"][number] }) {
  const basis = BASIS[w.basis] || BASIS.confirmed;
  return (
    <tr className="border-b border-border/30 last:border-0" title={w.evidence}>
      <td className="py-1 pr-3 font-mono text-foreground">{w.wagonNumber}</td>
      <td className="py-1 pr-3">{w.wagonType || "—"}</td>
      <td className="py-1 pr-3">{w.emptyAt}{w.basis === "predicted" ? " (predicted release)" : ""}</td>
      <td className="py-1 pr-3 font-mono">{w.positioningKm} km</td>
      <td className="py-1 pr-3">{w.arrivesAtOrigin ? fmtWhen(w.arrivesAtOrigin) : "not estimated"}</td>
      <td className="py-1"><span className={`status-badge ${basis.chip}`}>{basis.label}</span></td>
    </tr>
  );
}
