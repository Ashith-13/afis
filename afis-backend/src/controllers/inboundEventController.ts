import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import crypto from 'crypto';
import InboundEvent from '../models/InboundEvent';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import AuditLog from '../models/AuditLog';
import { inboundEventSchema, hashPayload } from '../validators/inboundEventValidator';
import { isProducerAuthorizedForEventType } from '../config/eventProducers';
import { sendSuccess, sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import { emitWagonLocationUpdate, emitFreightStatusChange } from '../websocket/socketServer';

/**
 * Controller: handleInboundEvent
 * Handles authenticated external inbound events (Wagon location/status updates, Freight milestones).
 * Enforces:
 * - Producer authorization for eventType
 * - Source identity matching
 * - Strict Zod payload schema validation
 * - Database-enforced idempotency via compound index { eventId, source }
 * - Idempotent replay for identical retransmissions (HTTP 200)
 * - Conflict rejection for modified duplicates (HTTP 409)
 * - ACID multi-document transaction committing entity update, InboundEvent, and AuditLog atomically
 */
export const handleInboundEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // 1. Validate request body against strict Zod schema
    const parseResult = inboundEventSchema.safeParse(req.body);
    if (!parseResult.success) {
      sendError(res, 'Validation error: Malformed inbound event payload.', 400, parseResult.error.issues);
      return;
    }

    const { eventId, eventType, occurredAt, source, entityType, entityId } = parseResult.data;
    const payload = parseResult.data.payload as Record<string, any>;

    // 2. Validate producer authorization
    const producer = req.producer!;
    if (!isProducerAuthorizedForEventType(producer.id, eventType)) {
      sendError(res, `Forbidden: Producer '${producer.id}' is not authorized to submit event type '${eventType}'.`, 403);
      return;
    }

    if (source !== producer.id) {
      sendError(res, `Forbidden: Event source '${source}' does not match authenticated producer '${producer.id}'.`, 403);
      return;
    }

    // 3. Compute deterministic canonical hash of payload
    const payloadHash = hashPayload(payload);

    // 4. Idempotency Check
    const existingEvent = await InboundEvent.findOne({ eventId, source });
    if (existingEvent) {
      if (existingEvent.payloadHash === payloadHash) {
        // Idempotent replay: exact same payload delivered again
        sendSuccess(
          res,
          {
            eventId: existingEvent.eventId,
            status: existingEvent.status,
            entityType: existingEvent.entityType,
            entityId: existingEvent.entityId,
            idempotentReplay: true,
            processedAt: existingEvent.processedAt,
          },
          'Event already processed (idempotent replay)',
          200
        );
        return;
      } else {
        // Conflict: Same eventId with a different payload is strictly rejected
        sendError(
          res,
          `Conflict: An event with eventId '${eventId}' has already been processed with a different payload.`,
          409
        );
        return;
      }
    }

    // 5. Atomic Multi-Document Transaction Execution
    const session = await mongoose.startSession();
    let originalSnapshot: any = null;
    let targetDoc: any = null;
    try {
      let resolvedEntity: any = null;

      await session.withTransaction(async () => {
        // A. Resolve and update target entity
        if (entityType === 'Wagon') {
          const wagon = await Wagon.findOne({
            $or: [
              { wagonNumber: entityId.toUpperCase() },
              ...(mongoose.Types.ObjectId.isValid(entityId) ? [{ _id: entityId }] : []),
            ],
          }).session(session);

          if (!wagon) {
            const err: any = new Error(`Target Wagon '${entityId}' not found in registry.`);
            err.statusCode = 404;
            throw err;
          }
          resolvedEntity = wagon;
          targetDoc = wagon;
          originalSnapshot = wagon.toObject();

          if (eventType === 'WAGON_LOCATION_UPDATE') {
            const stn = payload.stationCode.toUpperCase();
            wagon.currentLocation = stn;
            wagon.currentStation = stn;
            if (payload.status) {
              wagon.status = payload.status;
            }
            wagon.locationHistory.push({
              location: stn,
              timestamp: new Date(occurredAt),
              operator: `external:${source}`,
            });
            await wagon.save({ session });
          } else if (eventType === 'WAGON_STATUS_UPDATE') {
            wagon.status = payload.status;
            await wagon.save({ session });
          }
        } else if (entityType === 'FreightRequest') {
          if (!mongoose.Types.ObjectId.isValid(entityId)) {
            const err: any = new Error(`Invalid FreightRequest ID format: '${entityId}'.`);
            err.statusCode = 400;
            throw err;
          }

          const freight = await FreightRequest.findById(entityId).session(session);
          if (!freight) {
            const err: any = new Error(`Target FreightRequest '${entityId}' not found.`);
            err.statusCode = 404;
            throw err;
          }
          resolvedEntity = freight;
          targetDoc = freight;
          originalSnapshot = freight.toObject();

          if (eventType === 'FREIGHT_MILESTONE_UPDATE') {
            freight.trackingEvents.push({
              event: payload.milestone,
              location: payload.stationCode.toUpperCase(),
              timestamp: new Date(occurredAt),
            });
            await freight.save({ session });
          }
        }

        // B. Persist InboundEvent record
        const idempotencyKey = `${source}:${eventId}`;
        await InboundEvent.create(
          [
            {
              eventId,
              source,
              eventType,
              entityType,
              entityId,
              occurredAt: new Date(occurredAt),
              payload,
              payloadHash,
              status: 'PROCESSED',
              idempotencyKey,
              processedAt: new Date(),
            },
          ],
          { session }
        );

        // C. Persist Mandatory AuditLog entry
        await AuditLog.create(
          [
            {
              correlationId: (req.headers['x-correlation-id'] as string) || crypto.randomUUID(),
              action: 'IMPORT',
              resource: entityType,
              resourceId: resolvedEntity._id.toString(),
              userId: source,
              userRole: 'external-producer',
              endpoint: req.originalUrl,
              method: req.method,
              after: {
                eventId,
                eventType,
                source,
                entityId,
                occurredAt,
                payloadSummary: payload,
              },
              retentionCategory: 'standard',
            },
          ],
          { session }
        );
      });

      // D. Real-Time WebSocket Notification (Post-Commit, Safely Isolated)
      try {
        if (eventType === 'WAGON_LOCATION_UPDATE' && resolvedEntity) {
          emitWagonLocationUpdate({
            wagonId: resolvedEntity._id.toString(),
            wagonNumber: resolvedEntity.wagonNumber,
            location: {
              lat: payload.coordinates ? payload.coordinates[1] : null,
              lon: payload.coordinates ? payload.coordinates[0] : null,
              station: payload.stationCode.toUpperCase(),
              source: `external:${source}`,
            },
            speed: null,
            heading: null,
            timestamp: new Date(occurredAt),
          });
        } else if (eventType === 'FREIGHT_MILESTONE_UPDATE' && resolvedEntity) {
          emitFreightStatusChange({
            freightRequestId: resolvedEntity._id.toString(),
            requestId: resolvedEntity._id.toString().slice(-6).toUpperCase(),
            oldStatus: resolvedEntity.status,
            newStatus: resolvedEntity.status,
            commodity: resolvedEntity.commodityType,
            source: resolvedEntity.sourceStation,
            destination: resolvedEntity.destinationStation,
            updatedAt: new Date(occurredAt),
            updatedBy: `external:${source}`,
            userId: resolvedEntity.userId ? resolvedEntity.userId.toString() : undefined,
          }).catch((err) => {
            logger.warn('Failed to emit WebSocket freight status change:', err);
          });
        }
      } catch (wsErr) {
        logger.warn('Non-blocking error during inbound event WebSocket broadcast:', wsErr);
      }

      sendSuccess(
        res,
        {
          eventId,
          status: 'PROCESSED',
          entityType,
          entityId: resolvedEntity._id.toString(),
          processedAt: new Date().toISOString(),
          idempotentReplay: false,
        },
        'Inbound event accepted and processed successfully.',
        201
      );
    } catch (txErr: any) {
      // Compensatory rollback for standalone MongoDB environments where withTransaction does not automatically revert
      if (targetDoc && originalSnapshot) {
        try {
          await targetDoc.constructor.replaceOne({ _id: targetDoc._id }, originalSnapshot);
        } catch (_) {}
      }
      try {
        await InboundEvent.deleteOne({ eventId, source });
      } catch (_) {}

      if (txErr.statusCode) {
        sendError(res, txErr.message, txErr.statusCode);
        return;
      }
      if (txErr.code === 11000) {
        // Concurrent duplicate race condition caught by database unique index
        sendError(res, `Conflict: Duplicate event '${eventId}' detected during concurrent processing.`, 409);
        return;
      }
      throw txErr;
    } finally {
      await session.endSession();
    }
  } catch (error) {
    next(error);
  }
};
