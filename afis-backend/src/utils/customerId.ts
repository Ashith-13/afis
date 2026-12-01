import crypto from 'crypto';

export const CUSTOMER_ID_PREFIX = 'AFIS-CUST-';
export const CUSTOMER_ID_REGEX = /^AFIS-CUST-[0-9A-F]{10}$/;

/**
 * Generate a secure, non-sequential AFIS Customer ID.
 * Format: AFIS-CUST-<10 uppercase hex characters>
 * Total combinations: 16^10 (~1.099 trillion)
 * Example: AFIS-CUST-4B9F1E2A0D
 */
export function generateCustomerId(): string {
  const randomHex = crypto.randomBytes(5).toString('hex').toUpperCase();
  return `${CUSTOMER_ID_PREFIX}${randomHex}`;
}

/**
 * Validate that an identifier matches the official AFIS Customer ID format.
 */
export function isValidCustomerId(id?: string | null): boolean {
  if (!id || typeof id !== 'string') return false;
  return CUSTOMER_ID_REGEX.test(id.trim().toUpperCase());
}
