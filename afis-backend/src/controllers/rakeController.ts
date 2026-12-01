import { Request, Response, NextFunction } from 'express';
import { validationResult } from 'express-validator';
import mongoose from 'mongoose';
import crypto from 'crypto';
import Rake from '../models/Rake';
import Wagon, { WagonType } from '../models/Wagon';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import {
  areWagonsCompatible,
  isWagonCompatibleWithCommodity,
  isTransactionUnsupportedError,
} from '../services/fleetCompatibilityService';

/**
 * @openapi
 * /api/rakes:
 *   post:
 *     tags:
 *       - Rake Management
 *     summary: Create a new rake
 *     description: Creates a new freight rake with basic information and optional atomic wagon allocation
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RakeCreateRequest'
 *     responses:
 *       201:
 *         description: Rake created
 *       400:
 *         description: Validation failed or incompatible wagons
 *       401:
 *         description: Unauthorized
 *       409:
 *         description: Rake number already exists or concurrent allocation conflict
 *       503:
 *         description: Transaction topology unsupported
 *       500:
 *         description: Internal server error
 */
export const createRake = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      sendError(res, 'Validation failed', 400, errors.array());
      return;
    }
    if (await Rake.findOne({ rakeNumber: req.body.rakeNumber })) {
      sendError(res, 'Rake number already exists', 400);
      return;
    }

    if (req.body.wagons && Array.isArray(req.body.wagons) && req.body.wagons.length > 0) {
      // Deduplicate wagon IDs
      const rawWagonIds: string[] = req.body.wagons.map((id: any) => id.toString());
      const uniqueWagonIds = Array.from(new Set(rawWagonIds));
      if (uniqueWagonIds.length !== rawWagonIds.length) {
        sendError(res, 'Duplicate wagon IDs specified in allocation request', 400);
        return;
      }

      const session = await mongoose.startSession();
      try {
        let createdRake: any = null;
        await session.withTransaction(async () => {
          const wagons = await Wagon.find({
            _id: { $in: uniqueWagonIds },
            status: 'available',
          }).session(session);

          if (wagons.length !== uniqueWagonIds.length) {
            const err: any = new Error('Some wagons are not available');
            err.statusCode = 400;
            throw err;
          }

          // Check mutual rolling stock family compatibility
          const wagonTypes = wagons.map((w) => w.wagonType as WagonType);
          const compatibility = areWagonsCompatible(wagonTypes);
          if (!compatibility.compatible) {
            const err: any = new Error(compatibility.reason);
            err.statusCode = 400;
            throw err;
          }

          // If commodity is specified on rake, validate wagon/commodity compatibility
          if (req.body.commodity) {
            for (const w of wagons) {
              const commCompat = isWagonCompatibleWithCommodity(w.wagonType as WagonType, req.body.commodity);
              if (!commCompat.compatible) {
                const err: any = new Error(commCompat.reason);
                err.statusCode = 400;
                throw err;
              }
            }
          }

          const totalCapacity = wagons.reduce((s: number, w: any) => s + (w.capacity || 0), 0);
          const [rake] = await Rake.create(
            [
              {
                ...req.body,
                wagons: uniqueWagonIds,
                totalCapacity: req.body.totalCapacity || totalCapacity,
                status: req.body.status || 'active',
              },
            ],
            { session }
          );

          // Atomic conditional update ensuring wagon status and availability invariants hold
          const updateResult = await Wagon.updateMany(
            {
              _id: { $in: uniqueWagonIds },
              status: 'available',
              $or: [{ assignedRake: { $exists: false } }, { assignedRake: null }],
            },
            {
              $set: { status: 'assigned', assignedRake: rake._id },
              $push: {
                locationHistory: {
                  location: req.body.currentLocation || 'Depot',
                  timestamp: new Date(),
                  operator: (req as any).user?.email || 'operator',
                },
              },
            },
            { session }
          );

          if (updateResult.modifiedCount !== uniqueWagonIds.length) {
            const err: any = new Error(
              `Concurrent allocation conflict: only ${updateResult.modifiedCount} of ${uniqueWagonIds.length} wagons could be locked in 'available' status`
            );
            err.statusCode = 409;
            throw err;
          }

          await AuditLog.create(
            [
              {
                correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
                action: 'CREATE',
                resource: 'Rake',
                resourceId: rake._id.toString(),
                userId: (req as any).user?.id,
                userRole: (req as any).user?.role,
                userEmail: (req as any).user?.email,
                ipAddress: req.ip,
                userAgent: req.headers?.['user-agent'] as string,
                endpoint: req.originalUrl,
                method: req.method,
                after: {
                  rakeNumber: rake.rakeNumber,
                  wagons: rake.wagons,
                  totalCapacity: rake.totalCapacity,
                  status: rake.status,
                },
                retentionCategory: 'standard',
              },
            ],
            { session }
          );

          createdRake = rake;
        });

        sendSuccess(res, { rake: createdRake }, 'Rake created', 201);
      } catch (txErr: any) {
        if (isTransactionUnsupportedError(txErr)) {
          logger.error('Failed to create rake: MongoDB deployment does not support transactions.');
          sendError(
            res,
            'Database deployment does not support multi-document ACID transactions. Rake assembly aborted to prevent partial fleet allocation.',
            503
          );
          return;
        }
        throw txErr;
      } finally {
        await session.endSession();
      }
    } else {
      const session = await mongoose.startSession();
      try {
        let createdRake: any = null;
        await session.withTransaction(async () => {
          const created = await Rake.create([req.body], { session });
          const rake = Array.isArray(created) ? created[0] : created;

          await AuditLog.create(
            [
              {
                correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
                action: 'CREATE',
                resource: 'Rake',
                resourceId: rake._id.toString(),
                userId: (req as any).user?.id,
                userRole: (req as any).user?.role,
                userEmail: (req as any).user?.email,
                ipAddress: req.ip,
                userAgent: req.headers?.['user-agent'] as string,
                endpoint: req.originalUrl,
                method: req.method,
                after: {
                  rakeNumber: rake.rakeNumber,
                  status: rake.status,
                },
                retentionCategory: 'standard',
              },
            ],
            { session }
          );

          createdRake = rake;
        });

        sendSuccess(res, { rake: createdRake }, 'Rake created', 201);
      } catch (txErr: any) {
        if (isTransactionUnsupportedError(txErr)) {
          logger.error('Failed to create rake: MongoDB deployment does not support transactions.');
          sendError(
            res,
            'Database deployment does not support multi-document ACID transactions. Rake creation aborted to prevent partial state persistence.',
            503
          );
          return;
        }
        throw txErr;
      } finally {
        await session.endSession();
      }
    }
  } catch (e: any) {
    if (e.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  }
};

/**
 * @openapi
 * /api/rakes:
 *   get:
 *     tags:
 *       - Rake Management
 *     summary: Get all rakes
 *     description: Returns paginated list of all rakes with populated wagons and route details
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Rakes retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const getAllRakes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rakes = await Rake.find()
      .populate('wagons', 'wagonNumber wagonType status capacity currentLocation')
      .populate('route', 'source destination estimatedTime status')
      .sort({ createdAt: -1 });
    sendSuccess(res, { rakes, total: rakes.length });
  } catch (e) {
    next(e);
  }
};

/**
 * @openapi
 * /api/rakes/{rakeId}/assign-wagons:
 *   post:
 *     tags:
 *       - Rake Management
 *     summary: Assign wagons to a rake
 *     description: Assigns available wagons to a rake atomically with compatibility and concurrency checks
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: rakeId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [wagonIds]
 *             properties:
 *               wagonIds:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Wagons assigned
 *       400:
 *         description: Validation failed, incompatible wagons, or wagons not available
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Rake not found
 *       409:
 *         description: Concurrent allocation conflict
 *       503:
 *         description: Transaction topology unsupported
 *       500:
 *         description: Internal server error
 */
export const assignWagonsToRake = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let wagonCount = 0;

    await session.withTransaction(async () => {
      const rakeId = req.params.rakeId || req.body.rakeId;
      const { wagonIds } = req.body;

      if (!Array.isArray(wagonIds) || wagonIds.length === 0) {
        const err: any = new Error('wagonIds must be a non-empty array');
        err.statusCode = 400;
        throw err;
      }

      // Check for duplicate wagon IDs in input
      const rawWagonIds: string[] = wagonIds.map((id: any) => id.toString());
      const uniqueWagonIds = Array.from(new Set(rawWagonIds));
      if (uniqueWagonIds.length !== rawWagonIds.length) {
        const err: any = new Error('Duplicate wagon IDs specified in allocation request');
        err.statusCode = 400;
        throw err;
      }

      const rake = await Rake.findById(rakeId).session(session);
      if (!rake) {
        const err: any = new Error('Rake not found');
        err.statusCode = 404;
        throw err;
      }

      // Invariant: Rake must be idle or active to receive wagons (cannot modify while en-route or maintenance)
      if (['en-route', 'maintenance'].includes(rake.status)) {
        const err: any = new Error(`Cannot assign wagons to rake with status "${rake.status}"`);
        err.statusCode = 400;
        throw err;
      }

      // Verify none of the wagons are already in this rake
      const existingRakeWagonIds = (rake.wagons || []).map((id: any) => id.toString());
      for (const wId of uniqueWagonIds) {
        if (existingRakeWagonIds.includes(wId)) {
          const err: any = new Error(`Wagon ${wId} is already assigned to this rake`);
          err.statusCode = 400;
          throw err;
        }
      }

      const wagons = await Wagon.find({
        _id: { $in: uniqueWagonIds },
        status: 'available',
      }).session(session);

      if (wagons.length !== uniqueWagonIds.length) {
        const err: any = new Error('Some wagons are not available');
        err.statusCode = 400;
        throw err;
      }

      // Rolling stock compatibility check
      const newWagonTypes = wagons.map((w) => w.wagonType as WagonType);
      let allWagonTypes = newWagonTypes;

      if (existingRakeWagonIds.length > 0) {
        const existingWagons = await Wagon.find({
          _id: { $in: existingRakeWagonIds },
        }).session(session);
        allWagonTypes = [
          ...existingWagons.map((w) => w.wagonType as WagonType),
          ...newWagonTypes,
        ];
      }

      const compatibility = areWagonsCompatible(allWagonTypes);
      if (!compatibility.compatible) {
        const err: any = new Error(compatibility.reason);
        err.statusCode = 400;
        throw err;
      }

      // Atomic conditional update ensuring wagon status and availability invariants hold
      const updateResult = await Wagon.updateMany(
        {
          _id: { $in: uniqueWagonIds },
          status: 'available',
          $or: [{ assignedRake: { $exists: false } }, { assignedRake: null }],
        },
        {
          $set: { status: 'assigned', assignedRake: rake._id },
          $push: {
            locationHistory: {
              location: rake.currentLocation || 'Depot',
              timestamp: new Date(),
              operator: (req as any).user?.email || 'operator',
            },
          },
        },
        { session }
      );

      if (updateResult.modifiedCount !== uniqueWagonIds.length) {
        const err: any = new Error(
          `Concurrent allocation conflict: only ${updateResult.modifiedCount} of ${uniqueWagonIds.length} wagons could be locked in 'available' status`
        );
        err.statusCode = 409;
        throw err;
      }

      rake.wagons = [...rake.wagons, ...uniqueWagonIds as any];
      rake.totalCapacity = wagons.reduce((s, w) => s + w.capacity, rake.totalCapacity);
      rake.status = 'active';
      await rake.save({ session });

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
            action: 'UPDATE',
            resource: 'Rake',
            resourceId: rake._id.toString(),
            userId: (req as any).user?.id,
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            ipAddress: req.ip,
            userAgent: req.headers?.['user-agent'] as string,
            endpoint: req.originalUrl,
            method: req.method,
            before: { wagonCount: rake.wagons.length - uniqueWagonIds.length },
            after: { wagonCount: rake.wagons.length, assignedWagons: uniqueWagonIds },
            changedFields: ['wagons', 'totalCapacity', 'status'],
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      wagonCount = wagons.length;
    });

    const updated = await Rake.findById(req.params.rakeId || req.body.rakeId).populate(
      'wagons',
      'wagonNumber wagonType status capacity'
    );
    sendSuccess(res, { rake: updated }, `${wagonCount} wagon(s) assigned`);
  } catch (e: any) {
    if (isTransactionUnsupportedError(e)) {
      logger.error('Failed to assign wagons: MongoDB deployment does not support transactions.');
      sendError(
        res,
        'Database deployment does not support multi-document ACID transactions. Wagon assignment aborted to prevent partial fleet allocation.',
        503
      );
      return;
    }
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
 * /api/rakes/{rakeId}/release-wagons:
 *   post:
 *     tags:
 *       - Rake Management
 *     summary: Release wagons from a rake
 *     description: Uncouples wagons from a rake atomically and returns them to available status
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: rakeId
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
 *               wagonIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Subset of wagons to release. If omitted or empty, all wagons in rake are released.
 *     responses:
 *       200:
 *         description: Wagons released
 *       400:
 *         description: Validation failed or rake is en-route
 *       404:
 *         description: Rake not found
 *       503:
 *         description: Transaction topology unsupported
 *       500:
 *         description: Internal server error
 */
export const releaseWagonsFromRake = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let releasedCount = 0;

    await session.withTransaction(async () => {
      const rakeId = req.params.rakeId;
      const rake = await Rake.findById(rakeId).session(session);
      if (!rake) {
        const err: any = new Error('Rake not found');
        err.statusCode = 404;
        throw err;
      }

      if (rake.status === 'en-route') {
        const err: any = new Error('Cannot release wagons from an en-route rake');
        err.statusCode = 400;
        throw err;
      }

      const existingWagonIds = (rake.wagons || []).map((id: any) => id.toString());
      let wagonsToRelease: string[] = [];

      if (req.body?.wagonIds && Array.isArray(req.body.wagonIds) && req.body.wagonIds.length > 0) {
        const requestedIds: string[] = req.body.wagonIds.map((id: any) => id.toString());
        // Verify all requested wagons belong to this rake
        for (const wId of requestedIds) {
          if (!existingWagonIds.includes(wId)) {
            const err: any = new Error(`Wagon ${wId} is not assigned to this rake`);
            err.statusCode = 400;
            throw err;
          }
        }
        wagonsToRelease = requestedIds;
      } else {
        wagonsToRelease = existingWagonIds;
      }

      if (wagonsToRelease.length === 0) {
        return;
      }

      const wagons = await Wagon.find({ _id: { $in: wagonsToRelease } }).session(session);
      const releasedCapacity = wagons.reduce((s, w) => s + (w.capacity || 0), 0);

      // Atomic release: status -> available, assignedRake -> unset
      await Wagon.updateMany(
        { _id: { $in: wagonsToRelease } },
        {
          $set: { status: 'available' },
          $unset: { assignedRake: 1 },
          $push: {
            locationHistory: {
              location: rake.currentLocation || 'Depot',
              timestamp: new Date(),
              operator: (req as any).user?.email || 'operator',
            },
          },
        },
        { session }
      );

      // Update rake
      const remainingWagonIds = existingWagonIds.filter((id) => !wagonsToRelease.includes(id));
      rake.wagons = remainingWagonIds as any;
      rake.totalCapacity = Math.max(0, rake.totalCapacity - releasedCapacity);
      if (rake.wagons.length === 0) {
        rake.status = 'idle';
      }
      await rake.save({ session });

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
            action: 'UPDATE',
            resource: 'Rake',
            resourceId: rake._id.toString(),
            userId: (req as any).user?.id,
            userRole: (req as any).user?.role,
            userEmail: (req as any).user?.email,
            ipAddress: req.ip,
            userAgent: req.headers?.['user-agent'] as string,
            endpoint: req.originalUrl,
            method: req.method,
            before: { wagonCount: existingWagonIds.length },
            after: { wagonCount: remainingWagonIds.length, releasedWagons: wagonsToRelease },
            changedFields: ['wagons', 'totalCapacity', 'status'],
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      releasedCount = wagonsToRelease.length;
    });

    const updated = await Rake.findById(req.params.rakeId).populate(
      'wagons',
      'wagonNumber wagonType status capacity'
    );
    sendSuccess(res, { rake: updated, releasedCount }, `${releasedCount} wagon(s) released successfully`);
  } catch (e: any) {
    if (isTransactionUnsupportedError(e)) {
      logger.error('Failed to release wagons: MongoDB deployment does not support transactions.');
      sendError(
        res,
        'Database deployment does not support multi-document ACID transactions. Wagon release aborted to prevent contradictory fleet state.',
        503
      );
      return;
    }
    if (e.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
};
