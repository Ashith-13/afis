/**
 * Operator request workspace (one booking, everything needed to decide) and the overall
 * approved / awaiting / rejected distribution. Operator-only; computed from persisted records.
 */
import mongoose from 'mongoose';
import FreightRequest, { FreightStatus } from '../models/FreightRequest';
import Company from '../models/Company';
import User from '../models/User';
import Notification from '../models/Notification';
import { getDecisionRecommendation } from './decisionRecommendationService';
import { getDecisionContext, outstandingActionFor, missingInfoFor, exceptionsFor } from './operatorQueueService';

export async function getBookingWorkspace(bookingId: string, now: Date = new Date()) {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
  const booking = await FreightRequest.findById(bookingId);
  if (!booking) return null;

  const [decision, context, company] = await Promise.all([
    getDecisionRecommendation(bookingId, now),
    getDecisionContext(bookingId, now),
    booking.companyId ? Company.findById(booking.companyId).lean() : Promise.resolve(null),
  ]);

  // Name the people in the history (operators and company users) without exposing anything else.
  const actorIds = [...new Set([
    ...booking.decisions.map((d) => d.actorId?.toString()).filter(Boolean),
    booking.waitAgreement?.consentedBy?.toString(),
    booking.currentOffer?.respondedBy?.toString(),
    booking.userId?.toString(),
  ].filter(Boolean))] as string[];
  const actors = actorIds.length ? await User.find({ _id: { $in: actorIds } }).select('name email role').lean() : [];
  const actorName = new Map(actors.map((a: any) => [String(a._id), `${a.name} (${a.role})`]));
  const creator: any = actors.find((a: any) => String(a._id) === booking.userId?.toString());

  const notifications = await Notification.find({ freightRequestId: booking._id })
    .sort({ createdAt: -1 })
    .limit(30)
    .select('audience type title message actionRequired resolvedAt createdAt')
    .lean();

  const { plan, ...recommendation } = (decision || {}) as any;
  const b = booking.toObject();
  return {
    booking: {
      _id: b._id,
      bookingRef: b.bookingRef,
      status: b.status,
      statusLabel: recommendation.statusLabel || b.status,
      outstandingAction: outstandingActionFor(booking),
      exceptions: exceptionsFor(booking, now),
      missingInfo: missingInfoFor(booking),
      commodityType: b.commodityType,
      quantity: b.quantity,
      requestedQuantity: b.requestedQuantity,
      unit: b.unit,
      sourceStation: b.sourceStation,
      destinationStation: b.destinationStation,
      requestedDispatchDate: b.requestedDispatchDate || b.preferredDate,
      currentDispatchDate: b.preferredDate,
      requiredDeliveryDate: b.requiredDeliveryDate,
      priority: b.priority,
      handlingRequirements: b.handlingRequirements,
      specialInstructions: b.specialInstructions,
      estimatedCost: b.estimatedCost,
      tariffNote: b.tariffBreakdown ? 'Indicative AFIS rate table; not an official railway tariff.' : null,
      infoRequests: b.infoRequests,
      currentOffer: b.currentOffer,
      waitAgreement: b.waitAgreement,
      deferredUntil: b.deferredUntil,
      deferCondition: b.deferCondition,
      discrepancies: b.discrepancies,
      planEstimate: b.planEstimate,
      createdAt: b.createdAt,
      createdBy: creator ? { name: creator.name, email: creator.email } : null,
      documents: [
        { type: 'booking-summary', label: 'Booking summary' },
        ...(b.deliveryRecord ? [{ type: 'delivery-record', label: 'Delivery record' }] : []),
      ],
    },
    company: company
      ? {
          name: (company as any).name,
          customerId: (company as any).customerId,
          verificationStatus: (company as any).verificationStatus,
          verifiedAt: (company as any).verifiedAt,
          businessRegistrationNumber: (company as any).businessRegistrationNumber,
          taxIdentifier: (company as any).taxIdentifier,
          kind: (company as any).kind,
        }
      : context?.customer
        ? { name: (context.customer as any).company || (context.customer as any).name, verificationStatus: (context.customer as any).companyVerificationStatus || 'unverified', legacy: true }
        : null,
    customerHistory: context?.customer ? (context.customer as any).bookingsByStatus : {},
    urgency: context?.urgency,
    recommendation,
    plan,
    history: {
      decisions: b.decisions.map((d: any) => ({ ...d, actor: d.actorId ? actorName.get(String(d.actorId)) || d.actorRole : d.actorRole })),
      events: [...b.trackingEvents].sort((x: any, y: any) => new Date(y.timestamp).getTime() - new Date(x.timestamp).getTime()),
      consent: b.waitAgreement ? { ...b.waitAgreement, consentedByName: actorName.get(String(b.waitAgreement.consentedBy)) } : null,
      notifications,
    },
    generatedAt: now.toISOString(),
  };
}

/**
 * Mutually exclusive distribution of requests created in the reporting period:
 *   approved = approved, in-transit, delivered, closed (accepted for fulfilment, including accepted revised offers)
 *   awaiting = pending, info-requested, offered, deferred, awaiting-resources (no final decision yet)
 *   rejected = rejected by the railway
 * Cancelled bookings (customer withdrew) are excluded from the denominator and reported separately.
 */
export const DECISION_CATEGORIES: Record<'approved' | 'awaiting' | 'rejected', FreightStatus[]> = {
  approved: ['approved', 'in-transit', 'delivered', 'closed'],
  awaiting: ['pending', 'info-requested', 'offered', 'deferred', 'awaiting-resources'],
  rejected: ['rejected'],
};

export async function getDecisionSummary(days: number | null, now: Date = new Date()) {
  const from = days ? new Date(now.getTime() - days * 86_400_000) : null;
  const match = from ? { createdAt: { $gte: from } } : {};
  const rows = await FreightRequest.aggregate([{ $match: match }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  const byStatus: Record<string, number> = Object.fromEntries(rows.map((r: any) => [r._id, r.n]));
  const count = (statuses: FreightStatus[]) => statuses.reduce((s, st) => s + (byStatus[st] || 0), 0);
  const approved = count(DECISION_CATEGORIES.approved);
  const awaiting = count(DECISION_CATEGORIES.awaiting);
  const rejected = count(DECISION_CATEGORIES.rejected);
  const denominator = approved + awaiting + rejected;
  const pct = (n: number) => (denominator ? Math.round((n / denominator) * 1000) / 10 : null);
  return {
    period: from ? { days, from: from.toISOString(), to: now.toISOString(), basis: 'booking creation date' } : { days: null, basis: 'all bookings' },
    denominator,
    categories: {
      approved: { count: approved, percent: pct(approved), statuses: DECISION_CATEGORIES.approved },
      awaiting: { count: awaiting, percent: pct(awaiting), statuses: DECISION_CATEGORIES.awaiting },
      rejected: { count: rejected, percent: pct(rejected), statuses: DECISION_CATEGORIES.rejected },
    },
    excluded: { cancelled: byStatus.cancelled || 0, note: 'Cancelled by the customer: excluded from the denominator.' },
    byStatus,
    definition: 'Each booking counts once, by its current status. Approved includes bookings approved via an accepted revised offer. Percentages are null when no booking falls in the period. These are historical shares, not a probability for any booking.',
  };
}
