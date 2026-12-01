import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireAny } from '../middleware/roleCheck';
import { listNotifications, markNotificationRead, markAllNotificationsRead } from '../controllers/notificationController';

const router = Router();

/**
 * @openapi
 * /api/notifications:
 *   get:
 *     tags: [Notifications]
 *     summary: List booking notifications for the current user (customers) or the operator queue (operators)
 *     description: Returns `notifications`, `unreadCount` and `actionRequiredCount` (open items waiting on this audience).
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: unreadOnly, in: query, schema: { type: boolean } }
 *       - { name: limit, in: query, schema: { type: integer, maximum: 100 } }
 * /api/notifications/read-all:
 *   put:
 *     tags: [Notifications]
 *     summary: Mark all visible notifications as read
 *     security: [{ bearerAuth: [] }]
 * /api/notifications/{id}/read:
 *   put:
 *     tags: [Notifications]
 *     summary: Mark one notification as read (idempotent)
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', authenticate, requireAny, listNotifications);
router.put('/read-all', authenticate, requireAny, markAllNotificationsRead);
router.put('/:id/read', authenticate, requireAny, markNotificationRead);

export default router;
