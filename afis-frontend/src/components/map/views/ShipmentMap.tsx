import { useMemo, useState } from "react";
import { fmtWhen } from "@/components/operations/analysis/derive";
import { GeoMap } from "../GeoMap";
import { MapPoint, PathLayer, PathSpec, PointsLayer } from "../layers";
import { makeResolver, PathPayload, useGeoStations } from "../geoApi";
import { escapeHtml, fmtKm } from "../geoUtils";

export interface ShipmentForMap {
  id: string;
  ref?: string;
  origin: string;
  destination: string;
  status: string;
  trackingEvents?: { event: string; timestamp: string; location?: string }[];
}

const ORIGIN = "#22c55e";
const DESTINATION = "#f472b6";
const EVENT = "#fbbf24";

/**
 * One shipment: origin, destination, its planned path on mapped track, and its recorded tracking
 * events at their recorded stations, numbered in time order. Nothing moves: AFIS has no live feed.
 */
export function ShipmentMap({ shipment }: { shipment: ShipmentForMap | null }) {
  const { data } = useGeoStations();
  const resolve = useMemo(() => makeResolver(data?.stations || []), [data]);
  const [path, setPath] = useState<PathPayload | null>(null);
  const o = shipment ? resolve(shipment.origin) : null;
  const d = shipment ? resolve(shipment.destination) : null;

  // Recorded events at a resolvable station, grouped per station, numbered in time order.
  const { points, unplaced } = useMemo(() => {
    const events = [...(shipment?.trackingEvents || [])].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    const byStation = new Map<string, { lat: number; lon: number; items: { n: number; e: (typeof events)[number] }[] }>();
    const unplacedList: string[] = [];
    events.forEach((e, i) => {
      const s = resolve(e.location);
      if (!s?.coordinates) { if (e.location) unplacedList.push(`${i + 1}. ${e.location}`); return; }
      const g = byStation.get(s.station) || { lat: s.coordinates[1], lon: s.coordinates[0], items: [] };
      g.items.push({ n: i + 1, e });
      byStation.set(s.station, g);
    });
    const pts: MapPoint[] = [...byStation.entries()].map(([station, g]) => {
      const nums = g.items.map((x) => x.n);
      return {
        id: station, lat: g.lat, lon: g.lon, color: EVENT,
        badge: nums.length > 1 ? `${nums[0]}–${nums[nums.length - 1]}` : String(nums[0]),
        title: `${station}: recorded event(s) ${nums.join(", ")}`,
        popupHtml: `<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(station)}</div>${g.items.map((x) => `<p>${x.n}. ${escapeHtml(x.e.event)}<br/><span class="muted">${escapeHtml(fmtWhen(x.e.timestamp))}</span></p>`).join("")}<p class="muted">Recorded event (operator-entered), not a live position.</p></div>`,
      };
    });
    return { points: pts, unplaced: unplacedList };
  }, [shipment, resolve]);

  const paths: PathSpec[] = o?.coordinates && d?.coordinates && o.station !== d.station
    ? [{ id: shipment!.id, from: o.station, to: d.station, color: "#38bdf8", weight: 4, opacity: 0.8, label: "Planned path" }]
    : [];
  const fitPoints = [o?.coordinates, d?.coordinates].filter((c): c is [number, number] => Boolean(c));
  const missing = shipment ? [!o?.coordinates ? shipment.origin : null, !d?.coordinates ? shipment.destination : null].filter(Boolean) : [];

  return (
    <GeoMap
      label="Map of the selected shipment"
      heightClass="h-[400px]"
      compact
      defaultBasemap="osm"
      highlight={[
        ...(o?.coordinates ? [{ station: o.station, color: ORIGIN, label: "origin" }] : []),
        ...(d?.coordinates ? [{ station: d.station, color: DESTINATION, label: "destination" }] : []),
      ]}
      fit={shipment && fitPoints.length ? { key: shipment.id, points: fitPoints } : null}
      notice={!shipment ? "Select a shipment to show it on the map." : data && missing.length ? `${missing.join(" and ")}: no located AFIS station, so it cannot be placed.` : null}
      legend={[
        { label: "Origin", color: ORIGIN, shape: "ring" }, { label: "Destination", color: DESTINATION, shape: "ring" },
        { label: "Planned path", color: "#38bdf8", shape: "line" }, { label: "Recorded event (number = order)", color: EVENT, shape: "badge" },
      ]}
      caption={shipment && <>
        <span className="block">
          Recorded tracking events are shown at their recorded station in time order; they are not live positions and nothing on this map moves. The line is the planned shortest path
          {path?.network ? ` on ${path.network.label} (${fmtKm(path.distanceKm ?? null)})` : ""}, not the route actually run.
        </span>
        {unplaced.length > 0 && <span className="block text-warning">Events at locations without a located AFIS station (not placed): {unplaced.join("; ")}.</span>}
      </>}
    >
      <PathLayer paths={paths} onLoaded={(_id, p) => setPath(p)} />
      <PointsLayer points={points} />
    </GeoMap>
  );
}
