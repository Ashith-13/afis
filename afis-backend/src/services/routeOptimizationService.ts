/**
 * Route Optimization Service
 *
 * Railway-first route optimization using Indian Railways distance data.
 *
 * Important:
 * - OpenRouteService "driving-car" is ROAD routing, not railway routing.
 * - Therefore ORS is NOT used as the railway distance.
 * - The hubs.json corridors are the default routing graph (configured distances, source not
 *   documented); callers may pass another graph, e.g. the stored rail network (planningNetwork).
 * - ORS may still be used for optional road-distance/elevation enrichment.
 * - Dijkstra is used for the primary shortest railway route.
 * - Yen's algorithm is used for alternative railway routes.
 */

import env from '../config/env';
import hubsData from '../config/hubs.json';

export interface RouteNode {
  station: string;
  distanceFromPrevious: number;
  estimatedTimeMinutes: number;
  elevation?: number;
}

export interface RouteResult {
  path: RouteNode[];
  totalDistance: number;
  totalTime: number;
  found: boolean;
  geojson?: GeoJSONLineString;
  elevationProfile?: ElevationPoint[];
  alternatives?: RouteResult[];
  /**
   * 'network-graph': a path on the graph used (the hubs.json corridors unless `RoutingOptions.graph`
   * is given). No AFIS graph is an operationally verified route, so `isFullyVerified` is always false.
   */
  routeProvenance?: 'network-graph' | 'composite-estimated';
  isFullyVerified?: boolean;
}

export interface GeoJSONLineString {
  type: 'LineString';
  coordinates: number[][];
}

export interface ElevationPoint {
  distance: number;
  elevation: number;
  station?: string;
}

export interface DistanceMatrixEntry {
  source: string;
  destination: string;
  distance: number;
  duration: number;
  fetchedAt: Date;
}

export interface RoutingOptions {
  trafficFactor?: number;
  applyWeatherRisk?: boolean;
  weatherPenalty?: number;
  edgeWeights?: Record<string, Record<string, number>>;
  /** Graph to route on instead of the hubs.json corridors (e.g. the planning network). */
  graph?: Record<string, Record<string, number>>;
}

/**
 * Approximate average freight speed.
 *
 * This is an application planning assumption, not a live railway timetable.
 */
const AVG_SPEED_KMPH = 25;

/**
 * Coordinates are longitude, latitude.
 *
 * These represent major station/city locations used by the frontend map
 * and optional OpenRouteService enrichment.
 */
const STATION_COORDS: Record<string, [number, number]> = {
  Mumbai: [72.8777, 19.0760],
  Delhi: [77.2090, 28.6139],
  Chennai: [80.2707, 13.0827],
  Kolkata: [88.3639, 22.5726],
  Bengaluru: [77.5946, 12.9716],
  Hyderabad: [78.4867, 17.3850],
  Ahmedabad: [72.5714, 23.0225],
  Pune: [73.8567, 18.5204],
  Jaipur: [75.7873, 26.9124],
  Surat: [72.8311, 21.1702],
  Nagpur: [79.0882, 21.1458],
  Lucknow: [80.9462, 26.8467],
  Patna: [85.1376, 25.5941],
  Varanasi: [82.9739, 25.3176],
  Howrah: [88.3426, 22.5958],
  Raipur: [81.6296, 21.2514],
  Bhopal: [77.4026, 23.2599],
  Vizag: [83.2185, 17.6868],
  Vijayawada: [80.6480, 16.5062],
  Mysuru: [76.6394, 12.2958],
  Coimbatore: [76.9558, 11.0168],
  Bhubaneswar: [85.8245, 20.2961],
  Chandigarh: [76.7794, 30.7333],
  Agra: [78.0081, 27.1767],
};

let redisClient: any = null;

async function getRedis(): Promise<any | null> {
  if (redisClient) return redisClient;
  if (!env.REDIS_URL) {
    redisClient = null;
    return null;
  }

  try {
    const Redis = (await import('ioredis')).default;

    redisClient = new Redis(
      env.REDIS_URL,
      {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
      }
    );

    await redisClient.connect();

    return redisClient;
  } catch {
    redisClient = null;
    return null;
  }
}

const DISTANCE_CACHE_TTL = 86400;

async function getCachedDistance(
  source: string,
  destination: string
): Promise<DistanceMatrixEntry | null> {
  const redis = await getRedis();

  if (!redis) return null;

  try {
    const key = `distance:${source}:${destination}`;
    const cached = await redis.get(key);

    if (!cached) return null;

    const entry = JSON.parse(cached);

    const fetchedAt = new Date(entry.fetchedAt).getTime();

    if (
      Number.isFinite(fetchedAt) &&
      Date.now() - fetchedAt < DISTANCE_CACHE_TTL * 1000
    ) {
      return entry;
    }
  } catch {
    // Cache failure must never break route optimization.
  }

  return null;
}

async function cacheDistance(
  entry: DistanceMatrixEntry
): Promise<void> {
  const redis = await getRedis();

  if (!redis) return;

  try {
    const key = `distance:${entry.source}:${entry.destination}`;

    await redis.setex(
      key,
      DISTANCE_CACHE_TTL,
      JSON.stringify(entry)
    );
  } catch {
    // Ignore cache failures.
  }
}

export async function getRealDistance(
  _source: string,
  _destination: string
): Promise<{ distance: number; duration: number } | null> {
  return null;
}

export async function getElevationProfile(
  _source: string,
  _destination: string
): Promise<ElevationPoint[] | null> {
  return null;
}

function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return (
    R *
    2 *
    Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a)
    )
  );
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

/**
 * Build an undirected railway graph from the hubs.json corridors.
 *
 * If A -> B exists but B -> A does not, the graph adds the reverse edge.
 */
function buildGraph(): Record<string, Record<string, number>> {
  const graph: Record<string, Record<string, number>> = {};

  for (const corridor of hubsData.verifiedCorridors) {
    const from = corridor.from;
    const to = corridor.to;
    const distance = corridor.distanceKm;

    if (!graph[from]) graph[from] = {};
    if (!graph[to]) graph[to] = {};

    graph[from][to] = distance;
    graph[to][from] = distance;
  }

  return graph;
}

function createRouteResultFromPath(
  path: string[],
  graph: Record<string, Record<string, number>>,
  weatherPenalty: number = 0
): RouteResult {
  if (path.length === 0) {
    return {
      path: [],
      totalDistance: 0,
      totalTime: 0,
      found: false,
      routeProvenance: 'composite-estimated',
      isFullyVerified: false,
    };
  }

  const routeNodes: RouteNode[] = [];
  let totalDistance = 0;
  const penaltyMultiplier = 1 + (Number.isFinite(weatherPenalty) && weatherPenalty > 0 ? weatherPenalty : 0);

  for (let i = 0; i < path.length; i++) {
    const station = path[i];

    if (i === 0) {
      routeNodes.push({
        station,
        distanceFromPrevious: 0,
        estimatedTimeMinutes: 0,
      });

      continue;
    }

    const previousStation = path[i - 1];

    const distance =
      graph[previousStation]?.[station] ??
      graph[station]?.[previousStation] ??
      0;

    const estimatedTimeMinutes =
      Math.round(
        (distance / AVG_SPEED_KMPH) * 60 * penaltyMultiplier
      );

    totalDistance += distance;

    routeNodes.push({
      station,
      distanceFromPrevious: distance,
      estimatedTimeMinutes,
    });
  }

  return {
    path: routeNodes,
    totalDistance,
    totalTime: Math.round(
      (totalDistance / AVG_SPEED_KMPH) * 60 * penaltyMultiplier
    ),
    found: true,
    routeProvenance: 'network-graph',
    isFullyVerified: false,
  };
}

/**
 * Standard Dijkstra shortest path supporting optional impedance edge weights.
 */
function shortestPathOnGraph(
  source: string,
  destination: string,
  graph: Record<string, Record<string, number>>,
  edgeWeights?: Record<string, Record<string, number>>
): string[] {
  if (!graph[source] || !graph[destination]) {
    return [];
  }

  const distances: Record<string, number> = {};
  const previous: Record<string, string | null> = {};
  const unvisited = new Set<string>(
    Object.keys(graph)
  );

  for (const node of unvisited) {
    distances[node] = Infinity;
    previous[node] = null;
  }

  distances[source] = 0;

  while (unvisited.size > 0) {
    let current: string | null = null;
    let smallest = Infinity;

    for (const node of unvisited) {
      if (distances[node] < smallest) {
        smallest = distances[node];
        current = node;
      }
    }

    if (!current) {
      break;
    }

    unvisited.delete(current);

    if (current === destination) {
      break;
    }

    for (const [neighbor, baseDistance] of Object.entries(
      graph[current] || {}
    )) {
      if (!unvisited.has(neighbor)) {
        continue;
      }

      const cost =
        edgeWeights?.[current]?.[neighbor] ??
        edgeWeights?.[neighbor]?.[current] ??
        baseDistance;

      const alternative =
        distances[current] + cost;

      if (
        alternative <
        distances[neighbor]
      ) {
        distances[neighbor] = alternative;
        previous[neighbor] = current;
      }
    }
  }

  if (
    source !== destination &&
    previous[destination] === null
  ) {
    return [];
  }

  const path: string[] = [];

  let current: string | null = destination;

  while (current) {
    path.unshift(current);

    if (current === source) {
      break;
    }

    current = previous[current];
  }

  if (
    path.length === 0 ||
    path[0] !== source
  ) {
    return [];
  }

  return path;
}

/**
 * Public Dijkstra API supporting optional weather impedance weighting.
 */
export function dijkstra(
  source: string,
  destination: string,
  options?: RoutingOptions
): RouteResult {
  const graph = options?.graph ?? buildGraph();

  let edgeWeights = options?.edgeWeights;
  if (!edgeWeights && options?.weatherPenalty && options.weatherPenalty > 0) {
    edgeWeights = {};
    const penaltyMultiplier = 1 + options.weatherPenalty;
    for (const [from, neighbors] of Object.entries(graph)) {
      edgeWeights[from] = {};
      for (const [to, dist] of Object.entries(neighbors)) {
        edgeWeights[from][to] = Math.round(dist * penaltyMultiplier);
      }
    }
  }

  const path = shortestPathOnGraph(
    source,
    destination,
    graph,
    edgeWeights
  );

  if (path.length === 0) {
    return {
      path: [],
      totalDistance: 0,
      totalTime: 0,
      found: false,
    };
  }

  return createRouteResultFromPath(
    path,
    graph,
    options?.weatherPenalty ?? 0
  );
}

/**
 * Yen's K-shortest loopless paths algorithm.
 *
 * This replaces the previous penalty-based approximation.
 */
export async function getKShortestPaths(
  source: string,
  destination: string,
  k: number = 3,
  options?: RoutingOptions
): Promise<RouteResult[]> {
  const graph = options?.graph ?? buildGraph();

  if (
    !graph[source] ||
    !graph[destination]
  ) {
    return [];
  }

  let edgeWeights = options?.edgeWeights;
  if (!edgeWeights && options?.weatherPenalty && options.weatherPenalty > 0) {
    edgeWeights = {};
    const penaltyMultiplier = 1 + options.weatherPenalty;
    for (const [from, neighbors] of Object.entries(graph)) {
      edgeWeights[from] = {};
      for (const [to, dist] of Object.entries(neighbors)) {
        edgeWeights[from][to] = Math.round(dist * penaltyMultiplier);
      }
    }
  }

  const requestedK = Math.max(
    1,
    Math.min(
      Math.floor(Number(k) || 3),
      10
    )
  );

  const firstPath = shortestPathOnGraph(
    source,
    destination,
    graph,
    edgeWeights
  );

  if (firstPath.length === 0) {
    return [];
  }

  const shortestPaths: string[][] = [
    firstPath,
  ];

  const candidates: Array<{
    path: string[];
    distance: number;
  }> = [];

  const candidateKeys = new Set<string>();

  for (
    let pathIndex = 1;
    pathIndex < requestedK;
    pathIndex++
  ) {
    const previousPath =
      shortestPaths[pathIndex - 1];

    for (
      let spurIndex = 0;
      spurIndex < previousPath.length - 1;
      spurIndex++
    ) {
      const rootPath =
        previousPath.slice(
          0,
          spurIndex + 1
        );

      const rootKey =
        rootPath.join('->');

      const workingGraph =
        cloneGraph(graph);

      const workingWeights =
        edgeWeights ? cloneGraph(edgeWeights) : undefined;

      /**
       * Remove edges that would recreate an already
       * discovered path sharing this root.
       */
      for (const existingPath of shortestPaths) {
        const existingRoot =
          existingPath
            .slice(0, spurIndex + 1)
            .join('->');

        if (
          existingRoot === rootKey &&
          existingPath.length >
            spurIndex + 1
        ) {
          const from =
            existingPath[spurIndex];

          const to =
            existingPath[spurIndex + 1];

          if (workingGraph[from]) {
            delete workingGraph[from][to];
          }

          if (workingGraph[to]) {
            delete workingGraph[to][from];
          }

          if (workingWeights) {
            if (workingWeights[from]) {
              delete workingWeights[from][to];
            }
            if (workingWeights[to]) {
              delete workingWeights[to][from];
            }
          }
        }
      }

      /**
       * Remove root-path nodes except the spur node.
       * This keeps the path loopless.
       */
      for (
        let rootIndex = 0;
        rootIndex < spurIndex;
        rootIndex++
      ) {
        const rootNode =
          rootPath[rootIndex];

        delete workingGraph[rootNode];

        for (const node of Object.keys(
          workingGraph
        )) {
          delete workingGraph[node][
            rootNode
          ];
        }

        if (workingWeights) {
          delete workingWeights[rootNode];
          for (const node of Object.keys(workingWeights)) {
            delete workingWeights[node][rootNode];
          }
        }
      }

      const spurNode =
        previousPath[spurIndex];

      const spurPath =
        shortestPathOnGraph(
          spurNode,
          destination,
          workingGraph,
          workingWeights
        );

      if (spurPath.length === 0) {
        continue;
      }

      const totalPath =
        rootPath
          .slice(0, -1)
          .concat(spurPath);

      const totalKey =
        totalPath.join('->');

      if (
        candidateKeys.has(totalKey) ||
        shortestPaths.some(
          p => p.join('->') === totalKey
        )
      ) {
        continue;
      }

      const distance =
        calculatePathDistance(
          totalPath,
          graph
        );

      if (distance <= 0) {
        continue;
      }

      candidates.push({
        path: totalPath,
        distance,
      });

      candidateKeys.add(totalKey);
    }

    if (candidates.length === 0) {
      break;
    }

    candidates.sort(
      (a, b) =>
        a.distance - b.distance
    );

    const next =
      candidates.shift();

    if (!next) {
      break;
    }

    shortestPaths.push(
      next.path
    );
  }

  const results = shortestPaths.map(
    path =>
      createRouteResultFromPath(
        path,
        graph,
        options?.weatherPenalty ?? 0
      )
  );

  /**
   * Add GeoJSON to every route.
   */
  for (const result of results) {
    result.geojson =
      routeToGeoJSON(result.path);
  }

  return results;
}

function cloneGraph(
  graph: Record<string, Record<string, number>>
): Record<string, Record<string, number>> {
  const clone: Record<
    string,
    Record<string, number>
  > = {};

  for (const [node, edges] of Object.entries(
    graph
  )) {
    clone[node] = {
      ...edges,
    };
  }

  return clone;
}

function calculatePathDistance(
  path: string[],
  graph: Record<string, Record<string, number>>
): number {
  let total = 0;

  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];

    const distance =
      graph[from]?.[to];

    if (
      distance === undefined ||
      !Number.isFinite(distance)
    ) {
      return 0;
    }

    total += distance;
  }

  return total;
}

/**
 * Convert station path to GeoJSON LineString.
 *
 * Adheres strictly to RFC 7946 GeoJSON format:
 * - Coordinates are pairs of [longitude, latitude].
 * - Longitude is validated to be between -180 and 180 degrees.
 * - Latitude is validated to be between -90 and 90 degrees.
 *
 * This connects station coordinates for route visualization.
 * It is an illustrative network connection, NOT sub-meter railway track geometry.
 */
export function routeToGeoJSON(
  path: RouteNode[]
): GeoJSONLineString {
  const coordinates: number[][] = [];

  for (const node of path) {
    const coords =
      STATION_COORDS[node.station];

    if (coords && Array.isArray(coords) && coords.length === 2) {
      const [lon, lat] = coords;
      if (
        typeof lon === 'number' &&
        typeof lat === 'number' &&
        Number.isFinite(lon) &&
        Number.isFinite(lat) &&
        lon >= -180 &&
        lon <= 180 &&
        lat >= -90 &&
        lat <= 90
      ) {
        coordinates.push([lon, lat]);
      }
    }
  }

  return {
    type: 'LineString',
    coordinates,
  };
}

export function getStationCoordinates(
  station: string
): [number, number] | null {
  return (
    STATION_COORDS[station] ||
    null
  );
}

export function getAllStationCoordinates(): Record<
  string,
  [number, number]
> {
  return {
    ...STATION_COORDS,
  };
}

export default {
  dijkstra,
  getRealDistance,
  getElevationProfile,
  getKShortestPaths,
  routeToGeoJSON,
  getStationCoordinates,
  getAllStationCoordinates,
};