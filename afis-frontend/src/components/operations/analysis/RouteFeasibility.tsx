import { useState } from "react";
import { Clock, Ruler, Waypoints } from "lucide-react";
import { LazyRoutesMap } from "@/components/map/LazyMaps";
import type { DecisionCheck, NetworkSummary, Plan } from "./types";
import { OUTCOME } from "./derive";
import { NetworkSourceNote } from "./NetworkSourceNote";

type Route = NonNullable<Plan["routes"]>[number];

/**
 * Route alternatives from the planning assessment (Yen's k shortest paths on the planning network:
 * the stored rail edges, else the hubs.json corridors), drawn on the shared network map. A path on
 * the graph is not train-path, locomotive or crew availability.
 */
export function RouteFeasibility({
  origin, destination, routes, check, showMap = true, network,
}: {
  origin: string;
  destination: string;
  routes: Route[];
  check?: DecisionCheck;
  showMap?: boolean;
  network?: NetworkSummary | null;
}) {
  const mapped = network?.source === "openstreetmap";
  // The parent keys this component by booking, so another request starts from its shortest path.
  const [picked, setSelected] = useState(0);
  const selected = Math.min(picked, Math.max(0, routes.length - 1));
  const route = routes[selected];
  const outcome = check ? OUTCOME[check.outcome] : OUTCOME["not-evaluated"];
  const badge = check?.outcome === "pass" ? (mapped ? "Path found on mapped OSM track" : "Path found in AFIS network graph")
    : check?.outcome === "fail" ? (mapped ? "No path on mapped OSM track" : "No path on the network graph") : "Not evaluated";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-foreground">{origin} → {destination}</span>
        <span className={`status-badge ${outcome.chip}`}>{badge}</span>
      </div>
      {routes.length === 0 ? (
        <p className="text-xs text-muted-foreground">{check?.detail || "No route alternatives were computed for this request."}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          {showMap && (
            <div className="md:col-span-3">
              <LazyRoutesMap
                routes={routes.map((r, i) => ({ id: String(i), stations: r.stations, label: i === 0 ? "Shortest path" : `Alternative ${i}`, distanceKm: r.distanceKm }))}
                selectedId={String(selected)}
                heightClass="h-72"
                label={`Map of route ${selected + 1}: ${route.stations.join(" to ")}`}
                networkLabel={network?.label}
              />
            </div>
          )}
          <div className={showMap ? "md:col-span-2 space-y-2" : "md:col-span-5 space-y-2"} role="group" aria-label="Route alternatives">
            {routes.map((r, i) => (
              <button key={r.stations.join(">")} type="button" aria-pressed={i === selected} onClick={() => setSelected(i)}
                className={`w-full text-left rounded-lg border p-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${i === selected ? "border-primary/60 bg-primary/10" : "border-border/50 hover:bg-muted/30"}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-foreground">{i === 0 ? "Shortest path" : `Alternative ${i}`}</span>
                  {r.extraKmVsShortest > 0 && <span className="text-xs text-muted-foreground">+{r.extraKmVsShortest} km</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><Ruler className="h-3 w-3" aria-hidden="true" />{r.distanceKm.toLocaleString("en-IN")} km</span>
                  <span className="flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" />{r.transitHours} h at the planning speed</span>
                  <span className="flex items-center gap-1"><Waypoints className="h-3 w-3" aria-hidden="true" />{Math.max(0, r.stations.length - 2)} intermediate</span>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">{r.stations.join(" → ")}</p>
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {mapped
          ? "A path on mapped track does not establish that the route is authorised or open to freight, nor train-path, locomotive or crew availability."
          : "A path on the configured network graph does not establish train-path, locomotive or crew availability."}{" "}
        Route restrictions are not recorded in AFIS.
      </p>
      <NetworkSourceNote network={network} />
    </div>
  );
}
