import { useEffect, useState } from "react";
import API from "@/api/axiosConfig";
import type { Coverage, Plan } from "@/components/operations/analysis/types";

const COVERAGE_LABEL: Record<Coverage["status"], { text: string; style: string }> = {
  "covered-confirmed": { text: "covered", style: "bg-success/20 text-success" },
  "covered-with-predictions": { text: "covered if predictions hold", style: "bg-warning/20 text-warning" },
  "short-on-date": { text: "short on date", style: "bg-warning/20 text-warning" },
  "cannot-cover": { text: "cannot cover", style: "bg-destructive/20 text-destructive" },
};
const DELIVERY_STYLE: Record<string, string> = {
  "on-time": "bg-success/20 text-success", tight: "bg-warning/20 text-warning",
  late: "bg-destructive/20 text-destructive", unknown: "bg-muted text-muted-foreground",
};
const SHOWN_WAGONS = 10;

const when = (d: string) => new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const errMessage = (e: unknown): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Planning assessment unavailable";

/**
 * Operator planning assessment for one booking (GET /api/operations/bookings/:id/plan).
 * Pass `plan` when the caller already loaded it, to avoid a second request.
 */
export function BookingPlanSection({ bookingId, hideRecommendation = false, plan: given }: { bookingId: string; hideRecommendation?: boolean; plan?: Plan | null }) {
  const [fetched, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plan = given ?? fetched;

  useEffect(() => {
    if (given) return;
    let alive = true;
    setPlan(null);
    setError(null);
    API.get(`/operations/bookings/${bookingId}/plan`)
      .then(({ data }) => { if (alive) setPlan(data.data); })
      .catch((e) => { if (alive) setError(errMessage(e)); });
    return () => { alive = false; };
  }, [bookingId, given]);

  const heading = <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Planning assessment</div>;
  if (error) return <section>{heading}<p className="text-xs text-muted-foreground">{error}</p></section>;
  if (!plan) return <section>{heading}<div className="h-16 rounded bg-muted/40 animate-pulse" /></section>;
  if (!plan.plannable) return <section>{heading}<p className="text-xs text-muted-foreground">{plan.reason}</p></section>;

  const primary = plan.options!.find(o => o.wagonType === plan.primaryWagonType)!;
  const others = plan.options!.filter(o => o.wagonType !== plan.primaryWagonType);
  const rake = plan.rakeCandidate!;
  const delivery = plan.delivery!;
  const label = COVERAGE_LABEL[primary.status];

  return (
    <section className="space-y-3" aria-label="Planning assessment">
      {heading}
      {!hideRecommendation && <div className="p-3 rounded-lg bg-primary/5 border border-primary/10">
        <p className="text-foreground">{plan.recommendation!.summary}</p>
        {plan.recommendation!.reasons.length > 0 && (
          <ul className="text-xs text-muted-foreground mt-1 space-y-0.5 list-disc pl-4">
            {plan.recommendation!.reasons.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
        )}
        <p className="text-xs text-muted-foreground mt-1">{plan.recommendation!.basis}</p>
      </div>}

      <div>
        <div className="flex items-center gap-2 mb-1">
          <span className="text-foreground">{primary.wagonsRequired} × {primary.wagonType}</span>
          <span className={`status-badge ${label.style}`}>{label.text}</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>At origin (confirmed): <span className="text-foreground">{primary.confirmedAtOrigin}</span></span>
          <span>Held for earlier bookings: <span className="text-foreground">{primary.heldForEarlierBookings}</span></span>
          <span>Ready by dispatch: <span className="text-foreground">{primary.coveredByDispatch.confirmed} confirmed + {primary.coveredByDispatch.predicted} predicted</span></span>
          <span>Short on date: <span className="text-foreground">{primary.shortageAtDispatch}</span></span>
          <span>Positioning: <span className="text-foreground">{primary.positioningMoves} wagon(s), {primary.positioningKm} km</span></span>
          <span>Rake complete: <span className="text-foreground">{primary.earliestCompleteRake ? `${when(primary.earliestCompleteRake)} (+${primary.waitingDays} d)` : "not from recorded fleet"}</span></span>
        </div>
        {others.length > 0 && (
          <p className="text-xs text-muted-foreground mt-1">
            Other compatible types: {others.map(o => `${o.wagonType} ${COVERAGE_LABEL[o.status].text} (${o.wagonsRequired - o.fleetShortfall} of ${o.wagonsRequired} found)`).join(" · ")}
          </p>
        )}
      </div>

      {rake.wagons.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-muted-foreground border-b border-border/50">
                <th className="text-left py-1 pr-3 font-medium">Wagon</th>
                <th className="text-left py-1 pr-3 font-medium">Basis</th>
                <th className="text-left py-1 pr-3 font-medium">Empty at</th>
                <th className="text-right py-1 pr-3 font-medium">Empty km</th>
                <th className="text-left py-1 font-medium">Reaches origin</th>
              </tr>
            </thead>
            <tbody>
              {rake.wagons.slice(0, SHOWN_WAGONS).map(w => (
                <tr key={w.wagonId} className="border-b border-border/30 last:border-0" title={w.evidence}>
                  <td className="py-1 pr-3 font-mono">{w.wagonNumber}</td>
                  <td className="py-1 pr-3">
                    <span className={`status-badge ${w.basis === "confirmed" ? "bg-success/20 text-success" : "bg-warning/20 text-warning"}`}>{w.basis}</span>
                  </td>
                  <td className="py-1 pr-3">{w.emptyAt}</td>
                  <td className="py-1 pr-3 text-right font-mono">{w.positioningKm}</td>
                  <td className="py-1">{when(w.arrivesAtOrigin)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground mt-1">
            {rake.wagons.length > SHOWN_WAGONS ? `+${rake.wagons.length - SHOWN_WAGONS} more · ` : ""}
            {rake.wagons.length} wagon(s), {rake.totalCapacityTonnes} t recorded capacity. Hover a row for its evidence.
          </p>
        </div>
      )}

      <div className="text-xs">
        <div className="flex items-center gap-2">
          <span className="text-foreground">Delivery</span>
          <span className={`status-badge ${DELIVERY_STYLE[delivery.status]}`}>{delivery.status}</span>
        </div>
        {delivery.routeFound ? (
          <>
            <p className="text-muted-foreground">
              {delivery.etaIsLowerBound ? "Earliest possible arrival" : "ETA"} {when(delivery.eta!)} over {delivery.distanceKm} km
              {typeof delivery.marginDays === "number" ? `, ${delivery.etaIsLowerBound ? "best case " : ""}${Math.abs(delivery.marginDays)} day(s) ${delivery.marginDays >= 0 ? "before" : "after"} the required date` : ", no required date recorded"}.
              {delivery.observed ? ` Observed range: ${when(delivery.observed.earliestEta)} to ${when(delivery.observed.latestEta)}.` : ""}
            </p>
            <p className="text-muted-foreground">{delivery.uncertainty}</p>
          </>
        ) : (
          <p className="text-muted-foreground">{delivery.note}</p>
        )}
      </div>

      {plan.routes && plan.routes.length > 0 && (
        <div className="text-xs">
          <span className="text-foreground">Route alternatives</span>
          <ul className="text-muted-foreground space-y-0.5 mt-0.5">
            {plan.routes.map((r, i) => (
              <li key={i}>{r.distanceKm} km · {r.transitHours} h{r.extraKmVsShortest ? ` (+${r.extraKmVsShortest} km)` : ""} · {r.stations.join(" → ")}</li>
            ))}
          </ul>
        </div>
      )}

      {plan.yard && (
        <p className="text-xs text-muted-foreground">
          <span className={`status-badge mr-2 ${plan.yard.status === "ok" ? "bg-success/20 text-success" : "bg-warning/20 text-warning"}`}>yard {plan.yard.status}</span>
          {plan.yard.wagonsRecordedAtOrigin} wagons recorded at origin + {plan.yard.incomingForThisRake} incoming, configured capacity {plan.yard.configuredCapacity}. {plan.yard.source}
        </p>
      )}

      {primary.excluded.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Not usable ({primary.wagonType}): {primary.excluded.map(e => `${e.count} ${e.reason}`).join(" · ")}
        </p>
      )}

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer text-foreground">Assumptions, missing data and limits</summary>
        <ul className="list-disc pl-4 mt-1 space-y-0.5">
          {[...plan.missingData, ...plan.assumptions, ...plan.notModelled.map(n => `Not modelled: ${n}`)].map((t, i) => <li key={i}>{t}</li>)}
          <li>{plan.optimisation.note}</li>
        </ul>
        <p className="mt-1">
          Computed {when(plan.computedAt)}{plan.dataTimestamps?.wagons ? ` · wagon records updated ${when(plan.dataTimestamps.wagons)}` : ""}
        </p>
      </details>
    </section>
  );
}
