/**
 * Booking decision workflow — HTTP integration tests on a REAL replica set.
 *
 * The global test setup runs a standalone MongoDB and replaces withTransaction with a
 * plain callback, which cannot prove atomicity. This suite restores real sessions and
 * runs against a single-node MongoMemoryReplSet so rollback and concurrent-decision
 * behaviour are exercised with genuine MongoDB transactions.
 */
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import FreightRequest from '../models/FreightRequest';
import StationDailySlot from '../models/StationDailySlot';
import AuditLog from '../models/AuditLog';
import freightRoutes from '../routes/freightRoutes';
import notificationRoutes from '../routes/notificationRoutes';
import Notification from '../models/Notification';
import Wagon from '../models/Wagon';
import { formatTimezoneDate } from '../utils/bookingWindowPolicy';
import { computeCheckChar } from '../utils/bookingRef';
import { testUtils } from './setup';
import { startRealReplSet } from './helpers/realReplSet';

const OPERATOR_ID = '507f1f77bcf86cd799439011';
const OWNER_ID = '507f1f77bcf86cd799439022';
const OTHER_ID = '507f1f77bcf86cd799439033';

function dayOffset(days: number): string {
  return formatTimezoneDate(new Date(Date.now() + days * 86_400_000), 'Asia/Kolkata');
}

function shiftDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('Booking decision workflow (real transactions)', () => {
  let replSet: Awaited<ReturnType<typeof startRealReplSet>>;
  let app: express.Application;
  const operator = `Bearer ${testUtils.generateAccessToken({ id: OPERATOR_ID, email: 'op@rail.test', role: 'operator' })}`;
  const owner = `Bearer ${testUtils.generateAccessToken({ id: OWNER_ID, email: 'owner@steel.test', role: 'industry' })}`;
  const other = `Bearer ${testUtils.generateAccessToken({ id: OTHER_ID, email: 'other@cement.test', role: 'industry' })}`;

  beforeAll(async () => {
    const spy = mongoose.startSession as unknown as jest.SpyInstance;
    if (typeof spy?.mockRestore === 'function') spy.mockRestore();
    await mongoose.disconnect();
    replSet = await startRealReplSet();
    await mongoose.connect(replSet.uri);
    await Promise.all([
      FreightRequest.syncIndexes(),
      StationDailySlot.syncIndexes(),
      Notification.syncIndexes(),
      Wagon.syncIndexes(),
      AuditLog.createCollection(),
    ]);

    app = express();
    app.use(express.json());
    app.use('/api/freight', freightRoutes);
    app.use('/api/notifications', notificationRoutes);
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet?.stop();
  });

  async function book(quantity = 1200, date = dayOffset(5)) {
    const res = await request(app)
      .post('/api/freight')
      .set('Authorization', owner)
      .send({
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity,
        preferredDate: date,
        requiredDeliveryDate: shiftDays(date, 10),
      });
    expect(res.status).toBe(201);
    // Every industry token shares the mocked customerId; give the booking its own so
    // ownership below is decided by userId alone.
    await FreightRequest.updateOne({ _id: res.body.data.freight._id }, { $set: { customerId: 'CUST-OWNER-001' } });
    return res.body.data.freight;
  }

  async function slot(date: string) {
    return StationDailySlot.findOne({ stationCode: 'BCT', date }).lean();
  }

  describe('booking references', () => {
    it('assigns a valid reference that resolves for the owner only and rejects typos', async () => {
      const freight = await book();
      expect(freight.bookingRef).toMatch(/^AFIS-\d{6}-[0-9A-HJKMNP-TV-Z]{7}$/);
      expect(freight.trackingEvents[0]).toEqual(expect.objectContaining({ kind: 'actual', source: 'customer-portal' }));

      const mine = await request(app).get(`/api/freight/ref/${freight.bookingRef.toLowerCase()}`).set('Authorization', owner);
      expect(mine.status).toBe(200);
      expect(mine.body.data.freight._id).toBe(freight._id);

      expect((await request(app).get(`/api/freight/ref/${freight.bookingRef}`).set('Authorization', other)).status).toBe(403);
      expect((await request(app).get(`/api/freight/ref/${freight.bookingRef}`).set('Authorization', operator)).status).toBe(200);

      const last = freight.bookingRef.slice(-1);
      const typo = freight.bookingRef.slice(0, -1) + (last === '0' ? '1' : '0');
      expect((await request(app).get(`/api/freight/ref/${typo}`).set('Authorization', owner)).status).toBe(400);
      const wellFormedUnknown = 'AFIS-261024-AAAAAA' + computeCheckChar('261024AAAAAA');
      expect((await request(app).get(`/api/freight/ref/${wellFormedUnknown}`).set('Authorization', owner)).status).toBe(404);
    });
  });

  describe('information requests', () => {
    it('requires a reason, then round-trips operator question and customer answer', async () => {
      const freight = await book();
      const url = `/api/freight/${freight._id}`;

      expect((await request(app).put(`${url}/request-info`).set('Authorization', operator).send({})).status).toBe(400);

      const asked = await request(app)
        .put(`${url}/request-info`).set('Authorization', operator)
        .send({ reason: 'Please confirm siding loading window' });
      expect(asked.status).toBe(200);
      expect(asked.body.data.freight.status).toBe('info-requested');

      // An operator cannot answer on the customer's behalf; another customer cannot either.
      expect((await request(app).put(`${url}/respond-info`).set('Authorization', operator).send({ response: 'Window is 06:00-14:00' })).status).toBe(403);
      expect((await request(app).put(`${url}/respond-info`).set('Authorization', other).send({ response: 'Window is 06:00-14:00' })).status).toBe(403);

      const answered = await request(app)
        .put(`${url}/respond-info`).set('Authorization', owner)
        .send({ response: 'Loading window is 06:00-14:00 daily' });
      expect(answered.status).toBe(200);
      const doc = answered.body.data.freight;
      expect(doc.status).toBe('pending');
      expect(doc.infoRequests).toHaveLength(1);
      expect(doc.infoRequests[0]).toEqual(expect.objectContaining({
        question: 'Please confirm siding loading window',
        response: 'Loading window is 06:00-14:00 daily',
      }));
      expect(doc.decisions.map((d: any) => d.action)).toEqual(['request-info', 'respond-info']);
      expect(doc.decisions[0]).toEqual(expect.objectContaining({ fromStatus: 'pending', toStatus: 'info-requested', actorRole: 'operator' }));
    });
  });

  describe('revised and partial offers', () => {
    it('applies an accepted partial offer and moves the slot reservation atomically', async () => {
      const originalDate = dayOffset(5);
      const offeredDate = dayOffset(8);
      const freight = await book(1200, originalDate);
      expect((await slot(originalDate))?.bookedQuantity).toBe(1200);

      const offer = await request(app)
        .put(`/api/freight/${freight._id}/offer`).set('Authorization', operator)
        .send({ reason: 'Only 800 MT of BOXN capacity on the requested date', offeredQuantity: 800, offeredDispatchDate: offeredDate });
      expect(offer.status).toBe(200);
      expect(offer.body.data.freight.status).toBe('offered');
      expect(offer.body.data.freight.currentOffer).toEqual(expect.objectContaining({ offeredQuantity: 800 }));

      // The operator cannot accept their own offer.
      expect((await request(app).put(`/api/freight/${freight._id}/offer/accept`).set('Authorization', operator)).status).toBe(403);

      const accepted = await request(app).put(`/api/freight/${freight._id}/offer/accept`).set('Authorization', owner);
      expect(accepted.status).toBe(200);
      const doc = accepted.body.data.freight;
      expect(doc.status).toBe('approved');
      expect(doc.quantity).toBe(800);
      expect(doc.requestedQuantity).toBe(1200);
      expect(formatTimezoneDate(new Date(doc.preferredDate), 'Asia/Kolkata')).toBe(offeredDate);
      expect(doc.currentOffer.response).toBe('accepted');

      expect((await slot(originalDate))?.bookedQuantity).toBe(0);
      expect((await slot(offeredDate))?.bookedQuantity).toBe(800);
    });

    it('rolls back the whole acceptance when the offered date has no capacity left', async () => {
      const originalDate = dayOffset(5);
      const offeredDate = dayOffset(9);
      const freight = await book(1000, originalDate);
      await StationDailySlot.create({ stationCode: 'BCT', date: offeredDate, bookedQuantity: 500, maxCapacity: 500, bookingCount: 1 });

      await request(app)
        .put(`/api/freight/${freight._id}/offer`).set('Authorization', operator)
        .send({ reason: 'Requested date is congested at BCT', offeredDispatchDate: offeredDate })
        .expect(200);

      const accepted = await request(app).put(`/api/freight/${freight._id}/offer/accept`).set('Authorization', owner);
      expect(accepted.status).toBe(409);

      const doc = await FreightRequest.findById(freight._id).lean();
      expect(doc?.status).toBe('offered');
      expect(doc?.quantity).toBe(1000);
      expect(doc?.currentOffer?.response).toBeUndefined();
      // The release of the original slot inside the aborted transaction must not persist.
      expect((await slot(originalDate))?.bookedQuantity).toBe(1000);
      expect((await slot(offeredDate))?.bookedQuantity).toBe(500);
    });

    it('validates offers: must change something and cannot exceed the request', async () => {
      const freight = await book(1000);
      const url = `/api/freight/${freight._id}/offer`;
      expect((await request(app).put(url).set('Authorization', operator).send({ reason: 'No change at all here' })).status).toBe(400);
      expect((await request(app).put(url).set('Authorization', operator).send({ reason: 'Offer more than asked', offeredQuantity: 1500 })).status).toBe(400);
      expect((await request(app).put(url).set('Authorization', operator).send({ reason: 'Same quantity and date', offeredQuantity: 1000 })).status).toBe(400);
      expect((await FreightRequest.findById(freight._id).lean())?.status).toBe('pending');
    });

    it('cancels the booking and releases its slot when the customer declines', async () => {
      const date = dayOffset(5);
      const freight = await book(600, date);
      await request(app)
        .put(`/api/freight/${freight._id}/offer`).set('Authorization', operator)
        .send({ reason: 'Can only carry 400 MT', offeredQuantity: 400 })
        .expect(200);
      const declined = await request(app)
        .put(`/api/freight/${freight._id}/offer/decline`).set('Authorization', owner)
        .send({ reason: 'Need the full quantity' });
      expect(declined.status).toBe(200);
      expect(declined.body.data.freight.status).toBe('cancelled');
      expect(declined.body.data.freight.currentOffer.response).toBe('declined');
      expect((await slot(date))?.bookedQuantity).toBe(0);
    });
  });

  describe('defer, resume, cancel and reject', () => {
    it('defers to a future review date and resumes', async () => {
      const freight = await book();
      const url = `/api/freight/${freight._id}`;
      expect((await request(app).put(`${url}/defer`).set('Authorization', operator).send({ reason: 'Await rake release' })).status).toBe(400);

      const deferred = await request(app)
        .put(`${url}/defer`).set('Authorization', operator)
        .send({ reason: 'Awaiting rake release at BCT', deferUntil: dayOffset(3) });
      expect(deferred.status).toBe(200);
      expect(deferred.body.data.freight.status).toBe('deferred');
      expect(deferred.body.data.freight.deferredUntil).toBeTruthy();

      expect((await request(app).put(`${url}/resume`).set('Authorization', owner)).status).toBe(403);
      const resumed = await request(app).put(`${url}/resume`).set('Authorization', operator).send({});
      expect(resumed.status).toBe(200);
      expect(resumed.body.data.freight.status).toBe('pending');
      expect(resumed.body.data.freight.deferredUntil).toBeFalsy();
    });

    it('lets the owner cancel with a reason and releases capacity', async () => {
      const date = dayOffset(5);
      const freight = await book(700, date);
      const url = `/api/freight/${freight._id}/cancel`;
      expect((await request(app).put(url).set('Authorization', owner).send({})).status).toBe(400);
      expect((await request(app).put(url).set('Authorization', other).send({ reason: 'Not my booking' })).status).toBe(403);
      const cancelled = await request(app).put(url).set('Authorization', owner).send({ reason: 'Plant shutdown' });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.freight.status).toBe('cancelled');
      expect((await slot(date))?.bookedQuantity).toBe(0);
      // Terminal: nothing further is allowed.
      expect((await request(app).put(`/api/freight/approve/${freight._id}`).set('Authorization', operator).send({})).status).toBe(400);
    });

    it('requires a rejection reason and records it in the decision history', async () => {
      const freight = await book();
      expect((await request(app).put(`/api/freight/reject/${freight._id}`).set('Authorization', operator).send({})).status).toBe(400);
      const rejected = await request(app)
        .put(`/api/freight/reject/${freight._id}`).set('Authorization', operator)
        .send({ operatorNotes: 'Destination terminal closed for maintenance' });
      expect(rejected.status).toBe(200);
      const doc = rejected.body.data.freight;
      expect(doc.status).toBe('rejected');
      expect(doc.decisions.at(-1)).toEqual(expect.objectContaining({
        action: 'reject',
        reason: 'Destination terminal closed for maintenance',
      }));
      expect(doc.trackingEvents.at(-1)).toEqual(expect.objectContaining({ kind: 'confirmed', source: 'operator-portal' }));
    });

    it('lets an operator act on an offered booking only by rejecting it, never by approving', async () => {
      const freight = await book(900);
      await request(app)
        .put(`/api/freight/${freight._id}/offer`).set('Authorization', operator)
        .send({ reason: 'Partial capacity only', offeredQuantity: 450 })
        .expect(200);
      expect((await request(app).put(`/api/freight/approve/${freight._id}`).set('Authorization', operator).send({})).status).toBe(403);
    });
  });

  describe('delivery and handling requirements (Phase 2)', () => {
    const base = () => ({ commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 900, preferredDate: dayOffset(5) });

    it('requires a valid delivery date no earlier than dispatch', async () => {
      const post = (body: object) => request(app).post('/api/freight').set('Authorization', owner).send(body);
      expect((await post(base())).status).toBe(400);
      expect((await post({ ...base(), requiredDeliveryDate: dayOffset(4) })).body.message).toContain('before the preferred dispatch date');
      expect((await post({ ...base(), requiredDeliveryDate: dayOffset(9), handlingRequirements: ['teleport'] })).status).toBe(400);
      expect(await FreightRequest.countDocuments()).toBe(0);
    });

    it('stores requirements and a wagon-requirement snapshot sized from fleet records', async () => {
      await Wagon.insertMany([
        { wagonNumber: 'BOXN-T1', wagonType: 'BOXN', capacity: 60, currentLocation: 'BCT', status: 'available' },
        { wagonNumber: 'BOXN-T2', wagonType: 'BOXN', capacity: 60, currentLocation: 'BCT', status: 'available' },
      ]);
      const res = await request(app).post('/api/freight').set('Authorization', owner).send({
        ...base(),
        requiredDeliveryDate: dayOffset(12),
        handlingRequirements: ['bulk-loose'],
        specialInstructions: 'Siding 2',
      });
      expect(res.status).toBe(201);
      const f = res.body.data.freight;
      expect(formatTimezoneDate(new Date(f.requiredDeliveryDate), 'Asia/Kolkata')).toBe(dayOffset(12));
      expect(f.handlingRequirements).toEqual(['bulk-loose']);
      expect(f.specialInstructions).toBe('Siding 2');
      const boxn = f.wagonRequirement.options.find((o: any) => o.wagonType === 'BOXN');
      expect(boxn).toEqual(expect.objectContaining({ payloadSource: 'fleet-records', payloadTonnes: 60, wagonsRequired: 15, availableNow: 2 }));

      const preview = await request(app).get('/api/freight/wagon-requirement?commodity=Coal&quantity=900').set('Authorization', owner);
      expect(preview.status).toBe(200);
      expect(preview.body.data.wagonRequirement.options.find((o: any) => o.wagonType === 'BOXN').wagonsRequired).toBe(15);
    });
  });

  describe('action-required notifications (Phase 2)', () => {
    const list = (auth: string) => request(app).get('/api/notifications').set('Authorization', auth);

    it('notifies the right party, clears answered items, and never duplicates on retry', async () => {
      const freight = await book();
      const ask = () => request(app)
        .put(`/api/freight/${freight._id}/request-info`).set('Authorization', operator)
        .set('Idempotency-Key', 'notify-retry-1')
        .send({ reason: 'Confirm consignee address' });
      await ask().expect(200);
      await ask().expect(200); // replay

      let mine = (await list(owner)).body.data;
      expect(mine.notifications).toHaveLength(1);
      expect(mine.notifications[0]).toEqual(expect.objectContaining({ type: 'request-info', actionRequired: true, bookingRef: freight.bookingRef }));
      expect(mine.actionRequiredCount).toBe(1);
      expect(mine.unreadCount).toBe(1);

      // Another customer sees nothing; operators see only the operator queue.
      expect((await list(other)).body.data.notifications).toHaveLength(0);
      expect((await list(operator)).body.data.notifications).toHaveLength(0);

      await request(app).put(`/api/freight/${freight._id}/respond-info`).set('Authorization', owner).send({ response: 'Plot 14, MIDC' }).expect(200);
      mine = (await list(owner)).body.data;
      expect(mine.actionRequiredCount).toBe(0); // answered, so no longer waiting on the customer
      const ops = (await list(operator)).body.data;
      expect(ops.notifications).toHaveLength(1);
      expect(ops.notifications[0]).toEqual(expect.objectContaining({ type: 'respond-info', actionRequired: true }));
      expect(ops.actionRequiredCount).toBe(1);

      // Reading is per audience and idempotent; a customer cannot read operator items.
      const opNote = ops.notifications[0]._id;
      expect((await request(app).put(`/api/notifications/${opNote}/read`).set('Authorization', owner)).status).toBe(404);
      const read1 = await request(app).put(`/api/notifications/${opNote}/read`).set('Authorization', operator);
      const read2 = await request(app).put(`/api/notifications/${opNote}/read`).set('Authorization', operator);
      expect(read1.body.data.notification.readAt).toBe(read2.body.data.notification.readAt);
      expect((await list(operator)).body.data.unreadCount).toBe(0);

      // Operator acting on the booking clears the operator's open item for it.
      await request(app).put(`/api/freight/reject/${freight._id}`).set('Authorization', operator).send({ operatorNotes: 'No path available' }).expect(200);
      expect((await list(operator)).body.data.actionRequiredCount).toBe(0);
      expect((await list(owner)).body.data.notifications.map((n: any) => n.type)).toEqual(['reject', 'request-info']);
    });
  });

  describe('delivery records and discrepancies (Phase 2)', () => {
    async function deliveredBooking() {
      const freight = await book(116);
      const [w1, w2] = await Wagon.insertMany([
        { wagonNumber: `BOXN-D-${freight._id}-1`, wagonType: 'BOXN', capacity: 58, currentLocation: 'BCT', status: 'available' },
        { wagonNumber: `BOXN-D-${freight._id}-2`, wagonType: 'BOXN', capacity: 58, currentLocation: 'BCT', status: 'available' },
      ]);
      await request(app).put(`/api/freight/approve/${freight._id}`).set('Authorization', operator)
        .send({ assignedWagons: [w1._id.toString(), w2._id.toString()] }).expect(200);
      await request(app).put(`/api/freight/dispatch/${freight._id}`).set('Authorization', operator).send({}).expect(200);
      return freight;
    }

    it('records operator-entered delivery details and accepts a shortage report only after delivery', async () => {
      const freight = await deliveredBooking();
      const url = `/api/freight/${freight._id}/discrepancies`;

      // In transit: a delay may be reported, a shortage may not.
      expect((await request(app).post(url).set('Authorization', owner).send({ type: 'shortage', description: 'Two wagons short' })).status).toBe(409);
      expect((await request(app).post(url).set('Authorization', owner).send({ type: 'delay', description: 'Held at junction for 2 days' })).status).toBe(201);

      const delivered = await request(app).put(`/api/freight/deliver/${freight._id}`).set('Authorization', operator)
        .send({ deliveredQuantityTonnes: 100, operatorNotes: 'Unloaded at siding 4' });
      expect(delivered.status).toBe(200);
      expect(delivered.body.data.freight.deliveryRecord).toEqual(expect.objectContaining({
        deliveredQuantityTonnes: 100, notes: 'Unloaded at siding 4', source: 'operator-entered',
      }));

      expect((await request(app).post(url).set('Authorization', other).send({ type: 'shortage', description: 'Not mine' })).status).toBe(403);
      expect((await request(app).post(url).set('Authorization', owner).send({ type: 'theft', description: 'Unknown type here' })).status).toBe(400);

      const report = () => request(app).post(url).set('Authorization', owner).set('Idempotency-Key', 'short-1')
        .send({ type: 'shortage', description: '16 tonnes short against RR weight', claimedQuantityTonnes: 16 });
      const first = await report();
      const again = await report();
      expect(first.status).toBe(201);
      expect(again.body.data.replayed).toBe(true);
      const doc = await FreightRequest.findById(freight._id).lean();
      expect(doc?.discrepancies).toHaveLength(2);
      const shortage = doc!.discrepancies.find((d: any) => d.type === 'shortage')!;
      expect(shortage).toEqual(expect.objectContaining({ status: 'open', claimedQuantityTonnes: 16 }));

      const ops = (await request(app).get('/api/notifications').set('Authorization', operator)).body.data;
      expect(ops.notifications.filter((n: any) => n.type === 'discrepancy-reported')).toHaveLength(2);
    });

    it('lets only an operator close a report, with a reason, exactly once', async () => {
      const freight = await deliveredBooking();
      await request(app).put(`/api/freight/deliver/${freight._id}`).set('Authorization', operator).send({}).expect(200);
      const created = await request(app).post(`/api/freight/${freight._id}/discrepancies`).set('Authorization', owner)
        .send({ type: 'damage', description: 'Tarpaulin torn, cargo wet' });
      const discId = created.body.data.freight.discrepancies[0]._id;
      const url = `/api/freight/${freight._id}/discrepancies/${discId}/resolve`;

      expect((await request(app).put(url).set('Authorization', owner).send({ outcome: 'resolved', resolution: 'Self-resolved' })).status).toBe(403);
      expect((await request(app).put(url).set('Authorization', operator).send({ outcome: 'resolved' })).status).toBe(400);
      const closed = await request(app).put(url).set('Authorization', operator).send({ outcome: 'resolved', resolution: 'Claim registered, ref CL-1' });
      expect(closed.status).toBe(200);
      expect(closed.body.data.freight.discrepancies[0]).toEqual(expect.objectContaining({ status: 'resolved', resolution: 'Claim registered, ref CL-1' }));
      expect((await request(app).put(url).set('Authorization', operator).send({ outcome: 'resolved', resolution: 'Claim registered, ref CL-1' })).body.data.replayed).toBe(true);
      expect((await request(app).put(url).set('Authorization', operator).send({ outcome: 'rejected', resolution: 'Changed my mind' })).status).toBe(409);

      const mine = (await request(app).get('/api/notifications').set('Authorization', owner)).body.data.notifications;
      expect(mine.some((n: any) => n.type === 'discrepancy-resolved')).toBe(true);
    });
  });

  describe('idempotency, audit and concurrency', () => {
    it('replays a retried decision with the same Idempotency-Key without duplicating it', async () => {
      const freight = await book();
      const send = () => request(app)
        .put(`/api/freight/${freight._id}/request-info`)
        .set('Authorization', operator)
        .set('Idempotency-Key', 'retry-key-123')
        .send({ reason: 'Confirm consignee GSTIN' });
      const first = await send();
      const second = await send();
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.body.data.replayed).toBe(true);
      const doc = await FreightRequest.findById(freight._id).lean();
      expect(doc?.decisions).toHaveLength(1);
      expect(doc?.infoRequests).toHaveLength(1);
    });

    it('writes an audit record for every decision', async () => {
      const freight = await book();
      await request(app).put(`/api/freight/${freight._id}/request-info`).set('Authorization', operator).send({ reason: 'Confirm wagon type preference' }).expect(200);
      await request(app).put(`/api/freight/${freight._id}/respond-info`).set('Authorization', owner).send({ response: 'BOXN preferred' }).expect(200);
      const logs = await AuditLog.find({ resourceId: freight._id }).sort({ timestamp: 1 }).lean();
      expect(logs.map((l) => (l.after as any)?.decision).filter(Boolean)).toEqual(['request-info', 'respond-info']);
      expect(logs.every((l) => l.userId)).toBe(true);
    });

    it('lets exactly one of several concurrent, mutually exclusive decisions win', async () => {
      // approve and reject exclude each other in either order, so only one may ever succeed.
      const freight = await book();
      const attempts = Array.from({ length: 6 }, (_, i) =>
        i % 2 === 0
          ? request(app).put(`/api/freight/approve/${freight._id}`).set('Authorization', operator).send({ operatorNotes: `Approve ${i}` })
          : request(app).put(`/api/freight/reject/${freight._id}`).set('Authorization', operator).send({ operatorNotes: `Reject attempt ${i}` })
      );
      const results = await Promise.all(attempts);
      const winners = results.filter((r) => r.status === 200);
      expect(winners).toHaveLength(1);
      expect(results.filter((r) => r.status !== 200).every((r) => r.status === 400)).toBe(true);

      const doc = await FreightRequest.findById(freight._id).lean();
      expect(doc?.decisions).toHaveLength(1);
      expect(doc?.status).toBe(winners[0].body.data.freight.status);
    });
  });
});
