/**
 * AFIS 2.0 - Company Identity, Verification & Profile Uniqueness Policy (IP-01)
 *
 * Implements:
 * 1. Deterministic company name normalization (stripping legal suffixes, punctuation, casing).
 * 2. Registration number (CIN) and tax identifier (GSTIN/PAN) normalization and validation.
 * 3. State transition enforcement for company verification lifecycle.
 * 4. Non-fabrication KYC compliance (fail-closed to manual operator review when external services are unconfigured).
 */

export type CompanyVerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';

/**
 * Standard legal suffixes to strip during company name normalization.
 * Ordered from most specific multi-word tokens to single tokens.
 */
const LEGAL_SUFFIXES: string[] = [
  'private limited',
  'pvt limited',
  'pvt ltd',
  'private ltd',
  'pvt. ltd.',
  'pvt. ltd',
  'pvt.ltd',
  'p. ltd',
  'p ltd',
  'limited',
  'ltd',
  'incorporated',
  'inc',
  'corporation',
  'corp',
  'co',
  'company',
  'llp',
  'l.l.p.',
  'plc',
  'gmbh',
  's.a.',
  'sa',
  'nv',
  'b.v.',
  'bv',
];

/**
 * Normalizes a company name into a canonical, lowercase, punctuation-free string.
 *
 * Examples:
 * - "Tata Steel Ltd." -> "tata steel"
 * - "TATA STEEL LIMITED" -> "tata steel"
 * - "Tata Steel (Pvt) Ltd" -> "tata steel"
 * - "  JSW   Steel,  Inc.  " -> "jsw steel"
 * - "The Coal India Limited" -> "coal india"
 * - "Food Corporation of India" -> "food corporation of india" (corporation inside name preserved)
 */
export function normalizeCompanyName(name: string | undefined | null): string {
  if (!name || typeof name !== 'string') {
    return '';
  }

  // 1. Lowercase and trim
  let s = name.toLowerCase().trim();

  // 2. Remove common enclosing brackets/parentheses content if it contains legal terms
  // e.g. "Tata Steel (India) Ltd" -> keep india, but "Tata Steel (Pvt) Ltd" -> strip pvt
  s = s.replace(/\((?:pvt|private|ltd|limited|inc|corp)\)/gi, ' ');

  // 3. Replace non-alphanumeric characters with space
  s = s.replace(/[^a-z0-9]/g, ' ');

  // 4. Collapse consecutive spaces
  s = s.replace(/\s+/g, ' ').trim();

  if (!s) return '';

  // 5. Strip leading articles like "the "
  if (s.startsWith('the ')) {
    s = s.substring(4).trim();
  }

  // 6. Iteratively strip trailing legal suffixes
  let modified = true;
  while (modified) {
    modified = false;
    for (const suffix of LEGAL_SUFFIXES) {
      const cleanSuffix = suffix.replace(/[^a-z0-9]/g, '');
      // Check if ends with word boundary + suffix
      const words = s.split(' ');
      if (words.length > 1) {
        // Multi-word suffix check (e.g. "pvt ltd", "private limited")
        const suffixWords = suffix.split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, ''));
        if (words.length > suffixWords.length) {
          const tail = words.slice(-suffixWords.length).join(' ');
          const target = suffixWords.join(' ');
          if (tail === target) {
            words.splice(-suffixWords.length, suffixWords.length);
            s = words.join(' ').trim();
            modified = true;
            break;
          }
        }

        // Single word suffix check
        const lastWord = words[words.length - 1];
        if (lastWord === cleanSuffix) {
          words.pop();
          s = words.join(' ').trim();
          modified = true;
          break;
        }
      }
    }
  }

  // Fallback: If stripping suffixes left nothing (e.g. company name was literally "Limited"), keep cleaned string
  if (!s) {
    s = name.toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  return s;
}

/**
 * Normalizes tax identifiers (GSTIN, PAN) to uppercase, space/hyphen-free format.
 */
export function normalizeTaxIdentifier(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = raw.toUpperCase().replace(/[\s-]/g, '').trim();
  return cleaned || undefined;
}

/**
 * Normalizes business registration numbers (CIN, RoC #) to uppercase, space/hyphen-free format.
 */
export function normalizeRegistrationNumber(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = raw.toUpperCase().replace(/[\s-]/g, '').trim();
  return cleaned || undefined;
}

/**
 * Indian GSTIN validator (15-character alphanumeric pattern).
 */
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export function isValidGSTIN(gstin?: string | null): boolean {
  if (!gstin || typeof gstin !== 'string') return false;
  return GSTIN_REGEX.test(normalizeTaxIdentifier(gstin) || '');
}

/**
 * Indian PAN validator (10-character alphanumeric pattern).
 */
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export function isValidPAN(pan?: string | null): boolean {
  if (!pan || typeof pan !== 'string') return false;
  return PAN_REGEX.test(normalizeTaxIdentifier(pan) || '');
}

/**
 * Indian Corporate Identity Number (CIN) validator (21-character alphanumeric pattern).
 * E.g. L27100MH1907PLC002604
 */
export const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
export function isValidCIN(cin?: string | null): boolean {
  if (!cin || typeof cin !== 'string') return false;
  return CIN_REGEX.test(normalizeRegistrationNumber(cin) || '');
}

/**
 * Valid transitions for company verification lifecycle.
 */
export const ALLOWED_COMPANY_TRANSITIONS: Record<CompanyVerificationStatus, CompanyVerificationStatus[]> = {
  unverified: ['pending'],
  pending: ['verified', 'rejected'],
  verified: ['pending'], // Profile modifications require re-verification
  rejected: ['pending'], // Applicant re-submits corrected profile
};

/**
 * Check whether a state transition is permitted.
 */
export function canTransitionCompanyStatus(
  current: CompanyVerificationStatus,
  target: CompanyVerificationStatus
): boolean {
  if (current === target) return true;
  const allowed = ALLOWED_COMPANY_TRANSITIONS[current];
  return allowed ? allowed.includes(target) : false;
}

/**
 * Validates company rejection notes (must be non-empty and at least 5 chars).
 */
export function validateCompanyRejectionNotes(notes?: string | null): {
  valid: boolean;
  reason?: string;
  error?: string;
} {
  if (!notes || typeof notes !== 'string' || notes.trim().length < 5) {
    return {
      valid: false,
      error: 'A detailed rejection reason is required (minimum 5 characters).',
    };
  }
  return {
    valid: true,
    reason: notes.trim(),
  };
}

/**
 * Non-fabrication external verification probe.
 * Checks whether legitimate live MCA/GSTIN government verification services are configured.
 */
export function isExternalVerificationConfigured(): boolean {
  return Boolean(
    process.env.MCA_API_KEY &&
    process.env.MCA_API_KEY !== 'test-key' &&
    process.env.GSTIN_API_KEY &&
    process.env.GSTIN_API_KEY !== 'test-key'
  );
}

/**
 * Safe verification pipeline that fails-closed to manual review when no external provider is present.
 * Never fabricates or fakes government API responses.
 */
export function evaluateVerificationMethod(): {
  method: 'EXTERNAL_GOVERNMENT_GATEWAY' | 'MANUAL_OPERATOR_REVIEW';
  status: CompanyVerificationStatus;
  notes: string;
} {
  if (isExternalVerificationConfigured()) {
    return {
      method: 'EXTERNAL_GOVERNMENT_GATEWAY',
      status: 'pending',
      notes: 'External government gateway configured; awaiting automated verification response.',
    };
  }

  return {
    method: 'MANUAL_OPERATOR_REVIEW',
    status: 'pending',
    notes: 'No external MCA/GSTIN gateway configured; queued for manual operator review.',
  };
}
