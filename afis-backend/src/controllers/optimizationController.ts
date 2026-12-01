/**
 * optimizationController.ts
 * Controller for Feature F8 Wagon Allocation Optimization & Operator Approval.
 * Spec: AFIS MASTER PROMPTS (v2) - Phase 5B-4 Integration.
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import OptimizationRun from '../models/OptimizationRun';
import AuditLog from '../models/AuditLog';
import { mlClient } from '../services/mlClient';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { emitFreightStatusChange } from '../websocket/socketServer';
import { isWagonCompatibleWithCommodity, COMMODITY_WAGON_MATRIX, normalizeCommodity } from '../services/fleetCompatibilityService';
import { shortestDistances, stationKey } from '../services/railGraph';
import { buildNetwork } from '../services/planningNetwork';
import logger from '../utils/logger';

/** Wagon types the OR-Tools model accepts (afis-ml schemas/allocation.py WagonItem). */
const SOLVER_WAGON_TYPES = new Set(['BOXN', 'BCNA', 'BFNSM', 'BTPN', 'BOBR']);
const MAX_WAGONS = 100;
const MAX_DEMANDS = 50;
const SOLVER_PRIORITIES = new Set(['low', 'medium', 'high', 'critical']);
/** Only solver results with a usable allocation may be applied to the fleet. */
const APPLICABLE_STATUSES = ['OPTIMAL', 'FEASIBLE'];

/** What a solver status does and does not establish about the proposed allocation. */
export function optimalityStatement(status: string): string {
  switch (status) {
    case 'OPTIMAL':
      return 'The solver (SCIP) reported OPTIMAL for the AFIS allocation model: minimise priority-weighted unmet tonnes plus empty-wagon km and weather risk, subject to one assignment per wagon, yard incoming capacity, commodity compatibility and demand cover. It is optimal only for that model and these inputs: there is no time dimension, and train paths, sidings and live wagon positions are not modelled.';
    case 'FEASIBLE':
      return 'A feasible allocation was found within the time limit; optimality was not proven.';
    case 'INFEASIBLE':
      return 'The solver proved the model infeasible for these inputs (for example, yards already above their configured capacity). No allocation is proposed.';
    case 'NOT_SOLVED':
      return 'The solver stopped without a solution (time limit or abnormal end). No allocation is proposed and nothing is claimed about feasibility.';
    default:
      return 'No solver result.';
  }
}

export const runAllocationOptimization = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // 1. Pending freight requests (optionally only the requests named in `requestIds`)
    const rawIds = req.body?.requestIds;
    if (rawIds !== undefined && (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_DEMANDS
      || !rawIds.every((id: unknown) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id)))) {
      sendError(res, `requestIds must be a non-empty list of at most ${MAX_DEMANDS} booking ids`, 400);
      return;
    }
    const demandFilter: Record<string, unknown> = { status: 'pending' };
    if (rawIds) demandFilter._id = { $in: rawIds };
    const fetchedDemands = await FreightRequest.find(demandFilter)
      .select('_id sourceStation destinationStation commodityType quantity priority')
      .limit(MAX_DEMANDS + 1);
    // The backend's compatibility table is authoritative (it is re-checked when a run is applied),
    // so each request carries its allowed types; requests no modelled wagon type can carry are excluded.
    const allowedTypesFor = (commodity: string) =>
      (COMMODITY_WAGON_MATRIX[normalizeCommodity(commodity)] || COMMODITY_WAGON_MATRIX.Other).filter((t) => SOLVER_WAGON_TYPES.has(t));
    const excludedNoWagonType: Record<string, number> = {};
    const demands = fetchedDemands.slice(0, MAX_DEMANDS).filter((d) => {
      if (allowedTypesFor(d.commodityType).length) return true;
      excludedNoWagonType[d.commodityType] = (excludedNoWagonType[d.commodityType] || 0) + 1;
      return false;
    });

    // 2. Available wagons (one extra to detect truncation). A run scoped to named requests only
    //    loads wagon types those requests can use, so the cap is not spent on unusable stock.
    const wagonFilter: Record<string, unknown> = { status: 'available' };
    if (rawIds) wagonFilter.wagonType = { $in: [...new Set(demands.flatMap((d) => allowedTypesFor(d.commodityType)))] };
    const fetchedWagons = await Wagon.find(wagonFilter)
      .select('_id wagonNumber wagonType capacity currentLocation currentStation status rakeId')
      .limit(MAX_WAGONS + 1);
    // Wagon types outside the model would make the solver reject the whole request.
    const unsupportedTypes: Record<string, number> = {};
    const wagons = fetchedWagons.slice(0, MAX_WAGONS).filter((w) => {
      if (SOLVER_WAGON_TYPES.has(w.wagonType)) return true;
      unsupportedTypes[w.wagonType] = (unsupportedTypes[w.wagonType] || 0) + 1;
      return false;
    });

    // If no available wagons exist, return explicit solver status without crashing
    if (wagons.length === 0) {
      const inputsHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ wagonIds: [], demandIds: demands.map((d) => d._id.toString()).sort() }))
        .digest('hex');

      const emptyRun = await OptimizationRun.create({
        inputsHash,
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'NO_WAGONS',
        moves: [],
        baselineKPIs: { emptyKm: 0, utilizationRate: 0, unmetTonnes: demands.reduce((acc, d) => acc + (d.quantity || 0), 0) },
        optimizedKPIs: { emptyKm: 0, utilizationRate: 0, unmetTonnes: demands.reduce((acc, d) => acc + (d.quantity || 0), 0) },
        createdBy: (req as any).user?._id,
      });

      sendSuccess(
        res,
        {
          optimizationRunId: emptyRun._id,
          status: 'pending',
          solverStatus: 'NO_WAGONS',
          solverEngine: 'OR_TOOLS_MIP',
          optimizedKPIs: emptyRun.optimizedKPIs,
          baselineKPIs: emptyRun.baselineKPIs,
          moves: [],
          unassignedRequests: demands.map((d) => d._id.toString()),
          requiresOperatorApproval: false,
        },
        Object.keys(unsupportedTypes).length
          ? 'No available wagons of a type the allocation model supports (BOXN, BCNA, BFNSM, BTPN, BOBR)'
          : 'No available wagons found for allocation'
      );
      return;
    }

    // If no pending freight requests exist, return explicit solver status
    if (demands.length === 0) {
      const inputsHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ wagonIds: wagons.map((w) => w._id.toString()).sort(), demandIds: [] }))
        .digest('hex');

      const emptyRun = await OptimizationRun.create({
        inputsHash,
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'NO_DEMAND',
        moves: [],
        baselineKPIs: { emptyKm: 0, utilizationRate: 0, unmetTonnes: 0 },
        optimizedKPIs: { emptyKm: 0, utilizationRate: 0, unmetTonnes: 0 },
        createdBy: (req as any).user?._id,
      });

      sendSuccess(
        res,
        {
          optimizationRunId: emptyRun._id,
          status: 'pending',
          solverStatus: 'NO_DEMAND',
          solverEngine: 'OR_TOOLS_MIP',
          optimizedKPIs: emptyRun.optimizedKPIs,
          baselineKPIs: emptyRun.baselineKPIs,
          moves: [],
          unassignedRequests: [],
          requiresOperatorApproval: false,
        },
        Object.keys(excludedNoWagonType).length
          ? 'No pending request can be carried by a wagon type the allocation model supports'
          : 'No pending freight requests found for allocation'
      );
      return;
    }

    // 3. Gather station capacities
    const stations = await Station.find().select('code name yardCapacity');

    // 4. Network distances: shortest paths over the active rail edges, not only adjacent pairs,
    //    with every station named the same way (wagons, bookings, edges and yards).
    const edges = await RailEdge.find({ active: true }).select('from to distanceKm distanceSource provenance');
    if (edges.length === 0) {
      // Without rail edges no wagon can reach any booking; a solver "OPTIMAL" here would mean nothing.
      const inputsHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ wagonIds: wagons.map((w) => w._id.toString()).sort(), demandIds: demands.map((d) => d._id.toString()).sort(), edges: 0 }))
        .digest('hex');
      const unmet = demands.reduce((acc, d) => acc + (d.quantity || 0), 0);
      const emptyRun = await OptimizationRun.create({
        inputsHash,
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'NO_NETWORK',
        moves: [],
        baselineKPIs: { emptyKm: 0, utilizationRate: 0, unmetTonnes: unmet },
        optimizedKPIs: { emptyKm: 0, utilizationRate: 0, unmetTonnes: unmet },
        createdBy: (req as any).user?._id,
      });
      sendSuccess(
        res,
        {
          optimizationRunId: emptyRun._id,
          status: 'pending',
          solverStatus: 'NO_NETWORK',
          solverEngine: 'OR_TOOLS_MIP',
          optimalityStatement: 'The solver was not run: no rail edges are recorded, so no allocation can be computed.',
          moves: [],
          unassignedRequests: demands.map((d) => d._id.toString()),
          requiresOperatorApproval: false,
        },
        'No rail network recorded: run the network ingestion (npm run ingest:network) before allocating'
      );
      return;
    }
    const wagonPayload = wagons.map((w) => ({
      id: w._id.toString(),
      wagon_number: w.wagonNumber,
      wagon_type: w.wagonType as any,
      capacity: w.capacity || 58.0,
      current_station: stationKey(w.currentStation || w.currentLocation),
      status: w.status,
    }));

    const demandPayload = demands.map((d) => {
      const priority = String((d as any).priority || '').toLowerCase();
      return {
        request_id: d._id.toString(),
        source_station: stationKey(d.sourceStation),
        destination_station: stationKey(d.destinationStation),
        commodity: d.commodityType,
        quantity_tonnes: d.quantity,
        priority: SOLVER_PRIORITIES.has(priority) ? priority : 'medium',
        allowed_wagon_types: allowedTypesFor(d.commodityType),
      };
    });

    const { distance: distanceMatrix, provenance: distanceProvenance, stations: networkStations } = shortestDistances(
      edges.map((e) => ({ from: e.from, to: e.to, distanceKm: e.distanceKm, distanceSource: e.distanceSource })),
      [...wagonPayload.map((w) => w.current_station), ...demandPayload.map((d) => d.source_station)]
    );
    // Recorded on the run so the allocation page can tell whether planning uses the same distances.
    const network = buildNetwork(edges as any[], true).summary;
    const usedStations = new Set([
      ...wagonPayload.map((w) => w.current_station),
      ...demandPayload.flatMap((d) => [d.source_station, d.destination_station]),
    ]);
    const stationsWithoutRailEdges = [...usedStations].filter((s) => s && !networkStations.has(s)).sort();

    // 5. Yard limits: only stations with a recorded capacity (no invented default). Inventory counts
    //    every wagon recorded at the station, whatever its status.
    const locations = await Wagon.aggregate([
      { $group: { _id: { $ifNull: ['$currentStation', '$currentLocation'] }, n: { $sum: 1 } } },
    ]);
    const inventoryByStation: Record<string, number> = {};
    for (const l of locations || []) {
      const key = stationKey(l._id);
      inventoryByStation[key] = (inventoryByStation[key] || 0) + l.n;
    }
    const stationCapacities = stations
      .filter((s) => (s.yardCapacity || 0) > 0)
      .map((s) => {
        const key = stationKey(s.code || s.name);
        return { station: key, yard_capacity: s.yardCapacity, current_inventory: inventoryByStation[key] || 0 };
      });

    const inputSummary = {
      wagonsConsidered: wagonPayload.length,
      wagonsTruncated: fetchedWagons.length > MAX_WAGONS,
      wagonsExcludedUnsupportedType: unsupportedTypes,
      demandsConsidered: demandPayload.length,
      demandsTruncated: fetchedDemands.length > MAX_DEMANDS,
      demandsExcludedNoModelledWagonType: excludedNoWagonType,
      stationsWithoutRailEdges,
      stationsWithoutYardCapacity: [...usedStations].filter((s) => s && !stationCapacities.some((c) => c.station === s)).sort(),
    };

    // Generate SHA-256 inputs hash for idempotency and auditability
    const hashInput = JSON.stringify({
      wagonIds: wagonPayload.map((w) => w.id).sort(),
      demandIds: demandPayload.map((d) => d.request_id).sort(),
    });
    const inputsHash = crypto.createHash('sha256').update(hashInput).digest('hex');

    // 6. Call Python OR-Tools Optimization via ML Client
    let mlResult: any = null;
    try {
      mlResult = await mlClient.allocate({
        wagons: wagonPayload,
        demands: demandPayload,
        stationCapacities,
        distanceMatrix,
        distanceProvenance,
      });
    } catch (mlErr: any) {
      logger.error(`OR-Tools allocation service failed: ${mlErr?.message}`);
      // Record failed optimization run explicitly so audit trail is preserved
      const failedRun = await OptimizationRun.create({
        inputsHash,
        status: 'rejected',
        solverEngine: 'UNAVAILABLE',
        solverStatus: 'FAILED',
        fallbackReason: mlClient.sanitize(mlErr?.message || 'ML service unavailable'),
        moves: [],
        createdBy: (req as any).user?._id,
      });

      sendError(
        res,
        `Optimization service unavailable: ${mlClient.sanitize(mlErr?.message || 'OR-Tools solver could not be reached')}`,
        mlErr?.statusCode || 503,
        {
          optimizationRunId: failedRun._id,
          solverStatus: 'FAILED',
          solverEngine: 'UNAVAILABLE',
        }
      );
      return;
    }

    // 7. Persist Optimization Run to MongoDB in transaction with AuditLog
    const session = await mongoose.startSession();
    let optRun: any = null;
    try {
      await session.withTransaction(async () => {
        const created = await OptimizationRun.create(
          [
            {
              inputsHash,
              status: 'pending',
              solverEngine: 'OR_TOOLS_MIP',
              solverStatus: mlResult.solverStatus,
              // The solver does not return its objective value; empty km is a KPI, not the objective.
              constraintChecks: mlResult.constraintChecks,
              network,
              baselineKPIs: mlResult.baselineKPIs,
              optimizedKPIs: mlResult.optimizedKPIs,
              moves: mlResult.moves,
              durationMs: mlResult.optimizedKPIs?.durationMs || 0,
              createdBy: (req as any).user?._id,
            },
          ],
          { session }
        );
        optRun = Array.isArray(created) ? created[0] : created;

        await AuditLog.create(
          [
            {
              correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
              action: 'CREATE',
              resource: 'OptimizationRun',
              resourceId: optRun._id.toString(),
              userId: (req as any).user?._id?.toString() || (req as any).user?.id,
              userRole: (req as any).user?.role,
              userEmail: (req as any).user?.email,
              ipAddress: req.ip,
              userAgent: req.headers?.['user-agent'] as string,
              endpoint: req.originalUrl,
              method: req.method,
              after: {
                status: optRun.status,
                movesCount: optRun.moves.length,
                solverStatus: optRun.solverStatus,
                solverEngine: 'OR_TOOLS_MIP',
              },
              retentionCategory: 'standard',
            },
          ],
          { session }
        );
      });
    } finally {
      await session.endSession();
    }

    // Safeguard: Never mutate operational wagon assignments automatically!
    sendSuccess(
      res,
      {
        optimizationRunId: optRun._id,
        status: 'pending',
        solverStatus: mlResult.solverStatus,
        solverEngine: 'OR_TOOLS_MIP',
        objectiveValue: null,
        objectiveReported: false,
        optimalityStatement: optimalityStatement(mlResult.solverStatus),
        network,
        optimizedKPIs: mlResult.optimizedKPIs,
        baselineKPIs: mlResult.baselineKPIs,
        improvementVsBaselinePct: mlResult.improvementVsBaselinePct,
        moves: mlResult.moves,
        unassignedRequests: mlResult.unassignedRequests,
        distanceProvenanceSummary: mlResult.distanceProvenanceSummary,
        constraintChecks: mlResult.constraintChecks,
        inputs: inputSummary,
        requiresOperatorApproval: APPLICABLE_STATUSES.includes(mlResult.solverStatus) && mlResult.moves.length > 0,
      },
      mlResult.solverStatus === 'INFEASIBLE'
        ? 'Wagon allocation optimization completed: Infeasible under current fleet/station constraints.'
        : mlResult.solverStatus === 'NOT_SOLVED'
          ? 'Wagon allocation optimization stopped without a solution.'
          : 'Wagon allocation optimization completed. Awaiting operator approval to apply.'
    );
  } catch (error) {
    next(error);
  }
};

/**
 * Apply approved allocation moves to operational fleet.
 * STRICT: Requires explicit operator authorization and atomic multi-document transaction.
 */
export const applyAllocationRun = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  let session: mongoose.ClientSession | null = null;
  try {
    const { runId } = req.params;
    if (!runId) {
      sendError(res, 'runId is required', 400);
      return;
    }

    const optRun = await OptimizationRun.findById(runId);
    if (!optRun) {
      sendError(res, 'Optimization run not found', 404);
      return;
    }

    // Lifecycle check: safely reject legacy runs whose application state cannot be established
    if (!optRun.status) {
      sendError(
        res,
        'Legacy optimization run lacks verifiable lifecycle status and cannot be safely applied',
        400
      );
      return;
    }

    if (optRun.status === 'applied') {
      sendError(res, 'Optimization run has already been applied', 409);
      return;
    }
    if (optRun.status === 'rejected') {
      sendError(res, 'Optimization run has been rejected and cannot be applied', 400);
      return;
    }
    if (optRun.status !== 'pending') {
      sendError(res, `Invalid optimization run lifecycle status: ${optRun.status}`, 400);
      return;
    }

    if (!APPLICABLE_STATUSES.includes(optRun.solverStatus as string)) {
      sendError(
        res,
        `Cannot apply optimization run with solver status "${optRun.solverStatus}". Only feasible or optimal allocations can be applied to fleet.`,
        400
      );
      return;
    }

    const moves = optRun.moves || [];
    if (moves.length === 0) {
      sendError(res, 'Optimization run contains no moves to apply', 400);
      return;
    }

    // Validate wagon-request assignment mapping and check for duplicate assignments within the run
    const wagonToRequestMap = new Map<string, string>();
    for (const move of moves) {
      if (!move.wagonId || !move.assignedRequestId) continue;
      const wId = move.wagonId.toString();
      const rId = move.assignedRequestId.toString();
      if (wagonToRequestMap.has(wId)) {
        sendError(res, `Conflicting assignment in run: wagon ${wId} is assigned more than once`, 400);
        return;
      }
      wagonToRequestMap.set(wId, rId);
    }

    const targetWagonIds = Array.from(wagonToRequestMap.keys());
    const targetRequestIds = Array.from(new Set(Array.from(wagonToRequestMap.values())));

    // Start MongoDB transaction session
    session = await mongoose.startSession();
    const appliedTimestamp = new Date();
    const affectedWagonIds: string[] = [];
    const affectedRequestIds: string[] = [];
    const updatedRequests: any[] = [];

    await session.withTransaction(async () => {
      // 1. Optimistically verify OptimizationRun is still pending
      const runDoc = await OptimizationRun.findOne({ _id: optRun._id, status: 'pending' }).session(session!);
      if (!runDoc) {
        const err: any = new Error('Optimization run was already applied or modified concurrently');
        err.statusCode = 409;
        throw err;
      }

      // 2. Revalidate target wagons inside the transaction
      const wagons = await Wagon.find({ _id: { $in: targetWagonIds } }).session(session!);
      if (wagons.length !== targetWagonIds.length) {
        const err: any = new Error('One or more target wagons not found in fleet inventory');
        err.statusCode = 404;
        throw err;
      }

      for (const w of wagons) {
        if (w.status !== 'available') {
          const err: any = new Error(`Wagon ${w.wagonNumber || w._id} is no longer available (current status: ${w.status})`);
          err.statusCode = 409;
          throw err;
        }

        if ((w as any).rakeId || w.assignedRake) {
          const err: any = new Error(`Wagon ${w.wagonNumber || w._id} is currently marshaled in a rake and cannot be allocated individually`);
          err.statusCode = 409;
          throw err;
        }

        if (!w.capacity || w.capacity <= 0) {
          const err: any = new Error(`Wagon ${w.wagonNumber || w._id} has invalid capacity (${w.capacity})`);
          err.statusCode = 400;
          throw err;
        }
      }

      // 3. Revalidate target freight requests inside the transaction
      const requests = await FreightRequest.find({ _id: { $in: targetRequestIds } }).session(session!);
      if (requests.length !== targetRequestIds.length) {
        const err: any = new Error('One or more target freight requests not found');
        err.statusCode = 404;
        throw err;
      }

      for (const r of requests) {
        if (r.status !== 'pending') {
          const err: any = new Error(`Freight request ${r._id} is no longer eligible (current status: ${r.status})`);
          err.statusCode = 409;
          throw err;
        }
      }

      // 4. Validate commodity-to-wagon compatibility across all planned moves
      for (const move of moves) {
        const moveWagonId = move.wagonId;
        const moveReqId = move.assignedRequestId;
        if (!moveWagonId || !moveReqId) continue;
        const wagon = wagons.find((w) => w._id.toString() === moveWagonId.toString());
        const reqDoc = requests.find((r) => r._id.toString() === moveReqId.toString());

        if (wagon && reqDoc && reqDoc.commodityType) {
          const compat = isWagonCompatibleWithCommodity(wagon.wagonType as any, reqDoc.commodityType);
          if (!compat.compatible) {
            const err: any = new Error(
              `Incompatible allocation: Wagon ${wagon.wagonNumber} (${wagon.wagonType}) cannot transport commodity "${reqDoc.commodityType}".`
            );
            err.statusCode = 400;
            throw err;
          }
        }
      }

      // 5. Perform atomic conditional updates for each move
      const requestToWagonsMap = new Map<string, string[]>();
      for (const [wId, rId] of wagonToRequestMap.entries()) {
        if (!requestToWagonsMap.has(rId)) {
          requestToWagonsMap.set(rId, []);
        }
        requestToWagonsMap.get(rId)!.push(wId);
      }

      for (const wId of wagonToRequestMap.keys()) {
        const updatedWagon = await Wagon.findOneAndUpdate(
          { _id: wId, status: 'available' },
          { $set: { status: 'assigned' } },
          { session: session!, new: true }
        );

        if (!updatedWagon) {
          const err: any = new Error(`Concurrent conflict: Wagon ${wId} could not be reserved`);
          err.statusCode = 409;
          throw err;
        }
        affectedWagonIds.push(wId);
      }

      for (const [rId, wIds] of requestToWagonsMap.entries()) {
        const reqDoc = requests.find((r) => r._id.toString() === rId);
        const sourceStation = reqDoc?.sourceStation;

        const updatedRequest = await FreightRequest.findOneAndUpdate(
          { _id: rId, status: 'pending' },
          {
            $set: {
              status: 'approved',
              optimizationRunId: optRun._id,
            },
            $addToSet: {
              assignedWagons: { $each: wIds },
            },
            $push: {
              trackingEvents: {
                event: 'Approved by operator (Optimization allocation applied)',
                timestamp: appliedTimestamp,
                location: sourceStation,
              },
            },
          },
          { session: session!, new: true }
        );

        if (!updatedRequest) {
          const err: any = new Error(`Concurrent conflict: Freight request ${rId} could not be updated`);
          err.statusCode = 409;
          throw err;
        }

        affectedRequestIds.push(rId);
        updatedRequests.push(updatedRequest);
      }

      // 6. Update OptimizationRun lifecycle status to 'applied'
      const operatorId = mongoose.Types.ObjectId.isValid(String((req as any).user?._id))
        ? (req as any).user?._id
        : undefined;

      const lockedRun = await OptimizationRun.findOneAndUpdate(
        { _id: optRun._id, status: 'pending' },
        {
          $set: {
            status: 'applied',
            appliedAt: appliedTimestamp,
            appliedBy: operatorId,
          },
        },
        { session: session!, new: true }
      );

      if (!lockedRun) {
        const err: any = new Error('Concurrent conflict: Optimization run was modified concurrently');
        err.statusCode = 409;
        throw err;
      }

      // 7. Write immutable audit log record inside the same transaction
      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || `audit-${Date.now()}`,
            action: 'APPROVE',
            resource: 'OptimizationRun',
            resourceId: optRun._id.toString(),
            userId: (req as any).user?._id?.toString(),
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            endpoint: req.originalUrl,
            method: req.method,
            businessContext: {
              freightRequestId: affectedRequestIds[0],
              wagonId: affectedWagonIds[0],
            },
            after: {
              appliedMovesCount: wagonToRequestMap.size,
              affectedWagonIds,
              affectedRequestIds,
              appliedAt: appliedTimestamp,
            },
            retentionCategory: 'standard',
          },
        ],
        { session: session! }
      );
    });

    // 8. Emit real-time status update for each approved request safely post-commit
    try {
      for (const reqDoc of updatedRequests) {
        emitFreightStatusChange({
          freightRequestId: reqDoc._id.toString(),
          requestId: reqDoc._id.toString().slice(-6).toUpperCase(),
          oldStatus: 'pending',
          newStatus: 'approved',
          commodity: reqDoc.commodityType,
          source: reqDoc.sourceStation,
          destination: reqDoc.destinationStation,
          updatedAt: appliedTimestamp,
          updatedBy: (req as any).user?._id?.toString(),
          userId: (reqDoc.userId as any)?._id?.toString() || reqDoc.userId?.toString(),
        });
      }
    } catch (wsErr: any) {
      logger.warn(
        `Failed to emit real-time WebSocket status update for applied allocation run ${optRun._id}: ${wsErr?.message || wsErr}`
      );
    }

    sendSuccess(
      res,
      {
        optimizationRunId: optRun._id,
        status: 'applied',
        appliedMovesCount: wagonToRequestMap.size,
        affectedWagonIds,
        affectedRequestIds,
        approvedBy: (req as any).user?._id,
        approvedAt: appliedTimestamp,
      },
      'Optimization run successfully approved and applied to operational fleet'
    );
  } catch (error: any) {
    if (error.statusCode) {
      sendError(res, error.message, error.statusCode);
      return;
    }

    const isTxUnsupported =
      error.message?.includes('Transaction numbers are only allowed') ||
      error.message?.includes('transactions are not supported') ||
      error.code === 20;

    if (isTxUnsupported) {
      logger.error(`Database configuration does not support transactions: ${error.message}`);
      sendError(
        res,
        'Database configuration does not support multi-document transactions. Allocation cannot be applied safely.',
        500
      );
      return;
    }

    const isWriteConflict =
      error.code === 112 ||
      (typeof error.hasErrorLabel === 'function' && error.hasErrorLabel('TransientTransactionError')) ||
      (typeof error.message === 'string' && error.message.includes('WriteConflict'));

    if (isWriteConflict) {
      logger.warn(`Transaction write conflict detected: ${error.message}`);
      sendError(
        res,
        'Concurrent modification conflict: The allocation was modified concurrently by another transaction.',
        409
      );
      return;
    }

    next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};

/**
 * Explicit operator rejection of an optimization run.
 * Prevents run from being applied and records audit trail.
 */
export const rejectAllocationRun = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { runId } = req.params;
    const { reason = 'Rejected by operator' } = req.body || {};

    if (!runId) {
      sendError(res, 'runId is required', 400);
      return;
    }

    const optRun = await OptimizationRun.findById(runId);
    if (!optRun) {
      sendError(res, 'Optimization run not found', 404);
      return;
    }

    if (optRun.status === 'applied') {
      sendError(res, 'Cannot reject an optimization run that has already been applied', 409);
      return;
    }

    if (optRun.status === 'rejected') {
      sendError(res, 'Optimization run has already been rejected', 400);
      return;
    }

    const rejectionDate = new Date();
    const operatorId = mongoose.Types.ObjectId.isValid(String((req as any).user?._id))
      ? (req as any).user?._id
      : undefined;

    optRun.status = 'rejected';
    optRun.rejectedAt = rejectionDate;
    optRun.rejectedBy = operatorId;
    optRun.rejectionReason = String(reason);
    await optRun.save();

    await AuditLog.create([
      {
        correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
        action: 'REJECT',
        resource: 'OptimizationRun',
        resourceId: optRun._id.toString(),
        userId: (req as any).user?._id?.toString() || (req as any).user?.id,
        userRole: (req as any).user?.role,
        userEmail: (req as any).user?.email,
        endpoint: req.originalUrl,
        method: req.method,
        after: {
          status: 'rejected',
          rejectionReason: optRun.rejectionReason,
          rejectedAt: rejectionDate,
        },
        retentionCategory: 'standard',
      },
    ]);

    sendSuccess(
      res,
      {
        optimizationRunId: optRun._id,
        status: 'rejected',
        rejectedBy: (req as any).user?._id,
        rejectedAt: rejectionDate,
        rejectionReason: optRun.rejectionReason,
      },
      'Optimization run rejected successfully'
    );
  } catch (error) {
    next(error);
  }
};
