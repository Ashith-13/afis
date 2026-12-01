/**
 * Per-booking planning assessment: confirmed vs predicted supply, exclusions, positioning,
 * earlier commitments, shortage and waiting time, delivery uncertainty, route alternatives.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import operationsRoutes from '../routes/operationsRoutes';
import { getBookingPlan, MIN_TRANSIT_SAMPLES } from '../services/bookingPlanService';
import { dijkstra } from '../services/routeOptimizationService';
import { PLANNING_SPEED_KMPH } from '../services/operatorQueueService';
import env from '../config/env';
import { testUtils } from './setup';

const app = express();
app.use(express.json());
app.use('/api/operations', operationsRoutes);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-11-02T06:00:00.000Z');
const userId = new mongoose.Types.ObjectId();
let seq = 0;

function wagon(fields: Record<string, unknown>) {
  seq += 1;
  return { wagonNumber: `TBOXN${String(seq).padStart(5, '0')}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: 'Mumbai', ...fields };
}

function booking(fields: Record<string, unknown>) {
  return FreightRequest.create({
    userId, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS',
    quantity: 300, preferredDate: new Date(NOW.getTime() + 3 * DAY), priority: 'Medium', status: 'pending', ...fields,
  });
}

const km = (a: string, b: string) => dijkstra(a, b).totalDistance;

describe('getBookingPlan', () => {
  it('forms the rake from confirmed wagons, positioning the nearest ones, and lists every exclusion', async () => {
    await Wagon.insertMany([
      wagon({}), wagon({}), wagon({}),                                              // 3 at the origin
      wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }),       // 192 km away
      wagon({ currentLocation: 'Surat' }),                                          // 263 km away (not needed)
      wagon({ nextMaintenanceDue: new Date(NOW.getTime() + 2 * DAY) }),             // due before the trip ends
      wagon({ status: 'maintenance' }),                                             // end date unknown
      wagon({ currentLocation: 'Atlantis' }),                                       // not on the network
      wagon({ status: 'in-transit' }),                                              // release not recorded
    ]);
    const b = await booking({});

    const plan: any = await getBookingPlan(String(b._id), NOW);
    expect(plan.plannable).toBe(true);
    expect(plan.origin).toBe('Mumbai');
    expect(plan.destination).toBe('Delhi');
    expect(plan.primaryWagonType).toBe('BOXN');

    const boxn = plan.options.find((o: any) => o.wagonType === 'BOXN');
    expect(boxn).toEqual(expect.objectContaining({
      wagonsRequired: 5, confirmedAtOrigin: 3, heldForEarlierBookings: 0,
      coveredByDispatch: { confirmed: 5, predicted: 0 }, shortageAtDispatch: 0, fleetShortfall: 0,
      positioningMoves: 2, positioningKm: 2 * km('Pune', 'Mumbai'), status: 'covered-confirmed', waitingDays: 0,
    }));
    expect(boxn.excluded).toEqual(expect.arrayContaining([
      { reason: 'maintenance due before the trip would end', count: 1 },
      { reason: 'in maintenance; end date not recorded', count: 1 },
      { reason: 'location not on the AFIS network graph', count: 1 },
      { reason: 'in-transit; release time and place not recorded', count: 1 },
    ]));
    // BOBR has no wagons at all: reported, never invented.
    expect(plan.options.find((o: any) => o.wagonType === 'BOBR')).toEqual(expect.objectContaining({ status: 'cannot-cover', fleetShortfall: expect.any(Number) }));

    const rake = plan.rakeCandidate.wagons;
    expect(rake.map((w: any) => w.emptyAt)).toEqual(['Mumbai', 'Mumbai', 'Mumbai', 'Pune', 'Pune']);
    expect(rake.every((w: any) => w.basis === 'confirmed')).toBe(true);
    expect(rake[3].arrivesAtOrigin).toBe(new Date(NOW.getTime() + (km('Pune', 'Mumbai') / PLANNING_SPEED_KMPH) * HOUR).toISOString());
    expect(plan.rakeCandidate.totalCapacityTonnes).toBe(300);

    expect(plan.recommendation.action).toBe('plan-ready');
    expect(plan.optimisation.optimalityClaimed).toBe(false);
    expect(plan.notModelled.join(' ')).toMatch(/FOIS\/CRIS not integrated/);
    expect(plan.routes.length).toBeGreaterThan(1);
    expect(plan.routes[0].distanceKm).toBe(km('Mumbai', 'Delhi'));
    expect(plan.routes[0].extraKmVsShortest).toBe(0);
    expect(plan.routes[1].extraKmVsShortest).toBeGreaterThan(0);
    expect(plan.yard).toEqual(expect.objectContaining({ configuredCapacity: 120, incomingForThisRake: 2 }));
  });

  it('serves earlier bookings first, counts predicted releases, and reports the shortage and wait', async () => {
    const other = await booking({ sourceStation: 'Nagpur', destinationStation: 'Pune', status: 'in-transit', estimatedDelivery: new Date(NOW.getTime() + 2 * DAY) });
    const carried = await Wagon.insertMany([wagon({ status: 'in-transit', currentLocation: 'Nagpur' }), wagon({ status: 'in-transit', currentLocation: 'Nagpur' })]);
    other.assignedWagons = carried.map((w) => w._id) as any;
    await other.save();
    await Wagon.insertMany([
      wagon({}), wagon({}),                                                       // 2 at the origin
      wagon({ currentLocation: 'Delhi' }), wagon({ currentLocation: 'Delhi' }),   // far away
    ]);
    // An approved booking from the same origin, dispatching first, with no wagons yet: it gets served first.
    await booking({
      status: 'approved', preferredDate: new Date(NOW.getTime() + 0.5 * DAY), bookingRef: 'AFIS-261101-EARLIER',
      wagonRequirement: { recommended: { wagonType: 'BOXN', wagonsRequired: 1 } },
    });
    const b = await booking({ preferredDate: new Date(NOW.getTime() + 1 * DAY), requiredDeliveryDate: new Date(NOW.getTime() + 4 * DAY) });

    const plan: any = await getBookingPlan(String(b._id), NOW);
    const boxn = plan.options.find((o: any) => o.wagonType === 'BOXN');
    expect(plan.commitments).toEqual([expect.objectContaining({ bookingRef: 'AFIS-261101-EARLIER', wagonType: 'BOXN', wagons: 1 })]);
    expect(boxn.heldForEarlierBookings).toBe(1);
    expect(boxn).toEqual(expect.objectContaining({ wagonsRequired: 5, fleetShortfall: 0, status: 'short-on-date', shortageAtDispatch: 4 }));
    expect(boxn.coveredByDispatch).toEqual({ confirmed: 1, predicted: 0 });

    const predicted = plan.rakeCandidate.wagons.filter((w: any) => w.basis === 'predicted');
    expect(predicted).toHaveLength(2);
    expect(predicted[0]).toEqual(expect.objectContaining({ emptyAt: 'Pune', emptyFrom: new Date(NOW.getTime() + 2 * DAY).toISOString() }));
    expect(predicted[0].evidence).toMatch(/Estimated delivery of booking/);

    // The rake is complete when the last selected wagon reaches Mumbai.
    const lastArrival = Math.max(...plan.rakeCandidate.wagons.map((w: any) => Date.parse(w.arrivesAtOrigin)));
    expect(boxn.earliestCompleteRake).toBe(new Date(lastArrival).toISOString());
    expect(boxn.waitingDays).toBeCloseTo((lastArrival - (NOW.getTime() + DAY)) / DAY, 1);

    expect(plan.recommendation.action).toBe('offer-later-dispatch-or-partial');
    expect(plan.recommendation.reasons.join(' ')).toMatch(/partial offer of about 60 t/);
    // Planned from the complete-rake date, Delhi cannot be reached by the required date.
    expect(plan.delivery.status).toBe('late');
    expect(plan.recommendation.reasons.join(' ')).toMatch(/after the required delivery date/);
  });

  it('gives an ETA range only when enough plausible past transits exist', async () => {
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    const b = await booking({ sourceStation: 'Mumbai', destinationStation: 'Pune', requiredDeliveryDate: new Date(NOW.getTime() + 10 * DAY) });

    const without: any = await getBookingPlan(String(b._id), NOW);
    expect(without.delivery.observed).toBeNull();
    expect(without.delivery.uncertainty).toMatch(/Only 0 usable past transit/);

    const pune = km('Mumbai', 'Pune');
    const durations = [12, 8, 6, 10, 16, 0.01]; // hours; the last is a data-entry artefact and is ignored
    for (const h of durations) {
      const dispatchedAt = new Date(NOW.getTime() - 30 * DAY);
      await FreightRequest.create({
        userId, commodityType: 'Coal', sourceStation: 'Mumbai', destinationStation: 'Pune', quantity: 60,
        preferredDate: dispatchedAt, status: 'delivered',
        trackingEvents: [{ event: 'Consignment dispatched in-transit', timestamp: dispatchedAt, kind: 'confirmed', source: 'operator-entered' }],
        deliveryRecord: { deliveredAt: new Date(dispatchedAt.getTime() + h * HOUR), source: 'operator-entered' },
      });
    }
    const withHistory: any = await getBookingPlan(String(b._id), NOW);
    const observed = withHistory.delivery.observed;
    expect(observed.samples).toBe(MIN_TRANSIT_SAMPLES);
    expect(observed.speedKmph.slowest).toBeCloseTo(pune / 16, 1);
    expect(observed.speedKmph.fastest).toBeCloseTo(pune / 6, 1);
    expect(observed.latestEta).toBe(new Date(Date.parse(withHistory.delivery.plannedDispatch) + 16 * HOUR).toISOString());
    // No formation or loading duration is configured: the ETA is only the earliest possible arrival,
    // which can prove lateness but never punctuality.
    expect(withHistory.delivery.etaIsLowerBound).toBe(true);
    expect(withHistory.delivery.excludedSteps).toEqual(['rake formation, shunting and inspection', 'loading']);
    expect(withHistory.delivery.status).toBe('unknown');
    expect(withHistory.delivery.uncertainty).toMatch(/Earliest possible arrival only/);

    const saved = { f: env.PLANNING_RAKE_FORMATION_HOURS, l: env.PLANNING_LOADING_HOURS };
    (env as any).PLANNING_RAKE_FORMATION_HOURS = 2;
    (env as any).PLANNING_LOADING_HOURS = 3;
    try {
      const configured: any = await getBookingPlan(String(b._id), NOW);
      expect(configured.delivery.etaIsLowerBound).toBe(false);
      expect(configured.delivery.status).toBe('on-time');
      // Wagons are already at the origin, so the 5 h of preparation fit before the booked dispatch.
      expect(configured.delivery.plannedDispatch).toBe(new Date(b.preferredDate as Date).toISOString());
    } finally {
      (env as any).PLANNING_RAKE_FORMATION_HOURS = saved.f;
      (env as any).PLANNING_LOADING_HOURS = saved.l;
    }
  });

  it('assesses older bookings without a dispatch date from now and says so', async () => {
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));
    const base = { userId, commodityType: 'Coal', sourceStation: 'Mumbai', destinationStation: 'Delhi', quantity: 300, priority: 'Medium', createdAt: NOW, updatedAt: NOW };
    // Inserted directly: these records predate the required dispatch date field.
    const { insertedId } = await FreightRequest.collection.insertOne({ ...base, status: 'pending' });
    await FreightRequest.collection.insertOne({ ...base, status: 'approved' });

    const plan: any = await getBookingPlan(String(insertedId), NOW);
    expect(plan.plannable).toBe(true);
    expect(plan.dispatchDate).toBeNull();
    expect(plan.missingData).toEqual([
      'No dispatch date is recorded for this booking; coverage and delivery are assessed from now.',
      '1 approved booking(s) from Mumbai have no dispatch date and no wagons assigned; they cannot be ordered and are not netted out.',
    ]);
    expect(plan.delivery.plannedDispatch).toBe(NOW.toISOString());
    expect(plan.recommendation.action).toBe('plan-ready');
  });

  it('refuses dispatched bookings and unknown ids', async () => {
    const shipped = await booking({ status: 'in-transit' });
    await expect(getBookingPlan(String(shipped._id), NOW)).rejects.toThrow(/not yet dispatched/);
    expect(await getBookingPlan(String(new mongoose.Types.ObjectId()), NOW)).toBeNull();
  });
});

describe('GET /api/operations/bookings/:id/plan', () => {
  it('is operator-only', async () => {
    const operator = await User.create({ name: 'Ops', email: 'ops@afis.test', password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
    const customer = await User.create({ name: 'Cust', email: 'cust@afis.test', password: 'Password123!', role: 'industry', isActive: true, isEmailVerified: true });
    const b = await booking({ userId: customer._id });
    await Wagon.insertMany(Array.from({ length: 5 }, () => wagon({})));

    const asOperator = `Bearer ${testUtils.generateAccessToken({ id: String(operator._id), email: operator.email, role: 'operator' })}`;
    const asCustomer = `Bearer ${testUtils.generateAccessToken({ id: String(customer._id), email: customer.email, role: 'industry' })}`;
    const ok = await request(app).get(`/api/operations/bookings/${b._id}/plan`).set('Authorization', asOperator);
    expect(ok.status).toBe(200);
    expect(ok.body.data.recommendation.basis).toMatch(/not a model prediction/);
    expect((await request(app).get(`/api/operations/bookings/${b._id}/plan`).set('Authorization', asCustomer)).status).toBe(403);

    b.status = 'delivered' as any;
    await b.save();
    const late = await request(app).get(`/api/operations/bookings/${b._id}/plan`).set('Authorization', asOperator);
    expect(late.status).toBe(409);
  });
});
