/**
 * Follow-up and re-evaluation for offers and waiting bookings.
 *
 * Runs on the scheduled-jobs interval (ENABLE_SCHEDULED_JOBS, REEVALUATION_INTERVAL_MINUTES) and on
 * demand from operators. Its only data source is AFIS's own records (operator-entered / imported
 * wagon data); it is not live railway monitoring.
 *
 *  - Reminders: only when OFFER_REMINDER_HOURS is configured; one per interval, deduplicated.
 *  - Deadlines: only when an offer carries one (DELAY_OFFER_RESPONSE_HOURS). On expiry the booking
 *    stays awaiting the customer, the offer can no longer be accepted, and operators are alerted.
 *    Silence is never consent.
 *  - Re-evaluation: bookings waiting on a delayed option (open offer or agreed wait) are re-planned;
 *    a materially later estimate marks the offer / agreement stale (renewed consent needed) and
 *    notifies both sides; a covered rake on an agreed wait alerts operators that approval can proceed.
 *
 * Every write is guarded on the version/status it read, so a concurrent decision wins and the job
 * skips that booking rather than overwriting it.
 */
import FreightRequest from '../models/FreightRequest';
import env from '../config/env';
import logger from '../utils/logger';
import { notifyBookingEvent } from './bookingNotificationService';
import { getDecisionRecommendation } from './decisionRecommendationService';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const SOURCE = 're-evaluation job (AFIS records; not live railway data)';

export async function expireOverdueOffers(now: Date = new Date()): Promise<number> {
  const due = await FreightRequest.find({
    status: 'offered',
    'currentOffer.response': { $exists: false },
    'currentOffer.expiredAt': { $exists: false },
    'currentOffer.responseDeadline': { $lte: now },
  }).select('_id bookingRef userId companyId currentOffer sourceStation');
  let expired = 0;
  for (const b of due) {
    const version = b.currentOffer?.version ?? 1;
    const updated = await FreightRequest.findOneAndUpdate(
      { _id: b._id, status: 'offered', 'currentOffer.version': b.currentOffer?.version, 'currentOffer.expiredAt': { $exists: false }, 'currentOffer.response': { $exists: false } },
      {
        $set: { 'currentOffer.expiredAt': now },
        $push: { trackingEvents: { event: `Offer v${version} response deadline passed without a response (not treated as consent)`, timestamp: now, location: b.sourceStation, kind: 'confirmed', source: SOURCE } },
      },
      { new: true }
    );
    if (!updated) continue;
    expired++;
    await notifyBookingEvent(updated, 'offer-expired', `v${version}`, undefined, undefined, { clear: false });
    await notifyBookingEvent(updated, 'offer-expired-customer', `v${version}`, undefined, undefined, { clear: false });
  }
  return expired;
}

export async function sendOfferReminders(now: Date = new Date()): Promise<number> {
  const every = env.OFFER_REMINDER_HOURS;
  if (!every) return 0; // reminders are a configured business rule, not a default
  const open = await FreightRequest.find({
    status: 'offered',
    'currentOffer.kind': 'delay',
    'currentOffer.response': { $exists: false },
    'currentOffer.expiredAt': { $exists: false },
    'currentOffer.staleAt': { $exists: false },
  }).select('_id bookingRef userId companyId currentOffer');
  let sent = 0;
  for (const b of open) {
    const offer = b.currentOffer!;
    if (offer.responseDeadline && offer.responseDeadline.getTime() <= now.getTime()) continue;
    const since = (offer.lastReminderAt || offer.offeredAt).getTime();
    if (now.getTime() - since < every * HOUR_MS) continue;
    const n = (offer.remindersSent || 0) + 1;
    // Guard on the value read: two job runs cannot both send reminder n.
    const updated = await FreightRequest.findOneAndUpdate(
      { _id: b._id, 'currentOffer.version': offer.version, 'currentOffer.remindersSent': offer.remindersSent || 0, 'currentOffer.response': { $exists: false } },
      { $set: { 'currentOffer.remindersSent': n, 'currentOffer.lastReminderAt': now } },
      { new: true }
    );
    if (!updated) continue;
    sent++;
    await notifyBookingEvent(updated, 'offer-reminder', `v${offer.version ?? 1}:${n}`, undefined, undefined, { clear: false });
  }
  return sent;
}

export async function reevaluateWaitingBookings(now: Date = new Date()) {
  const waiting = await FreightRequest.find({
    $or: [
      { status: 'awaiting-resources' },
      { status: 'offered', 'currentOffer.kind': 'delay', 'currentOffer.response': { $exists: false }, 'currentOffer.staleAt': { $exists: false } },
    ],
  }).select('_id status bookingRef userId companyId currentOffer waitAgreement planEstimate sourceStation');
  const summary = { checked: 0, changed: 0, stale: 0, ready: 0, skipped: 0 };

  for (const b of waiting) {
    summary.checked++;
    let decision: any;
    try {
      decision = await getDecisionRecommendation(String(b._id), now);
    } catch (err: any) {
      logger.warn(`Re-evaluation of ${b._id} failed: ${err?.message}`);
      summary.skipped++;
      continue;
    }
    if (!decision?.plan?.plannable) {
      summary.skipped++;
      continue;
    }
    const primary = decision.plan.options.find((o: any) => o.wagonType === decision.plan.primaryWagonType);
    // Earliest possible dispatch (a lower bound when durations are unknown): if even that moves past
    // the agreed date, the proposal no longer holds.
    const estDispatch = decision.timeline?.earliestDispatch ? ymd(decision.timeline.earliestDispatch) : null;
    const fingerprint = `${primary?.status}|${estDispatch}`;
    const previous = b.planEstimate?.fingerprint ?? null;
    const estimate = {
      computedAt: now,
      status: primary?.status,
      primaryWagonType: primary?.wagonType,
      shortageAtDispatch: primary?.shortageAtDispatch,
      earliestCompleteRake: primary?.earliestCompleteRake ? new Date(primary.earliestCompleteRake) : undefined,
      eta: decision.timeline?.estimatedDeliveryEarliest ? new Date(decision.timeline.estimatedDeliveryEarliest) : undefined,
      fingerprint,
      source: SOURCE,
    };

    const agreedDay = b.status === 'awaiting-resources'
      ? (b.waitAgreement?.proposedDispatchDate ? ymd(b.waitAgreement.proposedDispatchDate) : null)
      : (b.currentOffer?.offeredDispatchDate ? ymd(b.currentOffer.offeredDispatchDate) : null);
    // Material change: the rake can no longer be completed, or only at least a day later than proposed.
    const later = agreedDay && (!estDispatch || Date.parse(estDispatch) - Date.parse(agreedDay) >= DAY_MS);
    const reason = !estDispatch
      ? 'the recorded fleet can no longer complete the rake.'
      : `the earliest defensible dispatch moved to ${estDispatch} (proposed ${agreedDay}).`;
    const changedEvent = { event: `Planning estimate re-evaluated: ${estimate.status}, earliest dispatch ${estDispatch ?? 'not computable'}`, timestamp: now, location: b.sourceStation, kind: 'predicted' as const, source: SOURCE };

    if (b.status === 'offered' && later) {
      const updated = await FreightRequest.findOneAndUpdate(
        { _id: b._id, status: 'offered', 'currentOffer.version': b.currentOffer?.version, 'currentOffer.response': { $exists: false }, 'currentOffer.staleAt': { $exists: false } },
        { $set: { 'currentOffer.staleAt': now, 'currentOffer.staleReason': reason, planEstimate: estimate }, $push: { trackingEvents: changedEvent } },
        { new: true }
      );
      if (!updated) { summary.skipped++; continue; }
      summary.stale++;
      await notifyBookingEvent(updated, 'estimate-changed', `offer-v${b.currentOffer?.version ?? 1}`, `${reason} The open offer can no longer be accepted; withdraw it and re-propose.`, undefined, { clear: false });
      await notifyBookingEvent(updated, 'estimate-changed-customer', `offer-v${b.currentOffer?.version ?? 1}`, reason, undefined, { clear: false });
      continue;
    }

    if (b.status === 'awaiting-resources' && later && !b.waitAgreement?.staleAt) {
      const updated = await FreightRequest.findOneAndUpdate(
        { _id: b._id, status: 'awaiting-resources', 'waitAgreement.offerVersion': b.waitAgreement?.offerVersion, 'waitAgreement.staleAt': { $exists: false } },
        { $set: { 'waitAgreement.staleAt': now, 'waitAgreement.staleReason': reason, planEstimate: estimate }, $push: { trackingEvents: changedEvent } },
        { new: true }
      );
      if (!updated) { summary.skipped++; continue; }
      summary.stale++;
      await notifyBookingEvent(updated, 'estimate-changed', `wait-v${b.waitAgreement?.offerVersion}`, `${reason} Renewed customer consent is needed: propose a revised delayed option.`, undefined, { clear: false });
      await notifyBookingEvent(updated, 'estimate-changed-customer', `wait-v${b.waitAgreement?.offerVersion}`, reason, undefined, { clear: false });
      continue;
    }

    const changed = fingerprint !== previous;
    const update: any = { $set: { planEstimate: estimate } };
    if (changed) update.$push = { trackingEvents: changedEvent };
    const saved = await FreightRequest.findOneAndUpdate({ _id: b._id, status: b.status }, update, { new: true });
    if (!saved) { summary.skipped++; continue; }
    if (changed) summary.changed++;
    if (b.status === 'awaiting-resources' && decision.recommendation === 'approve') {
      summary.ready++;
      // Deduplicated per estimate: repeated runs do not repeat the alert.
      await notifyBookingEvent(saved, 'resources-ready', `ready:${fingerprint}`, `the rake is covered from wagons recorded as available; dispatch ${decision.timeline?.estimateComplete ? 'on' : 'not before'} ${estDispatch}.`, undefined, { clear: false });
    }
  }
  return summary;
}

export async function runFollowUpCycle(now: Date = new Date()) {
  const expired = await expireOverdueOffers(now);
  const reminders = await sendOfferReminders(now);
  const reevaluation = await reevaluateWaitingBookings(now);
  return { ranAt: now.toISOString(), expired, reminders, reevaluation, source: SOURCE };
}
