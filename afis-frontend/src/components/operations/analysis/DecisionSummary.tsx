import type { Recommendation } from "./types";
import { RECOMMENDATION_VIEW, fmtDay, tally } from "./derive";

const TOP_REASONS = 3;

/** The engine's recommendation for this booking: one decision, its strongest reasons, the next action. */
export function DecisionSummary({ rec, requestedDispatch }: { rec: Recommendation; requestedDispatch?: string | null }) {
  const view = RECOMMENDATION_VIEW[rec.recommendation] || RECOMMENDATION_VIEW.none;
  const counts = tally(rec.checks || []);
  const reasons = rec.reasons || [];
  const p = rec.proposal;
  const missing = rec.missingData || [];

  return (
    <div className="space-y-3">
      <div className={`rounded-lg border ${view.ring} p-3`}>
        <div className="kpi-label">AI recommendation</div>
        <p className={`text-lg font-semibold ${view.style}`}>Recommendation: {view.label}</p>
        <p className="text-sm text-foreground mt-1">{rec.headline}</p>
      </div>

      {reasons.length > 0 && (
        <div>
          <div className="text-xs text-muted-foreground mb-1">Strongest reasons</div>
          <ul className="text-sm list-disc pl-5 space-y-1">{reasons.slice(0, TOP_REASONS).map((r, i) => <li key={i}>{r}</li>)}</ul>
          {reasons.length > TOP_REASONS && (
            <details className="text-sm mt-1">
              <summary className="cursor-pointer text-xs text-primary">{reasons.length - TOP_REASONS} more reason(s)</summary>
              <ul className="list-disc pl-5 space-y-1 mt-1">{reasons.slice(TOP_REASONS).map((r, i) => <li key={i}>{r}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      {p && (
        <dl className="grid grid-cols-2 gap-2 text-xs rounded-lg bg-muted/30 p-3" aria-label="Proposed delayed option">
          <div><dt className="text-muted-foreground">Requested dispatch</dt><dd className="text-foreground">{fmtDay(requestedDispatch)}</dd></div>
          <div><dt className="text-muted-foreground">{p.lowerBound ? "Dispatch not before" : "Proposed dispatch"}</dt><dd className="text-foreground">{fmtDay(p.proposedDispatchDate)}</dd></div>
          <div><dt className="text-muted-foreground">Delay</dt><dd className="text-foreground">{p.delayDays === null ? "—" : `${p.lowerBound ? "at least " : ""}${p.delayDays} day(s)`}</dd></div>
          <div><dt className="text-muted-foreground">Delivery</dt><dd className="text-foreground">
            {!p.revisedDeliveryEarliest ? "Not calculable"
              : p.lowerBound ? `Not before ${fmtDay(p.revisedDeliveryEarliest)} · no upper bound`
              : `${fmtDay(p.revisedDeliveryEarliest)}${p.revisedDeliveryLatest ? ` – ${fmtDay(p.revisedDeliveryLatest)}` : " (no upper bound)"}`}
          </dd></div>
          {p.lowerBound && <p className="col-span-2 text-warning">Lower bounds: {(p.excludedSteps || []).join(", ")} have no recorded duration.</p>}
        </dl>
      )}

      {rec.alternatives?.length > 0 && (
        <p className="text-xs text-muted-foreground"><span className="text-foreground">Alternatives:</span> {rec.alternatives.map((a) => a.detail).join(" · ")}</p>
      )}
      {rec.nextAction && <p className="text-sm"><span className="text-foreground">Next:</span> {rec.nextAction}</p>}

      <p className="text-xs text-muted-foreground">
        Checks: {counts.pass} passed · {counts.fail} failed · {counts.review} need review · {counts["not-evaluated"]} not evaluated
      </p>
      {(missing.length > 0 || rec.assumptions?.length > 0) && (
        <details className="text-xs">
          <summary className="cursor-pointer text-foreground">Missing inputs ({missing.length}) and assumptions</summary>
          <ul className="list-disc pl-4 mt-1 space-y-1 text-muted-foreground">
            {missing.map((m, i) => <li key={`m${i}`}>{m}</li>)}
            {(rec.assumptions || []).map((m, i) => <li key={`a${i}`}>Assumption: {m}</li>)}
            {(rec.notModelled || []).map((m, i) => <li key={`n${i}`}>Not modelled: {m}</li>)}
          </ul>
        </details>
      )}
      <p className="text-[11px] text-muted-foreground">{rec.basis} Nothing here comes from FOIS/CRIS or live tracking.</p>
    </div>
  );
}
