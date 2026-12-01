import {
  ALLOWED_TRANSITIONS,
  TERMINAL_STATUSES,
  isTerminalStatus,
  canTransition,
  validateTransition,
  validateRejectionNotes,
  validateDecisionReason,
  canActorTransition,
  isKnownStatus,
} from './bookingStatePolicy';
import { FreightStatus } from '../models/FreightRequest';

describe('bookingStatePolicy (IP-25)', () => {
  describe('ALLOWED_TRANSITIONS Matrix', () => {
    it('defines pending transitions to every operator decision and customer cancellation', () => {
      expect(ALLOWED_TRANSITIONS.pending).toEqual([
        'approved',
        'rejected',
        'info-requested',
        'offered',
        'deferred',
        'cancelled',
      ]);
    });

    it('returns info-requested and deferred bookings to pending, and resolves offers', () => {
      expect(ALLOWED_TRANSITIONS['info-requested']).toEqual(['pending', 'rejected', 'cancelled']);
      expect(ALLOWED_TRANSITIONS.deferred).toEqual(['pending', 'offered', 'rejected', 'cancelled']);
      expect(ALLOWED_TRANSITIONS.offered).toEqual(['approved', 'cancelled', 'rejected', 'pending', 'awaiting-resources']);
    });

    it('keeps waiting-for-resources separate from deferral and customer response', () => {
      expect(ALLOWED_TRANSITIONS['awaiting-resources']).toEqual(['approved', 'offered', 'pending', 'rejected', 'cancelled']);
      // Only explicit customer consent puts a booking into awaiting-resources; nothing jumps there directly.
      expect(ALLOWED_TRANSITIONS.pending).not.toContain('awaiting-resources');
      expect(ALLOWED_TRANSITIONS.deferred).not.toContain('awaiting-resources');
      expect(canActorTransition('customer', 'offered', 'awaiting-resources')).toBe(true);
      expect(canActorTransition('operator', 'offered', 'awaiting-resources')).toBe(false);
      // Consent to wait is not railway approval: only the operator approves.
      expect(canActorTransition('operator', 'awaiting-resources', 'approved')).toBe(true);
      expect(canActorTransition('customer', 'awaiting-resources', 'approved')).toBe(false);
      expect(canActorTransition('customer', 'awaiting-resources', 'cancelled')).toBe(true);
      expect(canActorTransition('operator', 'awaiting-resources', 'offered')).toBe(true);
    });

    it('defines cancelled as terminal with empty transitions', () => {
      expect(ALLOWED_TRANSITIONS.cancelled).toEqual([]);
    });

    it('defines approved transition to in-transit', () => {
      expect(ALLOWED_TRANSITIONS.approved).toEqual(['in-transit']);
    });

    it('defines in-transit transition to delivered', () => {
      expect(ALLOWED_TRANSITIONS['in-transit']).toEqual(['delivered']);
    });

    it('defines rejected as terminal with empty transitions', () => {
      expect(ALLOWED_TRANSITIONS.rejected).toEqual([]);
    });

    it('lets a delivered booking only be closed', () => {
      expect(ALLOWED_TRANSITIONS.delivered).toEqual(['closed']);
    });

    it('defines closed as terminal with empty transitions', () => {
      expect(ALLOWED_TRANSITIONS.closed).toEqual([]);
    });
  });

  describe('TERMINAL_STATUSES', () => {
    it('identifies rejected, closed and cancelled as terminal states', () => {
      expect(TERMINAL_STATUSES).toContain('rejected');
      expect(TERMINAL_STATUSES).toContain('closed');
      expect(TERMINAL_STATUSES).toContain('cancelled');
      expect(TERMINAL_STATUSES).toHaveLength(3);
    });
  });

  describe('isTerminalStatus', () => {
    it('returns true for terminal states', () => {
      expect(isTerminalStatus('rejected')).toBe(true);
      expect(isTerminalStatus('closed')).toBe(true);
      expect(isTerminalStatus('delivered')).toBe(false); // awaits reconciliation and closure
    });

    it('returns false for non-terminal states', () => {
      expect(isTerminalStatus('pending')).toBe(false);
      expect(isTerminalStatus('approved')).toBe(false);
      expect(isTerminalStatus('in-transit')).toBe(false);
    });
  });

  describe('canTransition', () => {
    const validTransitions: [FreightStatus, FreightStatus][] = [
      ['pending', 'approved'],
      ['pending', 'rejected'],
      ['approved', 'in-transit'],
      ['in-transit', 'delivered'],
      ['delivered', 'closed'],
      ['offered', 'pending'],
    ];

    validTransitions.forEach(([from, to]) => {
      it(`allows valid transition: ${from} -> ${to}`, () => {
        expect(canTransition(from, to)).toBe(true);
      });
    });

    const invalidTransitions: [FreightStatus, FreightStatus][] = [
      ['pending', 'in-transit'],
      ['pending', 'delivered'],
      ['approved', 'pending'],
      ['approved', 'rejected'],
      ['approved', 'delivered'],
      ['in-transit', 'pending'],
      ['in-transit', 'approved'],
      ['in-transit', 'rejected'],
      ['rejected', 'pending'],
      ['rejected', 'approved'],
      ['rejected', 'in-transit'],
      ['rejected', 'delivered'],
      ['delivered', 'pending'],
      ['delivered', 'approved'],
      ['delivered', 'in-transit'],
      ['delivered', 'rejected'],
      // Self-transitions
      ['pending', 'pending'],
      ['approved', 'approved'],
      ['in-transit', 'in-transit'],
      ['rejected', 'rejected'],
      ['delivered', 'delivered'],
      ['closed', 'delivered'],
      ['closed', 'pending'],
      ['in-transit', 'closed'],
      ['approved', 'closed'],
    ];

    invalidTransitions.forEach(([from, to]) => {
      it(`blocks invalid transition: ${from} -> ${to}`, () => {
        expect(canTransition(from, to)).toBe(false);
      });
    });
  });

  describe('validateTransition', () => {
    it('validates permitted transition with HTTP 200', () => {
      const result = validateTransition('pending', 'approved');
      expect(result.valid).toBe(true);
      expect(result.statusCode).toBe(200);
    });

    it('rejects terminal state modification with informative error', () => {
      const resRejected = validateTransition('rejected', 'approved');
      expect(resRejected.valid).toBe(false);
      expect(resRejected.statusCode).toBe(400);
      expect(resRejected.message).toContain("terminal");

      const resDelivered = validateTransition('closed', 'delivered');
      expect(resDelivered.valid).toBe(false);
      expect(resDelivered.statusCode).toBe(400);
      expect(resDelivered.message).toContain("terminal");
    });

    it('preserves legacy actionVerb error messages for API compatibility', () => {
      const resApprove = validateTransition('approved', 'approved', { actionVerb: 'approve' });
      expect(resApprove.valid).toBe(false);
      expect(resApprove.message).toBe('Cannot approve status: approved');

      const resReject = validateTransition('rejected', 'rejected', { actionVerb: 'reject' });
      expect(resReject.valid).toBe(false);
      expect(resReject.message).toBe('Cannot reject status: rejected');

      const resDispatch = validateTransition('pending', 'in-transit', { actionVerb: 'dispatch' });
      expect(resDispatch.valid).toBe(false);
      expect(resDispatch.message).toBe('Cannot dispatch status: pending');

      const resDeliver = validateTransition('approved', 'delivered', { actionVerb: 'deliver' });
      expect(resDeliver.valid).toBe(false);
      expect(resDeliver.message).toBe('Cannot deliver status: approved');
    });

    it('rejects self-transitions when verb is not provided', () => {
      const res = validateTransition('approved', 'approved');
      expect(res.valid).toBe(false);
      expect(res.message).toBe("Booking is already in 'approved' status.");
    });
  });

  describe('validateRejectionNotes', () => {
    it('returns trimmed notes when valid non-empty string provided', () => {
      const result = validateRejectionNotes('   Insufficient rake capacity at origin   ');
      expect(result.valid).toBe(true);
      expect(result.notes).toBe('Insufficient rake capacity at origin');
    });

    it('refuses empty, whitespace-only or too-short notes instead of substituting a default', () => {
      for (const notes of ['', '   \n  \t ', null, undefined, 'no']) {
        const result = validateRejectionNotes(notes);
        expect(result.valid).toBe(false);
        expect(result.notes).toBe('');
        expect(result.message).toContain('reason');
      }
    });
  });

  describe('actor rules', () => {
    it('lets only operators make decisions on a pending booking', () => {
      for (const target of ['approved', 'rejected', 'info-requested', 'offered', 'deferred'] as FreightStatus[]) {
        expect(canActorTransition('operator', 'pending', target)).toBe(true);
        expect(canActorTransition('customer', 'pending', target)).toBe(false);
      }
    });

    it('lets only the customer accept an offer, answer an info request, or cancel', () => {
      expect(canActorTransition('customer', 'offered', 'approved')).toBe(true);
      expect(canActorTransition('operator', 'offered', 'approved')).toBe(false);
      expect(canActorTransition('customer', 'info-requested', 'pending')).toBe(true);
      expect(canActorTransition('operator', 'info-requested', 'pending')).toBe(false);
      expect(canActorTransition('customer', 'pending', 'cancelled')).toBe(true);
      expect(canActorTransition('operator', 'pending', 'cancelled')).toBe(false);
    });

    it('lets the customer request a revision, the operator withdraw an offer, and only operators close', () => {
      // offered -> pending: the customer asks for a revision / declines a delayed option, or the
      // operator withdraws a stale offer. The revision endpoint itself is customer-only (route guard).
      expect(canActorTransition('customer', 'offered', 'pending')).toBe(true);
      expect(canActorTransition('operator', 'offered', 'pending')).toBe(true);
      expect(canActorTransition('operator', 'delivered', 'closed')).toBe(true);
      expect(canActorTransition('customer', 'delivered', 'closed')).toBe(false);
    });

    it('lets only operators resume a deferred booking', () => {
      expect(canActorTransition('operator', 'deferred', 'pending')).toBe(true);
      expect(canActorTransition('customer', 'deferred', 'pending')).toBe(false);
    });

    it('returns 403 from validateTransition when the actor may not drive a valid transition', () => {
      const result = validateTransition('offered', 'approved', { actor: 'operator' });
      expect(result.valid).toBe(false);
      expect(result.statusCode).toBe(403);
    });

    it('still returns 400 for a transition the state machine forbids, whoever the actor is', () => {
      expect(validateTransition('approved', 'cancelled', { actor: 'customer' }).statusCode).toBe(400);
    });
  });

  describe('validateDecisionReason', () => {
    it('accepts and trims a sufficient reason', () => {
      expect(validateDecisionReason('  Need loading slot confirmation  ')).toEqual({
        valid: true,
        reason: 'Need loading slot confirmation',
      });
    });

    it('rejects non-string and overly long reasons', () => {
      expect(validateDecisionReason(12345).valid).toBe(false);
      expect(validateDecisionReason('x'.repeat(1001)).valid).toBe(false);
    });
  });

  describe('isKnownStatus', () => {
    it('recognises every state-machine status and nothing else', () => {
      for (const s of Object.keys(ALLOWED_TRANSITIONS)) expect(isKnownStatus(s)).toBe(true);
      expect(isKnownStatus('unknown')).toBe(false);
      expect(isKnownStatus('__proto__')).toBe(false);
      expect(isKnownStatus(undefined)).toBe(false);
    });
  });
});
