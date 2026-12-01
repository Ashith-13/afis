/**
 * Operator request list (filters, sorting, pagination, counts, row fields), the per-booking
 * workspace, the decision distribution and the manual follow-up trigger: operator-only and
 * computed from persisted records.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Company from '../models/Company';
import FreightRequest from '../models/FreightRequest';
import operationsRoutes from '../routes/operationsRoutes';
import { testUtils } from './setup';

const app = express();
app.use(express.json());
app.use('/api/operations', operationsRoutes);

const DAY = 86_400_000;
let seq = 0;

async function people() {
  const operator = await User.create({ name: 'Controller Rao', email: `op${++seq}@rail.test`, password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
  const alpha = await Company.create({ name: 'Alpha Cement Works', normalizedName: `alpha ${seq}`, customerId: `AFIS-CUST-${String(seq).padStart(10, '0')}`, verificationStatus: 'verified' });
  const beta = await Company.create({ name: 'Beta Mines', normalizedName: `beta ${seq}`, customerId: `AFIS-CUST-${String(++seq).padStart(10, '0')}` });
  const customer = await User.create({ name: 'Buyer', email: `c${seq}@alpha.test`, password: 'Password123!', role: 'industry', isActive: true, isEmailVerified: true, companyId: alpha._id, companyRole: 'owner', membershipStatus: 'active' });
  return {
    operator, alpha, beta, customer,
    asOperator: `Bearer ${testUtils.generateAccessToken({ id: String(operator._id), email: operator.email, role: 'operator' })}`,
    asCustomer: `Bearer ${testUtils.generateAccessToken({ id: String(customer._id), email: customer.email, role: 'industry' })}`,
  };
}

const row = (companyId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId, fields: Record<string, unknown>) => ({
  userId, companyId, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 100,
  preferredDate: new Date(Date.now() + 5 * DAY), requiredDeliveryDate: new Date(Date.now() + 12 * DAY),
  priority: 'Medium', status: 'pending', decisions: [], infoRequests: [], discrepancies: [], trackingEvents: [], handlingRequirements: [],
  createdAt: new Date(), updatedAt: new Date(), ...fields,
});

describe('GET /api/operations/queue', () => {
  it('filters, sorts and paginates on the server with counts from the database', async () => {
    const p = await people();
    const docs = [
      ...Array.from({ length: 22 }, (_, i) => row(p.alpha._id, p.customer._id, { bookingRef: `AFIS-261101-ALP${String(i).padStart(4, '0')}`, priority: i < 4 ? 'High' : 'Medium', preferredDate: new Date(Date.now() + (i + 1) * DAY), quantity: 100 + i })),
      ...Array.from({ length: 3 }, (_, i) => row(p.beta._id, p.customer._id, { bookingRef: `AFIS-261101-BET${String(i).padStart(4, '0')}` })),
      row(p.alpha._id, p.customer._id, { bookingRef: 'AFIS-261101-NODATE1', preferredDate: undefined, requiredDeliveryDate: undefined }),
      row(p.alpha._id, p.customer._id, { bookingRef: 'AFIS-261101-WAITING', status: 'awaiting-resources', waitAgreement: { offerVersion: 1, consentedAt: new Date(), proposedDispatchDate: new Date(Date.now() + 6 * DAY) } }),
      row(p.alpha._id, p.customer._id, {
        bookingRef: 'AFIS-261101-STALEOF', status: 'offered',
        currentOffer: { kind: 'delay', version: 2, offeredQuantity: 100, offeredDispatchDate: new Date(), reason: 'wait', offeredAt: new Date(), staleAt: new Date(), staleReason: 'estimate changed' },
      }),
    ];
    await FreightRequest.collection.insertMany(docs);
    const get = (q: string) => request(app).get(`/api/operations/queue?${q}`).set('Authorization', p.asOperator);

    const page1 = await get('queue=review&limit=10&page=1');
    expect(page1.status).toBe(200);
    expect(page1.body.data).toEqual(expect.objectContaining({ total: 26, pages: 3, page: 1 }));
    expect(page1.body.data.items).toHaveLength(10);
    expect(page1.body.data.counts).toEqual(expect.objectContaining({ review: 26, 'awaiting-wagons': 1, 'awaiting-customer': 1, exceptions: 1 }));
    const page3 = await get('queue=review&limit=10&page=3');
    expect(page3.body.data.items).toHaveLength(6);
    const allRefs = [...page1.body.data.items, ...(await get('queue=review&limit=10&page=2')).body.data.items, ...page3.body.data.items].map((i: any) => i.bookingRef);
    expect(new Set(allRefs).size).toBe(26); // no row repeated or lost across pages

    const high = await get('queue=review&priority=High&limit=50');
    expect(high.body.data.items.map((i: any) => i.priority)).toEqual(['High', 'High', 'High', 'High']);

    const byDispatch = (await get('queue=review&sort=dispatch&limit=50')).body.data.items;
    const dates = byDispatch.filter((i: any) => i.preferredDate).map((i: any) => Date.parse(i.preferredDate));
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
    expect(byDispatch[byDispatch.length - 1].bookingRef).toBe('AFIS-261101-NODATE1'); // missing dates last
    const byQuantity = (await get('queue=review&sort=quantity&limit=3')).body.data.items.map((i: any) => i.quantity);
    expect(byQuantity).toEqual([121, 120, 119]);

    const companySearch = await get('queue=review&search=Beta%20Mines&limit=50');
    expect(companySearch.body.data.items.map((i: any) => i.companyName)).toEqual(['Beta Mines', 'Beta Mines', 'Beta Mines']);

    const first = page1.body.data.items[0];
    expect(first).toEqual(expect.objectContaining({ companyName: expect.any(String), outstandingAction: 'Operator decision needed', missingInfo: expect.any(Array) }));
    const noDate = (await get('queue=review&search=AFIS-261101-NODATE1')).body.data.items[0];
    expect(noDate.missingInfo).toEqual(expect.arrayContaining(['No dispatch date', 'No required delivery date']));
    const waiting = (await get('queue=awaiting-wagons')).body.data.items[0];
    expect(waiting.outstandingAction).toMatch(/^Operator: approve once wagons are ready/);
    const stale = (await get('queue=exceptions')).body.data.items[0];
    expect(stale.exceptions).toContain('Open offer is stale (estimate changed)');
    expect(stale.outstandingAction).toBe('Operator: offer is stale; withdraw and re-propose');

    expect((await get('queue=review&sort=bogus')).status).toBe(400);
    expect((await get('queue=review&priority=Urgent')).status).toBe(400);
    expect((await request(app).get('/api/operations/queue').set('Authorization', p.asCustomer)).status).toBe(403);
  });
});

describe('GET /api/operations/bookings/:id/workspace', () => {
  it('returns that booking only, with company, checks, recommendation and named history; operators only', async () => {
    const p = await people();
    const b = await FreightRequest.create(row(p.alpha._id, p.customer._id, {
      bookingRef: 'AFIS-261101-WORKSP1',
      decisions: [{ action: 'request-info', fromStatus: 'pending', toStatus: 'info-requested', reason: 'Confirm siding', actorId: p.operator._id, actorRole: 'operator', at: new Date() }],
    }));
    const res = await request(app).get(`/api/operations/bookings/${b._id}/workspace`).set('Authorization', p.asOperator);
    expect(res.status).toBe(200);
    const w = res.body.data;
    expect(w.booking.bookingRef).toBe('AFIS-261101-WORKSP1');
    expect(w.company).toEqual(expect.objectContaining({ name: 'Alpha Cement Works', verificationStatus: 'verified' }));
    expect(w.recommendation.recommendation).toMatch(/^(approve|await|reject|review|none)$/);
    expect(w.recommendation.checks.map((c: any) => c.outcome).every((o: string) => ['pass', 'fail', 'review', 'not-evaluated'].includes(o))).toBe(true);
    expect(w.history.decisions[0].actor).toBe('Controller Rao (operator)');
    expect(JSON.stringify(w)).not.toMatch(/"probability"/);

    expect((await request(app).get(`/api/operations/bookings/${b._id}/workspace`).set('Authorization', p.asCustomer)).status).toBe(403);
    expect((await request(app).get(`/api/operations/bookings/${new mongoose.Types.ObjectId()}/workspace`).set('Authorization', p.asOperator)).status).toBe(404);
  });
});

describe('GET /api/operations/decision-summary', () => {
  it('counts each booking once by current status, excludes cancellations and documents the period', async () => {
    const p = await people();
    const old = new Date(Date.now() - 60 * DAY);
    const statuses = ['approved', 'approved', 'in-transit', 'closed', 'pending', 'offered', 'awaiting-resources', 'deferred', 'rejected', 'rejected', 'cancelled', 'cancelled', 'cancelled'];
    await FreightRequest.collection.insertMany([
      ...statuses.map((status) => row(p.alpha._id, p.customer._id, { status })),
      row(p.alpha._id, p.customer._id, { status: 'approved', createdAt: old }),
    ]);
    const res = await request(app).get('/api/operations/decision-summary?days=30').set('Authorization', p.asOperator);
    const s = res.body.data;
    expect(s.denominator).toBe(10);
    expect(s.categories.approved).toEqual(expect.objectContaining({ count: 4, percent: 40 }));
    expect(s.categories.awaiting).toEqual(expect.objectContaining({ count: 4, percent: 40 }));
    expect(s.categories.rejected).toEqual(expect.objectContaining({ count: 2, percent: 20 }));
    expect(s.excluded.cancelled).toBe(3);
    expect(s.categories.approved.count + s.categories.awaiting.count + s.categories.rejected.count).toBe(s.denominator);
    expect(s.definition).toMatch(/not a probability/);

    expect((await request(app).get('/api/operations/decision-summary?days=all').set('Authorization', p.asOperator)).body.data.denominator).toBe(11);
    expect((await request(app).get('/api/operations/decision-summary?days=0').set('Authorization', p.asOperator)).status).toBe(400);
    expect((await request(app).get('/api/operations/decision-summary').set('Authorization', p.asCustomer)).status).toBe(403);
  });

  it('returns no percentages when nothing falls in the period', async () => {
    const p = await people();
    const s = (await request(app).get('/api/operations/decision-summary?days=7').set('Authorization', p.asOperator)).body.data;
    expect(s.denominator).toBe(0);
    expect(s.categories.approved.percent).toBeNull();
  });
});

describe('POST /api/operations/follow-ups/run', () => {
  it('is operator-only and reports what it did and its data source', async () => {
    const p = await people();
    const res = await request(app).post('/api/operations/follow-ups/run').set('Authorization', p.asOperator);
    expect(res.status).toBe(200);
    expect(res.body.data.source).toMatch(/AFIS records; not live railway data/);
    expect((await request(app).post('/api/operations/follow-ups/run').set('Authorization', p.asCustomer)).status).toBe(403);
  });
});
