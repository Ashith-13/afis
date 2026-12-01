import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { listQueue, bookingContext, bookingPlan, bookingWorkspace, decisionSummary, runFollowUps } from '../controllers/operationsController';
import {
  allocationOverview, allocationWagons, allocationMapLayers, allocationInsights, demandAllocation, saveProposal, updateProposal,
  rejectAllocationProposal, approveAllocationProposal, tasksList, tasksCreate, tasksUpdateStatus,
} from '../controllers/allocationController';

const router = Router();

/**
 * @openapi
 * /api/operations/queue:
 *   get:
 *     tags: [Operations]
 *     summary: Operator work queue ranked by an itemised, rule-based urgency score
 *     description: |
 *       Queues: review (pending), awaiting-customer (info-requested, offered), deferred, in-progress (approved, in-transit),
 *       exceptions (open discrepancies, deferred review due, past required delivery date, customer silent > 3 days), all.
 *       `search` matches booking reference prefix, commodity, stations, or customer name/company/email.
 *       Returns per-queue counts. Ranking covers at most 1000 matches (`truncated` flags more).
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: queue, in: query, schema: { type: string } }
 *       - { name: search, in: query, schema: { type: string } }
 *       - { name: page, in: query, schema: { type: integer } }
 *       - { name: limit, in: query, schema: { type: integer, maximum: 100 } }
 * /api/operations/bookings/{id}/context:
 *   get:
 *     tags: [Operations]
 *     summary: Decision context for one booking
 *     description: Customer profile and history, constraint checks with sources and timestamps, missing data, and a rule-based recommendation (no probability).
 *     security: [{ bearerAuth: [] }]
 * /api/operations/bookings/{id}/plan:
 *   get:
 *     tags: [Operations]
 *     summary: Planning assessment for one booking not yet dispatched
 *     description: |
 *       Confirmed versus predicted compatible wagons (with maintenance and earlier-commitment exclusions),
 *       empty-wagon positioning to the origin, shortage on the dispatch date, earliest complete rake,
 *       delivery estimate with observed spread when enough history exists, route alternatives,
 *       assumptions and unmodelled constraints. Rule-based; no optimality claim. 409 once dispatched.
 *     security: [{ bearerAuth: [] }]
 */
/**
 * @openapi
 * /api/operations/bookings/{id}/workspace:
 *   get:
 *     tags: [Operations]
 *     summary: Request workspace for one booking (company, requirements, checks, recommendation, timeline, history)
 *     description: Checks are pass/fail/review/not-evaluated with source, basis and timestamp. The recommendation (approve/await/reject/review) is rule-based, never a probability or an authorisation.
 *     security: [{ bearerAuth: [] }]
 * /api/operations/decision-summary:
 *   get:
 *     tags: [Operations]
 *     summary: Approved / awaiting / rejected counts and percentages for bookings created in the last `days` (default 30, or "all")
 *     description: Mutually exclusive by current status; cancelled bookings are excluded from the denominator and reported separately.
 *     security: [{ bearerAuth: [] }]
 * /api/operations/follow-ups/run:
 *   post:
 *     tags: [Operations]
 *     summary: Run offer reminders, deadline expiry and re-evaluation of waiting bookings now
 *     security: [{ bearerAuth: [] }]
 */
router.get('/queue', authenticate, requireOperator, listQueue);
router.get('/decision-summary', authenticate, requireOperator, decisionSummary);
router.post('/follow-ups/run', authenticate, requireOperator, runFollowUps);
router.get('/bookings/:id/context', authenticate, requireOperator, bookingContext);
router.get('/bookings/:id/plan', authenticate, requireOperator, bookingPlan);
router.get('/bookings/:id/workspace', authenticate, requireOperator, bookingWorkspace);

/**
 * @openapi
 * /api/operations/allocation/overview:
 *   get:
 *     tags: [Allocation]
 *     summary: Wagon and demand counts from AFIS records (empty, eligible, in maintenance, committed, open demands, tonnes)
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/wagons:
 *   get:
 *     tags: [Allocation]
 *     summary: Wagon records with eligibility and fitness, filtered by type, commodity, zone, station, status (incl. eligible) and fitness
 *     description: Locations are recorded positions, not live tracking. Records are not FOIS-verified.
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/map-layers:
 *   get:
 *     tags: [Allocation]
 *     summary: Located stations (OpenStreetMap station records, else the repository OSM snapshot; otherwise reported unmapped) and mapped OSM track between hubs, for the wagon map
 *     description: Track geometry is mapped infrastructure, not a verified operational route. No position is guessed or taken from a configured city point.
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/insights:
 *   get:
 *     tags: [Allocation]
 *     summary: Actionable insights (idle, fulfil, positioning, inspection, data constraints) linked to records and tasks
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/demands/{id}:
 *   get:
 *     tags: [Allocation]
 *     summary: Allocation analysis for one demand (recommendation, alternatives per wagon type, OR-Tools moves, proposals, tasks, workflow)
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/demands/{id}/proposal:
 *   post:
 *     tags: [Allocation]
 *     summary: Save an alternative (or explicit wagonIds) as the demand's draft proposal; `revision` required to replace an open draft
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/proposals/{id}:
 *   put:
 *     tags: [Allocation]
 *     summary: Modify Allocation (replace wagons; one type, commodity-compatible, not in maintenance); `revision` required
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/proposals/{id}/approve:
 *   post:
 *     tags: [Allocation]
 *     summary: Approve Allocation — approves the request and reserves the wagons in AFIS records (one transaction) and creates follow-up tasks
 *     description: Refused unless the proposal covers the requirement and every wagon is recorded as available. Does not record positioning, formation, loading or dispatch.
 *     security: [{ bearerAuth: [] }]
 * /api/operations/allocation/proposals/{id}/reject:
 *   post:
 *     tags: [Allocation]
 *     summary: Reject the allocation proposal with a reason (the request stays open)
 *     security: [{ bearerAuth: [] }]
 * /api/operations/tasks:
 *   get:
 *     tags: [Allocation]
 *     summary: Open operational tasks (or by status / booking / overdue)
 *     security: [{ bearerAuth: [] }]
 *   post:
 *     tags: [Allocation]
 *     summary: Create a follow-up task (idempotent by dedupeKey)
 *     security: [{ bearerAuth: [] }]
 * /api/operations/tasks/{id}/status:
 *   put:
 *     tags: [Allocation]
 *     summary: Change a task's status (open, in-progress, done, cancelled with a note); `revision` required
 *     security: [{ bearerAuth: [] }]
 */
router.get('/allocation/overview', authenticate, requireOperator, allocationOverview);
router.get('/allocation/wagons', authenticate, requireOperator, allocationWagons);
router.get('/allocation/map-layers', authenticate, requireOperator, allocationMapLayers);
router.get('/allocation/insights', authenticate, requireOperator, allocationInsights);
router.get('/allocation/demands/:id', authenticate, requireOperator, demandAllocation);
router.post('/allocation/demands/:id/proposal', authenticate, requireOperator, saveProposal);
router.put('/allocation/proposals/:id', authenticate, requireOperator, updateProposal);
router.post('/allocation/proposals/:id/approve', authenticate, requireOperator, approveAllocationProposal);
router.post('/allocation/proposals/:id/reject', authenticate, requireOperator, rejectAllocationProposal);
router.get('/tasks', authenticate, requireOperator, tasksList);
router.post('/tasks', authenticate, requireOperator, tasksCreate);
router.put('/tasks/:id/status', authenticate, requireOperator, tasksUpdateStatus);

export default router;
