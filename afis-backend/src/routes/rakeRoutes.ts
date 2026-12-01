import { Router } from 'express';
import { body, param } from 'express-validator';
import { createRake, getAllRakes, assignWagonsToRake, releaseWagonsFromRake } from '../controllers/rakeController';
import { authenticate } from '../middleware/auth';
import { requireOperator, requireAny } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/rakes:
 *   get:
 *     tags:
 *       - Rake Management
 *     summary: Get all rakes
 *     description: Returns paginated list of all rakes with populated wagons and route details
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Rakes retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/', authenticate, getAllRakes);

/**
 * @openapi
 * /api/rakes:
 *   post:
 *     tags:
 *       - Rake Management
 *     summary: Create a new rake
 *     description: Creates a new freight rake with basic information
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RakeCreateRequest'
 *     responses:
 *       201:
 *         description: Rake created
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       409:
 *         description: Rake number already exists
 *       500:
 *         description: Internal server error
 */
router.post('/', authenticate, requireOperator, [body('rakeNumber').notEmpty()], createRake);

/**
 * @openapi
 * /api/rakes/{rakeId}/assign-wagons:
 *   post:
 *     tags:
 *       - Rake Management
 *     summary: Assign wagons to a rake
 *     description: Assigns available wagons to a rake and updates their status
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: rakeId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [wagonIds]
 *             properties:
 *               wagonIds:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Wagons assigned
 *       400:
 *         description: Validation failed or wagons not available
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Rake not found
 *       500:
 *         description: Internal server error
 */
router.post(
  '/:rakeId/assign-wagons',
  authenticate,
  requireOperator,
  [param('rakeId').notEmpty(), body('wagonIds').isArray({ min: 1 })],
  assignWagonsToRake
);

/**
 * @openapi
 * /api/rakes/{rakeId}/release-wagons:
 *   post:
 *     tags:
 *       - Rake Management
 *     summary: Release wagons from a rake
 *     description: Uncouples wagons from a rake atomically and returns them to available status
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: rakeId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               wagonIds:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Wagons released
 *       400:
 *         description: Validation failed or rake is en-route
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Rake not found
 *       500:
 *         description: Internal server error
 */
router.post(
  '/:rakeId/release-wagons',
  authenticate,
  requireOperator,
  [param('rakeId').notEmpty()],
  releaseWagonsFromRake
);

export default router;
