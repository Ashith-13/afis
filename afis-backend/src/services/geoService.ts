/**
 * Shared geography for every AFIS map.
 *
 * Stations: each AFIS network station (hubs.json) placed at a LOCATED OpenStreetMap station:
 *   1. its station record in this database, when an OSM snapshot was loaded into it;
 *   2. otherwise the OSM network snapshot in the repository (read-only, validated);
 *   3. otherwise unmapped, with the reason. The configured city point in hubs.json is never used.
 * Track: the mapped OSM railway geometry of the hub corridors (stored rail edges, else the
 * snapshot): mapped infrastructure, not a verified operational route, train path or capacity.
 * Names are resolved with the hubs.json codes and aliases (normalizeStation), nothing else.
 */
import fs from 'fs';
import path from 'path';
import env from '../config/env';
import hubsData from '../config/hubs.json';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import { stationKey } from './railGraph';
import { normalizeStation } from './tariffService';

export const SNAPSHOT_FILE = env.NETWORK_SNAPSHOT_FILE || path.resolve(__dirname, '..', '..', 'data', 'network', 'osm-india-rail-network.json');
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0)';
export const TRACK_CAVEAT = 'Mapped railway infrastructure from OpenStreetMap, not a verified operational route: it does not establish that a route is authorised or open to freight, a train path, line capacity or current restrictions.';
/** India and its neighbourhood (same box as the extractor and the ingestion). */
export const VALID_BBOX = { minLon: 66, minLat: 5, maxLon: 99, maxLat: 38 } as const;

export const inBox = (c: unknown): c is [number, number] =>
  Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'number' && Number.isFinite(x))
  && c[0] >= VALID_BBOX.minLon && c[0] <= VALID_BBOX.maxLon && c[1] >= VALID_BBOX.minLat && c[1] <= VALID_BBOX.maxLat;

export type CoordinateSource = 'osm-station-db' | 'osm-snapshot';

export interface StationGeo {
  station: string;
  code: string;
  zone: string | null;
  /** hubs.json codes and aliases: the only names resolved to this station. */
  aliases: string[];
  /** [longitude, latitude] of the located OSM station, or null when unmapped. */
  coordinates: [number, number] | null;
  source: CoordinateSource | null;
  osm: { type: 'node' | 'way'; id: number; name: string | null; matchedBy: string; distanceFromHubKm: number | null } | null;
  dataTimestamp: string | null;
  unmappedReason: string | null;
}

export interface CorridorGeo {
  from: string;
  to: string;
  /** Length of the mapped track (km), as measured by the extraction. */
  distanceKm: number;
  coordinates: [number, number][];
}

export interface GeoNetwork {
  stations: StationGeo[];
  corridors: CorridorGeo[];
  sources: {
    stations: string;
    track: string;
    trackSource: 'rail-edges-db' | 'osm-snapshot' | null;
    dataTimestamp: string | null;
    attribution: string;
    trackCaveat: string;
    snapshotProblem: string | null;
  };
  /** Changes whenever the underlying records or snapshot change (for caching). */
  version: string;
}

// ── Snapshot ───────────────────────────────────────────────────────────────────

let snapshotCache: { file: string; mtimeMs: number; doc: any | null; problem: string | null } | null = null;

/** The repository snapshot, read once per file change; null with a reason when absent or invalid. */
export function readNetworkSnapshot(file = SNAPSHOT_FILE): { doc: any | null; problem: string | null; mtimeMs?: number } {
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch {
    return { doc: null, problem: `No OpenStreetMap network snapshot at ${path.basename(file)}.` };
  }
  if (snapshotCache && snapshotCache.file === file && snapshotCache.mtimeMs === mtimeMs) return snapshotCache;
  let doc: any = null;
  let problem: string | null = null;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (doc?.schemaVersion !== 1) problem = `Unsupported snapshot schemaVersion ${doc?.schemaVersion}.`;
    else if (!/OpenStreetMap contributors/.test(doc?.source?.attribution || '')) problem = 'Snapshot has no OpenStreetMap attribution.';
    else if (!Array.isArray(doc.stations) || !Array.isArray(doc.edges)) problem = 'Snapshot has no stations or edges.';
  } catch (e: any) {
    problem = `Snapshot could not be read: ${e?.message || 'invalid JSON'}.`;
  }
  snapshotCache = { file, mtimeMs, doc: problem ? null : doc, problem };
  return snapshotCache;
}

const iso = (d: unknown) => {
  const t = d ? new Date(d as string).getTime() : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const HUB_ALIASES = new Map<string, string[]>(
  hubsData.stations.map((s: { name: string; code: string; aliases?: string[] }) => [s.name, [s.code, ...(s.aliases || [])]])
);

// ── Network (stations + corridors), cached per records/snapshot version ──────────

let networkCache: { key: string; network: GeoNetwork } | null = null;

async function versionKey(snapshotFile: string, mtimeMs: number | undefined) {
  const [stationCount, stationLast, edgeCount, edgeLast] = await Promise.all([
    Station.countDocuments(),
    Station.findOne().sort({ updatedAt: -1 }).select('updatedAt').lean(),
    RailEdge.countDocuments({ active: true }),
    RailEdge.findOne().sort({ updatedAt: -1 }).select('updatedAt').lean(),
  ]);
  return [snapshotFile, mtimeMs ?? 'none', stationCount, (stationLast as any)?.updatedAt?.getTime?.() ?? 0, edgeCount, (edgeLast as any)?.updatedAt?.getTime?.() ?? 0].join('|');
}

export async function loadGeoNetwork(snapshotFile = SNAPSHOT_FILE): Promise<GeoNetwork> {
  const snapshot = readNetworkSnapshot(snapshotFile);
  const key = await versionKey(snapshotFile, snapshot.mtimeMs);
  if (networkCache?.key === key) return networkCache.network;

  const snapByCode = new Map<string, any>((snapshot.doc?.stations || []).map((s: any) => [s.code, s]));
  const dbByCode = new Map<string, any>(
    (await Station.find().select('code name location dataSource osm').lean()).map((s: any) => [s.code, s])
  );

  const stations: StationGeo[] = hubsData.stations.map((hub: { code: string; name: string; zone?: string }) => {
    const base = { station: hub.name, code: hub.code, zone: hub.zone || null, aliases: HUB_ALIASES.get(hub.name) || [hub.code] };
    const db = dbByCode.get(hub.code);
    if (db?.dataSource === 'openstreetmap' && db.osm?.osmId && inBox(db.location?.coordinates)) {
      return {
        ...base, coordinates: db.location.coordinates as [number, number], source: 'osm-station-db' as const,
        osm: { type: db.osm.osmType, id: db.osm.osmId, name: db.osm.name || null, matchedBy: db.osm.matchedBy, distanceFromHubKm: db.osm.distanceFromHubKm ?? null },
        dataTimestamp: iso(db.osm.dataTimestamp), unmappedReason: null,
      };
    }
    const s = snapByCode.get(hub.code);
    const o = s?.osmStation;
    if (o && !s.error && inBox(o.coordinates) && ['node', 'way'].includes(o.osmType) && Number.isSafeInteger(o.osmId)) {
      return {
        ...base, coordinates: o.coordinates as [number, number], source: 'osm-snapshot' as const,
        osm: { type: o.osmType, id: o.osmId, name: o.name || o.nameEn || null, matchedBy: o.matchedBy, distanceFromHubKm: o.distanceFromHubKm ?? null },
        dataTimestamp: iso(snapshot.doc.source.dataTimestamp), unmappedReason: null,
      };
    }
    return {
      ...base, coordinates: null, source: null, osm: null, dataTimestamp: null,
      unmappedReason: s?.error ? `No located OpenStreetMap station: ${s.error}.` : snapshot.problem || 'No located OpenStreetMap station for this hub.',
    };
  });

  const stored = await RailEdge.find({ active: true, 'provenance.source': 'openstreetmap', 'geometry.coordinates.1': { $exists: true } })
    .select('from to distanceKm geometry provenance.dataTimestamp')
    .lean();
  const corridors: CorridorGeo[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, distanceKm: number, coords: unknown) => {
    const a = stationKey(from);
    const b = stationKey(to);
    const k = [a, b].sort().join('|');
    if (seen.has(k) || !Array.isArray(coords) || coords.length < 2 || !coords.every(inBox)) return;
    seen.add(k);
    corridors.push({ from: a, to: b, distanceKm, coordinates: coords as [number, number][] });
  };
  let trackSource: GeoNetwork['sources']['trackSource'] = null;
  let trackTimestamp: string | null = null;
  if (stored.length) {
    trackSource = 'rail-edges-db';
    for (const e of stored as any[]) {
      add(e.from, e.to, e.distanceKm, e.geometry?.coordinates);
      trackTimestamp ||= iso(e.provenance?.dataTimestamp);
    }
  } else if (snapshot.doc) {
    trackSource = 'osm-snapshot';
    trackTimestamp = iso(snapshot.doc.source.dataTimestamp);
    for (const e of snapshot.doc.edges) add(e.from, e.to, e.distanceKm, e.geometry?.coordinates);
  }

  const located = stations.filter((s) => s.coordinates);
  const fromDb = located.filter((s) => s.source === 'osm-station-db').length;
  const network: GeoNetwork = {
    stations,
    corridors,
    sources: {
      stations: fromDb === located.length && fromDb > 0
        ? 'OpenStreetMap stations loaded into this database'
        : fromDb > 0
          ? `OpenStreetMap stations: ${fromDb} from this database, ${located.length - fromDb} from the repository network snapshot`
          : located.length
            ? 'OpenStreetMap stations from the repository network snapshot (not loaded into this database)'
            : 'No located stations',
      track: trackSource === 'rail-edges-db'
        ? 'Mapped OpenStreetMap track stored as rail edges in this database'
        : trackSource === 'osm-snapshot'
          ? 'Mapped OpenStreetMap track from the repository network snapshot (display only; not loaded into this database)'
          : 'No mapped track available',
      trackSource,
      dataTimestamp: trackTimestamp || located.map((s) => s.dataTimestamp).find(Boolean) || null,
      attribution: OSM_ATTRIBUTION,
      trackCaveat: TRACK_CAVEAT,
      snapshotProblem: snapshot.problem,
    },
    version: key,
  };
  networkCache = { key, network };
  simplifiedCache.clear();
  return network;
}

// ── Station names ────────────────────────────────────────────────────────────────

/** The AFIS station a recorded name, code or alias refers to (hubs.json mapping), or null. */
export function resolveStationName(name: unknown): string | null {
  if (typeof name !== 'string' || !name.trim()) return null;
  const n = normalizeStation(name);
  return HUB_ALIASES.has(n) ? n : null;
}

// ── Track for the viewport ─────────────────────────────────────────────────────────

/** Douglas–Peucker on [lon, lat] (degrees); keeps the end points. */
export function simplifyLine(coords: [number, number][], tolerance: number): [number, number][] {
  if (coords.length <= 2 || tolerance <= 0) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;
  const stack: [number, number][] = [[0, coords.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = coords[a];
    const [bx, by] = coords[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = coords[i];
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

/** About half a screen pixel at this zoom, in degrees; 0 (full detail) from zoom 10. */
export const toleranceForZoom = (zoom: number) => (zoom >= 10 ? 0 : (0.5 * 360) / (256 * 2 ** zoom));

const simplifiedCache = new Map<string, CorridorGeo[]>();

export interface BBox { minLon: number; minLat: number; maxLon: number; maxLat: number }

const corridorBox = (c: CorridorGeo): BBox => c.coordinates.reduce(
  (b, [x, y]) => ({ minLon: Math.min(b.minLon, x), minLat: Math.min(b.minLat, y), maxLon: Math.max(b.maxLon, x), maxLat: Math.max(b.maxLat, y) }),
  { minLon: Infinity, minLat: Infinity, maxLon: -Infinity, maxLat: -Infinity }
);
const intersects = (a: BBox, b: BBox) => a.minLon <= b.maxLon && a.maxLon >= b.minLon && a.minLat <= b.maxLat && a.maxLat >= b.minLat;

/** Corridors intersecting the box, simplified for the zoom (cached per network version and zoom). */
export async function trackForViewport(bbox: BBox, zoom: number) {
  const network = await loadGeoNetwork();
  const z = Math.max(0, Math.min(18, Math.floor(zoom)));
  const tolerance = toleranceForZoom(z);
  const cacheKey = `${network.version}|${tolerance}`;
  let simplified = simplifiedCache.get(cacheKey);
  if (!simplified) {
    simplified = network.corridors.map((c) => ({ ...c, coordinates: simplifyLine(c.coordinates, tolerance) }));
    simplifiedCache.set(cacheKey, simplified);
  }
  const corridors = simplified.filter((c) => intersects(corridorBox(c), bbox));
  return {
    bbox, zoom: z, toleranceDeg: tolerance,
    corridors,
    points: corridors.reduce((n, c) => n + c.coordinates.length, 0),
    sources: network.sources,
  };
}

// ── Paths ────────────────────────────────────────────────────────────────────────

export interface PathLeg { from: string; to: string; mapped: boolean; mappedKm: number | null; coordinates: [number, number][] }

/**
 * Mapped track geometry along a sequence of AFIS stations. A leg without a mapped corridor is
 * returned unmapped (no coordinates); no straight line is invented for it.
 */
export async function pathGeometry(names: string[]) {
  const network = await loadGeoNetwork();
  const byPair = new Map(network.corridors.map((c) => [[c.from, c.to].sort().join('|'), c]));
  const resolved = names.map((n) => ({ input: n, station: resolveStationName(n) }));
  const unresolved = resolved.filter((r) => !r.station).map((r) => r.input);
  const stations = resolved.map((r) => r.station).filter((s): s is string => Boolean(s));
  const legs: PathLeg[] = [];
  for (let i = 1; i < stations.length; i++) {
    const a = stations[i - 1];
    const b = stations[i];
    if (a === b) continue;
    const c = byPair.get([a, b].sort().join('|'));
    legs.push(c
      ? { from: a, to: b, mapped: true, mappedKm: c.distanceKm, coordinates: c.from === a ? c.coordinates : [...c.coordinates].reverse() }
      : { from: a, to: b, mapped: false, mappedKm: null, coordinates: [] });
  }
  const mapped = legs.filter((l) => l.mapped);
  return {
    stations,
    unresolved,
    legs,
    mappedKm: mapped.length === legs.length && legs.length ? Math.round(mapped.reduce((s, l) => s + (l.mappedKm || 0), 0) * 10) / 10 : null,
    unmappedLegs: legs.filter((l) => !l.mapped).map((l) => `${l.from} – ${l.to}`),
    sources: network.sources,
  };
}
