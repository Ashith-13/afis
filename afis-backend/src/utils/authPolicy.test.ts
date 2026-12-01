import { evaluateAccountAuthorization } from './authPolicy';

describe('authPolicy - evaluateAccountAuthorization', () => {
  const futureCutoff = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const pastCutoff = Date.now() - 1000;

  describe('Deactivated accounts', () => {
    it('should deny deactivated verified user with 403 ACCOUNT_DEACTIVATED', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: false, isEmailVerified: true },
        false,
        futureCutoff
      );
      expect(decision.authorized).toBe(false);
      expect(decision.httpStatus).toBe(403);
      expect(decision.code).toBe('ACCOUNT_DEACTIVATED');
      expect(decision.status).toBe('verified');
    });

    it('should deny deactivated unverified user with 403 ACCOUNT_DEACTIVATED', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: false, isEmailVerified: false },
        false,
        futureCutoff
      );
      expect(decision.authorized).toBe(false);
      expect(decision.httpStatus).toBe(403);
      expect(decision.code).toBe('ACCOUNT_DEACTIVATED');
      expect(decision.status).toBe('unverified');
    });

    it('should deny deactivated legacy user with 403 ACCOUNT_DEACTIVATED', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: false, isEmailVerified: undefined },
        false,
        futureCutoff
      );
      expect(decision.authorized).toBe(false);
      expect(decision.httpStatus).toBe(403);
      expect(decision.code).toBe('ACCOUNT_DEACTIVATED');
      expect(decision.status).toBe('legacy');
    });
  });

  describe('Verified accounts', () => {
    it('should authorize verified user with 200 OK', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: true, isEmailVerified: true },
        true, // Even with enforceLegacy: true
        pastCutoff // Even with past cutoff
      );
      expect(decision.authorized).toBe(true);
      expect(decision.httpStatus).toBe(200);
      expect(decision.status).toBe('verified');
    });
  });

  describe('Unverified accounts', () => {
    it('should deny explicitly unverified user with 403 EMAIL_VERIFICATION_REQUIRED', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: true, isEmailVerified: false },
        false,
        futureCutoff
      );
      expect(decision.authorized).toBe(false);
      expect(decision.httpStatus).toBe(403);
      expect(decision.code).toBe('EMAIL_VERIFICATION_REQUIRED');
      expect(decision.status).toBe('unverified');
    });
  });

  describe('Legacy accounts (isEmailVerified missing/undefined)', () => {
    it('should permit legacy user during transitional grace window before cutoff', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: true, isEmailVerified: undefined },
        false,
        futureCutoff
      );
      expect(decision.authorized).toBe(true);
      expect(decision.httpStatus).toBe(200);
      expect(decision.status).toBe('legacy');
    });

    it('should deny legacy user when enforceLegacy is true', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: true, isEmailVerified: undefined },
        true,
        futureCutoff
      );
      expect(decision.authorized).toBe(false);
      expect(decision.httpStatus).toBe(403);
      expect(decision.code).toBe('LEGACY_VERIFICATION_REQUIRED');
      expect(decision.status).toBe('legacy');
    });

    it('should deny legacy user after cutoff timestamp has expired', () => {
      const decision = evaluateAccountAuthorization(
        { isActive: true, isEmailVerified: undefined },
        false,
        pastCutoff
      );
      expect(decision.authorized).toBe(false);
      expect(decision.httpStatus).toBe(403);
      expect(decision.code).toBe('LEGACY_VERIFICATION_REQUIRED');
      expect(decision.status).toBe('legacy');
    });
  });
});
