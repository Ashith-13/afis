import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import Alert from '../models/Alert';
import AuditLog from '../models/AuditLog';
import User from '../models/User';
import Station from '../models/Station';
import { dijkstra } from '../services/routeOptimizationService';
import { predictDemand, getTopDemandStations } from '../services/demandPredictionService';
import { DelayPredictionService } from '../services/delayPredictionService';
import { CongestionForecastService } from '../services/congestionForecastService';
import { WagonDemandForecastService } from '../services/wagonDemandForecastService';
import { mlClient } from '../services/mlClient';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { bookingScopeFilter } from '../utils/companyAccess';
import logger from '../utils/logger';

type UserRole = 'industry' | 'operator' | 'admin';

export interface AIRecommendation {
  id: string;
  type: string;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  action: string;
  estimatedImpact: string;
  data: unknown;
}

/**
 * @openapi
 * /api/ai/recommendations:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get AI-powered operational recommendations
 *     description: Returns contextual recommendations based on live system state (delays, backlogs, demand, wagon availability, maintenance)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: AI recommendations retrieved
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
 *                         recommendations:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               id:
 *                                 type: string
 *                               type:
 *                                 type: string
 *                               title:
 *                                 type: string
 *                               description:
 *                                 type: string
 *                               priority:
 *                                 type: string
 *                                 enum: [low, medium, high, critical]
 *                               action:
 *                                 type: string
 *                               estimatedImpact:
 *                                 type: string
 *                               data:
 *                                 type: object
 *                               explanation:
 *                                 type: string
 *                               context:
 *                                 type: string
 *                         total:
 *                           type: integer
 *                         generatedAt:
 *                           type: string
 *                           format: date-time
 *                         dataSource:
 *                           type: string
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const getAIRecommendations = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const recs: AIRecommendation[] = [];

    // 1. Route delays
    const delayedRoutes = await Route.find({ delayMinutes: { $gt: 20 } }).limit(3);
    for (const r of delayedRoutes) {
      const reopt = dijkstra(r.source, r.destination);
      recs.push({
        id:              `REC-RT-${r._id}`,
        type:            'route_optimization',
        title:           `Optimize: ${r.source} → ${r.destination}`,
        description:     `Route has a real ${r.delayMinutes}-minute delay recorded in the system.`,
        priority:        r.delayMinutes > 60 ? 'critical' : 'high',
        action:          'REROUTE',
        estimatedImpact: `Save ~${Math.round(r.delayMinutes * 0.7)} minutes`,
        data:            { routeId: r._id, currentDelay: r.delayMinutes, suggestedPath: reopt.path },
      });
    }

    // 2. Pending approval backlog
    const pendingCount = await FreightRequest.countDocuments({ status: 'pending' });
    if (pendingCount > 3) {
      recs.push({
        id:              `REC-AP-${Date.now()}`,
        type:            'approval_backlog',
        title:           `${pendingCount} Requests Awaiting Approval`,
        description:     `${pendingCount} freight requests submitted by industry users are waiting for operator approval.`,
        priority:        pendingCount > 10 ? 'critical' : pendingCount > 5 ? 'high' : 'medium',
        action:          'BATCH_APPROVE',
        estimatedImpact: `Unblock ${pendingCount} industry users`,
        data:            { pendingCount },
      });
    }

    // 3. Demand surge from real bookings
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const topStations = await FreightRequest.aggregate([
      { $match: { createdAt: { $gte: thirtyDaysAgo } } },
      { $group: { _id: '$sourceStation', totalQty: { $sum: '$quantity' }, count: { $sum: 1 } } },
      { $sort: { totalQty: -1 } },
      { $limit: 3 },
    ]);
    for (const s of topStations) {
      if (s.count >= 2) {
        const preds    = await predictDemand(s._id, 'Coal', 1);
        const predicted = preds[0]?.predictedDemand || 0;
        recs.push({
          id:              `REC-DM-${s._id}`,
          type:            'demand_surge',
          title:           `High Activity at ${s._id}`,
          description:     `${s.count} bookings (${s.totalQty.toLocaleString()} tonnes) from ${s._id} in last 30 days. Predicted: ${predicted.toLocaleString()}T`,
          priority:        s.count > 5 ? 'high' : 'medium',
          action:          'PRE_POSITION_RAKES',
          estimatedImpact: 'Prevent delays',
          data:            { station: s._id, bookings: s.count, totalQuantity: s.totalQty, predicted },
        });
      }
    }

    // 4. Wagon shortage
    const availableWagons = await Wagon.countDocuments({ status: 'available' });
    const totalWagons     = await Wagon.countDocuments();
    if (totalWagons > 0 && availableWagons < Math.ceil(totalWagons * 0.2)) {
      recs.push({
        id:              `REC-WG-${Date.now()}`,
        type:            'wagon_reallocation',
        title:           `Only ${availableWagons}/${totalWagons} Wagons Available`,
        description:     `Wagon availability is critically low. ${totalWagons - availableWagons} wagons are assigned or under maintenance.`,
        priority:        availableWagons === 0 ? 'critical' : 'high',
        action:          'REALLOCATE_WAGONS',
        estimatedImpact: 'Prevent booking rejections',
        data:            { availableWagons, totalWagons },
      });
    }

    // 5. Maintenance due
    const maintenanceDue = await Wagon.find({
      nextMaintenanceDue: { $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
      status: { $ne: 'maintenance' },
    }).limit(5);
    if (maintenanceDue.length > 0) {
      recs.push({
        id:              `REC-MT-${Date.now()}`,
        type:            'maintenance_alert',
        title:           `${maintenanceDue.length} Wagon(s) Due for Maintenance`,
        description:     `Wagons due within 7 days: ${maintenanceDue.map(w => w.wagonNumber).join(', ')}.`,
        priority:        'medium',
        action:          'SCHEDULE_MAINTENANCE',
        estimatedImpact: 'Prevent mid-route failures',
        data:            { wagons: maintenanceDue.map(w => ({ id: w._id, number: w.wagonNumber, due: w.nextMaintenanceDue })) },
      });
    }

    const ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    recs.sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);

    sendSuccess(res, {
      recommendations: recs,
      total:           recs.length,
      generatedAt:     new Date().toISOString(),
      dataSource:      'Live MongoDB',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @openapi
 * /api/ai/execute:
 *   post:
 *     tags:
 *       - AI & ML
 *     summary: Execute an AI recommendation action
 *     description: Executes automated actions like batch approval, rerouting, maintenance scheduling, etc.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [BATCH_APPROVE, SCHEDULE_MAINTENANCE, REROUTE, REALLOCATE_WAGONS, PRE_POSITION_RAKES, CHECK_ALERTS]
 *               recommendationId:
 *                 type: string
 *               params:
 *                 type: object
 *     responses:
 *       200:
 *         description: AI action executed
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
 *                         executedAction:
 *                           type: string
 *                         recommendationId:
 *                           type: string
 *                         result:
 *                           type: object
 *                         executedAt:
 *                           type: string
 *                           format: date-time
 *                         executedBy:
 *                           type: string
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const executeAIAction = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { action, recommendationId, params } = req.body;
    if (!action) { sendError(res, 'Action required', 400); return; }

    const session = await mongoose.startSession();
    let result: unknown;
    try {
      await session.withTransaction(async () => {
        if (action === 'BATCH_APPROVE') {
          const updated = await FreightRequest.updateMany(
            { status: 'pending' },
            {
              status: 'approved',
              operatorNotes: 'Auto-approved by AI',
              $push: { trackingEvents: { event: 'Auto-approved by AI', timestamp: new Date() } },
            },
            { session }
          );
          result = { modifiedCount: updated.modifiedCount };

        } else if (action === 'SCHEDULE_MAINTENANCE') {
          const wagonIds = params?.wagons?.map((w: any) => w.id) || [];
          const updated  = await Wagon.updateMany({ _id: { $in: wagonIds } }, { status: 'maintenance' }, { session });
          await Alert.create(
            [
              {
                message:  `AI scheduled maintenance for ${updated.modifiedCount} wagon(s)`,
                severity: 'info',
                category: 'maintenance',
              },
            ],
            { session }
          );
          result = { scheduledCount: updated.modifiedCount };

        } else if (action === 'REROUTE') {
          if (params?.routeId) {
            await Route.findByIdAndUpdate(params.routeId, { delayMinutes: 0, trafficFactor: 1.0 }, { session });
          }
          result = { rerouteApplied: true };

        } else if (action === 'REALLOCATE_WAGONS') {
          const updated = await Wagon.updateMany(
            { status: 'maintenance' },
            { status: 'available' },
            { session }
          );
          result = { reallocatedCount: updated.modifiedCount };

        } else if (action === 'PRE_POSITION_RAKES') {
          // Extract station from description or data
          const station = (params?.description as string)?.match(/at (\w+)/i)?.[1]
            || (params as any)?.station
            || 'network';
          await Alert.create(
            [
              {
                message:  `AI pre-positioning rakes at ${station} due to predicted demand surge`,
                severity: 'info',
                category: 'demand',
              },
            ],
            { session }
          );
          result = { prePositioned: true, station };

        } else if (action === 'CHECK_ALERTS') {
          const available = await Wagon.countDocuments({ status: 'available' }).session(session);
          const total     = await Wagon.countDocuments().session(session);
          if (available < 3) {
            await Alert.create(
              [
                {
                  message:  `Critical shortage: only ${available} wagon(s) available out of ${total}.`,
                  severity: available === 0 ? 'critical' : 'warning',
                  category: 'wagon',
                },
              ],
              { session }
            );
          }
          result = { alertsChecked: true, availableWagons: available };

        } else {
          const err: any = new Error(`Unknown action: ${action}`);
          err.statusCode = 400;
          throw err;
        }

        await AuditLog.create(
          [
            {
              correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
              action: 'UPDATE',
              resource: 'AIAction',
              resourceId: recommendationId || action,
              userId: req.user?.id,
              userRole: req.user?.role,
              userEmail: req.user?.email,
              ipAddress: req.ip,
              userAgent: req.headers?.['user-agent'] as string,
              endpoint: req.originalUrl,
              method: req.method,
              after: {
                executedAction: action,
                recommendationId,
                result,
              },
              retentionCategory: 'standard',
            },
          ],
          { session }
        );
      });
    } catch (txErr: any) {
      if (txErr.statusCode === 400) {
        sendError(res, txErr.message, 400);
        return;
      }
      throw txErr;
    } finally {
      await session.endSession();
    }

    sendSuccess(res, {
      executedAction:  action,
      recommendationId,
      result,
      executedAt:      new Date().toISOString(),
      executedBy:      req.user?.id,
    }, `AI action '${action}' executed successfully`);

  } catch (error) {
    next(error);
  }
};

/**
 * @openapi
 * /api/ai/predict-delay:
 *   post:
 *     tags:
 *       - AI & ML
 *     summary: Predict delay for a freight route
 *     description: Returns delay prediction with confidence interval using trained ML model
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [sourceStation, destinationStation, commodityType, departureDate]
 *             properties:
 *               sourceStation:
 *                 type: string
 *               destinationStation:
 *                 type: string
 *               commodityType:
 *                 type: string
 *               departureDate:
 *                 type: string
 *                 format: date-time
 *               wagonType:
 *                 type: string
 *               priority:
 *                 type: string
 *     responses:
 *       200:
 *         description: Delay prediction retrieved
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
 *                         predictedDelayMinutes:
 *                           type: number
 *                         confidence:
 *                           type: number
 *                         delayCategory:
 *                           type: string
 *                         factors:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               factor:
 *                                 type: string
 *                               impact:
 *                                 type: number
 *                               description:
 *                                 type: string
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const predictDelay = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { sourceStation, destinationStation, commodityType, departureDate, wagonType, priority } = req.body;

    if (!sourceStation || !destinationStation || !commodityType || !departureDate) {
      sendError(res, 'Missing required fields: sourceStation, destinationStation, commodityType, departureDate', 400);
      return;
    }

    const result = await DelayPredictionService.predictDelay({
      sourceStation,
      destinationStation,
      commodityType,
      departureDate: new Date(departureDate),
      wagonType,
      priority,
    });

    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * @openapi
 * /api/ai/congestion-forecast/{station}:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get congestion forecast for a station
 *     description: Returns 24-hour congestion forecast using time-series model
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: station
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: hoursAhead
 *         in: query
 *         schema:
 *           type: integer
 *           default: 24
 *           minimum: 1
 *           maximum: 168
 *       - name: granularity
 *         in: query
 *         schema:
 *           type: string
 *           enum: [hourly, daily]
 *           default: hourly
 *     responses:
 *       200:
 *         description: Congestion forecast retrieved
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
 *                         station:
 *                           type: string
 *                         forecast:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               timestamp:
 *                                 type: string
 *                                 format: date-time
 *                               congestionLevel:
 *                                 type: number
 *                               confidence:
 *                                 type: number
 *                         generatedAt:
 *                           type: string
 *                           format: date-time
 *       400:
 *         description: Invalid parameters
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Station not found
 *       500:
 *         description: Internal server error
 */
export const getCongestionForecast = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { station } = req.params;
    const { hoursAhead, granularity } = req.query;

    if (!station) {
      sendError(res, 'Station parameter required', 400);
      return;
    }

    // 1. Gather station, inventory, in-transit requests and legacy forecast
    const [stationDoc, observedInventory, inTransitRequests, legacyResult] = await Promise.all([
      Station.findOne({
        $or: [{ code: station.toUpperCase() }, { name: new RegExp(`^${station}$`, 'i') }],
      }),
      Wagon.countDocuments({ currentLocation: { $regex: station, $options: 'i' } }),
      FreightRequest.find({
        destinationStation: { $regex: station, $options: 'i' },
        status: 'in-transit',
      }).select('_id quantity assignedRake estimatedDelivery'),
      CongestionForecastService.forecastCongestion({
        station,
        hoursAhead: hoursAhead ? parseInt(hoursAhead as string) : 24,
        granularity: (granularity as 'hourly' | 'daily') || 'hourly',
      }),
    ]);

    // 2. Determine inventory verification and observation provenance:
    // - Station must exist in infrastructure database for verified observation.
    // - Verified zero inventory (observedInventory === 0 at a known station) is preserved as a valid observation 0.
    // - Explicit query flags or unknown station mark inventory unavailable (undefined).
    const explicitInventoryMissing = req.query.inventoryMissing === 'true' || req.query.inventoryVerified === 'false';
    const isInventoryVerified = !explicitInventoryMissing && !!stationDoc;

    // Check observation staleness and preserve timestamp
    const isStaleFlag = req.query.isStale === 'true' || req.query.stale === 'true';
    let observationTimestamp = new Date().toISOString();
    let isStale = isStaleFlag;

    if (stationDoc?.updatedAt) {
      observationTimestamp = stationDoc.updatedAt.toISOString();
      const ageHours = (Date.now() - new Date(stationDoc.updatedAt).getTime()) / (1000 * 60 * 60);
      if (ageHours > 24) {
        isStale = true;
      }
    }

    // 3. Classify arrivals strictly based on provenance evidence:
    // - Verified timetable/schedule evidence: scheduled arrival (estimated_arrival from verified delivery)
    // - Genuine forecasting output: forecast arrival
    // - In-transit movement without verified schedule or genuine forecast: unknown/unavailable (unverified), NOT automatically forecast. Do not invent ETA values or arrival times!
    const scheduledArrivals = inTransitRequests.map((r) => {
      const hasVerifiedSchedule = !!(r.assignedRake && r.estimatedDelivery);
      const isGenuineForecast = (r as any).isForecast === true;

      let classification: 'scheduled' | 'forecast' | 'unverified';
      if (hasVerifiedSchedule) {
        classification = 'scheduled';
      } else if (isGenuineForecast) {
        classification = 'forecast';
      } else {
        classification = 'unverified';
      }

      return {
        id: r._id.toString(),
        wagon_count: Math.max(1, Math.ceil(r.quantity / 58)),
        origin_station: 'IN-TRANSIT',
        classification,
        is_forecast: classification === 'forecast',
        estimated_arrival: hasVerifiedSchedule ? r.estimatedDelivery?.toISOString() : undefined,
      };
    });

    // 4. Calculate deterministic congestion via ML client without silently omitting missing data
    let deterministicCongestion = null;
    try {
      deterministicCongestion = await mlClient.calculateCongestion({
        station: stationDoc?.code || station.toUpperCase(),
        yardCapacity: stationDoc && stationDoc.yardCapacity > 0 ? stationDoc.yardCapacity : undefined,
        currentInventory: isInventoryVerified ? observedInventory : undefined,
        scheduledArrivals,
        observationTimestamp,
        isStale,
      });
    } catch (mlErr: any) {
      logger.warn(`ML congestion calculation failed: ${mlErr.message}`);
    }

    const responsePayload = {
      ...legacyResult,
      currentCongestion: deterministicCongestion?.congestionIndex ?? legacyResult.currentCongestion,
      status: deterministicCongestion?.status ?? (deterministicCongestion ? 'reliable' : 'insufficient_data'),
      deterministicMetrics: deterministicCongestion,
    };

    sendSuccess(res, responsePayload);
  } catch (error) {
    next(error);
  }
};

/**
 * @openapi
 * /api/ai/wagon-demand/{station}:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get wagon demand forecast for a station
 *     description: Returns 7-day empty wagon requirement forecast
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: station
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: daysAhead
 *         in: query
 *         schema:
 *           type: integer
 *           default: 7
 *           minimum: 1
 *           maximum: 30
 *       - name: wagonType
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Wagon demand forecast retrieved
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
 *                         station:
 *                           type: string
 *                         forecast:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               date:
 *                                 type: string
 *                                 format: date
 *                               requiredWagons:
 *                                 type: integer
 *                               confidence:
 *                                 type: number
 *                         generatedAt:
 *                           type: string
 *                           format: date-time
 *       400:
 *         description: Invalid parameters
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Station not found
 *       500:
 *         description: Internal server error
 */
export const getWagonDemandForecast = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { station } = req.params;
    const { daysAhead, wagonType } = req.query;

    if (!station) {
      sendError(res, 'Station parameter required', 400);
      return;
    }

    const result = await WagonDemandForecastService.forecastWagonDemand({
      station,
      daysAhead: daysAhead ? parseInt(daysAhead as string) : 7,
      wagonType: wagonType as string,
    });

    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * @openapi
 * /api/ai/contextual-recommendations:
 *   get:
 *     tags:
 *       - AI & ML
 *     summary: Get AI-powered contextual recommendations
 *     description: Returns role-aware contextual recommendations based on current system state
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: context
 *         in: query
 *         schema:
 *           type: string
 *           enum: [dashboard, booking, operations, planning]
 *         description: Context for recommendations
 *     responses:
 *       200:
 *         description: Contextual recommendations retrieved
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
 *                         recommendations:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               id:
 *                                 type: string
 *                               type:
 *                                 type: string
 *                               title:
 *                                 type: string
 *                               description:
 *                                 type: string
 *                               priority:
 *                                 type: string
 *                                 enum: [low, medium, high, critical]
 *                               action:
 *                                 type: string
 *                               estimatedImpact:
 *                                 type: string
 *                               data:
 *                                 type: object
 *                               explanation:
 *                                 type: string
 *                               context:
 *                                 type: string
 *                         total:
 *                           type: integer
 *                         generatedAt:
 *                           type: string
 *                           format: date-time
 *                         context:
 *                           type: string
 *                         userRole:
 *                           type: string
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const getContextualRecommendations = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { context } = req.query; // 'dashboard', 'booking', 'operations', 'planning'
    const userRole = req.user?.role as UserRole | undefined;
    const userId = req.user?.id;

    const recommendations = await generateContextualRecommendations(context as string, userRole, userId, bookingScopeFilter(req));

    sendSuccess(res, {
      recommendations,
      total: recommendations.length,
      generatedAt: new Date().toISOString(),
      context: context || 'dashboard',
      userRole,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Generate contextual recommendations based on user role and current system state
 */
async function generateContextualRecommendations(
  context: string,
  role: UserRole | undefined,
  userId?: string,
  customerScope?: Record<string, unknown>
): Promise<any[]> {
  const recs: any[] = [];
  const ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

  // Common data fetches
  const [pendingCount, availableWagons, totalWagons, delayedRoutes, topStations, activeAlerts] = await Promise.all([
    FreightRequest.countDocuments({ status: 'pending' }),
    Wagon.countDocuments({ status: 'available' }),
    Wagon.countDocuments(),
    Route.find({ delayMinutes: { $gt: 20 } }).limit(5),
    FreightRequest.aggregate([
      { $match: { createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } } },
      { $group: { _id: '$sourceStation', totalQty: { $sum: '$quantity' }, count: { $sum: 1 } } },
      { $sort: { totalQty: -1 } },
      { $limit: 5 },
    ]),
    Alert.countDocuments({ isResolved: false, severity: { $in: ['warning', 'critical'] } }),
  ]);

  // Role-specific recommendations
  if (role === 'operator' || role === 'admin') {
    // 1. Approval backlog
    if (pendingCount > 3) {
      recs.push({
        id: `REC-AP-${Date.now()}`,
        type: 'approval_backlog',
        title: `${pendingCount} Requests Awaiting Approval`,
        description: `${pendingCount} freight requests are waiting for operator approval.`,
        priority: pendingCount > 10 ? 'critical' : pendingCount > 5 ? 'high' : 'medium',
        action: 'BATCH_APPROVE',
        estimatedImpact: `Unblock ${pendingCount} industry users`,
        context: 'operations',
        data: { pendingCount },
        explanation: 'High approval backlog directly impacts industry users and revenue.',
      });
    }

    // 2. Delayed routes
    for (const route of delayedRoutes) {
      recs.push({
        id: `REC-RT-${route._id}`,
        type: 'route_optimization',
        title: `Optimize: ${route.source} → ${route.destination}`,
        description: `Route has ${route.delayMinutes}-minute delay.`,
        priority: route.delayMinutes > 60 ? 'critical' : 'high',
        action: 'REROUTE',
        estimatedImpact: `Save ~${Math.round(route.delayMinutes * 0.7)} minutes`,
        context: 'operations',
        data: { routeId: route._id, currentDelay: route.delayMinutes },
        explanation: 'Real-time delay detected. Re-routing can recover significant time.',
      });
    }

    // 3. Wagon shortage
    if (totalWagons > 0 && availableWagons < Math.ceil(totalWagons * 0.2)) {
      recs.push({
        id: `REC-WG-${Date.now()}`,
        type: 'wagon_reallocation',
        title: `Only ${availableWagons}/${totalWagons} Wagons Available`,
        description: `Wagon availability is critically low.`,
        priority: availableWagons === 0 ? 'critical' : 'high',
        action: 'REALLOCATE_WAGONS',
        estimatedImpact: 'Prevent booking rejections',
        context: 'planning',
        data: { availableWagons, totalWagons },
        explanation: 'Low availability risks rejecting new bookings and SLA breaches.',
      });
    }

    // 4. Congestion hotspots
    for (const station of topStations.slice(0, 3)) {
      if (station.count >= 2) {
        recs.push({
          id: `REC-CG-${station._id}`,
          type: 'congestion_alert',
          title: `High Activity at ${station._id}`,
          description: `${station.count} bookings (${station.totalQty.toLocaleString()} tonnes) from ${station._id} in last 30 days.`,
          priority: station.count > 5 ? 'high' : 'medium',
          action: 'PRE_POSITION_RAKES',
          estimatedImpact: 'Reduce wait times by 20-30%',
          context: 'planning',
          data: { station: station._id, bookings: station.count, totalQuantity: station.totalQty },
          explanation: 'Historical data shows recurring demand. Pre-positioning improves turnaround.',
        });
      }
    }

    // 5. Active critical alerts
    if (activeAlerts > 0) {
      recs.push({
        id: `REC-AL-${Date.now()}`,
        type: 'alert_escalation',
        title: `${activeAlerts} Active Critical/Warning Alerts`,
        description: 'Unresolved alerts require attention to prevent operational impact.',
        priority: activeAlerts > 5 ? 'critical' : 'high',
        action: 'REVIEW_ALERTS',
        estimatedImpact: 'Prevent escalation',
        context: 'operations',
        data: { activeAlerts },
        explanation: 'Unaddressed alerts compound over time. Proactive resolution reduces MTTR.',
      });
    }
  }

  if (role === 'industry') {
    // Industry-specific recommendations
    // This customer's company bookings only (all of them, not a sample of 10).
    const userFreights = await FreightRequest.find(customerScope || { userId });

    const inTransit = userFreights.filter(f => f.status === 'in-transit').length;
    if (inTransit > 0) {
      recs.push({
        id: `REC-IT-${Date.now()}`,
        type: 'tracking',
        title: `${inTransit} Active Shipments`,
        description: 'Track your shipments in real-time.',
        priority: 'medium',
        action: 'VIEW_TRACKING',
        estimatedImpact: 'Real-time visibility',
        context: 'booking',
        data: { inTransitCount: inTransit },
        explanation: 'Monitor in-transit shipments for proactive decision making.',
      });
    }

    const pending = userFreights.filter(f => f.status === 'pending').length;
    if (pending > 0) {
      recs.push({
        id: `REC-PN-${Date.now()}`,
        type: 'follow_up',
        title: `${pending} Requests Pending Approval`,
        description: 'Your requests are under review.',
        priority: 'low',
        action: 'CHECK_STATUS',
        estimatedImpact: 'Stay informed',
        context: 'booking',
        data: { pendingCount: pending },
        explanation: 'Track approval progress to plan logistics.',
      });
    }
  }

  // Maintenance recommendations: fleet internals, so operators and admins only
  const maintenanceDue = role === 'operator' || role === 'admin'
    ? await Wagon.find({
        nextMaintenanceDue: { $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
        status: { $ne: 'maintenance' },
      }).limit(5)
    : [];

  if (maintenanceDue.length > 0) {
    recs.push({
      id: `REC-MT-${Date.now()}`,
      type: 'maintenance_alert',
      title: `${maintenanceDue.length} Wagon(s) Due for Maintenance`,
      description: `Wagons due within 7 days: ${maintenanceDue.map(w => w.wagonNumber).join(', ')}.`,
      priority: 'medium',
      action: 'SCHEDULE_MAINTENANCE',
      estimatedImpact: 'Prevent mid-route failures',
      context: 'planning',
      data: { wagons: maintenanceDue.map(w => ({ id: w._id, number: w.wagonNumber, due: w.nextMaintenanceDue })) },
      explanation: 'These wagons reach their recorded maintenance due date within 7 days.',
    });
  }

  // Filter by context if specified
  let filtered = recs;
  if (context && context !== 'dashboard') {
    filtered = recs.filter(r => r.context === context);
  }

  filtered.sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);

  return filtered.slice(0, 10);
}

export default {
  getAIRecommendations: require('./aiController').getAIRecommendations,
  executeAIAction: require('./aiController').executeAIAction,
  predictDelay,
  getCongestionForecast,
  getWagonDemandForecast,
  getContextualRecommendations,
};