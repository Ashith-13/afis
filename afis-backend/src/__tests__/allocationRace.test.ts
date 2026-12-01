/**
 * Allocation under concurrency, on a real replica set (real transactions and unique indexes):
 * two proposals competing for the same wagons, and two operators creating the first draft for
 * the same demand at once. Exactly one may win each race.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import OptimizationRun from '../models/OptimizationRun';
import OperationalTask from '../models/OperationalTask';
import Notification from '../models/Notification';
import StationDailySlot from '../models/StationDailySlot';
import AuditLog from '../models/AuditLog';
import operationsRoutes from '../routes/operationsRoutes';
import { testUtils } from './setup';
import { startRealReplSet } from './helpers/realReplSet';

const DAY = 86_400_000;

describe('wagon allocation under concurrency (real transactions)', () => {
  let replSet: Awaited<ReturnType<typeof startRealReplSet>>;
  const app = express();
  app.use(express.json());
  app.use('/api/operations', operationsRoutes);
  let opA = '';
  let opB = '';

  beforeAll(async () => {
    const spy = mongoose.startSession as unknown as jest.SpyInstance;
    if (typeof spy?.mockRestore === 'function') spy.mockRestore();
    await mongoose.disconnect();
    replSet = await startRealReplSet();
    await mongoose.connect(replSet.uri);
    await Promise.all([
      FreightRequest.syncIndexes(), OptimizationRun.syncIndexes(), OperationalTask.syncIndexes(),
      StationDailySlot.syncIndexes(), Notification.syncIndexes(), AuditLog.createCollection(),
    ]);
  }, 120_000);

  // The global setup clears every collection before each test, so the fixture is built per test.
  beforeEach(async () => {
    const a = await User.create({ name: 'Ops A', email: 'a@alloc.test', password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
    const b = await User.create({ name: 'Ops B', email: 'b@alloc.test', password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
    opA = `Bearer ${testUtils.generateAccessToken({ id: String(a._id), email: a.email, role: 'operator' })}`;
    opB = `Bearer ${testUtils.generateAccessToken({ id: String(b._id), email: b.email, role: 'operator' })}`;
    await Wagon.insertMany(Array.from({ length: 5 }, (_, i) => ({
      wagonNumber: `ALRACE${i}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: 'Mumbai', nextMaintenanceDue: new Date(Date.now() + 60 * DAY),
    })));
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet?.stop();
  });

  const booking = (ref: string) => FreightRequest.create({
    userId: new mongoose.Types.ObjectId(), bookingRef: ref, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 300,
    preferredDate: new Date(Date.now() + 2 * DAY), requiredDeliveryDate: new Date(Date.now() + 10 * DAY), status: 'pending',
  });

  it('reserves contested wagons for exactly one demand', async () => {
    const one = await booking('AFIS-261101-RACEAL1');
    const two = await booking('AFIS-261101-RACEAL2');
    const p1 = (await request(app).post(`/api/operations/allocation/demands/${one._id}/proposal`).set('Authorization', opA).send({ alternativeId: 'type:BOXN' }).expect(200)).body.data.proposal;
    const p2 = (await request(app).post(`/api/operations/allocation/demands/${two._id}/proposal`).set('Authorization', opB).send({ alternativeId: 'type:BOXN' }).expect(200)).body.data.proposal;
    expect(p1.moves.map((m: any) => m.wagonNumber).sort()).toEqual(p2.moves.map((m: any) => m.wagonNumber).sort()); // same 5 wagons

    const results = await Promise.all([
      request(app).post(`/api/operations/allocation/proposals/${p1._id}/approve`).set('Authorization', opA).send({ revision: 1 }),
      request(app).post(`/api/operations/allocation/proposals/${p2._id}/approve`).set('Authorization', opB).send({ revision: 1 }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);

    const approved = await FreightRequest.find({ status: 'approved' }).lean();
    expect(approved).toHaveLength(1);
    expect(approved[0].assignedWagons).toHaveLength(5);
    expect(await Wagon.countDocuments({ status: 'assigned' })).toBe(5);
    // The losing side changed nothing: its booking is pending, its proposal still a draft, no tasks for it.
    const loser = String(approved[0]._id) === String(one._id) ? { b: two, p: p2 } : { b: one, p: p1 };
    expect((await FreightRequest.findById(loser.b._id).lean())!.status).toBe('pending');
    expect((await OptimizationRun.findById(loser.p._id).lean())!.status).toBe('draft');
    expect(await OperationalTask.countDocuments({ freightRequestId: loser.b._id })).toBe(0);
    expect(await OperationalTask.countDocuments({ freightRequestId: approved[0]._id })).toBeGreaterThan(0);
  });

  it('never forks the first draft of a demand', async () => {
    const one = await booking('AFIS-261101-RACEAL3');
    const results = await Promise.all([opA, opB, opA, opB].map((auth) =>
      request(app).post(`/api/operations/allocation/demands/${one._id}/proposal`).set('Authorization', auth).send({ alternativeId: 'type:BOXN' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);
    expect(await OptimizationRun.countDocuments({ scope: 'demand', freightRequestId: one._id })).toBe(1);
  });
});
