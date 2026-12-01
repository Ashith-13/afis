/** /api/geo responses for map tests (shapes as served by the backend geoService). */
import type { GeoSources, GeoStation, PathPayload, TrackPayload } from "@/components/map/geoApi";

export const located = (station: string, code: string, coordinates: [number, number], aliases: string[] = []): GeoStation => ({
  station, code, zone: "NR", aliases: [code, station.toUpperCase(), ...aliases], coordinates, source: "osm-snapshot",
  osm: { type: "node", id: 6131069513, name: `${station} Junction`, matchedBy: "station-code", distanceFromHubKm: 3.4 },
  dataTimestamp: "2026-10-25T21:21:21.000Z", unmappedReason: null,
});

export const STATIONS: GeoStation[] = [
  located("Delhi", "NDLS", [77.2195, 28.643], ["NEW DELHI"]),
  located("Chennai", "MAS", [80.2754, 13.0829], ["MADRAS"]),
  located("Mumbai", "BCT", [72.8193, 18.9696], ["BOMBAY"]),
  located("Surat", "ST", [72.8406, 21.205]),
  located("Ahmedabad", "ADI", [72.6011, 23.0258]),
  { station: "Coimbatore", code: "CBE", zone: "SR", aliases: ["CBE", "COIMBATORE"], coordinates: null, source: null, osm: null, dataTimestamp: null,
    unmappedReason: "No located OpenStreetMap station: nearest broad-gauge track is 9.0 km from the station." },
];

export const SOURCES: GeoSources & { planningNetwork: { source: string; label: string } } = {
  stations: "OpenStreetMap stations from the repository network snapshot (not loaded into this database)",
  track: "Mapped OpenStreetMap track from the repository network snapshot (display only; not loaded into this database)",
  trackSource: "osm-snapshot", dataTimestamp: "2026-10-25T21:21:21.000Z", attribution: "© OpenStreetMap contributors (ODbL 1.0)",
  trackCaveat: "Mapped railway infrastructure from OpenStreetMap, not a verified operational route.", snapshotProblem: null,
  planningNetwork: { source: "hubs-json", label: "the AFIS network graph (hubs.json corridors)" },
};

export const TRACK: TrackPayload = {
  zoom: 5, points: 4, sources: SOURCES,
  corridors: [
    { from: "Delhi", to: "Agra", distanceKm: 195, coordinates: [[77.2195, 28.643], [78.0, 27.15]] },
    { from: "Mumbai", to: "Surat", distanceKm: 263.4, coordinates: [[72.8193, 18.9696], [72.8406, 21.205]] },
  ],
};

export const leg = (from: string, to: string, km: number | null, coordinates: [number, number][]) =>
  ({ from, to, mapped: km !== null, mappedKm: km, coordinates: km === null ? [] : coordinates });

export const path = (stations: string[], legs: ReturnType<typeof leg>[], extra: Partial<PathPayload> = {}): PathPayload => ({
  stations, unresolved: [], legs, sources: SOURCES,
  mappedKm: legs.every((l) => l.mapped) ? legs.reduce((s, l) => s + (l.mappedKm || 0), 0) : null,
  unmappedLegs: legs.filter((l) => !l.mapped).map((l) => `${l.from} – ${l.to}`),
  ...extra,
});

/** Mock for API.get routing /geo/* requests to these fixtures. Path keys: "A,B,C" or "A>B" (from/to). */
export function geoResponder(opts: { paths?: Record<string, PathPayload>; stationsError?: Error; track?: TrackPayload; extra?: Record<string, unknown> } = {}) {
  return (url: string, config?: { params?: Record<string, string> }) => {
    if (url === "/geo/stations") {
      return opts.stationsError ? Promise.reject(opts.stationsError) : Promise.resolve({ data: { data: { stations: STATIONS, sources: SOURCES } } });
    }
    if (url === "/geo/track") return Promise.resolve({ data: { data: opts.track || TRACK } });
    if (url === "/geo/path") {
      const key = config?.params?.stations ?? `${config?.params?.from}>${config?.params?.to}`;
      const p = opts.paths?.[key];
      return p ? Promise.resolve({ data: { data: p } }) : Promise.reject(new Error(`no path fixture for ${key}`));
    }
    if (opts.extra && url in opts.extra) return Promise.resolve({ data: { data: opts.extra[url] } });
    return Promise.reject(new Error(`unexpected request ${url}`));
  };
}
