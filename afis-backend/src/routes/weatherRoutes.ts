import { Router } from 'express';
import { getStationWeatherController, getCorridorWeatherController, getHistoricalWeatherController } from '../controllers/weatherController';
import { authenticate } from '../middleware/auth';
import { requireAny } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/weather/station/{station}:
 *   get:
 *     tags: [Weather]
 *     summary: Open-Meteo model forecast for the current hour at a hub (stale snapshot or "unavailable" on failure, never made-up values)
 *     security: [{ bearerAuth: [] }]
 * /api/weather/corridor:
 *   get:
 *     tags: [Weather]
 *     summary: Highest weather risk along stations=A,B,C; applied to routing only when every station has fresh data
 *     security: [{ bearerAuth: [] }]
 * /api/weather/history/{station}:
 *   get:
 *     tags: [Weather]
 *     summary: Daily historical weather (Open-Meteo archive, reanalysis) for start..end (YYYY-MM-DD, at most 366 days, up to yesterday)
 *     security: [{ bearerAuth: [] }]
 */
router.get('/corridor', authenticate, requireAny, getCorridorWeatherController);
router.get('/station/:station', authenticate, requireAny, getStationWeatherController);
router.get('/history/:station', authenticate, requireAny, getHistoricalWeatherController);

export default router;
