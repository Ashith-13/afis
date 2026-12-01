/**
 * Evidence-based decision support for one booking: APPROVE, AWAIT, REJECT or REVIEW.
 *
 * Built only from AFIS records: the booking, its company, the decision-context checks and the
 * per-booking planning assessment. Every check says whether it passed, failed, needs review or
 * could not be evaluated, with its evidence, source, timestamp and basis (recorded / estimated /
 * configured assumption / missing). The timeline includes a step only when its duration is
 * recorded or configured; nothing is guessed. The result is a recommendation for an authorised
 * operator, never an authorisation, and never a probability.
 */
import mongoose from 'mongoose';
import FreightRequest, { FreightStatus } from '../models/FreightRequest';
import Company from '../models/Company';
import env from '../config/env';
import { getDecisionContext, PLANNING_SPEED_KMPH } from './operatorQueueService';
import { getBookingPlan, PlanError } from './bookingPlanService';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type CheckOutcome = 'pass' | 'fail' | 'review' | 'not-evaluated';
export type EvidenceBasis = 'recorded' | 'estimated' | 'configured-assumption' | 'manual' | 'missing';

export interface DecisionCheck {
  id: string;
  label: string;
  outcome: CheckOutcome;
  detail: string;
  source: string;
  basis: EvidenceBasis;
  asOf?: string;
}

export interface TimelineStep {
  label: string;
  hours: number | null;
  at?: string;
  basis: EvidenceBasis;
  note?: string;
}

export type Recommendation = 'approve' | 'await' | 'reject' | 'review' | 'none';

/** Plain-language labels for the three different kinds of waiting. */
export const WAITING_LABELS: Partial<Record<FreightStatus, string>> = {
  'info-requested': 'Awaiting customer response (information)',
  offered: 'Awaiting customer response (offer)',
  'awaiting-resources': 'Awaiting wagon availability (customer agreed to wait)',
  deferred: 'Deferred (operator review condition)',
};

const DECIDABLE: FreightStatus[] = ['pending', 'deferred', 'awaiting-resources'];
const round1 = (n: number) => Math.round(n * 10) / 10;
const iso = (d: Date) => d.toISOString();
const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

export async function getDecisionRecommendation(bookingId: string, now: Date = new Date()) {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
  const booking = await FreightRequest.findById(bookingId).lean();
  if (!booking) return null;

  const context = await getDecisionContext(bookingId, now);
  let plan: any = null;
  let planUnavailable: string | null = null;
  try {
    plan = await getBookingPlan(bookingId, now);
  } catch (e) {
    if (e instanceof PlanError) planUnavailable = e.message;
    else throw e;
  }
  const company = booking.companyId ? await Company.findById(booking.companyId).lean() : null;

  const checks: DecisionCheck[] = [];
  const missingData = new Set<string>([...(context?.missingData || []), ...(plan?.missingData || [])]);
  const ctxCheck = (id: string) => context?.checks.find((c) => c.id === id);

  // 1. Company profile and verification (authoritative Company record when present).
  const verification = company?.verificationStatus || (context?.customer as any)?.companyVerificationStatus || 'unverified';
  checks.push({
    id: 'company',
    label: 'Company verification',
    outcome: verification === 'verified' ? 'pass' : verification === 'rejected' ? 'fail' : 'review',
    detail: `${company?.name || (context?.customer as any)?.company || 'Customer'}: verification ${verification}${company?.rejectionReason ? ` (${company.rejectionReason})` : ''}.`,
    source: company ? 'AFIS company record' : 'AFIS customer profile (legacy, no company record)',
    basis: 'recorded',
    asOf: company?.verifiedAt ? iso(new Date(company.verifiedAt)) : undefined,
  });

  // 2. Exact requirements on record.
  const requirementGaps = [
    !booking.preferredDate ? 'dispatch date' : null,
    !booking.requiredDeliveryDate ? 'required delivery date' : null,
    booking.unit && booking.unit !== 'tonnes' ? `quantity in tonnes (recorded in ${booking.unit})` : null,
  ].filter(Boolean) as string[];
  checks.push({
    id: 'requirements',
    label: 'Freight requirements on record',
    outcome: requirementGaps.length ? 'review' : 'pass',
    detail: requirementGaps.length
      ? `Missing: ${requirementGaps.join(', ')}.`
      : `${booking.quantity} ${booking.unit || 'tonnes'} of ${booking.commodityType}, ${booking.sourceStation} → ${booking.destinationStation}.`,
    source: 'Booking record',
    basis: 'recorded',
    asOf: booking.updatedAt ? iso(new Date(booking.updatedAt)) : undefined,
  });
  // Avoid repeating gaps the decision context or planning assessment already reported.
  for (const gap of requirementGaps) {
    const key = gap.startsWith('quantity') ? 'tonnes' : gap;
    if (![...missingData].some((m) => m.toLowerCase().includes(key))) missingData.add(`Booking ${gap} not recorded.`);
  }

  // 3-6. Wagons: compatibility, confirmed vs predicted, shortage, positioning.
  const primary = plan?.plannable ? plan.options.find((o: any) => o.wagonType === plan.primaryWagonType) : null;
  if (!plan?.plannable) {
    checks.push({
      id: 'wagons',
      label: 'Compatible wagons and capacity',
      outcome: 'not-evaluated',
      detail: planUnavailable || plan?.reason || 'The planning assessment could not be computed.',
      source: 'AFIS planning assessment',
      basis: 'missing',
    });
  } else {
    const others = plan.options.filter((o: any) => o.wagonType !== primary.wagonType).map((o: any) => `${o.wagonType} (${o.wagonsRequired} needed, ${o.status})`);
    checks.push({
      id: 'compatibility',
      label: 'Required wagons and compatible types',
      outcome: 'pass',
      detail: `${primary.wagonsRequired} × ${primary.wagonType} at ${primary.payloadTonnes} t each (${primary.payloadSource === 'fleet-records' ? 'median recorded capacity' : 'reference payload table'}).${others.length ? ` Other compatible types: ${others.join('; ')}.` : ''}`,
      source: 'AFIS wagon requirement (fleet records / reference table)',
      basis: primary.payloadSource === 'fleet-records' ? 'recorded' : 'configured-assumption',
    });
    const covered = primary.coveredByDispatch;
    checks.push({
      id: 'availability',
      label: 'Wagons ready by the requested dispatch',
      outcome:
        primary.status === 'covered-confirmed' ? 'pass'
        : primary.status === 'covered-with-predictions' ? 'review'
        : 'fail',
      detail: `${covered.confirmed} confirmed + ${covered.predicted} predicted of ${primary.wagonsRequired} needed by the requested dispatch${primary.heldForEarlierBookings ? `; ${primary.heldForEarlierBookings} held for earlier bookings` : ''}${primary.shortageAtDispatch ? `; short by ${primary.shortageAtDispatch}` : ''}${primary.fleetShortfall ? `; ${primary.fleetShortfall} cannot be found in the recorded fleet` : ''}.`,
      source: 'AFIS wagon records (operator-entered / imported; not FOIS-verified)',
      basis: covered.predicted ? 'estimated' : 'recorded',
      asOf: plan.dataTimestamps?.wagons || undefined,
    });
    const wagonAgeHours = plan.dataTimestamps?.wagons ? (now.getTime() - Date.parse(plan.dataTimestamps.wagons)) / HOUR_MS : null;
    const stale = wagonAgeHours === null || wagonAgeHours > env.WAGON_DATA_MAX_AGE_HOURS;
    checks.push({
      id: 'positioning',
      label: 'Wagon locations and positioning',
      outcome: stale ? 'review' : primary.positioningMoves ? 'review' : 'pass',
      detail: `${primary.positioningMoves} wagon(s) to position, ${primary.positioningKm} km empty running at the ${PLANNING_SPEED_KMPH} km/h planning speed. Locations are recorded positions, not live tracking${wagonAgeHours === null ? '; their age is unknown' : `; newest record is ${round1(wagonAgeHours)} h old${stale ? ` (older than ${env.WAGON_DATA_MAX_AGE_HOURS} h: confirm before relying on it)` : ''}`}.`,
      source: plan.network && plan.network.source !== 'hubs-json' ? `AFIS wagon records + ${plan.network.sourceText}` : 'AFIS wagon records + network graph (hubs.json)',
      basis: 'estimated',
      asOf: plan.dataTimestamps?.wagons || undefined,
    });
    if (stale) missingData.add(`Fresh wagon location data (records older than ${env.WAGON_DATA_MAX_AGE_HOURS} h or undated).`);
  }

  // 7. Rake formation, shunting, inspection; loading.
  const formationHours = env.PLANNING_RAKE_FORMATION_HOURS;
  const loadingHours = env.PLANNING_LOADING_HOURS;
  checks.push({
    id: 'formation',
    label: 'Rake formation, shunting and inspection',
    outcome: formationHours === undefined ? 'not-evaluated' : 'pass',
    detail: formationHours === undefined
      ? 'No recorded or configured formation/shunting/inspection duration; excluded from the estimate.'
      : `${formationHours} h (configured planning assumption, not a measured value).`,
    source: formationHours === undefined ? 'none' : 'PLANNING_RAKE_FORMATION_HOURS',
    basis: formationHours === undefined ? 'missing' : 'configured-assumption',
  });
  if (formationHours === undefined) missingData.add('Rake formation, shunting and inspection durations.');

  // 8. Loading and siding capacity.
  const slot = ctxCheck('slot');
  checks.push({
    id: 'loading',
    label: 'Loading capacity on the dispatch date',
    outcome: !slot ? 'not-evaluated' : slot.status === 'ok' ? 'pass' : slot.status === 'blocked' ? 'fail' : 'not-evaluated',
    detail: `${slot?.detail || 'No reservation record.'} Loading duration: ${loadingHours === undefined ? 'not recorded or configured (excluded)' : `${loadingHours} h (configured assumption)`}. Siding availability is not available to AFIS.`,
    source: slot?.source || 'AFIS station daily slot reservations',
    basis: 'recorded',
    asOf: slot?.asOf,
  });
  if (loadingHours === undefined) missingData.add('Loading preparation and loading duration.');

  // Handling and hazardous goods (manual procedures; never cleared by AFIS).
  const handling = ctxCheck('handling');
  if (handling) {
    checks.push({ id: 'handling', label: handling.label, outcome: handling.status === 'ok' ? 'pass' : 'review', detail: handling.detail, source: handling.source, basis: 'recorded' });
  }
  if (ctxCheck('hazardous')) {
    checks.push({
      id: 'hazardous',
      label: 'Hazardous goods',
      outcome: 'review',
      detail: 'Declared hazardous goods. The authorised dangerous-goods procedure must be completed manually; AFIS does not establish regulatory clearance.',
      source: 'Booking handling requirements',
      basis: 'manual',
    });
  }

  // 9. Locomotive, crew, train path; route.
  checks.push({
    id: 'train-path',
    label: 'Locomotive, crew and train path',
    outcome: 'not-evaluated',
    detail: 'No locomotive, crew or train-path data source is connected to AFIS.',
    source: 'none',
    basis: 'missing',
  });
  missingData.add('Locomotive, crew and train-path availability.');
  const routeFound = plan?.plannable ? Boolean(plan.delivery?.routeFound) : null;
  checks.push({
    id: 'route',
    label: 'Route on the rail network',
    outcome: routeFound === null ? 'not-evaluated' : routeFound ? 'pass' : 'fail',
    detail: routeFound
      ? `${plan.delivery.distanceKm} km shortest path; ${plan.routes.length} alternative(s) listed. Route restrictions are not recorded in AFIS.`
      : routeFound === false ? `No path between ${plan.origin} and ${plan.destination} on ${plan.network?.phrase || 'the AFIS network graph'}.` : 'Not evaluated (no planning assessment).',
    source: plan?.network?.sourceText || 'AFIS network graph (hubs.json corridors)',
    basis: 'recorded',
  });

  // 10. Timeline: only steps with recorded/configured durations are included.
  const timeline: any = plan?.plannable && primary && routeFound
    ? buildTimeline({ booking, plan, coverage: primary, wagons: plan.rakeCandidate?.wagons || [], now })
    : null;
  const margin = timeline?.deliveryMarginDays;
  const bestCase = timeline?.bestCaseMarginDays;
  const deliveryOutcome: CheckOutcome = !timeline || bestCase === null || bestCase === undefined
    ? 'not-evaluated'
    : bestCase < 0
      ? 'fail' // late even if every unknown step took no time
      : !timeline.estimateComplete
        ? 'review' // cannot be confirmed until the missing durations are known
        : margin! >= 1 ? 'pass' : margin! >= 0 ? 'review' : 'fail';
  checks.push({
    id: 'delivery',
    label: 'Delivery by the required date',
    outcome: deliveryOutcome,
    detail: !timeline
      ? 'Not evaluated: no complete planning estimate.'
      : !timeline.earliestDispatch
        ? 'No dispatch estimate: the rake cannot be completed from the recorded fleet.'
        : !timeline.requiredDelivery
          ? `${timeline.estimateComplete ? 'Estimated dispatch' : 'Dispatch not before'} ${ymd(timeline.earliestDispatch)}; no required delivery date recorded.`
          : !timeline.estimateComplete
            ? bestCase! < 0
              ? `Late even in the best case: the earliest possible delivery ${ymd(timeline.estimatedDeliveryEarliest)} is ${Math.abs(bestCase!)} day(s) after the required ${ymd(timeline.requiredDelivery)}, before adding ${timeline.excludedSteps.join(', ')}.`
              : `Cannot be confirmed: ${timeline.excludedSteps.join(', ')} have no recorded duration. Delivery is not before ${ymd(timeline.estimatedDeliveryEarliest)} (best case ${bestCase} day(s) before the required ${ymd(timeline.requiredDelivery)}); there is no upper bound until those durations are known.`
            : `Estimated delivery ${ymd(timeline.estimatedDeliveryEarliest)}${timeline.estimatedDeliveryLatest ? `–${ymd(timeline.estimatedDeliveryLatest)}` : ''} vs required ${ymd(timeline.requiredDelivery)} (${margin} day(s) margin).`,
    source: 'AFIS planning assessment',
    basis: 'estimated',
  });

  // 12. History and unresolved items.
  const openInfo = (booking.infoRequests || []).filter((r: any) => !r.respondedAt).length;
  const openDisc = (booking.discrepancies || []).filter((d: any) => d.status === 'open').length;
  const offer: any = booking.currentOffer;
  const offerIssue = offer && !offer.response && (offer.staleAt || offer.expiredAt || (offer.responseDeadline && Date.parse(offer.responseDeadline) < now.getTime()))
    ? `Open offer v${offer.version ?? 1} is ${offer.staleAt ? `stale (${offer.staleReason})` : 'past its response deadline'}.`
    : null;
  const agreementStale = booking.waitAgreement?.staleAt ? `Wait agreement no longer holds: ${booking.waitAgreement.staleReason}.` : null;
  checks.push({
    id: 'history',
    label: 'Outstanding items and history',
    outcome: openInfo || openDisc || offerIssue || agreementStale ? 'review' : 'pass',
    detail: [
      `${(booking.decisions || []).length} recorded decision(s).`,
      openInfo ? `${openInfo} unanswered information request(s).` : null,
      openDisc ? `${openDisc} open discrepancy report(s).` : null,
      offerIssue,
      agreementStale,
    ].filter(Boolean).join(' '),
    source: 'Booking decision history',
    basis: 'recorded',
  });

  // ── Recommendation ─────────────────────────────────────────────────────────
  const result = recommend({ booking, checks, plan, primary, timeline, verification, offer, now });
  return {
    bookingId: String(booking._id),
    bookingRef: booking.bookingRef,
    status: booking.status,
    statusLabel: WAITING_LABELS[booking.status] || booking.status,
    ...result,
    checks,
    timeline,
    missingData: [...missingData],
    assumptions: plan?.assumptions || [],
    notModelled: plan?.notModelled || [],
    planUnavailable,
    plan,
    basis: 'Rule-based recommendation from the checks above. It is not a probability and not an authorisation: an authorised operator decides.',
    computedAt: iso(now),
  };
}

/**
 * Readiness and delivery timeline for one wagon option of a planning assessment (the primary
 * option for the recommendation, any compatible type for allocation alternatives). Only steps with
 * recorded or configured durations are counted; an unknown duration makes the dates lower bounds.
 * Returns null when the plan has no route between origin and destination.
 */
export function buildTimeline(args: { booking: any; plan: any; coverage: any; wagons: any[]; now: Date }) {
  const { booking, plan, coverage, wagons, now } = args;
  if (!plan?.delivery?.routeFound || !plan.delivery.distanceKm) return null;
  const formationHours = env.PLANNING_RAKE_FORMATION_HOURS;
  const loadingHours = env.PLANNING_LOADING_HOURS;
  const requestedDispatch = booking.requestedDispatchDate ? new Date(booking.requestedDispatchDate) : booking.preferredDate ? new Date(booking.preferredDate) : null;
  const currentDispatch = booking.preferredDate ? new Date(booking.preferredDate) : now;
  const ready = coverage.earliestCompleteRake ? new Date(coverage.earliestCompleteRake) : null;
  const lastArrival = (wagons || []).reduce((m: number, w: any) => Math.max(m, Date.parse(w.arrivesAtOrigin)), 0);
  const steps: TimelineStep[] = [];
  steps.push({
    label: 'Last wagon reaches the origin',
    hours: lastArrival ? round1(Math.max(0, lastArrival - now.getTime()) / HOUR_MS) : null,
    at: lastArrival ? iso(new Date(lastArrival)) : undefined,
    basis: lastArrival ? 'estimated' : 'missing',
    note: coverage.fleetShortfall ? `${coverage.fleetShortfall} wagon(s) cannot be sourced from the recorded fleet.` : `Positioning at ${PLANNING_SPEED_KMPH} km/h from recorded locations.`,
  });
  steps.push({ label: 'Rake formation, shunting, inspection', hours: formationHours ?? null, basis: formationHours === undefined ? 'missing' : 'configured-assumption', note: formationHours === undefined ? 'Not recorded; excluded.' : undefined });
  steps.push({ label: 'Loading preparation and loading', hours: loadingHours ?? null, basis: loadingHours === undefined ? 'missing' : 'configured-assumption', note: loadingHours === undefined ? 'Not recorded; excluded.' : undefined });

  const excludedSteps = steps.filter((s) => s.basis === 'missing').map((s) => s.label);
  // With a step of unknown duration the dates below are lower bounds ("not before"), never a promise:
  // an unknown duration is not treated as zero time.
  const estimateComplete = excludedSteps.length === 0;
  let earliestDispatch: Date | null = null;
  if (ready && !coverage.fleetShortfall) {
    // Formation follows the last arrival and loading follows formation: no overlap is double-counted.
    const readyToDepart = (lastArrival || ready.getTime()) + ((formationHours || 0) + (loadingHours || 0)) * HOUR_MS;
    earliestDispatch = new Date(Math.max(readyToDepart, currentDispatch.getTime(), now.getTime()));
  }
  const transitHours = plan.delivery.distanceKm / PLANNING_SPEED_KMPH;
  steps.push({ label: 'Journey to destination', hours: round1(transitHours), basis: 'estimated', note: `${plan.delivery.distanceKm} km at ${PLANNING_SPEED_KMPH} km/h; destination handling not recorded.` });
  const obs = plan.delivery.observed;
  const deliveryEarliest = earliestDispatch
    ? new Date(earliestDispatch.getTime() + (obs ? plan.delivery.distanceKm / obs.speedKmph.fastest : transitHours) * HOUR_MS)
    : null;
  // An upper bound exists only when every step before departure has a known duration.
  const deliveryLatest = estimateComplete && earliestDispatch && obs ? new Date(earliestDispatch.getTime() + (plan.delivery.distanceKm / obs.speedKmph.slowest) * HOUR_MS) : null;
  const required = booking.requiredDeliveryDate ? new Date(booking.requiredDeliveryDate) : null;
  const marginTo = (d: Date) => round1(((required as Date).getTime() - d.getTime()) / DAY_MS);
  return {
    requestedDispatch: requestedDispatch ? iso(requestedDispatch) : null,
    requiredDelivery: required ? iso(required) : null,
    steps,
    estimateComplete,
    /** Lower bound when the estimate is incomplete; the estimate itself when complete. */
    earliestDispatch: earliestDispatch ? iso(earliestDispatch) : null,
    /** Set only when every duration is known, so no consumer can show a lower bound as a date. */
    estimatedDispatch: estimateComplete && earliestDispatch ? iso(earliestDispatch) : null,
    estimatedDeliveryEarliest: deliveryEarliest ? iso(deliveryEarliest) : null,
    estimatedDeliveryLatest: deliveryLatest ? iso(deliveryLatest) : null,
    deliveryWindowBasis: !estimateComplete
      ? `lower bound only: excludes ${excludedSteps.join(', ')} (no recorded durations), so no upper bound`
      : obs ? `observed speeds of ${obs.samples} past transits` : `${PLANNING_SPEED_KMPH} km/h planning assumption only (no upper bound)`,
    delayDaysVsRequestedDispatch: earliestDispatch && requestedDispatch
      ? Math.max(0, Math.round((Date.parse(ymd(earliestDispatch)) - Date.parse(ymd(requestedDispatch))) / DAY_MS))
      : null,
    /** Margin of the estimate; null when the estimate is incomplete. */
    deliveryMarginDays: estimateComplete && deliveryEarliest && required ? marginTo(deliveryLatest || deliveryEarliest) : null,
    /** Margin of the earliest possible delivery: negative means late even in the best case. */
    bestCaseMarginDays: deliveryEarliest && required ? marginTo(deliveryEarliest) : null,
    excludedSteps,
  };
}

function recommend(args: {
  booking: any; checks: DecisionCheck[]; plan: any; primary: any; timeline: any; verification: string; offer: any; now: Date;
}) {
  const { booking, checks, plan, primary, timeline, verification, offer } = args;
  const byId = (id: string) => checks.find((c) => c.id === id);
  const reasons: string[] = [];
  const alternatives: { kind: string; detail: string }[] = [];

  if (!DECIDABLE.includes(booking.status)) {
    const waiting: Record<string, string> = {
      'info-requested': 'Waiting for the customer to answer the information request.',
      offered: offer?.staleAt || offer?.expiredAt
        ? 'The open offer is stale or expired: withdraw it and re-offer, or decide.'
        : `Waiting for the customer's response to offer v${offer?.version ?? 1}. Silence is never consent.`,
    };
    return {
      recommendation: (offer?.staleAt || offer?.expiredAt ? 'review' : 'none') as Recommendation,
      headline: waiting[booking.status] || `No decision needed: the booking is ${booking.status}.`,
      reasons,
      alternatives,
      nextAction: waiting[booking.status] || null,
      proposal: null,
    };
  }

  // Critical constraints that prevent fulfilment.
  if (verification === 'rejected') reasons.push('The customer company failed verification.');
  if (byId('route')?.outcome === 'fail') reasons.push(byId('route')!.detail);
  const fleetHasNothing = primary && primary.fleetShortfall === primary.wagonsRequired;
  const unknownSupply = primary?.excluded?.some((e: any) => /not recorded/.test(e.reason));
  if (fleetHasNothing && !unknownSupply) {
    const anyOther = plan.options.some((o: any) => o.wagonType !== primary.wagonType && o.fleetShortfall < o.wagonsRequired);
    if (!anyOther) reasons.push(`No compatible wagon is recorded in the fleet for ${booking.commodityType}, and none has an unrecorded release that could change this.`);
  }
  if (reasons.length) {
    return {
      recommendation: 'reject' as Recommendation,
      headline: 'Recommend rejection: a critical constraint prevents fulfilment.',
      reasons,
      alternatives,
      nextAction: 'Confirm with a reason if you agree; the customer is notified and the decision is audited.',
      proposal: null,
    };
  }

  // Not enough evidence to recommend anything specific.
  if (!plan?.plannable || !primary) {
    return {
      recommendation: 'review' as Recommendation,
      headline: 'Operator review needed: the planning assessment could not be computed.',
      reasons: [plan?.reason || 'No planning assessment.'],
      alternatives,
      nextAction: 'Request the missing information from the customer or evaluate manually.',
      proposal: null,
    };
  }

  const manualSteps = checks.filter((c) => c.id === 'hazardous' || (c.id === 'company' && c.outcome === 'review')).map((c) => c.detail);
  const slotFail = byId('loading')?.outcome === 'fail';
  const delivery = byId('delivery');

  // Alternatives worth offering before any rejection.
  for (const o of plan.options) {
    if (o.wagonType !== primary.wagonType && (o.status === 'covered-confirmed' || o.status === 'covered-with-predictions')) {
      alternatives.push({ kind: 'other-wagon-type', detail: `${o.wagonsRequired} × ${o.wagonType} could cover the request (${o.status}).` });
    }
  }
  const coverable = primary.coveredByDispatch.confirmed + primary.coveredByDispatch.predicted;
  if (primary.shortageAtDispatch > 0 && coverable > 0 && (!booking.unit || booking.unit === 'tonnes')) {
    alternatives.push({ kind: 'partial', detail: `A partial offer of about ${Math.min(booking.quantity, Math.floor(coverable * primary.payloadTonnes))} t could be met on the requested date.` });
  }

  if (primary.status === 'covered-confirmed' && !slotFail) {
    if (delivery?.outcome === 'fail') {
      return {
        recommendation: 'review' as Recommendation,
        headline: 'Wagons are ready, but the transit estimate misses the required delivery date.',
        reasons: [delivery.detail, 'The transit time is an assumption-based estimate; confirm with the controlling division before refusing.'],
        alternatives: [...alternatives, { kind: 'revised-offer', detail: 'Offer revised delivery terms, or reject with a reason if the date is firm.' }],
        nextAction: 'Decide manually: revised offer or rejection with a reason.',
        proposal: null,
      };
    }
    const unconfirmed = timeline && !timeline.estimateComplete && timeline.excludedSteps.length;
    return {
      recommendation: (manualSteps.length ? 'review' : 'approve') as Recommendation,
      headline: manualSteps.length
        ? 'Capacity and timeline support approval once the manual steps below are completed.'
        : unconfirmed
          ? `Recommend approval of the wagon plan: compatible wagons are recorded as available. The delivery date cannot be confirmed until ${timeline.excludedSteps.join('; ')} have recorded durations${typeof timeline.bestCaseMarginDays === 'number' ? ` (best case ${timeline.bestCaseMarginDays} day(s) before the required date)` : ''}.`
          : 'Recommend approval: compatible wagons are recorded as available and the estimated timeline meets the required date.',
      reasons: [
        byId('availability')!.detail,
        delivery?.detail || '',
        ...manualSteps,
      ].filter(Boolean),
      alternatives,
      nextAction: 'Review the evidence and approve if you agree (the recommendation is not an authorisation).',
      proposal: null,
    };
  }

  if (primary.status === 'covered-with-predictions' && !slotFail) {
    return {
      recommendation: 'review' as Recommendation,
      headline: 'Feasible only if predicted wagon releases happen on time.',
      reasons: [byId('availability')!.detail, 'Confirm the predicted releases before approving.'],
      alternatives,
      nextAction: 'Confirm predicted releases, then approve; or propose a later dispatch.',
      proposal: null,
    };
  }

  // Short on the requested date: can a later, defensible timeline be established?
  if (timeline?.earliestDispatch && primary.fleetShortfall === 0) {
    const why = [
      byId('availability')!.detail,
      ...(plan.rakeCandidate?.wagons || []).filter((w: any) => w.positioningKm > 0).slice(0, 3)
        .map((w: any) => `${w.wagonNumber} must come from ${w.emptyAt} (${w.positioningKm} km).`),
      ...(slotFail ? [byId('loading')!.detail] : []),
    ];
    if (timeline.excludedSteps.length) why.push(`The dates are lower bounds: ${timeline.excludedSteps.join(', ')} have no recorded duration, so the real wait may be longer.`);
    if (/older than|unknown/.test(byId('positioning')?.detail || '')) why.push('Wagon location records may be stale: confirm positions before proposing.');
    const lowerBound = !timeline.estimateComplete;
    return {
      recommendation: 'await' as Recommendation,
      headline: lowerBound
        ? `Recommend a delayed option: dispatch not before ${ymd(timeline.earliestDispatch)} (at least ${timeline.delayDaysVsRequestedDispatch} day(s) later than requested; formation and loading durations unknown), subject to customer consent.`
        : `Recommend a delayed option: dispatch around ${ymd(timeline.earliestDispatch)} (${timeline.delayDaysVsRequestedDispatch} day(s) later than requested), subject to customer consent.`,
      reasons: why,
      alternatives,
      nextAction: lowerBound
        ? 'Confirm formation and loading times, then propose the delayed option; approve only after the customer agrees and the resources are confirmed.'
        : 'Propose the delayed option to the customer; approve only after they agree and the resources are confirmed.',
      proposal: {
        proposedDispatchDate: ymd(timeline.earliestDispatch),
        /** True when the dispatch and delivery dates are "not before" bounds, not estimates. */
        lowerBound,
        excludedSteps: timeline.excludedSteps,
        revisedDeliveryEarliest: timeline.estimatedDeliveryEarliest,
        revisedDeliveryLatest: timeline.estimatedDeliveryLatest,
        delayDays: timeline.delayDaysVsRequestedDispatch,
        deliveryMarginDays: timeline.deliveryMarginDays,
        bestCaseMarginDays: timeline.bestCaseMarginDays,
      },
    };
  }

  // Shortfall the recorded fleet cannot close: no waiting duration can be defended.
  return {
    recommendation: 'review' as Recommendation,
    headline: 'No defensible timeline: the recorded fleet cannot complete the rake and release data is missing.',
    reasons: [
      byId('availability')!.detail,
      ...(unknownSupply ? ['Some compatible wagons have no recorded release time or place; their availability is unknown, not impossible.'] : []),
    ],
    alternatives,
    nextAction: 'Offer a partial quantity, request information, defer with a review condition, or reject with a reason.',
    proposal: null,
  };
}
