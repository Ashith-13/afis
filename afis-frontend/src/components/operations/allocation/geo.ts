/**
 * Wagon-map helpers: recorded wagon counts joined to located stations, and the wagon status
 * categories. Shared map pieces live in @/components/map; they are re-exported here for existing
 * imports. Positions come only from /api/geo (located OpenStreetMap stations); nothing is guessed.
 */
import type { WagonList } from "./types";
import type { GeoStation } from "@/components/map/geoApi";
import { categoryRing, clusterByPixels, escapeHtml, type Category } from "@/components/map/geoUtils";

export { BASEMAPS, DEFAULT_BASEMAP, INDIA_BOUNDS, OPENRAILWAYMAP, OSM_ATTRIBUTION, type BasemapKey } from "@/components/map/config";
export { clusterByPixels, escapeHtml };

export type StatusKey = "eligible" | "maintenance" | "committed" | "other";
export const STATUS_KEYS: StatusKey[] = ["eligible", "maintenance", "committed", "other"];
export const STATUS_META: Record<StatusKey, { label: string; color: string }> = {
  eligible: { label: "Eligible", color: "hsl(var(--success))" },
  maintenance: { label: "Under inspection", color: "hsl(var(--warning))" },
  committed: { label: "Committed", color: "hsl(var(--primary))" },
  other: { label: "Available, not eligible", color: "hsl(var(--muted-foreground))" },
};
export const STATUS_CATEGORIES: Category[] = STATUS_KEYS.map((k) => ({ key: k, ...STATUS_META[k] }));

/** A station position as served by /api/geo/stations (aliases optional for older callers). */
export type StationGeo = Omit<GeoStation, "aliases"> & { aliases?: string[] };

type ByStation = WagonList["byStation"][number];

export interface MappedStation {
  station: string;
  lat: number;
  lon: number;
  counts: Record<StatusKey, number>;
  total: number;
  lastRecordedAt: string | null;
  geo: StationGeo;
}

export interface UnmappedLocation { location: string; total: number; counts: Record<StatusKey, number>; reason: string }

export const countsOf = (s: ByStation): Record<StatusKey, number> => {
  const eligible = s.eligible || 0;
  const maintenance = s.maintenance || 0;
  const committed = s.committed || 0;
  return { eligible, maintenance, committed, other: s.other ?? Math.max(0, s.total - eligible - maintenance - committed) };
};

/**
 * Puts each recorded location at its located station, or lists it as unmapped with the reason.
 * A recorded location that is not an AFIS network station (e.g. "En route Mysuru") has no known position.
 */
export function joinStations(byStation: ByStation[], stations: StationGeo[]): { mapped: MappedStation[]; unmapped: UnmappedLocation[] } {
  const geoByName = new Map(stations.map((s) => [s.station, s]));
  const mapped: MappedStation[] = [];
  const unmapped: UnmappedLocation[] = [];
  for (const s of byStation) {
    const counts = countsOf(s);
    const onNetwork = s.onNetwork ?? s.zone !== null;
    const geo = onNetwork ? geoByName.get(s.station) : undefined;
    if (geo?.coordinates) {
      const [lon, lat] = geo.coordinates;
      mapped.push({ station: s.station, lat, lon, counts, total: s.total, lastRecordedAt: s.lastRecordedAt ?? null, geo });
    } else {
      unmapped.push({
        location: s.station,
        total: s.total,
        counts,
        reason: !onNetwork
          ? "Not an AFIS network station (e.g. en route); the position is not recorded."
          : geo?.unmappedReason || "No located OpenStreetMap station for this hub.",
      });
    }
  }
  return { mapped, unmapped };
}

export const visibleTotal = (counts: Record<StatusKey, number>, enabled: ReadonlySet<StatusKey>) =>
  STATUS_KEYS.reduce((n, k) => n + (enabled.has(k) ? counts[k] : 0), 0);

export const sumCounts = (list: Record<StatusKey, number>[]): Record<StatusKey, number> =>
  STATUS_KEYS.reduce((acc, k) => ({ ...acc, [k]: list.reduce((n, c) => n + c[k], 0) }), {} as Record<StatusKey, number>);

/** conic-gradient ring showing the share of each visible status. */
export const statusRing = (counts: Record<StatusKey, number>, enabled: ReadonlySet<StatusKey>) =>
  categoryRing(counts, STATUS_CATEGORIES, enabled as ReadonlySet<string>);
