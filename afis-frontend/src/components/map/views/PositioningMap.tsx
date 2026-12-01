import { useMemo } from "react";
import { GeoMap } from "../GeoMap";
import { CountLayer, CountPoint, PathLayer, PathSpec } from "../layers";
import { makeResolver, useGeoStations } from "../geoApi";
import { escapeHtml, type Category } from "../geoUtils";

export interface PositioningSource { station: string; count: number; confirmed: number; predicted: number; km: number }

const ORIGIN = "#22c55e";
const PATH = "#fbbf24";
const CATEGORIES: Category[] = [
  { key: "confirmed", label: "Recorded available", color: "hsl(var(--primary))" },
  { key: "predicted", label: "Predicted release", color: "hsl(var(--warning))" },
];
const ENABLED = new Set(CATEGORIES.map((c) => c.key));

/**
 * Wagon positioning: the origin, the stations where the selected wagons are recorded (or predicted)
 * to be empty, and the planned positioning path from each to the origin. Estimates, not movements.
 */
export function PositioningMap({ origin, sources, planningLabel }: { origin: string; sources: PositioningSource[]; planningLabel?: string }) {
  const { data } = useGeoStations();
  const resolve = useMemo(() => makeResolver(data?.stations || []), [data]);
  const o = resolve(origin);
  const placed = sources.map((s) => ({ s, geo: resolve(s.station) })).filter((x) => x.geo?.coordinates);
  const notPlaced = sources.filter((s) => !resolve(s.station)?.coordinates).map((s) => s.station);
  const points: CountPoint[] = placed.map(({ s, geo }) => ({
    station: geo!.station, lon: geo!.coordinates![0], lat: geo!.coordinates![1],
    counts: { confirmed: s.confirmed, predicted: s.predicted },
    popupHtml: `<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(geo!.station)}</div><table><tr><td>Recorded available</td><td>${s.confirmed}</td></tr><tr><td>Predicted release</td><td>${s.predicted}</td></tr><tr class="total"><td>Positioning distance</td><td>${s.km} km</td></tr></table><p class="muted">Recorded positions, not live tracking; the distance is on the planning network.</p></div>`,
  }));
  const paths: PathSpec[] = o?.coordinates
    ? placed.filter(({ s }) => s.km > 0).map(({ geo }) => ({ id: `${geo!.station}>${o.station}`, from: geo!.station, to: o.station, color: PATH, weight: 3, dashArray: "6 5", label: `Positioning ${geo!.station} → ${o.station}` }))
    : [];
  const fitPoints = [o?.coordinates, ...placed.map((x) => x.geo!.coordinates)].filter((c): c is [number, number] => Boolean(c));

  return (
    <GeoMap
      label={`Map of wagon positioning to ${origin}`}
      heightClass="h-64 md:h-full md:min-h-64"
      compact
      defaultLabels={false}
      highlight={o?.coordinates ? [{ station: o.station, color: ORIGIN, label: "origin" }] : []}
      fit={fitPoints.length ? { key: fitPoints.map((c) => c.join(",")).join("|"), points: fitPoints } : null}
      notice={data && !o?.coordinates ? `${origin}: no located AFIS station, so positioning cannot be drawn.` : null}
      legend={[{ label: "Origin", color: ORIGIN, shape: "ring" }, ...CATEGORIES.map((c) => ({ label: c.label, color: c.color, shape: "ring" as const })), { label: "Planned positioning path (estimate)", color: PATH, shape: "dash" }]}
      caption={<>
        <span className="block">Positioning paths are the planned shortest path{planningLabel ? ` on ${planningLabel}` : ""}; times use the planning speed. Estimates, not recorded movements.</span>
        {notPlaced.length > 0 && <span className="block text-warning">Not on the map (no located station): {notPlaced.join(", ")}.</span>}
      </>}
    >
      <CountLayer points={points} categories={CATEGORIES} enabled={ENABLED} unit="wagon(s)" />
      <PathLayer paths={paths} />
    </GeoMap>
  );
}
