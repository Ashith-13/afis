import crypto from 'crypto';
import mongoose from 'mongoose';
import { Request } from 'express';
import Payment, { IPayment } from '../../models/Payment';
import PaymentEvent from '../../models/PaymentEvent';
import FreightRequest, { IFreightRequest } from '../../models/FreightRequest';
import AuditLog from '../../models/AuditLog';
import env from '../../config/env';
import logger from '../../utils/logger';
import { canCommitBooking, canViewBooking, isStaff } from '../../utils/companyAccess';
import { notifyBookingEvent } from '../bookingNotificationService';
import * as razorpay from './razorpayAdapter';
import { PaymentProviderError } from './razorpayAdapter';

/**
 * Payment workflow for bookings.
 *
 * A payment becomes 'captured' ONLY from the provider: a signed webhook, or a server-side
 * lookup at the provider's API. The browser's checkout callback is signature-checked and
 * moves a payment to 'authorized' at most. Webhooks are idempotent per provider event id.
 */
export class PaymentError extends Error {
  constructor(message: string, public statusCode: number, public code?: string) {
    super(message);
  }
}

export function allowedStatuses(): string[] {
  return env.PAYMENT_ALLOWED_STATUSES.split(',').map((s) => s.trim()).filter(Boolean);
}

export function paymentConfig() {
  const configured = razorpay.isConfigured();
  const mode = configured ? razorpay.mode() : null;
  return {
    provider: 'razorpay',
    available: configured && (mode === 'test' || env.ALLOW_LIVE_PAYMENTS),
    mode,
    keyId: configured ? razorpay.publicKeyId() : undefined,
    webhookConfigured: razorpay.webhookConfigured(),
    allowedBookingStatuses: allowedStatuses(),
    note: !configured
      ? 'No payment provider credentials are configured; payments are unavailable.'
      : mode === 'test'
        ? 'Sandbox (test mode): no real money moves.'
        : env.ALLOW_LIVE_PAYMENTS ? 'Live mode.' : 'Live keys are configured but live payments are disabled.',
  };
}

function amountFor(booking: IFreightRequest): { amountPaise: number; amountBasis: string } {
  const cost = Number(booking.estimatedCost);
  if (!Number.isFinite(cost) || cost < 1) {
    throw new PaymentError('This booking has no payable amount yet (no tariff estimate is recorded).', 409, 'NO_AMOUNT');
  }
  const version = (booking.tariffBreakdown as any)?.rateVersion || 'unknown version';
  return {
    amountPaise: Math.round(cost * 100),
    amountBasis: `AFIS indicative tariff estimate (${version}); not an official Indian Railways tariff`,
  };
}

async function audit(req: Request | null, action: string, payment: IPayment, after: Record<string, unknown>, session?: mongoose.ClientSession) {
  await AuditLog.create(
    [{
      correlationId: crypto.randomUUID(),
      action: action as any,
      resource: 'Payment',
      resourceId: String(payment._id),
      userId: req?.user?.id,
      userEmail: req?.user?.email,
      userRole: req?.user?.role || 'system',
      ipAddress: req?.ip,
      businessContext: { freightRequestId: String(payment.bookingId) },
      after,
      retentionCategory: 'extended',
    }],
    session ? { session } : {}
  );
}

async function loadBookingFor(req: Request, bookingId: string, access: 'view' | 'commit'): Promise<IFreightRequest> {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new PaymentError('Booking not found.', 404);
  const booking = await FreightRequest.findById(bookingId);
  if (!booking) throw new PaymentError('Booking not found.', 404);
  const ok = access === 'commit' ? canCommitBooking(req, booking) : canViewBooking(req, booking);
  if (!ok) throw new PaymentError('Not authorised for this booking.', 403);
  return booking;
}

/** Creates (or returns the open) provider order for a booking. */
export async function createPaymentOrder(req: Request, bookingId: string, idempotencyKey?: string) {
  const booking = await loadBookingFor(req, bookingId, 'commit');
  if (!allowedStatuses().includes(booking.status)) {
    throw new PaymentError(`Payment is not open for a booking in status "${booking.status}". Allowed: ${allowedStatuses().join(', ')}.`, 409, 'PAYMENT_NOT_OPEN');
  }
  if (await Payment.exists({ bookingId: booking._id, status: 'captured' })) {
    throw new PaymentError('This booking has already been paid.', 409, 'ALREADY_PAID');
  }
  if (idempotencyKey) {
    const replay = await Payment.findOne({ bookingId: booking._id, idempotencyKey });
    if (replay) return { payment: replay, replayed: true };
  }
  const { amountPaise, amountBasis } = amountFor(booking);
  const open = await Payment.findOne({ bookingId: booking._id, status: { $in: ['created', 'authorized'] }, amountPaise });
  if (open) return { payment: open, replayed: true };

  let order: razorpay.ProviderOrder;
  try {
    order = await razorpay.createOrder({
      amountPaise,
      receipt: String(booking.bookingRef || booking._id).slice(0, 40),
      notes: { bookingId: String(booking._id), bookingRef: String(booking.bookingRef || '') },
    });
  } catch (err) {
    if (err instanceof PaymentProviderError) throw new PaymentError(err.message, err.statusCode, err.code);
    throw err;
  }
  if (order.amount !== amountPaise || order.currency !== 'INR') {
    throw new PaymentError('The payment provider returned an order that does not match the booking amount.', 502, 'ORDER_MISMATCH');
  }
  const payment = await Payment.create({
    bookingId: booking._id,
    companyId: booking.companyId,
    createdBy: new mongoose.Types.ObjectId(req.user!.id),
    mode: razorpay.mode(),
    amountPaise,
    currency: 'INR',
    amountBasis,
    status: 'created',
    providerOrderId: order.id,
    idempotencyKey,
  });
  await audit(req, 'CREATE', payment, { providerOrderId: order.id, amountPaise, mode: payment.mode });
  return { payment, replayed: false };
}

async function nextReceiptNumber(payment: IPayment, booking: IFreightRequest | null): Promise<string> {
  const base = `${payment.mode === 'test' ? 'TEST-' : ''}AFIS-RCPT-${booking?.bookingRef || String(payment.bookingId).slice(-8).toUpperCase()}`;
  return `${base}-${String(payment._id).slice(-6).toUpperCase()}`;
}

/**
 * Marks a payment captured from a provider confirmation. Verifies order and amount.
 * Returns the outcome recorded for the event.
 */
async function applyCapture(
  payment: IPayment,
  providerPayment: { id: string; order_id: string; amount: number; currency: string },
  confirmedBy: 'webhook' | 'provider-api',
  session?: mongoose.ClientSession
): Promise<string> {
  if (payment.status === 'captured') return 'already-captured';
  if (providerPayment.order_id !== payment.providerOrderId || providerPayment.amount !== payment.amountPaise || providerPayment.currency !== 'INR') {
    payment.failureReason = 'Provider confirmation did not match the order or amount; not marked paid. Investigate.';
    await payment.save(session ? { session } : {});
    logger.error('Payment confirmation mismatch', { paymentId: String(payment._id), providerPayment });
    return 'mismatch';
  }
  const booking = await FreightRequest.findById(payment.bookingId).session(session || null);
  payment.status = 'captured';
  payment.providerPaymentId = providerPayment.id;
  payment.capturedAt = new Date();
  payment.confirmedBy = confirmedBy;
  payment.failureReason = undefined;
  payment.receiptNumber = await nextReceiptNumber(payment, booking);
  try {
    await payment.save(session ? { session } : {});
  } catch (err: any) {
    if (err?.code === 11000 && String(err?.message || '').includes('one_captured_per_booking')) {
      // A second successful payment for the same booking: never hide it.
      throw new PaymentError('Duplicate payment captured for this booking; a refund is required.', 409, 'DUPLICATE_CAPTURE');
    }
    throw err;
  }
  if (booking) {
    booking.trackingEvents.push({
      event: payment.mode === 'test' ? 'Sandbox payment confirmed by provider (test mode, no real money)' : 'Payment confirmed by provider',
      timestamp: new Date(),
      location: booking.sourceStation,
      kind: 'actual',
      source: confirmedBy === 'webhook' ? 'razorpay-webhook' : 'razorpay-api',
    });
    await booking.save(session ? { session } : {});
    await notifyBookingEvent(booking, 'payment-captured', String(payment._id), payment.mode === 'test' ? 'sandbox test payment' : payment.receiptNumber, session);
  }
  await audit(null, 'UPDATE', payment, { status: 'captured', confirmedBy, receiptNumber: payment.receiptNumber }, session);
  return 'captured';
}

async function applyFailure(payment: IPayment, reason: string, session?: mongoose.ClientSession): Promise<string> {
  if (payment.status === 'captured') return 'ignored-already-captured';
  payment.status = 'failed';
  payment.failureReason = reason.slice(0, 500);
  await payment.save(session ? { session } : {});
  const booking = await FreightRequest.findById(payment.bookingId).session(session || null);
  if (booking) await notifyBookingEvent(booking, 'payment-failed', String(payment._id), reason, session);
  await audit(null, 'UPDATE', payment, { status: 'failed', reason }, session);
  return 'failed';
}

/**
 * Browser checkout callback. Verifies the signature (proves the callback came from the
 * provider's checkout for this order) and then asks the provider directly whether the
 * payment is captured. Never marks paid from the callback alone.
 */
export async function verifyCheckout(req: Request, paymentId: string, body: Record<string, unknown>) {
  if (!mongoose.Types.ObjectId.isValid(paymentId)) throw new PaymentError('Payment not found.', 404);
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new PaymentError('Payment not found.', 404);
  await loadBookingFor(req, String(payment.bookingId), 'commit');

  const orderId = String(body.razorpay_order_id || '');
  const providerPaymentId = String(body.razorpay_payment_id || '');
  if (orderId !== payment.providerOrderId || !providerPaymentId) throw new PaymentError('Callback does not match this payment.', 400);
  if (!razorpay.verifyCheckoutSignature(orderId, providerPaymentId, body.razorpay_signature)) {
    await audit(req, 'OTHER', payment, { event: 'checkout-signature-invalid' });
    throw new PaymentError('Payment signature verification failed.', 400, 'BAD_SIGNATURE');
  }
  if (payment.status === 'created') {
    payment.status = 'authorized';
    payment.providerPaymentId = providerPaymentId;
    payment.signatureVerifiedAt = new Date();
    await payment.save();
  }
  if (payment.status !== 'captured') {
    try {
      const remote = await razorpay.fetchPayment(providerPaymentId);
      if (remote.status === 'captured') await applyCapture(payment, remote, 'provider-api');
      else if (remote.status === 'failed') await applyFailure(payment, remote.error_description || 'Provider reported failure');
    } catch (err: any) {
      logger.warn('Provider confirmation unavailable after checkout; awaiting webhook', { paymentId, error: err?.message });
    }
  }
  const fresh = await Payment.findById(payment._id);
  return {
    payment: fresh,
    note: fresh?.status === 'captured'
      ? 'Payment confirmed by the provider.'
      : 'Signature verified; waiting for the provider to confirm capture. The booking is not marked paid until then.',
  };
}

/**
 * Signed webhook. Idempotent: each provider event id is applied at most once. Returns
 * quickly with a recorded outcome so the provider stops retrying.
 */
export async function handleWebhook(rawBody: Buffer | undefined, headers: Record<string, unknown>, body: any) {
  if (!razorpay.webhookConfigured()) throw new PaymentError('Webhook secret not configured.', 503, 'WEBHOOK_NOT_CONFIGURED');
  if (!razorpay.verifyWebhookSignature(rawBody, headers['x-razorpay-signature'])) {
    throw new PaymentError('Invalid webhook signature.', 400, 'BAD_SIGNATURE');
  }
  const payloadSha256 = crypto.createHash('sha256').update(rawBody!).digest('hex');
  const eventId = String(headers['x-razorpay-event-id'] || `sha256:${payloadSha256}`);
  const type = String(body?.event || 'unknown');
  const entity = body?.payload?.payment?.entity;
  const orderId = entity?.order_id || body?.payload?.order?.entity?.id;

  if (await PaymentEvent.exists({ provider: 'razorpay', eventId })) return { duplicate: true, outcome: 'duplicate' };

  const session = await mongoose.startSession();
  let outcome = 'ignored';
  try {
    await session.withTransaction(async () => {
      outcome = 'ignored';
      const payment = orderId ? await Payment.findOne({ providerOrderId: orderId }).session(session) : null;
      if (!payment) outcome = 'unknown-order';
      else if ((type === 'payment.captured' || type === 'order.paid') && entity) outcome = await applyCapture(payment, entity, 'webhook', session);
      else if (type === 'payment.failed') outcome = await applyFailure(payment, entity?.error_description || 'Provider reported failure', session);
      await PaymentEvent.create(
        [{ provider: 'razorpay', eventId, type, providerOrderId: orderId, providerPaymentId: entity?.id, payloadSha256, outcome }],
        { session }
      );
    });
  } catch (err: any) {
    if (err?.code === 11000 && String(err?.message || '').includes('eventId')) return { duplicate: true, outcome: 'duplicate' };
    throw err;
  } finally {
    await session.endSession();
  }
  return { duplicate: false, outcome };
}

/** Operator reconciliation: asks the provider about payments still open after `olderThanMs`. */
export async function reconcileOpenPayments(olderThanMs = 10 * 60 * 1000) {
  if (!razorpay.isConfigured()) throw new PaymentError('Payments are not configured; nothing to reconcile.', 503, 'PAYMENT_PROVIDER_NOT_CONFIGURED');
  const open = await Payment.find({ status: { $in: ['created', 'authorized'] }, createdAt: { $lt: new Date(Date.now() - olderThanMs) } }).limit(200);
  const summary = { checked: 0, captured: 0, failed: 0, unchanged: 0, errors: 0 };
  for (const payment of open) {
    summary.checked++;
    try {
      const remote = await razorpay.fetchOrderPayments(payment.providerOrderId);
      const captured = remote.find((p) => p.status === 'captured');
      if (captured) {
        if ((await applyCapture(payment, captured, 'provider-api')) === 'captured') summary.captured++;
        else summary.unchanged++;
      } else if (remote.length && remote.every((p) => p.status === 'failed')) {
        await applyFailure(payment, remote[remote.length - 1].error_description || 'All attempts failed');
        summary.failed++;
      } else {
        summary.unchanged++;
      }
      payment.lastReconciledAt = new Date();
      await Payment.updateOne({ _id: payment._id }, { $set: { lastReconciledAt: payment.lastReconciledAt } });
    } catch (err: any) {
      summary.errors++;
      logger.warn('Reconciliation lookup failed', { paymentId: String(payment._id), error: err?.message });
    }
  }
  return summary;
}

export async function listBookingPayments(req: Request, bookingId: string) {
  if (!isStaff(req)) await loadBookingFor(req, bookingId, 'view');
  else if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new PaymentError('Booking not found.', 404);
  return Payment.find({ bookingId }).sort({ createdAt: -1 }).lean();
}
