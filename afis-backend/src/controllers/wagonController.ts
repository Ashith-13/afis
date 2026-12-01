import { Request, Response, NextFunction } from 'express';
import { validationResult } from 'express-validator';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Wagon, { WagonType, WagonStatus } from '../models/Wagon';
import Rake from '../models/Rake';
import Station from '../models/Station';
import Alert from '../models/Alert';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { emitWagonLocationUpdate } from '../websocket/socketServer';
import logger from '../utils/logger';
import {
  isValidWagonTransition,
  VALID_WAGON_TRANSITIONS,
  containsCsvFormulaInjection,
  isTransactionUnsupportedError,
} from '../services/fleetCompatibilityService';

function escapeRegex(text: string): string {
  return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
}

/**
 * @openapi
 * /api/wagons:
 *   get:
 *     tags:
 *       - Wagons
 *     summary: Get all wagons with optional filtering
 *     description: Retrieve paginated list of wagons with station-level location tracking and operational status
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *       - $ref: '#/components/parameters/status'
 *       - name: location
 *         in: query
 *         schema:
 *           type: string
 *         description: Filter by current location (case-insensitive)
 *     responses:
 *       200:
 *         description: Wagons retrieved with station-level tracking data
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
 *                         wagons:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/Wagon'
 *                         summary:
 *                           type: object
 *                           properties:
 *                             total:
 *                               type: integer
 *                             available:
 *                               type: integer
 *                             assigned:
 *                               type: integer
 *                             maintenance:
 *                               type: integer
 *                             inTransit:
 *                               type: integer
 *                             liveTrackingOn:
 *                               type: integer
 *                         dataSource:
 *                           type: string
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const getAllWagons = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query: Record<string, unknown> = {};
    if (req.query.status) query.status = req.query.status;
    if (req.query.location) query.currentLocation = new RegExp(req.query.location as string, 'i');

    const wagons = await Wagon.find(query)
      .populate('assignedRake', 'rakeNumber status')
      .sort({ wagonNumber: 1 });

    const [total, available, assigned, maintenance] = await Promise.all([
      Wagon.countDocuments(),
      Wagon.countDocuments({ status: 'available' }),
      Wagon.countDocuments({ status: 'assigned' }),
      Wagon.countDocuments({ status: 'maintenance' }),
    ]);

    const formattedWagons = wagons.map((w) => ({
      ...w.toObject(),
      liveTracking: null,
    }));

    sendSuccess(res, {
      wagons: formattedWagons,
      summary: {
        total,
        available,
        assigned,
        maintenance,
        inTransit: total - available - assigned - maintenance,
        liveTrackingOn: 0,
      },
      dataSource: 'MongoDB',
    });
  } catch (e) { next(e); }
};

/**
 * @openapi
 * /api/wagons:
 *   post:
 *     tags:
 *       - Wagons
 *     summary: Create a new wagon
 *     description: Add a new wagon to the fleet (Operator/Admin only)
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateWagonRequest'
 *     responses:
 *       201:
 *         description: Wagon created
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
 *                         wagon:
 *                           $ref: '#/components/schemas/Wagon'
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Operator/Admin required
 *       500:
 *         description: Internal server error
 */
export const createWagon = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) { sendError(res, 'Validation failed', 400, errors.array()); return; }

    const session = await mongoose.startSession();
    try {
      let createdWagon: any = null;
      await session.withTransaction(async () => {
        const created = await Wagon.create([req.body], { session });
        const wagon = Array.isArray(created) ? created[0] : created;

        await AuditLog.create(
          [
            {
              correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
              action: 'CREATE',
              resource: 'Wagon',
              resourceId: wagon._id.toString(),
              userId: req.user?.id,
              userRole: req.user?.role,
              userEmail: req.user?.email,
              ipAddress: req.ip,
              userAgent: req.headers?.['user-agent'] as string,
              endpoint: req.originalUrl,
              method: req.method,
              businessContext: {
                wagonId: wagon._id.toString(),
                station: wagon.currentLocation,
              },
              after: {
                wagonNumber: wagon.wagonNumber,
                wagonType: wagon.wagonType,
                capacity: wagon.capacity,
                currentLocation: wagon.currentLocation,
                status: wagon.status,
              },
              retentionCategory: 'standard',
            },
          ],
          { session }
        );

        createdWagon = wagon;
      });

      sendSuccess(res, { wagon: createdWagon }, 'Wagon created', 201);
    } finally {
      await session.endSession();
    }
  } catch (e) { next(e); }
};

/**
 * @openapi
 * /api/wagons/{id}/location:
 *   put:
 *     tags:
 *       - Wagons
 *     summary: Update wagon location
 *     description: Update wagon's current location and optionally status, emits real-time event
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UpdateWagonLocationRequest'
 *     responses:
 *       200:
 *         description: Location updated with station-level tracking event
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
 *                         wagon:
 *                           $ref: '#/components/schemas/Wagon'
 *                         liveTracking:
 *                           type: object
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Wagon not found
 *       500:
 *         description: Internal server error
 */
export const updateWagonLocation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) { sendError(res, 'Validation failed', 400, errors.array()); return; }

    const session = await mongoose.startSession();
    let wagon: any = null;
    try {
      await session.withTransaction(async () => {
        const findQuery = Wagon.findById(req.params.id);
        const doc = typeof (findQuery as any)?.session === 'function'
          ? await (findQuery as any).session(session)
          : await findQuery;
        if (!doc) {
          const err: any = new Error('Wagon not found');
          err.statusCode = 404;
          throw err;
        }
        wagon = doc;

        const oldLocation = wagon.currentLocation;
        const oldStatus = wagon.status as WagonStatus;

        if (req.body.status) {
          const newStatus = req.body.status as WagonStatus;
          if (!VALID_STATUSES.includes(newStatus)) {
            const err: any = new Error(
              `Invalid status: "${req.body.status}". Allowed statuses: ${VALID_STATUSES.join(', ')}`
            );
            err.statusCode = 400;
            throw err;
          }
          if (!isValidWagonTransition(oldStatus, newStatus)) {
            const permitted = VALID_WAGON_TRANSITIONS[oldStatus].filter((s) => s !== oldStatus);
            const err: any = new Error(
              `Invalid status transition from "${oldStatus}" to "${newStatus}". Permitted transitions: ${permitted.join(', ')}`
            );
            err.statusCode = 400;
            throw err;
          }

          // Invariant: If transitioning to available or maintenance, release from assigned rake if any
          if ((newStatus === 'available' || newStatus === 'maintenance') && wagon.assignedRake) {
            const oldRake = await Rake.findById(wagon.assignedRake).session(session);
            if (oldRake) {
              oldRake.wagons = (oldRake.wagons || []).filter(
                (wId: any) => wId.toString() !== wagon._id.toString()
              );
              oldRake.totalCapacity = Math.max(0, oldRake.totalCapacity - (wagon.capacity || 0));
              if (oldRake.wagons.length === 0 && oldRake.status !== 'maintenance') {
                oldRake.status = 'idle';
              }
              await oldRake.save({ session });
            }
            wagon.assignedRake = undefined;
          }

          wagon.status = newStatus;
        }

        const operatorName = (req as any).user?.username || (req as any).user?.id || req.body.operator;
        wagon.locationHistory.push({
          location: wagon.currentLocation,
          timestamp: new Date(),
          operator: operatorName,
        });
        wagon.currentLocation = req.body.location;
        wagon.currentStation = req.body.location;
        await wagon.save({ session });

        await AuditLog.create(
          [
            {
              correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
              action: 'UPDATE',
              resource: 'Wagon',
              resourceId: wagon._id.toString(),
              userId: req.user?.id,
              userRole: req.user?.role,
              userEmail: req.user?.email,
              ipAddress: req.ip,
              userAgent: req.headers?.['user-agent'] as string,
              endpoint: req.originalUrl,
              method: req.method,
              businessContext: {
                wagonId: wagon._id.toString(),
                station: wagon.currentLocation,
              },
              before: { location: oldLocation, status: oldStatus },
              after: { location: wagon.currentLocation, status: wagon.status },
              changedFields: ['currentLocation', 'currentStation', ...(oldStatus !== wagon.status ? ['status'] : [])],
              retentionCategory: 'standard',
            },
          ],
          { session }
        );

        if (req.body.status === 'maintenance') {
          await Alert.create(
            [
              {
                message: `Wagon ${wagon.wagonNumber} moved to maintenance at ${req.body.location}`,
                severity: 'warning',
                category: 'maintenance',
                relatedEntity: 'Wagon',
                relatedEntityId: wagon._id,
              },
            ],
            { session }
          );
        }
      });
    } catch (txErr: any) {
      if (isTransactionUnsupportedError(txErr)) {
        logger.error('Failed to update wagon: MongoDB deployment does not support transactions.');
        sendError(
          res,
          'Database deployment does not support multi-document ACID transactions. Wagon update aborted to prevent inconsistent fleet state.',
          503
        );
        return;
      }
      if (txErr.statusCode === 404) {
        sendError(res, 'Wagon not found', 404);
        return;
      }
      if (txErr.statusCode === 400) {
        sendError(res, txErr.message, 400);
        return;
      }
      throw txErr;
    } finally {
      await session.endSession();
    }

    // Resolve genuine station GeoJSON coordinates if station exists
    const stationQuery = req.body.location ? String(req.body.location).trim() : '';
    let lat: number | null = null;
    let lon: number | null = null;
    let source: string = 'operator-entered';

    if (stationQuery) {
      const stationDoc = await Station.findOne({
        $or: [
          { code: stationQuery.toUpperCase() },
          { name: new RegExp(`^${escapeRegex(stationQuery)}$`, 'i') },
          { aliases: new RegExp(`^${escapeRegex(stationQuery)}$`, 'i') },
        ],
      });

      if (
        stationDoc &&
        stationDoc.location &&
        Array.isArray(stationDoc.location.coordinates) &&
        stationDoc.location.coordinates.length >= 2
      ) {
        const [stationLon, stationLat] = stationDoc.location.coordinates;
        if (Number.isFinite(stationLat) && Number.isFinite(stationLon)) {
          lat = stationLat;
          lon = stationLon;
          source = 'station-coordinates';
        }
      }
    }

    const liveTracking = null;

    // Emit truthful real-time wagon location update without fabricated telemetry
    emitWagonLocationUpdate({
      wagonId: wagon._id.toString(),
      wagonNumber: wagon.wagonNumber,
      location: {
        lat,
        lon,
        station: wagon.currentLocation,
        source,
      },
      speed: null,
      heading: null,
      timestamp: new Date(),
    });

    sendSuccess(res, { wagon, liveTracking }, 'Location updated');
  } catch (e) { next(e); }
};

interface CsvRowError {
  row: number;
  field: string;
  message: string;
}

const VALID_WAGON_TYPES: WagonType[] = [
  'BOXN', 'BCNA', 'BFNSM', 'BTPN', 'BOBR', 'BOST', 'BCN', 'BFKN',
  'boxcar', 'flatcar', 'tanker', 'hopper', 'gondola'
];

const VALID_STATUSES: WagonStatus[] = ['available', 'assigned', 'maintenance', 'in-transit'];

/**
 * @openapi
 * /api/wagons/import:
 *   post:
 *     tags:
 *       - Wagons
 *     summary: Import wagons via CSV with validation and dry-run mode
 *     description: Batch imports wagons into the fleet with validation, location history initialization, and audit logging.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: dryRun
 *         in: query
 *         schema:
 *           type: boolean
 *         description: If true, validates CSV without persisting changes
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [csvContent]
 *             properties:
 *               csvContent:
 *                 type: string
 *                 description: Raw CSV text
 *               dryRun:
 *                 type: boolean
 *                 description: Validation only flag
 *     responses:
 *       200:
 *         description: Dry-run validation result
 *       201:
 *         description: Wagons successfully imported
 *       400:
 *         description: Validation failed or malformed CSV
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden (operator/admin required)
 *       500:
 *         description: Server error
 */
export const importWagons = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const csvContent: string | undefined = req.body?.csvContent || (typeof req.body === 'string' ? req.body : undefined);
    const dryRun = Boolean(req.body?.dryRun ?? (req.query?.dryRun === 'true'));

    if (!csvContent || typeof csvContent !== 'string' || csvContent.trim().length === 0) {
      sendError(res, 'CSV content is required (field: csvContent)', 400);
      return;
    }

    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length < 2) {
      sendError(res, 'CSV must contain a header row and at least one data row', 400);
      return;
    }

    // Parse header row
    const rawHeaders = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/[\s_-]/g, ''));
    const headerIndices: Record<string, number> = {};
    for (let i = 0; i < rawHeaders.length; i++) {
      headerIndices[rawHeaders[i]] = i;
    }

    if (headerIndices['wagonnumber'] === undefined || headerIndices['currentlocation'] === undefined) {
      sendError(res, 'CSV header must include at least "wagonNumber" and "currentLocation"', 400);
      return;
    }

    const errors: CsvRowError[] = [];
    const parsedRows: Array<{
      wagonNumber: string;
      wagonType: WagonType;
      capacity: number;
      currentLocation: string;
      status: WagonStatus;
      nextMaintenanceDue?: Date;
    }> = [];

    const seenWagonNumbers = new Set<string>();

    for (let lineIdx = 1; lineIdx < lines.length; lineIdx++) {
      const rowNum = lineIdx + 1;
      const parts = lines[lineIdx].split(',').map((p) => p.trim());

      // Validate against CSV formula injection across all columns
      let formulaDetected = false;
      for (const [header, idx] of Object.entries(headerIndices)) {
        const val = parts[idx];
        if (val && containsCsvFormulaInjection(val)) {
          // Allow valid signed numbers in capacity to be caught by capacity bounds parser
          if (header === 'capacity' && /^-?\d+(\.\d+)?$/.test(val.trim())) {
            // let capacity parser report invalid capacity
          } else {
            errors.push({
              row: rowNum,
              field: header,
              message: `Potential CSV formula injection detected in field "${header}": value starts with formula trigger character ('=', '+', '-', '@')`,
            });
            formulaDetected = true;
          }
        }
      }
      if (formulaDetected) {
        continue;
      }

      const rawNumber = parts[headerIndices['wagonnumber']];
      if (!rawNumber) {
        errors.push({ row: rowNum, field: 'wagonNumber', message: 'wagonNumber is required' });
        continue;
      }

      const wagonNumber = rawNumber.toUpperCase();
      if (seenWagonNumbers.has(wagonNumber)) {
        errors.push({ row: rowNum, field: 'wagonNumber', message: `Duplicate wagonNumber in CSV: ${wagonNumber}` });
        continue;
      }
      seenWagonNumbers.add(wagonNumber);

      // wagonType
      let wagonType: WagonType = 'BOXN';
      if (headerIndices['wagontype'] !== undefined && parts[headerIndices['wagontype']]) {
        const rawType = parts[headerIndices['wagontype']];
        const matched = VALID_WAGON_TYPES.find((t) => t.toUpperCase() === rawType.toUpperCase());
        if (!matched) {
          errors.push({
            row: rowNum,
            field: 'wagonType',
            message: `Invalid wagonType: "${rawType}". Allowed types: ${VALID_WAGON_TYPES.join(', ')}`,
          });
          continue;
        }
        wagonType = matched;
      }

      // capacity
      let capacity = 58;
      if (headerIndices['capacity'] !== undefined && parts[headerIndices['capacity']]) {
        const rawCap = parts[headerIndices['capacity']];
        const num = Number(rawCap);
        if (!Number.isFinite(num) || num <= 0 || num > 200) {
          errors.push({ row: rowNum, field: 'capacity', message: `Invalid capacity: "${rawCap}". Must be between 1 and 200 MT` });
          continue;
        }
        capacity = Math.round(num);
      }

      // currentLocation
      const rawLocation = parts[headerIndices['currentlocation']];
      if (!rawLocation) {
        errors.push({ row: rowNum, field: 'currentLocation', message: 'currentLocation is required' });
        continue;
      }
      const currentLocation = rawLocation;

      // status
      let status: WagonStatus = 'available';
      if (headerIndices['status'] !== undefined && parts[headerIndices['status']]) {
        const rawStatus = parts[headerIndices['status']].toLowerCase();
        if (!VALID_STATUSES.includes(rawStatus as WagonStatus)) {
          errors.push({
            row: rowNum,
            field: 'status',
            message: `Invalid status: "${parts[headerIndices['status']]}". Allowed: ${VALID_STATUSES.join(', ')}`,
          });
          continue;
        }
        if (rawStatus === 'assigned') {
          errors.push({
            row: rowNum,
            field: 'status',
            message: 'Wagon cannot be imported with status "assigned" without an active rake assignment. Initial status must be "available" or "maintenance".',
          });
          continue;
        }
        status = rawStatus as WagonStatus;
      }

      // nextMaintenanceDue
      let nextMaintenanceDue: Date | undefined = undefined;
      if (headerIndices['nextmaintenancedue'] !== undefined && parts[headerIndices['nextmaintenancedue']]) {
        const rawDate = parts[headerIndices['nextmaintenancedue']];
        const parsed = new Date(rawDate);
        if (isNaN(parsed.getTime())) {
          errors.push({ row: rowNum, field: 'nextMaintenanceDue', message: `Invalid date format: "${rawDate}"` });
          continue;
        }
        nextMaintenanceDue = parsed;
      }

      parsedRows.push({
        wagonNumber,
        wagonType,
        capacity,
        currentLocation,
        status,
        nextMaintenanceDue,
      });
    }

    // Check for existing wagons in database
    if (parsedRows.length > 0) {
      const numbersToCheck = parsedRows.map((r) => r.wagonNumber);
      const existing = await Wagon.find({ wagonNumber: { $in: numbersToCheck } }).select('wagonNumber');
      const existingSet = new Set(existing.map((w) => w.wagonNumber.toUpperCase()));

      if (existingSet.size > 0) {
        for (let i = 0; i < parsedRows.length; i++) {
          if (existingSet.has(parsedRows[i].wagonNumber)) {
            errors.push({
              row: i + 2,
              field: 'wagonNumber',
              message: `Wagon ${parsedRows[i].wagonNumber} already exists in database`,
            });
          }
        }
      }
    }

    if (dryRun) {
      sendSuccess(
        res,
        {
          dryRun: true,
          totalRows: lines.length - 1,
          validCount: errors.length === 0 ? parsedRows.length : parsedRows.length - errors.length,
          invalidCount: errors.length,
          errors,
          preview: parsedRows.slice(0, 5),
        },
        errors.length === 0 ? 'CSV validation passed (dry-run mode)' : 'CSV validation reported errors (dry-run mode)'
      );
      return;
    }

    // If actual import and errors exist, fail fast
    if (errors.length > 0) {
      sendError(res, `CSV import validation failed with ${errors.length} error(s)`, 400, errors);
      return;
    }

    // Persist with transaction
    const operatorId = (req as any).user?.id || (req as any).user?._id;
    const operatorEmail = (req as any).user?.email || 'operator';
    const operatorRole = (req as any).user?.role || 'operator';

    const session = await mongoose.startSession();
    try {
      let createdWagons: any[] = [];
      await session.withTransaction(async () => {
        const docsToInsert = parsedRows.map((row) => ({
          ...row,
          currentStation: row.currentLocation,
          locationHistory: [
            {
              location: row.currentLocation,
              timestamp: new Date(),
              operator: operatorEmail,
            },
          ],
        }));

        createdWagons = await Wagon.insertMany(docsToInsert, { session });

        await AuditLog.create(
          [
            {
              correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
              action: 'IMPORT',
              resource: 'Wagon',
              userId: operatorId,
              userRole: operatorRole,
              userEmail: operatorEmail,
              ipAddress: req.ip,
              userAgent: req.headers?.['user-agent'] as string,
              endpoint: req.originalUrl,
              method: req.method,
              after: { importedCount: createdWagons.length, wagonNumbers: parsedRows.map((r) => r.wagonNumber) },
              retentionCategory: 'standard',
            },
          ],
          { session }
        );
      });

      logger.info(`Successfully imported ${createdWagons.length} wagons via CSV [operator=${operatorEmail}]`);
      sendSuccess(
        res,
        {
          count: createdWagons.length,
          wagons: createdWagons,
        },
        `Successfully imported ${createdWagons.length} wagons into fleet`,
        201
      );
    } finally {
      await session.endSession();
    }
  } catch (err: any) {
    if (isTransactionUnsupportedError(err)) {
      logger.error('Failed to import wagons: MongoDB deployment does not support transactions.');
      sendError(
        res,
        'Database deployment does not support multi-document ACID transactions. CSV import aborted to ensure all-or-nothing atomicity.',
        503
      );
      return;
    }
    next(err);
  }
};