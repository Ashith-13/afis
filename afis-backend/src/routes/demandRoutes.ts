import { Router } from 'express';
import { body, query } from 'express-validator';
import { getDemandPrediction, trainDemandModel } from '../controllers/demandController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
const router = Router();

/**
 * @openapi
 * /api/demand/predict:
 *   get:
 *     tags:
 *       - Demand Prediction
 *     summary: Get demand prediction for a station and commodity
 *     description: Returns AI-powered demand forecast using linear regression on real booking data + government data
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: station
 *         in: query
 *         schema:
 *           type: string
 *           default: Mumbai
 *         description: Station name
 *       - name: commodity
 *         in: query
 *         schema:
 *           type: string
 *           default: Coal
 *         description: Commodity type
 *       - name: monthsAhead
 *         in: query
 *         schema:
 *           type: integer
 *           default: 3
 *           minimum: 1
 *           maximum: 12
 *         description: Number of months to forecast
 *     responses:
 *       200:
 *         description: Demand prediction retrieved
 *       400:
 *         description: Invalid parameters
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
// Built from every customer's bookings at a station, so it is operator-only; customers see
// their own company's tonnage via GET /api/freight/summary.
router.get('/predict', authenticate, requireOperator, [
  query('station').optional().isString(),
  query('commodity').optional().isString(),
  query('monthsAhead').optional().isInt({ min: 1, max: 12 }),
], getDemandPrediction);

/**
 * @openapi
 * /api/demand/train-model:
 *   post:
 *     tags:
 *       - Demand Prediction
 *     summary: Train/retrain demand prediction model
 *     description: Triggers model retraining using real booking data and government statistics
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [station, commodity]
 *             properties:
 *               station:
 *                 type: string
 *               commodity:
 *                 type: string
 *     responses:
 *       200:
 *         description: Model training initiated
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.post('/train-model', authenticate, requireOperator, [body('station').notEmpty(), body('commodity').notEmpty()], trainDemandModel);

export default router;
