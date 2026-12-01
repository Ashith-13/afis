import { Router } from 'express';
import { body, param } from 'express-validator';
import {
  getAIRecommendations,
  executeAIAction,
  predictDelay,
  getCongestionForecast,
  getWagonDemandForecast,
  getContextualRecommendations,
} from '../controllers/aiController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';

const router = Router();

// ============================================
// AI RECOMMENDATIONS
// ============================================

/**
 * @openapi
 * /api/ai/recommendations:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get AI-powered operational recommendations
 *     description: Returns contextual recommendations based on live system state
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: AI recommendations retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
// System-wide figures (pending totals, fleet counts, other customers' volumes): operators only.
// Customers use /contextual-recommendations, which is scoped to their own bookings.
router.get('/recommendations', authenticate, requireOperator, getAIRecommendations);

/**
 * @openapi
 * /api/ai/execute-action:
 *   post:
 *     tags:
 *       - AI & ML
 *     summary: Execute an AI recommendation action
 *     description: Executes automated actions like batch approval, rerouting, maintenance scheduling
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [BATCH_APPROVE, SCHEDULE_MAINTENANCE, REROUTE, REALLOCATE_WAGONS, PRE_POSITION_RAKES, CHECK_ALERTS]
 *               recommendationId:
 *                 type: string
 *               params:
 *                 type: object
 *     responses:
 *       200:
 *         description: AI action executed
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
router.post('/execute-action', authenticate, requireOperator, [body('action').notEmpty()], executeAIAction);

/**
 * @openapi
 * /api/ai/recommendations/contextual:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get AI-powered contextual recommendations
 *     description: Returns role-aware contextual recommendations based on current system state
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: context
 *         in: query
 *         schema:
 *           type: string
 *           enum: [dashboard, booking, operations, planning]
 *         description: Context for recommendations
 *     responses:
 *       200:
 *         description: Contextual recommendations retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/recommendations/contextual', authenticate, getContextualRecommendations);

// ============================================
// DELAY PREDICTION
// ============================================

/**
 * @openapi
 * /api/ai/predict-delay:
 *   post:
 *     tags:
 *       - AI & ML
 *     summary: Predict delay for a freight route
 *     description: Returns delay prediction with confidence interval using trained ML model
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [sourceStation, destinationStation, commodityType, departureDate]
 *             properties:
 *               sourceStation:
 *                 type: string
 *               destinationStation:
 *                 type: string
 *               commodityType:
 *                 type: string
 *               departureDate:
 *                 type: string
 *                 format: date-time
 *               wagonType:
 *                 type: string
 *               priority:
 *                 type: string
 *     responses:
 *       200:
 *         description: Delay prediction retrieved
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.post(
  '/predict-delay',
  authenticate,
  [
    body('sourceStation').notEmpty().withMessage('Source station required'),
    body('destinationStation').notEmpty().withMessage('Destination station required'),
    body('commodityType').notEmpty().withMessage('Commodity type required'),
    body('departureDate').isISO8601().withMessage('Valid departure date required'),
  ],
  predictDelay
);

// ============================================
// CONGESTION FORECAST
// ============================================

/**
 * @openapi
 * /api/ai/congestion-forecast/{station}:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get congestion forecast for a station
 *     description: Returns 24-hour congestion forecast using time-series model
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: station
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: hoursAhead
 *         in: query
 *         schema:
 *           type: integer
 *           default: 24
 *           minimum: 1
 *           maximum: 168
 *       - name: granularity
 *         in: query
 *         schema:
 *           type: string
 *           enum: [hourly, daily]
 *           default: hourly
 *     responses:
 *       200:
 *         description: Congestion forecast retrieved
 *       400:
 *         description: Invalid parameters
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Station not found
 *       500:
 *         description: Internal server error
 */
router.get(
  '/congestion-forecast/:station',
  authenticate,
  [param('station').notEmpty().withMessage('Station required')],
  getCongestionForecast
);

// ============================================
// WAGON DEMAND FORECAST
// ============================================

/**
 * @openapi
 * /api/ai/wagon-demand/{station}:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get wagon demand forecast for a station
 *     description: Returns 7-day empty wagon requirement forecast
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: station
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: daysAhead
 *         in: query
 *         schema:
 *           type: integer
 *           default: 7
 *           minimum: 1
 *           maximum: 30
 *       - name: wagonType
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Wagon demand forecast retrieved
 *       400:
 *         description: Invalid parameters
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Station not found
 *       500:
 *         description: Internal server error
 */
router.get(
  '/wagon-demand/:station',
  authenticate,
  [param('station').notEmpty().withMessage('Station required')],
  getWagonDemandForecast
);

export default router;