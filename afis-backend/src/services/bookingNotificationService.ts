import mongoose from 'mongoose';
import Notification, { NotificationAudience } from '../models/Notification';

/**
 * Turns booking events into in-app notifications.
 *
 * Every write is an upsert keyed on a deterministic dedupeKey, executed inside the
 * caller's transaction: the notification exists if and only if the event committed,
 * and a retried request or a concurrent writer cannot create a second copy.
 */

export type BookingEvent =
  | 'approve'
  | 'reject'
  | 'request-info'
  | 'respond-info'
  | 'offer'
  | 'accept-offer'
  | 'decline-offer'
  | 'defer'
  | 'resume'
  | 'cancel'
  | 'dispatch'
  | 'deliver'
  | 'discrepancy-reported'
  | 'discrepancy-resolved'
  | 'request-revision'
  | 'close'
  | 'payment-captured'
  | 'payment-failed'
  | 'propose-delay'
  | 'accept-delay'
  | 'wait-agreed'
  | 'decline-delay'
  | 'withdraw-offer'
  | 'offer-reminder'
  | 'offer-expired'
  | 'offer-expired-customer'
  | 'estimate-changed'
  | 'estimate-changed-customer'
  | 'resources-ready';

interface BookingLike {
  _id: mongoose.Types.ObjectId | string;
  userId?: mongoose.Types.ObjectId | string | { _id?: unknown };
  companyId?: mongoose.Types.ObjectId | string | { _id?: unknown };
  bookingRef?: string;
  deferredUntil?: Date;
  currentOffer?: any;
  waitAgreement?: any;
}

const day = (d?: Date | string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null;
const dayTime = (d?: Date | string | null) =>
  d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : null;

/** Everything the customer needs to decide on a delayed option, in one message. */
export function delayProposalText(ref: string, offer: any): string {
  const d = offer?.delay || {};
  const parts = [
    `Booking ${ref}: the railway proposes a later dispatch because the original dates may not be achievable.`,
    `Reason: ${offer?.reason}.`,
    d.reasons?.length ? `Planning findings: ${d.reasons.slice(0, 3).join(' ')}` : null,
    `Your required delivery date: ${day(d.originalRequiredDeliveryDate) || 'not recorded'}. Requested dispatch: ${day(d.originalDispatchDate)}.`,
    d.lowerBound
      ? `Proposed dispatch: not before ${day(offer?.offeredDispatchDate)} (at least ${d.delayDays} day(s) later than requested; some preparation times are not yet known).`
      : `Proposed dispatch: ${day(offer?.offeredDispatchDate)} (${d.delayDays} day(s) later than requested).`,
    d.revisedDeliveryEarliest
      ? d.lowerBound && !d.revisedDeliveryLatest
        ? `Revised delivery: not before ${day(d.revisedDeliveryEarliest)}; no latest date can be given yet (estimate, not a guarantee).`
        : `Revised delivery estimate: ${day(d.revisedDeliveryEarliest)}${d.revisedDeliveryLatest ? ` to ${day(d.revisedDeliveryLatest)}` : ' (no upper bound can be given)'} (${d.estimateBasis === 'operator-entered' ? 'entered by the operator' : 'estimate, not a guarantee'}).`
      : 'A revised delivery window cannot be calculated from the available data.',
    // Kept short so the deadline and actions survive the 2,000-character limit; the portal shows all.
    d.assumptions?.length ? `Assumptions: ${d.assumptions.slice(0, 3).join(' ')}` : null,
    d.unavailableData?.length ? `Not available to AFIS: ${d.unavailableData.slice(0, 3).join(' ')}` : null,
    d.conditions ? `Conditions: ${d.conditions}` : null,
    offer?.responseDeadline ? `Please respond by ${dayTime(offer.responseDeadline)}.` : 'No response deadline applies.',
    'Accept or decline the wait on the tracking page. Agreeing to wait is not yet railway approval.',
  ];
  return parts.filter(Boolean).join(' ');
}

interface Template {
  audience: NotificationAudience;
  title: string;
  message: (ref: string, reason?: string, booking?: BookingLike) => string;
  actionRequired: boolean;
}

const TEMPLATES: Partial<Record<BookingEvent, Template>> = {
  'request-info': {
    audience: 'user', actionRequired: true, title: 'Information requested',
    message: (ref, reason) => `The operator needs more information for booking ${ref}: ${reason}`,
  },
  offer: {
    audience: 'user', actionRequired: true, title: 'Revised offer to review',
    message: (ref, reason) => `A revised offer was issued for booking ${ref}. Reason: ${reason}`,
  },
  defer: {
    audience: 'user', actionRequired: false, title: 'Review deferred',
    message: (ref, reason) => `Review of booking ${ref} was deferred. Reason: ${reason}`,
  },
  approve: {
    audience: 'user', actionRequired: false, title: 'Booking approved',
    message: (ref) => `Booking ${ref} was approved.`,
  },
  reject: {
    audience: 'user', actionRequired: false, title: 'Booking rejected',
    message: (ref, reason) => `Booking ${ref} was rejected. Reason: ${reason}`,
  },
  dispatch: {
    audience: 'user', actionRequired: false, title: 'Consignment dispatched',
    message: (ref) => `Booking ${ref} was recorded as dispatched by the operator.`,
  },
  deliver: {
    audience: 'user', actionRequired: false, title: 'Consignment delivered',
    message: (ref) => `Booking ${ref} was recorded as delivered. Report any shortage or damage from the tracking page.`,
  },
  'discrepancy-resolved': {
    audience: 'user', actionRequired: false, title: 'Discrepancy closed',
    message: (ref, reason) => `Your discrepancy report on booking ${ref} was closed: ${reason}`,
  },
  'respond-info': {
    audience: 'operators', actionRequired: true, title: 'Customer responded',
    message: (ref) => `The customer answered the information request on booking ${ref}; it is back in review.`,
  },
  'accept-offer': {
    audience: 'operators', actionRequired: false, title: 'Offer accepted',
    message: (ref) => `The customer accepted the revised offer on booking ${ref}.`,
  },
  'decline-offer': {
    audience: 'operators', actionRequired: false, title: 'Offer declined',
    message: (ref, reason) => `The customer declined the revised offer on booking ${ref}${reason ? `: ${reason}` : '.'}`,
  },
  cancel: {
    audience: 'operators', actionRequired: false, title: 'Booking cancelled',
    message: (ref, reason) => `The customer cancelled booking ${ref}: ${reason}`,
  },
  close: {
    audience: 'user', actionRequired: false, title: 'Booking closed',
    message: (ref, reason) => `Booking ${ref} was reconciled and closed${reason ? `: ${reason}` : '.'}`,
  },
  'payment-captured': {
    audience: 'user', actionRequired: false, title: 'Payment confirmed by provider',
    message: (ref, reason) => `The payment provider confirmed a payment for booking ${ref}${reason ? ` (${reason})` : ''}.`,
  },
  'payment-failed': {
    audience: 'user', actionRequired: true, title: 'Payment failed',
    message: (ref, reason) => `A payment for booking ${ref} failed${reason ? `: ${reason}` : '.'} You can try again.`,
  },
  'request-revision': {
    audience: 'operators', actionRequired: true, title: 'Customer requested a revised offer',
    message: (ref, reason) => `The customer asked for changes to the offer on booking ${ref}: ${reason}`,
  },
  'discrepancy-reported': {
    audience: 'operators', actionRequired: true, title: 'Delivery discrepancy reported',
    message: (ref, reason) => `A discrepancy was reported on booking ${ref}: ${reason}`,
  },
  'propose-delay': {
    audience: 'user', actionRequired: true, title: 'Delayed option to review',
    message: (ref, _reason, booking) => delayProposalText(ref, booking?.currentOffer),
  },
  'accept-delay': {
    audience: 'operators', actionRequired: true, title: 'Customer agreed to wait',
    message: (ref, _reason, booking) =>
      `The customer explicitly agreed to wait on booking ${ref} (proposed dispatch ${day(booking?.waitAgreement?.proposedDispatchDate)}). Operational approval is still required once wagons and resources are ready.`,
  },
  'wait-agreed': {
    audience: 'user', actionRequired: false, title: 'Waiting agreed',
    message: (ref, _reason, booking) =>
      `You agreed to wait on booking ${ref} for a dispatch around ${day(booking?.waitAgreement?.proposedDispatchDate)}. This is not yet railway approval: the operator approves once wagons and resources are confirmed, and you will be told if the estimate changes.`,
  },
  'decline-delay': {
    audience: 'operators', actionRequired: true, title: 'Customer declined the delayed option',
    message: (ref, reason) =>
      `The customer declined the delayed option on booking ${ref}${reason ? `: ${reason}` : '.'} The booking is back in review: approve, offer an alternative, or reject with a reason.`,
  },
  'withdraw-offer': {
    audience: 'user', actionRequired: false, title: 'Offer withdrawn',
    message: (ref, reason) => `The operator withdrew the open offer on booking ${ref}: ${reason}. A new offer or decision will follow.`,
  },
  'offer-reminder': {
    audience: 'user', actionRequired: true, title: 'Reminder: offer awaiting your response',
    message: (ref, _reason, booking) =>
      `Booking ${ref} has an offer awaiting your response${booking?.currentOffer?.responseDeadline ? ` by ${dayTime(booking.currentOffer.responseDeadline)}` : ''}. Open the tracking page to accept or decline.`,
  },
  'offer-expired': {
    audience: 'operators', actionRequired: true, title: 'Offer response deadline passed',
    message: (ref) =>
      `The customer did not respond to the offer on booking ${ref} by the deadline. Silence is not consent: re-offer, withdraw, or decide.`,
  },
  'offer-expired-customer': {
    audience: 'user', actionRequired: false, title: 'Offer expired',
    message: (ref) => `The response deadline for the offer on booking ${ref} has passed. The operator will contact you with a new offer or decision.`,
  },
  'estimate-changed': {
    audience: 'operators', actionRequired: true, title: 'Planning estimate changed',
    message: (ref, reason) => `The planning estimate for booking ${ref} changed: ${reason}`,
  },
  'estimate-changed-customer': {
    audience: 'user', actionRequired: false, title: 'Estimate for your booking changed',
    message: (ref, reason) => `The estimate behind the offer or wait on booking ${ref} changed: ${reason} The operator will send an updated proposal; nothing changes without your consent.`,
  },
  'resources-ready': {
    audience: 'operators', actionRequired: true, title: 'Resources ready for approval',
    message: (ref, reason) => `Booking ${ref} (customer agreed to wait): ${reason} Review and approve when confirmed.`,
  },
};

function companyOf(booking: BookingLike): mongoose.Types.ObjectId | undefined {
  const raw: any = booking.companyId && typeof booking.companyId === 'object' && '_id' in (booking.companyId as any)
    ? (booking.companyId as any)._id
    : booking.companyId;
  return raw && mongoose.Types.ObjectId.isValid(String(raw)) ? new mongoose.Types.ObjectId(String(raw)) : undefined;
}

function ownerId(booking: BookingLike): mongoose.Types.ObjectId | undefined {
  const raw: any = booking.userId && typeof booking.userId === 'object' && '_id' in (booking.userId as any)
    ? (booking.userId as any)._id
    : booking.userId;
  return raw && mongoose.Types.ObjectId.isValid(String(raw)) ? new mongoose.Types.ObjectId(String(raw)) : undefined;
}

/**
 * Records the notification for a booking event (if the event has one) and clears the
 * other party's open action items on that booking, because acting on it answers them.
 *
 * @param eventKey unique per occurrence (e.g. the decision index or discrepancy id)
 */
export async function notifyBookingEvent(
  booking: BookingLike,
  event: BookingEvent,
  eventKey: string,
  reason: string | undefined,
  session?: mongoose.ClientSession,
  options: { clear?: boolean } = {}
): Promise<void> {
  const freightRequestId = new mongoose.Types.ObjectId(String(booking._id));
  const ref = booking.bookingRef || String(booking._id).slice(-6).toUpperCase();
  const template = TEMPLATES[event];
  // Templates say 'user' for "the customer side"; the acting party is the other side.
  const actorSide: 'customer' | 'operators' | null = template
    ? template.audience === 'user' ? 'operators' : 'customer'
    : null;

  // The acting party has dealt with whatever was waiting on them for this booking.
  // System-generated notices (reminders, re-evaluation) and secondary notices pass clear: false.
  const clearSide = options.clear === false ? null : actorSide ?? (event === 'resume' ? 'operators' : null);
  if (clearSide) {
    await Notification.updateMany(
      {
        freightRequestId,
        audience: clearSide === 'operators' ? 'operators' : { $in: ['company', 'user'] },
        actionRequired: true,
        resolvedAt: { $exists: false },
      },
      { $set: { resolvedAt: new Date() } },
      session ? { session } : {}
    );
  }

  if (!template) return;

  // Customer-side notifications go to the whole owning company when there is one.
  let audience: NotificationAudience = 'operators';
  let userId: mongoose.Types.ObjectId | undefined;
  let companyId: mongoose.Types.ObjectId | undefined;
  if (template.audience === 'user') {
    companyId = companyOf(booking);
    if (companyId) {
      audience = 'company';
    } else {
      userId = ownerId(booking);
      if (!userId) return;
      audience = 'user';
    }
  }

  const dedupeKey = `${freightRequestId.toString()}:${event}:${eventKey}`;
  await Notification.updateOne(
    { dedupeKey },
    {
      $setOnInsert: {
        audience,
        userId,
        companyId,
        freightRequestId,
        bookingRef: booking.bookingRef,
        type: event,
        title: template.title,
        message: template.message(ref, reason, booking).slice(0, 2000),
        actionRequired: template.actionRequired,
        dedupeKey,
        createdAt: new Date(),
      },
    },
    { upsert: true, ...(session ? { session } : {}) }
  );
}
