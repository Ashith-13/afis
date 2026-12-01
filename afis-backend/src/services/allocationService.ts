/**
 * Wagon allocation workspace for operators.
 *
 * Built only on existing AFIS sources: wagon records (operator-entered or imported; not FOIS),
 * freight requests, the per-booking planning assessment (bookingPlanService), the decision
 * engine's readiness timeline (decisionRecommendationService), the commodity compatibility table,
 * the AFIS network graph and OR-Tools runs (OptimizationRun). It adds per-demand allocation
 * proposals (draft → approved/rejected, stored as OptimizationRun scope "demand") and operational
 * follow-up tasks. Nothing here invents live positions, confirmations or confidence figures.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import Wagon, { WagonStatus } from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import OptimizationRun from '../models/OptimizationRun';
import OperationalTask, { TASK_TRANSITIONS, TASK_TYPES, TaskStatus, TaskType } from '../models/OperationalTask';
import env from '../config/env';
import { loadPlanningNetwork } from './planningNetwork';
import { ALLOCATION_DEMAND_FILTER } from './operatorQueueService';
import { canonicalStation, distanceFinder, PlanError, STATION_ZONE } from './bookingPlanService';
import { buildTimeline, getDecisionRecommendation } from './decisionRecommendationService';
import { estimateWagonRequirement, toTonnes } from './wagonRequirementService';
import { COMMODITY_WAGON_MATRIX, isWagonCompatibleWithCommodity, normalizeCommodity } from './fleetCompatibilityService';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A recorded maintenance due date within this many days is "due soon". */
export const FITNESS_DUE_SOON_DAYS = 7;
/** Available wagons whose record has not changed for this long are reported as possibly idle. */
export const IDLE_HOURS = 72;
const MAX_WAGONS_LISTED = 300;
const VERIFICATION_NOTE = 'Operator-entered or imported AFIS record; not FOIS/RMS-verified.';
/** Statuses in which a booking can still receive an allocation decision. */
export const ALLOCATABLE_STATUSES = ['pending', 'deferred', 'awaiting-resources'] as const;

export class AllocationError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
  }
}

// ─── Wagon eligibility ───────────────────────────────────────────────────────

export type Fitness = 'fit' | 'due-soon' | 'overdue' | 'unknown';
export const FITNESS_VALUES: readonly Fitness[] = ['fit', 'due-soon', 'overdue', 'unknown'];

/** Fitness from the recorded maintenance due date; no date recorded means unknown, not fit. */
export function fitnessOf(nextMaintenanceDue: Date | string | null | undefined, now: Date): Fitness {
  if (!nextMaintenanceDue) return 'unknown';
  const due = new Date(nextMaintenanceDue).getTime();
  if (due < now.getTime()) return 'overdue';
  if (due < now.getTime() + FITNESS_DUE_SOON_DAYS * DAY_MS) return 'due-soon';
  return 'fit';
}

/**
 * Whether a wagon record can be allocated now, with the reasons when it cannot:
 * recorded as available, not marshalled in a rake, on the AFIS network, maintenance not overdue,
 * and a positive recorded capacity.
 */
export function eligibilityOf(w: any, now: Date): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (w.status !== 'available') reasons.push(`status ${w.status}`);
  if (w.assignedRake) reasons.push('marshalled in a rake');
  if (!canonicalStation(w.currentStation || w.currentLocation)) reasons.push('location not on the AFIS network graph');
  if (fitnessOf(w.nextMaintenanceDue, now) === 'overdue') reasons.push('maintenance overdue');
  if (!w.capacity || w.capacity <= 0) reasons.push('no valid capacity recorded');
  return { eligible: reasons.length === 0, reasons };
}

const WAGON_FIELDS = 'wagonNumber wagonType capacity status currentLocation currentStation assignedRake nextMaintenanceDue updatedAt';

function latest(dates: (Date | undefined)[]): string | null {
  const t = dates.reduce<number>((m, d) => (d ? Math.max(m, new Date(d).getTime()) : m), 0);
  return t ? new Date(t).toISOString() : null;
}

// ─── Overview ────────────────────────────────────────────────────────────────

export async function getAllocationOverview(now: Date = new Date()) {
  const wagons = await Wagon.find().select(WAGON_FIELDS).lean();
  const count = (s: WagonStatus) => wagons.filter((w) => w.status === s).length;
  const eligible = wagons.filter((w) => eligibilityOf(w, now).eligible).length;
  const demands = await FreightRequest.find(ALLOCATION_DEMAND_FILTER).select('quantity unit status').lean();
  const inTonnes = demands.map((d) => toTonnes(d.quantity, d.unit)).filter((t): t is number => t !== null);
  return {
    computedAt: now.toISOString(),
    wagonRecordsUpdatedAt: latest(wagons.map((w: any) => w.updatedAt)),
    source: VERIFICATION_NOTE,
    metrics: {
      totalEmptyWagons: { value: count('available'), definition: 'Wagon records with status "available" (empty and not assigned).' },
      eligibleForAllocation: { value: eligible, definition: 'Available, not in a rake, on the AFIS network graph, maintenance not overdue, capacity recorded.' },
      underInspection: { value: count('maintenance'), definition: 'Wagon records with status "maintenance" (inspection or repair). AFIS has no separate inspection status.' },
      committedOrUnavailable: { value: count('assigned') + count('in-transit'), definition: 'Wagon records with status "assigned" or "in-transit".' },
      openDemands: { value: demands.length, definition: 'Requests awaiting review, deferred, waiting for wagons with consent, or approved without wagons.' },
      tonnesAwaitingAllocation: {
        value: Math.round(inTonnes.reduce((s, t) => s + t, 0)),
        definition: 'Sum of the open demands recorded in tonnes.',
        excludedNonTonneDemands: demands.length - inTonnes.length,
      },
    },
  };
}

// ─── Wagon list and filters ──────────────────────────────────────────────────

export const WAGON_STATUS_FILTERS = ['available', 'assigned', 'maintenance', 'in-transit', 'eligible'] as const;

export interface WagonFilters {
  type?: string;
  commodity?: string;
  zone?: string;
  station?: string;
  status?: (typeof WAGON_STATUS_FILTERS)[number];
  fitness?: Fitness;
}

export async function listAllocationWagons(filters: WagonFilters, now: Date = new Date()) {
  const query: Record<string, unknown> = {};
  if (filters.type) query.wagonType = filters.type;
  if (filters.status && filters.status !== 'eligible') query.status = filters.status;
  let compatibleTypes: string[] | null = null;
  if (filters.commodity) {
    compatibleTypes = COMMODITY_WAGON_MATRIX[normalizeCommodity(filters.commodity)] || COMMODITY_WAGON_MATRIX.Other;
    query.wagonType = filters.type
      ? (compatibleTypes.includes(filters.type) ? filters.type : '__none__')
      : { $in: compatibleTypes };
  }
  const records = await Wagon.find(query).select(WAGON_FIELDS).sort({ wagonNumber: 1 }).lean();

  const rows = records.map((w: any) => {
    const station = canonicalStation(w.currentStation || w.currentLocation);
    const { eligible, reasons } = eligibilityOf(w, now);
    return {
      id: String(w._id),
      wagonNumber: w.wagonNumber,
      wagonType: w.wagonType,
      capacityTonnes: w.capacity,
      status: w.status as WagonStatus,
      recordedLocation: w.currentStation || w.currentLocation,
      station,
      zone: station ? STATION_ZONE.get(station) || null : null,
      fitness: fitnessOf(w.nextMaintenanceDue, now),
      nextMaintenanceDue: w.nextMaintenanceDue ? new Date(w.nextMaintenanceDue).toISOString() : null,
      eligible,
      ineligibleReasons: reasons,
      recordedAt: w.updatedAt ? new Date(w.updatedAt).toISOString() : null,
    };
  }).filter((r) =>
    (!filters.zone || r.zone === filters.zone)
    && (!filters.station || r.station === filters.station)
    && (!filters.fitness || r.fitness === filters.fitness)
    && (filters.status !== 'eligible' || r.eligible));

  const byStation = new Map<string, {
    station: string; zone: string | null; onNetwork: boolean; total: number; eligible: number; maintenance: number; committed: number;
    /** Recorded as available but not eligible (in a rake, maintenance overdue, no capacity). */
    other: number;
    lastRecordedAt: string | null;
  }>();
  for (const r of rows) {
    const key = r.station || r.recordedLocation || 'Unknown';
    const s = byStation.get(key) || { station: key, zone: r.zone, onNetwork: Boolean(r.station), total: 0, eligible: 0, maintenance: 0, committed: 0, other: 0, lastRecordedAt: null };
    s.total += 1;
    if (r.eligible) s.eligible += 1;
    else if (r.status === 'maintenance') s.maintenance += 1;
    else if (r.status === 'assigned' || r.status === 'in-transit') s.committed += 1;
    else s.other += 1;
    if (r.recordedAt && (!s.lastRecordedAt || r.recordedAt > s.lastRecordedAt)) s.lastRecordedAt = r.recordedAt;
    byStation.set(key, s);
  }
  return {
    computedAt: now.toISOString(),
    filters,
    compatibleTypes,
    total: rows.length,
    truncated: rows.length > MAX_WAGONS_LISTED,
    wagons: rows.slice(0, MAX_WAGONS_LISTED),
    byStation: [...byStation.values()].sort((a, b) => b.total - a.total || a.station.localeCompare(b.station)),
    facets: {
      types: [...new Set(records.map((w: any) => w.wagonType))].sort(),
      zones: [...new Set([...STATION_ZONE.values()].filter(Boolean))].sort(),
      stations: [...STATION_ZONE.keys()].sort(),
      commodities: Object.keys(COMMODITY_WAGON_MATRIX),
      statuses: WAGON_STATUS_FILTERS,
      fitness: FITNESS_VALUES,
    },
    recordedPositionsNote: 'Recorded locations from AFIS wagon records, not live tracking.',
    verification: VERIFICATION_NOTE,
  };
}

// ─── Insights ────────────────────────────────────────────────────────────────

export interface Insight {
  id: string;
  kind: 'idle' | 'fulfil' | 'positioning' | 'empty-movement' | 'inspection' | 'constraint';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
  basis: string;
  links: ({ label: string; type: 'wagons'; filter: WagonFilters } | { label: string; type: 'demand'; bookingId: string; bookingRef?: string })[];
  task?: { type: TaskType; title: string; detail: string; station?: string; wagonNumbers?: string[]; freightRequestId?: string; bookingRef?: string; dedupeKey: string };
}

const MAX_DEMAND_INSIGHTS = 30;

export async function getAllocationInsights(now: Date = new Date()): Promise<{ computedAt: string; insights: Insight[] }> {
  const insights: Insight[] = [];
  const wagons = await Wagon.find().select(WAGON_FIELDS).lean();
  const eligibleWagons = wagons.filter((w) => eligibilityOf(w, now).eligible);

  // 1. Data the operator should know is missing.
  if (wagons.length && !wagons.some((w: any) => w.updatedAt)) {
    insights.push({
      id: 'constraint:wagon-timestamps',
      kind: 'constraint',
      severity: 'warning',
      title: 'Wagon records carry no update time',
      detail: `None of the ${wagons.length} wagon records has an update time, so idle time and location freshness cannot be determined.`,
      basis: 'Wagon records (updatedAt missing on every record).',
      links: [{ label: 'View wagons', type: 'wagons', filter: {} }],
      task: { type: 'missing-data', title: 'Record wagon location update times', detail: 'Re-import or update wagon records so each carries the time its location was recorded.', dedupeKey: 'insight:wagon-timestamps' },
    });
  }
  const network = await loadPlanningNetwork();
  if (!network.summary.storedEdges) {
    insights.push({
      id: 'constraint:no-network',
      kind: 'constraint',
      severity: 'warning',
      title: 'OR-Tools allocation cannot run: no rail network recorded',
      detail: 'No active rail edges are stored, so the network-wide OR-Tools run returns NO_NETWORK. Per-request planning still uses the AFIS network graph (hubs.json).',
      basis: 'RailEdge collection is empty.',
      links: [],
      task: { type: 'missing-data', title: 'Load the rail network for allocation runs', detail: 'Run the network ingestion (dev-local.js --ingest-network or npm run ingest:network) on this database.', dedupeKey: 'insight:no-network' },
    });
  }
  if (env.PLANNING_RAKE_FORMATION_HOURS === undefined || env.PLANNING_LOADING_HOURS === undefined) {
    insights.push({
      id: 'constraint:durations',
      kind: 'constraint',
      severity: 'info',
      title: 'Formation and loading durations are not configured',
      detail: 'Dispatch and delivery dates are lower bounds ("not before") until PLANNING_RAKE_FORMATION_HOURS and PLANNING_LOADING_HOURS are recorded.',
      basis: 'Environment configuration.',
      links: [],
      task: { type: 'missing-data', title: 'Record rake formation and loading durations', detail: 'Agree measured formation/shunting/inspection and loading durations with the division and configure them.', dedupeKey: 'insight:durations' },
    });
  }

  // 2. Inspection and fitness.
  const inMaintenance = wagons.filter((w) => w.status === 'maintenance');
  if (inMaintenance.length) {
    insights.push({
      id: 'inspection:maintenance',
      kind: 'inspection',
      severity: 'info',
      title: `${inMaintenance.length} wagons in maintenance or inspection`,
      detail: 'Their release date is not recorded in AFIS, so they are not counted as future supply.',
      basis: 'Wagon records with status "maintenance".',
      links: [{ label: 'View wagons', type: 'wagons', filter: { status: 'maintenance' } }],
      task: { type: 'fitness-verification', title: `Confirm release dates for ${inMaintenance.length} wagons in maintenance`, detail: 'Obtain the expected fitness/release date for each wagon and update its record.', wagonNumbers: inMaintenance.slice(0, 200).map((w) => w.wagonNumber), dedupeKey: `insight:maintenance:${inMaintenance.length}` },
    });
  }
  const overdueAvailable = wagons.filter((w) => w.status === 'available' && fitnessOf(w.nextMaintenanceDue, now) === 'overdue');
  if (overdueAvailable.length) {
    insights.push({
      id: 'inspection:overdue',
      kind: 'inspection',
      severity: 'warning',
      title: `${overdueAvailable.length} available wagons are past their maintenance due date`,
      detail: 'They are excluded from allocation until their fitness is verified.',
      basis: 'nextMaintenanceDue earlier than now on available wagon records.',
      links: [{ label: 'View wagons', type: 'wagons', filter: { status: 'available', fitness: 'overdue' } }],
      task: { type: 'fitness-verification', title: `Verify fitness of ${overdueAvailable.length} overdue wagons`, detail: 'Inspect or update the maintenance records of these wagons.', wagonNumbers: overdueAvailable.slice(0, 200).map((w) => w.wagonNumber), dedupeKey: `insight:overdue:${overdueAvailable.length}` },
    });
  }

  // 3. Idle eligible wagons (only when records carry update times).
  const idleBefore = now.getTime() - IDLE_HOURS * HOUR_MS;
  const idle = eligibleWagons.filter((w: any) => w.updatedAt && new Date(w.updatedAt).getTime() < idleBefore);
  const idleByStation = new Map<string, any[]>();
  for (const w of idle) {
    const s = canonicalStation(w.currentStation || w.currentLocation)!;
    idleByStation.set(s, [...(idleByStation.get(s) || []), w]);
  }
  for (const [station, list] of [...idleByStation.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3)) {
    insights.push({
      id: `idle:${station}`,
      kind: 'idle',
      severity: 'info',
      title: `${list.length} eligible wagons at ${station} unchanged for over ${IDLE_HOURS} h`,
      detail: `Recorded as available with no record update for more than ${IDLE_HOURS} hours; they may be idle.`,
      basis: `Wagon records: status available, updatedAt older than ${IDLE_HOURS} h.`,
      links: [{ label: 'View wagons', type: 'wagons', filter: { station, status: 'eligible' } }],
    });
  }

  // 4. Demands: compatible stock at the origin, or the nearest recorded surplus.
  const demands = await FreightRequest.find(ALLOCATION_DEMAND_FILTER)
    .select('bookingRef commodityType quantity unit sourceStation priority status preferredDate')
    .sort({ preferredDate: 1, createdAt: 1 })
    .limit(MAX_DEMAND_INSIGHTS)
    .lean();
  const distance = distanceFinder(network.graph);
  const on = network.summary.phrase;
  const eligibleByStationType = new Map<string, number>();
  for (const w of eligibleWagons) {
    const key = `${canonicalStation(w.currentStation || w.currentLocation)}|${w.wagonType}`;
    eligibleByStationType.set(key, (eligibleByStationType.get(key) || 0) + 1);
  }
  const stationsWith = (type: string) => [...eligibleByStationType.entries()]
    .filter(([k]) => k.endsWith(`|${type}`)).map(([k, n]) => ({ station: k.split('|')[0], n }));
  let fulfil = 0;
  let positioning = 0;
  for (const d of demands) {
    const origin = canonicalStation(d.sourceStation);
    if (!origin) continue;
    const requirement = await estimateWagonRequirement(d.commodityType, d.quantity, d.unit);
    const need = requirement.recommended;
    if (!need) continue;
    const atOrigin = eligibleByStationType.get(`${origin}|${need.wagonType}`) || 0;
    const ref = d.bookingRef || String(d._id).slice(-6).toUpperCase();
    if (atOrigin >= need.wagonsRequired && fulfil < 3) {
      fulfil++;
      insights.push({
        id: `fulfil:${d._id}`,
        kind: 'fulfil',
        severity: 'info',
        title: `${ref} can be covered from wagons recorded at ${origin}`,
        detail: `${atOrigin} eligible ${need.wagonType} recorded at the origin; ${need.wagonsRequired} needed for ${d.quantity} ${d.unit || 'tonnes'} of ${d.commodityType}.`,
        basis: 'Eligible wagon records at the origin vs the wagon requirement estimate.',
        links: [{ label: 'Open demand', type: 'demand', bookingId: String(d._id), bookingRef: ref }],
      });
    } else if (atOrigin < need.wagonsRequired && positioning < 3) {
      const short = need.wagonsRequired - atOrigin;
      const nearest = stationsWith(need.wagonType)
        .filter((s) => s.station !== origin)
        .map((s) => ({ ...s, km: distance(s.station, origin) }))
        .filter((s): s is { station: string; n: number; km: number } => s.km !== null)
        .sort((a, b) => a.km - b.km)[0];
      if (!nearest) continue;
      positioning++;
      insights.push({
        id: `positioning:${d._id}`,
        kind: 'positioning',
        severity: 'warning',
        title: `${ref} is ${short} ${need.wagonType} short at ${origin}`,
        detail: `Nearest recorded eligible ${need.wagonType}: ${nearest.n} at ${nearest.station}, ${nearest.km} km away on ${on}.`,
        basis: `Eligible wagon records by station; shortest path on ${on}.`,
        links: [
          { label: 'Open demand', type: 'demand', bookingId: String(d._id), bookingRef: ref },
          { label: `View wagons at ${nearest.station}`, type: 'wagons', filter: { station: nearest.station, type: need.wagonType, status: 'eligible' } },
        ],
        task: { type: 'positioning-follow-up', title: `Position ${Math.min(short, nearest.n)} ${need.wagonType} from ${nearest.station} to ${origin} for ${ref}`, detail: `${nearest.km} km of empty movement on ${on}.`, station: nearest.station, freightRequestId: String(d._id), bookingRef: ref, dedupeKey: `insight:positioning:${d._id}:${nearest.station}` },
      });
    }
  }

  // 5. Empty movement: only the solver's own figures from the last network run.
  const lastRun = await OptimizationRun.findOne({ scope: { $ne: 'demand' }, solverStatus: { $in: ['OPTIMAL', 'FEASIBLE'] } }).sort({ createdAt: -1 }).lean();
  const base = (lastRun as any)?.baselineKPIs?.emptyKm;
  const opt = (lastRun as any)?.optimizedKPIs?.emptyKm;
  if (lastRun && typeof base === 'number' && typeof opt === 'number' && base > opt) {
    insights.push({
      id: `empty-movement:${lastRun._id}`,
      kind: 'empty-movement',
      severity: 'info',
      title: `Last OR-Tools run: ${Math.round(base - opt).toLocaleString('en-IN')} empty km less than the greedy baseline`,
      detail: `${Math.round(opt).toLocaleString('en-IN')} km vs ${Math.round(base).toLocaleString('en-IN')} km (${lastRun.solverStatus}, ${new Date(lastRun.createdAt).toISOString().slice(0, 10)}; run ${lastRun.status}).`,
      basis: 'Solver-reported KPIs of the latest network OR-Tools run, for that run\'s inputs only.',
      links: [],
    });
  }
  return { computedAt: now.toISOString(), insights };
}

// ─── Demand analysis ─────────────────────────────────────────────────────────

/** Plain wording for the solver's per-move distance labels (its "verified-local" means 0 km, same station). */
const MOVE_DISTANCE_TEXT: Record<string, string> = {
  'verified-local': 'already recorded at the origin (0 km)',
  'osm-derived': 'distance from OSM-derived rail edges',
  estimated: 'distance from estimated rail edges',
};

function sourceSummary(wagons: any[]) {
  const by = new Map<string, { station: string; wagons: number; km: number }>();
  for (const w of wagons) {
    const s = by.get(w.emptyAt) || { station: w.emptyAt, wagons: 0, km: w.positioningKm };
    s.wagons += 1;
    s.km = Math.max(s.km, w.positioningKm);
    by.set(w.emptyAt, s);
  }
  return [...by.values()].sort((a, b) => a.km - b.km);
}

/**
 * Everything the allocation page shows for one demand: the decision engine's recommendation and
 * checks, the planning assessment, one alternative per compatible wagon type (with its own wagons,
 * empty km, readiness and unmet demand), an OR-Tools alternative when a run proposed moves for it,
 * the open proposal, proposal history and follow-up tasks.
 */
export async function getDemandAllocation(bookingId: string, now: Date = new Date()) {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
  const booking = await FreightRequest.findById(bookingId).lean();
  if (!booking) return null;
  const decision: any = await getDecisionRecommendation(bookingId, now);
  const plan = decision?.plan || null;

  const alternatives: any[] = [];
  if (plan?.plannable) {
    for (const o of plan.options) {
      const wagons = o.wagons || [];
      const predicted = wagons.filter((w: any) => w.basis === 'predicted').length;
      const tradeOffs = [
        o.shortageAtDispatch ? `${o.shortageAtDispatch} not at the origin by the requested dispatch` : null,
        o.fleetShortfall ? `${o.fleetShortfall} not found in the recorded fleet` : null,
        predicted ? `${predicted} depend on predicted releases` : null,
        o.heldForEarlierBookings ? `${o.heldForEarlierBookings} held for earlier bookings` : null,
        o.positioningKm ? `${o.positioningKm} km of empty running` : 'no positioning needed',
      ].filter(Boolean);
      alternatives.push({
        id: `type:${o.wagonType}`,
        source: 'planning-assessment',
        label: `${o.wagonsRequired} × ${o.wagonType}`,
        wagonType: o.wagonType,
        recommended: o.wagonType === plan.primaryWagonType,
        status: o.status,
        wagonsRequired: o.wagonsRequired,
        payloadTonnes: o.payloadTonnes,
        wagonsFound: wagons.length,
        readyByDispatch: o.coveredByDispatch.confirmed + o.coveredByDispatch.predicted,
        unmetWagons: o.fleetShortfall,
        unmetTonnes: o.fleetShortfall ? Math.round(o.fleetShortfall * o.payloadTonnes) : 0,
        emptyKm: o.positioningKm,
        positioningOrigins: sourceSummary(wagons),
        readiness: o.earliestCompleteRake,
        waitingDays: o.waitingDays,
        tradeOffs,
        coverage: { ...o, wagons: undefined },
        wagons,
        timeline: buildTimeline({ booking, plan, coverage: o, wagons, now }),
      });
    }
    alternatives.sort((a, b) => Number(b.recommended) - Number(a.recommended));
  }

  // OR-Tools: the latest run (network-wide or scoped to this demand) that proposed moves for it.
  const run: any = await OptimizationRun.findOne({ scope: { $ne: 'demand' }, 'moves.assignedRequestId': booking._id }).sort({ createdAt: -1 }).lean()
    || await OptimizationRun.findOne({ scope: { $ne: 'demand' }, 'moves.assignedRequestId': String(booking._id) }).sort({ createdAt: -1 }).lean();
  if (run) {
    const moves = (run.moves || []).filter((m: any) => String(m.assignedRequestId) === String(booking._id));
    const ids = moves.map((m: any) => String(m.wagonId)).filter((id: string) => mongoose.Types.ObjectId.isValid(id));
    const current = new Map((await Wagon.find({ _id: { $in: ids } }).select('wagonType status nextMaintenanceDue').lean()).map((w: any) => [String(w._id), w]));
    const notAvailable = moves.filter((m: any) => current.get(String(m.wagonId))?.status !== 'available').length;
    // The solver has no time dimension, so it does not apply the planning assessment's maintenance check.
    const tripEnds = plan?.delivery?.eta ? Date.parse(plan.delivery.eta) : now.getTime();
    const dueBeforeTrip = new Set(moves.filter((m: any) => {
      const due = current.get(String(m.wagonId))?.nextMaintenanceDue;
      return due && new Date(due).getTime() <= tripEnds;
    }).map((m: any) => String(m.wagonId)));
    // Say whether the solver's empty km and the planning figures come from the same distances.
    const planNetwork = plan?.network || (await loadPlanningNetwork()).summary;
    const networkNote = !run.network
      ? 'Network used by this run was not recorded; its empty km may differ from the planning assessment'
      : run.network.fingerprint === planNetwork.fingerprint
        ? null
        : `Distances from the network stored at run time (${run.network.label}); planning now uses ${planNetwork.label}, so empty km can differ`;
    alternatives.push({
      id: `run:${run._id}`,
      source: 'or-tools',
      runId: String(run._id),
      solverStatus: run.solverStatus,
      runStatus: run.status,
      runAt: run.createdAt,
      label: `OR-Tools run (${run.solverStatus})`,
      network: run.network || null,
      wagonType: current.get(String(moves[0]?.wagonId))?.wagonType || null,
      recommended: false,
      wagonsFound: moves.length,
      emptyKm: Math.round(moves.reduce((s: number, m: any) => s + (m.emptyKm || 0), 0) * 10) / 10,
      positioningOrigins: sourceSummary(moves.map((m: any) => ({ emptyAt: m.fromStation, positioningKm: m.emptyKm || 0 }))),
      readiness: null,
      tradeOffs: [
        'The OR-Tools model has no time dimension: readiness is not estimated',
        networkNote,
        dueBeforeTrip.size
          ? `${dueBeforeTrip.size} wagon(s) due for maintenance before the ${plan?.delivery?.eta ? 'estimated arrival' : 'present time'}; the solver does not check maintenance dates (the planning assessment excludes them)`
          : null,
        notAvailable ? `${notAvailable} of these wagons are no longer recorded as available` : null,
        `Run ${run.status}`,
      ].filter(Boolean),
      wagons: moves.map((m: any) => {
        const w: any = current.get(String(m.wagonId));
        return {
          wagonId: m.wagonId ? String(m.wagonId) : undefined, wagonNumber: m.wagonNumber, wagonType: w?.wagonType,
          basis: w?.status === 'available' ? 'confirmed' : 'not-available', emptyAt: m.fromStation, positioningKm: m.emptyKm || 0,
          evidence: `OR-Tools run ${run._id} (${run.solverStatus}); ${MOVE_DISTANCE_TEXT[m.provenance] || 'distance from the rail network'}${dueBeforeTrip.has(String(m.wagonId)) ? '; maintenance due before the trip ends' : ''}`,
        };
      }),
      timeline: null,
    });
  }

  const proposals = await OptimizationRun.find({ scope: 'demand', freightRequestId: booking._id }).sort({ createdAt: -1 }).limit(10).lean();
  const openProposal = proposals.find((p) => p.status === 'draft' || p.status === 'pending') || null;
  const tasks = await OperationalTask.find({ freightRequestId: booking._id }).sort({ createdAt: -1 }).lean();
  const rakePrep = tasks.find((t) => t.type === 'rake-preparation');
  const reserved = Boolean(booking.assignedWagons?.length) && ['approved', 'in-transit', 'delivered', 'closed'].includes(booking.status);
  const workflow = [
    { step: 'AI recommendation', state: decision ? 'completed' : 'pending' },
    { step: 'Operator review', state: reserved ? 'completed' : openProposal ? 'in-progress' : (ALLOCATABLE_STATUSES as readonly string[]).includes(booking.status) ? 'in-progress' : 'pending' },
    { step: 'Approve & reserve', state: reserved ? 'completed' : 'pending', note: reserved ? 'Wagons reserved in AFIS records' : undefined },
    { step: 'Rake preparation', state: rakePrep?.status === 'done' ? 'completed' : rakePrep ? 'in-progress' : 'pending', note: rakePrep && rakePrep.status !== 'done' ? 'Task open; formation not confirmed' : undefined },
    { step: 'Dispatch', state: ['in-transit', 'delivered', 'closed'].includes(booking.status) ? 'completed' : 'pending' },
    { step: 'Tracking & updates', state: ['delivered', 'closed'].includes(booking.status) ? 'completed' : booking.status === 'in-transit' ? 'in-progress' : 'pending' },
  ];

  return {
    computedAt: now.toISOString(),
    booking: {
      _id: String(booking._id),
      bookingRef: booking.bookingRef,
      status: booking.status,
      commodityType: booking.commodityType,
      quantity: booking.quantity,
      unit: booking.unit || 'tonnes',
      sourceStation: booking.sourceStation,
      destinationStation: booking.destinationStation,
      priority: booking.priority,
      requestedDispatchDate: booking.requestedDispatchDate || booking.preferredDate || null,
      currentDispatchDate: booking.preferredDate || null,
      requiredDeliveryDate: booking.requiredDeliveryDate || null,
      assignedWagons: (booking.assignedWagons || []).map(String),
      allocatable: (ALLOCATABLE_STATUSES as readonly string[]).includes(booking.status),
    },
    recommendation: decision ? { ...decision, plan: undefined } : null,
    plan,
    alternatives,
    openProposal,
    proposals,
    tasks,
    workflow,
  };
}

// ─── Proposals ───────────────────────────────────────────────────────────────

export interface Actor { id?: string; role?: string; email?: string; name?: string }

const historyEntry = (action: string, actor: Actor, reason?: string, details?: Record<string, unknown>) => ({
  action,
  by: actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? new mongoose.Types.ObjectId(actor.id) : undefined,
  byName: actor.name || actor.email,
  at: new Date(),
  reason,
  details,
});

/** Builds proposal moves for these wagon ids, validated against the demand's commodity. */
async function movesFor(booking: any, wagonIds: string[], plan: any) {
  if (!Array.isArray(wagonIds) || wagonIds.length === 0) throw new AllocationError('Select at least one wagon.', 400);
  if (wagonIds.length > 200) throw new AllocationError('At most 200 wagons per proposal.', 400);
  if (!wagonIds.every((id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))) throw new AllocationError('Invalid wagon id.', 400);
  if (new Set(wagonIds).size !== wagonIds.length) throw new AllocationError('A wagon is listed more than once.', 400);
  const wagons = await Wagon.find({ _id: { $in: wagonIds } }).select(WAGON_FIELDS).lean();
  if (wagons.length !== wagonIds.length) throw new AllocationError('One or more wagons were not found.', 404);
  const types = new Set(wagons.map((w) => w.wagonType));
  if (types.size > 1) throw new AllocationError(`A rake uses one wagon type; the selection mixes ${[...types].join(', ')}.`, 400);
  for (const w of wagons) {
    const compat = isWagonCompatibleWithCommodity(w.wagonType as any, booking.commodityType);
    if (!compat.compatible) throw new AllocationError(compat.reason || `${w.wagonNumber} is not compatible with ${booking.commodityType}.`, 400);
    if (w.status === 'maintenance') throw new AllocationError(`${w.wagonNumber} is in maintenance.`, 409);
  }
  const candidates = new Map<string, any>((plan?.options || []).flatMap((o: any) => (o.wagons || []).map((c: any) => [c.wagonId, c])));
  const origin = canonicalStation(booking.sourceStation) || booking.sourceStation;
  const distance = distanceFinder((await loadPlanningNetwork()).graph);
  return wagonIds.map((id) => {
    const w: any = wagons.find((x) => String(x._id) === id);
    const c = candidates.get(id);
    const at = canonicalStation(w.currentStation || w.currentLocation);
    return {
      wagonId: w._id,
      wagonNumber: w.wagonNumber,
      wagonType: w.wagonType,
      capacityTonnes: w.capacity,
      fromStation: c?.emptyAt || at || w.currentStation || w.currentLocation,
      toStation: origin,
      assignedRequestId: booking._id,
      emptyKm: c ? c.positioningKm : at && canonicalStation(origin) ? distance(at, canonicalStation(origin)!) : null,
      basis: c ? c.basis : w.status === 'available' ? 'confirmed' : 'not-available',
      recordedStatus: w.status,
      arrivesAtOrigin: c?.arrivesAtOrigin,
    };
  });
}

async function loadAllocatable(bookingId: string) {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new AllocationError('Invalid booking id', 400);
  const booking = await FreightRequest.findById(bookingId).lean();
  if (!booking) throw new AllocationError('Freight request not found', 404);
  if (!(ALLOCATABLE_STATUSES as readonly string[]).includes(booking.status)) {
    throw new AllocationError(`No allocation decision is possible in status "${booking.status}".`, 409);
  }
  return booking;
}

async function planFor(bookingId: string) {
  try {
    const decision: any = await getDecisionRecommendation(bookingId);
    return decision?.plan || null;
  } catch (e) {
    if (e instanceof PlanError) return null;
    throw e;
  }
}

/**
 * Saves the operator's chosen alternative as the demand's draft proposal (creates it, or replaces
 * the open draft when `revision` matches). Wagons come from `wagonIds`, or from the alternative.
 */
export async function saveDraftProposal(
  bookingId: string,
  body: { alternativeId?: string; wagonIds?: string[]; note?: string; revision?: number },
  actor: Actor
) {
  const booking = await loadAllocatable(bookingId);
  const plan = await planFor(bookingId);
  let wagonIds = body.wagonIds;
  let source: 'planning-assessment' | 'or-tools' = 'planning-assessment';
  let sourceRunId: mongoose.Types.ObjectId | undefined;
  let solverStatus = 'RULE_BASED';
  if (!wagonIds && body.alternativeId) {
    if (body.alternativeId.startsWith('type:')) {
      const option = plan?.options?.find((o: any) => `type:${o.wagonType}` === body.alternativeId);
      if (!option) throw new AllocationError('That alternative is not available for this demand.', 404);
      wagonIds = option.wagons.map((w: any) => w.wagonId);
    } else if (body.alternativeId.startsWith('run:')) {
      const runId = body.alternativeId.slice(4);
      const run: any = mongoose.Types.ObjectId.isValid(runId) ? await OptimizationRun.findById(runId).lean() : null;
      if (!run || run.scope === 'demand') throw new AllocationError('OR-Tools run not found.', 404);
      wagonIds = (run.moves || []).filter((m: any) => String(m.assignedRequestId) === String(booking._id) && m.wagonId).map((m: any) => String(m.wagonId));
      source = 'or-tools';
      sourceRunId = run._id;
      solverStatus = run.solverStatus;
    }
  }
  const moves = await movesFor(booking, wagonIds || [], plan);
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : undefined;
  const fields = {
    moves,
    wagonType: moves[0]?.wagonType,
    source,
    sourceRunId,
    solverStatus,
    solverEngine: source === 'or-tools' ? 'OR_TOOLS_MIP' : 'RULE_BASED',
    inputsHash: crypto.createHash('sha256').update(JSON.stringify({ bookingId, wagons: moves.map((m) => String(m.wagonId)).sort() })).digest('hex'),
    note,
  };

  const open = await OptimizationRun.findOne({ scope: 'demand', freightRequestId: booking._id, status: { $in: ['draft', 'pending'] } });
  if (open) {
    if (body.revision !== open.revision) throw new AllocationError(`The proposal changed since you loaded it (revision ${open.revision}); reload and try again.`, 409);
    const updated = await OptimizationRun.findOneAndUpdate(
      { _id: open._id, revision: open.revision, status: { $in: ['draft', 'pending'] } },
      { $set: { ...fields, status: 'draft' }, $inc: { revision: 1 }, $push: { history: historyEntry('save-draft', actor, note, { wagons: moves.length, source }) } },
      { new: true }
    );
    if (!updated) throw new AllocationError('The proposal was changed concurrently; reload and try again.', 409);
    return updated;
  }
  try {
    return await OptimizationRun.create({
      ...fields,
      scope: 'demand',
      status: 'draft',
      freightRequestId: booking._id,
      bookingRef: booking.bookingRef,
      revision: 1,
      createdBy: actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? actor.id : undefined,
      history: [historyEntry('create-draft', actor, note, { wagons: moves.length, source })],
    });
  } catch (e: any) {
    if (e?.code === 11000) throw new AllocationError('Another operator created a proposal for this demand at the same time; reload.', 409);
    throw e;
  }
}

async function loadOpenProposal(runId: string, revision: unknown) {
  if (!mongoose.Types.ObjectId.isValid(runId)) throw new AllocationError('Invalid proposal id', 400);
  const run = await OptimizationRun.findById(runId);
  if (!run || run.scope !== 'demand') throw new AllocationError('Allocation proposal not found', 404);
  if (run.status !== 'draft' && run.status !== 'pending') throw new AllocationError(`The proposal is already ${run.status}.`, 409);
  if (typeof revision !== 'number' || revision !== run.revision) {
    throw new AllocationError(`The proposal changed since you loaded it (revision ${run.revision}); reload and try again.`, 409);
  }
  return run;
}

/** Replaces the proposal's wagons (Modify Allocation). */
export async function modifyProposal(runId: string, body: { wagonIds?: string[]; revision?: number; reason?: string }, actor: Actor) {
  const run = await loadOpenProposal(runId, body.revision);
  const booking = await loadAllocatable(String(run.freightRequestId));
  const plan = await planFor(String(booking._id));
  const moves = await movesFor(booking, body.wagonIds || [], plan);
  const before = new Set((run.moves || []).map((m: any) => m.wagonNumber));
  const after = new Set(moves.map((m) => m.wagonNumber));
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) || undefined : undefined;
  const updated = await OptimizationRun.findOneAndUpdate(
    { _id: run._id, revision: run.revision, status: { $in: ['draft', 'pending'] } },
    {
      $set: { moves, wagonType: moves[0]?.wagonType, source: 'planning-assessment', solverStatus: 'RULE_BASED', solverEngine: 'RULE_BASED' },
      $inc: { revision: 1 },
      $push: { history: historyEntry('modify', actor, reason, { added: [...after].filter((n) => !before.has(n)), removed: [...before].filter((n) => !after.has(n)) }) },
    },
    { new: true }
  );
  if (!updated) throw new AllocationError('The proposal was changed concurrently; reload and try again.', 409);
  return updated;
}

/** Rejects the proposal (not the freight request, which stays open for another allocation). */
export async function rejectProposal(runId: string, body: { reason?: string; revision?: number }, actor: Actor) {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 5) throw new AllocationError('A reason of at least 5 characters is required to reject an allocation.', 400);
  const run = await loadOpenProposal(runId, body.revision);
  const updated = await OptimizationRun.findOneAndUpdate(
    { _id: run._id, revision: run.revision, status: { $in: ['draft', 'pending'] } },
    {
      $set: {
        status: 'rejected',
        rejectedAt: new Date(),
        rejectedBy: actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? actor.id : undefined,
        rejectionReason: reason.slice(0, 1000),
      },
      $inc: { revision: 1 },
      $push: { history: historyEntry('reject', actor, reason.slice(0, 1000)) },
    },
    { new: true }
  );
  if (!updated) throw new AllocationError('The proposal was changed concurrently; reload and try again.', 409);
  return updated;
}

/**
 * Checks before approval: the proposal must cover the demand. Returns the wagon ids to reserve.
 * Coverage = at least the required number of wagons for the proposal's type (wagon requirement
 * estimate) and, for tonne quantities, recorded capacity at least the booked tonnes.
 */
export async function approvalPlan(runId: string, revision: unknown) {
  const run = await loadOpenProposal(runId, revision);
  const booking = await loadAllocatable(String(run.freightRequestId));
  const moves = run.moves || [];
  const requirement = await estimateWagonRequirement(booking.commodityType, booking.quantity, booking.unit);
  const need = requirement.options.find((o) => o.wagonType === run.wagonType);
  if (!need) throw new AllocationError(`Cannot verify coverage: no wagon requirement for ${run.wagonType} and ${booking.commodityType}.`, 409);
  if (moves.length < need.wagonsRequired) {
    throw new AllocationError(`The proposal has ${moves.length} of the ${need.wagonsRequired} ${run.wagonType} wagons needed. Modify it, or use Await or a partial offer in the request workspace.`, 409);
  }
  const tonnes = toTonnes(booking.quantity, booking.unit);
  const capacity = moves.reduce((s: number, m: any) => s + (m.capacityTonnes || 0), 0);
  if (tonnes !== null && capacity < tonnes) {
    throw new AllocationError(`Recorded capacity of the proposed wagons (${capacity} t) is below the booked ${tonnes} t.`, 409);
  }
  const notAvailable = moves.filter((m: any) => m.recordedStatus && m.recordedStatus !== 'available').map((m: any) => m.wagonNumber);
  if (notAvailable.length) {
    throw new AllocationError(`These wagons are not recorded as available and cannot be reserved: ${notAvailable.slice(0, 10).join(', ')}. Modify the proposal.`, 409);
  }
  return { run, booking, wagonIds: moves.map((m: any) => String(m.wagonId)), requirement: need };
}

/** Follow-up tasks created when an allocation is approved (idempotent per proposal). */
export function followUpTasksFor(run: any, booking: any, now: Date, fitnessByWagon: Map<string, Fitness>) {
  const ref = booking.bookingRef || String(booking._id).slice(-6).toUpperCase();
  const origin = canonicalStation(booking.sourceStation) || booking.sourceStation;
  const dispatch = booking.preferredDate ? new Date(booking.preferredDate) : null;
  const dueBefore = (days: number) => (dispatch ? new Date(Math.max(now.getTime(), dispatch.getTime() - days * DAY_MS)) : undefined);
  const moves = run.moves || [];
  const tasks: any[] = [
    {
      type: 'rake-preparation',
      title: `Prepare rake for ${ref}: ${moves.length} × ${run.wagonType} at ${origin}`,
      detail: 'Form, shunt and inspect the rake once all wagons are at the origin. Not confirmed until recorded.',
      dueAt: dueBefore(0),
      station: origin,
      wagonNumbers: moves.map((m: any) => m.wagonNumber),
      dedupeKey: `alloc:${run._id}:rake-preparation`,
    },
    {
      type: 'yard-coordination',
      title: `Coordinate yard and loading slot at ${origin} for ${ref}`,
      detail: 'Confirm yard space and the loading window with the yard master.',
      dueAt: dueBefore(1),
      station: origin,
      wagonNumbers: [],
      dedupeKey: `alloc:${run._id}:yard-coordination`,
    },
  ];
  const bySource = new Map<string, string[]>();
  for (const m of moves) {
    if (m.emptyKm && m.fromStation && m.fromStation !== origin) bySource.set(m.fromStation, [...(bySource.get(m.fromStation) || []), m.wagonNumber]);
  }
  for (const [station, numbers] of bySource) {
    tasks.push({
      type: 'positioning-follow-up',
      title: `Position ${numbers.length} wagon(s) from ${station} to ${origin} for ${ref}`,
      detail: 'Arrange the empty movement and record the arrival. Recorded positions are not live tracking.',
      dueAt: dueBefore(1),
      station,
      wagonNumbers: numbers,
      dedupeKey: `alloc:${run._id}:positioning:${station}`,
    });
  }
  const unverified = moves.filter((m: any) => (fitnessByWagon.get(m.wagonNumber) || 'unknown') !== 'fit').map((m: any) => m.wagonNumber);
  if (unverified.length) {
    tasks.push({
      type: 'fitness-verification',
      title: `Verify fitness of ${unverified.length} wagon(s) for ${ref}`,
      detail: 'Maintenance due date unknown or within the next 7 days on these records.',
      dueAt: dueBefore(1),
      station: origin,
      wagonNumbers: unverified,
      dedupeKey: `alloc:${run._id}:fitness`,
    });
  }
  return tasks.map((t) => ({ ...t, freightRequestId: booking._id, bookingRef: ref, allocationRunId: run._id }));
}

// ─── Tasks ───────────────────────────────────────────────────────────────────

export async function listTasks(
  filter: { status?: string; bookingId?: string; overdue?: boolean },
  now: Date = new Date()
): Promise<Array<Record<string, unknown> & { overdue: boolean }>> {
  const q: Record<string, unknown> = {};
  if (filter.status) q.status = filter.status;
  else q.status = { $in: ['open', 'in-progress'] };
  if (filter.bookingId) q.freightRequestId = filter.bookingId;
  if (filter.overdue) q.dueAt = { $lt: now };
  const tasks = await OperationalTask.find(q).sort({ dueAt: 1, createdAt: -1 }).limit(200).lean();
  return tasks.map((t) => ({ ...t, overdue: Boolean(t.dueAt && new Date(t.dueAt).getTime() < now.getTime() && (t.status === 'open' || t.status === 'in-progress')) }));
}

export async function createTask(
  body: { type?: string; title?: string; detail?: string; dueAt?: string; freightRequestId?: string; bookingRef?: string; station?: string; wagonNumbers?: string[]; dedupeKey?: string },
  actor: Actor
) {
  if (!body.type || !(TASK_TYPES as readonly string[]).includes(body.type)) throw new AllocationError(`type must be one of: ${TASK_TYPES.join(', ')}`, 400);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 5) throw new AllocationError('A title of at least 5 characters is required.', 400);
  const dueAt = body.dueAt ? new Date(body.dueAt) : undefined;
  if (dueAt && Number.isNaN(dueAt.getTime())) throw new AllocationError('dueAt must be a valid date.', 400);
  if (body.freightRequestId && !mongoose.Types.ObjectId.isValid(body.freightRequestId)) throw new AllocationError('Invalid freightRequestId', 400);
  const wagonNumbers = Array.isArray(body.wagonNumbers) ? body.wagonNumbers.filter((n) => typeof n === 'string').slice(0, 200) : [];
  if (body.dedupeKey) {
    const existing = await OperationalTask.findOne({ dedupeKey: body.dedupeKey, status: { $in: ['open', 'in-progress'] } });
    if (existing) return { task: existing, created: false };
  }
  try {
    const task = await OperationalTask.create({
      type: body.type,
      title: title.slice(0, 200),
      detail: typeof body.detail === 'string' ? body.detail.slice(0, 2000) : undefined,
      dueAt,
      freightRequestId: body.freightRequestId,
      bookingRef: body.bookingRef,
      station: body.station,
      wagonNumbers,
      dedupeKey: body.dedupeKey,
      createdBy: actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? actor.id : undefined,
      history: [{ action: 'create', by: actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? actor.id : undefined, byName: actor.name || actor.email, at: new Date(), toStatus: 'open' }],
    });
    return { task, created: true };
  } catch (e: any) {
    if (e?.code === 11000 && body.dedupeKey) {
      const task = await OperationalTask.findOne({ dedupeKey: body.dedupeKey });
      return { task, created: false };
    }
    throw e;
  }
}

export async function updateTaskStatus(taskId: string, body: { status?: string; note?: string; revision?: number }, actor: Actor) {
  if (!mongoose.Types.ObjectId.isValid(taskId)) throw new AllocationError('Invalid task id', 400);
  const task = await OperationalTask.findById(taskId);
  if (!task) throw new AllocationError('Task not found', 404);
  const to = body.status as TaskStatus;
  if (!to || !TASK_TRANSITIONS[task.status].includes(to)) {
    throw new AllocationError(`A ${task.status} task cannot become ${body.status || 'nothing'}.`, task.status === 'done' || task.status === 'cancelled' ? 409 : 400);
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
  if (to === 'cancelled' && note.length < 5) throw new AllocationError('A note of at least 5 characters is required to cancel a task.', 400);
  if (typeof body.revision !== 'number' || body.revision !== task.revision) throw new AllocationError('The task changed since you loaded it; reload and try again.', 409);
  const updated = await OperationalTask.findOneAndUpdate(
    { _id: task._id, revision: task.revision, status: task.status },
    {
      $set: { status: to },
      $inc: { revision: 1 },
      $push: { history: { action: 'status', by: actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? actor.id : undefined, byName: actor.name || actor.email, at: new Date(), note: note || undefined, fromStatus: task.status, toStatus: to } },
    },
    { new: true }
  );
  if (!updated) throw new AllocationError('The task was changed concurrently; reload and try again.', 409);
  return updated;
}

export { fitnessOf as wagonFitness };
