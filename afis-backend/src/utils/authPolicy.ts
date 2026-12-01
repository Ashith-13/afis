import env from '../config/env';

export type VerificationStatus = 'verified' | 'unverified' | 'legacy';

export interface AuthorizationDecision {
  authorized: boolean;
  status: VerificationStatus;
  httpStatus: number;
  message?: string;
  code?: string;
}

/**
 * Evaluates whether an account is authorized to authenticate, refresh tokens, or access protected routes.
 * Strictly adheres to the unified AFIS 2.0 security policy:
 * - Verified accounts: fully authorized.
 * - Explicitly unverified accounts: blocked with EMAIL_VERIFICATION_REQUIRED.
 * - Legacy accounts (missing isEmailVerified): governed by ENFORCE_LEGACY_EMAIL_VERIFICATION and cutoff timestamp.
 * - Deactivated accounts: blocked with ACCOUNT_DEACTIVATED.
 */
export function evaluateAccountAuthorization(
  user: { isEmailVerified?: boolean; isActive?: boolean },
  enforceLegacy: boolean = env.ENFORCE_LEGACY_EMAIL_VERIFICATION,
  cutoffTimestamp: number = env.LEGACY_VERIFICATION_CUTOFF_TIMESTAMP
): AuthorizationDecision {
  // 1. Deactivated accounts fail first
  if (user.isActive === false) {
    const status: VerificationStatus =
      user.isEmailVerified === true
        ? 'verified'
        : user.isEmailVerified === false
        ? 'unverified'
        : 'legacy';
    return {
      authorized: false,
      status,
      httpStatus: 403,
      message: 'Account is deactivated.',
      code: 'ACCOUNT_DEACTIVATED',
    };
  }

  // 2. Cryptographically verified accounts are fully authorized
  if (user.isEmailVerified === true) {
    return {
      authorized: true,
      status: 'verified',
      httpStatus: 200,
    };
  }

  // 3. Explicitly unverified accounts are strictly blocked (in production/test)
  if (user.isEmailVerified === false) {
    if (env.NODE_ENV === 'development' && env.EMAIL_MODE === 'stub') {
      return {
        authorized: true,
        status: 'verified',
        httpStatus: 200,
      };
    }
    return {
      authorized: false,
      status: 'unverified',
      httpStatus: 403,
      message: 'Email verification required. Please verify your email before logging in.',
      code: 'EMAIL_VERIFICATION_REQUIRED',
    };
  }

  // 4. Missing field: strictly 'legacy' (never defaults to verified)
  const isExpired = Date.now() > cutoffTimestamp;
  if (enforceLegacy || isExpired) {
    return {
      authorized: false,
      status: 'legacy',
      httpStatus: 403,
      message: 'Email verification required for legacy account.',
      code: 'LEGACY_VERIFICATION_REQUIRED',
    };
  }

  // 5. Transitional grace window: permitted with legacy status
  return {
    authorized: true,
    status: 'legacy',
    httpStatus: 200,
  };
}
