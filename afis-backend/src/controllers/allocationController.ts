/**
 * Wagon allocation endpoints (operator only). Reads come from allocationService; approval reuses
 * the booking approval core (approveBookingInSession) so wagons are reserved with the same checks,
 * decision record, notification and audit as any approval.
 */
import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import OptimizationRun from '../models/OptimizationRun';
import OperationalTask from '../models/OperationalTask';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { approveBookingInSession } from './freightController';
import {
  AllocationError, Actor, FITNESS_VALUES, WAGON_STATUS_FILTERS, WagonFilters,
  approvalPlan, createTask, followUpTasksFor, getAllocationInsights, getAllocationOverview, getDemandAllocation,
  listAllocationWagons, listTasks, modifyProposal, rejectProposal, saveDraftProposal, updateTaskStatus, wagonFitness,
} from '../services/allocationService';
import { getStationGeography } from '../services/stationGeographyService';

const WAGON_TYPES = ['BOXN', 'BCNA', 'BFNSM', 'BTPN', 'BOBR', 'BOST', 'BCN', 'BFKN', 'boxcar', 'flatcar', 'tanker', 'hopper', 'gondola'];

function actorOf(req: Request): Actor {
  const u: any = (req as any).user || {};
  return { id: u.id || u._id?.toString(), role: u.role, email: u.email, name: u.name };
}

function fail(res: Response, next: NextFunction, e: any) {
  if (e instanceof AllocationError || e?.statusCode) {
    sendError(res, e.message, e.statusCode);
    return;
  }
  next(e);
}

async function audit(req: Request, action: 'CREATE' | 'UPDATE' | 'APPROVE' | 'REJECT', resource: string, resourceId: string, after: Record<string, unknown>, session?: mongoose.ClientSession) {
  const actor = actorOf(req);
  await AuditLog.create([{
    correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
    action,
    resource,
    resourceId,
    userId: actor.id,
    userRole: actor.role,
    userEmail: actor.email,
    endpoint: req.originalUrl,
    method: req.method,
    after,
    retentionCategory: 'standard',
  }], session ? { session } : undefined);
}

const str = (v: unknown, max = 60) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** GET /api/operations/allocation/overview */
export const allocationOverview = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, await getAllocationOverview()); } catch (e) { fail(res, next, e); }
};

/** GET /api/operations/allocation/wagons?type=&commodity=&zone=&station=&status=&fitness= */
export const allocationWagons = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const f: WagonFilters = {
      type: str(req.query.type),
      commodity: str(req.query.commodity),
      zone: str(req.query.zone),
      station: str(req.query.station),
      status: str(req.query.status) as WagonFilters['status'],
      fitness: str(req.query.fitness) as WagonFilters['fitness'],
    };
    if (f.type && !WAGON_TYPES.includes(f.type)) { sendError(res, `type must be one of: ${WAGON_TYPES.join(', ')}`, 400); return; }
    if (f.status && !(WAGON_STATUS_FILTERS as readonly string[]).includes(f.status)) { sendError(res, `status must be one of: ${WAGON_STATUS_FILTERS.join(', ')}`, 400); return; }
    if (f.fitness && !(FITNESS_VALUES as readonly string[]).includes(f.fitness)) { sendError(res, `fitness must be one of: ${FITNESS_VALUES.join(', ')}`, 400); return; }
    sendSuccess(res, await listAllocationWagons(f));
  } catch (e) { fail(res, next, e); }
};

/** GET /api/operations/allocation/map-layers — located stations and mapped track for the wagon map */
export const allocationMapLayers = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, await getStationGeography()); } catch (e) { fail(res, next, e); }
};

/** GET /api/operations/allocation/insights */
export const allocationInsights = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try { sendSuccess(res, await getAllocationInsights()); } catch (e) { fail(res, next, e); }
};

/** GET /api/operations/allocation/demands/:id */
export const demandAllocation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = await getDemandAllocation(req.params.id);
    if (!data) { sendError(res, 'Freight request not found', 404); return; }
    sendSuccess(res, data);
  } catch (e) { fail(res, next, e); }
};

/** POST /api/operations/allocation/demands/:id/proposal — save the chosen alternative as a draft. */
export const saveProposal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const proposal = await saveDraftProposal(req.params.id, req.body || {}, actorOf(req));
    await audit(req, proposal.revision === 1 ? 'CREATE' : 'UPDATE', 'AllocationProposal', String(proposal._id), { status: 'draft', revision: proposal.revision, wagons: proposal.moves.length, freightRequestId: req.params.id });
    sendSuccess(res, { proposal }, 'Allocation saved as draft');
  } catch (e) { fail(res, next, e); }
};

/** PUT /api/operations/allocation/proposals/:id — Modify Allocation (replace the wagons). */
export const updateProposal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const proposal = await modifyProposal(req.params.id, req.body || {}, actorOf(req));
    await audit(req, 'UPDATE', 'AllocationProposal', String(proposal._id), { revision: proposal.revision, wagons: proposal.moves.length, reason: req.body?.reason });
    sendSuccess(res, { proposal }, 'Allocation modified');
  } catch (e) { fail(res, next, e); }
};

/** POST /api/operations/allocation/proposals/:id/reject — reason required; the request stays open. */
export const rejectAllocationProposal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const proposal = await rejectProposal(req.params.id, req.body || {}, actorOf(req));
    await audit(req, 'REJECT', 'AllocationProposal', String(proposal._id), { status: 'rejected', reason: proposal.rejectionReason });
    sendSuccess(res, { proposal }, 'Allocation rejected; the freight request remains open');
  } catch (e) { fail(res, next, e); }
};

/**
 * POST /api/operations/allocation/proposals/:id/approve — Approve Allocation.
 * One transaction: booking approval with the proposal's wagons (reserved in AFIS records), proposal
 * marked applied, follow-up tasks created, audit entry. Nothing is recorded as positioned, formed,
 * loaded or dispatched.
 */
export const approveAllocationProposal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  let session: mongoose.ClientSession | null = null;
  try {
    const actor = actorOf(req);
    const { run, booking, wagonIds, requirement } = await approvalPlan(req.params.id, req.body?.revision);
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
    const now = new Date();
    const fitness = new Map(
      (await Wagon.find({ _id: { $in: wagonIds } }).select('wagonNumber nextMaintenanceDue').lean())
        .map((w: any) => [w.wagonNumber, wagonFitness(w.nextMaintenanceDue, now)])
    );
    const by = actor.id && mongoose.Types.ObjectId.isValid(actor.id) ? new mongoose.Types.ObjectId(actor.id) : undefined;
    let result: any = null;
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const { freight } = await approveBookingInSession(String(booking._id), req, {
        operatorNotes: note || `Allocation approved: ${wagonIds.length} × ${run.wagonType}`,
        assignedWagons: wagonIds,
        decisionDetails: { allocationProposalId: String(run._id), proposalRevision: run.revision },
      }, session!);
      const proposal = await OptimizationRun.findOneAndUpdate(
        { _id: run._id, revision: run.revision, status: { $in: ['draft', 'pending'] } },
        {
          $set: { status: 'applied', appliedAt: now, appliedBy: by },
          $inc: { revision: 1 },
          $push: { history: { action: 'approve', by, byName: actor.name || actor.email, at: now, reason: note || undefined, details: { wagons: wagonIds.length, required: requirement.wagonsRequired } } },
        },
        { new: true, session: session! }
      );
      if (!proposal) throw new AllocationError('The proposal was changed concurrently; reload and try again.', 409);
      const tasks = followUpTasksFor(proposal, freight, now, fitness).map((t) => ({
        ...t,
        createdBy: by,
        history: [{ action: 'create', by, byName: actor.name || actor.email, at: now, toStatus: 'open', note: 'Created on allocation approval' }],
      }));
      const created = await OperationalTask.insertMany(tasks, { session: session! });
      await audit(req, 'APPROVE', 'AllocationProposal', String(proposal._id), {
        status: 'applied', freightRequestId: String(booking._id), wagons: wagonIds.length, tasks: created.length,
      }, session!);
      result = { proposal, freight, tasks: created };
    });
    sendSuccess(
      res,
      result,
      'Allocation approved: wagons reserved in AFIS records. Positioning, rake formation, loading and dispatch are not confirmed until recorded.'
    );
  } catch (e: any) {
    if (e?.code === 112 || (typeof e?.hasErrorLabel === 'function' && e.hasErrorLabel('TransientTransactionError'))) {
      sendError(res, 'Another allocation changed these wagons at the same time; reload and try again.', 409);
      return;
    }
    fail(res, next, e);
  } finally {
    if (session) await session.endSession();
  }
};

/** GET /api/operations/tasks?status=&bookingId=&overdue=true */
export const tasksList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const status = str(req.query.status);
    if (status && !['open', 'in-progress', 'done', 'cancelled'].includes(status)) { sendError(res, 'Invalid status', 400); return; }
    const bookingId = str(req.query.bookingId);
    if (bookingId && !mongoose.Types.ObjectId.isValid(bookingId)) { sendError(res, 'Invalid bookingId', 400); return; }
    sendSuccess(res, { tasks: await listTasks({ status, bookingId, overdue: req.query.overdue === 'true' }) });
  } catch (e) { fail(res, next, e); }
};

/** POST /api/operations/tasks */
export const tasksCreate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { task, created } = await createTask(req.body || {}, actorOf(req));
    if (created && task) await audit(req, 'CREATE', 'OperationalTask', String(task._id), { type: task.type, title: task.title });
    sendSuccess(res, { task, created }, created ? 'Task created' : 'An open task for this already exists', created ? 201 : 200);
  } catch (e) { fail(res, next, e); }
};

/** PUT /api/operations/tasks/:id/status */
export const tasksUpdateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const task = await updateTaskStatus(req.params.id, req.body || {}, actorOf(req));
    await audit(req, 'UPDATE', 'OperationalTask', String(task._id), { status: task.status, note: req.body?.note });
    sendSuccess(res, { task }, `Task ${task.status}`);
  } catch (e) { fail(res, next, e); }
};
