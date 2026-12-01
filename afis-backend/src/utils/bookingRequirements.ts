/**
 * Validation for the customer-supplied delivery and handling requirements of a booking.
 *
 * The handling vocabulary is deliberately small and descriptive: it records what the
 * customer needs so operators can check it, and does not by itself select rolling stock
 * or apply any regulatory classification.
 */

export const HANDLING_REQUIREMENTS = [
  'covered-wagon',
  'moisture-protection',
  'hazardous-goods',
  'temperature-sensitive',
  'fragile',
  'over-dimensional',
  'bagged',
  'bulk-loose',
] as const;
export type HandlingRequirement = (typeof HANDLING_REQUIREMENTS)[number];

/** Longest allowed gap between dispatch and required delivery. */
export const MAX_DELIVERY_WINDOW_DAYS = 120;
export const MAX_SPECIAL_INSTRUCTIONS_LENGTH = 500;

export interface BookingRequirementsInput {
  preferredDate: Date; // already validated dispatch date (UTC midnight)
  requiredDeliveryDate: unknown;
  handlingRequirements?: unknown;
  specialInstructions?: unknown;
}

export interface BookingRequirementsResult {
  valid: boolean;
  message?: string;
  requiredDeliveryDate?: Date;
  handlingRequirements: HandlingRequirement[];
  specialInstructions?: string;
}

function parseYmd(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date;
}

export function validateBookingRequirements(input: BookingRequirementsInput): BookingRequirementsResult {
  const fail = (message: string): BookingRequirementsResult => ({ valid: false, message, handlingRequirements: [] });

  const required = parseYmd(input.requiredDeliveryDate);
  if (!required) return fail('Required delivery date must be a valid date in YYYY-MM-DD format.');

  const gapDays = Math.round((required.getTime() - input.preferredDate.getTime()) / 86_400_000);
  if (gapDays < 0) return fail('Required delivery date cannot be before the preferred dispatch date.');
  if (gapDays > MAX_DELIVERY_WINDOW_DAYS) {
    return fail(`Required delivery date must be within ${MAX_DELIVERY_WINDOW_DAYS} days of the dispatch date.`);
  }

  let handling: HandlingRequirement[] = [];
  if (input.handlingRequirements !== undefined && input.handlingRequirements !== null) {
    if (!Array.isArray(input.handlingRequirements)) return fail('Handling requirements must be a list.');
    const unknown = input.handlingRequirements.filter(
      (h) => typeof h !== 'string' || !HANDLING_REQUIREMENTS.includes(h as HandlingRequirement)
    );
    if (unknown.length > 0) {
      return fail(`Unknown handling requirement(s): ${unknown.map(String).join(', ')}.`);
    }
    handling = Array.from(new Set(input.handlingRequirements as HandlingRequirement[]));
  }

  let instructions: string | undefined;
  if (input.specialInstructions !== undefined && input.specialInstructions !== null && input.specialInstructions !== '') {
    if (typeof input.specialInstructions !== 'string') return fail('Special instructions must be text.');
    instructions = input.specialInstructions.trim();
    if (instructions.length > MAX_SPECIAL_INSTRUCTIONS_LENGTH) {
      return fail(`Special instructions must be at most ${MAX_SPECIAL_INSTRUCTIONS_LENGTH} characters.`);
    }
    if (instructions.length === 0) instructions = undefined;
  }

  return { valid: true, requiredDeliveryDate: required, handlingRequirements: handling, specialInstructions: instructions };
}
