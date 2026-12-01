import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { authenticate } from '../middleware/auth';
import { requireAny } from '../middleware/roleCheck';
import FreightRequest from '../models/FreightRequest';
import Payment from '../models/Payment';
import Company from '../models/Company';
import AuditLog from '../models/AuditLog';
import { sendError } from '../utils/apiResponse';
import { canViewBooking } from '../utils/companyAccess';
import { bookingSummaryDocument, deliveryRecordDocument, paymentReceiptDocument } from '../services/documentService';

/**
 * Authorised document downloads. Access is checked on the server for every request
 * (company members of the owning company, or operators); every download is audited.
 */
const router = Router();

function deliver(res: Response, filename: string, html: string) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.status(200).send(html);
}

async function auditDownload(req: Request, resourceId: string, kind: string) {
  await AuditLog.create({
    correlationId: crypto.randomUUID(),
    action: 'EXPORT',
    resource: 'Document',
    resourceId,
    userId: req.user?.id,
    userEmail: req.user?.email,
    userRole: req.user?.role,
    ipAddress: req.ip,
    after: { document: kind },
    retentionCategory: 'standard',
  });
}

async function companyName(companyId: unknown): Promise<string> {
  if (!companyId) return 'Customer';
  const c = await Company.findById(companyId).select('name').lean();
  return c?.name || 'Customer';
}

/**
 * @openapi
 * /api/documents/bookings/{bookingId}/{type}:
 *   get:
 *     tags: [Documents]
 *     summary: Download a booking document (booking-summary, delivery-record) as printable HTML
 *     security: [{ bearerAuth: [] }]
 * /api/documents/payments/{paymentId}/receipt:
 *   get:
 *     tags: [Documents]
 *     summary: Download the receipt of a provider-confirmed payment (marked SANDBOX for test-mode payments)
 *     security: [{ bearerAuth: [] }]
 */
router.get('/bookings/:bookingId/:type', authenticate, requireAny, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { bookingId, type } = req.params;
    if (type !== 'booking-summary' && type !== 'delivery-record') { sendError(res, 'Unknown document type.', 404); return; }
    if (!mongoose.Types.ObjectId.isValid(bookingId)) { sendError(res, 'Booking not found.', 404); return; }
    const booking = await FreightRequest.findById(bookingId);
    if (!booking) { sendError(res, 'Booking not found.', 404); return; }
    if (!canViewBooking(req, booking)) { sendError(res, 'Not authorised for this booking.', 403); return; }
    if (type === 'delivery-record' && !booking.deliveryRecord) { sendError(res, 'No delivery has been recorded for this booking yet.', 409); return; }
    const name = await companyName(booking.companyId);
    const viewer = req.user?.email || 'authorised user';
    const html = type === 'booking-summary' ? bookingSummaryDocument(booking, name, viewer) : deliveryRecordDocument(booking, name, viewer);
    await auditDownload(req, String(booking._id), type);
    deliver(res, `${booking.bookingRef || booking._id}-${type}.html`, html);
  } catch (e) { next(e); }
});

router.get('/payments/:paymentId/receipt', authenticate, requireAny, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.paymentId)) { sendError(res, 'Payment not found.', 404); return; }
    const payment = await Payment.findById(req.params.paymentId);
    if (!payment) { sendError(res, 'Payment not found.', 404); return; }
    const booking = await FreightRequest.findById(payment.bookingId);
    if (!booking || !canViewBooking(req, booking)) { sendError(res, 'Not authorised for this payment.', 403); return; }
    if (payment.status !== 'captured' || !payment.receiptNumber) {
      sendError(res, 'A receipt is available only after the payment provider confirms the payment.', 409);
      return;
    }
    const html = paymentReceiptDocument(payment, booking, await companyName(booking.companyId), req.user?.email || 'authorised user');
    await auditDownload(req, String(payment._id), 'payment-receipt');
    deliver(res, `${payment.receiptNumber}.html`, html);
  } catch (e) { next(e); }
});

export default router;
