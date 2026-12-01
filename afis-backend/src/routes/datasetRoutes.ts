import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireAny, requireOperator } from '../middleware/roleCheck';
import { datasetRunsController, freightHistoryController, listDatasetsController, providersController } from '../controllers/datasetController';

const router = Router();

/**
 * @openapi
 * /api/datasets:
 *   get:
 *     tags: [Datasets]
 *     summary: Registered datasets and data sources (source, licence, coverage, classification, validation, import state)
 *     security: [{ bearerAuth: [] }]
 * /api/datasets/history/freight:
 *   get:
 *     tags: [Datasets]
 *     summary: Published historical Indian Railways freight statistics (national and zone level) with the source of every series
 *     description: Historical aggregates from Rajya Sabha answers on data.gov.in; not station-level, not live, never used for allocation or dispatch.
 *     security: [{ bearerAuth: [] }]
 * /api/datasets/providers:
 *   get:
 *     tags: [Datasets]
 *     summary: Availability of Open-Meteo, data.gov.in, IMD, FOIS/CRIS and the OpenStreetMap extract
 *     security: [{ bearerAuth: [] }]
 * /api/datasets/{id}/runs:
 *   get:
 *     tags: [Datasets]
 *     summary: Operators — the last 20 imports and API verifications of a dataset
 *     security: [{ bearerAuth: [] }]
 */
router.get('/', authenticate, requireAny, listDatasetsController);
router.get('/history/freight', authenticate, requireAny, freightHistoryController);
router.get('/providers', authenticate, requireAny, providersController);
router.get('/:id/runs', authenticate, requireOperator, datasetRunsController);

export default router;
