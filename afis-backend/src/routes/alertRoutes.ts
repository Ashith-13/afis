import { Router } from 'express';
import { body, query } from 'express-validator';
import { getAlerts, createAlert, resolveAlert, checkAndGenerateAlerts } from '../controllers/alertController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/alerts:
 *   get:
 *     tags:
 *       - Alerts
 *     summary: Get all alerts with filtering
 *     description: Retrieve paginated list of alerts with optional filters
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *       - $ref: '#/components/parameters/severity'
 *       - $ref: '#/components/parameters/category'
 *       - $ref: '#/components/parameters/resolved'
 *     responses:
 *       200:
 *         description: Alerts retrieved
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         alerts:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/Alert'
 *                         summary:
 *                           type: object
 *                           properties:
 *                             total:
 *                               type: integer
 *                             critical:
 *                               type: integer
 *                             warning:
 *                               type: integer
 *                             info:
 *                               type: integer
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/', authenticate, getAlerts);

/**
 * @openapi
 * /api/alerts:
 *   post:
 *     tags:
 *       - Alerts
 *     summary: Create a new alert
 *     description: Manually create an alert (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [message, severity, category]
 *             properties:
 *               message:
 *                 type: string
 *               severity:
 *                 type: string
 *                 enum: [info, warning, critical]
 *               category:
 *                 type: string
 *                 enum: [delay, wagon, route, maintenance, demand]
 *               relatedEntity:
 *                 type: string
 *               relatedEntityId:
 *                 type: string
 *     responses:
 *       201:
 *         description: Alert created
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
router.post('/', authenticate, requireOperator, [body('message').notEmpty()], createAlert);

/**
 * @openapi
 * /api/alerts/{id}/resolve:
 *   put:
 *     tags:
 *       - Alerts
 *     summary: Resolve an alert
 *     description: Mark an alert as resolved by the current user
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Alert resolved
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Alert not found
 *       500:
 *         description: Internal server error
 */
router.put('/:id/resolve', authenticate, requireOperator, resolveAlert);

/**
 * @openapi
 * /api/alerts/check:
 *   post:
 *     tags:
 *       - Alerts
 *     summary: Manually trigger alert checks
 *     description: Run the alert generation logic manually (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Alert checks completed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
router.post('/check', authenticate, requireOperator, checkAndGenerateAlerts);

export default router;