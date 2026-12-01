import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import { getProducerSecret, getProducer } from '../config/eventProducers';

declare global {
  namespace Express {
    interface Request {
      producer?: {
        id: string;
        name: string;
        allowedEventTypes: string[];
      };
      rawBody?: Buffer;
    }
  }
}

// 5 minutes maximum allowed clock drift for replay prevention
const MAX_TIMESTAMP_DRIFT_MS = 5 * 60 * 1000;

/**
 * Middleware: verifyEventHmac
 * Authenticates external event producers using HMAC-SHA256 signature verification.
 * Enforces:
 * 1. Required headers: X-Producer-Id, X-Timestamp, X-Signature
 * 2. Replay attack defense via bounded timestamp window (+/- 5 minutes)
 * 3. Constant-time signature comparison (crypto.timingSafeEqual)
 * 4. Raw request payload verification
 */
export const verifyEventHmac = (req: Request, res: Response, next: NextFunction): void => {
  const producerId = req.headers['x-producer-id'] as string;
  const timestampHeader = req.headers['x-timestamp'] as string;
  const signature = req.headers['x-signature'] as string;

  if (!producerId || !timestampHeader || !signature) {
    sendError(res, 'Authentication failed: Missing required HMAC headers (X-Producer-Id, X-Timestamp, X-Signature).', 401);
    return;
  }

  const producer = getProducer(producerId);
  const secret = getProducerSecret(producerId);

  if (!producer || !secret || !producer.enabled) {
    sendError(res, 'Authentication failed: Invalid, unregistered, or deactivated event producer.', 401);
    return;
  }

  // 1. Verify timestamp to defend against replay attacks
  const timestampMs = !isNaN(Number(timestampHeader))
    ? Number(timestampHeader)
    : Date.parse(timestampHeader);

  if (isNaN(timestampMs)) {
    sendError(res, 'Authentication failed: Invalid X-Timestamp header format.', 401);
    return;
  }

  const now = Date.now();
  if (Math.abs(now - timestampMs) > MAX_TIMESTAMP_DRIFT_MS) {
    sendError(res, 'Authentication failed: Request timestamp has expired or exceeds maximum allowed clock drift.', 401);
    return;
  }

  // 2. Derive raw payload string
  const rawPayloadString = req.rawBody
    ? req.rawBody.toString('utf8')
    : (req.body ? JSON.stringify(req.body) : '');

  // 3. Compute expected HMAC: `${producerId}:${timestampHeader}:${rawPayloadString}`
  const dataToSign = `${producerId}:${timestampHeader}:${rawPayloadString}`;
  const expectedSignatureHex = crypto.createHmac('sha256', secret).update(dataToSign).digest('hex');

  const normalizedSig = signature.trim().toLowerCase().replace(/^sha256=/, '');
  const normalizedExpected = expectedSignatureHex.toLowerCase();

  const sigBuffer = Buffer.from(normalizedSig, 'utf8');
  const expectedBuffer = Buffer.from(normalizedExpected, 'utf8');

  // Constant-time comparison to protect against timing attacks
  if (sigBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(sigBuffer, expectedBuffer)) {
    sendError(res, 'Authentication failed: Invalid HMAC signature.', 401);
    return;
  }

  // Attach verified producer context
  req.producer = {
    id: producer.id,
    name: producer.name,
    allowedEventTypes: producer.allowedEventTypes,
  };

  next();
};
