import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Alert from '../models/Alert';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import FreightRequest from '../models/FreightRequest';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import { bookingScopeFilter } from '../utils/companyAccess';

const recentAlertExists = async (
  pattern: RegExp,
  category: string,
  windowHours = 24
): Promise<boolean> => {
  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000);
  const existing = await Alert.findOne({
    message:    { $regex: pattern },
    category,
    isResolved: false,
    createdAt:  { $gte: since },
  });
  return !!existing;
};

export const getAlerts = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query: Record<string, unknown> = {
      isResolved: req.query.resolved === 'true',
    };
    if (typeof req.query.severity === 'string') query.severity = req.query.severity;
    if (typeof req.query.category === 'string') query.category = req.query.category;

    // Customers see network route disruptions and alerts about their own company's bookings;
    // operational alerts (wagon stock, demand, maintenance, system counts) are operator-only.
    if (req.user?.role === 'industry') {
      const ownBookingIds = await FreightRequest.find(bookingScopeFilter(req)).distinct('_id');
      query.$or = [
        { category: 'route' },
        { relatedEntity: 'freight', relatedEntityId: { $in: ownBookingIds } },
      ];
    }

    const alerts = await Alert.find(query)
      .sort({ timestamp: -1 })
      .limit(Math.min(parseInt(req.query.limit as string) || 50, 200));

    sendSuccess(res, {
      alerts,
      summary: {
        total:    alerts.length,
        critical: alerts.filter(a => a.severity === 'critical').length,
        warning:  alerts.filter(a => a.severity === 'warning').length,
        info:     alerts.filter(a => a.severity === 'info').length,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const createAlert = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let createdAlert: any = null;
    await session.withTransaction(async () => {
      const created = await Alert.create([req.body], { session });
      const alert = Array.isArray(created) ? created[0] : created;

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
            action: 'CREATE',
            resource: 'Alert',
            resourceId: alert._id.toString(),
            userId: req.user?.id,
            userRole: req.user?.role,
            userEmail: req.user?.email,
            ipAddress: req.ip,
            userAgent: req.headers?.['user-agent'] as string,
            endpoint: req.originalUrl,
            method: req.method,
            after: {
              message: alert.message,
              severity: alert.severity,
              category: alert.category,
            },
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      createdAlert = alert;
    });

    sendSuccess(res, { alert: createdAlert }, 'Alert created', 201);
  } catch (error) {
    next(error);
  } finally {
    await session.endSession();
  }
};

export const resolveAlert = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    let resolvedAlertDoc: any = null;
    await session.withTransaction(async () => {
      const alert = await Alert.findById(req.params.id).session(session);
      if (!alert) {
        const err: any = new Error('Alert not found');
        err.statusCode = 404;
        throw err;
      }

      alert.isResolved = true;
      alert.resolvedAt = new Date();
      alert.resolvedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
      await alert.save({ session });

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
            action: 'UPDATE',
            resource: 'Alert',
            resourceId: alert._id.toString(),
            userId: req.user?.id,
            userRole: req.user?.role,
            userEmail: req.user?.email,
            ipAddress: req.ip,
            userAgent: req.headers?.['user-agent'] as string,
            endpoint: req.originalUrl,
            method: req.method,
            before: { isResolved: false },
            after: { isResolved: true, resolvedAt: alert.resolvedAt, resolvedBy: alert.resolvedBy },
            changedFields: ['isResolved', 'resolvedAt', 'resolvedBy'],
            retentionCategory: 'standard',
          },
        ],
        { session }
      );

      resolvedAlertDoc = alert;
    });

    sendSuccess(res, { alert: resolvedAlertDoc }, 'Alert resolved');
  } catch (error: any) {
    if (error.statusCode === 404) {
      sendError(res, 'Alert not found', 404);
      return;
    }
    next(error);
  } finally {
    await session.endSession();
  }
};

// Main alert checker — runs every 10 minutes
export const checkAndGenerateAlerts = async (): Promise<void> => {
  try {
    logger.info('Running alert checks...');
    // 1. Wagon shortage from real DB
    const available = await Wagon.countDocuments({ status: 'available' });
    const total     = await Wagon.countDocuments();
    if (available < Math.ceil(total * 0.15)) {
      const exists = await recentAlertExists(/wagon.*available/, 'wagon', 24);
      if (!exists) {
        await Alert.create({
          message:  `Critical wagon shortage: only ${available}/${total} wagons available for allocation`,
          severity: available === 0 ? 'critical' : 'warning',
          category: 'wagon',
        });
      }
    }

    // 3. Route delays from DB
    const delayedRoutes = await Route.find({ delayMinutes: { $gt: 30 } });
    for (const route of delayedRoutes) {
      const pattern = new RegExp(`${route.source}.*${route.destination}`);
      const exists  = await recentAlertExists(pattern, 'route', 6);
      if (!exists) {
        await Alert.create({
          message:         `Route delay: ${route.source} → ${route.destination}. Delay: ${route.delayMinutes} minutes.`,
          severity:        route.delayMinutes > 60 ? 'critical' : 'warning',
          category:        'route',
          relatedEntity:   'Route',
          relatedEntityId: route._id,
        });
      }
    }

    // 4. Pending freight backlog
    const oneHourAgo   = new Date(Date.now() - 60 * 60 * 1000);
    const stalePending = await FreightRequest.countDocuments({
      status:    'pending',
      createdAt: { $lte: oneHourAgo },
    });
    if (stalePending > 5) {
      const exists = await recentAlertExists(/freight requests.*pending/, 'demand', 12);
      if (!exists) {
        await Alert.create({
          message:  `${stalePending} freight requests pending for over 1 hour without operator review`,
          severity: 'warning',
          category: 'demand',
        });
      }
    }

    // 5. Maintenance overdue
    const overdueWagons = await Wagon.find({
      nextMaintenanceDue: { $lte: new Date() },
      status: { $ne: 'maintenance' },
    }).limit(3);
    for (const wagon of overdueWagons) {
      const pattern = new RegExp(`${wagon.wagonNumber}.*maintenance`);
      const exists  = await recentAlertExists(pattern, 'maintenance', 24);
      if (!exists) {
        await Alert.create({
          message:         `Wagon ${wagon.wagonNumber} maintenance overdue. Location: ${wagon.currentLocation}`,
          severity:        'warning',
          category:        'maintenance',
          relatedEntity:   'Wagon',
          relatedEntityId: wagon._id,
        });
      }
    }

    logger.info('Alert checks complete');
  } catch (error) {
    logger.error('Alert generation error:', error);
  }
};