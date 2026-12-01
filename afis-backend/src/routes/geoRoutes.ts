import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireAny, requireIndustry, requireOperator } from '../middleware/roleCheck';
import { geoMyActivity, geoOperationsActivity, geoPath, geoStations, geoTrack } from '../controllers/geoController';

const router = Router();

/**
 * @openapi
 * /api/geo/stations:
 *   get:
 *     tags: [Geography]
 *     summary: AFIS stations at their located OpenStreetMap station (else unmapped with the reason), with codes/aliases and sources
 *     security: [{ bearerAuth: [] }]
 * /api/geo/track:
 *   get:
 *     tags: [Geography]
 *     summary: Mapped OpenStreetMap track of the hub corridors inside bbox=minLon,minLat,maxLon,maxLat, simplified for zoom
 *     description: Mapped infrastructure only; not a verified operational route, train path or capacity.
 *     security: [{ bearerAuth: [] }]
 * /api/geo/path:
 *   get:
 *     tags: [Geography]
 *     summary: Mapped track along stations=A,B,C, or the planning-network shortest path from=A&to=B with its geometry
 *     security: [{ bearerAuth: [] }]
 * /api/geo/activity/operations:
 *   get:
 *     tags: [Geography]
 *     summary: Operators — recorded wagons by status, open demands by origin and rake records per located station
 *     security: [{ bearerAuth: [] }]
 * /api/geo/activity/mine:
 *   get:
 *     tags: [Geography]
 *     summary: Industry users — their company's bookings by origin and destination per located station
 *     security: [{ bearerAuth: [] }]
 */
router.get('/stations', authenticate, requireAny, geoStations);
router.get('/track', authenticate, requireAny, geoTrack);
router.get('/path', authenticate, requireAny, geoPath);
router.get('/activity/operations', authenticate, requireOperator, geoOperationsActivity);
router.get('/activity/mine', authenticate, requireIndustry, geoMyActivity);

export default router;
