/**
 * Concurrent decisions on the delayed-option workflow, on a REAL replica set (genuine
 * transactions): conflicting operator and customer actions can never both succeed.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Company from '../models/Company';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import StationDailySlot from '../models/StationDailySlot';
import Notification from '../models/Notification';
import AuditLog from '../models/AuditLog';
import freightRoutes from '../routes/freightRoutes';
import { testUtils } from './setup';
import { startRealReplSet } from './helpers/realReplSet';

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

describe('delayed option under concurrency (real transactions)', () => {
  let replSet: Awaited<ReturnType<typeof startRealReplSet>>;
  const app = express();
  app.use(express.json());
  app.use('/api/freight', freightRoutes);
  let owner = '';
  let operatorA = '';
  let operatorB = '';
  let companyId: mongoose.Types.ObjectId;
  let ownerId: mongoose.Types.ObjectId;

  beforeAll(async () => {
    const spy = mongoose.startSession as unknown as jest.SpyInstance;
    if (typeof spy?.mockRestore === 'function') spy.mockRestore();
    await mongoose.disconnect();
    replSet = await startRealReplSet();
    await mongoose.connect(replSet.uri);
    await Promise.all([FreightRequest.syncIndexes(), StationDailySlot.syncIndexes(), Notification.syncIndexes(), AuditLog.createCollection()]);
  }, 120_000);

  // The global setup clears every collection before each test, so the fixture is built per test.
  beforeEach(async () => {
    const company = await Company.create({ name: 'Race Steel', normalizedName: 'race steel', customerId: 'AFIS-CUST-00000RACE1', verificationStatus: 'verified' });
    companyId = company._id;
    const o = await User.create({ name: 'Owner', email: 'owner@race.test', password: 'Password123!', role: 'industry', isActive: true, isEmailVerified: true, companyId, companyRole: 'owner', membershipStatus: 'active' });
    ownerId = o._id;
    const a = await User.create({ name: 'Ops A', email: 'a@rail.test', password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
    const b = await User.create({ name: 'Ops B', email: 'b@rail.test', password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
    owner = `Bearer ${testUtils.generateAccessToken({ id: String(o._id), email: o.email, role: 'industry' })}`;
    operatorA = `Bearer ${testUtils.generateAccessToken({ id: String(a._id), email: a.email, role: 'operator' })}`;
    operatorB = `Bearer ${testUtils.generateAccessToken({ id: String(b._id), email: b.email, role: 'operator' })}`;
    await Wagon.insertMany(Array.from({ length: 5 }, (_, i) => ({ wagonNumber: `RACE0${i}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: 'Delhi' })));
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet?.stop();
  });

  async function booking() {
    return FreightRequest.create({
      userId: ownerId, companyId, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 300,
      preferredDate: new Date(Date.now() + 2 * DAY), requiredDeliveryDate: new Date(Date.now() + 9 * DAY), status: 'pending',
    });
  }

  it('lets either the customer consent or the operator withdrawal win, never both', async () => {
    const b = await booking();
    await request(app).put(`/api/freight/${b._id}/propose-delay`).set('Authorization', operatorA)
      .send({ reason: 'Wagons must come from Delhi', proposedDispatchDate: ymd(new Date(Date.now() + 5 * DAY)) }).expect(200);

    const attempts = Array.from({ length: 6 }, (_, i) =>
      i % 2 === 0
        ? request(app).put(`/api/freight/${b._id}/delay/accept`).set('Authorization', owner).set('Idempotency-Key', `accept-${i}`).send({ offerVersion: 1 })
        : request(app).put(`/api/freight/${b._id}/offer/withdraw`).set('Authorization', i === 1 ? operatorA : operatorB).send({ reason: `Withdraw attempt ${i}` })
    );
    const results = await Promise.all(attempts);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 200).every((r) => [400, 409].includes(r.status))).toBe(true);

    const doc = (await FreightRequest.findById(b._id).lean())!;
    expect(doc.decisions.map((d) => d.action)).toHaveLength(2); // proposal + exactly one response
    expect(['awaiting-resources', 'pending']).toContain(doc.status);
    if (doc.status === 'awaiting-resources') expect(doc.waitAgreement?.offerVersion).toBe(1);
  });

  it('lets only one of two operators act: approve versus propose a delay', async () => {
    const b = await booking();
    const [approve, propose] = await Promise.all([
      request(app).put(`/api/freight/approve/${b._id}`).set('Authorization', operatorA).send({ operatorNotes: 'Approve now' }),
      request(app).put(`/api/freight/${b._id}/propose-delay`).set('Authorization', operatorB).send({ reason: 'Propose a later dispatch', proposedDispatchDate: ymd(new Date(Date.now() + 6 * DAY)) }),
    ]);
    expect([approve.status, propose.status].filter((s) => s === 200)).toHaveLength(1);
    const doc = (await FreightRequest.findById(b._id).lean())!;
    expect(doc.decisions).toHaveLength(1);
    expect(['approved', 'offered']).toContain(doc.status);
    // The audit log matches the single committed decision.
    const audits = await AuditLog.find({ resourceId: String(b._id) }).lean();
    expect(audits).toHaveLength(1);
  });
});
