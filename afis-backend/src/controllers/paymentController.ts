import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendError } from '../utils/apiResponse';
import {
  PaymentError,
  paymentConfig,
  createPaymentOrder,
  verifyCheckout,
  handleWebhook,
  reconcileOpenPayments,
  listBookingPayments,
} from '../services/payments/paymentService';

function fail(res: Response, next: NextFunction, err: unknown) {
  if (err instanceof PaymentError) {
    sendError(res, err.message, err.statusCode, err.code ? { code: err.code } : undefined);
    return;
  }
  next(err);
}

export const getPaymentConfig = (_req: Request, res: Response): void => {
  sendSuccess(res, paymentConfig());
};

export const createOrder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const raw = req.headers['idempotency-key'];
    const key = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 128) : undefined;
    const { payment, replayed } = await createPaymentOrder(req, req.params.bookingId, key);
    sendSuccess(res, { payment, replayed, config: paymentConfig() }, replayed ? 'Existing open payment returned' : 'Payment order created', replayed ? 200 : 201);
  } catch (e) { fail(res, next, e); }
};

export const verifyPayment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await verifyCheckout(req, req.params.paymentId, req.body || {});
    sendSuccess(res, result, result.note);
  } catch (e) { fail(res, next, e); }
};

/** Provider webhook: authenticated by HMAC signature over the raw body, not by a user session. */
export const razorpayWebhook = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await handleWebhook((req as any).rawBody, req.headers as Record<string, unknown>, req.body);
    sendSuccess(res, result, result.duplicate ? 'Event already processed' : 'Event processed');
  } catch (e) { fail(res, next, e); }
};

export const reconcile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const minutes = Number(req.body?.olderThanMinutes);
    sendSuccess(res, await reconcileOpenPayments(Number.isFinite(minutes) && minutes >= 0 ? minutes * 60_000 : undefined), 'Reconciliation complete');
  } catch (e) { fail(res, next, e); }
};

export const bookingPayments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, { payments: await listBookingPayments(req, req.params.bookingId), config: paymentConfig() });
  } catch (e) { fail(res, next, e); }
};
