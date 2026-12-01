import { Router } from 'express';
import { body } from 'express-validator';
import { getAllWagons, createWagon, updateWagonLocation, importWagons } from '../controllers/wagonController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/wagons:
 *   get:
 *     tags:
 *       - Wagons
 *     summary: Get all wagons with optional filtering
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *       - $ref: '#/components/parameters/status'
 *       - name: location
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Wagons retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/', authenticate, getAllWagons);

/**
 * @openapi
 * /api/wagons:
 *   post:
 *     tags:
 *       - Wagons
 *     summary: Create a new wagon
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateWagonRequest'
 *     responses:
 *       201:
 *         description: Wagon created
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
  '/',
  authenticate,
  requireOperator,
  [body('wagonNumber').notEmpty(), body('currentLocation').notEmpty()],
  createWagon
);

/**
 * @openapi
 * /api/wagons/{id}/location:
 *   put:
 *     tags:
 *       - Wagons
 *     summary: Update wagon location
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UpdateWagonLocationRequest'
 *     responses:
 *       200:
 *         description: Location updated
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Not found
 *       500:
 *         description: Internal server error
 */
router.put('/:id/location', authenticate, requireOperator, [body('location').notEmpty()], updateWagonLocation);
router.post('/import', authenticate, requireOperator, importWagons);

export default router;