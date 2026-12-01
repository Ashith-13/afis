import { Router } from 'express';
import { verifyEventHmac } from '../middleware/eventAuth';
import { handleInboundEvent } from '../controllers/inboundEventController';

const router = Router();

/**
 * POST /api/events/inbound
 * Authenticated endpoint for external producers to push telemetry, status updates, and tracking milestones.
 * Secured via HMAC-SHA256 signature verification and strict payload schema validation.
 */
router.post('/inbound', verifyEventHmac, handleInboundEvent);

export default router;
