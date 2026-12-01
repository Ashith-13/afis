/**
 * Decision support: APPROVE / AWAIT / REJECT / REVIEW from recorded evidence only.
 * Feasible vs delayed vs infeasible, missing and stale data, configured planning durations,
 * waiting states, and the rule that missing data is never treated as proof of impossibility.
 */
jest.unmock('../models/User');

import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import Company from '../models/Company';
import FreightRequest from '../models/FreightRequest';
import env from '../config/env';
import { getDecisionRecommendation } from '../services/decisionRecommendationService';
import { dijkstra } from '../services/routeOptimizationService';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-11-02T06:00:00.000Z');
let seq = 0;

const wagon = (fields: Record<string, unknown>) => ({
  wagonNumber: `DEC${String(++seq).padStart(6, '0')}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: 'Mumbai', ...fields,
});

async function company(verificationStatus = 'verified') {
  return Company.create({ name: `Buyer ${++seq}`, normalizedName: `buyer ${seq}`, customerId: `AFIS-CUST-${String(seq).padStart(10, '0')}`, verificationStatus });
}

async function booking(fields: Record<string, unknown> = {}) {
  const c = fields.companyId ? null : await company();
  return FreightRequest.create({
    userId: new mongoose.Types.ObjectId(), companyId: c?._id, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS',
    quantity: 300, preferredDate: new Date(NOW.getTime() + 3 * DAY), requiredDeliveryDate: new Date(NOW.getTime() + 10 * DAY),
    status: 'pending', ...fields,
  });
}

/** Wagon records must look fresh relative to NOW, otherwise positioning is flagged stale. */
async function freshen() {
  await Wagon.collection.updateMany({}, { $set: { updatedAt: new Date(NOW.getTime() - HOUR) } });
}

const check = (r: any, id: string) => r.checks.find((c: any) => c.id === id);

describe('getDecisionRecommendation', () => {
  it('recommends approval when recorded wagons and the timeline support it, and says what was not evaluated', async () => {
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    await freshen();
    const b = await booking();
    const r: any = await getDecisionRecommendation(String(b._id), NOW);

    expect(r.recommendation).toBe('approve');
    expect(r.basis).toMatch(/not a probability and not an authorisation/);
    expect(check(r, 'company').outcome).toBe('pass');
    expect(check(r, 'availability')).toEqual(expect.objectContaining({ outcome: 'pass', basis: 'recorded' }));
    expect(check(r, 'positioning').outcome).toBe('pass');
    expect(check(r, 'formation').outcome).toBe('not-evaluated');
    expect(check(r, 'train-path').outcome).toBe('not-evaluated');
    expect(check(r, 'route').outcome).toBe('pass');
    expect(r.timeline.excludedSteps).toEqual(['Rake formation, shunting, inspection', 'Loading preparation and loading']);
    // Unknown formation and loading durations are not zero time: no dispatch date, delivery window or
    // margin is promised, only a "not before" bound with the best-case slack.
    expect(r.timeline.estimateComplete).toBe(false);
    expect(r.timeline.estimatedDispatch).toBeNull();
    expect(r.timeline.earliestDispatch).toBe(new Date(b.preferredDate as Date).toISOString());
    expect(r.timeline.estimatedDeliveryLatest).toBeNull();
    expect(r.timeline.deliveryMarginDays).toBeNull();
    expect(r.timeline.bestCaseMarginDays).toBeGreaterThan(0);
    expect(check(r, 'delivery').outcome).toBe('review');
    expect(check(r, 'delivery').detail).toMatch(/^Cannot be confirmed: .*not before .*no upper bound/);
    expect(r.headline).toMatch(/delivery date cannot be confirmed/);
    expect(r.missingData).toEqual(expect.arrayContaining(['Locomotive, crew and train-path availability.', 'Rake formation, shunting and inspection durations.']));
    expect(JSON.stringify(r)).not.toMatch(/probability"|confidence/i);
  });

  it('asks for review instead of approval when the company is unverified', async () => {
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    await freshen();
    const c = await company('pending');
    const r: any = await getDecisionRecommendation(String((await booking({ companyId: c._id }))._id), NOW);
    expect(check(r, 'company').outcome).toBe('review');
    expect(r.recommendation).toBe('review');
    expect(r.headline).toMatch(/once the manual steps/);
  });

  it('recommends a delayed option with a calculated timeline when wagons must come from far away', async () => {
    await Wagon.insertMany([wagon({}), wagon({}), wagon({ currentLocation: 'Delhi' }), wagon({ currentLocation: 'Delhi' }), wagon({ currentLocation: 'Delhi' })]);
    await freshen();
    const b = await booking({ preferredDate: new Date(NOW.getTime() + 1 * DAY) });
    const r: any = await getDecisionRecommendation(String(b._id), NOW);

    expect(r.recommendation).toBe('await');
    expect(check(r, 'availability').outcome).toBe('fail');
    const positioningHours = dijkstra('Delhi', 'Mumbai').totalDistance / 25;
    const lastArrival = new Date(NOW.getTime() + positioningHours * HOUR);
    expect(r.timeline.steps[0]).toEqual(expect.objectContaining({ label: 'Last wagon reaches the origin', at: lastArrival.toISOString(), basis: 'estimated' }));
    // No formation/loading duration recorded: the last arrival is only the earliest possible dispatch.
    expect(r.timeline.earliestDispatch).toBe(lastArrival.toISOString());
    expect(r.timeline.estimatedDispatch).toBeNull();
    expect(r.proposal.proposedDispatchDate).toBe(lastArrival.toISOString().slice(0, 10));
    expect(r.proposal.lowerBound).toBe(true);
    expect(r.proposal.revisedDeliveryLatest).toBeNull();
    expect(r.headline).toMatch(/dispatch not before \d{4}-\d{2}-\d{2} \(at least \d+ day\(s\) later/);
    expect(r.proposal.delayDays).toBeGreaterThanOrEqual(1);
    expect(r.reasons.join(' ')).toMatch(/must come from Delhi/);
    expect(r.reasons.join(' ')).toMatch(/lower bounds: Rake formation, shunting, inspection, Loading preparation and loading have no recorded duration/);
    expect(r.timeline.estimatedDeliveryLatest).toBeNull(); // no observed transits: no invented upper bound
  });

  it('adds configured formation and loading durations in sequence, without double counting', async () => {
    await Wagon.insertMany([wagon({}), wagon({}), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' })]);
    await freshen();
    const b = await booking({ preferredDate: new Date(NOW.getTime() + 2 * HOUR) });
    const saved = { f: env.PLANNING_RAKE_FORMATION_HOURS, l: env.PLANNING_LOADING_HOURS };
    (env as any).PLANNING_RAKE_FORMATION_HOURS = 6;
    (env as any).PLANNING_LOADING_HOURS = 4;
    try {
      const r: any = await getDecisionRecommendation(String(b._id), NOW);
      const arrival = NOW.getTime() + (dijkstra('Pune', 'Mumbai').totalDistance / 25) * HOUR;
      expect(r.timeline.estimatedDispatch).toBe(new Date(arrival + 10 * HOUR).toISOString());
      expect(r.timeline.estimateComplete).toBe(true);
      expect(check(r, 'formation')).toEqual(expect.objectContaining({ outcome: 'pass', basis: 'configured-assumption' }));
      expect(r.timeline.excludedSteps).toEqual([]);
      expect(r.proposal.lowerBound).toBe(false);
      expect(r.headline).toMatch(/dispatch around/);
      const transit = dijkstra('Mumbai', 'Delhi').totalDistance / 25;
      expect(r.timeline.estimatedDeliveryEarliest).toBe(new Date(arrival + (10 + transit) * HOUR).toISOString());
    } finally {
      (env as any).PLANNING_RAKE_FORMATION_HOURS = saved.f;
      (env as any).PLANNING_LOADING_HOURS = saved.l;
    }
  });

  it('recommends rejection only for an established critical constraint', async () => {
    // Petroleum needs tank wagons; the fleet records none and none has an unrecorded release.
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    await freshen();
    const r: any = await getDecisionRecommendation(String((await booking({ commodityType: 'Petroleum' }))._id), NOW);
    expect(r.recommendation).toBe('reject');
    expect(r.reasons.join(' ')).toMatch(/No compatible wagon is recorded in the fleet for Petroleum/);
    expect(r.nextAction).toMatch(/Confirm with a reason/);

    const rejectedCompany = await company('rejected');
    const r2: any = await getDecisionRecommendation(String((await booking({ companyId: rejectedCompany._id }))._id), NOW);
    expect(r2.recommendation).toBe('reject');
    expect(r2.reasons).toContain('The customer company failed verification.');
  });

  it('never treats missing release data as proof of impossibility', async () => {
    await Wagon.insertMany([wagon({ wagonType: 'BTPN', status: 'in-transit' }), wagon({})]);
    await freshen();
    const r: any = await getDecisionRecommendation(String((await booking({ commodityType: 'Petroleum' }))._id), NOW);
    expect(r.recommendation).toBe('review');
    expect(r.reasons.join(' ')).toMatch(/unknown, not impossible/);
    expect(r.proposal).toBeNull(); // no waiting duration is manufactured
  });

  it('flags stale wagon locations and contradictory timelines', async () => {
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    await Wagon.collection.updateMany({}, { $set: { updatedAt: new Date(NOW.getTime() - 5 * DAY) } });
    // Required delivery before the transit could possibly end.
    const b = await booking({ requiredDeliveryDate: new Date(NOW.getTime() + 3.5 * DAY) });
    const r: any = await getDecisionRecommendation(String(b._id), NOW);
    expect(check(r, 'positioning').outcome).toBe('review');
    expect(check(r, 'positioning').detail).toMatch(/older than 24 h/);
    expect(r.missingData.join(' ')).toMatch(/Fresh wagon location data/);
    expect(check(r, 'delivery').outcome).toBe('fail');
    expect(r.recommendation).toBe('review');
    expect(r.headline).toMatch(/transit estimate misses the required delivery date/);
  });

  it('distinguishes the three kinds of waiting and recommends approval once resources are ready', async () => {
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    await freshen();
    const waitingForWagons = await booking({ status: 'awaiting-resources' });
    const ready: any = await getDecisionRecommendation(String(waitingForWagons._id), NOW);
    expect(ready.statusLabel).toBe('Awaiting wagon availability (customer agreed to wait)');
    expect(ready.recommendation).toBe('approve');

    const offered = await booking({
      status: 'offered',
      currentOffer: { kind: 'delay', version: 2, offeredQuantity: 300, offeredDispatchDate: new Date(NOW.getTime() + 5 * DAY), reason: 'Waiting for wagons', offeredAt: NOW },
    });
    const awaiting: any = await getDecisionRecommendation(String(offered._id), NOW);
    expect(awaiting.statusLabel).toBe('Awaiting customer response (offer)');
    expect(awaiting.recommendation).toBe('none');
    expect(awaiting.nextAction).toMatch(/offer v2\. Silence is never consent/);

    await FreightRequest.updateOne({ _id: offered._id }, { $set: { 'currentOffer.staleAt': NOW, 'currentOffer.staleReason': 'availability changed' } });
    const stale: any = await getDecisionRecommendation(String(offered._id), NOW);
    expect(stale.recommendation).toBe('review');
    expect(check(stale, 'history').detail).toMatch(/stale \(availability changed\)/);

    const deferred: any = await getDecisionRecommendation(String((await booking({ status: 'deferred' }))._id), NOW);
    expect(deferred.statusLabel).toBe('Deferred (operator review condition)');
  });

  it('cannot evaluate what it has no data for', async () => {
    const r: any = await getDecisionRecommendation(String((await booking({ unit: 'containers', quantity: 10 }))._id), NOW);
    expect(r.recommendation).toBe('review');
    expect(check(r, 'wagons').outcome).toBe('not-evaluated');
    expect(check(r, 'requirements').detail).toMatch(/quantity in tonnes/);
  });
});
