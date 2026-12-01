import { FreightStatus } from '../models/FreightRequest';

/**
 * State Transition Policy Engine for AFIS Freight Requests (IP-25)
 *
 * Single authoritative booking state machine shared by the Industry and Operator portals:
 *   pending        -> approved | rejected | info-requested | offered | deferred | cancelled
 *   info-requested -> pending (customer responded) | rejected | cancelled
 *   offered        -> approved (customer accepted revised terms) | cancelled (customer declined/withdrew)
 *                     | pending (customer requested a revision or declined a delayed option;
 *                       operator withdrew the offer) | rejected
 *                     | awaiting-resources (customer explicitly agreed to wait)
 *   deferred       -> pending (operator resumed review) | offered (delayed option) | rejected | cancelled
 *   awaiting-resources -> approved (operator, once resources are ready) | offered (operator,
 *                     renewed consent needed) | pending (operator returns it to review) | rejected | cancelled
 *   approved       -> in-transit
 *   in-transit     -> delivered
 *   delivered      -> closed (operator reconciled; no open discrepancies)
 *   rejected, closed, cancelled -> terminal immutable states
 */

export const ALLOWED_TRANSITIONS: Record<FreightStatus, readonly FreightStatus[]> = {
  pending: ['approved', 'rejected', 'info-requested', 'offered', 'deferred', 'cancelled'],
  'info-requested': ['pending', 'rejected', 'cancelled'],
  offered: ['approved', 'cancelled', 'rejected', 'pending', 'awaiting-resources'],
  deferred: ['pending', 'offered', 'rejected', 'cancelled'],
  'awaiting-resources': ['approved', 'offered', 'pending', 'rejected', 'cancelled'],
  approved: ['in-transit'],
  'in-transit': ['delivered'],
  delivered: ['closed'],
  rejected: [],
  closed: [],
  cancelled: [],
} as const;

export const TERMINAL_STATUSES: readonly FreightStatus[] = ['rejected', 'closed', 'cancelled'] as const;

/** Statuses that still hold a reserved station slot and count as open demand. */
export const OPEN_STATUSES: readonly FreightStatus[] = [
  'pending',
  'info-requested',
  'offered',
  'deferred',
  'awaiting-resources',
  'approved',
  'in-transit',
] as const;

/**
 * Which actor may drive each transition. Operators decide; customers respond to
 * operator requests or withdraw their own booking. Admins act as operators.
 */
export type BookingActor = 'operator' | 'customer';

const TRANSITION_ACTORS: Partial<Record<FreightStatus, Partial<Record<FreightStatus, readonly BookingActor[]>>>> = {
  pending: {
    approved: ['operator'],
    rejected: ['operator'],
    'info-requested': ['operator'],
    offered: ['operator'],
    deferred: ['operator'],
    cancelled: ['customer'],
  },
  'info-requested': { pending: ['customer'], rejected: ['operator'], cancelled: ['customer'] },
  offered: {
    approved: ['customer'],
    cancelled: ['customer'],
    rejected: ['operator'],
    pending: ['customer', 'operator'],
    'awaiting-resources': ['customer'],
  },
  deferred: { pending: ['operator'], offered: ['operator'], rejected: ['operator'], cancelled: ['customer'] },
  'awaiting-resources': {
    approved: ['operator'],
    offered: ['operator'],
    pending: ['operator'],
    rejected: ['operator'],
    cancelled: ['customer'],
  },
  approved: { 'in-transit': ['operator'] },
  'in-transit': { delivered: ['operator'] },
  delivered: { closed: ['operator'] },
};

/** True when the value is a status defined by the state machine. */
export function isKnownStatus(status: unknown): status is FreightStatus {
  return typeof status === 'string' && Object.prototype.hasOwnProperty.call(ALLOWED_TRANSITIONS, status);
}

/**
 * Check if a status represents an immutable terminal state.
 */
export function isTerminalStatus(status: FreightStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/**
 * Check if transition from currentStatus to targetStatus is permitted by the state machine.
 */
export function canTransition(currentStatus: FreightStatus, targetStatus: FreightStatus): boolean {
  const allowed = ALLOWED_TRANSITIONS[currentStatus];
  return Boolean(allowed && allowed.includes(targetStatus));
}

/**
 * Check whether the given actor is permitted to drive an (already valid) transition.
 */
export function canActorTransition(
  actor: BookingActor,
  currentStatus: FreightStatus,
  targetStatus: FreightStatus
): boolean {
  const actors = TRANSITION_ACTORS[currentStatus]?.[targetStatus];
  return Boolean(actors && actors.includes(actor));
}

export interface TransitionValidationResult {
  valid: boolean;
  statusCode: number;
  message?: string;
}

export interface TransitionValidationOptions {
  actionVerb?: string;
  actor?: BookingActor;
}

/**
 * Validate a proposed state transition.
 * Preserves legacy error message compatibility when actionVerb is provided (e.g. "Cannot approve status: rejected").
 * When an actor is provided, also enforces who may drive the transition (HTTP 403 otherwise).
 */
export function validateTransition(
  currentStatus: FreightStatus,
  targetStatus: FreightStatus,
  options?: TransitionValidationOptions
): TransitionValidationResult {
  const verb = options?.actionVerb;

  if (isTerminalStatus(currentStatus)) {
    return {
      valid: false,
      statusCode: 400,
      message: verb
        ? `Cannot ${verb} status: ${currentStatus}`
        : `Status '${currentStatus}' is terminal and cannot be modified.`,
    };
  }

  if (currentStatus === targetStatus) {
    return {
      valid: false,
      statusCode: 400,
      message: verb
        ? `Cannot ${verb} status: ${currentStatus}`
        : `Booking is already in '${currentStatus}' status.`,
    };
  }

  if (!canTransition(currentStatus, targetStatus)) {
    const allowed = ALLOWED_TRANSITIONS[currentStatus];
    const allowedStr = allowed && allowed.length > 0 ? allowed.join(', ') : 'none';
    return {
      valid: false,
      statusCode: 400,
      message: verb
        ? `Cannot ${verb} status: ${currentStatus}`
        : `Invalid status transition from '${currentStatus}' to '${targetStatus}'. Allowed transitions: ${allowedStr}.`,
    };
  }

  if (options?.actor && !canActorTransition(options.actor, currentStatus, targetStatus)) {
    return {
      valid: false,
      statusCode: 403,
      message: `A ${options.actor} cannot move a booking from '${currentStatus}' to '${targetStatus}'.`,
    };
  }

  return {
    valid: true,
    statusCode: 200,
  };
}

export const MIN_DECISION_REASON_LENGTH = 5;
export const MAX_DECISION_REASON_LENGTH = 1000;

/**
 * Validates a mandatory decision reason (reject, request-info, offer, defer, cancel).
 * Reasons are required for audit compliance; no default text is substituted.
 */
export function validateDecisionReason(reason?: unknown): {
  valid: boolean;
  reason: string;
  message?: string;
} {
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (trimmed.length < MIN_DECISION_REASON_LENGTH) {
    return {
      valid: false,
      reason: '',
      message: `A reason of at least ${MIN_DECISION_REASON_LENGTH} characters is required for this decision.`,
    };
  }
  if (trimmed.length > MAX_DECISION_REASON_LENGTH) {
    return {
      valid: false,
      reason: '',
      message: `Reason must be at most ${MAX_DECISION_REASON_LENGTH} characters.`,
    };
  }
  return { valid: true, reason: trimmed };
}

/**
 * Validates and sanitizes rejection operator notes.
 * A rejection reason is mandatory: empty or whitespace-only notes are refused.
 */
export function validateRejectionNotes(notes?: string | null): {
  valid: boolean;
  notes: string;
  message?: string;
} {
  const result = validateDecisionReason(notes);
  return { valid: result.valid, notes: result.reason, message: result.message };
}
