/**
 * Per-booking planning assessment for operators (Phase 4: freight planning).
 *
 * For one booking it answers, from AFIS records only:
 *   - which compatible wagons could form the rake, split into CONFIRMED supply (records marked
 *     available) and PREDICTED supply (wagons that a booking ETA or rake arrival time says will
 *     be released), with maintenance and earlier-commitment exclusions;
 *   - empty-wagon positioning moves to the origin on the planning network (the stored rail edges
 *     the OR-Tools run also uses, else the hubs.json corridors; see planningNetwork.ts);
 *   - shortage on the dispatch date, the earliest date the rake could be complete, and the
 *     delivery estimate against the customer's required date, with the observed spread of past
 *     transits when enough history exists;
 *   - route alternatives (Yen's k shortest paths).
 *
 * It is a rule-based assessment, not a solver: it never claims optimality. Inputs it does not
 * have (live FOIS positions, sidings, yard occupancy, train paths) are listed, never invented.
 */
import mongoose from 'mongoose';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import '../models/Route';
import hubsData from '../config/hubs.json';
import { dijkstra, getKShortestPaths } from './routeOptimizationService';
import { Graph, loadPlanningNetwork } from './planningNetwork';
import { normalizeStation } from './tariffService';
import { estimateWagonRequirement, WagonOption } from './wagonRequirementService';
import { PLANNING_SPEED_KMPH } from './operatorQueueService';
import env from '../config/env';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Fewer observed transits than this and the ETA spread is not reported. */
export const MIN_TRANSIT_SAMPLES = 5;
/** Observed speeds outside this band are treated as data-entry artefacts, not transits. */
const PLAUSIBLE_SPEED_KMPH = { min: 2, max: 80 };
const NOT_PLANNABLE = new Set(['in-transit', 'delivered', 'closed', 'rejected', 'cancelled']);

const NETWORK_STATIONS = new Set<string>(hubsData.stations.map((s: { name: string }) => s.name));
const YARD_CAPACITY = new Map<string, number>(
  hubsData.stations.map((s: { name: string; yardCapacity?: number }) => [s.name, s.yardCapacity ?? NaN])
);

export type SupplyBasis = 'confirmed' | 'predicted';

export interface SupplyCandidate {
  wagonId: string;
  wagonNumber: string;
  wagonType: string;
  capacityTonnes: number;
  basis: SupplyBasis;
  /** Station where the wagon is, or will be, empty. */
  emptyAt: string;
  /** When the wagon is (or is predicted to be) empty there. */
  emptyFrom: string;
  positioningKm: number;
  arrivesAtOrigin: string;
  evidence: string;
}

export interface OptionCoverage {
  wagonType: string;
  payloadTonnes: number;
  payloadSource: WagonOption['payloadSource'];
  wagonsRequired: number;
  confirmedAtOrigin: number;
  heldForEarlierBookings: number;
  coveredByDispatch: { confirmed: number; predicted: number };
  shortageAtDispatch: number;
  /** Wagons that cannot be found in the recorded fleet at all (after exclusions). */
  fleetShortfall: number;
  earliestCompleteRake: string | null;
  waitingDays: number | null;
  positioningMoves: number;
  positioningKm: number;
  status: 'covered-confirmed' | 'covered-with-predictions' | 'short-on-date' | 'cannot-cover';
  excluded: { reason: string; count: number }[];
  /** The wagons this option would use, in selection order (the primary option's are also `rakeCandidate`). */
  wagons: SupplyCandidate[];
}

const STATUS_RANK: Record<OptionCoverage['status'], number> = {
  'covered-confirmed': 0,
  'covered-with-predictions': 1,
  'short-on-date': 2,
  'cannot-cover': 3,
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const iso = (d: Date) => d.toISOString();

/**
 * Network distance between two canonical station names, memoised per call, on `graph` (the
 * planning network, see planningNetwork.ts) or the hubs.json corridors. Rounded to 0.1 km like the
 * OR-Tools distance matrix, so both show the same figure for the same movement.
 */
export function distanceFinder(graph?: Graph) {
  const cache = new Map<string, number | null>();
  return (from: string, to: string): number | null => {
    if (from === to) return 0;
    const key = `${from}|${to}`;
    if (!cache.has(key)) {
      const route = dijkstra(from, to, graph ? { graph } : undefined);
      cache.set(key, route.found ? round1(route.totalDistance) : null);
    }
    return cache.get(key)!;
  };
}

const canonical = (station?: string | null): string | null => {
  const name = normalizeStation(station || '');
  return NETWORK_STATIONS.has(name) ? name : null;
};
/** Canonical AFIS network station name (hubs.json) for a recorded name or code, or null if off-network. */
export const canonicalStation = canonical;
/** Railway zone of a canonical station, as configured in hubs.json. */
export const STATION_ZONE = new Map<string, string>(hubsData.stations.map((s: { name: string; zone?: string }) => [s.name, s.zone || '']));

export class PlanError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
  }
}

export async function getBookingPlan(bookingId: string, now: Date = new Date()) {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
  const booking = await FreightRequest.findById(bookingId).lean();
  if (!booking) return null;
  if (NOT_PLANNABLE.has(booking.status)) {
    throw new PlanError(`Planning applies to bookings that are not yet dispatched; this booking is ${booking.status}.`, 409);
  }

  const origin = canonical(booking.sourceStation);
  const destination = canonical(booking.destinationStation);
  const booked = booking.preferredDate ? new Date(booking.preferredDate) : null;
  // Older records may have no dispatch date; they are then assessed from now and flagged.
  const dispatchDate = booked && !Number.isNaN(booked.getTime()) ? booked : null;
  const dispatchPassed = dispatchDate ? dispatchDate.getTime() < now.getTime() : false;
  // Coverage is judged at the booked dispatch time, or now if that time has passed or is unknown.
  const coverageCutoff = new Date(Math.max(dispatchDate?.getTime() ?? 0, now.getTime()));
  const missingData: string[] = [];
  if (!dispatchDate) missingData.push('No dispatch date is recorded for this booking; coverage and delivery are assessed from now.');
  const requiredBy = booking.requiredDeliveryDate ? new Date(booking.requiredDeliveryDate) : null;
  // Same network as the OR-Tools allocation run when rail edges are stored (see planningNetwork.ts).
  const { graph, summary: network } = await loadPlanningNetwork();

  const assumptions = [
    `Movement times use a planning speed of ${PLANNING_SPEED_KMPH} km/h on ${network.label}; this is an assumption, not a timetable.`,
    ...(network.source === 'hubs-json' ? [] : [network.caveat]),
    'Confirmed supply = wagon records marked "available" in AFIS (operator-entered or imported; not FOIS-verified).',
    'Predicted supply = wagons attached to another booking with an estimated delivery, or to a rake with an arrival time; they are assumed empty at that destination at that time.',
    'A wagon is excluded when its recorded maintenance due date falls before the trip would end.',
    'Approved bookings from the same origin with an earlier or equal dispatch date and no wagons assigned are served first (first come, first served).',
    'Selection rule: wagons already assigned to this booking, then the earliest to reach the origin, then the shortest positioning distance. One wagon type per rake.',
  ];
  const notModelled = [
    'Live wagon positions and release forecasts (FOIS/CRIS not integrated).',
    'Siding and loading-window availability, train paths, locomotive and crew availability.',
    'Live yard occupancy (only the configured yard capacity and wagon records are known).',
    'Approved bookings from other origins competing for the same empty wagons (use the network allocation run for cross-booking allocation).',
  ];
  const optimisation = {
    method: 'rule-based selection (see assumptions)',
    optimalityClaimed: false,
    note: 'No solver objective or solve status applies to this assessment, so no optimality is claimed.',
  };

  const base = {
    bookingId: String(booking._id),
    bookingRef: booking.bookingRef,
    status: booking.status,
    origin: origin || booking.sourceStation,
    destination: destination || booking.destinationStation,
    quantity: booking.quantity,
    unit: booking.unit || 'tonnes',
    dispatchDate: dispatchDate ? iso(dispatchDate) : null,
    dispatchDatePassed: dispatchPassed,
    requiredDeliveryDate: requiredBy ? iso(requiredBy) : null,
    computedAt: iso(now),
    network,
    missingData,
    assumptions,
    notModelled,
    optimisation,
  };

  if (!origin || !destination) {
    return {
      ...base,
      plannable: false,
      reason: `${!origin ? booking.sourceStation : booking.destinationStation} is not a station on the AFIS network graph, so positioning and transit cannot be computed.`,
    };
  }

  const requirement = await estimateWagonRequirement(booking.commodityType, booking.quantity, booking.unit);
  if (!requirement.options.length) {
    return { ...base, plannable: false, reason: requirement.notes[0] || 'Wagon requirement could not be computed.' };
  }

  const distance = distanceFinder(graph);
  const transitKm = distance(origin, destination);
  const transitHours = transitKm === null ? null : transitKm / PLANNING_SPEED_KMPH;

  // ── Supply: every wagon of a compatible type ───────────────────────────────
  const types = requirement.options.map((o) => o.wagonType);
  const wagons = await Wagon.find({ wagonType: { $in: types } })
    .select('wagonNumber wagonType capacity status currentLocation currentStation nextMaintenanceDue updatedAt')
    .lean();
  const ownAssigned = new Set((booking.assignedWagons || []).map((id) => String(id)));
  const busyIds = wagons.filter((w) => w.status !== 'available' && !ownAssigned.has(String(w._id))).map((w) => w._id);

  // Predicted releases: wagons on another booking with an ETA, or on a rake with an arrival time.
  const releases = new Map<string, { at: string; from: Date; evidence: string }>();
  if (busyIds.length) {
    const carrying = await FreightRequest.find({
      _id: { $ne: booking._id },
      status: { $in: ['approved', 'in-transit'] },
      assignedWagons: { $in: busyIds },
      estimatedDelivery: { $ne: null },
    })
      .select('bookingRef destinationStation estimatedDelivery assignedWagons')
      .lean();
    for (const b of carrying) {
      const at = canonical(b.destinationStation);
      if (!at || !b.estimatedDelivery) continue;
      const eta = new Date(b.estimatedDelivery);
      const overdue = eta.getTime() < now.getTime();
      for (const id of b.assignedWagons || []) {
        releases.set(String(id), {
          at,
          from: overdue ? now : eta,
          evidence: `Estimated delivery of booking ${b.bookingRef || b._id} at ${at}${overdue ? ' (ETA has passed; release overdue)' : ''}`,
        });
      }
    }
    const rakes = await Rake.find({ wagons: { $in: busyIds }, arrivalTime: { $ne: null }, route: { $ne: null } })
      .populate('route', 'destination')
      .select('rakeNumber wagons arrivalTime route')
      .lean();
    for (const r of rakes as any[]) {
      const at = canonical(r.route?.destination);
      if (!at || !r.arrivalTime) continue;
      const arrival = new Date(r.arrivalTime);
      for (const id of r.wagons || []) {
        if (releases.has(String(id))) continue; // a booking ETA is the more specific evidence
        releases.set(String(id), {
          at,
          from: arrival.getTime() < now.getTime() ? now : arrival,
          evidence: `Arrival time of rake ${r.rakeNumber} at ${at}`,
        });
      }
    }
  }

  const candidatesByType = new Map<string, SupplyCandidate[]>();
  const excludedByType = new Map<string, Map<string, number>>();
  const exclude = (type: string, reason: string) => {
    const m = excludedByType.get(type) || new Map<string, number>();
    m.set(reason, (m.get(reason) || 0) + 1);
    excludedByType.set(type, m);
  };

  for (const w of wagons) {
    const id = String(w._id);
    let emptyAt: string | null;
    let emptyFrom: Date;
    let basis: SupplyBasis;
    let evidence: string;
    if (ownAssigned.has(id)) {
      emptyAt = canonical(w.currentStation || w.currentLocation);
      emptyFrom = now;
      basis = 'confirmed';
      evidence = 'Already assigned to this booking';
    } else if (w.status === 'available') {
      emptyAt = canonical(w.currentStation || w.currentLocation);
      emptyFrom = now;
      basis = 'confirmed';
      evidence = `Recorded as available at ${w.currentStation || w.currentLocation}`;
    } else {
      const release = releases.get(id);
      if (!release) {
        exclude(w.wagonType, w.status === 'maintenance'
          ? 'in maintenance; end date not recorded'
          : `${w.status}; release time and place not recorded`);
        continue;
      }
      emptyAt = release.at;
      emptyFrom = release.from;
      basis = 'predicted';
      evidence = release.evidence;
    }
    if (!emptyAt) {
      exclude(w.wagonType, 'location not on the AFIS network graph');
      continue;
    }
    const km = distance(emptyAt, origin);
    if (km === null) {
      exclude(w.wagonType, 'no network path to the origin');
      continue;
    }
    const arrives = new Date(emptyFrom.getTime() + (km / PLANNING_SPEED_KMPH) * HOUR_MS);
    if (w.nextMaintenanceDue && transitHours !== null) {
      const tripEnds = Math.max(arrives.getTime(), coverageCutoff.getTime()) + transitHours * HOUR_MS;
      if (new Date(w.nextMaintenanceDue).getTime() <= tripEnds) {
        exclude(w.wagonType, 'maintenance due before the trip would end');
        continue;
      }
    }
    const list = candidatesByType.get(w.wagonType) || [];
    list.push({
      wagonId: id,
      wagonNumber: w.wagonNumber,
      wagonType: w.wagonType,
      capacityTonnes: w.capacity,
      basis,
      emptyAt,
      emptyFrom: iso(emptyFrom),
      positioningKm: km,
      arrivesAtOrigin: iso(arrives),
      evidence,
    });
    candidatesByType.set(w.wagonType, list);
  }

  // ── Earlier commitments at the same origin (served first) ──────────────────
  const earlier = await FreightRequest.find({
    _id: { $ne: booking._id },
    status: 'approved',
    preferredDate: { $lte: coverageCutoff },
    $or: [{ assignedWagons: { $exists: false } }, { assignedWagons: { $size: 0 } }],
  })
    .select('bookingRef sourceStation preferredDate commodityType quantity unit wagonRequirement')
    .sort({ preferredDate: 1, createdAt: 1 })
    .lean();
  const commitments: { bookingRef?: string; dispatchDate: string; wagonType: string; wagons: number; basis: string }[] = [];
  for (const b of earlier) {
    if (canonical(b.sourceStation) !== origin) continue;
    let need = (b.wagonRequirement as any)?.recommended as { wagonType: string; wagonsRequired: number } | undefined;
    let basis = 'wagon requirement recorded at booking time';
    if (!need?.wagonType) {
      need = (await estimateWagonRequirement(b.commodityType, b.quantity, b.unit)).recommended || undefined;
      basis = 'wagon requirement estimated now (none recorded at booking time)';
    }
    if (!need?.wagonType || !types.includes(need.wagonType as any)) continue;
    commitments.push({ bookingRef: b.bookingRef, dispatchDate: iso(new Date(b.preferredDate)), wagonType: need.wagonType, wagons: need.wagonsRequired, basis });
  }
  const undated = await FreightRequest.find({
    _id: { $ne: booking._id },
    status: 'approved',
    preferredDate: null,
    $or: [{ assignedWagons: { $exists: false } }, { assignedWagons: { $size: 0 } }],
  }).select('sourceStation').lean();
  const undatedAtOrigin = undated.filter((b) => canonical(b.sourceStation) === origin).length;
  if (undatedAtOrigin) {
    missingData.push(`${undatedAtOrigin} approved booking(s) from ${origin} have no dispatch date and no wagons assigned; they cannot be ordered and are not netted out.`);
  }

  // ── Coverage per compatible wagon type ─────────────────────────────────────
  const selections = new Map<string, SupplyCandidate[]>();
  const coverage: OptionCoverage[] = requirement.options.map((option) => {
    const all = (candidatesByType.get(option.wagonType) || []).sort(
      (a, b) =>
        Number(b.evidence === 'Already assigned to this booking') - Number(a.evidence === 'Already assigned to this booking') ||
        Date.parse(a.arrivesAtOrigin) - Date.parse(b.arrivesAtOrigin) ||
        a.positioningKm - b.positioningKm
    );
    const held = commitments.filter((c) => c.wagonType === option.wagonType).reduce((s, c) => s + c.wagons, 0);
    // Wagons already assigned to this booking are never handed to an earlier booking.
    const own = all.filter((c) => c.evidence === 'Already assigned to this booking');
    const pool = all.filter((c) => c.evidence !== 'Already assigned to this booking').slice(held);
    const heldForEarlierBookings = Math.min(held, all.length - own.length);
    const selected = [...own, ...pool].slice(0, option.wagonsRequired);
    selections.set(option.wagonType, selected);

    const onTime = selected.filter((c) => Date.parse(c.arrivesAtOrigin) <= coverageCutoff.getTime());
    const confirmedOnTime = onTime.filter((c) => c.basis === 'confirmed').length;
    const predictedOnTime = onTime.length - confirmedOnTime;
    const fleetShortfall = Math.max(0, option.wagonsRequired - selected.length);
    const complete = fleetShortfall === 0 ? new Date(Math.max(coverageCutoff.getTime(), ...selected.map((c) => Date.parse(c.arrivesAtOrigin)))) : null;
    const moves = selected.filter((c) => c.positioningKm > 0);
    const shortageAtDispatch = option.wagonsRequired - onTime.length;
    const status: OptionCoverage['status'] =
      fleetShortfall > 0 ? 'cannot-cover'
      : shortageAtDispatch > 0 ? 'short-on-date'
      : predictedOnTime > 0 ? 'covered-with-predictions'
      : 'covered-confirmed';
    return {
      wagonType: option.wagonType,
      payloadTonnes: option.payloadTonnes,
      payloadSource: option.payloadSource,
      wagonsRequired: option.wagonsRequired,
      confirmedAtOrigin: all.filter((c) => c.basis === 'confirmed' && c.positioningKm === 0).length,
      heldForEarlierBookings,
      coveredByDispatch: { confirmed: confirmedOnTime, predicted: predictedOnTime },
      shortageAtDispatch,
      fleetShortfall,
      earliestCompleteRake: complete ? iso(complete) : null,
      waitingDays: complete ? round1(Math.max(0, complete.getTime() - coverageCutoff.getTime()) / DAY_MS) : null,
      positioningMoves: moves.length,
      positioningKm: round1(moves.reduce((s, c) => s + c.positioningKm, 0)),
      status,
      excluded: [...(excludedByType.get(option.wagonType) || new Map()).entries()].map(([reason, count]) => ({ reason, count })),
      wagons: selected,
    };
  });

  const primary = [...coverage].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      a.shortageAtDispatch - b.shortageAtDispatch ||
      (a.waitingDays ?? Infinity) - (b.waitingDays ?? Infinity) ||
      a.positioningKm - b.positioningKm ||
      a.wagonsRequired - b.wagonsRequired
  )[0];
  const rakeWagons = selections.get(primary.wagonType) || [];

  // ── Delivery estimate ──────────────────────────────────────────────────────
  // Formation/shunting/inspection and loading follow the last wagon's arrival. A duration that is
  // not configured is unknown, not zero: the ETA is then only the earliest possible arrival.
  const prep = preparationHours();
  const lastArrival = rakeWagons.reduce((m, c) => Math.max(m, Date.parse(c.arrivesAtOrigin)), 0);
  const plannedDispatch = primary.earliestCompleteRake
    ? new Date(Math.max((lastArrival || Date.parse(primary.earliestCompleteRake)) + prep.knownHours * HOUR_MS, coverageCutoff.getTime()))
    : coverageCutoff;
  const delivery = await deliveryEstimate(origin, destination, transitKm, transitHours, plannedDispatch, requiredBy, distance, prep.unknown, network.phrase);

  // ── Routes ─────────────────────────────────────────────────────────────────
  const paths = await getKShortestPaths(origin, destination, 3, { graph });
  const shortestKm = round1(paths[0]?.totalDistance ?? 0);
  const routes = paths.map((p) => ({
    stations: p.path.map((n) => n.station),
    distanceKm: round1(p.totalDistance),
    transitHours: round1(p.totalDistance / PLANNING_SPEED_KMPH),
    extraKmVsShortest: round1(round1(p.totalDistance) - shortestKm),
  }));

  // ── Yard check (configured capacity vs. wagon records; not live occupancy) ─
  const yardCapacity = YARD_CAPACITY.get(origin);
  let yard: { configuredCapacity: number; wagonsRecordedAtOrigin: number; incomingForThisRake: number; status: 'ok' | 'warning'; source: string } | null = null;
  if (yardCapacity && Number.isFinite(yardCapacity)) {
    const locations = await Wagon.aggregate([{ $group: { _id: { $ifNull: ['$currentStation', '$currentLocation'] }, n: { $sum: 1 } } }]);
    const atOrigin = locations.filter((l) => canonical(l._id) === origin).reduce((s, l) => s + l.n, 0);
    const incoming = rakeWagons.filter((c) => c.positioningKm > 0).length;
    yard = {
      configuredCapacity: yardCapacity,
      wagonsRecordedAtOrigin: atOrigin,
      incomingForThisRake: incoming,
      status: atOrigin + incoming > yardCapacity ? 'warning' : 'ok',
      source: 'Configured yard capacity in AFIS hubs.json (provenance not documented); occupancy is the count of wagon records at the station, not live yard data.',
    };
  }

  const lastWagonUpdate = wagons.reduce<Date | null>((latest, w: any) => (w.updatedAt && (!latest || w.updatedAt > latest) ? new Date(w.updatedAt) : latest), null);

  return {
    ...base,
    plannable: true,
    requirementNotes: requirement.notes,
    options: coverage,
    primaryWagonType: primary.wagonType,
    rakeCandidate: {
      wagonType: primary.wagonType,
      wagons: rakeWagons,
      totalCapacityTonnes: rakeWagons.reduce((s, c) => s + (c.capacityTonnes || 0), 0),
    },
    commitments,
    delivery,
    routes,
    yard,
    recommendation: recommend(primary, delivery, booking.quantity, booking.unit, coverageCutoff, Boolean(dispatchDate)),
    dataTimestamps: { wagons: lastWagonUpdate ? iso(lastWagonUpdate) : null },
  };
}

/** Configured pre-departure durations; the steps without one are listed as unknown. */
export function preparationHours() {
  const unknown: string[] = [];
  if (env.PLANNING_RAKE_FORMATION_HOURS === undefined) unknown.push('rake formation, shunting and inspection');
  if (env.PLANNING_LOADING_HOURS === undefined) unknown.push('loading');
  return { knownHours: (env.PLANNING_RAKE_FORMATION_HOURS ?? 0) + (env.PLANNING_LOADING_HOURS ?? 0), unknown };
}

/** ETA at the planning speed, with the spread of past dispatch→delivery records when there are enough. */
async function deliveryEstimate(
  origin: string,
  destination: string,
  km: number | null,
  hours: number | null,
  plannedDispatch: Date,
  requiredBy: Date | null,
  distance: (a: string, b: string) => number | null,
  unknownSteps: string[] = [],
  networkPhrase = 'the AFIS network graph'
) {
  if (km === null || hours === null) {
    return { routeFound: false, status: 'unknown' as const, note: `No path between ${origin} and ${destination} on ${networkPhrase}.` };
  }
  const etaIsLowerBound = unknownSteps.length > 0;
  const eta = new Date(plannedDispatch.getTime() + hours * HOUR_MS);

  // Observed transits: dispatch event → recorded delivery, on any corridor, converted to speeds.
  const past = await FreightRequest.find({
    status: { $in: ['delivered', 'closed'] },
    'deliveryRecord.deliveredAt': { $ne: null },
    'trackingEvents.event': 'Consignment dispatched in-transit',
  })
    .select('sourceStation destinationStation trackingEvents deliveryRecord')
    .sort({ 'deliveryRecord.deliveredAt': -1 })
    .limit(200)
    .lean();
  const speeds: number[] = [];
  for (const b of past) {
    const dispatched = (b.trackingEvents || []).find((e: any) => e.event === 'Consignment dispatched in-transit');
    const from = canonical(b.sourceStation);
    const to = canonical(b.destinationStation);
    if (!dispatched || !from || !to || !b.deliveryRecord?.deliveredAt) continue;
    const pastKm = distance(from, to);
    const pastHours = (new Date(b.deliveryRecord.deliveredAt).getTime() - new Date(dispatched.timestamp).getTime()) / HOUR_MS;
    if (!pastKm || pastHours <= 0) continue;
    const speed = pastKm / pastHours;
    if (speed >= PLAUSIBLE_SPEED_KMPH.min && speed <= PLAUSIBLE_SPEED_KMPH.max) speeds.push(speed);
  }
  speeds.sort((a, b) => a - b);
  const observed =
    speeds.length >= MIN_TRANSIT_SAMPLES
      ? {
          samples: speeds.length,
          speedKmph: { slowest: round1(speeds[0]), median: round1(speeds[Math.floor(speeds.length / 2)]), fastest: round1(speeds[speeds.length - 1]) },
          earliestEta: iso(new Date(plannedDispatch.getTime() + (km / speeds[speeds.length - 1]) * HOUR_MS)),
          latestEta: iso(new Date(plannedDispatch.getTime() + (km / speeds[0]) * HOUR_MS)),
          basis: 'Recorded dispatch event to recorded delivery on past bookings (operator-entered).',
        }
      : null;
  const uncertainty = [
    etaIsLowerBound
      ? `Earliest possible arrival only: ${unknownSteps.join(' and ')} ha${unknownSteps.length > 1 ? 've' : 's'} no recorded duration, so there is no upper bound.`
      : null,
    observed
      ? `Past transits ran at ${observed.speedKmph.slowest}-${observed.speedKmph.fastest} km/h (${observed.samples} bookings); the range above applies those speeds to this route.`
      : `Only ${speeds.length} usable past transit(s) recorded (at least ${MIN_TRANSIT_SAMPLES} needed), so no range is given; the ETA rests on the ${PLANNING_SPEED_KMPH} km/h assumption alone and actual transit may differ substantially.`,
  ].filter(Boolean).join(' ');

  let status: 'on-time' | 'tight' | 'late' | 'unknown' = 'unknown';
  let marginDays: number | null = null;
  if (requiredBy) {
    marginDays = round1((requiredBy.getTime() - eta.getTime()) / DAY_MS);
    // A lower-bound ETA can prove lateness, never punctuality.
    status = marginDays < 0 ? 'late' : etaIsLowerBound ? 'unknown' : marginDays >= 1 ? 'on-time' : 'tight';
  }
  return {
    routeFound: true,
    distanceKm: km,
    transitHours: round1(hours),
    plannedDispatch: iso(plannedDispatch),
    eta: iso(eta),
    etaIsLowerBound,
    excludedSteps: unknownSteps,
    marginDays,
    status,
    latestEtaMissesRequiredDate: observed && requiredBy ? Date.parse(observed.latestEta) > requiredBy.getTime() : null,
    observed,
    uncertainty,
  };
}

function recommend(
  primary: OptionCoverage,
  delivery: Awaited<ReturnType<typeof deliveryEstimate>>,
  quantity: number,
  unit: string | undefined,
  dispatchDate: Date,
  hasDispatchDate: boolean
) {
  const reasons: string[] = [];
  const day = (s: string) => s.slice(0, 10);
  const onDate = hasDispatchDate ? 'on the requested date' : 'now (no dispatch date recorded)';
  const moves = primary.positioningMoves
    ? `${primary.positioningMoves} empty wagon(s) to position (${primary.positioningKm} km in total)`
    : 'no positioning moves';
  let action: string;
  let summary: string;
  switch (primary.status) {
    case 'covered-confirmed':
      action = 'plan-ready';
      summary = `${primary.wagonsRequired} × ${primary.wagonType} can be formed from wagons recorded as available, with ${moves}.`;
      break;
    case 'covered-with-predictions':
      action = 'plan-depends-on-predictions';
      summary = `${primary.wagonsRequired} × ${primary.wagonType} is covered only if ${primary.coveredByDispatch.predicted} predicted release(s) happen on time.`;
      reasons.push('Confirm the predicted releases with the controlling division before committing.');
      break;
    case 'short-on-date': {
      action = 'offer-later-dispatch-or-partial';
      const coverable = primary.coveredByDispatch.confirmed + primary.coveredByDispatch.predicted;
      const partial = Math.min(quantity, Math.floor(coverable * primary.payloadTonnes));
      summary = `Short by ${primary.shortageAtDispatch} × ${primary.wagonType} ${hasDispatchDate ? `on ${day(dispatchDate.toISOString())}` : onDate}. The rake could be complete on ${day(primary.earliestCompleteRake!)} (${primary.waitingDays} day(s) later).`;
      if (partial > 0 && (!unit || unit === 'tonnes')) reasons.push(`A partial offer of about ${partial} t could be met ${onDate}.`);
      reasons.push(`A revised dispatch date of ${day(primary.earliestCompleteRake!)} or later would cover the full quantity.`);
      break;
    }
    default:
      action = 'cannot-cover-from-recorded-fleet';
      summary = `The recorded fleet has ${primary.wagonsRequired - primary.fleetShortfall} of the ${primary.wagonsRequired} × ${primary.wagonType} needed after exclusions.`;
      reasons.push('Offer a partial quantity or check wagons whose release time is not recorded.');
  }
  if (delivery.status === 'late') reasons.push(`Estimated arrival is ${Math.abs(delivery.marginDays!)} day(s) after the required delivery date.`);
  if (delivery.status === 'tight') reasons.push('Estimated arrival leaves less than one day of margin before the required delivery date.');
  if ('latestEtaMissesRequiredDate' in delivery && delivery.latestEtaMissesRequiredDate) reasons.push('At the slowest observed past transit speed, delivery would miss the required date.');
  return { action, summary, reasons, basis: 'Rule-based summary of the figures above; not a model prediction and not an optimised plan.' };
}
