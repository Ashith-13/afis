import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import crypto from 'crypto';
import FreightRequest, {
  IFreightRequest,
  FreightStatus,
  BookingDecisionAction,
  TrackingEventKind,
} from '../models/FreightRequest';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { emitFreightStatusChange } from '../websocket/socketServer';
import { validateTransition, validateDecisionReason, BookingActor } from '../utils/bookingStatePolicy';
import { validateBookingWindow, formatTimezoneDate, getBookingWindowConfig } from '../utils/bookingWindowPolicy';
import { reserveStationSlotCapacity, releaseStationSlotCapacity } from '../utils/capacityGuard';
import { calculateFreightTariff } from '../services/tariffService';
import logger from '../utils/logger';
import { notifyBookingEvent, BookingEvent, delayProposalText } from '../services/bookingNotificationService';
import { canViewBooking, canCommitBooking } from '../utils/companyAccess';
import { getDecisionRecommendation } from '../services/decisionRecommendationService';
import emailService from '../services/emailService';
import { describeDelivery } from '../services/companyService';
import User from '../models/User';
import env from '../config/env';

/**
 * Booking decision workflow shared by the Operator and Industry portals.
 *
 * Every action runs through runTransition(), which:
 *   - loads the booking inside a MongoDB transaction,
 *   - enforces the state machine and which actor may drive the transition,
 *   - enforces ownership for customer actions,
 *   - records a decision entry, a tracking event and an audit log atomically,
 *   - replays (HTTP 200, no side effects) a retried request carrying the same Idempotency-Key,
 *   - emits the real-time status change only after commit.
 */

class HttpError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
  }
}

interface TransitionSpec {
  actor: BookingActor;
  action: BookingDecisionAction;
  verb: string;
  targetStatus: FreightStatus;
  reason?: string;
  event: { text: string; kind: TrackingEventKind };
  /**
   * For customer actions: 'view' lets any company member act (e.g. answer an information
   * request); 'commit' needs an owner/admin or the booking's creator (accept, decline, cancel).
   */
  customerAccess?: 'view' | 'commit';
  /** Applies action-specific changes; may throw HttpError to abort the transaction. */
  mutate?: (freight: IFreightRequest, session: mongoose.ClientSession) => Promise<Record<string, any> | void>;
  /** Further notices in the same transaction (e.g. telling both sides); they never clear open items. */
  extraNotifications?: BookingEvent[];
  /** Side effects that must only happen after commit (e.g. email). Failures are logged, never undo the decision. */
  afterCommit?: (freight: IFreightRequest) => Promise<void>;
}

function getIdempotencyKey(req: Request): string | undefined {
  const raw = req.headers?.['idempotency-key'] || req.headers?.['x-idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  return typeof key === 'string' && key.trim().length > 0 ? key.trim().slice(0, 128) : undefined;
}

/** Throws 403 unless the customer may perform this action on the booking (company rules). */
function assertCustomerAccess(freight: IFreightRequest, req: Request, access: 'view' | 'commit'): void {
  if (!canViewBooking(req, freight)) throw new HttpError('Unauthorized', 403);
  if (access === 'commit' && !canCommitBooking(req, freight)) {
    throw new HttpError('Only company owners, administrators or the booking creator can make this commitment.', 403);
  }
}

function slotDate(date: Date): string {
  return formatTimezoneDate(date, getBookingWindowConfig().timezone);
}

async function runTransition(req: Request, res: Response, next: NextFunction, spec: TransitionSpec): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    sendError(res, 'Invalid booking id', 400);
    return;
  }
  const idempotencyKey = getIdempotencyKey(req);
  const session = await mongoose.startSession();
  try {
    let result: IFreightRequest | null = null;
    let oldStatus: FreightStatus = 'pending';
    let replayed = false;

    await session.withTransaction(async () => {
      replayed = false;
      const freight = await FreightRequest.findById(req.params.id).session(session);
      if (!freight) throw new HttpError('Freight request not found', 404);

      if (spec.actor === 'customer') assertCustomerAccess(freight, req, spec.customerAccess || 'commit');

      if (
        idempotencyKey &&
        freight.decisions.some((d) => d.action === spec.action && d.details?.idempotencyKey === idempotencyKey)
      ) {
        replayed = true;
        result = freight;
        return;
      }

      const validation = validateTransition(freight.status, spec.targetStatus, {
        actionVerb: spec.verb,
        actor: spec.actor,
      });
      if (!validation.valid) throw new HttpError(validation.message || 'Invalid transition', validation.statusCode);

      oldStatus = freight.status;
      const details = (spec.mutate ? await spec.mutate(freight, session) : undefined) || {};
      const now = new Date();

      freight.status = spec.targetStatus;
      freight.decisions.push({
        action: spec.action,
        fromStatus: oldStatus,
        toStatus: spec.targetStatus,
        reason: spec.reason,
        actorId: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
        actorRole: req.user?.role,
        at: now,
        details: idempotencyKey ? { ...details, idempotencyKey } : details,
      });
      freight.trackingEvents.push({
        event: spec.event.text,
        timestamp: now,
        location: freight.sourceStation,
        kind: spec.event.kind,
        source: spec.actor === 'operator' ? 'operator-portal' : 'customer-portal',
      });
      await freight.save({ session });

      await notifyBookingEvent(freight, spec.action as BookingEvent, String(freight.decisions.length), spec.reason, session);
      for (const extra of spec.extraNotifications || []) {
        await notifyBookingEvent(freight, extra, String(freight.decisions.length), spec.reason, session, { clear: false });
      }

      await AuditLog.create(
        [
          {
            correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
            action: spec.targetStatus === 'approved' ? 'APPROVE' : spec.targetStatus === 'rejected' ? 'REJECT' : 'UPDATE',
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
              station: freight.sourceStation,
              commodity: freight.commodityType,
            },
            before: { status: oldStatus },
            after: { status: spec.targetStatus, decision: spec.action, reason: spec.reason, ...details },
            retentionCategory: 'standard',
          },
        ],
        { session }
      );
      result = freight;
    });

    const freight = result as IFreightRequest | null;
    if (!freight) throw new HttpError('Freight request not found', 404);

    if (replayed) {
      sendSuccess(res, { freight, replayed: true }, 'Decision already recorded');
      return;
    }

    try {
      emitFreightStatusChange({
        freightRequestId: freight._id.toString(),
        requestId: freight.bookingRef || freight._id.toString().slice(-6).toUpperCase(),
        oldStatus,
        newStatus: spec.targetStatus,
        commodity: freight.commodityType,
        source: freight.sourceStation,
        destination: freight.destinationStation,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
        userId: freight.userId?.toString(),
      } as any);
    } catch (wsErr: any) {
      logger.warn(`Failed to emit status change for freight ${freight._id}: ${wsErr?.message || wsErr}`);
    }

    if (spec.afterCommit) {
      try {
        await spec.afterCommit(freight);
      } catch (hookErr: any) {
        logger.error(`Post-commit step failed for freight ${freight._id} (${spec.action}): ${hookErr?.message || hookErr}`);
      }
    }

    logger.info(`Freight ${freight._id} ${spec.action}: ${oldStatus} -> ${spec.targetStatus} by ${req.user?.email}`);
    const latest = spec.afterCommit ? (await FreightRequest.findById(freight._id)) || freight : freight;
    sendSuccess(res, { freight: latest }, `Booking ${spec.targetStatus}`);
  } catch (e: any) {
    if (e instanceof HttpError || e?.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
}

function requireReason(req: Request, res: Response, field = 'reason'): string | null {
  const result = validateDecisionReason(req.body?.[field]);
  if (!result.valid) {
    sendError(res, result.message || 'A reason is required', 400);
    return null;
  }
  return result.reason;
}

/**
 * The open offer a customer response applies to. Responses must match the offer kind, name the
 * version they answer when it matters (delayed options always), and cannot answer an offer whose
 * deadline passed or whose estimate went stale.
 */
function openOfferFor(
  freight: IFreightRequest,
  req: Request,
  expect: 'revision' | 'delay' | 'any',
  requireVersion = false
) {
  const offer = freight.currentOffer;
  if (!offer || offer.response) throw new HttpError('There is no open offer to respond to.', 409);
  const kind = offer.kind || 'revision';
  if (expect === 'delay' && kind !== 'delay') throw new HttpError('The open offer is not a delayed option.', 409);
  if (expect === 'revision' && kind === 'delay') {
    throw new HttpError('The open offer is a delayed option: accept or decline waiting instead.', 409);
  }
  const raw = req.body?.offerVersion;
  if ((requireVersion || kind === 'delay') && (raw === undefined || raw === null || raw === '')) {
    throw new HttpError('offerVersion is required: name the offer version you are responding to.', 400);
  }
  const current = offer.version ?? 1;
  if (raw !== undefined && raw !== null && raw !== '' && Number(raw) !== current) {
    throw new HttpError(`This offer has been replaced (current version ${current}). Review the current offer before responding.`, 409);
  }
  if (offer.expiredAt || (offer.responseDeadline && offer.responseDeadline.getTime() < Date.now())) {
    throw new HttpError('The response deadline for this offer has passed. The operator will send a new offer or decision.', 409);
  }
  if (offer.staleAt) {
    throw new HttpError(`This offer is being revised: ${offer.staleReason || 'the estimate behind it changed'}.`, 409);
  }
  return offer;
}

async function releaseSlot(freight: IFreightRequest, session: mongoose.ClientSession): Promise<void> {
  if (freight.sourceStation && freight.preferredDate && freight.quantity) {
    await releaseStationSlotCapacity(freight.sourceStation, slotDate(freight.preferredDate), freight.quantity, session);
  }
}

// ─── Operator actions ───────────────────────────────────────────────────────

/** PUT /api/freight/:id/request-info — operator asks the customer for missing information. */
export const requestInfo = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;
  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'request-info',
    verb: 'request information for',
    targetStatus: 'info-requested',
    reason,
    event: { text: `Operator requested information: ${reason}`, kind: 'confirmed' },
    mutate: async (freight) => {
      freight.infoRequests.push({
        question: reason,
        requestedBy: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
        requestedAt: new Date(),
      });
    },
  });
};

/**
 * PUT /api/freight/:id/offer — operator issues a revised or partial offer.
 * Body: { reason, offeredQuantity?, offeredDispatchDate? (YYYY-MM-DD), offeredEstimatedDelivery? }
 * The offer must change the quantity (partial fulfilment) and/or the dispatch date.
 */
export const makeOffer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;

  const { offeredQuantity, offeredDispatchDate, offeredEstimatedDelivery } = req.body || {};
  let parsedQuantity: number | undefined;
  if (offeredQuantity !== undefined && offeredQuantity !== null && offeredQuantity !== '') {
    parsedQuantity = Number(offeredQuantity);
    if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1) {
      sendError(res, 'offeredQuantity must be a positive whole number.', 400);
      return;
    }
  }
  let parsedDispatch: Date | undefined;
  if (offeredDispatchDate) {
    const window = validateBookingWindow(offeredDispatchDate);
    if (!window.valid) {
      sendError(res, window.message || 'offeredDispatchDate is invalid.', window.statusCode || 400);
      return;
    }
    parsedDispatch = window.parsedDate;
  }
  let parsedDelivery: Date | undefined;
  if (offeredEstimatedDelivery) {
    parsedDelivery = new Date(offeredEstimatedDelivery);
    if (Number.isNaN(parsedDelivery.getTime())) {
      sendError(res, 'offeredEstimatedDelivery must be a valid date.', 400);
      return;
    }
  }
  if (parsedQuantity === undefined && parsedDispatch === undefined) {
    sendError(res, 'An offer must revise the quantity and/or the dispatch date.', 400);
    return;
  }

  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'offer',
    verb: 'make an offer for',
    targetStatus: 'offered',
    reason,
    event: { text: `Revised offer issued: ${reason}`, kind: 'confirmed' },
    mutate: async (freight) => {
      const quantity = parsedQuantity ?? freight.quantity;
      const dispatch = parsedDispatch ?? freight.preferredDate;
      if (!dispatch) {
        throw new HttpError('This booking has no dispatch date on record; include offeredDispatchDate in the offer.', 400);
      }
      if (quantity > freight.quantity) {
        throw new HttpError('An offer cannot exceed the requested quantity.', 400);
      }
      if (quantity === freight.quantity && freight.preferredDate && slotDate(dispatch) === slotDate(freight.preferredDate)) {
        throw new HttpError('Offer is identical to the request; approve it instead.', 400);
      }
      if (parsedDelivery && parsedDelivery.getTime() < dispatch.getTime()) {
        throw new HttpError('offeredEstimatedDelivery cannot be before the dispatch date.', 400);
      }

      let estimatedCost: number | undefined;
      try {
        const tariff = await calculateFreightTariff({
          commodityType: freight.commodityType,
          sourceStation: freight.sourceStation,
          destinationStation: freight.destinationStation,
          quantity,
          unit: freight.unit || 'tonnes',
        });
        estimatedCost = tariff?.totalEstimatedCost;
      } catch (tariffErr: any) {
        logger.warn(`Tariff estimate for offer on ${freight._id} failed: ${tariffErr?.message}`);
      }

      const version = (freight.offerVersion || 0) + 1;
      freight.offerVersion = version;
      freight.currentOffer = {
        kind: 'revision',
        version,
        offeredQuantity: quantity,
        offeredDispatchDate: dispatch,
        offeredEstimatedDelivery: parsedDelivery,
        estimatedCost,
        reason,
        offeredBy: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
        offeredAt: new Date(),
      };
      return {
        offerVersion: version,
        offeredQuantity: quantity,
        offeredDispatchDate: slotDate(dispatch),
        partial: quantity < freight.quantity,
      };
    },
  });
};

/** PUT /api/freight/:id/defer — operator defers the decision to a later review date. */
export const deferBooking = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;
  const window = validateBookingWindow(req.body?.deferUntil);
  if (!window.valid) {
    sendError(res, `deferUntil: ${window.message || 'invalid date'}`, window.statusCode || 400);
    return;
  }
  const deferUntil = window.parsedDate!;
  const condition = typeof req.body?.condition === 'string' ? req.body.condition.trim().slice(0, 1000) : '';
  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'defer',
    verb: 'defer',
    targetStatus: 'deferred',
    reason,
    event: { text: `Review deferred until ${slotDate(deferUntil)}: ${reason}${condition ? ` (waiting for: ${condition})` : ''}`, kind: 'confirmed' },
    mutate: async (freight) => {
      freight.deferredUntil = deferUntil;
      freight.deferCondition = condition || undefined;
      return { deferUntil: slotDate(deferUntil), condition: condition || undefined };
    },
  });
};

/** PUT /api/freight/:id/resume — operator returns a deferred booking to the review queue. */
export const resumeBooking = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const note = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'resume',
    verb: 'resume',
    targetStatus: 'pending',
    reason: note || undefined,
    event: { text: 'Deferred booking returned to review', kind: 'confirmed' },
    mutate: async (freight) => {
      freight.deferredUntil = undefined;
      freight.deferCondition = undefined;
    },
  });
};

// ─── Customer actions ───────────────────────────────────────────────────────

/** PUT /api/freight/:id/respond-info — customer answers the operator's information request. */
export const respondInfo = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const response = requireReason(req, res, 'response');
  if (response === null) return;
  await runTransition(req, res, next, {
    actor: 'customer',
    customerAccess: 'view',
    action: 'respond-info',
    verb: 'respond to',
    targetStatus: 'pending',
    reason: response,
    event: { text: 'Customer responded to information request', kind: 'confirmed' },
    mutate: async (freight) => {
      const open = [...freight.infoRequests].reverse().find((r) => !r.respondedAt);
      if (!open) throw new HttpError('There is no open information request.', 409);
      open.response = response;
      open.respondedAt = new Date();
      freight.markModified('infoRequests');
    },
  });
};

/**
 * PUT /api/freight/:id/offer/accept — customer accepts the operator's offer.
 * The booking becomes approved on the operator's offered terms; the station slot
 * reservation is moved to the offered date and quantity in the same transaction.
 */
export const acceptOffer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  await runTransition(req, res, next, {
    actor: 'customer',
    action: 'accept-offer',
    verb: 'accept the offer for',
    targetStatus: 'approved',
    event: { text: 'Customer accepted revised offer', kind: 'confirmed' },
    mutate: async (freight, session) => {
      const offer = openOfferFor(freight, req, 'revision');

      const oldDate = freight.preferredDate ? slotDate(freight.preferredDate) : null;
      const newDate = slotDate(offer.offeredDispatchDate);
      if (oldDate) await releaseStationSlotCapacity(freight.sourceStation, oldDate, freight.quantity, session);
      const reservation = await reserveStationSlotCapacity(freight.sourceStation, newDate, offer.offeredQuantity, session);
      if (!reservation.success) {
        throw new HttpError(reservation.message || 'Station capacity for the offered date is no longer available.', reservation.statusCode || 409);
      }

      freight.requestedQuantity = freight.requestedQuantity ?? freight.quantity;
      freight.requestedDispatchDate = freight.requestedDispatchDate ?? freight.preferredDate;
      freight.quantity = offer.offeredQuantity;
      freight.preferredDate = offer.offeredDispatchDate;
      if (offer.offeredEstimatedDelivery) freight.estimatedDelivery = offer.offeredEstimatedDelivery;
      if (offer.estimatedCost !== undefined) freight.estimatedCost = offer.estimatedCost;
      offer.response = 'accepted';
      offer.respondedAt = new Date();
      offer.respondedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
      freight.markModified('currentOffer');
      if (offer.offeredEstimatedDelivery) {
        freight.trackingEvents.push({
          event: 'Estimated delivery set from accepted offer',
          timestamp: offer.offeredEstimatedDelivery,
          location: freight.destinationStation,
          kind: 'planned',
          source: 'operator-offer',
        });
      }
      return {
        authorizedBy: offer.offeredBy?.toString(),
        offerVersion: offer.version ?? 1,
        quantity: offer.offeredQuantity,
        dispatchDate: newDate,
      };
    },
  });
};

/** PUT /api/freight/:id/offer/decline — customer declines the offer; the booking is cancelled. */
export const declineOffer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const note = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
  await runTransition(req, res, next, {
    actor: 'customer',
    action: 'decline-offer',
    verb: 'decline the offer for',
    targetStatus: 'cancelled',
    reason: note || 'Customer declined the revised offer',
    event: { text: 'Customer declined revised offer; booking cancelled', kind: 'confirmed' },
    mutate: async (freight, session) => {
      const offer = openOfferFor(freight, req, 'revision');
      offer.response = 'declined';
      offer.respondedAt = new Date();
      offer.respondedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
      offer.responseNote = note || undefined;
      freight.markModified('currentOffer');
      await releaseSlot(freight, session);
    },
  });
};

/**
 * PUT /api/freight/:id/offer/request-revision — customer asks the operator to revise the
 * offer instead of accepting or declining it. The booking returns to the review queue.
 */
export const requestOfferRevision = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;
  await runTransition(req, res, next, {
    actor: 'customer',
    customerAccess: 'commit',
    action: 'request-revision',
    verb: 'request a revision for',
    targetStatus: 'pending',
    reason,
    event: { text: `Customer requested a revised offer: ${reason}`, kind: 'confirmed' },
    mutate: async (freight) => {
      const offer = openOfferFor(freight, req, 'any');
      offer.response = 'revision-requested';
      offer.respondedAt = new Date();
      offer.respondedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
      offer.responseNote = reason;
      freight.markModified('currentOffer');
    },
  });
};

// ─── Delayed fulfilment (Await) ─────────────────────────────────────────────

const DAY_MS = 86_400_000;
const shortDay = (d?: Date | string | null) => (d ? formatTimezoneDate(new Date(d), getBookingWindowConfig().timezone) : '');

/** Delivery window for a dispatch date from the planning assessment, or null when it cannot be computed. */
export function deliveryWindowFromPlan(plan: any, dispatch: Date): { earliest: Date; latest?: Date; basis: string } | null {
  const d = plan?.delivery;
  if (!plan?.plannable || !d?.routeFound || !d.distanceKm) return null;
  const hoursAt = (kmph: number) => new Date(dispatch.getTime() + (d.distanceKm / kmph) * 3_600_000);
  if (d.observed?.speedKmph?.fastest && d.observed?.speedKmph?.slowest) {
    return {
      earliest: hoursAt(d.observed.speedKmph.fastest),
      latest: hoursAt(d.observed.speedKmph.slowest),
      basis: `observed speeds of ${d.observed.samples} past transits`,
    };
  }
  return { earliest: new Date(dispatch.getTime() + d.transitHours * 3_600_000), basis: 'planning-speed assumption only' };
}

/** Specific, evidence-based reasons from the planning assessment (never a generic fallback). */
export function delayReasonsFromPlan(plan: any): string[] {
  if (!plan?.plannable) return [];
  const primary = (plan.options || []).find((o: any) => o.wagonType === plan.primaryWagonType);
  const out: string[] = [];
  if (primary) {
    if (primary.shortageAtDispatch > 0) {
      out.push(`${primary.shortageAtDispatch} of ${primary.wagonsRequired} ${primary.wagonType} wagons are not at ${plan.origin} by the requested dispatch date.`);
    }
    if (primary.heldForEarlierBookings > 0) out.push(`${primary.heldForEarlierBookings} suitable wagon(s) are held for earlier approved bookings from ${plan.origin}.`);
    if (primary.positioningMoves > 0) out.push(`${primary.positioningMoves} wagon(s) must be positioned from other stations (${primary.positioningKm} km of empty running).`);
    if (primary.coveredByDispatch?.predicted > 0) out.push(`${primary.coveredByDispatch.predicted} wagon(s) depend on predicted releases, not confirmed availability.`);
    if (primary.fleetShortfall > 0) out.push(`The recorded fleet lacks ${primary.fleetShortfall} compatible wagon(s) even after positioning.`);
    if (primary.earliestCompleteRake) out.push(`The complete rake can be ready around ${shortDay(primary.earliestCompleteRake)} (estimate).`);
  }
  if (plan.yard?.status === 'warning') out.push(`Incoming wagons may exceed the configured yard capacity at ${plan.origin}.`);
  return out;
}

/** Emails the company's decision makers after commit and records the provider's actual result. */
async function emailDelayProposal(freight: IFreightRequest): Promise<void> {
  const offer = freight.currentOffer;
  if (!offer || offer.kind !== 'delay') return;
  const recipients = await User.find(
    freight.companyId
      ? { companyId: freight.companyId, isActive: true, membershipStatus: { $ne: 'removed' }, $or: [{ companyRole: { $in: ['owner', 'admin'] } }, { _id: freight.userId }] }
      : { _id: freight.userId, isActive: true }
  ).select('email').lean();
  const ref = freight.bookingRef || String(freight._id).slice(-6).toUpperCase();
  const text = delayProposalText(ref, offer);
  let delivered = 0;
  let last: ReturnType<typeof describeDelivery> = { provider: emailService.providerName(), delivered: false, note: 'No company recipient with an email address.' };
  for (const r of recipients) {
    try {
      const result = await emailService.sendEmail({
        to: r.email,
        subject: `Booking ${ref}: delayed option needs your response`,
        text,
        html: `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`,
        metadata: { kind: 'delay-proposal', bookingRef: ref },
      });
      last = describeDelivery(result);
      if (last.delivered) delivered++;
    } catch (err: any) {
      last = describeDelivery(null, err?.message);
    }
  }
  await FreightRequest.updateOne(
    { _id: freight._id, 'currentOffer.version': offer.version },
    { $set: { 'currentOffer.emailDelivery': { attempted: recipients.length, delivered, provider: last.provider, note: last.note, at: new Date() } } }
  );
}

/**
 * PUT /api/freight/:id/propose-delay — operator proposes delayed fulfilment (Await) that needs the
 * customer's explicit consent. Body: { reason, proposedDispatchDate? (YYYY-MM-DD; defaults to the
 * planning assessment's earliest complete rake), revisedDeliveryEarliest?, revisedDeliveryLatest?, conditions? }
 * The planning evidence is frozen into the offer so the customer sees what the proposal rests on.
 */
export const proposeDelay = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    sendError(res, 'Invalid booking id', 400);
    return;
  }

  // The same evidence the operator saw: decision engine timeline over the planning assessment.
  let decision: Awaited<ReturnType<typeof getDecisionRecommendation>> = null;
  try {
    decision = await getDecisionRecommendation(req.params.id);
  } catch (e: any) {
    return next(e);
  }
  if (!decision) {
    sendError(res, 'Freight request not found', 404);
    return;
  }
  if (decision.planUnavailable) {
    sendError(res, decision.planUnavailable, 409);
    return;
  }
  const plan: any = decision.plan;
  const primary = plan?.plannable ? plan.options.find((o: any) => o.wagonType === plan.primaryWagonType) : null;
  // Earliest defensible dispatch: last wagon arrival plus any configured formation/loading time.
  // It is a lower bound when a duration is unknown (see timeline.estimateComplete).
  const planReady: Date | null = decision.timeline?.earliestDispatch
    ? new Date(decision.timeline.earliestDispatch)
    : primary?.earliestCompleteRake ? new Date(primary.earliestCompleteRake) : null;

  const rawDispatch = req.body?.proposedDispatchDate || (planReady ? shortDay(planReady) : undefined);
  if (!rawDispatch) {
    sendError(res, 'proposedDispatchDate is required: the planning assessment cannot estimate when the rake will be ready.', 400);
    return;
  }
  const window = validateBookingWindow(rawDispatch);
  if (!window.valid) {
    sendError(res, `proposedDispatchDate: ${window.message || 'invalid date'}`, window.statusCode || 400);
    return;
  }
  const proposed = window.parsedDate!;

  const parseOptional = (value: unknown, field: string): Date | undefined | null => {
    if (value === undefined || value === null || value === '') return undefined;
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) {
      sendError(res, `${field} must be a valid date.`, 400);
      return null;
    }
    if (d.getTime() < proposed.getTime()) {
      sendError(res, `${field} cannot be before the proposed dispatch date.`, 400);
      return null;
    }
    return d;
  };
  const earliestIn = parseOptional(req.body?.revisedDeliveryEarliest, 'revisedDeliveryEarliest');
  if (earliestIn === null) return;
  const latestIn = parseOptional(req.body?.revisedDeliveryLatest, 'revisedDeliveryLatest');
  if (latestIn === null) return;
  if (earliestIn && latestIn && latestIn.getTime() < earliestIn.getTime()) {
    sendError(res, 'revisedDeliveryLatest cannot be before revisedDeliveryEarliest.', 400);
    return;
  }
  const conditions = typeof req.body?.conditions === 'string' ? req.body.conditions.trim().slice(0, 1000) : '';

  const fromPlan = deliveryWindowFromPlan(plan, proposed);
  const operatorWindow = Boolean(earliestIn || latestIn);
  // The default date is only "not before" when a step before departure has no recorded duration;
  // a date the operator enters is their own commitment.
  const lowerBound = !req.body?.proposedDispatchDate && Boolean(decision.timeline) && !decision.timeline.estimateComplete;
  const revisedEarliest = operatorWindow ? earliestIn : fromPlan?.earliest;
  // A lower-bound dispatch gives no upper bound for delivery.
  const revisedLatest = operatorWindow ? latestIn : lowerBound ? undefined : fromPlan?.latest;
  const estimateBasis: 'planning-assessment' | 'operator-entered' | 'not-calculable' =
    operatorWindow ? 'operator-entered' : fromPlan ? 'planning-assessment' : 'not-calculable';
  const assumptions = [
    ...(lowerBound ? [`Dispatch and delivery are "not before" dates: ${decision.timeline.excludedSteps.join(', ')} have no recorded duration.`] : []),
    ...(plan?.assumptions || []).slice(0, 2),
    ...(fromPlan ? [`Delivery window based on ${fromPlan.basis}.`] : []),
    ...(!lowerBound && decision.timeline?.excludedSteps?.length ? [`Excludes ${decision.timeline.excludedSteps.join(', ')} (no recorded durations).`] : []),
    ...(primary?.coveredByDispatch?.predicted ? ['Predicted wagon releases may not happen on time.'] : []),
  ];
  const unavailableData = [...new Set([...(plan?.notModelled || []), ...(decision.missingData || [])])];

  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'propose-delay',
    verb: 'propose a delayed option for',
    targetStatus: 'offered',
    reason,
    event: { text: `Delayed option proposed: dispatch ${shortDay(proposed)} (${reason})`, kind: 'planned' },
    mutate: async (freight) => {
      const originalDispatch = freight.requestedDispatchDate ?? freight.preferredDate;
      if (!originalDispatch) {
        throw new HttpError('No requested dispatch date is recorded for this booking, so a delay cannot be measured. Request the date from the customer, or make a revised offer with a dispatch date.', 409);
      }
      if (shortDay(proposed) <= shortDay(originalDispatch)) {
        throw new HttpError(`A delayed option must move dispatch later than requested (${shortDay(originalDispatch)}); use a revised offer otherwise.`, 400);
      }
      const delayDays = Math.round((Date.parse(shortDay(proposed)) - Date.parse(shortDay(originalDispatch))) / DAY_MS);
      const version = (freight.offerVersion || 0) + 1;
      freight.offerVersion = version;
      freight.currentOffer = {
        kind: 'delay',
        version,
        offeredQuantity: freight.quantity,
        offeredDispatchDate: proposed,
        offeredEstimatedDelivery: revisedEarliest,
        estimatedCost: freight.estimatedCost,
        reason,
        offeredBy: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
        offeredAt: new Date(),
        responseDeadline: env.DELAY_OFFER_RESPONSE_HOURS ? new Date(Date.now() + env.DELAY_OFFER_RESPONSE_HOURS * 3_600_000) : undefined,
        remindersSent: 0,
        delay: {
          originalDispatchDate: originalDispatch,
          originalRequiredDeliveryDate: freight.requiredDeliveryDate,
          delayDays,
          revisedDeliveryEarliest: revisedEarliest,
          revisedDeliveryLatest: revisedLatest,
          estimateBasis,
          lowerBound: lowerBound || undefined,
          estimateComputedAt: plan.computedAt ? new Date(plan.computedAt) : undefined,
          planEarliestCompleteRake: planReady || undefined,
          operatorOverride: planReady ? shortDay(proposed) < shortDay(planReady) : undefined,
          reasons: delayReasonsFromPlan(plan),
          assumptions,
          unavailableData,
          conditions: conditions || undefined,
        },
      };
      freight.markModified('currentOffer');
      return {
        offerVersion: version,
        proposedDispatchDate: shortDay(proposed),
        delayDays,
        estimateBasis,
        lowerBound,
        operatorOverride: freight.currentOffer.delay!.operatorOverride || false,
        planEarliestCompleteRake: planReady ? shortDay(planReady) : undefined,
      };
    },
    afterCommit: emailDelayProposal,
  });
};

/**
 * PUT /api/freight/:id/delay/accept — customer explicitly agrees to wait. Body: { offerVersion }.
 * Consent is recorded and the station reservation moves to the proposed date; the booking waits
 * for operational approval (agreeing to wait is not railway approval).
 */
export const acceptDelay = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  await runTransition(req, res, next, {
    actor: 'customer',
    customerAccess: 'commit',
    action: 'accept-delay',
    verb: 'agree to wait for',
    targetStatus: 'awaiting-resources',
    event: { text: 'Customer explicitly agreed to wait for the proposed dispatch', kind: 'confirmed' },
    mutate: async (freight, session) => {
      const offer = openOfferFor(freight, req, 'delay', true);
      const oldDate = freight.preferredDate ? slotDate(freight.preferredDate) : null;
      const newDate = slotDate(offer.offeredDispatchDate);
      if (oldDate !== newDate) {
        if (oldDate) await releaseStationSlotCapacity(freight.sourceStation, oldDate, freight.quantity, session);
        const reservation = await reserveStationSlotCapacity(freight.sourceStation, newDate, freight.quantity, session);
        if (!reservation.success) {
          throw new HttpError(reservation.message || 'Station capacity for the proposed date is no longer available.', reservation.statusCode || 409);
        }
      }
      const now = new Date();
      const consentedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
      freight.requestedDispatchDate = freight.requestedDispatchDate ?? freight.preferredDate;
      freight.preferredDate = offer.offeredDispatchDate;
      if (offer.delay?.revisedDeliveryEarliest) freight.estimatedDelivery = offer.delay.revisedDeliveryEarliest;
      offer.response = 'accepted';
      offer.respondedAt = now;
      offer.respondedBy = consentedBy;
      freight.markModified('currentOffer');
      freight.waitAgreement = {
        offerVersion: offer.version ?? 1,
        consentedBy,
        consentedAt: now,
        proposedDispatchDate: offer.offeredDispatchDate,
        lowerBound: offer.delay?.lowerBound || undefined,
        revisedDeliveryEarliest: offer.delay?.revisedDeliveryEarliest,
        revisedDeliveryLatest: offer.delay?.revisedDeliveryLatest,
        conditions: offer.delay?.conditions,
      };
      return { offerVersion: offer.version ?? 1, consent: true, proposedDispatchDate: newDate, previousDispatchDate: oldDate };
    },
    extraNotifications: ['wait-agreed'],
  });
};

/**
 * PUT /api/freight/:id/delay/decline — customer declines waiting. Body: { offerVersion, reason? }.
 * The booking returns to the operator's review queue; it is NOT rejected or cancelled by the click.
 */
export const declineDelay = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const note = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
  await runTransition(req, res, next, {
    actor: 'customer',
    customerAccess: 'commit',
    action: 'decline-delay',
    verb: 'decline waiting for',
    targetStatus: 'pending',
    reason: note || undefined,
    event: { text: `Customer declined the delayed option${note ? `: ${note}` : ''}; back in operator review`, kind: 'confirmed' },
    mutate: async (freight) => {
      const offer = openOfferFor(freight, req, 'delay', true);
      offer.response = 'declined';
      offer.respondedAt = new Date();
      offer.respondedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
      offer.responseNote = note || undefined;
      freight.markModified('currentOffer');
      if (freight.waitAgreement && !freight.waitAgreement.staleAt) {
        freight.waitAgreement.staleAt = new Date();
        freight.waitAgreement.staleReason = 'Customer declined the revised delayed option.';
        freight.markModified('waitAgreement');
      }
      return { offerVersion: offer.version ?? 1, consent: false };
    },
  });
};

/** PUT /api/freight/:id/offer/withdraw — operator withdraws an open offer (e.g. stale or expired). Body: { reason }. */
export const withdrawOffer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;
  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'withdraw-offer',
    verb: 'withdraw the offer for',
    targetStatus: 'pending',
    reason,
    event: { text: `Operator withdrew the open offer: ${reason}`, kind: 'confirmed' },
    mutate: async (freight) => {
      const offer = freight.currentOffer;
      if (!offer || offer.response) throw new HttpError('There is no open offer to withdraw.', 409);
      offer.response = 'withdrawn';
      offer.respondedAt = new Date();
      freight.markModified('currentOffer');
      return { offerVersion: offer.version ?? 1 };
    },
  });
};

/**
 * PUT /api/freight/:id/close — operator reconciles and closes a delivered booking.
 * Refused while any discrepancy is still open. Body: { note? }
 */
export const closeBooking = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : '';
  await runTransition(req, res, next, {
    actor: 'operator',
    action: 'close',
    verb: 'close',
    targetStatus: 'closed',
    reason: note || undefined,
    event: { text: 'Booking reconciled and closed by operator', kind: 'confirmed' },
    mutate: async (freight) => {
      const open = freight.discrepancies.filter((d) => d.status === 'open');
      if (open.length) throw new HttpError(`Resolve the ${open.length} open discrepancy report(s) before closing.`, 409);
      const delivered = freight.deliveryRecord?.deliveredQuantityTonnes;
      const reconciliation = {
        requestedQuantity: freight.requestedQuantity ?? freight.quantity,
        bookedQuantity: freight.quantity,
        deliveredQuantityTonnes: delivered ?? null,
        shortfallTonnes: typeof delivered === 'number' ? Math.max(0, freight.quantity - delivered) : null,
        deliveryRecorded: Boolean(freight.deliveryRecord),
        discrepancies: {
          resolved: freight.discrepancies.filter((d) => d.status === 'resolved').length,
          notUpheld: freight.discrepancies.filter((d) => d.status === 'rejected').length,
        },
      };
      freight.closure = {
        closedAt: new Date(),
        closedBy: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
        note: note || undefined,
        reconciliation,
      };
      return { reconciliation };
    },
  });
};

// ─── Delivery discrepancies ─────────────────────────────────────────────────

const DISCREPANCY_TYPES = ['shortage', 'damage', 'delay', 'documentation', 'other'] as const;
const MAX_OPEN_DISCREPANCIES = 5;

/** Runs a booking mutation in a transaction with audit, for actions that are not status transitions. */
async function runBookingMutation(
  req: Request,
  res: Response,
  next: NextFunction,
  actor: BookingActor,
  mutate: (freight: IFreightRequest, session: mongoose.ClientSession) => Promise<{ audit: Record<string, any>; replayed?: boolean; message: string; status?: number }>
): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    sendError(res, 'Invalid booking id', 400);
    return;
  }
  const session = await mongoose.startSession();
  try {
    let freight: IFreightRequest | null = null;
    let outcome: Awaited<ReturnType<typeof mutate>> | null = null;
    await session.withTransaction(async () => {
      freight = await FreightRequest.findById(req.params.id).session(session);
      if (!freight) throw new HttpError('Freight request not found', 404);
      if (actor === 'customer') assertCustomerAccess(freight, req, 'view');
      outcome = await mutate(freight, session);
      if (outcome.replayed) return;
      await freight.save({ session });
      await AuditLog.create(
        [{
          correlationId: (req.headers?.['x-correlation-id'] as string) || crypto.randomUUID(),
          action: 'UPDATE',
          resource: 'FreightRequest',
          resourceId: freight._id.toString(),
          userId: req.user?.id,
          userRole: req.user?.role,
          userEmail: req.user?.email,
          ipAddress: req.ip,
          endpoint: req.originalUrl,
          method: req.method,
          businessContext: { freightRequestId: freight._id.toString(), station: freight.destinationStation, commodity: freight.commodityType },
          after: outcome.audit,
          retentionCategory: 'standard',
        }],
        { session }
      );
    });
    const done = outcome as Awaited<ReturnType<typeof mutate>> | null;
    sendSuccess(res, { freight, ...(done?.replayed ? { replayed: true } : {}) }, done?.message || 'Updated', done?.status || 200);
  } catch (e: any) {
    if (e instanceof HttpError || e?.statusCode) {
      sendError(res, e.message, e.statusCode);
      return;
    }
    next(e);
  } finally {
    await session.endSession();
  }
}

/**
 * POST /api/freight/:id/discrepancies — customer reports a delivery discrepancy.
 * Body: { type: shortage|damage|delay|documentation|other, description, claimedQuantityTonnes? }
 * Delay may be reported while in transit; every other type needs a recorded delivery.
 */
export const reportDiscrepancy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { type, claimedQuantityTonnes } = req.body || {};
  if (!DISCREPANCY_TYPES.includes(type)) {
    sendError(res, `type must be one of: ${DISCREPANCY_TYPES.join(', ')}`, 400);
    return;
  }
  const description = requireReason(req, res, 'description');
  if (description === null) return;
  let claimed: number | undefined;
  if (claimedQuantityTonnes !== undefined && claimedQuantityTonnes !== null && claimedQuantityTonnes !== '') {
    claimed = Number(claimedQuantityTonnes);
    if (!Number.isFinite(claimed) || claimed < 0 || claimed > 100000) {
      sendError(res, 'claimedQuantityTonnes must be a number between 0 and 100000.', 400);
      return;
    }
  }
  const idempotencyKey = getIdempotencyKey(req);

  await runBookingMutation(req, res, next, 'customer', async (freight, session) => {
    if (idempotencyKey) {
      const existing = freight.discrepancies.find((d) => d.idempotencyKey === idempotencyKey);
      if (existing) return { audit: {}, replayed: true, message: 'Discrepancy already reported' };
    }
    const allowed = freight.status === 'delivered' || (freight.status === 'in-transit' && type === 'delay');
    if (!allowed) {
      throw new HttpError(
        type === 'delay'
          ? 'Delays can be reported once the consignment is in transit or delivered.'
          : 'This discrepancy can be reported only after delivery has been recorded.',
        409
      );
    }
    if (freight.discrepancies.filter((d) => d.status === 'open').length >= MAX_OPEN_DISCREPANCIES) {
      throw new HttpError(`A booking can have at most ${MAX_OPEN_DISCREPANCIES} open discrepancy reports.`, 409);
    }
    freight.discrepancies.push({
      type,
      description,
      claimedQuantityTonnes: claimed,
      reportedBy: req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined,
      reportedAt: new Date(),
      status: 'open',
      idempotencyKey,
    } as any);
    const added = freight.discrepancies[freight.discrepancies.length - 1];
    freight.trackingEvents.push({
      event: `Customer reported ${type} discrepancy`,
      timestamp: new Date(),
      location: freight.destinationStation,
      kind: 'confirmed',
      source: 'customer-portal',
    });
    await notifyBookingEvent(freight, 'discrepancy-reported', `${String(added._id)}:reported`, `${type}: ${description}`, session);
    return {
      audit: { discrepancy: 'reported', discrepancyId: String(added._id), type, claimedQuantityTonnes: claimed },
      message: 'Discrepancy reported',
      status: 201,
    };
  });
};

/**
 * PUT /api/freight/:id/discrepancies/:discrepancyId/resolve — operator closes a report.
 * Body: { outcome: 'resolved' | 'rejected', resolution }
 */
export const resolveDiscrepancy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const outcome = req.body?.outcome;
  if (outcome !== 'resolved' && outcome !== 'rejected') {
    sendError(res, "outcome must be 'resolved' or 'rejected'", 400);
    return;
  }
  const resolution = requireReason(req, res, 'resolution');
  if (resolution === null) return;
  if (!mongoose.Types.ObjectId.isValid(req.params.discrepancyId)) {
    sendError(res, 'Invalid discrepancy id', 400);
    return;
  }

  await runBookingMutation(req, res, next, 'operator', async (freight, session) => {
    const disc = freight.discrepancies.id(req.params.discrepancyId);
    if (!disc) throw new HttpError('Discrepancy not found', 404);
    if (disc.status !== 'open') {
      if (disc.status === outcome && disc.resolution === resolution) {
        return { audit: {}, replayed: true, message: 'Discrepancy already closed' };
      }
      throw new HttpError(`Discrepancy is already ${disc.status}.`, 409);
    }
    disc.status = outcome;
    disc.resolution = resolution;
    disc.resolvedAt = new Date();
    disc.resolvedBy = req.user?.id ? new mongoose.Types.ObjectId(req.user.id) : undefined;
    freight.trackingEvents.push({
      event: `Operator ${outcome} ${disc.type} discrepancy`,
      timestamp: new Date(),
      location: freight.destinationStation,
      kind: 'confirmed',
      source: 'operator-portal',
    });
    await notifyBookingEvent(freight, 'discrepancy-resolved', `${String(disc._id)}:${outcome}`, resolution, session);
    return {
      audit: { discrepancy: outcome, discrepancyId: String(disc._id), resolution },
      message: `Discrepancy ${outcome}`,
    };
  });
};

/** PUT /api/freight/:id/cancel — customer withdraws a booking that has not been approved. */
export const cancelBooking = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const reason = requireReason(req, res);
  if (reason === null) return;
  await runTransition(req, res, next, {
    actor: 'customer',
    action: 'cancel',
    verb: 'cancel',
    targetStatus: 'cancelled',
    reason,
    event: { text: `Booking cancelled by customer: ${reason}`, kind: 'confirmed' },
    mutate: async (freight, session) => {
      await releaseSlot(freight, session);
    },
  });
};
