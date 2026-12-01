import { useMemo, useState } from "react";
import { GeoMap } from "../GeoMap";
import { PathLayer, PathSpec } from "../layers";
import { makeResolver, PathPayload, useGeoStations } from "../geoApi";
import { fmtKm } from "../geoUtils";

export interface MapRoute { id: string; stations: string[]; label: string; distanceKm?: number }

const SELECTED = "#38bdf8";
const OTHER = "#94a3b8";
const ORIGIN = "#22c55e";
const DESTINATION = "#f472b6";

/**
 * Candidate routes on mapped track: every alternative drawn, the selected one on top. The distance is
 * the planning network's (the optimiser's own); the drawn line's mapped length is shown beside it when
 * the two differ, so they are never presented as one figure.
 */
export function RoutesMap({ routes, selectedId, heightClass = "h-[400px]", label = "Map of route alternatives", networkLabel }: {
  routes: MapRoute[];
  selectedId: string | null;
  heightClass?: string;
  label?: string;
  /** Network the distances come from (planning network label). */
  networkLabel?: string;
}) {
  const { data } = useGeoStations();
  const resolve = useMemo(() => makeResolver(data?.stations || []), [data]);
  const [mapped, setMapped] = useState<Record<string, PathPayload | null>>({});
  const selected = routes.find((r) => r.id === selectedId) || routes[0];
  const paths: PathSpec[] = [
    ...routes.filter((r) => r !== selected).map((r) => ({ id: r.id, stations: r.stations, color: OTHER, weight: 3, opacity: 0.75, dashArray: "6 6", label: r.label })),
    ...(selected ? [{ id: selected.id, stations: selected.stations, color: SELECTED, weight: 5, label: selected.label }] : []),
  ];
  const first = selected ? resolve(selected.stations[0]) : null;
  const last = selected ? resolve(selected.stations[selected.stations.length - 1]) : null;
  const via = selected ? selected.stations.slice(1, -1).map((s) => resolve(s)).filter((s) => s?.coordinates) : [];
  const fitPoints = selected ? selected.stations.map((s) => resolve(s)?.coordinates).filter((c): c is [number, number] => Boolean(c)) : [];
  const m = selected ? mapped[selected.id] : undefined;
  const differs = m?.mappedKm != null && selected?.distanceKm ? Math.abs(m.mappedKm - selected.distanceKm) / selected.distanceKm > 0.02 : false;

  return (
    <GeoMap
      label={label}
      heightClass={heightClass}
      compact
      defaultLabels={false}
      highlight={[
        ...(first?.coordinates ? [{ station: first.station, color: ORIGIN, label: "origin" }] : []),
        ...(last?.coordinates ? [{ station: last.station, color: DESTINATION, label: "destination" }] : []),
        ...via.map((s) => ({ station: s!.station, color: SELECTED })),
      ]}
      fit={selected && fitPoints.length ? { key: selected.id + selected.stations.join(">"), points: fitPoints } : null}
      notice={!routes.length ? "No route to show." : null}
      legend={[
        { label: "Selected route", color: SELECTED, shape: "line" }, { label: "Other alternatives", color: OTHER, shape: "dash" },
        { label: "Origin", color: ORIGIN, shape: "ring" }, { label: "Destination", color: DESTINATION, shape: "ring" },
      ]}
      caption={selected && <>
        <span className="block">
          {selected.stations.join(" → ")}: {fmtKm(selected.distanceKm)}{networkLabel ? ` on ${networkLabel}` : ""}
          {m?.mappedKm != null ? `; drawn line ${fmtKm(m.mappedKm)} of mapped track${differs ? " (differs from the planning distance: the configured corridor distances are not the mapped track lengths)" : ""}` : ""}
          {m?.unmappedLegs.length ? `; no mapped track for ${m.unmappedLegs.join(", ")} (not drawn)` : ""}.
        </span>
        <span className="block">Mapped track does not establish authorised train paths, line capacity, current restrictions or operational availability.</span>
      </>}
    >
      <PathLayer paths={paths} onLoaded={(id, p) => setMapped((cur) => (cur[id] === p ? cur : { ...cur, [id]: p }))} />
    </GeoMap>
  );
}
