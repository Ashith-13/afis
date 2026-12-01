import { Router } from 'express';
import {
  runAllocationOptimization,
  applyAllocationRun,
  rejectAllocationRun,
} from '../controllers/optimizationController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/optimization/allocate:
 *   post:
 *     tags:
 *       - Optimization
 *     summary: Run Google OR-Tools wagon allocation optimization
 *     description: Generates optimal wagon-to-demand matching minimizing empty wagon-km. Does not mutate fleet automatically.
 *     security:
 *       - bearerAuth: []
 */
router.post('/allocate', authenticate, requireOperator, runAllocationOptimization);

/**
 * @openapi
 * /api/optimization/apply/{runId}:
 *   post:
 *     tags:
 *       - Optimization
 *     summary: Operator approval to apply recommended allocation moves
 *     description: Updates operational wagon assignments and writes an immutable audit log record.
 *     security:
 *       - bearerAuth: []
 */
router.post('/apply/:runId', authenticate, requireOperator, applyAllocationRun);

/**
 * @openapi
 * /api/optimization/reject/{runId}:
 *   post:
 *     tags:
 *       - Optimization
 *     summary: Operator rejection of recommended allocation moves
 *     description: Rejects an optimization run so it cannot be applied.
 *     security:
 *       - bearerAuth: []
 */
router.post('/reject/:runId', authenticate, requireOperator, rejectAllocationRun);

export default router;
