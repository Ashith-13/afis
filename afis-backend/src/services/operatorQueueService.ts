import mongoose from 'mongoose';
import FreightRequest, { IFreightRequest, FreightStatus } from '../models/FreightRequest';
import User from '../models/User';
import Company from '../models/Company';
import Wagon from '../models/Wagon';
import StationDailySlot from '../models/StationDailySlot';
import { estimateWagonRequirement, WagonRequirementEstimate } from './wagonRequirementService';
import { getWagonFamily } from './fleetCompatibilityService';
import { dijkstra } from './routeOptimizationService';
import { loadPlanningNetwork } from './planningNetwork';
import { normalizeStation } from './tariffService';
import { formatTimezoneDate, getBookingWindowConfig } from '../utils/bookingWindowPolicy';

/**
 * Operator work queues and per-booking decision context.
 *
 * Everything here is computed from persisted AFIS records at request time. Urgency is a
 * transparent rule-based score whose every point is itemised; it is not a model output
 * and carries no probability. Checks that depend on data AFIS does not have are reported
 * as 'unknown' with the missing input named, never guessed.
 */

/**
 * Three different kinds of waiting are separate queues:
 *   awaiting-customer = customer must answer (information request or offer)
 *   awaiting-wagons   = customer agreed to wait; the railway must confirm wagons/resources
 *   deferred          = operator postponed review until a date / condition
 *   allocation        = demands that still need wagons (see ALLOCATION_DEMAND_FILTER)
 */
export const QUEUES = ['review', 'awaiting-customer', 'awaiting-wagons', 'deferred', 'in-progress', 'to-close', 'exceptions', 'allocation', 'all'] as const;
export type QueueName = (typeof QUEUES)[number];
export const SORTS = ['urgency', 'dispatch', 'required', 'created', 'quantity'] as const;
export type QueueSort = (typeof SORTS)[number];
export const PRIORITIES = ['Critical', 'High', 'Medium', 'Low'] as const;

const DAY_MS = 86_400_000;
const STALE_CUSTOMER_DAYS = 3;
const CLOSED: FreightStatus[] = ['delivered', 'closed', 'rejected', 'cancelled'];

/** Mongo filter for each queue. `now` is injectable for tests. */
export function queueFilter(queue: QueueName, now: Date = new Date()): Record<string, unknown> {
  const staleBefore = new Date(now.getTime() - STALE_CUSTOMER_DAYS * DAY_MS);
  switch (queue) {
    case 'review':
      return { status: 'pending' };
    case 'awaiting-customer':
      return { status: { $in: ['info-requested', 'offered'] } };
    case 'awaiting-wagons':
      return { status: 'awaiting-resources' };
    case 'deferred':
      return { status: 'deferred' };
    case 'in-progress':
      return { status: { $in: ['approved', 'in-transit'] } };
    case 'to-close':
      return { status: 'delivered' };
    case 'exceptions':
      return {
        $or: [
          { discrepancies: { $elemMatch: { status: 'open' } } },
          { status: 'deferred', deferredUntil: { $lte: now } },
          { status: { $nin: CLOSED }, requiredDeliveryDate: { $lt: now } },
          { status: 'offered', 'currentOffer.response': { $exists: false }, 'currentOffer.staleAt': { $exists: true } },
          { status: 'offered', 'currentOffer.response': { $exists: false }, 'currentOffer.responseDeadline': { $lte: now } },
          { status: 'awaiting-resources', 'waitAgreement.staleAt': { $exists: true } },
          {
            status: { $in: ['info-requested', 'offered'] },
            // Without a decision there is no "asked at" time; a missing value would otherwise sort before any date.
            'decisions.0': { $exists: true },
            $expr: { $lt: [{ $arrayElemAt: ['$decisions.at', -1] }, staleBefore] },
          },
        ],
      };
    case 'allocation':
      return ALLOCATION_DEMAND_FILTER;
    default:
      return {};
  }
}

/**
 * Freight demands that still need wagons: awaiting review, deferred, waiting for wagons with the
 * customer's consent, or approved without any wagon assigned.
 */
export const ALLOCATION_DEMAND_FILTER: Record<string, unknown> = {
  $or: [
    { status: { $in: ['pending', 'deferred', 'awaiting-resources'] } },
    { status: 'approved', $or: [{ assignedWagons: { $exists: false } }, { assignedWagons: { $size: 0 } }] },
  ],
};

/**
 * When the booking last changed hands. updatedAt is not used: it also moves on
 * maintenance writes (migrations, notifications) that do not change who must act.
 */
function lastDecisionAt(b: { decisions?: Array<{ at?: Date }> }): Date | undefined {
  const last = b.decisions?.length ? b.decisions[b.decisions.length - 1] : undefined;
  return last?.at ? new Date(last.at) : undefined;
}

export interface UrgencyFactor { points: number; reason: string }
export interface Urgency { score: number; factors: UrgencyFactor[] }

const PRIORITY_POINTS: Record<string, number> = { Critical: 40, High: 25, Medium: 10, Low: 0 };

/** Itemised, rule-based urgency. Higher means the operator should look sooner. */
export function scoreUrgency(b: Pick<IFreightRequest, 'priority' | 'status' | 'requiredDeliveryDate' | 'createdAt' | 'deferredUntil' | 'discrepancies' | 'infoRequests' | 'decisions'>, now: Date = new Date()): Urgency {
  const factors: UrgencyFactor[] = [];
  const add = (points: number, reason: string) => { if (points > 0) factors.push({ points, reason }); };

  add(PRIORITY_POINTS[b.priority] ?? 0, `Customer priority: ${b.priority}`);

  if (b.requiredDeliveryDate && !CLOSED.includes(b.status)) {
    const daysLeft = Math.floor((new Date(b.requiredDeliveryDate).getTime() - now.getTime()) / DAY_MS);
    if (daysLeft < 0) add(40, `Required delivery date passed ${-daysLeft} day(s) ago`);
    else if (daysLeft <= 3) add(30, `Required delivery in ${daysLeft} day(s)`);
    else if (daysLeft <= 7) add(15, `Required delivery in ${daysLeft} day(s)`);
  }

  const waitingSince = lastDecisionAt(b) || b.createdAt;
  if (waitingSince && ['pending', 'deferred', 'awaiting-resources'].includes(b.status)) {
    const days = Math.floor((now.getTime() - new Date(waitingSince).getTime()) / DAY_MS);
    add(Math.min(days, 20), `Waiting on operator for ${days} day(s)`);
  }

  const open = (b.discrepancies || []).filter((d) => d.status === 'open').length;
  add(open * 20, `${open} open discrepancy report(s)`);

  const lastInfo = b.infoRequests?.length ? b.infoRequests[b.infoRequests.length - 1] : undefined;
  if (b.status === 'pending' && lastInfo?.respondedAt) add(10, 'Customer answered an information request');
  if (b.status === 'deferred' && b.deferredUntil && new Date(b.deferredUntil) <= now) add(10, 'Deferred review date reached');

  return { score: factors.reduce((s, f) => s + f.points, 0), factors };
}

/** Exception labels shown on a queue row. */
export function exceptionsFor(b: IFreightRequest, now: Date = new Date()): string[] {
  const out: string[] = [];
  const open = (b.discrepancies || []).filter((d) => d.status === 'open');
  if (open.length) out.push(`${open.length} open discrepancy report(s)`);
  if (b.status === 'deferred' && b.deferredUntil && new Date(b.deferredUntil) <= now) out.push('Deferred review is due');
  if (!CLOSED.includes(b.status) && b.requiredDeliveryDate && new Date(b.requiredDeliveryDate) < now) out.push('Past required delivery date');
  const askedAt = lastDecisionAt(b);
  if (['info-requested', 'offered'].includes(b.status) && askedAt && now.getTime() - askedAt.getTime() > STALE_CUSTOMER_DAYS * DAY_MS) {
    out.push(`No customer response for over ${STALE_CUSTOMER_DAYS} days`);
  }
  const offer = b.currentOffer;
  if (b.status === 'offered' && offer && !offer.response) {
    if (offer.staleAt) out.push('Open offer is stale (estimate changed)');
    else if (offer.expiredAt || (offer.responseDeadline && new Date(offer.responseDeadline) <= now)) out.push('Offer response deadline passed');
  }
  if (b.status === 'awaiting-resources' && b.waitAgreement?.staleAt) out.push('Wait agreement no longer holds: renewed consent needed');
  return out;
}

/** Missing-information indicators for a row (what a decision cannot rely on). */
export function missingInfoFor(b: IFreightRequest): string[] {
  const out: string[] = [];
  if (!b.preferredDate) out.push('No dispatch date');
  if (!b.requiredDeliveryDate) out.push('No required delivery date');
  if (b.unit && b.unit !== 'tonnes') out.push(`Quantity in ${b.unit}, not tonnes`);
  if (!b.wagonRequirement?.recommended) out.push('No wagon requirement recorded');
  if ((b.infoRequests || []).some((r) => !r.respondedAt)) out.push('Unanswered information request');
  return out;
}

const fmtDay = (d?: Date) => (d ? formatTimezoneDate(new Date(d), getBookingWindowConfig().timezone) : '');

/** Who must act next, in plain words. */
export function outstandingActionFor(b: IFreightRequest): string {
  const offer = b.currentOffer;
  switch (b.status) {
    case 'pending': {
      const lastInfo = b.infoRequests?.length ? b.infoRequests[b.infoRequests.length - 1] : undefined;
      if (offer?.response === 'declined' && offer.kind === 'delay') return 'Operator: customer declined waiting; offer an alternative or reject with a reason';
      if (offer?.response === 'revision-requested') return 'Operator: customer asked for a revised offer';
      if (lastInfo?.respondedAt) return 'Operator: customer answered; decide';
      return 'Operator decision needed';
    }
    case 'info-requested':
      return 'Customer: answer the information request';
    case 'offered':
      if (offer?.staleAt) return 'Operator: offer is stale; withdraw and re-propose';
      if (offer?.expiredAt || (offer?.responseDeadline && new Date(offer.responseDeadline) <= new Date())) return 'Operator: response deadline passed; re-offer or decide';
      return offer?.kind === 'delay'
        ? `Customer: accept or decline waiting (offer v${offer.version ?? 1})`
        : `Customer: respond to the revised offer (v${offer?.version ?? 1})`;
    case 'awaiting-resources':
      return b.waitAgreement?.staleAt
        ? 'Operator: estimate changed; propose a revised delayed option (renewed consent)'
        : `Operator: approve once wagons are ready (agreed dispatch ${fmtDay(b.waitAgreement?.proposedDispatchDate || b.preferredDate)})`;
    case 'deferred':
      return `Operator: review on ${fmtDay(b.deferredUntil)}${b.deferCondition ? ` (waiting for: ${b.deferCondition})` : ''}`;
    case 'approved':
      return 'Operator: dispatch';
    case 'in-transit':
      return 'Operator: record delivery';
    case 'delivered':
      return 'Operator: reconcile and close';
    default:
      return 'None';
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Builds the search clause: booking reference, commodity, stations, customer name/company or company record. */
async function searchFilter(search: string): Promise<Record<string, unknown> | null> {
  const term = search.trim().slice(0, 100);
  if (!term) return null;
  const rx = new RegExp(escapeRegex(term), 'i');
  const [users, companies] = await Promise.all([
    User.find({ $or: [{ company: rx }, { name: rx }, { email: rx }] }).select('_id').limit(200).lean(),
    Company.find({ name: rx }).select('_id').limit(200).lean(),
  ]);
  return {
    $or: [
      { bookingRef: new RegExp(`^${escapeRegex(term.toUpperCase())}`) },
      { commodityType: rx },
      { sourceStation: rx },
      { destinationStation: rx },
      ...(users.length ? [{ userId: { $in: users.map((u: any) => u._id) } }] : []),
      ...(companies.length ? [{ companyId: { $in: companies.map((c: any) => c._id) } }] : []),
    ],
  };
}

export const MAX_RANKED = 1000;

const time = (d?: Date | null) => (d ? new Date(d).getTime() : NaN);
/** Ascending by a date, with missing dates last. */
const byDate = (pick: (b: IFreightRequest) => Date | undefined) => (a: { booking: IFreightRequest }, b: { booking: IFreightRequest }) => {
  const x = time(pick(a.booking));
  const y = time(pick(b.booking));
  if (Number.isNaN(x) && Number.isNaN(y)) return 0;
  if (Number.isNaN(x)) return 1;
  if (Number.isNaN(y)) return -1;
  return x - y;
};

export async function getQueue(params: {
  queue: QueueName;
  search?: string;
  page: number;
  limit: number;
  sort?: QueueSort;
  priority?: string;
  commodity?: string;
  now?: Date;
}) {
  const now = params.now || new Date();
  const clauses: Record<string, unknown>[] = [queueFilter(params.queue, now)];
  const search = params.search ? await searchFilter(params.search) : null;
  if (search) clauses.push(search);
  if (params.priority) clauses.push({ priority: params.priority });
  if (params.commodity) clauses.push({ commodityType: new RegExp(`^${escapeRegex(params.commodity.trim().slice(0, 60))}$`, 'i') });
  const filter = clauses.length > 1 ? { $and: clauses } : clauses[0];

  const candidates = await FreightRequest.find(filter)
    .populate('userId', 'name email company companyVerificationStatus')
    .sort({ createdAt: -1 })
    .limit(MAX_RANKED + 1);
  const truncated = candidates.length > MAX_RANKED;
  const sort = params.sort || 'urgency';
  const sorters: Record<QueueSort, (a: any, b: any) => number> = {
    urgency: (a, b) => b.urgency.score - a.urgency.score || a.booking.createdAt.getTime() - b.booking.createdAt.getTime(),
    dispatch: byDate((b) => b.preferredDate),
    required: byDate((b) => b.requiredDeliveryDate),
    created: (a, b) => b.booking.createdAt.getTime() - a.booking.createdAt.getTime(),
    quantity: (a, b) => b.booking.quantity - a.booking.quantity,
  };
  const ranked = candidates.slice(0, MAX_RANKED)
    .map((b) => ({ booking: b, urgency: scoreUrgency(b, now), exceptions: exceptionsFor(b, now) }))
    .sort(sorters[sort]);

  const start = (params.page - 1) * params.limit;
  const pageRows = ranked.slice(start, start + params.limit);
  const companyIds = [...new Set(pageRows.map((r) => r.booking.companyId?.toString()).filter(Boolean))];
  const companies = companyIds.length
    ? await Company.find({ _id: { $in: companyIds } }).select('name verificationStatus').lean()
    : [];
  const companyById = new Map(companies.map((c: any) => [String(c._id), c]));
  const items = pageRows.map((r) => {
    const b = r.booking;
    const company: any = b.companyId ? companyById.get(String(b.companyId)) : null;
    const legacy: any = b.userId;
    const last = b.decisions?.length ? b.decisions[b.decisions.length - 1] : null;
    const rec = (b.wagonRequirement as any)?.recommended;
    return {
      ...b.toObject(),
      companyName: company?.name || legacy?.company || legacy?.name || null,
      companyVerification: company?.verificationStatus || legacy?.companyVerificationStatus || 'unverified',
      requestedDispatchDate: b.requestedDispatchDate || b.preferredDate || null,
      wagonNeed: rec?.wagonType ? { wagonType: rec.wagonType, wagonsRequired: rec.wagonsRequired } : null,
      latestAction: last ? { action: last.action, at: last.at, actorRole: last.actorRole } : null,
      outstandingAction: outstandingActionFor(b),
      missingInfo: missingInfoFor(b),
      urgency: r.urgency,
      exceptions: r.exceptions,
    };
  });

  const counts: Record<string, number> = {};
  await Promise.all(
    QUEUES.filter((q) => q !== 'all').map(async (q) => {
      counts[q] = await FreightRequest.countDocuments(queueFilter(q, now));
    })
  );

  return {
    queue: params.queue,
    items,
    total: ranked.length,
    truncated,
    page: params.page,
    limit: params.limit,
    pages: Math.max(1, Math.ceil(ranked.length / params.limit)),
    sort,
    counts,
    rankedBy: sort === 'urgency' ? 'Rule-based urgency score (itemised in each row); not a model output' : `Sorted by ${sort}`,
    generatedAt: now.toISOString(),
  };
}

// ─── Decision context ───────────────────────────────────────────────────────

export type CheckStatus = 'ok' | 'warning' | 'blocked' | 'unknown';
export interface ConstraintCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  source: string;
  asOf?: string;
}

const COVERED_FAMILIES = new Set(['covered_freight', 'liquid_tanker']);
/** Planning speed used by routeOptimizationService; an assumption, not a timetable. */
export const PLANNING_SPEED_KMPH = 25;

export async function getDecisionContext(bookingId: string, now: Date = new Date()) {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
  const booking = await FreightRequest.findById(bookingId).populate(
    'userId',
    'name email company companyVerificationStatus businessRegistrationNumber taxIdentifier createdAt'
  );
  if (!booking) return null;
  const customer: any = booking.userId;
  const tz = getBookingWindowConfig().timezone;
  const checks: ConstraintCheck[] = [];
  const missingData: string[] = [];

  // 1. Wagons: recomputed now from fleet records (snapshot from booking time kept for comparison)
  let wagonNow: WagonRequirementEstimate | null = null;
  try {
    wagonNow = await estimateWagonRequirement(booking.commodityType, booking.quantity, booking.unit);
  } catch { /* reported as unknown below */ }
  const lastWagonUpdate = await Wagon.findOne().sort({ updatedAt: -1 }).select('updatedAt').lean();
  const wagonAsOf = (lastWagonUpdate as any)?.updatedAt ? new Date((lastWagonUpdate as any).updatedAt).toISOString() : undefined;
  const rec = wagonNow?.recommended;
  if (!rec) {
    checks.push({
      id: 'wagons', label: 'Compatible wagons', status: 'unknown',
      detail: wagonNow?.notes?.[0] || 'Wagon requirement could not be computed.',
      source: 'AFIS wagon records',
    });
  } else {
    checks.push({
      id: 'wagons',
      label: 'Compatible wagons available now',
      status: rec.shortfallNow === 0 ? 'ok' : rec.availableNow > 0 ? 'warning' : 'blocked',
      detail: `${rec.wagonsRequired} × ${rec.wagonType} needed (${rec.payloadTonnes} t each, ${rec.payloadSource === 'fleet-records' ? 'fleet records' : 'reference table'}); ${rec.availableNow} recorded as available${rec.shortfallNow ? `, short by ${rec.shortfallNow}` : ''}.`,
      source: 'AFIS wagon records (operator-entered / imported; not FOIS-verified)',
      asOf: wagonAsOf,
    });
  }
  missingData.push('Live wagon positions and release forecasts (FOIS/CRIS not integrated); availability is a count of records marked available.');

  // 2. Handling requirements vs. recommended wagon family
  const handling = booking.handlingRequirements || [];
  if (rec && handling.some((h) => h === 'covered-wagon' || h === 'moisture-protection')) {
    const family = getWagonFamily(rec.wagonType as any);
    const covered = family ? COVERED_FAMILIES.has(family) : false;
    checks.push({
      id: 'handling',
      label: 'Covered / moisture-protected stock',
      status: covered ? 'ok' : 'warning',
      detail: covered
        ? `${rec.wagonType} is a covered wagon type.`
        : `Customer asked for ${handling.filter((h) => h === 'covered-wagon' || h === 'moisture-protection').join(' and ')}, but the best-covered option is ${rec.wagonType} (open). Confirm tarpaulin cover or offer a covered type.`,
      source: 'Booking handling requirements; AFIS wagon family table',
    });
  }
  if (handling.includes('hazardous-goods')) {
    checks.push({
      id: 'hazardous',
      label: 'Hazardous goods',
      status: 'warning',
      detail: 'Customer declared hazardous goods. AFIS does not check dangerous-goods rules; follow the authorised procedure before approval.',
      source: 'Booking handling requirements',
    });
  }

  // 3. Station loading capacity on the dispatch date
  const dispatchDay = formatTimezoneDate(booking.preferredDate, tz);
  const slot = await StationDailySlot.findOne({ stationCode: booking.sourceStation.toUpperCase().trim(), date: dispatchDay }).lean();
  if (slot) {
    const headroom = slot.maxCapacity - slot.bookedQuantity;
    checks.push({
      id: 'slot',
      label: `Daily booking capacity at ${booking.sourceStation} on ${dispatchDay}`,
      status: headroom >= 0 ? 'ok' : 'blocked',
      detail: `${slot.bookedQuantity} of ${slot.maxCapacity} t reserved (this booking included).`,
      source: 'AFIS station daily slot reservations',
      asOf: new Date((slot as any).updatedAt).toISOString(),
    });
  } else {
    checks.push({
      id: 'slot', label: `Daily booking capacity at ${booking.sourceStation}`, status: 'unknown',
      detail: 'No slot reservation record for this booking date (booking predates capacity tracking or used an unrecognised station).',
      source: 'AFIS station daily slot reservations',
    });
  }
  missingData.push('Siding, yard and train-path availability are not available to AFIS; capacity reflects booking reservations only.');

  // 4. Delivery window feasibility (network distance at a stated planning speed)
  // Same network as the planning assessment and the OR-Tools run (stored rail edges, else hubs.json).
  const { graph, summary: network } = await loadPlanningNetwork();
  const hubs = network.source === 'hubs-json';
  const route = dijkstra(normalizeStation(booking.sourceStation), normalizeStation(booking.destinationStation), { graph });
  const routeKm = Math.round(route.totalDistance * 10) / 10;
  if (!route.found) {
    checks.push({
      id: 'transit', label: 'Delivery window', status: 'unknown',
      detail: `No path between ${booking.sourceStation} and ${booking.destinationStation} on ${network.phrase}.`,
      source: hubs ? 'AFIS network graph (hubs.json)' : network.sourceText,
    });
  } else if (!booking.requiredDeliveryDate) {
    missingData.push('Required delivery date (booking created before the field existed).');
    checks.push({
      id: 'transit', label: 'Delivery window', status: 'unknown',
      detail: `${routeKm} km; no required delivery date recorded.`,
      source: hubs ? 'AFIS network graph (hubs.json)' : network.sourceText,
    });
  } else {
    const transitDays = routeKm / PLANNING_SPEED_KMPH / 24;
    const windowDays = (new Date(booking.requiredDeliveryDate).getTime() - new Date(booking.preferredDate).getTime()) / DAY_MS;
    const margin = windowDays - transitDays;
    checks.push({
      id: 'transit',
      label: 'Delivery window',
      status: margin >= 1 ? 'ok' : margin >= 0 ? 'warning' : 'blocked',
      detail: `${routeKm} km ≈ ${transitDays.toFixed(1)} day(s) at an assumed ${PLANNING_SPEED_KMPH} km/h; customer allows ${windowDays.toFixed(0)} day(s) from dispatch.`,
      source: `${hubs ? 'AFIS network graph' : network.sourceText}; planning speed assumption (${PLANNING_SPEED_KMPH} km/h), not a timetable`,
    });
  }

  // 5. Customer company verification
  if (customer && customer.companyVerificationStatus && customer.companyVerificationStatus !== 'verified') {
    checks.push({
      id: 'company',
      label: 'Customer company verification',
      status: 'warning',
      detail: `Company verification status is "${customer.companyVerificationStatus}".`,
      source: 'AFIS company profile',
    });
  }

  // Rule-based recommendation: summarises the checks; never a probability.
  const blocked = checks.filter((c) => c.status === 'blocked');
  const warnings = checks.filter((c) => c.status === 'warning');
  const unknowns = checks.filter((c) => c.status === 'unknown');
  let recommendation: { action: string; summary: string; reasons: string[] };
  if (blocked.length) {
    recommendation = {
      action: 'offer-or-defer',
      summary: 'At least one check fails as requested. Consider a partial or revised offer, or defer.',
      reasons: blocked.map((c) => `${c.label}: ${c.detail}`),
    };
  } else if (warnings.length || unknowns.length) {
    recommendation = {
      action: 'review',
      summary: 'No check fails outright, but some need operator judgement or lack data.',
      reasons: [...warnings, ...unknowns].map((c) => `${c.label}: ${c.detail}`),
    };
  } else {
    recommendation = {
      action: 'approve',
      summary: 'All checks AFIS can evaluate pass.',
      reasons: checks.map((c) => `${c.label}: ${c.detail}`),
    };
  }

  // Customer history (this customer only)
  const history = customer?._id
    ? await FreightRequest.aggregate([
        { $match: { userId: new mongoose.Types.ObjectId(String(customer._id)) } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
    : [];

  return {
    booking: booking.toObject(),
    customer: customer
      ? {
          id: customer._id,
          name: customer.name,
          email: customer.email,
          company: customer.company,
          companyVerificationStatus: customer.companyVerificationStatus,
          businessRegistrationNumber: customer.businessRegistrationNumber,
          taxIdentifier: customer.taxIdentifier,
          customerSince: customer.createdAt,
          bookingsByStatus: Object.fromEntries(history.map((h: any) => [h._id, h.count])),
        }
      : null,
    urgency: scoreUrgency(booking, now),
    exceptions: exceptionsFor(booking, now),
    checks,
    missingData,
    recommendation: { ...recommendation, basis: 'rule-based summary of the checks above; not a model prediction' },
    wagonRequirement: { now: wagonNow, atBooking: booking.wagonRequirement || null },
    tariff: booking.tariffBreakdown
      ? {
          estimatedCost: booking.estimatedCost,
          rateSource: booking.tariffBreakdown.rateSource,
          rateVersion: booking.tariffBreakdown.rateVersion,
          officialRailwayTariff: booking.tariffBreakdown.officialRailwayTariff,
          distanceSource: booking.tariffBreakdown.distanceSource,
        }
      : null,
    dataTimestamps: {
      generatedAt: now.toISOString(),
      bookingUpdatedAt: booking.updatedAt?.toISOString(),
      wagonRecordsAsOf: wagonAsOf,
      wagonRequirementAtBooking: booking.wagonRequirement?.computedAt,
      slotAsOf: slot ? new Date((slot as any).updatedAt).toISOString() : undefined,
    },
  };
}
