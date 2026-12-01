/**
 * Operator queue and decision-context API against a real (in-memory) MongoDB.
 * The User model is un-mocked so customer profiles populate from real documents.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import StationDailySlot from '../models/StationDailySlot';
import operationsRoutes from '../routes/operationsRoutes';
import { generateBookingRef } from '../utils/bookingRef';
import { formatTimezoneDate } from '../utils/bookingWindowPolicy';
import { testUtils } from './setup';

const DAY = 86_400_000;
const inDays = (d: number) => new Date(Date.now() + d * DAY);

describe('Operator queues and decision context', () => {
  let app: express.Application;
  let operatorToken: string;
  let industryToken: string;
  let acme: any;
  let globex: any;

  async function makeUser(fields: Record<string, any>) {
    return User.create({ password: 'Password123!', isActive: true, isEmailVerified: true, ...fields });
  }

  async function makeBooking(user: any, fields: Record<string, any> = {}) {
    return FreightRequest.create({
      userId: user._id,
      bookingRef: generateBookingRef(),
      commodityType: 'Coal',
      sourceStation: 'Mumbai',
      destinationStation: 'Delhi',
      quantity: 116,
      preferredDate: inDays(3),
      requiredDeliveryDate: inDays(10),
      priority: 'Medium',
      status: 'pending',
      ...fields,
    });
  }

  beforeEach(async () => {
    const operator = await makeUser({ name: 'Controller', email: 'ctl@rail.test', role: 'operator' });
    acme = await makeUser({ name: 'Asha', email: 'asha@acme.test', role: 'industry', company: 'Acme Cement Works' });
    globex = await makeUser({ name: 'Ravi', email: 'ravi@globex.test', role: 'industry', company: 'Globex Steel' });
    operatorToken = `Bearer ${testUtils.generateAccessToken({ id: operator._id.toString(), role: 'operator', email: 'ctl@rail.test' })}`;
    industryToken = `Bearer ${testUtils.generateAccessToken({ id: acme._id.toString(), role: 'industry', email: 'asha@acme.test' })}`;
    app = express();
    app.use(express.json());
    app.use('/api/operations', operationsRoutes);
  });

  const queue = (qs: string) => request(app).get(`/api/operations/queue?${qs}`).set('Authorization', operatorToken);

  it('refuses customers', async () => {
    await request(app).get('/api/operations/queue').set('Authorization', industryToken).expect(403);
    const b = await makeBooking(acme);
    await request(app).get(`/api/operations/bookings/${b._id}/context`).set('Authorization', industryToken).expect(403);
  });

  it('ranks by itemised urgency and reports per-queue counts', async () => {
    const calm = await makeBooking(acme, { priority: 'Low', requiredDeliveryDate: inDays(40) });
    const urgent = await makeBooking(globex, { priority: 'High', requiredDeliveryDate: inDays(4) });
    await makeBooking(acme, { status: 'offered' });
    await makeBooking(acme, { status: 'delivered', discrepancies: [{ type: 'shortage', description: 'short 5 t', status: 'open' }] });

    const res = await queue('queue=review');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.items.map((i: any) => i._id)).toEqual([urgent._id.toString(), calm._id.toString()]);
    expect(d.items[0].urgency.factors.map((f: any) => f.reason)).toContain('Customer priority: High');
    expect(d.items[0].urgency.score).toBe(d.items[0].urgency.factors.reduce((s: number, f: any) => s + f.points, 0));
    expect(d.items[0].userId.company).toBe('Globex Steel');
    expect(d.counts).toEqual(expect.objectContaining({ review: 2, 'awaiting-customer': 1, exceptions: 1, 'in-progress': 0, deferred: 0 }));
    expect(d.rankedBy).toMatch(/not a model output/);
  });

  it('builds the exception queue from real conditions', async () => {
    await makeBooking(acme, { status: 'delivered', discrepancies: [{ type: 'damage', description: 'wet cargo', status: 'open' }] });
    await makeBooking(acme, { status: 'deferred', deferredUntil: inDays(-1) });
    await makeBooking(acme, { status: 'approved', preferredDate: inDays(-9), requiredDeliveryDate: inDays(-2) });
    await makeBooking(acme, { status: 'deferred', deferredUntil: inDays(5) }); // not due yet
    await makeBooking(acme, { status: 'offered', decisions: [{ action: 'offer', fromStatus: 'pending', toStatus: 'offered', at: inDays(-4) }] });
    await makeBooking(acme, { status: 'offered', decisions: [{ action: 'offer', fromStatus: 'pending', toStatus: 'offered', at: inDays(-1) }] }); // fresh
    await makeBooking(acme, { status: 'offered' }); // no decision history: not stale
    const res = (await queue('queue=exceptions')).body.data;
    expect(res.items).toHaveLength(4);
    expect(res.counts.exceptions).toBe(4); // count query and row labels agree
    expect(res.items.flatMap((i: any) => i.exceptions)).toEqual(expect.arrayContaining([
      '1 open discrepancy report(s)', 'Deferred review is due', 'Past required delivery date', 'No customer response for over 3 days',
    ]));
    for (const item of res.items) expect(item.exceptions.length).toBeGreaterThan(0);
  });

  it('searches by booking reference prefix, customer company and station, safely', async () => {
    const a = await makeBooking(acme, { commodityType: 'Cement', sourceStation: 'Surat' });
    const g = await makeBooking(globex, { commodityType: 'Steel' });
    const ids = async (term: string) => (await queue(`queue=all&search=${encodeURIComponent(term)}`)).body.data.items.map((i: any) => i._id);

    expect(await ids(a.bookingRef!.slice(0, 14).toLowerCase())).toEqual([a._id.toString()]);
    expect(await ids('globex')).toEqual([g._id.toString()]);
    expect(await ids('surat')).toEqual([a._id.toString()]);
    expect(await ids('.*')).toEqual([]); // regex metacharacters are literal
    expect((await queue('queue=bogus')).status).toBe(400);
  });

  it('returns decision context with sourced checks, timestamps, missing data and no probability', async () => {
    await Wagon.insertMany([
      { wagonNumber: 'BOXN-Q1', wagonType: 'BOXN', capacity: 58, currentLocation: 'Mumbai', status: 'available' },
      { wagonNumber: 'BOXN-Q2', wagonType: 'BOXN', capacity: 58, currentLocation: 'Mumbai', status: 'available' },
    ]);
    const b = await makeBooking(acme, { handlingRequirements: ['covered-wagon', 'hazardous-goods'] });
    await StationDailySlot.create({
      stationCode: 'MUMBAI', date: formatTimezoneDate(b.preferredDate, 'Asia/Kolkata'),
      bookedQuantity: 116, maxCapacity: 50000, bookingCount: 1,
    });

    const res = await request(app).get(`/api/operations/bookings/${b._id}/context`).set('Authorization', operatorToken);
    expect(res.status).toBe(200);
    const ctx = res.body.data;
    const byId = Object.fromEntries(ctx.checks.map((c: any) => [c.id, c]));

    expect(byId.wagons).toEqual(expect.objectContaining({ status: 'ok' }));
    expect(byId.wagons.detail).toMatch(/2 × BOXN needed \(58 t each, fleet records\); 2 recorded as available/);
    expect(byId.wagons.asOf).toBeTruthy();
    expect(byId.handling.status).toBe('warning'); // open BOXN vs covered-wagon request
    expect(byId.hazardous.status).toBe('warning');
    expect(byId.slot).toEqual(expect.objectContaining({ status: 'ok', detail: '116 of 50000 t reserved (this booking included).' }));
    expect(byId.transit.source).toMatch(/assumption/);
    for (const c of ctx.checks) expect(c.source).toBeTruthy();

    expect(ctx.missingData.join(' ')).toMatch(/FOIS\/CRIS not integrated/);
    expect(ctx.recommendation.action).toBe('review');
    expect(ctx.recommendation.basis).toMatch(/not a model prediction/);
    expect(JSON.stringify(ctx)).not.toMatch(/confidence/i);
    expect(ctx.customer).toEqual(expect.objectContaining({ company: 'Acme Cement Works', bookingsByStatus: { pending: 1 } }));
    expect(ctx.dataTimestamps.generatedAt).toBeTruthy();
  });

  it('marks wagon availability blocked when nothing compatible is recorded available, and recommends an offer or deferral', async () => {
    const b = await makeBooking(acme, { commodityType: 'Coal', quantity: 5000, handlingRequirements: [] });
    const ctx = (await request(app).get(`/api/operations/bookings/${b._id}/context`).set('Authorization', operatorToken)).body.data;
    const wagons = ctx.checks.find((c: any) => c.id === 'wagons');
    expect(wagons.status).toBe('blocked');
    expect(ctx.recommendation.action).toBe('offer-or-defer');
    expect(new mongoose.Types.ObjectId().toString()).toBeTruthy();
    await request(app).get(`/api/operations/bookings/${new mongoose.Types.ObjectId()}/context`).set('Authorization', operatorToken).expect(404);
  });
});
