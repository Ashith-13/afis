import { Request, Response, NextFunction } from 'express';
import { validationResult } from 'express-validator';
import mongoose from 'mongoose';
import crypto from 'crypto';
import FreightRequest from '../models/FreightRequest';
import Alert from '../models/Alert';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { emitFreightStatusChange } from '../websocket/socketServer';
import { isWagonCompatibleWithCommodity } from '../services/fleetCompatibilityService';
import { validateTransition, validateRejectionNotes, OPEN_STATUSES, isKnownStatus } from '../utils/bookingStatePolicy';
import { generateBookingRef, isValidBookingRef, normalizeBookingRef } from '../utils/bookingRef';
import { validateBookingRequirements } from '../utils/bookingRequirements';
import { estimateWagonRequirement } from '../services/wagonRequirementService';
import { notifyBookingEvent } from '../services/bookingNotificationService';
import { bookingScopeFilter, bookingScopeMatch, canViewBooking } from '../utils/companyAccess';
import type { BookingDecisionAction, FreightStatus } from '../models/FreightRequest';
import { validateBookingWindow, formatTimezoneDate, getBookingWindowConfig } from '../utils/bookingWindowPolicy';
import {
  reserveStationSlotCapacity,
  releaseStationSlotCapacity,
  checkAndEnforceInventoryCapacity,
} from '../utils/capacityGuard';
import { calculateFreightTariff } from '../services/tariffService';
import logger from '../utils/logger';

/** Appends an operator decision to the booking's decision history (shared with bookingDecisionController). */
function recordDecision(
  freight: any,
  req: Request,
  action: BookingDecisionAction,
  fromStatus: FreightStatus,
  toStatus: FreightStatus,
  reason?: string,
  details?: Record<string, any>
): void {
  if (!Array.isArray(freight.decisions)) freight.decisions = [];
  freight.decisions.push({
    action,
    fromStatus,
    toStatus,
    reason,
    actorId: req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? new mongoose.Types.ObjectId(req.user.id) : undefined,
    actorRole: req.user?.role,
    at: new Date(),
    details,
  });
}

/**
 * @openapi
 * /api/freight:
 *   post:
 *     tags:
 *       - Freight Requests
 *     summary: Book a new freight request
 *     description: Create a new freight booking request (Industry users only)
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateFreightRequest'
 *     responses:
 *       201:
 *         description: Freight booking submitted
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
 *                         freight:
 *                           $ref: '#/components/schemas/FreightRequest'
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Industry role required
 *       500:
 *         description: Internal server error
 */
export const bookFreight = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) { sendError(res, 'Validation failed', 400, errors.array()); return; }
    const {
      commodityType,
      sourceStation,
      destinationStation,
      quantity,
      unit,
      preferredDate,
      priority,
    } = req.body;
    
    const MAX_BOOKING_QUANTITY = 100000;
    
    const numericQuantity = Number(quantity);

if (
  !Number.isSafeInteger(numericQuantity) ||
  numericQuantity < 1 ||
  numericQuantity > MAX_BOOKING_QUANTITY
) {
  sendError(
    res,
    'Quantity must be a whole number between 1 and 100000 MT.',
    400
  );
  return;
}
    const windowValidation = validateBookingWindow(preferredDate);
    if (!windowValidation.valid) {
      sendError(
        res,
        windowValidation.message || 'Preferred date is invalid.',
        windowValidation.statusCode || 400
      );
      return;
    }

    const parsedPreferredDate = windowValidation.parsedDate!;

  if (sourceStation === destinationStation) {
    sendError(res, 'Source and destination stations cannot be the same.', 400);
    return;
  }

  const VALID_PRIORITIES = ['Critical', 'High', 'Medium', 'Low'] as const;
  let validatedPriority: (typeof VALID_PRIORITIES)[number] = 'Medium';

  if (priority !== undefined && priority !== null && priority !== '') {
    if (!VALID_PRIORITIES.includes(priority as any)) {
      sendError(res, 'Priority must be one of: Critical, High, Medium, Low.', 400);
      return;
    }
    validatedPriority = priority as (typeof VALID_PRIORITIES)[number];
  }

  const requirements = validateBookingRequirements({
    preferredDate: parsedPreferredDate,
    requiredDeliveryDate: req.body?.requiredDeliveryDate,
    handlingRequirements: req.body?.handlingRequirements,
    specialInstructions: req.body?.specialInstructions,
  });
  if (!requirements.valid) {
    sendError(res, requirements.message || 'Invalid delivery or handling requirements.', 400);
    return;
  }

const idempotencyKey = (
  req.headers?.['idempotency-key'] ||
  req.headers?.['x-idempotency-key'] ||
  req.body?.idempotencyKey
) as string | undefined;

if (idempotencyKey && typeof idempotencyKey === 'string' && idempotencyKey.trim().length > 0) {
  const existing = await FreightRequest.findOne({
    userId: req.user?.id,
    idempotencyKey: idempotencyKey.trim(),
  });
  if (existing) {
    sendSuccess(res, { freight: existing }, 'Freight booking already submitted', 200);
    return;
  }
}

const duplicateWindow = new Date(Date.now() - 5000);
const recentDuplicate = await FreightRequest.findOne({
  userId: req.user?.id,
  commodityType,
  sourceStation,
  destinationStation,
  quantity: numericQuantity,
  preferredDate: parsedPreferredDate,
  priority: validatedPriority,
  createdAt: { $gte: duplicateWindow },
});
if (recentDuplicate) {
  sendSuccess(res, { freight: recentDuplicate }, 'Freight booking already submitted', 200);
  return;
}

    const session = await mongoose.startSession();
    try {
      let createdFreight: any = null;
      await session.withTransaction(
        async () => {
          // 1. Authoritative rolling stock fleet inventory check & operational alerts
          const inventoryResult = await checkAndEnforceInventoryCapacity(
            commodityType,
            sourceStation,
            destinationStation,
            numericQuantity,
            session
          );
          if (!inventoryResult.allowed) {
            const err: any = new Error(inventoryResult.message || 'Insufficient rolling stock inventory');
            err.statusCode = inventoryResult.statusCode || 409;
            throw err;
          }

          // 2. Concurrency-safe atomic station daily slot capacity reservation
          const slotReservation = await reserveStationSlotCapacity(
            sourceStation,
            preferredDate,
            numericQuantity,
            session
          );
          if (!slotReservation.success) {
            const err: any = new Error(slotReservation.message || 'Daily station capacity exceeded');
            err.statusCode = slotReservation.statusCode || 409;
            throw err;
          }

          // 3. Tariff & Cost Estimation calculation
          let tariffEstimate: any = null;
          try {
            tariffEstimate = await calculateFreightTariff({
              commodityType,
              sourceStation,
              destinationStation,
              quantity: numericQuantity,
              unit: unit || 'tonnes',
            });
          } catch (tariffErr: any) {
            logger.warn(`Tariff estimation calculation failed: ${tariffErr?.message}. Proceeding without detailed breakdown.`);
          }

          // 4. Wagon requirement snapshot so the customer never has to size the rake
          let wagonRequirement: any = null;
          try {
            wagonRequirement = await estimateWagonRequirement(commodityType, numericQuantity, unit || 'tonnes', session);
          } catch (wagonErr: any) {
            logger.warn(`Wagon requirement estimate failed: ${wagonErr?.message}. Proceeding without it.`);
          }

          const created = await FreightRequest.create(
            [
              {
                userId: req.user?.id,
                // Company comes from the creator's stored membership, never from the request body.
                companyId: req.user?.companyId && mongoose.Types.ObjectId.isValid(req.user.companyId)
                  ? new mongoose.Types.ObjectId(req.user.companyId)
                  : undefined,
                bookingRef: generateBookingRef(),
                customerId: req.user?.customerId,
                commodityType,
                sourceStation,
                destinationStation,
                quantity: numericQuantity,
                unit: unit || 'tonnes',
                preferredDate: parsedPreferredDate,
                requiredDeliveryDate: requirements.requiredDeliveryDate,
                handlingRequirements: requirements.handlingRequirements,
                specialInstructions: requirements.specialInstructions,
                wagonRequirement: wagonRequirement || undefined,
                priority: validatedPriority,
                estimatedCost: tariffEstimate?.totalEstimatedCost,
                tariffBreakdown: tariffEstimate,
                idempotencyKey: idempotencyKey ? idempotencyKey.trim() : undefined,
                trackingEvents: [{
                  event: 'Booking created',
                  timestamp: new Date(),
                  location: sourceStation,
                  kind: 'actual',
                  source: 'customer-portal',
                }],
              },
            ],
            { session }
          );
          const freight = Array.isArray(created) ? created[0] : created;

          await AuditLog.create(
            [
              {
                correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
                action: 'CREATE',
                resource: 'FreightRequest',
                resourceId: freight._id.toString(),
                userId: req.user?.id,
                userRole: req.user?.role,
                userEmail: req.user?.email,
                ipAddress: req.ip,
                userAgent: req.headers?.['user-agent'] as string,
                endpoint: req.originalUrl,
                method: req.method,
                businessContext: {
                  freightRequestId: freight._id.toString(),
                  customerId: req.user?.customerId,
                  station: sourceStation,
                  commodity: commodityType,
                  estimatedCost: freight.estimatedCost,
                },
                after: {
                  sourceStation,
                  destinationStation,
                  commodityType,
                  quantity: numericQuantity,
                  unit: unit || 'tonnes',
                  preferredDate: parsedPreferredDate,
                  priority: validatedPriority,
                  status: freight.status,
                  estimatedCost: freight.estimatedCost,
                  tariffBreakdown: freight.tariffBreakdown,
                },
                retentionCategory: 'standard',
              },
            ],
            { session }
          );

          createdFreight = freight;
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'majority' },
          writeConcern: { w: 'majority' },
        }
      );

      sendSuccess(res, { freight: createdFreight }, 'Freight booking submitted', 201);
    } finally {
      await session.endSession();
    }
  } catch (e: any) {
    if (e?.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    if (e?.code === 11000) {
      try {
        const idempotencyKey = (
          req.headers?.['idempotency-key'] ||
          req.headers?.['x-idempotency-key'] ||
          req.body?.idempotencyKey
        ) as string | undefined;
        if (idempotencyKey) {
          const existing = await FreightRequest.findOne({
            userId: req.user?.id,
            idempotencyKey: idempotencyKey.trim(),
          });
          if (existing) {
            sendSuccess(res, { freight: existing }, 'Freight booking already submitted', 200);
            return;
          }
        }
      } catch {
        // Fall through to next
      }
    }
    next(e);
  }
};

/**
 * @openapi
 * /api/freight/my-requests:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Get current user's freight requests
 *     description: Retrieve paginated list of freight requests for the authenticated industry user
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Freight requests retrieved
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
 *                         requests:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/FreightRequest'
 *                         pagination:
 *                           type: object
 *                           properties:
 *                             page:
 *                               type: integer
 *                             limit:
 *                               type: integer
 *                             total:
 *                               type: integer
 *                             pages:
 *                               type: integer
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const getMyRequests = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 10, 1), 100);
    const skip = (page - 1) * limit;
    // Company-wide history for company members; the creator's own bookings for legacy accounts.
    const scope = bookingScopeFilter(req);
    const [requests, total] = await Promise.all([
      FreightRequest.find(scope)
        .populate('assignedRake', 'rakeNumber status currentLocation')
        .populate('assignedRoute', 'source destination estimatedTime')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      FreightRequest.countDocuments(scope),
    ]);
    sendSuccess(res, { requests, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (e) { next(e); }
};

/**
 * @openapi
 * /api/freight/{id}:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Track a specific freight request
 *     description: Get detailed tracking information for a freight request
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Freight request ID
 *     responses:
 *       200:
 *         description: Freight request details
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
 *                         freight:
 *                           $ref: '#/components/schemas/FreightRequest'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - can only view own requests (industry)
 *       404:
 *         description: Freight request not found
 *       500:
 *         description: Internal server error
 */
export const trackFreight = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const freight = await FreightRequest.findById(req.params.id)
      .populate('assignedRake', 'rakeNumber status currentLocation')
      .populate('assignedRoute', 'source destination optimizedPath estimatedTime')
      .populate('userId', 'name email');
    if (!freight) { sendError(res, 'Freight request not found', 404); return; }
    if (!canViewBooking(req, freight)) {
      sendError(res, 'Unauthorized', 403);
      return;
    }
    sendSuccess(res, { freight });
  } catch (e) { next(e); }
};

/**
 * @openapi
 * /api/freight:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Get all freight requests (Operator/Admin)
 *     description: Retrieve paginated list of all freight requests with filtering
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *       - $ref: '#/components/parameters/status'
 *     responses:
 *       200:
 *         description: Freight requests retrieved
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
 *                         requests:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/FreightRequest'
 *                         pagination:
 *                           type: object
 *                           properties:
 *                             page:
 *                               type: integer
 *                             limit:
 *                               type: integer
 *                             total:
 *                               type: integer
 *                             pages:
 *                               type: integer
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Operator/Admin role required
 *       500:
 *         description: Internal server error
 */
export const getAllFreightRequests = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const skip = (page - 1) * limit;
    const query: Record<string, unknown> = {};
    if (req.query.status) {
      const requested = String(req.query.status).split(',').map((s) => s.trim()).filter(Boolean);
      const unknown = requested.filter((s) => !isKnownStatus(s));
      if (unknown.length > 0) {
        sendError(res, `Unknown status filter: ${unknown.join(', ')}`, 400);
        return;
      }
      query.status = requested.length === 1 ? requested[0] : { $in: requested };
    }
    const [requests, total] = await Promise.all([
      FreightRequest.find(query)
        .populate('userId', 'name email')
        .populate('assignedRake', 'rakeNumber')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      FreightRequest.countDocuments(query),
    ]);
    sendSuccess(res, { requests, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (e) { next(e); }
};

/**
 * @openapi
 * /api/freight/{id}/approve:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Approve a freight request
 *     description: Approve a pending freight request (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ApproveFreightRequest'
 *     responses:
 *       200:
 *         description: Freight request approved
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
 *                         freight:
 *                           $ref: '#/components/schemas/FreightRequest'
 *       400:
 *         description: Invalid status transition
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Operator/Admin role required
 *       404:
 *         description: Freight request not found
 *       500:
 *         description: Internal server error
 */
/**
 * Approves one booking inside the caller's transaction: state-machine check, optional atomic wagon
 * reservation (available, not in a rake, valid capacity, commodity-compatible), decision record,
 * notification and audit entry. Used by the approve endpoint and by allocation-proposal approval.
 * Throws errors carrying `statusCode` for refusals.
 */
export async function approveBookingInSession(
  freightId: string,
  req: Request,
  body: { operatorNotes?: string; estimatedDelivery?: string; assignedWagons?: unknown[]; assignedRake?: string; assignedRoute?: string; decisionDetails?: Record<string, unknown> },
  session: mongoose.ClientSession
): Promise<{ freight: any; oldStatus: string }> {
      const freight = await FreightRequest.findById(freightId).session(session);
      if (!freight) {
        const err: any = new Error('Not found');
        err.statusCode = 404;
        throw err;
      }
      const validation = validateTransition(freight.status, 'approved', { actionVerb: 'approve', actor: 'operator' });
      if (!validation.valid) {
        const err: any = new Error(validation.message);
        err.statusCode = validation.statusCode || 400;
        throw err;
      }

      const oldStatus = freight.status;
      freight.status = 'approved';
      freight.operatorNotes = body.operatorNotes;
      if (body.estimatedDelivery) {
        freight.estimatedDelivery = new Date(body.estimatedDelivery);
      }

      // If assigned wagons are specified, atomically assign them
      if (body.assignedWagons && Array.isArray(body.assignedWagons) && body.assignedWagons.length > 0) {
        const rawWagonIds: string[] = body.assignedWagons.map((id: any) => id.toString());
        const uniqueWagonIds = Array.from(new Set(rawWagonIds));
        if (uniqueWagonIds.length !== rawWagonIds.length) {
          const err: any = new Error('Duplicate wagon IDs specified in assignment request');
          err.statusCode = 400;
          throw err;
        }

        const wagons = await Wagon.find({
          _id: { $in: uniqueWagonIds },
          status: 'available',
        }).session(session);

        if (wagons.length !== uniqueWagonIds.length) {
          const err: any = new Error('Some requested wagons are not available');
          err.statusCode = 409;
          throw err;
        }

        for (const wagon of wagons) {
          if ((wagon as any).rakeId) {
            const err: any = new Error(`Wagon ${wagon.wagonNumber || wagon._id} is currently marshaled into a rake and cannot be allocated individually`);
            err.statusCode = 409;
            throw err;
          }
          if (!wagon.capacity || wagon.capacity <= 0) {
            const err: any = new Error(`Wagon ${wagon.wagonNumber || wagon._id} has invalid capacity`);
            err.statusCode = 400;
            throw err;
          }
          const compat = isWagonCompatibleWithCommodity(wagon.wagonType as any, freight.commodityType);
          if (!compat.compatible) {
            const err: any = new Error(`Incompatible wagon: Wagon ${wagon.wagonNumber} (${wagon.wagonType}) cannot transport commodity "${freight.commodityType}"`);
            err.statusCode = 400;
            throw err;
          }
        }

        const wagonUpdateResult = await Wagon.updateMany(
          { _id: { $in: uniqueWagonIds }, status: 'available' },
          { $set: { status: 'assigned' } },
          { session }
        );

        if (wagonUpdateResult.modifiedCount !== uniqueWagonIds.length) {
          const err: any = new Error('Concurrent conflict: One or more wagons could not be assigned');
          err.statusCode = 409;
          throw err;
        }

        freight.assignedWagons = uniqueWagonIds.map((id) => new mongoose.Types.ObjectId(id)) as any;
      }

      // If assigned rake is specified
      if (body.assignedRake) {
        const rake = await Rake.findById(body.assignedRake).session(session);
        if (!rake) {
          const err: any = new Error('Assigned rake not found');
          err.statusCode = 400;
          throw err;
        }
        if (rake.status === 'maintenance' || rake.status === 'en-route') {
          const err: any = new Error(`Assigned rake is not available (current status: ${rake.status})`);
          err.statusCode = 409;
          throw err;
        }
        freight.assignedRake = body.assignedRake as any;
      }

      if (body.assignedRoute) {
        freight.assignedRoute = body.assignedRoute as any;
      }

      freight.trackingEvents.push({
        event: 'Approved by operator',
        timestamp: new Date(),
        location: freight.sourceStation,
        kind: 'confirmed',
        source: 'operator-portal',
      });
      recordDecision(freight, req, 'approve', oldStatus as FreightStatus, 'approved',
        typeof body.operatorNotes === 'string' ? body.operatorNotes.trim() || undefined : undefined,
        { assignedWagons: freight.assignedWagons?.length || 0, ...(body.decisionDetails || {}) });

      await freight.save({ session });
      await notifyBookingEvent(freight, 'approve', String(freight.decisions?.length ?? 0), undefined, session);

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || `audit-${Date.now()}`,
            action: 'APPROVE',
            resource: 'FreightRequest',
            resourceId: freight._id.toString(),
            userId: (req as any).user?.id || (req as any).user?._id?.toString(),
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            endpoint: req.originalUrl,
            method: req.method,
            businessContext: {
              freightRequestId: freight._id.toString(),
              station: freight.sourceStation,
              commodity: freight.commodityType,
            },
            before: { status: oldStatus },
            after: { status: 'approved', assignedWagons: freight.assignedWagons },
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

  return { freight, oldStatus };
}

export const approveFreight = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let approvedFreight: any = null;
    let oldStatus = '';

    await session.withTransaction(async () => {
      const result = await approveBookingInSession(req.params.id, req, req.body || {}, session);
      approvedFreight = result.freight;
      oldStatus = result.oldStatus;
    });

    // Emit real-time event safely post-commit without masking committed transaction
    try {
      emitFreightStatusChange({
        freightRequestId: approvedFreight._id.toString(),
        requestId: approvedFreight._id.toString().slice(-6).toUpperCase(),
        oldStatus,
        newStatus: 'approved',
        commodity: approvedFreight.commodityType,
        source: approvedFreight.sourceStation,
        destination: approvedFreight.destinationStation,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
        userId: (approvedFreight.userId as any)?._id?.toString() || approvedFreight.userId?.toString(),
      });
    } catch (wsErr: any) {
      logger.warn(
        `Failed to emit real-time WebSocket status update for approved freight ${approvedFreight._id}: ${wsErr?.message || wsErr}`
      );
    }

    logger.info(`Freight ${approvedFreight._id} approved by ${req.user?.email}`);
    sendSuccess(res, { freight: approvedFreight }, 'Approved successfully');
  } catch (e: any) {
    if (e.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
};

/**
 * @openapi
 * /api/freight/{id}/reject:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Reject a freight request
 *     description: Reject a pending freight request (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RejectFreightRequest'
 *     responses:
 *       200:
 *         description: Freight request rejected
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
 *                         freight:
 *                           $ref: '#/components/schemas/FreightRequest'
 *       400:
 *         description: Invalid status transition
 *         401:
 *           description: Unauthorized
 *         403:
 *           description: Forbidden - Operator/Admin role required
 *         404:
 *           description: Freight request not found
 *         500:
 *           description: Internal server error
 */
export const rejectFreight = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let rejectedFreight: any = null;
    let oldStatus = '';

    await session.withTransaction(async () => {
      const freight = await FreightRequest.findById(req.params.id).session(session);
      if (!freight) {
        const err: any = new Error('Not found');
        err.statusCode = 404;
        throw err;
      }
      const validation = validateTransition(freight.status, 'rejected', { actionVerb: 'reject', actor: 'operator' });
      if (!validation.valid) {
        const err: any = new Error(validation.message);
        err.statusCode = validation.statusCode || 400;
        throw err;
      }

      const rejectionNotesResult = validateRejectionNotes(req.body?.operatorNotes);
      if (!rejectionNotesResult.valid) {
        const err: any = new Error(rejectionNotesResult.message || 'A rejection reason is required.');
        err.statusCode = 400;
        throw err;
      }

      oldStatus = freight.status;
      freight.status = 'rejected';
      freight.operatorNotes = rejectionNotesResult.notes;
      freight.trackingEvents.push({
        event: 'Rejected by operator',
        timestamp: new Date(),
        location: freight.sourceStation,
        kind: 'confirmed',
        source: 'operator-portal',
      });
      recordDecision(freight, req, 'reject', oldStatus as FreightStatus, 'rejected', rejectionNotesResult.notes);

      // Revalidate and release only eligible assigned wagons defensively
      if (freight.assignedWagons && freight.assignedWagons.length > 0) {
        // Verify assignment ownership: check if any OTHER active request references these wagons
        const otherActiveRequests = await FreightRequest.find({
          _id: { $ne: freight._id },
          status: { $in: OPEN_STATUSES },
          assignedWagons: { $in: freight.assignedWagons },
        }).session(session);

        const conflictingWagonIds = new Set<string>();
        for (const oReq of otherActiveRequests) {
          if (Array.isArray(oReq.assignedWagons)) {
            for (const wId of oReq.assignedWagons) {
              conflictingWagonIds.add(wId.toString());
            }
          }
        }

        // Fetch wagon documents inside transaction to revalidate current operational status
        const wagons = await Wagon.find({
          _id: { $in: freight.assignedWagons },
        }).session(session);

        // Only release wagons that exist, have status 'assigned', and are not claimed by other active requests
        // Never convert 'maintenance' or 'in-transit' wagons to 'available'
        const eligibleWagonIds = wagons
          .filter((w) => w.status === 'assigned' && !conflictingWagonIds.has(w._id.toString()))
          .map((w) => w._id);

        if (eligibleWagonIds.length > 0) {
          await Wagon.updateMany(
            { _id: { $in: eligibleWagonIds }, status: 'assigned' },
            { $set: { status: 'available' } },
            { session }
          );
        }
        freight.assignedWagons = [];
      }

      await freight.save({ session });
      await notifyBookingEvent(freight, 'reject', String(freight.decisions?.length ?? 0), rejectionNotesResult.notes, session);

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || `audit-${Date.now()}`,
            action: 'REJECT',
            resource: 'FreightRequest',
            resourceId: freight._id.toString(),
            userId: (req as any).user?.id || (req as any).user?._id?.toString(),
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            endpoint: req.originalUrl,
            method: req.method,
            businessContext: {
              freightRequestId: freight._id.toString(),
              station: freight.sourceStation,
              commodity: freight.commodityType,
            },
            before: { status: oldStatus },
            after: { status: 'rejected' },
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      // Release reserved station daily slot capacity
      if (freight.sourceStation && freight.preferredDate && freight.quantity) {
        const dateStr = freight.preferredDate instanceof Date
          ? formatTimezoneDate(freight.preferredDate, getBookingWindowConfig().timezone)
          : String(freight.preferredDate).slice(0, 10);
        await releaseStationSlotCapacity(freight.sourceStation, dateStr, freight.quantity, session);
      }

      rejectedFreight = freight;
    });

    // Emit real-time event safely post-commit without masking committed transaction
    try {
      emitFreightStatusChange({
        freightRequestId: rejectedFreight._id.toString(),
        requestId: rejectedFreight._id.toString().slice(-6).toUpperCase(),
        oldStatus,
        newStatus: 'rejected',
        commodity: rejectedFreight.commodityType,
        source: rejectedFreight.sourceStation,
        destination: rejectedFreight.destinationStation,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
        userId: (rejectedFreight.userId as any)?._id?.toString() || rejectedFreight.userId?.toString(),
      });
    } catch (wsErr: any) {
      logger.warn(
        `Failed to emit real-time WebSocket status update for rejected freight ${rejectedFreight._id}: ${wsErr?.message || wsErr}`
      );
    }

    logger.info(`Freight ${rejectedFreight._id} rejected by ${req.user?.email}`);
    sendSuccess(res, { freight: rejectedFreight }, 'Rejected');
  } catch (e: any) {
    if (e.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
};

/**
 * @openapi
 * /api/freight/dispatch/{id}:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Dispatch an approved freight request
 *     description: Transition approved freight consignment to in-transit (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               location:
 *                 type: string
 *               operatorNotes:
 *                 type: string
 *               assignedRake:
 *                 type: string
 *               assignedWagons:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Dispatched successfully
 *       400:
 *         description: Invalid status transition or missing rolling stock
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Operator/Admin role required
 *       404:
 *         description: Freight request not found
 *       500:
 *         description: Internal server error
 */
export const dispatchFreight = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let dispatchedFreight: any = null;
    let oldStatus = '';

    await session.withTransaction(async () => {
      const freight = await FreightRequest.findById(req.params.id).session(session);
      if (!freight) {
        const err: any = new Error('Not found');
        err.statusCode = 404;
        throw err;
      }

      const validation = validateTransition(freight.status, 'in-transit', { actionVerb: 'dispatch', actor: 'operator' });
      if (!validation.valid) {
        const err: any = new Error(validation.message);
        err.statusCode = validation.statusCode || 400;
        throw err;
      }

      // If assigned wagons or rake provided in dispatch payload, validate and attach
      if (req.body?.assignedWagons && Array.isArray(req.body.assignedWagons) && req.body.assignedWagons.length > 0) {
        const rawWagonIds: string[] = req.body.assignedWagons.map((id: any) => id.toString());
        const uniqueWagonIds = Array.from(new Set(rawWagonIds));
        const wagons = await Wagon.find({
          _id: { $in: uniqueWagonIds },
          status: { $in: ['available', 'assigned'] },
        }).session(session);

        if (wagons.length !== uniqueWagonIds.length) {
          const err: any = new Error('Some requested wagons are not available');
          err.statusCode = 409;
          throw err;
        }

        freight.assignedWagons = uniqueWagonIds.map((id) => new mongoose.Types.ObjectId(id)) as any;
      }

      if (req.body?.assignedRake) {
        const rake = await Rake.findById(req.body.assignedRake).session(session);
        if (!rake || rake.status === 'maintenance') {
          const err: any = new Error('Assigned rake is invalid or in maintenance');
          err.statusCode = 400;
          throw err;
        }
        freight.assignedRake = req.body.assignedRake;
      }

      const hasWagons = Array.isArray(freight.assignedWagons) && freight.assignedWagons.length > 0;
      const hasRake = Boolean(freight.assignedRake);

      if (!hasWagons && !hasRake) {
        const err: any = new Error('Cannot dispatch freight consignment without assigned rolling stock (rake or wagons).');
        err.statusCode = 400;
        throw err;
      }

      // Transition assigned wagons to 'in-transit'
      if (hasWagons) {
        await Wagon.updateMany(
          { _id: { $in: freight.assignedWagons }, status: { $ne: 'maintenance' } },
          { $set: { status: 'in-transit' } },
          { session }
        );
      }

      // Transition assigned rake to 'en-route'
      if (hasRake) {
        await Rake.updateOne(
          { _id: freight.assignedRake, status: { $ne: 'maintenance' } },
          { $set: { status: 'en-route', departureTime: new Date() } },
          { session }
        );
      }

      oldStatus = freight.status;
      freight.status = 'in-transit';
      if (req.body?.operatorNotes) {
        freight.operatorNotes = typeof req.body.operatorNotes === 'string' ? req.body.operatorNotes.trim() : freight.operatorNotes;
      }

      const dispatchLocation = req.body?.location || freight.sourceStation;
      // Operator-recorded dispatch: confirmed by the operator, not an observed sensor/FOIS event.
      freight.trackingEvents.push({
        event: 'Consignment dispatched in-transit',
        timestamp: new Date(),
        location: dispatchLocation,
        kind: 'confirmed',
        source: 'operator-entered',
      });
      recordDecision(freight, req, 'dispatch', oldStatus as FreightStatus, 'in-transit', undefined, { location: dispatchLocation });

      await freight.save({ session });
      await notifyBookingEvent(freight, 'dispatch', String(freight.decisions?.length ?? 0), undefined, session);

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || `audit-${Date.now()}`,
            action: 'DISPATCH',
            resource: 'FreightRequest',
            resourceId: freight._id.toString(),
            userId: (req as any).user?.id || (req as any).user?._id?.toString(),
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            endpoint: req.originalUrl,
            method: req.method,
            businessContext: {
              freightRequestId: freight._id.toString(),
              station: dispatchLocation,
              commodity: freight.commodityType,
            },
            before: { status: oldStatus },
            after: { status: 'in-transit', location: dispatchLocation },
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      dispatchedFreight = freight;
    });

    // Post-commit WebSocket emission
    try {
      emitFreightStatusChange({
        freightRequestId: dispatchedFreight._id.toString(),
        requestId: dispatchedFreight._id.toString().slice(-6).toUpperCase(),
        oldStatus,
        newStatus: 'in-transit',
        commodity: dispatchedFreight.commodityType,
        source: dispatchedFreight.sourceStation,
        destination: dispatchedFreight.destinationStation,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
        userId: (dispatchedFreight.userId as any)?._id?.toString() || dispatchedFreight.userId?.toString(),
      });
    } catch (wsErr: any) {
      logger.warn(
        `Failed to emit real-time WebSocket status update for dispatched freight ${dispatchedFreight._id}: ${wsErr?.message || wsErr}`
      );
    }

    logger.info(`Freight ${dispatchedFreight._id} dispatched by ${req.user?.email}`);
    sendSuccess(res, { freight: dispatchedFreight }, 'Dispatched successfully');
  } catch (e: any) {
    if (e.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
};

/**
 * @openapi
 * /api/freight/deliver/{id}:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Deliver a freight request
 *     description: Confirm delivery of an in-transit freight consignment and release rolling stock (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               location:
 *                 type: string
 *               operatorNotes:
 *                 type: string
 *     responses:
 *       200:
 *         description: Delivered successfully
 *       400:
 *         description: Invalid status transition
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Operator/Admin role required
 *       404:
 *         description: Freight request not found
 *       500:
 *         description: Internal server error
 */
export const deliverFreight = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let deliveredFreight: any = null;
    let oldStatus = '';

    await session.withTransaction(async () => {
      const freight = await FreightRequest.findById(req.params.id).session(session);
      if (!freight) {
        const err: any = new Error('Not found');
        err.statusCode = 404;
        throw err;
      }

      const validation = validateTransition(freight.status, 'delivered', { actionVerb: 'deliver', actor: 'operator' });
      if (!validation.valid) {
        const err: any = new Error(validation.message);
        err.statusCode = validation.statusCode || 400;
        throw err;
      }

      oldStatus = freight.status;
      freight.status = 'delivered';
      if (req.body?.operatorNotes) {
        freight.operatorNotes = typeof req.body.operatorNotes === 'string' ? req.body.operatorNotes.trim() : freight.operatorNotes;
      }

      const deliveryLocation = req.body?.location || freight.destinationStation;

      let deliveredQuantityTonnes: number | undefined;
      const rawDelivered = req.body?.deliveredQuantityTonnes;
      if (rawDelivered !== undefined && rawDelivered !== null && rawDelivered !== '') {
        deliveredQuantityTonnes = Number(rawDelivered);
        if (!Number.isFinite(deliveredQuantityTonnes) || deliveredQuantityTonnes < 0 || deliveredQuantityTonnes > 100000) {
          const err: any = new Error('deliveredQuantityTonnes must be a number between 0 and 100000.');
          err.statusCode = 400;
          throw err;
        }
      }
      freight.deliveryRecord = {
        deliveredAt: new Date(),
        location: deliveryLocation,
        deliveredQuantityTonnes,
        notes: typeof req.body?.operatorNotes === 'string' ? req.body.operatorNotes.trim().slice(0, 2000) || undefined : undefined,
        recordedBy: req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? new mongoose.Types.ObjectId(req.user.id) : undefined,
        source: 'operator-entered',
      };

      // Operator-recorded delivery: confirmed by the operator, not an observed sensor/FOIS event.
      freight.trackingEvents.push({
        event: 'Consignment delivered to destination',
        timestamp: new Date(),
        location: deliveryLocation,
        kind: 'confirmed',
        source: 'operator-entered',
      });
      recordDecision(freight, req, 'deliver', oldStatus as FreightStatus, 'delivered', undefined, { location: deliveryLocation });

      // Release assigned wagons back to 'available' at destination station
      if (Array.isArray(freight.assignedWagons) && freight.assignedWagons.length > 0) {
        await Wagon.updateMany(
          {
            _id: { $in: freight.assignedWagons },
            status: { $in: ['assigned', 'in-transit'] }, // Never overwrite 'maintenance'
          },
          {
            $set: {
              status: 'available',
              currentLocation: deliveryLocation,
              currentStation: deliveryLocation,
            },
            $push: {
              locationHistory: {
                location: deliveryLocation,
                timestamp: new Date(),
                operator: req.user?.email || req.user?.id,
              },
            },
          },
          { session }
        );
      }

      // Release assigned rake back to 'idle' at destination station
      if (freight.assignedRake) {
        await Rake.updateOne(
          { _id: freight.assignedRake, status: { $ne: 'maintenance' } },
          {
            $set: {
              status: 'idle',
              currentLocation: deliveryLocation,
              arrivalTime: new Date(),
            },
          },
          { session }
        );
      }

      await freight.save({ session });
      await notifyBookingEvent(freight, 'deliver', String(freight.decisions?.length ?? 0), undefined, session);

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || `audit-${Date.now()}`,
            action: 'DELIVER',
            resource: 'FreightRequest',
            resourceId: freight._id.toString(),
            userId: (req as any).user?.id || (req as any).user?._id?.toString(),
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            endpoint: req.originalUrl,
            method: req.method,
            businessContext: {
              freightRequestId: freight._id.toString(),
              station: deliveryLocation,
              commodity: freight.commodityType,
            },
            before: { status: oldStatus },
            after: { status: 'delivered', location: deliveryLocation },
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      deliveredFreight = freight;
    });

    // Post-commit WebSocket emission
    try {
      emitFreightStatusChange({
        freightRequestId: deliveredFreight._id.toString(),
        requestId: deliveredFreight._id.toString().slice(-6).toUpperCase(),
        oldStatus,
        newStatus: 'delivered',
        commodity: deliveredFreight.commodityType,
        source: deliveredFreight.sourceStation,
        destination: deliveredFreight.destinationStation,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
        userId: (deliveredFreight.userId as any)?._id?.toString() || deliveredFreight.userId?.toString(),
      });
    } catch (wsErr: any) {
      logger.warn(
        `Failed to emit real-time WebSocket status update for delivered freight ${deliveredFreight._id}: ${wsErr?.message || wsErr}`
      );
    }

    logger.info(`Freight ${deliveredFreight._id} delivered by ${req.user?.email}`);
    sendSuccess(res, { freight: deliveredFreight }, 'Delivered successfully');
  } catch (e: any) {
    if (e.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
};

/**
 * Controller: deleteFreight
 * Freight bookings are official railway consignment records.
 * Hard deletion is strictly prohibited to preserve regulatory compliance and operational audit trails.
 * Returns HTTP 405 Method Not Allowed.
 */
export const deleteFreight = async (req: Request, res: Response): Promise<void> => {
  if (typeof res.setHeader === 'function') {
    res.setHeader('Allow', 'GET, POST, PUT');
  }
  sendError(
    res,
    'Freight bookings cannot be deleted to preserve regulatory operational history.',
    405
  );
};

/**
 * Controller: updateFreightStatusDirect
 * Blocks arbitrary status modifications from client payloads.
 * State transitions must follow lifecycle transition endpoints.
 * Returns HTTP 400 Bad Request.
 */
export const updateFreightStatusDirect = async (req: Request, res: Response): Promise<void> => {
  sendError(
    res,
    'Direct modification of freight status is prohibited. Use dedicated lifecycle endpoints: /approve, /reject, /request-info, /offer, /defer, /dispatch, or /deliver.',
    400
  );
};

/**
 * Controller: getBookingSummary
 * GET /api/freight/summary — dashboard figures for the caller's company, computed in the
 * database over ALL its bookings (no client-side sampling). Every figure is defined in
 * `definitions` so the dashboard can say exactly what it shows.
 */
export const getBookingSummary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);
    const sixtyDaysAgo = new Date(now.getTime() - 60 * 86_400_000);
    const ACTIVE = ['approved', 'in-transit'];
    // Waiting on the railway side, including bookings whose customer agreed to wait for wagons.
    const AWAITING_OPERATOR = ['pending', 'deferred', 'awaiting-resources'];
    const AWAITING_CUSTOMER = ['info-requested', 'offered'];
    // Last four calendar months (IST), current month included.
    const monthKeys: string[] = [];
    const istNow = new Date(now.getTime() + 5.5 * 3_600_000);
    for (let i = 3; i >= 0; i--) {
      const d = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - i, 1));
      monthKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    const monthsBack = new Date(Date.UTC(Number(monthKeys[0].slice(0, 4)), Number(monthKeys[0].slice(5)) - 1, 1) - 5.5 * 3_600_000);

    const [result] = await FreightRequest.aggregate([
      { $match: bookingScopeMatch(req) },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          delayed: [
            {
              $match: {
                status: { $in: ACTIVE },
                $or: [{ estimatedDelivery: { $lt: now } }, { requiredDeliveryDate: { $lt: now } }],
              },
            },
            { $count: 'n' },
          ],
          onTime: [
            {
              $match: {
                status: { $in: ['delivered', 'closed'] },
                requiredDeliveryDate: { $type: 'date' },
                'deliveryRecord.deliveredAt': { $type: 'date' },
              },
            },
            {
              $group: {
                _id: null,
                measured: { $sum: 1 },
                // On time = delivered no later than the end of the required delivery day (UTC).
                onTime: {
                  $sum: {
                    $cond: [
                      { $lte: ['$deliveryRecord.deliveredAt', { $add: ['$requiredDeliveryDate', 86_400_000 - 1] }] },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          openDiscrepancies: [
            { $unwind: '$discrepancies' },
            { $match: { 'discrepancies.status': 'open' } },
            { $count: 'n' },
          ],
          monthly: [
            { $match: { createdAt: { $gte: monthsBack }, unit: { $in: [null, 'tonnes'] } } },
            {
              $group: {
                _id: { month: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'Asia/Kolkata' } }, commodity: '$commodityType' },
                tonnes: { $sum: '$quantity' },
              },
            },
          ],
          created30: [{ $match: { createdAt: { $gte: thirtyDaysAgo } } }, { $count: 'n' }],
          createdPrev30: [{ $match: { createdAt: { $gte: sixtyDaysAgo, $lt: thirtyDaysAgo } } }, { $count: 'n' }],
        },
      },
    ]);

    const byStatus: Record<string, number> = Object.fromEntries(
      (result?.byStatus || []).map((s: { _id: string; count: number }) => [s._id, s.count])
    );
    const sum = (statuses: string[]) => statuses.reduce((n, s) => n + (byStatus[s] || 0), 0);
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const onTime = result?.onTime?.[0];
    const deliveredTotal = (byStatus.delivered || 0) + (byStatus.closed || 0);

    sendSuccess(res, {
      total,
      byStatus,
      active: sum(ACTIVE),
      awaitingOperator: sum(AWAITING_OPERATOR),
      awaitingCustomer: sum(AWAITING_CUSTOMER),
      delayed: result?.delayed?.[0]?.n || 0,
      delivered: deliveredTotal,
      onTimeDelivery: {
        onTime: onTime?.onTime || 0,
        measured: onTime?.measured || 0,
        rate: onTime?.measured ? Math.round((onTime.onTime / onTime.measured) * 1000) / 10 : null,
        unmeasuredDeliveries: deliveredTotal - (onTime?.measured || 0),
      },
      openDiscrepancies: result?.openDiscrepancies?.[0]?.n || 0,
      // This company's own booked tonnage per month (IST) and commodity; months with none are zero.
      monthlyTonnage: monthKeys.map((month) => ({
        month,
        byCommodity: Object.fromEntries(
          (result?.monthly || [])
            .filter((m: { _id: { month: string } }) => m._id.month === month)
            .map((m: { _id: { commodity: string }; tonnes: number }) => [m._id.commodity, m.tonnes])
        ),
      })),
      bookingsLast30Days: result?.created30?.[0]?.n || 0,
      bookingsPrevious30Days: result?.createdPrev30?.[0]?.n || 0,
      scope: req.user?.companyId ? 'company' : 'user',
      generatedAt: now.toISOString(),
      definitions: {
        active: 'Approved or in transit',
        awaitingOperator: 'Pending or deferred review',
        awaitingCustomer: 'Information requested or offer awaiting your response',
        delayed: 'Approved or in transit, and past the estimated or required delivery date',
        onTimeDelivery: 'Delivered bookings with a required delivery date and a recorded delivery time, delivered by the end of the required day; others are not counted',
      },
    });
  } catch (e) { next(e); }
};

/**
 * Controller: getWagonRequirement
 * Preview of the wagons a booking would need (GET /api/freight/wagon-requirement?commodity&quantity&unit).
 */
export const getWagonRequirement = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const commodity = typeof req.query.commodity === 'string' ? req.query.commodity.trim() : '';
    const quantity = Number(req.query.quantity);
    const unit = typeof req.query.unit === 'string' ? req.query.unit : 'tonnes';
    if (!commodity) { sendError(res, 'commodity is required', 400); return; }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) {
      sendError(res, 'quantity must be a positive number up to 100000', 400);
      return;
    }
    const estimate = await estimateWagonRequirement(commodity, quantity, unit);
    sendSuccess(res, { wagonRequirement: estimate });
  } catch (e) { next(e); }
};

/**
 * Controller: lookupBookingRef
 * Resolves a customer-facing booking reference. The check character is validated
 * before querying, so mistyped references fail fast with 400 instead of 404.
 */
export const lookupBookingRef = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const raw = String(req.params.bookingRef || '');
    if (!isValidBookingRef(raw)) {
      sendError(res, 'Invalid booking reference. Check the reference and try again.', 400);
      return;
    }
    const freight = await FreightRequest.findOne({ bookingRef: normalizeBookingRef(raw) })
      .populate('assignedRake', 'rakeNumber status currentLocation')
      .populate('assignedRoute', 'source destination optimizedPath estimatedTime');
    if (!freight) { sendError(res, 'Freight request not found', 404); return; }
    if (!canViewBooking(req, freight)) {
      sendError(res, 'Unauthorized', 403);
      return;
    }
    sendSuccess(res, { freight });
  } catch (e) { next(e); }
};

/**
 * Controller: estimateFreightCost
 * Dedicated preview endpoint for estimating freight tariff and costs based on
 * telescopic distance slabs, commodity classification multipliers, and ancillary surcharges.
 */
export const estimateFreightCost = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      sendError(res, 'Validation failed', 400, errors.array());
      return;
    }

    const {
      commodityType,
      sourceStation,
      destinationStation,
      quantity,
      unit,
      distanceKm,
    } = req.body;

    const numericQuantity = Number(quantity);
    if (!Number.isFinite(numericQuantity) || numericQuantity <= 0) {
      sendError(res, 'Quantity must be a positive number.', 400);
      return;
    }

    if (sourceStation && destinationStation && sourceStation.trim() === destinationStation.trim()) {
      sendError(res, 'Source and destination stations cannot be the same.', 400);
      return;
    }

    const tariff = await calculateFreightTariff({
      commodityType,
      sourceStation,
      destinationStation,
      quantity: numericQuantity,
      unit,
      distanceKm: distanceKm !== undefined ? Number(distanceKm) : undefined,
      allowDemoFallback: Boolean(req.body?.allowDemoFallback || req.query?.allowDemoFallback),
    });

    sendSuccess(res, tariff, 'Freight tariff estimate calculated successfully', 200);
  } catch (err: any) {
    if (err?.statusCode) {
      sendError(res, err.message, err.statusCode);
      return;
    }
    next(err);
  }
};
