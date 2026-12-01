import { MapPin } from "lucide-react";
import { LazyPositioningMap } from "@/components/map/LazyMaps";
import type { Candidate, NetworkSummary } from "./types";
import { fmtWhen, sourceGroups } from "./derive";
import { NetworkSourceNote } from "./NetworkSourceNote";

/**
 * Where the selected rake's wagons are recorded (or predicted) to be empty, and how far they must
 * travel to the origin. Recorded positions are not live tracking; the freshness label says how old
 * the newest record is.
 */
export function WagonPositioning({
  origin, wagons, freshness, showMap = true, network,
}: {
  origin: string;
  wagons: Candidate[];
  freshness: { label: string; stale: boolean };
  showMap?: boolean;
  /** Network the positioning km were computed on (named when it is not hubs.json). */
  network?: NetworkSummary | null;
}) {
  const groups = sourceGroups(wagons);
  const maxKm = Math.max(1, ...groups.map((g) => g.km));
  const sources = groups.map((g) => g.station);

  if (!wagons.length) {
    return <p className="text-xs text-muted-foreground">No compatible wagon could be selected from the recorded fleet, so there is nothing to position.</p>;
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
      <div className={showMap ? "md:col-span-3 space-y-3" : "md:col-span-5 space-y-3"}>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="status-badge bg-muted text-muted-foreground">Recorded positions · not live tracking</span>
          <span className={`status-badge ${freshness.stale ? "bg-warning/20 text-warning" : "bg-success/20 text-success"}`}>{freshness.label}</span>
        </div>
        <ul className="space-y-2" aria-label="Wagon sources">
          {groups.map((g) => (
            <li key={g.station} className="rounded-lg bg-muted/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-1.5 text-foreground">
                  <MapPin className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  {g.station}{g.km === 0 ? " (origin)" : ""}
                </span>
                <span className="text-xs text-muted-foreground">
                  {g.count} wagon{g.count === 1 ? "" : "s"}
                  {g.confirmed ? ` · ${g.confirmed} recorded available` : ""}
                  {g.predicted ? ` · ${g.predicted} predicted release` : ""}
                </span>
              </div>
              <div className="mt-2 h-2 rounded-full bg-muted" aria-hidden="true">
                <div className={`h-2 rounded-full ${g.predicted ? "bg-warning" : "bg-primary"}`} style={{ width: `${g.km === 0 ? 2 : Math.max(4, (g.km / maxKm) * 100)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {g.km === 0 ? "Already at the origin" : `${g.km} km to ${origin} · reaches the origin ${fmtWhen(g.lastArrival)} (estimate at the planning speed)`}
              </p>
            </li>
          ))}
        </ul>
        <NetworkSourceNote network={network} />
      </div>
      {showMap && (
        <div className="md:col-span-2">
          <LazyPositioningMap origin={origin} sources={groups.map((g) => ({ station: g.station, count: g.count, confirmed: g.confirmed, predicted: g.predicted, km: g.km }))} planningLabel={network?.label} />
        </div>
      )}
      <details className="md:col-span-5 text-xs">
        <summary className="cursor-pointer text-primary">Wagon list and evidence ({wagons.length})</summary>
        <div className="overflow-x-auto mt-2">
          <table className="w-full">
            <thead>
              <tr className="text-muted-foreground border-b border-border/50">
                <th scope="col" className="text-left py-1 pr-3 font-medium">Wagon</th>
                <th scope="col" className="text-left py-1 pr-3 font-medium">Basis</th>
                <th scope="col" className="text-left py-1 pr-3 font-medium">Empty at</th>
                <th scope="col" className="text-right py-1 pr-3 font-medium">Empty km</th>
                <th scope="col" className="text-left py-1 pr-3 font-medium">Reaches origin</th>
                <th scope="col" className="text-left py-1 font-medium">Evidence</th>
              </tr>
            </thead>
            <tbody>
              {wagons.map((w) => (
                <tr key={w.wagonId} className="border-b border-border/30 last:border-0">
                  <td className="py-1 pr-3 font-mono">{w.wagonNumber}</td>
                  <td className="py-1 pr-3">{w.basis === "confirmed" ? "recorded available" : w.basis === "predicted" ? "predicted release" : "no longer available"}</td>
                  <td className="py-1 pr-3">{w.emptyAt}</td>
                  <td className="py-1 pr-3 text-right font-mono">{w.positioningKm}</td>
                  <td className="py-1 pr-3">{fmtWhen(w.arrivesAtOrigin)}</td>
                  <td className="py-1">{w.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
