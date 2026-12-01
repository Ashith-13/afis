import {
  normalizeCompanyName,
  normalizeTaxIdentifier,
  normalizeRegistrationNumber,
  isValidGSTIN,
  isValidPAN,
  isValidCIN,
  canTransitionCompanyStatus,
  validateCompanyRejectionNotes,
  evaluateVerificationMethod,
  isExternalVerificationConfigured,
} from './companyPolicy';

describe('companyPolicy (IP-01)', () => {
  describe('normalizeCompanyName', () => {
    it('should normalize standard legal company names with Ltd/Limited', () => {
      expect(normalizeCompanyName('Tata Steel Ltd.')).toBe('tata steel');
      expect(normalizeCompanyName('TATA STEEL LIMITED')).toBe('tata steel');
      expect(normalizeCompanyName('Tata Steel Ltd')).toBe('tata steel');
      expect(normalizeCompanyName('Tata Steel')).toBe('tata steel');
    });

    it('should strip private limited and pvt ltd variations', () => {
      expect(normalizeCompanyName('Tata Steel Pvt. Ltd.')).toBe('tata steel');
      expect(normalizeCompanyName('Tata Steel Private Limited')).toBe('tata steel');
      expect(normalizeCompanyName('Tata Steel Pvt Ltd')).toBe('tata steel');
      expect(normalizeCompanyName('Tata Steel (Pvt) Ltd')).toBe('tata steel');
    });

    it('should strip Inc, Corp, Corporation, LLP, Co suffixes', () => {
      expect(normalizeCompanyName('JSW Steel, Inc.')).toBe('jsw steel');
      expect(normalizeCompanyName('JSW Steel Corp.')).toBe('jsw steel');
      expect(normalizeCompanyName('JSW Steel Corporation')).toBe('jsw steel');
      expect(normalizeCompanyName('JSW Steel LLP')).toBe('jsw steel');
      expect(normalizeCompanyName('JSW Steel Co.')).toBe('jsw steel');
    });

    it('should handle leading articles and extra whitespace', () => {
      expect(normalizeCompanyName('  The   Coal  India   Limited  ')).toBe('coal india');
      expect(normalizeCompanyName('The Coal India Ltd.')).toBe('coal india');
    });

    it('should preserve internal legal words that are part of the core company identity', () => {
      expect(normalizeCompanyName('Food Corporation of India')).toBe('food corporation of india');
      expect(normalizeCompanyName('Steel Authority of India Ltd.')).toBe('steel authority of india');
      expect(normalizeCompanyName('Indian Oil Corporation')).toBe('indian oil');
    });

    it('should handle hyphenated names and punctuation cleanly', () => {
      expect(normalizeCompanyName('Ultra-Tech Cement, Ltd.')).toBe('ultra tech cement');
      expect(normalizeCompanyName('Ambuja-Cements Pvt. Ltd.')).toBe('ambuja cements');
    });

    it('should safely handle empty, null, undefined, or standalone legal token names', () => {
      expect(normalizeCompanyName('')).toBe('');
      expect(normalizeCompanyName(undefined)).toBe('');
      expect(normalizeCompanyName(null)).toBe('');
      expect(normalizeCompanyName('   ')).toBe('');
      // Single word company name matching suffix should not disappear completely
      expect(normalizeCompanyName('Limited')).toBe('limited');
    });
  });

  describe('normalizeTaxIdentifier & normalizeRegistrationNumber', () => {
    it('should uppercase and strip spaces and hyphens from tax identifiers', () => {
      expect(normalizeTaxIdentifier(' 27-aaact2727q1zw ')).toBe('27AAACT2727Q1ZW');
      expect(normalizeTaxIdentifier('27 AAACT 2727 Q1ZW')).toBe('27AAACT2727Q1ZW');
      expect(normalizeTaxIdentifier('')).toBeUndefined();
      expect(normalizeTaxIdentifier(undefined)).toBeUndefined();
    });

    it('should uppercase and strip spaces and hyphens from registration numbers (CIN)', () => {
      expect(normalizeRegistrationNumber(' l27100mh1907plc002604 ')).toBe('L27100MH1907PLC002604');
      expect(normalizeRegistrationNumber('L27100-MH-1907-PLC-002604')).toBe('L27100MH1907PLC002604');
      expect(normalizeRegistrationNumber('')).toBeUndefined();
    });
  });

  describe('Format Validators: GSTIN, PAN, CIN', () => {
    it('should validate standard Indian GSTIN', () => {
      expect(isValidGSTIN('27AAACT2727Q1ZW')).toBe(true);
      expect(isValidGSTIN('27-AAACT2727Q1ZW')).toBe(true); // normalizes hyphens
      expect(isValidGSTIN('INVALID-GSTIN')).toBe(false);
      expect(isValidGSTIN('27AAACT2727Q1Z')).toBe(false); // 14 chars
      expect(isValidGSTIN('')).toBe(false);
    });

    it('should validate standard Indian PAN', () => {
      expect(isValidPAN('AAACT2727Q')).toBe(true);
      expect(isValidPAN('aaact2727q')).toBe(true);
      expect(isValidPAN('AACT2727Q')).toBe(false); // 9 chars
      expect(isValidPAN('12345ABCDE')).toBe(false);
      expect(isValidPAN('')).toBe(false);
    });

    it('should validate standard Indian Corporate Identity Number (CIN)', () => {
      expect(isValidCIN('L27100MH1907PLC002604')).toBe(true);
      expect(isValidCIN('u72900ka2015ptc081234')).toBe(true);
      expect(isValidCIN('INVALID-CIN-FORMAT')).toBe(false);
      expect(isValidCIN('')).toBe(false);
    });
  });

  describe('State Transitions: canTransitionCompanyStatus', () => {
    it('should allow valid transitions in the company verification lifecycle', () => {
      expect(canTransitionCompanyStatus('unverified', 'pending')).toBe(true);
      expect(canTransitionCompanyStatus('pending', 'verified')).toBe(true);
      expect(canTransitionCompanyStatus('pending', 'rejected')).toBe(true);
      expect(canTransitionCompanyStatus('rejected', 'pending')).toBe(true);
      expect(canTransitionCompanyStatus('verified', 'pending')).toBe(true);
      expect(canTransitionCompanyStatus('pending', 'pending')).toBe(true);
    });

    it('should block invalid transitions', () => {
      expect(canTransitionCompanyStatus('unverified', 'verified')).toBe(false);
      expect(canTransitionCompanyStatus('unverified', 'rejected')).toBe(false);
      expect(canTransitionCompanyStatus('rejected', 'verified')).toBe(false);
    });
  });

  describe('validateCompanyRejectionNotes', () => {
    it('should validate and trim valid rejection notes', () => {
      const res = validateCompanyRejectionNotes('  Company GSTIN document illegible. Please re-upload.  ');
      expect(res.valid).toBe(true);
      expect(res.reason).toBe('Company GSTIN document illegible. Please re-upload.');
    });

    it('should reject empty or overly short notes', () => {
      expect(validateCompanyRejectionNotes('').valid).toBe(false);
      expect(validateCompanyRejectionNotes('   ').valid).toBe(false);
      expect(validateCompanyRejectionNotes('bad').valid).toBe(false);
      expect(validateCompanyRejectionNotes(null).valid).toBe(false);
    });
  });

  describe('evaluateVerificationMethod & Non-Fabrication Policy', () => {
    it('should default to manual operator review without fabricating government verification', () => {
      const method = evaluateVerificationMethod();
      expect(method.status).toBe('pending');
      expect(method.method).toBe('MANUAL_OPERATOR_REVIEW');
      expect(method.notes).toContain('manual operator review');
    });

    it('should report false for external verification when real keys are not in environment', () => {
      expect(isExternalVerificationConfigured()).toBe(false);
    });
  });
});
