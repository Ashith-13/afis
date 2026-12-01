/**
 * Per-station activity for the overview maps, built only from AFIS records:
 *   - operators: recorded wagons by status, open demands by origin and rake records by location;
 *   - industry users: their company's bookings by origin and destination (booking scope).
 * Stations are placed by geoService (located OpenStreetMap stations); a recorded location that is not
 * an AFIS network station, or a station without a located match, is returned as unmapped.
 */
import FreightRequest from '../models/FreightRequest';
import Rake from '../models/Rake';
import { listAllocationWagons } from './allocationService';
import { ALLOCATION_DEMAND_FILTER } from './operatorQueueService';
import { toTonnes } from './wagonRequirementService';
import { loadGeoNetwork, resolveStationName, StationGeo } from './geoService';

const ACTIVE = ['approved', 'in-transit'];

interface Unmapped { location: string; reason: string; counts: Record<string, number> }

function placer(stations: StationGeo[]) {
  const byName = new Map(stations.map((s) => [s.station, s]));
  return (recorded: string | null | undefined): { station: string; geo: StationGeo } | { unmapped: string; reason: string } => {
    const station = resolveStationName(recorded);
    if (!station) return { unmapped: recorded || 'Not recorded', reason: 'Not an AFIS network station (e.g. en route or not recorded); the position is not known.' };
    const geo = byName.get(station)!;
    if (!geo.coordinates) return { unmapped: station, reason: geo.unmappedReason || 'No located OpenStreetMap station.' };
    return { station, geo };
  };
}

function addUnmapped(list: Map<string, Unmapped>, location: string, reason: string, key: string, n = 1) {
  const u = list.get(location) || { location, reason, counts: {} };
  u.counts[key] = (u.counts[key] || 0) + n;
  list.set(location, u);
}

const point = (geo: StationGeo) => ({ station: geo.station, code: geo.code, zone: geo.zone, coordinates: geo.coordinates as [number, number] });

/** Operator overview: wagons by status, open demands by origin and rake records, per located station. */
export async function operationsActivity(now: Date = new Date()) {
  const network = await loadGeoNetwork();
  const place = placer(network.stations);
  const unmapped = new Map<string, Unmapped>();
  const byStation = new Map<string, any>();
  const entry = (geo: StationGeo) => {
    if (!byStation.has(geo.station)) {
      byStation.set(geo.station, {
        ...point(geo),
        wagons: { eligible: 0, maintenance: 0, committed: 0, other: 0, total: 0, lastRecordedAt: null as string | null },
        openDemands: { count: 0, tonnes: 0, nonTonne: 0 },
        rakes: [] as { rakeNumber: string; status: string }[],
      });
    }
    return byStation.get(geo.station);
  };

  const wagons = await listAllocationWagons({}, now);
  for (const s of wagons.byStation) {
    const p = place(s.onNetwork ? s.station : null);
    if ('unmapped' in p) {
      addUnmapped(unmapped, s.onNetwork ? p.unmapped : s.station, p.reason, 'wagons', s.total);
      continue;
    }
    const e = entry(p.geo);
    for (const k of ['eligible', 'maintenance', 'committed', 'other', 'total'] as const) e.wagons[k] += s[k];
    if (s.lastRecordedAt && (!e.wagons.lastRecordedAt || s.lastRecordedAt > e.wagons.lastRecordedAt)) e.wagons.lastRecordedAt = s.lastRecordedAt;
  }

  const demands = await FreightRequest.find(ALLOCATION_DEMAND_FILTER).select('sourceStation quantity unit').lean();
  for (const d of demands) {
    const p = place(d.sourceStation);
    if ('unmapped' in p) { addUnmapped(unmapped, p.unmapped, p.reason, 'openDemands'); continue; }
    const e = entry(p.geo);
    e.openDemands.count += 1;
    const t = toTonnes(d.quantity, d.unit);
    if (t === null) e.openDemands.nonTonne += 1;
    else e.openDemands.tonnes += t;
  }

  const rakes = await Rake.find().select('rakeNumber status currentLocation').lean();
  for (const r of rakes as any[]) {
    const p = place(r.currentLocation);
    if ('unmapped' in p) { addUnmapped(unmapped, p.unmapped, p.reason, 'rakes'); continue; }
    entry(p.geo).rakes.push({ rakeNumber: r.rakeNumber, status: r.status });
  }

  return {
    computedAt: now.toISOString(),
    stations: [...byStation.values()].map((s) => ({ ...s, openDemands: { ...s.openDemands, tonnes: Math.round(s.openDemands.tonnes) } })),
    unmapped: [...unmapped.values()],
    sources: {
      wagons: 'AFIS wagon records (operator-entered or imported; not FOIS/RMS-verified). Recorded locations, not live tracking.',
      openDemands: 'Freight requests awaiting review, deferred, waiting for wagons with consent, or approved without wagons (origin station).',
      rakes: 'AFIS rake records (recorded location).',
      stations: network.sources.stations,
      dataTimestamp: network.sources.dataTimestamp,
      attribution: network.sources.attribution,
    },
  };
}

/** Industry overview: the company's bookings by origin and destination, and its active shipments. */
export async function customerActivity(scope: Record<string, unknown>, now: Date = new Date()) {
  const network = await loadGeoNetwork();
  const place = placer(network.stations);
  const unmapped = new Map<string, Unmapped>();
  const byStation = new Map<string, any>();
  const entry = (geo: StationGeo) => {
    if (!byStation.has(geo.station)) byStation.set(geo.station, { ...point(geo), origins: 0, destinations: 0, activeOrigins: 0, activeDestinations: 0 });
    return byStation.get(geo.station);
  };

  const bookings = await FreightRequest.find(scope)
    .select('bookingRef sourceStation destinationStation status createdAt')
    .sort({ createdAt: -1 })
    .lean();
  const active: { id: string; bookingRef?: string; origin: string; destination: string; status: string }[] = [];
  for (const b of bookings as any[]) {
    const isActive = ACTIVE.includes(b.status);
    const o = place(b.sourceStation);
    const d = place(b.destinationStation);
    if ('unmapped' in o) addUnmapped(unmapped, o.unmapped, o.reason, 'origins');
    else { const e = entry(o.geo); e.origins += 1; if (isActive) e.activeOrigins += 1; }
    if ('unmapped' in d) addUnmapped(unmapped, d.unmapped, d.reason, 'destinations');
    else { const e = entry(d.geo); e.destinations += 1; if (isActive) e.activeDestinations += 1; }
    if (isActive && !('unmapped' in o) && !('unmapped' in d) && active.length < 20) {
      active.push({ id: String(b._id), bookingRef: b.bookingRef, origin: o.station, destination: d.station, status: b.status });
    }
  }
  return {
    computedAt: now.toISOString(),
    bookings: bookings.length,
    stations: [...byStation.values()],
    activeShipments: active,
    unmapped: [...unmapped.values()],
    sources: {
      bookings: "Your company's booking records in AFIS (origin and destination stations).",
      stations: network.sources.stations,
      dataTimestamp: network.sources.dataTimestamp,
      attribution: network.sources.attribution,
    },
  };
}
