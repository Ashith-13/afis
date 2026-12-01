import axios, { AxiosError } from 'axios';
import crypto from 'crypto';
import env from '../../config/env';
import logger from '../../utils/logger';

/**
 * Razorpay REST adapter (Orders API, Payments API, signature checks).
 *
 * No credentials are bundled. When RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are absent,
 * isConfigured() is false and callers must report the provider as unavailable rather
 * than simulate a payment. Test keys (rzp_test_...) put the provider in sandbox mode.
 */
const BASE_URL = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

export class PaymentProviderError extends Error {
  constructor(message: string, public statusCode: number, public code: string) {
    super(message);
  }
}

export interface ProviderOrder { id: string; amount: number; currency: string; receipt?: string; status: string }
export interface ProviderPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  error_description?: string;
}

export function isConfigured(): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

export function mode(): 'test' | 'live' {
  return String(env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_') ? 'test' : 'live';
}

export function publicKeyId(): string | undefined {
  return env.RAZORPAY_KEY_ID;
}

function assertUsable(): void {
  if (!isConfigured()) {
    throw new PaymentProviderError('Payments are not available: no payment provider credentials are configured.', 503, 'PAYMENT_PROVIDER_NOT_CONFIGURED');
  }
  if (mode() === 'live' && !env.ALLOW_LIVE_PAYMENTS) {
    throw new PaymentProviderError('Live payments are disabled: amounts are based on unverified indicative tariffs. Use Razorpay test keys.', 503, 'LIVE_PAYMENTS_DISABLED');
  }
}

function auth() {
  return { username: String(env.RAZORPAY_KEY_ID), password: String(env.RAZORPAY_KEY_SECRET) };
}

/** Retries network errors, timeouts, 429 and 5xx with backoff; never retries other 4xx. */
async function call<T>(fn: () => Promise<{ data: T }>, what: string): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return (await fn()).data;
    } catch (err) {
      lastError = err;
      const status = (err as AxiosError)?.response?.status;
      const retryable = !status || status === 429 || status >= 500;
      logger.warn(`Razorpay ${what} failed (attempt ${attempt}/${MAX_ATTEMPTS}, status ${status ?? 'network'})`);
      if (!retryable || attempt === MAX_ATTEMPTS) break;
      await new Promise((r) => setTimeout(r, 200 * 2 ** (attempt - 1)));
    }
  }
  const status = (lastError as AxiosError)?.response?.status;
  const description = ((lastError as AxiosError)?.response?.data as any)?.error?.description;
  throw new PaymentProviderError(
    `Payment provider ${what} failed${description ? `: ${description}` : ''}.`,
    status && status < 500 && status !== 429 ? 502 : 503,
    'PAYMENT_PROVIDER_ERROR'
  );
}

export async function createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<ProviderOrder> {
  assertUsable();
  return call(
    () => axios.post(`${BASE_URL}/orders`, { amount: input.amountPaise, currency: 'INR', receipt: input.receipt, notes: input.notes }, { auth: auth(), timeout: TIMEOUT_MS }),
    'order creation'
  );
}

export async function fetchPayment(paymentId: string): Promise<ProviderPayment> {
  assertUsable();
  return call(() => axios.get(`${BASE_URL}/payments/${encodeURIComponent(paymentId)}`, { auth: auth(), timeout: TIMEOUT_MS }), 'payment lookup');
}

export async function fetchOrderPayments(orderId: string): Promise<ProviderPayment[]> {
  assertUsable();
  const data = await call<{ items: ProviderPayment[] }>(
    () => axios.get(`${BASE_URL}/orders/${encodeURIComponent(orderId)}/payments`, { auth: auth(), timeout: TIMEOUT_MS }),
    'order payment lookup'
  );
  return data.items || [];
}

function safeEqualHex(expectedHex: string, given: unknown): boolean {
  if (typeof given !== 'string' || !/^[a-f0-9]{64}$/i.test(given)) return false;
  return crypto.timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(given, 'hex'));
}

/** Checkout callback signature: HMAC-SHA256(order_id + "|" + payment_id, key_secret). */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: unknown): boolean {
  if (!env.RAZORPAY_KEY_SECRET) return false;
  const expected = crypto.createHmac('sha256', env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
  return safeEqualHex(expected, signature);
}

/** Webhook signature: HMAC-SHA256(raw request body, webhook secret). */
export function verifyWebhookSignature(rawBody: Buffer | undefined, signature: unknown): boolean {
  if (!env.RAZORPAY_WEBHOOK_SECRET || !rawBody) return false;
  const expected = crypto.createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

export function webhookConfigured(): boolean {
  return Boolean(env.RAZORPAY_WEBHOOK_SECRET);
}
