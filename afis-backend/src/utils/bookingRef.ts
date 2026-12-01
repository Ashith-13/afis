import crypto from 'crypto';
import { formatTimezoneDate, getBookingWindowConfig } from './bookingWindowPolicy';

/**
 * Customer-facing booking references: AFIS-YYMMDD-XXXXXXC
 *   YYMMDD  booking date in the configured booking timezone
 *   XXXXXX  6 random Crockford base32 characters (no I, L, O, U)
 *   C       Luhn mod-32 check character over date + random part
 *
 * The check character catches every single-character typo and most adjacent
 * transpositions, so a mistyped reference is rejected before any lookup.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const N = ALPHABET.length;
const RANDOM_LENGTH = 6;
const BOOKING_REF_PATTERN = /^AFIS-(\d{6})-([0-9A-HJKMNP-TV-Z]{6})([0-9A-HJKMNP-TV-Z])$/;

function codePoint(ch: string): number {
  const idx = ALPHABET.indexOf(ch);
  if (idx < 0) throw new Error(`Invalid booking reference character: ${ch}`);
  return idx;
}

/** Luhn mod N check character for the given payload. */
export function computeCheckChar(payload: string): string {
  let factor = 2;
  let sum = 0;
  for (let i = payload.length - 1; i >= 0; i--) {
    let addend = factor * codePoint(payload[i]);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / N) + (addend % N);
    sum += addend;
  }
  const remainder = sum % N;
  return ALPHABET[(N - remainder) % N];
}

export function generateBookingRef(at: Date = new Date()): string {
  const datePart = formatTimezoneDate(at, getBookingWindowConfig().timezone).replace(/-/g, '').slice(2);
  const bytes = crypto.randomBytes(RANDOM_LENGTH);
  let randomPart = '';
  for (let i = 0; i < RANDOM_LENGTH; i++) {
    randomPart += ALPHABET[bytes[i] % N];
  }
  return `AFIS-${datePart}-${randomPart}${computeCheckChar(datePart + randomPart)}`;
}

/** Normalises user input (case, whitespace, Crockford look-alikes) to canonical form. */
export function normalizeBookingRef(input: string): string {
  const compact = input.trim().toUpperCase().replace(/\s+/g, '');
  const body = compact.startsWith('AFIS-') ? compact.slice(5) : compact;
  return `AFIS-${body.replace(/[IL]/g, '1').replace(/O/g, '0')}`;
}

export function isValidBookingRef(input: unknown): boolean {
  if (typeof input !== 'string') return false;
  const match = BOOKING_REF_PATTERN.exec(normalizeBookingRef(input));
  if (!match) return false;
  const [, datePart, randomPart, check] = match;
  return computeCheckChar(datePart + randomPart) === check;
}
