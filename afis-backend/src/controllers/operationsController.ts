import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { getQueue, getDecisionContext, QUEUES, QueueName, SORTS, QueueSort, PRIORITIES } from '../services/operatorQueueService';
import { getBookingPlan, PlanError } from '../services/bookingPlanService';
import { getBookingWorkspace, getDecisionSummary } from '../services/operatorWorkspaceService';
import { runFollowUpCycle } from '../services/offerFollowUpService';

/** GET /api/operations/queue?queue=review&search=&priority=&commodity=&sort=urgency&page=1&limit=20 */
export const listQueue = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const queue = (typeof req.query.queue === 'string' ? req.query.queue : 'review') as QueueName;
    if (!QUEUES.includes(queue)) {
      sendError(res, `queue must be one of: ${QUEUES.join(', ')}`, 400);
      return;
    }
    const sort = (typeof req.query.sort === 'string' && req.query.sort ? req.query.sort : 'urgency') as QueueSort;
    if (!SORTS.includes(sort)) {
      sendError(res, `sort must be one of: ${SORTS.join(', ')}`, 400);
      return;
    }
    const priority = typeof req.query.priority === 'string' && req.query.priority ? req.query.priority : undefined;
    if (priority && !(PRIORITIES as readonly string[]).includes(priority)) {
      sendError(res, `priority must be one of: ${PRIORITIES.join(', ')}`, 400);
      return;
    }
    const commodity = typeof req.query.commodity === 'string' && req.query.commodity.trim() ? req.query.commodity : undefined;
    const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 100);
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    sendSuccess(res, await getQueue({ queue, search, page, limit, sort, priority, commodity }));
  } catch (e) { next(e); }
};

/** GET /api/operations/bookings/:id/context */
export const bookingContext = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const context = await getDecisionContext(req.params.id);
    if (!context) { sendError(res, 'Freight request not found', 404); return; }
    sendSuccess(res, context);
  } catch (e) { next(e); }
};

/** GET /api/operations/bookings/:id/plan */
export const bookingPlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const plan = await getBookingPlan(req.params.id);
    if (!plan) { sendError(res, 'Freight request not found', 404); return; }
    sendSuccess(res, plan);
  } catch (e) {
    if (e instanceof PlanError) { sendError(res, e.message, e.statusCode); return; }
    next(e);
  }
};

/** GET /api/operations/bookings/:id/workspace — everything the operator needs to decide on one booking. */
export const bookingWorkspace = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const workspace = await getBookingWorkspace(req.params.id);
    if (!workspace) { sendError(res, 'Freight request not found', 404); return; }
    sendSuccess(res, workspace);
  } catch (e) { next(e); }
};

/** GET /api/operations/decision-summary?days=30 (days=all for every booking) */
export const decisionSummary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const raw = typeof req.query.days === 'string' ? req.query.days : '30';
    const days = raw === 'all' ? null : parseInt(raw, 10);
    if (days !== null && (!Number.isSafeInteger(days) || days < 1 || days > 3650)) {
      sendError(res, 'days must be a whole number from 1 to 3650, or "all"', 400);
      return;
    }
    sendSuccess(res, await getDecisionSummary(days));
  } catch (e) { next(e); }
};

/** POST /api/operations/follow-ups/run — run reminders, deadline expiry and re-evaluation now. */
export const runFollowUps = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, await runFollowUpCycle());
  } catch (e) { next(e); }
};
