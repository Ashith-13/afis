import {
  generateCustomerId,
  isValidCustomerId,
  CUSTOMER_ID_PREFIX,
  CUSTOMER_ID_REGEX,
} from './customerId';

describe('customerId utility (IP-06)', () => {
  describe('generateCustomerId', () => {
    it('generates an identifier starting with AFIS-CUST- prefix', () => {
      const id = generateCustomerId();
      expect(id.startsWith(CUSTOMER_ID_PREFIX)).toBe(true);
    });

    it('generates an identifier matching CUSTOMER_ID_REGEX', () => {
      const id = generateCustomerId();
      expect(CUSTOMER_ID_REGEX.test(id)).toBe(true);
      expect(id).toMatch(/^AFIS-CUST-[0-9A-F]{10}$/);
    });

    it('generates unique identifiers across rapid successive calls with zero collisions', () => {
      const count = 1000;
      const ids = new Set<string>();
      for (let i = 0; i < count; i++) {
        ids.add(generateCustomerId());
      }
      expect(ids.size).toBe(count);
    });

    it('generates IDs with exactly 20 characters length (10 prefix + 10 hex)', () => {
      const id = generateCustomerId();
      expect(id.length).toBe(20);
    });
  });

  describe('isValidCustomerId', () => {
    it('returns true for valid generated customer IDs', () => {
      const id = generateCustomerId();
      expect(isValidCustomerId(id)).toBe(true);
      expect(isValidCustomerId('AFIS-CUST-0123456789')).toBe(true);
      expect(isValidCustomerId('AFIS-CUST-ABCDEF0123')).toBe(true);
    });

    it('handles lowercase hex by normalizing before check', () => {
      expect(isValidCustomerId('afis-cust-abcdef0123')).toBe(true);
      expect(isValidCustomerId('  AFIS-CUST-ABCDEF0123  ')).toBe(true);
    });

    it('returns false for invalid formats', () => {
      expect(isValidCustomerId(null)).toBe(false);
      expect(isValidCustomerId(undefined)).toBe(false);
      expect(isValidCustomerId('')).toBe(false);
      expect(isValidCustomerId('CUST-12345')).toBe(false);
      expect(isValidCustomerId('AFIS-CUST-1234')).toBe(false); // Too short
      expect(isValidCustomerId('AFIS-CUST-1234567890123')).toBe(false); // Too long
      expect(isValidCustomerId('AFIS-CUST-GHIJKLMNOP')).toBe(false); // Non-hex characters
      expect(isValidCustomerId('507f1f77bcf86cd799439011')).toBe(false); // Raw MongoDB ObjectId
    });
  });
});
