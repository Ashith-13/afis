/**
 * Delayed fulfilment (Await) with explicit customer consent:
 * evidence-based proposal -> versioned offer -> customer accepts (awaiting-resources) or
 * declines (back to operator review, never auto-rejected) -> operator decides.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Company from '../models/Company';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import Notification from '../models/Notification';
import StationDailySlot from '../models/StationDailySlot';
import freightRoutes from '../routes/freightRoutes';
import notificationRoutes from '../routes/notificationRoutes';
import emailService from '../services/emailService';
import { testUtils } from './setup';

const app = express();
app.use(express.json());
app.use('/api/freight', freightRoutes);
app.use('/api/notifications', notificationRoutes);

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
let seq = 0;

async function person(role: 'industry' | 'operator', fields: Record<string, unknown> = {}) {
  seq += 1;
  const user = await User.create({
    name: `User ${seq}`, email: `u${seq}@delay.test`, password: 'Password123!', role, isActive: true, isEmailVerified: true, ...fields,
  });
  return { user, auth: `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email: user.email, role })}` };
}

async function world() {
  const company = await Company.create({ name: `Steelco ${seq}`, normalizedName: `steelco ${seq}`, customerId: `AFIS-CUST-${String(++seq).padStart(10, '0')}` });
  const owner = await person('industry', { companyId: company._id, companyRole: 'owner', membershipStatus: 'active' });
  const member = await person('industry', { companyId: company._id, companyRole: 'member', membershipStatus: 'active' });
  const operator = await person('operator');
  // Two BOXN at Mumbai, three far away in Delhi: the 5-wagon rake is short on the requested date.
  const at = (loc: string) => ({ wagonNumber: `DLY${String(++seq).padStart(6, '0')}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: loc });
  await Wagon.insertMany([at('Mumbai'), at('Mumbai'), at('Delhi'), at('Delhi'), at('Delhi')]);
  const booking = await FreightRequest.create({
    userId: owner.user._id, companyId: company._id, bookingRef: `AFIS-261101-DLY${String(seq).padStart(4, '0')}`,
    commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 300,
    preferredDate: new Date(Date.now() + 1 * DAY), requiredDeliveryDate: new Date(Date.now() + 4 * DAY), status: 'pending',
  });
  return { company, owner, member, operator, booking };
}

const put = (path: string, auth: string, body: Record<string, unknown> = {}, key?: string) => {
  const r = request(app).put(path).set('Authorization', auth);
  if (key) r.set('Idempotency-Key', key);
  return r.send(body);
};

describe('delayed fulfilment with explicit consent', () => {
  it('proposes a delay from planning evidence, notifies the company and records the real email result', async () => {
    const w = await world();
    const res = await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, { reason: 'Rake cannot be completed at Mumbai on the requested date' });
    expect(res.status).toBe(200);
    const offer = res.body.data.freight.currentOffer;
    expect(res.body.data.freight.status).toBe('offered');
    expect(offer).toEqual(expect.objectContaining({ kind: 'delay', version: 1, offeredQuantity: 300 }));
    expect(offer.delay.delayDays).toBeGreaterThanOrEqual(1);
    expect(offer.delay.estimateBasis).toBe('planning-assessment');
    expect(offer.delay.revisedDeliveryEarliest).toBeTruthy();
    expect(offer.delay.revisedDeliveryLatest).toBeUndefined(); // no observed transits: no upper bound is invented
    // Formation and loading durations are not configured: the default dates are "not before" bounds.
    expect(offer.delay.lowerBound).toBe(true);
    expect(offer.delay.assumptions[0]).toMatch(/^Dispatch and delivery are "not before" dates/);
    expect(offer.delay.reasons.join(' ')).toMatch(/3 of 5 BOXN wagons are not at Mumbai by the requested dispatch date/);
    expect(offer.delay.reasons.join(' ')).toMatch(/must be positioned from other stations/);
    expect(offer.delay.unavailableData.join(' ')).toMatch(/FOIS\/CRIS not integrated/);
    expect(offer.delay.operatorOverride).toBe(false);
    // Stub mail provider: recorded honestly as not delivered.
    expect(offer.emailDelivery).toEqual(expect.objectContaining({ attempted: 1, delivered: 0, provider: 'stub' }));
    expect(offer.emailDelivery.note).toMatch(/NOT delivered/);

    const note = await Notification.findOne({ freightRequestId: w.booking._id, type: 'propose-delay' }).lean();
    expect(note).toEqual(expect.objectContaining({ audience: 'company', actionRequired: true, title: 'Delayed option to review' }));
    expect(note!.message).toContain(w.booking.bookingRef!);
    expect(note!.message).toMatch(/Your required delivery date: .* Requested dispatch: /);
    expect(note!.message).toMatch(/Proposed dispatch: not before .* \(at least \d+ day\(s\) later than requested; some preparation times are not yet known\)/);
    expect(note!.message).toMatch(/Revised delivery: not before .*; no latest date can be given yet/);
    expect(note!.message).toMatch(/No response deadline applies\./);
    expect(note!.message).toMatch(/Agreeing to wait is not yet railway approval/);
  });

  it('keeps "not before" dates as lower bounds through the customer\'s consent', async () => {
    const w = await world();
    const p = await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, { reason: 'Rake cannot be completed at Mumbai on the requested date' });
    expect(p.status).toBe(200);
    expect(p.body.data.freight.currentOffer.delay.lowerBound).toBe(true);
    const ok = await put(`/api/freight/${w.booking._id}/delay/accept`, w.owner.auth, { offerVersion: 1 }, 'consent-lb');
    expect(ok.status).toBe(200);
    // The consent says what was agreed: a dispatch not before the proposed date, with no latest delivery date.
    expect(ok.body.data.freight.waitAgreement).toEqual(expect.objectContaining({ offerVersion: 1, lowerBound: true }));
    expect(ok.body.data.freight.waitAgreement.revisedDeliveryLatest).toBeUndefined();
  });

  it('records explicit consent, moves the reservation, keeps the original date, and still needs the operator to approve', async () => {
    const w = await world();
    const proposed = ymd(new Date(Date.now() + 4 * DAY));
    const p = await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, {
      reason: 'Waiting for wagons from Delhi', proposedDispatchDate: proposed, conditions: 'Subject to Delhi wagons arriving',
    });
    expect(p.status).toBe(200);
    expect(p.body.data.freight.currentOffer.delay.operatorOverride).toBe(false);
    expect(p.body.data.freight.currentOffer.delay.lowerBound).toBeUndefined(); // a date the operator enters is their commitment
    const path = `/api/freight/${w.booking._id}/delay/accept`;

    expect((await put(path, w.member.auth, { offerVersion: 1 })).status).toBe(403); // members cannot commit the company
    expect((await put(path, w.owner.auth, {})).status).toBe(400); // must name the version
    expect((await put(path, w.owner.auth, { offerVersion: 2 })).status).toBe(409); // not the current offer
    const ok = await put(path, w.owner.auth, { offerVersion: 1 }, 'consent-1');
    expect(ok.status).toBe(200);
    const f = ok.body.data.freight;
    expect(f.status).toBe('awaiting-resources');
    expect(f.waitAgreement).toEqual(expect.objectContaining({ offerVersion: 1, consentedBy: String(w.owner.user._id), conditions: 'Subject to Delhi wagons arriving' }));
    expect(f.waitAgreement.lowerBound).toBeUndefined(); // the operator entered the date: not a bound
    expect(ymd(new Date(f.requestedDispatchDate))).toBe(ymd(w.booking.preferredDate)); // original kept
    expect(ymd(new Date(f.preferredDate))).toBe(proposed);
    expect(f.currentOffer.respondedBy).toBe(String(w.owner.user._id));

    // Idempotent replay and repeated response.
    const replay = await put(path, w.owner.auth, { offerVersion: 1 }, 'consent-1');
    expect(replay.status).toBe(200);
    expect(replay.body.data.replayed).toBe(true);
    expect((await put(path, w.owner.auth, { offerVersion: 1 }, 'consent-2')).status).toBe(400); // no longer offered

    // Reservation now sits on the proposed date.
    const slot = await StationDailySlot.findOne({ stationCode: 'BCT', date: proposed }).lean();
    expect(slot?.bookedQuantity).toBe(300);

    const notes = await Notification.find({ freightRequestId: w.booking._id }).lean();
    expect(notes.find((n) => n.type === 'accept-delay')).toEqual(expect.objectContaining({ audience: 'operators', actionRequired: true }));
    expect(notes.find((n) => n.type === 'wait-agreed')).toEqual(expect.objectContaining({ audience: 'company', actionRequired: false }));
    expect(notes.find((n) => n.type === 'propose-delay')!.resolvedAt).toBeTruthy(); // answered

    // Consent is not approval: the customer cannot approve, the operator can.
    expect((await put(`/api/freight/approve/${w.booking._id}`, w.owner.auth, {})).status).toBe(403);
    const approved = await put(`/api/freight/approve/${w.booking._id}`, w.operator.auth, { operatorNotes: 'Delhi wagons confirmed' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.freight?.status ?? approved.body.data.status ?? (await FreightRequest.findById(w.booking._id))!.status).toBe('approved');
    const decisions = (await FreightRequest.findById(w.booking._id).lean())!.decisions.map((d) => d.action);
    expect(decisions).toEqual(['propose-delay', 'accept-delay', 'approve']);
  });

  it('a declined wait returns to operator review (not cancelled), and the operator then rejects with a reason', async () => {
    const w = await world();
    await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, { reason: 'Wagons must be positioned from Delhi' });
    const declined = await put(`/api/freight/${w.booking._id}/delay/decline`, w.owner.auth, { offerVersion: 1, reason: 'We cannot wait beyond our plant schedule' });
    expect(declined.status).toBe(200);
    expect(declined.body.data.freight.status).toBe('pending');
    expect(declined.body.data.freight.currentOffer.response).toBe('declined');
    const opNote = await Notification.findOne({ freightRequestId: w.booking._id, type: 'decline-delay' }).lean();
    expect(opNote).toEqual(expect.objectContaining({ audience: 'operators', actionRequired: true }));
    expect(opNote!.message).toMatch(/approve, offer an alternative, or reject with a reason/);

    expect((await put(`/api/freight/reject/${w.booking._id}`, w.operator.auth, { operatorNotes: '' })).status).toBe(400); // reason required
    const rejected = await put(`/api/freight/reject/${w.booking._id}`, w.operator.auth, { operatorNotes: 'No feasible rake before the plant deadline' });
    expect(rejected.status).toBe(200);
    expect((await Notification.findOne({ freightRequestId: w.booking._id, type: 'reject' }).lean())!.message).toMatch(/No feasible rake/);
  });

  it('refuses stale, superseded and expired offers', async () => {
    const w = await world();
    await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, { reason: 'First estimate of the delay' });
    const withdrawn = await put(`/api/freight/${w.booking._id}/offer/withdraw`, w.operator.auth, { reason: 'Estimate changed after wagon update' });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data.freight.status).toBe('pending');
    expect((await Notification.findOne({ freightRequestId: w.booking._id, type: 'withdraw-offer' }).lean())!.audience).toBe('company');

    await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, { reason: 'Second, revised estimate' });
    const old = await put(`/api/freight/${w.booking._id}/delay/accept`, w.owner.auth, { offerVersion: 1 });
    expect(old.status).toBe(409);
    expect(old.body.message).toMatch(/replaced \(current version 2\)/);

    await FreightRequest.updateOne({ _id: w.booking._id }, { $set: { 'currentOffer.responseDeadline': new Date(Date.now() - 1000) } });
    const late = await put(`/api/freight/${w.booking._id}/delay/accept`, w.owner.auth, { offerVersion: 2 });
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/deadline .* has passed/);

    await FreightRequest.updateOne({ _id: w.booking._id }, { $unset: { 'currentOffer.responseDeadline': 1 }, $set: { 'currentOffer.staleAt': new Date(), 'currentOffer.staleReason': 'wagon availability changed' } });
    const stale = await put(`/api/freight/${w.booking._id}/delay/accept`, w.owner.auth, { offerVersion: 2 });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toMatch(/being revised: wagon availability changed/);
  });

  it('validates proposals and keeps revised offers and delayed options apart', async () => {
    const w = await world();
    const base = `/api/freight/${w.booking._id}`;
    expect((await put(`${base}/propose-delay`, w.owner.auth, { reason: 'Customer cannot propose' })).status).toBe(403);
    expect((await put(`${base}/propose-delay`, w.operator.auth, { reason: 'x' })).status).toBe(400);
    const notLater = await put(`${base}/propose-delay`, w.operator.auth, { reason: 'Same day is no delay', proposedDispatchDate: ymd(w.booking.preferredDate) });
    expect(notLater.status).toBe(400);
    expect(notLater.body.message).toMatch(/must move dispatch later than requested/);
    const inverted = await put(`${base}/propose-delay`, w.operator.auth, {
      reason: 'Window entered backwards', proposedDispatchDate: ymd(new Date(Date.now() + 3 * DAY)),
      revisedDeliveryEarliest: ymd(new Date(Date.now() + 8 * DAY)), revisedDeliveryLatest: ymd(new Date(Date.now() + 6 * DAY)),
    });
    expect(inverted.status).toBe(400);

    // Far wagons at Howrah (over 3 days of positioning): "now + 2 days" is then on an earlier calendar
    // day than the rake can be ready at any time of day, so the override flag is deterministic.
    await Wagon.updateMany({ currentLocation: 'Delhi' }, { $set: { currentLocation: 'Howrah', currentStation: 'Howrah' } });
    const manual = await put(`${base}/propose-delay`, w.operator.auth, {
      reason: 'Operator knows the yard plan', proposedDispatchDate: ymd(new Date(Date.now() + 2 * DAY)),
      revisedDeliveryEarliest: ymd(new Date(Date.now() + 5 * DAY)), revisedDeliveryLatest: ymd(new Date(Date.now() + 7 * DAY)),
    });
    expect(manual.status).toBe(200);
    expect(manual.body.data.freight.currentOffer.delay.estimateBasis).toBe('operator-entered');
    // Earlier than the planning assessment says the rake can be ready: flagged, not blocked.
    expect(manual.body.data.freight.currentOffer.delay.operatorOverride).toBe(true);

    // A delayed option cannot be "accepted" as revised terms (that would approve without the operator).
    expect((await put(`${base}/offer/accept`, w.owner.auth, { offerVersion: 1 })).status).toBe(409);
    expect((await put(`${base}/offer/decline`, w.owner.auth, { offerVersion: 1 })).status).toBe(409);
  });

  it('denies other companies and handles a failing mail provider without undoing the decision', async () => {
    const w = await world();
    const rival = await world();
    const spy = jest.spyOn(emailService, 'sendEmail').mockRejectedValue(new Error('SMTP connection refused'));
    const p = await put(`/api/freight/${w.booking._id}/propose-delay`, w.operator.auth, { reason: 'Positioning from Delhi needed' });
    spy.mockRestore();
    expect(p.status).toBe(200);
    expect(p.body.data.freight.status).toBe('offered');
    expect(p.body.data.freight.currentOffer.emailDelivery).toEqual(expect.objectContaining({ delivered: 0 }));
    expect(p.body.data.freight.currentOffer.emailDelivery.note).toMatch(/could not be sent: SMTP connection refused/);

    expect((await put(`/api/freight/${w.booking._id}/delay/accept`, rival.owner.auth, { offerVersion: 1 })).status).toBe(403);
    const rivalNotes = await request(app).get('/api/notifications').set('Authorization', rival.owner.auth);
    expect(rivalNotes.body.data.notifications.some((n: { bookingRef?: string }) => n.bookingRef === w.booking.bookingRef)).toBe(false);
  });

  it('keeps ordinary revised offers working, versioned, and preserves the original dispatch date', async () => {
    const w = await world();
    const offer = await put(`/api/freight/${w.booking._id}/offer`, w.operator.auth, { reason: 'Only 240 t possible', offeredQuantity: 240 });
    expect(offer.body.data.freight.currentOffer).toEqual(expect.objectContaining({ kind: 'revision', version: 1 }));
    const accepted = await put(`/api/freight/${w.booking._id}/offer/accept`, w.owner.auth, {}); // version optional here
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.freight.status).toBe('approved');
    expect(ymd(new Date(accepted.body.data.freight.requestedDispatchDate))).toBe(ymd(w.booking.preferredDate));
    expect(mongoose.isValidObjectId(accepted.body.data.freight.currentOffer.respondedBy)).toBe(true);
  });
});
