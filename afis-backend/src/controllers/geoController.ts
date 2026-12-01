/**
 * Shared geography endpoints (/api/geo). Public mapped infrastructure (stations, track, paths) is
 * available to any signed-in user; activity built from records keeps the existing scopes:
 * operators see fleet and demand activity, industry users only their company's bookings.
 */
import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { bookingScopeMatch } from '../utils/companyAccess';
import { BBox, loadGeoNetwork, pathGeometry, resolveStationName, trackForViewport, VALID_BBOX } from '../services/geoService';
import { customerActivity, operationsActivity } from '../services/geoActivityService';
import { loadPlanningNetwork } from '../services/planningNetwork';
import { dijkstra } from '../services/routeOptimizationService';

const MAX_PATH_STATIONS = 40;
const MAX_NAME = 60;
/** Mapped infrastructure changes only with a new extraction; signed-in data, so private caching. */
const cache = (res: Response, seconds = 300) => res.set('Cache-Control', `private, max-age=${seconds}`);

/** "minLon,minLat,maxLon,maxLat" within longitude/latitude limits; defaults to the India box. */
export function parseBBox(raw: unknown): BBox | string {
  if (raw === undefined || raw === '') return { ...VALID_BBOX };
  if (typeof raw !== 'string') return 'bbox must be "minLon,minLat,maxLon,maxLat".';
  const parts = raw.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return 'bbox must be four numbers: minLon,minLat,maxLon,maxLat.';
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) return 'bbox is outside longitude/latitude limits.';
  if (minLon >= maxLon || minLat >= maxLat) return 'bbox minimums must be below its maximums.';
  return { minLon, minLat, maxLon, maxLat };
}

const names = (raw: unknown): string[] | string => {
  if (typeof raw !== 'string' || !raw.trim()) return 'stations is required (comma-separated station names or codes).';
  const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length < 2) return 'At least two stations are needed for a path.';
  if (list.length > MAX_PATH_STATIONS) return `At most ${MAX_PATH_STATIONS} stations per path.`;
  if (list.some((s) => s.length > MAX_NAME)) return `Station names are at most ${MAX_NAME} characters.`;
  return list;
};

/** GET /api/geo/stations — located AFIS stations (or unmapped with the reason), aliases and sources. */
export const geoStations = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const network = await loadGeoNetwork();
    const planning = (await loadPlanningNetwork()).summary;
    cache(res, 60);
    sendSuccess(res, {
      stations: network.stations,
      // What AFIS planning distances use here, so a map can say when its drawn track differs.
      sources: { ...network.sources, planningNetwork: { source: planning.source, label: planning.label } },
    });
  } catch (e) { next(e); }
};

/** GET /api/geo/track?bbox=minLon,minLat,maxLon,maxLat&zoom=5 — mapped track in the viewport, simplified for the zoom. */
export const geoTrack = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const bbox = parseBBox(req.query.bbox);
    if (typeof bbox === 'string') { sendError(res, bbox, 400); return; }
    const zoom = req.query.zoom === undefined ? 5 : Number(req.query.zoom);
    if (!Number.isInteger(zoom) || zoom < 0 || zoom > 22) { sendError(res, 'zoom must be an integer from 0 to 22.', 400); return; }
    cache(res);
    sendSuccess(res, await trackForViewport(bbox, zoom));
  } catch (e) { next(e); }
};

/**
 * GET /api/geo/path?stations=A,B,C — mapped track along that station sequence.
 * GET /api/geo/path?from=A&to=B — shortest path on the planning network (the same network and
 * distances as the planning assessment and the OR-Tools run), then its mapped track. Read-only.
 */
export const geoPath = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (req.query.from !== undefined || req.query.to !== undefined) {
      const from = resolveStationName(req.query.from);
      const to = resolveStationName(req.query.to);
      if (!from || !to) { sendError(res, `Unknown station: ${!from ? req.query.from : req.query.to}.`, 400); return; }
      if (from === to) { sendError(res, 'from and to are the same station.', 400); return; }
      const { graph, summary } = await loadPlanningNetwork();
      const route = dijkstra(from, to, { graph });
      if (!route.found) {
        sendSuccess(res, { found: false, from, to, network: summary, note: `No path between ${from} and ${to} on ${summary.phrase}.` });
        return;
      }
      const geometry = await pathGeometry(route.path.map((n) => n.station));
      cache(res, 60);
      sendSuccess(res, { found: true, from, to, distanceKm: Math.round(route.totalDistance * 10) / 10, network: summary, ...geometry });
      return;
    }
    const list = names(req.query.stations);
    if (typeof list === 'string') { sendError(res, list, 400); return; }
    cache(res);
    sendSuccess(res, await pathGeometry(list));
  } catch (e) { next(e); }
};

/** GET /api/geo/activity/operations — operators: wagons, open demands and rakes per located station. */
export const geoOperationsActivity = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, await operationsActivity()); } catch (e) { next(e); }
};

/** GET /api/geo/activity/mine — industry users: their company's bookings per located station. */
export const geoMyActivity = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, await customerActivity(bookingScopeMatch(req))); } catch (e) { next(e); }
};
