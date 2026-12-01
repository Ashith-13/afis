import { useEffect, useMemo, useState } from "react";
import API from "@/api/axiosConfig";
import { GeoMap } from "../GeoMap";
import { CountLayer, CountPoint, PathLayer, PathSpec } from "../layers";
import { escapeHtml, type Category } from "../geoUtils";

interface Activity {
  bookings: number;
  stations: { station: string; zone: string | null; coordinates: [number, number]; origins: number; destinations: number; activeOrigins: number; activeDestinations: number }[];
  activeShipments: { id: string; bookingRef?: string; origin: string; destination: string; status: string }[];
  unmapped: { location: string; reason: string; counts: Record<string, number> }[];
  sources: { bookings: string };
}

const CATEGORIES: Category[] = [
  { key: "origins", label: "Origin of your bookings", color: "#38bdf8" },
  { key: "destinations", label: "Destination of your bookings", color: "#f472b6" },
];
const MAX_PATHS = 6;

/**
 * Industry dashboard: the company's bookings by origin and destination station (its own records,
 * GET /geo/activity/mine) and the planned path of its active shipments. Not live positions.
 */
export function IndustryOverviewMap() {
  const [data, setData] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<ReadonlySet<string>>(() => new Set(["origins", "destinations"]));
  const [showPaths, setShowPaths] = useState(true);
  useEffect(() => {
    let alive = true;
    API.get("/geo/activity/mine")
      .then((r) => alive && setData(r.data.data))
      .catch((e) => alive && setError(e?.response?.data?.message || e?.message || "request failed"));
    return () => { alive = false; };
  }, []);

  const points: CountPoint[] = useMemo(() => (data?.stations || []).map((s) => ({
    station: s.station, lon: s.coordinates[0], lat: s.coordinates[1],
    counts: { origins: s.origins, destinations: s.destinations },
    popupHtml: `<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(s.station)}${s.zone ? ` <span>· ${escapeHtml(s.zone)}</span>` : ""}</div>
      <table><tr><td><i style="background:#38bdf8"></i>Bookings from here</td><td>${s.origins}</td></tr><tr><td><i style="background:#f472b6"></i>Bookings to here</td><td>${s.destinations}</td></tr>
      <tr class="total"><td>Approved or in transit</td><td>${s.activeOrigins + s.activeDestinations}</td></tr></table>
      <p class="muted">Source: your company's booking records in AFIS.</p></div>`,
  })), [data]);
  const paths: PathSpec[] = useMemo(() => (showPaths ? (data?.activeShipments || []).slice(0, MAX_PATHS) : []).map((a) => ({
    id: a.id, from: a.origin, to: a.destination, color: "#fbbf24", weight: 3, opacity: 0.85,
    label: `${a.bookingRef || "Booking"} (${a.status}) planned path`,
  })), [data, showPaths]);
  const toggle = (k: string) => setEnabled((cur) => { const n = new Set(cur); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <GeoMap
      label="Map of your freight origins and destinations"
      heightClass="h-[320px]"
      compact
      defaultBasemap="osm"
      notice={error ? `Your booking activity could not be loaded (${error}).` : data && !data.bookings ? "No booking records yet." : null}
      legend={[...CATEGORIES.map((c) => ({ label: c.label, color: c.color, shape: "ring" as const })), { label: "Planned path of an active shipment", color: "#fbbf24", shape: "line" }]}
      toolbar={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1.5" role="group" aria-label="Activity layers">
          {CATEGORIES.map((c) => (
            <label key={c.key} className="flex items-center gap-1.5"><input type="checkbox" checked={enabled.has(c.key)} onChange={() => toggle(c.key)} />{c.label}</label>
          ))}
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={showPaths} onChange={(e) => setShowPaths(e.target.checked)} />Active shipment paths</label>
        </div>
      }
      caption={data && <>
        <span className="block">
          {data.bookings} booking record(s) of your company. Paths are the planned shortest path between origin and destination for up to {MAX_PATHS} approved or in-transit bookings: not the train's position or the route actually run.
        </span>
        {data.unmapped.length > 0 && (
          <span className="block text-warning">Not on the map: {data.unmapped.map((u) => `${u.location} (${Object.entries(u.counts).map(([k, n]) => `${n} ${k}`).join(", ")})`).join("; ")}: no located AFIS station.</span>
        )}
      </>}
    >
      <CountLayer points={points} categories={CATEGORIES} enabled={enabled} unit="booking(s)" />
      <PathLayer paths={paths} />
    </GeoMap>
  );
}
