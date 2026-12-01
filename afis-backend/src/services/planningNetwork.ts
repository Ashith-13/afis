/**
 * The rail network AFIS distances are computed on, shared by the planning assessment, the
 * allocation workspace and the OR-Tools allocation run, so two screens never show different
 * distances for the same movement without saying why.
 *
 * Source: the active RailEdge records when any are stored (what a network ingestion loaded:
 * OpenStreetMap mapped track, or the hubs.json corridors) — the same records the OR-Tools run
 * reads. With no stored edges, planning uses the hubs.json corridors directly and the OR-Tools run
 * returns NO_NETWORK. Station names are normalised with the solver's stationKey.
 */
import crypto from 'crypto';
import hubsData from '../config/hubs.json';
import RailEdge from '../models/RailEdge';
import { stationKey } from './railGraph';

export type Graph = Record<string, Record<string, number>>;
export type NetworkSource = 'openstreetmap' | 'hubs-json' | 'mixed' | 'unrecorded';

export interface NetworkSummary {
  source: NetworkSource;
  /** True when built from stored RailEdge records (the OR-Tools input); false for hubs.json read directly. */
  storedEdges: boolean;
  /** Used in assumption lines: "… on <label>". */
  label: string;
  /** Short inline form: "… km away on <phrase>". */
  phrase: string;
  /** For evidence "source" fields. */
  sourceText: string;
  caveat: string;
  /** Undirected corridors in the graph. */
  corridors: number;
  dataTimestamp: string | null;
  attribution: string | null;
  /** Hash of the corridor list and distances: equal fingerprints mean identical distances. */
  fingerprint: string;
}

export interface PlanningNetwork {
  graph: Graph;
  summary: NetworkSummary;
}

interface EdgeLike {
  from: string;
  to: string;
  distanceKm: number;
  provenance?: { source?: string; dataTimestamp?: Date | string | null; attribution?: string | null } | null;
}

const HUBS_CAVEAT = 'Corridor distances are configured in hubs.json; their source is not documented and they are not survey-verified.';
const OSM_CAVEAT = 'Mapped railway infrastructure from OpenStreetMap, not a verified operational route: a path does not establish that a route is authorised or open to freight.';

/** Builds the undirected graph (shortest edge kept per station pair) and describes where it came from. */
export function buildNetwork(edges: EdgeLike[], storedEdges: boolean): PlanningNetwork {
  const graph: Graph = {};
  const sources = new Map<NetworkSource, number>();
  let dataTimestamp: number | null = null;
  let attribution: string | null = null;
  for (const e of edges) {
    if (!(e.distanceKm >= 0)) continue;
    const a = stationKey(e.from);
    const b = stationKey(e.to);
    if (!a || !b || a === b) continue;
    const km = graph[a]?.[b];
    if (km === undefined || e.distanceKm < km) {
      (graph[a] ||= {})[b] = e.distanceKm;
      (graph[b] ||= {})[a] = e.distanceKm;
    }
    const source: NetworkSource = !storedEdges ? 'hubs-json'
      : e.provenance?.source === 'openstreetmap' ? 'openstreetmap'
      : e.provenance?.source === 'hubs-json' ? 'hubs-json'
      : 'unrecorded';
    sources.set(source, (sources.get(source) || 0) + 1);
    if (source === 'openstreetmap') {
      const t = e.provenance?.dataTimestamp ? new Date(e.provenance.dataTimestamp).getTime() : NaN;
      if (Number.isFinite(t)) dataTimestamp = Math.max(dataTimestamp ?? t, t);
      attribution ||= e.provenance?.attribution || null;
    }
  }

  const pairs = Object.entries(graph)
    .flatMap(([a, ns]) => Object.entries(ns).filter(([b]) => a < b).map(([b, km]) => `${a}|${b}|${km}`))
    .sort();
  const fingerprint = crypto.createHash('sha256').update(pairs.join('\n')).digest('hex').slice(0, 16);
  const source: NetworkSource = sources.size === 1 ? [...sources.keys()][0] : sources.size === 0 ? 'unrecorded' : 'mixed';
  const asOf = dataTimestamp === null ? null : new Date(dataTimestamp).toISOString();

  let label: string;
  let phrase: string;
  let sourceText: string;
  let caveat: string;
  if (source === 'hubs-json') {
    label = 'the AFIS network graph (hubs.json corridors)';
    phrase = 'the AFIS network graph';
    sourceText = 'AFIS network graph (hubs.json corridors)';
    caveat = HUBS_CAVEAT;
  } else if (source === 'openstreetmap') {
    const asOfText = asOf ? `data as of ${asOf.slice(0, 10)}` : 'data date not recorded';
    label = `mapped OpenStreetMap railway track (${asOfText})`;
    phrase = 'the mapped OpenStreetMap rail network';
    sourceText = `Mapped OpenStreetMap railway track, ${asOfText} (© OpenStreetMap contributors, ODbL 1.0); not a verified operational route`;
    caveat = OSM_CAVEAT;
  } else {
    const parts = [...sources.entries()].map(([s, n]) => `${n} ${s === 'openstreetmap' ? 'OpenStreetMap' : s === 'hubs-json' ? 'hubs.json' : 'source not recorded'}`);
    label = `the stored AFIS rail edges (${source === 'mixed' ? `mixed sources: ${parts.join(', ')} edge records` : 'source not recorded'})`;
    phrase = 'the stored AFIS rail edges';
    sourceText = `Stored AFIS rail edges (${source === 'mixed' ? `mixed sources: ${parts.join(', ')}` : 'source not recorded'})`;
    caveat = sources.has('openstreetmap') ? `${OSM_CAVEAT} Other edges: ${HUBS_CAVEAT}` : HUBS_CAVEAT;
  }
  return {
    graph,
    summary: {
      source,
      storedEdges,
      label,
      phrase,
      sourceText,
      caveat,
      corridors: pairs.length,
      dataTimestamp: asOf,
      attribution: source === 'hubs-json' ? null : attribution,
      fingerprint,
    },
  };
}

/** The hubs.json corridors as a network (planning fallback when no rail edges are stored). */
export function hubsNetwork(): PlanningNetwork {
  return buildNetwork(hubsData.verifiedCorridors, false);
}

/** The network planning should use now: stored active rail edges, else the hubs.json corridors. */
export async function loadPlanningNetwork(): Promise<PlanningNetwork> {
  const edges = await RailEdge.find({ active: true }).select('from to distanceKm provenance').lean();
  return edges.length ? buildNetwork(edges as EdgeLike[], true) : hubsNetwork();
}
