/**
 * Follow-up job: configured reminders (never duplicated), response deadlines (silence is not
 * consent), and re-evaluation of waiting bookings when wagon availability changes.
 */
jest.unmock('../models/User');

import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import Company from '../models/Company';
import FreightRequest from '../models/FreightRequest';
import Notification from '../models/Notification';
import env from '../config/env';
import { runFollowUpCycle, sendOfferReminders, expireOverdueOffers, reevaluateWaitingBookings } from '../services/offerFollowUpService';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let seq = 0;

async function delayOffer(fields: Record<string, unknown> = {}, offer: Record<string, unknown> = {}) {
  const company = await Company.create({ name: `Waiter ${++seq}`, normalizedName: `waiter ${seq}`, customerId: `AFIS-CUST-${String(seq).padStart(10, '0')}`, verificationStatus: 'verified' });
  return FreightRequest.create({
    userId: new mongoose.Types.ObjectId(), companyId: company._id, bookingRef: `AFIS-261101-FUP${String(seq).padStart(4, '0')}`,
    commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 300,
    preferredDate: new Date(Date.now() + 2 * DAY), requiredDeliveryDate: new Date(Date.now() + 12 * DAY), status: 'offered',
    currentOffer: { kind: 'delay', version: 1, offeredQuantity: 300, offeredDispatchDate: new Date(Date.now() + 4 * DAY), reason: 'Waiting for wagons', offeredAt: new Date(Date.now() - 2 * HOUR), remindersSent: 0, ...offer },
    ...fields,
  });
}

const notes = (id: unknown, type: string) => Notification.find({ freightRequestId: id, type }).lean();

describe('offer reminders', () => {
  it('sends nothing unless reminders are configured', async () => {
    await delayOffer();
    expect(await sendOfferReminders()).toBe(0);
  });

  it('sends one reminder per configured interval and never duplicates', async () => {
    const saved = env.OFFER_REMINDER_HOURS;
    (env as any).OFFER_REMINDER_HOURS = 1;
    try {
      const b = await delayOffer();
      const now = new Date();
      expect(await sendOfferReminders(now)).toBe(1);
      expect(await sendOfferReminders(now)).toBe(0); // same moment: no second reminder
      expect(await notes(b._id, 'offer-reminder')).toHaveLength(1);
      expect(await sendOfferReminders(new Date(now.getTime() + 1.5 * HOUR))).toBe(1);
      const sent = await notes(b._id, 'offer-reminder');
      expect(sent).toHaveLength(2);
      expect(sent.every((n) => n.audience === 'company' && n.actionRequired)).toBe(true);
      expect((await FreightRequest.findById(b._id).lean())!.currentOffer!.remindersSent).toBe(2);
    } finally {
      (env as any).OFFER_REMINDER_HOURS = saved;
    }
  });
});

describe('response deadlines', () => {
  it('expires the offer, keeps the booking awaiting the customer and escalates once; silence is not consent', async () => {
    const b = await delayOffer({}, { responseDeadline: new Date(Date.now() - HOUR) });
    expect(await expireOverdueOffers()).toBe(1);
    expect(await expireOverdueOffers()).toBe(0);
    const doc = (await FreightRequest.findById(b._id).lean())!;
    expect(doc.status).toBe('offered');
    expect(doc.currentOffer!.expiredAt).toBeTruthy();
    expect(doc.currentOffer!.response).toBeUndefined();
    expect(doc.waitAgreement).toBeUndefined();
    expect(doc.trackingEvents.some((e) => /not treated as consent/.test(e.event))).toBe(true);
    expect(await notes(b._id, 'offer-expired')).toEqual([expect.objectContaining({ audience: 'operators', actionRequired: true })]);
    expect(await notes(b._id, 'offer-expired-customer')).toHaveLength(1);
  });
});

describe('re-evaluation of waiting bookings', () => {
  const wagons = (n: number, loc: string) =>
    Wagon.insertMany(Array.from({ length: n }, () => ({ wagonNumber: `FUP${String(++seq).padStart(6, '0')}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: loc, updatedAt: new Date() })));

  it('alerts operators once when the rake is ready for an agreed wait, and records history only on change', async () => {
    await wagons(5, 'Mumbai');
    const b = await delayOffer({
      status: 'awaiting-resources',
      preferredDate: new Date(Date.now() + 4 * DAY),
      waitAgreement: { offerVersion: 1, consentedAt: new Date(), proposedDispatchDate: new Date(Date.now() + 4 * DAY) },
    }, { response: 'accepted' });
    const first = await reevaluateWaitingBookings();
    expect(first.ready).toBe(1);
    await reevaluateWaitingBookings();
    expect(await notes(b._id, 'resources-ready')).toHaveLength(1);
    const events = (await FreightRequest.findById(b._id).lean())!.trackingEvents.filter((e) => /re-evaluated/.test(e.event));
    expect(events).toHaveLength(1);
  });

  it('marks an agreed wait stale and asks for renewed consent when the estimate slips', async () => {
    await wagons(2, 'Mumbai'); // 5 needed, only 2 exist anywhere: the rake cannot be completed
    const b = await delayOffer({
      status: 'awaiting-resources',
      preferredDate: new Date(Date.now() + 4 * DAY),
      waitAgreement: { offerVersion: 1, consentedAt: new Date(), proposedDispatchDate: new Date(Date.now() + 4 * DAY) },
    }, { response: 'accepted' });
    const result = await reevaluateWaitingBookings();
    expect(result.stale).toBe(1);
    const doc = (await FreightRequest.findById(b._id).lean())!;
    expect(doc.status).toBe('awaiting-resources'); // nothing changes without people deciding
    expect(doc.waitAgreement!.staleReason).toMatch(/can no longer complete the rake/);
    expect((await notes(b._id, 'estimate-changed'))[0].message).toMatch(/Renewed customer consent is needed/);
    expect(await notes(b._id, 'estimate-changed-customer')).toHaveLength(1);
    await reevaluateWaitingBookings();
    expect(await notes(b._id, 'estimate-changed')).toHaveLength(1); // not repeated
  });

  it('marks an open delayed offer stale so it can no longer be accepted', async () => {
    await wagons(1, 'Mumbai');
    const b = await delayOffer();
    const cycle = await runFollowUpCycle();
    expect(cycle.reevaluation.stale).toBe(1);
    const offer = (await FreightRequest.findById(b._id).lean())!.currentOffer!;
    expect(offer.staleAt).toBeTruthy();
    expect(offer.response).toBeUndefined();
  });
});
