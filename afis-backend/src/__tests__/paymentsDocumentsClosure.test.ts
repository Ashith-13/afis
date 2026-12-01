/**
 * Sandbox payments (orders, checkout verification, signed idempotent webhooks,
 * reconciliation), authorised documents, offer revision requests and booking closure.
 * Provider HTTP calls are mocked; signatures are computed exactly as the provider does.
 */
import { TEST_KEY_SECRET, TEST_WEBHOOK_SECRET } from './helpers/paymentTestEnv';
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import axios from 'axios';
import User from '../models/User';
import Company from '../models/Company';
import FreightRequest from '../models/FreightRequest';
import Payment from '../models/Payment';
import PaymentEvent from '../models/PaymentEvent';
import Notification from '../models/Notification';
import paymentRoutes from '../routes/paymentRoutes';
import documentRoutes from '../routes/documentRoutes';
import freightRoutes from '../routes/freightRoutes';
import { testUtils } from './setup';

const app = express();
app.use(express.json({ verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use('/api/payments', paymentRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/freight', freightRoutes);

const mockedPost = axios.post as jest.Mock;
const mockedGet = axios.get as jest.Mock;

let seq = 0;
async function member(company: any, role: 'owner' | 'admin' | 'member', email: string) {
  const user = await User.create({
    name: email.split('@')[0], email, password: 'Password123!', role: 'industry', isActive: true, isEmailVerified: true,
    companyId: company._id, companyRole: role, membershipStatus: 'active',
  });
  return { user, auth: `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email, role: 'industry' })}` };
}

async function world() {
  seq++;
  const acme = await Company.create({ name: `Acme ${seq}`, normalizedName: `acme ${seq}`, customerId: `AFIS-CUST-${String(seq).padStart(10, 'A')}` });
  const rivalCo = await Company.create({ name: `Rival ${seq}`, normalizedName: `rival ${seq}`, customerId: `AFIS-CUST-${String(seq).padStart(10, 'B')}` });
  const owner = await member(acme, 'owner', `owner${seq}@acme.test`);
  const staff = await member(acme, 'member', `staff${seq}@acme.test`);
  const rival = await member(rivalCo, 'owner', `owner${seq}@rival.test`);
  const op = await User.create({ name: 'Ops', email: `ops${seq}@rail.test`, password: 'Password123!', role: 'operator', isActive: true, isEmailVerified: true });
  const operator = `Bearer ${testUtils.generateAccessToken({ id: String(op._id), email: op.email, role: 'operator' })}`;
  const booking = await FreightRequest.create({
    userId: owner.user._id, companyId: acme._id, bookingRef: `AFIS-261024-TEST${String(seq).padStart(2, '0')}X`,
    commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 116, preferredDate: new Date(),
    requiredDeliveryDate: new Date(Date.now() + 7 * 86_400_000), status: 'approved', estimatedCost: 123456.78,
    tariffBreakdown: { rateSource: 'AFIS-CONFIGURABLE-ESTIMATE-TABLE', rateVersion: '2026.1-demo', officialRailwayTariff: false },
    specialInstructions: '<script>alert(1)</script> siding 2',
  });
  return { acme, owner, staff, rival, operator, booking };
}

function signWebhook(body: object) {
  const raw = JSON.stringify(body);
  return { raw, signature: crypto.createHmac('sha256', TEST_WEBHOOK_SECRET).update(raw).digest('hex') };
}

function postWebhook(body: object, eventId: string, signatureOverride?: string) {
  const { raw, signature } = signWebhook(body);
  return request(app).post('/api/payments/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signatureOverride ?? signature)
    .set('x-razorpay-event-id', eventId)
    .send(raw);
}

function capturedEvent(orderId: string, amount: number, paymentId = 'pay_TEST1') {
  return { event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, currency: 'INR', status: 'captured' } } } };
}

beforeEach(() => {
  mockedPost.mockReset();
  mockedGet.mockReset();
  mockedPost.mockImplementation(async (_url: string, body: any) => ({ data: { id: `order_${crypto.randomBytes(4).toString('hex')}`, amount: body.amount, currency: 'INR', status: 'created' } }));
});

describe('payment orders', () => {
  it('reports sandbox mode and creates one order per booking, reusing it on retry', async () => {
    const w = await world();
    const cfg = await request(app).get('/api/payments/config').set('Authorization', w.owner.auth);
    expect(cfg.body.data).toEqual(expect.objectContaining({ available: true, mode: 'test', note: expect.stringMatching(/no real money/) }));

    const first = await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth);
    expect(first.status).toBe(201);
    expect(first.body.data.payment).toEqual(expect.objectContaining({ status: 'created', amountPaise: 12345678, mode: 'test' }));
    expect(first.body.data.payment.amountBasis).toMatch(/not an official Indian Railways tariff/);
    const again = await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth);
    expect(again.status).toBe(200);
    expect(again.body.data.payment._id).toBe(first.body.data.payment._id);
    expect(mockedPost).toHaveBeenCalledTimes(1);
    expect(mockedPost.mock.calls[0][2]).toEqual(expect.objectContaining({ timeout: 10_000, auth: expect.any(Object) }));
  });

  it('enforces company roles, booking status and a payable amount', async () => {
    const w = await world();
    expect((await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.staff.auth)).status).toBe(403); // member, not creator
    expect((await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.rival.auth)).status).toBe(403);
    await FreightRequest.updateOne({ _id: w.booking._id }, { $set: { status: 'pending' } });
    const notOpen = await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth);
    expect(notOpen.status).toBe(409);
    expect(notOpen.body.errors).toEqual({ code: 'PAYMENT_NOT_OPEN' });
    await FreightRequest.updateOne({ _id: w.booking._id }, { $set: { status: 'approved' }, $unset: { estimatedCost: 1 } });
    expect((await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth)).status).toBe(409);
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('reports an unavailable provider honestly and records nothing', async () => {
    const w = await world();
    mockedPost.mockReset();
    mockedPost.mockRejectedValue(Object.assign(new Error('socket hang up'), { response: undefined }));
    const res = await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth);
    expect(res.status).toBe(503);
    expect(mockedPost).toHaveBeenCalledTimes(3); // retried with backoff
    expect(await Payment.countDocuments()).toBe(0);
  });
});

describe('checkout verification and webhooks', () => {
  async function order(w: Awaited<ReturnType<typeof world>>) {
    const res = await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth);
    return res.body.data.payment;
  }

  it('never marks a payment paid from the browser callback alone', async () => {
    const w = await world();
    const p = await order(w);
    const bad = await request(app).post(`/api/payments/${p._id}/verify`).set('Authorization', w.owner.auth)
      .send({ razorpay_order_id: p.providerOrderId, razorpay_payment_id: 'pay_X', razorpay_signature: 'a'.repeat(64) });
    expect(bad.status).toBe(400);

    const sig = crypto.createHmac('sha256', TEST_KEY_SECRET).update(`${p.providerOrderId}|pay_X`).digest('hex');
    mockedGet.mockResolvedValue({ data: { id: 'pay_X', order_id: p.providerOrderId, amount: p.amountPaise, currency: 'INR', status: 'authorized' } });
    const ok = await request(app).post(`/api/payments/${p._id}/verify`).set('Authorization', w.owner.auth)
      .send({ razorpay_order_id: p.providerOrderId, razorpay_payment_id: 'pay_X', razorpay_signature: sig });
    expect(ok.status).toBe(200);
    expect(ok.body.data.payment.status).toBe('authorized');
    expect(ok.body.message).toMatch(/not marked paid/);
    expect((await request(app).get(`/api/documents/payments/${p._id}/receipt`).set('Authorization', w.owner.auth)).status).toBe(409);
  });

  it('captures from a signed webhook exactly once, notifies the company and issues a SANDBOX receipt', async () => {
    const w = await world();
    const p = await order(w);
    expect((await postWebhook(capturedEvent(p.providerOrderId, p.amountPaise), 'evt_1', 'f'.repeat(64))).status).toBe(400);
    expect((await Payment.findById(p._id).lean())!.status).toBe('created');

    const first = await postWebhook(capturedEvent(p.providerOrderId, p.amountPaise), 'evt_1');
    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({ duplicate: false, outcome: 'captured' });
    const retry = await postWebhook(capturedEvent(p.providerOrderId, p.amountPaise), 'evt_1');
    expect(retry.body.data).toEqual({ duplicate: true, outcome: 'duplicate' });
    const otherEvent = await postWebhook({ ...capturedEvent(p.providerOrderId, p.amountPaise), event: 'order.paid' }, 'evt_2');
    expect(otherEvent.body.data.outcome).toBe('already-captured');

    const paid = (await Payment.findById(p._id).lean())!;
    expect(paid).toEqual(expect.objectContaining({ status: 'captured', confirmedBy: 'webhook', providerPaymentId: 'pay_TEST1' }));
    expect(paid.receiptNumber).toMatch(/^TEST-AFIS-RCPT-/);
    expect(await PaymentEvent.countDocuments()).toBe(2);
    expect(await Notification.countDocuments({ type: 'payment-captured', audience: 'company' })).toBe(1);
    const events = (await FreightRequest.findById(w.booking._id).lean())!.trackingEvents;
    expect(events.filter((e) => /Sandbox payment confirmed/.test(e.event))).toHaveLength(1);

    const receipt = await request(app).get(`/api/documents/payments/${p._id}/receipt`).set('Authorization', w.staff.auth);
    expect(receipt.status).toBe(200);
    expect(receipt.text).toMatch(/SANDBOX \/ TEST PAYMENT/);
    expect(receipt.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'");
    expect((await request(app).get(`/api/documents/payments/${p._id}/receipt`).set('Authorization', w.rival.auth)).status).toBe(403);

    // A second order for an already-paid booking is refused.
    expect((await request(app).post(`/api/payments/bookings/${w.booking._id}/orders`).set('Authorization', w.owner.auth)).status).toBe(409);
  });

  it('does not capture on an amount mismatch and records failures', async () => {
    const w = await world();
    const p = await order(w);
    const mismatch = await postWebhook(capturedEvent(p.providerOrderId, p.amountPaise - 100), 'evt_m');
    expect(mismatch.body.data.outcome).toBe('mismatch');
    expect((await Payment.findById(p._id).lean())!.status).toBe('created');

    const failed = await postWebhook({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_F', order_id: p.providerOrderId, amount: p.amountPaise, currency: 'INR', error_description: 'Card declined' } } } }, 'evt_f');
    expect(failed.body.data.outcome).toBe('failed');
    expect((await Payment.findById(p._id).lean())!.failureReason).toBe('Card declined');
    expect(await Notification.countDocuments({ type: 'payment-failed' })).toBe(1);

    const unknown = await postWebhook(capturedEvent('order_nope', 100), 'evt_u');
    expect(unknown.body.data.outcome).toBe('unknown-order');
  });

  it('reconciles open payments against the provider', async () => {
    const w = await world();
    const p = await order(w);
    mockedGet.mockResolvedValue({ data: { items: [{ id: 'pay_R', order_id: p.providerOrderId, amount: p.amountPaise, currency: 'INR', status: 'captured' }] } });
    const res = await request(app).post('/api/payments/reconcile').set('Authorization', w.operator).send({ olderThanMinutes: 0 });
    expect(res.body.data).toEqual(expect.objectContaining({ checked: 1, captured: 1 }));
    expect((await Payment.findById(p._id).lean())!).toEqual(expect.objectContaining({ status: 'captured', confirmedBy: 'provider-api' }));
    expect((await request(app).post('/api/payments/reconcile').set('Authorization', w.owner.auth)).status).toBe(403);
  });
});

describe('documents', () => {
  it('serves escaped, labelled booking documents to the company only', async () => {
    const w = await world();
    const doc = await request(app).get(`/api/documents/bookings/${w.booking._id}/booking-summary`).set('Authorization', w.staff.auth);
    expect(doc.status).toBe(200);
    expect(doc.headers['content-disposition']).toMatch(/attachment; filename="AFIS-261024-TEST\d+X-booking-summary\.html"/);
    expect(doc.text).toMatch(/NOT a Railway Receipt/);
    expect(doc.text).not.toContain('<script>alert(1)</script>');
    expect(doc.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect((await request(app).get(`/api/documents/bookings/${w.booking._id}/booking-summary`).set('Authorization', w.rival.auth)).status).toBe(403);
    expect((await request(app).get(`/api/documents/bookings/${w.booking._id}/delivery-record`).set('Authorization', w.owner.auth)).status).toBe(409);
    expect((await request(app).get(`/api/documents/bookings/${w.booking._id}/secret-file`).set('Authorization', w.owner.auth)).status).toBe(404);
  });
});

describe('offer revision requests and closure', () => {
  it('lets the customer ask for a revised offer, returning the booking to review', async () => {
    const w = await world();
    await FreightRequest.updateOne({ _id: w.booking._id }, { $set: { status: 'offered', currentOffer: { offeredQuantity: 80, offeredDispatchDate: new Date(), reason: 'Only 80 t', offeredAt: new Date() } } });
    expect((await request(app).put(`/api/freight/${w.booking._id}/offer/request-revision`).set('Authorization', w.owner.auth).send({})).status).toBe(400);
    expect((await request(app).put(`/api/freight/${w.booking._id}/offer/request-revision`).set('Authorization', w.staff.auth).send({ reason: 'Need 100 t at least' })).status).toBe(403);
    const res = await request(app).put(`/api/freight/${w.booking._id}/offer/request-revision`).set('Authorization', w.owner.auth).send({ reason: 'Need 100 t at least' });
    expect(res.status).toBe(200);
    expect(res.body.data.freight.status).toBe('pending');
    expect(res.body.data.freight.currentOffer).toEqual(expect.objectContaining({ response: 'revision-requested', responseNote: 'Need 100 t at least' }));
    expect(await Notification.countDocuments({ type: 'request-revision', audience: 'operators', actionRequired: true })).toBe(1);
  });

  it('closes a delivered booking only when no discrepancy is open, with a reconciliation, and then freezes it', async () => {
    const w = await world();
    await FreightRequest.updateOne({ _id: w.booking._id }, {
      $set: {
        status: 'delivered',
        deliveryRecord: { deliveredAt: new Date(), deliveredQuantityTonnes: 110, source: 'operator-entered' },
        discrepancies: [{ type: 'shortage', description: '6 t short', status: 'open' }],
      },
    });
    expect((await request(app).put(`/api/freight/${w.booking._id}/close`).set('Authorization', w.owner.auth).send({})).status).toBe(403);
    expect((await request(app).put(`/api/freight/${w.booking._id}/close`).set('Authorization', w.operator).send({})).status).toBe(409);

    const discId = (await FreightRequest.findById(w.booking._id).lean())!.discrepancies[0]._id;
    await request(app).put(`/api/freight/${w.booking._id}/discrepancies/${discId}/resolve`).set('Authorization', w.operator)
      .send({ outcome: 'resolved', resolution: 'Shortage credited' }).expect(200);
    const closed = await request(app).put(`/api/freight/${w.booking._id}/close`).set('Authorization', w.operator).send({ note: 'Reconciled with customer' });
    expect(closed.status).toBe(200);
    expect(closed.body.data.freight.status).toBe('closed');
    expect(closed.body.data.freight.closure.reconciliation).toEqual(expect.objectContaining({
      bookedQuantity: 116, deliveredQuantityTonnes: 110, shortfallTonnes: 6, discrepancies: { resolved: 1, notUpheld: 0 },
    }));
    expect(await Notification.countDocuments({ type: 'close', audience: 'company' })).toBe(1);

    // Closed is terminal: no further reports or transitions.
    expect((await request(app).post(`/api/freight/${w.booking._id}/discrepancies`).set('Authorization', w.owner.auth).send({ type: 'damage', description: 'late claim' })).status).toBe(409);
    expect((await request(app).put(`/api/freight/${w.booking._id}/close`).set('Authorization', w.operator).send({})).status).toBe(400);
    const doc = await request(app).get(`/api/documents/bookings/${w.booking._id}/delivery-record`).set('Authorization', w.owner.auth);
    expect(doc.text).toMatch(/not a signed proof of delivery/);
    expect(doc.text).toMatch(/Reconciled with customer/);
  });
});
