/**
 * Shortest-path distances over the rail edges stored in the database, with one station
 * naming scheme for every input (hubs.json name for known codes and aliases, otherwise the
 * upper-cased text as stored on RailEdge records).
 */
import hubsData from '../config/hubs.json';
import { normalizeStation } from './tariffService';

const HUB_NAMES = new Set<string>(hubsData.stations.map((s: { name: string }) => s.name));

export interface RailEdgeInput {
  from: string;
  to: string;
  distanceKm: number;
  distanceSource?: string;
}

/** Canonical station key used for every allocation input. */
export function stationKey(station?: string | null): string {
  const normalized = normalizeStation(station || '');
  return HUB_NAMES.has(normalized) ? normalized : normalized.toUpperCase();
}

/**
 * Dijkstra from each source over the undirected edge graph. A path's provenance is
 * "osm-derived" only when every edge on it is; otherwise "estimated".
 */
export function shortestDistances(edges: RailEdgeInput[], sources: string[]) {
  const adjacency = new Map<string, { to: string; km: number; osm: boolean }[]>();
  const link = (a: string, b: string, km: number, osm: boolean) => {
    const list = adjacency.get(a) || [];
    const existing = list.find((e) => e.to === b);
    if (!existing) list.push({ to: b, km, osm });
    else if (km < existing.km) Object.assign(existing, { km, osm });
    adjacency.set(a, list);
  };
  for (const e of edges) {
    if (!(e.distanceKm >= 0)) continue;
    const a = stationKey(e.from);
    const b = stationKey(e.to);
    const osm = e.distanceSource === 'osm-derived';
    link(a, b, e.distanceKm, osm);
    link(b, a, e.distanceKm, osm);
  }

  const distance: Record<string, Record<string, number>> = {};
  const provenance: Record<string, Record<string, string>> = {};
  for (const source of new Set(sources)) {
    const dist = new Map<string, number>([[source, 0]]);
    const allOsm = new Map<string, boolean>([[source, true]]);
    const done = new Set<string>();
    while (true) {
      let current: string | null = null;
      for (const [node, d] of dist) {
        if (!done.has(node) && (current === null || d < dist.get(current)!)) current = node;
      }
      if (current === null) break;
      done.add(current);
      for (const edge of adjacency.get(current) || []) {
        const candidate = dist.get(current)! + edge.km;
        if (!dist.has(edge.to) || candidate < dist.get(edge.to)!) {
          dist.set(edge.to, candidate);
          allOsm.set(edge.to, allOsm.get(current)! && edge.osm);
        }
      }
    }
    distance[source] = {};
    provenance[source] = {};
    for (const [node, d] of dist) {
      if (node === source) continue;
      distance[source][node] = Math.round(d * 10) / 10;
      provenance[source][node] = allOsm.get(node) ? 'osm-derived' : 'estimated';
    }
  }
  return { distance, provenance, stations: new Set(adjacency.keys()) };
}
