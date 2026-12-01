import { Router } from 'express';
import { body, param, query } from 'express-validator';
import {
  optimizeRoute,
  getAllRoutes,
  getStationCoordinates,
  getStationCoordinate,
  getElevationProfile,
  getAlternativeRoutes,
  getDistanceMatrix,
} from '../controllers/routeController';
import { authenticate } from '../middleware/auth';
import { requireOperator, requireAny } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/routes:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get all saved routes
 *     description: Retrieve paginated list of saved routes
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Routes retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/', authenticate, requireAny, getAllRoutes);

/**
 * @openapi
 * /api/routes/stations/coordinates:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get all station coordinates
 *     description: Returns all station coordinates for map initialization
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Station coordinates retrieved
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
 *                         coordinates:
 *                           type: object
 *                           additionalProperties:
 *                             type: array
 *                             items:
 *                               type: number
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/stations/coordinates', authenticate, requireAny, getStationCoordinates);

/**
 * @openapi
 * /api/routes/stations/{station}/coordinate:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get single station coordinate
 *     description: Returns coordinates for a specific station
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: station
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Station coordinate retrieved
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Station not found
 *       500:
 *         description: Internal server error
 */
router.get('/stations/:station/coordinate', authenticate, requireAny, getStationCoordinate);

/**
 * @openapi
 * /api/routes/elevation/{source}/{destination}:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get elevation profile for a route
 *     description: Returns elevation profile for the route
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: source
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: destination
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Elevation profile retrieved
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Elevation data not available
 *       500:
 *         description: Internal server error
 */
router.get(
  '/elevation/:source/:destination',
  authenticate,
  requireAny,
  [
    param('source').notEmpty().withMessage('Source is required'),
    param('destination').notEmpty().withMessage('Destination is required'),
  ],
  getElevationProfile
);

/**
 * @openapi
 * /api/routes/alternatives:
 *   post:
 *     tags:
 *       - Routes
 *     summary: Get K alternative routes
 *     description: Returns K-shortest paths between source and destination using Yen's algorithm
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AlternativeRoutesRequest'
 *     responses:
 *       200:
 *         description: Alternative routes retrieved
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No routes found
 *       500:
 *         description: Internal server error
 */
router.post(
  '/alternatives',
  authenticate,
  requireAny,
  [
    body('source').notEmpty().withMessage('Source is required'),
    body('destination').notEmpty().withMessage('Destination is required'),
    body('k').optional().isInt({ min: 1, max: 10 }).withMessage('k must be between 1 and 10'),
    body('trafficFactor').optional().isFloat({ min: 0.5, max: 3.0 }).withMessage('trafficFactor must be between 0.5 and 3.0'),
  ],
  getAlternativeRoutes
);

/**
 * @openapi
 * /api/routes/distance-matrix:
 *   get:
 *     tags:
 *       - Routes
 *     summary: Get distance matrix for multiple station pairs
 *     description: Returns distance matrix between stations
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sources
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *         description: Comma-separated source stations
 *       - name: destinations
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *         description: Comma-separated destination stations
 *     responses:
 *       200:
 *         description: Distance matrix retrieved
 *       400:
 *         description: Invalid parameters
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get(
  '/distance-matrix',
  authenticate,
  requireAny,
  [
    query('sources').notEmpty().withMessage('Sources parameter required (comma-separated)'),
    query('destinations').notEmpty().withMessage('Destinations parameter required (comma-separated)'),
  ],
  getDistanceMatrix
);

/**
 * @openapi
 * /api/routes/optimize:
 *   post:
 *     tags:
 *       - Routes
 *     summary: Optimize route between two stations
 *     description: Returns optimized route with GeoJSON for map rendering using Dijkstra algorithm
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/OptimizeRouteRequest'
 *     responses:
 *       200:
 *         description: Route optimized
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       $ref: '#/components/schemas/RouteOptimizationResponse'
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No route found
 *       500:
 *         description: Internal server error
 */
router.post(
  '/optimize',
  authenticate,
  requireAny,
  [
    body('source').notEmpty().withMessage('Source is required'),
    body('destination').notEmpty().withMessage('Destination is required'),
  ],
  optimizeRoute
);

export default router;