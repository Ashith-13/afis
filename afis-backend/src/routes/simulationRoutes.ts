import { Router } from 'express';
import { body, query } from 'express-validator';
import { runSimulationController, getSimulationStatus } from '../controllers/simulationController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/simulation/run:
 *   post:
 *     tags:
 *       - Simulation
 *     summary: Run digital twin simulation
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SimulationRequest'
 *     responses:
 *       200:
 *         description: Simulation completed
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
router.post(
  '/run',
  authenticate,
  requireOperator,
  [body('source').notEmpty(), body('destination').notEmpty()],
  runSimulationController
);

/**
 * @openapi
 * /api/simulation/status:
 *   get:
 *     tags:
 *       - Simulation
 *     summary: Get simulation status
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Simulation status retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/status', authenticate, getSimulationStatus);

/**
 * @openapi
 * /api/simulation/status/{id}:
 *   get:
 *     tags:
 *       - Simulation
 *     summary: Get specific simulation status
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
 *         description: Simulation status retrieved
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Simulation not found
 *       500:
 *         description: Internal server error
 */
router.get('/status/:id', authenticate, getSimulationStatus);

export default router;