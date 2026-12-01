import { useMemo, useState } from "react";
import { GeoMap } from "../GeoMap";
import { PathLayer, PathSpec } from "../layers";
import { makeResolver, PathPayload, useGeoStations } from "../geoApi";
import { fmtKm } from "../geoUtils";

type Role = "origin" | "destination";
const ORIGIN = "#22c55e";
const DESTINATION = "#f472b6";

/**
 * Booking: pick origin and destination on the map (located AFIS stations only) and see the candidate
 * path on mapped track. Stations without a located position cannot be shown or routed and say so.
 */
export function StationPickerMap({ source, destination, onPick }: {
  source: string;
  destination: string;
  onPick: (role: Role, station: string) => void;
}) {
  const { data } = useGeoStations();
  const resolve = useMemo(() => makeResolver(data?.stations || []), [data]);
  const [mode, setMode] = useState<Role>("origin");
  const [path, setPath] = useState<PathPayload | null>(null);
  const o = resolve(source);
  const d = resolve(destination);
  const problems = [
    source && data && !o?.coordinates ? `${source} is not a located AFIS network station; it cannot be shown or routed on the map.` : null,
    destination && data && !d?.coordinates ? `${destination} is not a located AFIS network station; it cannot be shown or routed on the map.` : null,
  ].filter((p): p is string => Boolean(p));
  const both = o?.coordinates && d?.coordinates && o.station !== d.station;
  // Planning-network shortest path: the same network and distance as the route estimate.
  const paths: PathSpec[] = both ? [{ id: "candidate", from: o!.station, to: d!.station, color: "#38bdf8", weight: 4, label: "Candidate path" }] : [];
  const next: Role = !source ? "origin" : !destination ? "destination" : mode;

  return (
    <GeoMap
      label="Map for choosing origin and destination stations"
      heightClass="h-[260px]"
      compact
      defaultBasemap="osm"
      defaultLabels={false}
      highlight={[
        ...(o?.coordinates ? [{ station: o.station, color: ORIGIN, label: "origin" }] : []),
        ...(d?.coordinates ? [{ station: d.station, color: DESTINATION, label: "destination" }] : []),
      ]}
      onStationClick={(s) => { onPick(next, s.station); setMode(next === "origin" ? "destination" : "origin"); }}
      fit={both ? { key: `${o!.station}|${d!.station}`, points: [o!.coordinates!, d!.coordinates!] } : null}
      notice={problems[0] || null}
      legend={[{ label: "Origin", color: ORIGIN, shape: "ring" }, { label: "Destination", color: DESTINATION, shape: "ring" }, { label: "Candidate path", color: "#38bdf8", shape: "line" }]}
      toolbar={
        <div className="flex items-center gap-1 pb-1" role="radiogroup" aria-label="A map click sets">
          <span className="text-muted-foreground mr-1">Click sets:</span>
          {(["origin", "destination"] as Role[]).map((r) => (
            <button key={r} type="button" role="radio" aria-checked={next === r} onClick={() => setMode(r)}
              className={`status-badge border text-xs ${next === r ? "border-primary/60 bg-primary/10 text-foreground" : "border-border/60 text-muted-foreground"}`}>
              {r === "origin" ? "Origin" : "Destination"}
            </button>
          ))}
        </div>
      }
      caption={<>
        <span className="block">Select a station on the map or in the lists above. Only stations with a located position on the AFIS network can be chosen here.</span>
        {both && path && (
          <span className="block">
            Candidate path {path.stations.join(" → ")}: {fmtKm(path.distanceKm ?? null)}{path.network ? ` on ${path.network.label}` : ""}
            {path.mappedKm !== null ? `; drawn line ${fmtKm(path.mappedKm)} of mapped track` : ""}
            {path.unmappedLegs.length ? `; no mapped track for ${path.unmappedLegs.join(", ")}` : ""}. Booking and approval decide the actual movement.
          </span>
        )}
        {problems.slice(1).map((p) => <span key={p} className="block text-warning">{p}</span>)}
      </>}
    >
      <PathLayer paths={paths} onLoaded={(_id, p) => setPath(p)} />
    </GeoMap>
  );
}
