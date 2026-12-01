import { Router, Request, Response } from 'express';
import env from '../config/env';
import emailService from '../services/emailService';
import { sendError, sendSuccess } from '../utils/apiResponse';

/**
 * Development mail catcher: lists messages recorded by the stub email provider so local
 * end-to-end tests can follow reset and invitation links. These messages were never
 * delivered. Mounted only when ENABLE_DEV_OUTBOX=true, NODE_ENV is not production and the
 * stub provider is active; requests must also come from the loopback interface.
 */
export function devOutboxEnabled(): boolean {
  return env.ENABLE_DEV_OUTBOX && env.NODE_ENV !== 'production' && emailService.providerName() === 'stub';
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const router = Router();
router.get('/outbox', (req: Request, res: Response) => {
  const remote = req.socket.remoteAddress || '';
  if (!LOOPBACK.has(remote)) {
    sendError(res, 'Not found', 404);
    return;
  }
  const to = typeof req.query.to === 'string' ? req.query.to.toLowerCase() : undefined;
  const messages = emailService
    .getStubProvider()
    .getSentMessages()
    .filter((m) => !to || m.to.toLowerCase() === to)
    .map((m) => ({ to: m.to, subject: m.subject, kind: m.metadata?.kind, link: m.metadata?.link, messageId: m.metadata?.messageId }));
  sendSuccess(res, { delivered: false, note: 'Recorded by the stub provider; not delivered.', messages });
});

export default router;
