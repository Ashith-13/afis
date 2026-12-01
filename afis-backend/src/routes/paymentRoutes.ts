import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireAny, requireIndustry, requireOperator } from '../middleware/roleCheck';
import {
  getPaymentConfig,
  createOrder,
  verifyPayment,
  razorpayWebhook,
  reconcile,
  bookingPayments,
} from '../controllers/paymentController';

const router = Router();

/**
 * @openapi
 * /api/payments/config:
 *   get:
 *     tags: [Payments]
 *     summary: Whether payments are available, sandbox/live mode, and the public key id
 *     security: [{ bearerAuth: [] }]
 * /api/payments/bookings/{bookingId}/orders:
 *   post:
 *     tags: [Payments]
 *     summary: Create (or return the open) provider order for a booking (owner/admin or booking creator)
 *     description: Amount is the booking's indicative tariff estimate. 503 when no provider credentials are configured or live keys are disabled. Supports Idempotency-Key.
 *     security: [{ bearerAuth: [] }]
 * /api/payments/{paymentId}/verify:
 *   post:
 *     tags: [Payments]
 *     summary: Checkout callback; verifies the signature and asks the provider for capture status. Never marks paid from the callback alone.
 *     security: [{ bearerAuth: [] }]
 * /api/payments/bookings/{bookingId}:
 *   get:
 *     tags: [Payments]
 *     summary: Payments for a booking (company members, operators)
 *     security: [{ bearerAuth: [] }]
 * /api/payments/webhooks/razorpay:
 *   post:
 *     tags: [Payments]
 *     summary: Razorpay webhook (HMAC-SHA256 over the raw body with the webhook secret; idempotent per event id)
 * /api/payments/reconcile:
 *   post:
 *     tags: [Payments]
 *     summary: Ask the provider about payments still open (operators)
 *     security: [{ bearerAuth: [] }]
 */
router.post('/webhooks/razorpay', razorpayWebhook);
router.get('/config', authenticate, requireAny, getPaymentConfig);
router.post('/bookings/:bookingId/orders', authenticate, requireIndustry, createOrder);
router.get('/bookings/:bookingId', authenticate, requireAny, bookingPayments);
router.post('/:paymentId/verify', authenticate, requireIndustry, verifyPayment);
router.post('/reconcile', authenticate, requireOperator, reconcile);

export default router;
