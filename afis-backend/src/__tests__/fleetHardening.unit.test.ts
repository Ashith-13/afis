/**
 * fleetHardening.unit.test.ts
 * Unit tests for Fleet & Rake Management Hardening.
 * Tests domain rules, compatibility invariants, CSV formula sanitization,
 * lifecycle state machines, and controller error boundaries without external services.
 */

import {
  isValidWagonTransition,
  VALID_WAGON_TRANSITIONS,
  areWagonsCompatible,
  isWagonCompatibleWithCommodity,
  containsCsvFormulaInjection,
  isTransactionUnsupportedError,
  WAGON_FAMILIES,
} from '../services/fleetCompatibilityService';
import { WagonType, WagonStatus } from '../models/Wagon';

describe('Fleet & Rake Hardening — Unit & Domain Rule Tests', () => {
  describe('1. Wagon Lifecycle State Machine (VALID_WAGON_TRANSITIONS)', () => {
    it('permits valid transitions from available', () => {
      expect(isValidWagonTransition('available', 'available')).toBe(true);
      expect(isValidWagonTransition('available', 'assigned')).toBe(true);
      expect(isValidWagonTransition('available', 'in-transit')).toBe(true);
      expect(isValidWagonTransition('available', 'maintenance')).toBe(true);
    });

    it('permits valid transitions from assigned', () => {
      expect(isValidWagonTransition('assigned', 'assigned')).toBe(true);
      expect(isValidWagonTransition('assigned', 'in-transit')).toBe(true);
      expect(isValidWagonTransition('assigned', 'available')).toBe(true);
      expect(isValidWagonTransition('assigned', 'maintenance')).toBe(true);
    });

    it('permits valid transitions from in-transit', () => {
      expect(isValidWagonTransition('in-transit', 'in-transit')).toBe(true);
      expect(isValidWagonTransition('in-transit', 'assigned')).toBe(true);
      expect(isValidWagonTransition('in-transit', 'available')).toBe(true);
      expect(isValidWagonTransition('in-transit', 'maintenance')).toBe(true);
    });

    it('strictly restricts transitions from maintenance', () => {
      // Under maintenance: can only remain in maintenance or return to available once repaired
      expect(isValidWagonTransition('maintenance', 'maintenance')).toBe(true);
      expect(isValidWagonTransition('maintenance', 'available')).toBe(true);

      // Broken wagons CANNOT directly become assigned or in-transit
      expect(isValidWagonTransition('maintenance', 'assigned')).toBe(false);
      expect(isValidWagonTransition('maintenance', 'in-transit')).toBe(false);
    });

    it('rejects invalid/unknown statuses', () => {
      expect(isValidWagonTransition('available', 'unknown_status' as any)).toBe(false);
      expect(isValidWagonTransition('maintenance', 'scrapped' as any)).toBe(false);
    });
  });

  describe('2. Rolling Stock Co-Marshaling Compatibility (areWagonsCompatible)', () => {
    it('permits uniform homogeneous rake compositions', () => {
      expect(areWagonsCompatible(['BOXN', 'BOXN', 'BOXN']).compatible).toBe(true);
      expect(areWagonsCompatible(['BTPN', 'BTPN']).compatible).toBe(true);
      expect(areWagonsCompatible(['BCNA', 'BCNA', 'BCN']).compatible).toBe(true);
    });

    it('permits compatible wagons within the same rolling stock family', () => {
      // Open hopper & gondola bulk solid family
      expect(areWagonsCompatible(['BOXN', 'BOBR', 'BOST']).compatible).toBe(true);
      // Covered freight family
      expect(areWagonsCompatible(['BCNA', 'BCN', 'boxcar']).compatible).toBe(true);
      // Flat & intermodal container family
      expect(areWagonsCompatible(['BFNSM', 'BFKN', 'flatcar']).compatible).toBe(true);
    });

    it('rejects co-marshaling incompatible wagon families into a single block rake', () => {
      // Liquid petroleum tanker mixed with open coal hopper
      const tankerWithHopper = areWagonsCompatible(['BOXN', 'BTPN']);
      expect(tankerWithHopper.compatible).toBe(false);
      expect(tankerWithHopper.reason).toContain('Incompatible rolling stock types');
      expect(tankerWithHopper.reason).toContain('liquid_tanker');
      expect(tankerWithHopper.reason).toContain('bulk_open');

      // Covered cement car mixed with liquid tanker
      const coveredWithTanker = areWagonsCompatible(['BCNA', 'BTPN']);
      expect(coveredWithTanker.compatible).toBe(false);
      expect(coveredWithTanker.reason).toContain('cannot be co-marshaled');

      // Flat container car mixed with open bulk hopper
      const flatWithOpen = areWagonsCompatible(['BFKN', 'BOXN']);
      expect(flatWithOpen.compatible).toBe(false);
    });

    it('handles empty or single-wagon compositions safely', () => {
      expect(areWagonsCompatible([]).compatible).toBe(true);
      expect(areWagonsCompatible(['BOXN']).compatible).toBe(true);
    });
  });

  describe('3. Commodity to Wagon Type Compatibility (isWagonCompatibleWithCommodity)', () => {
    it('validates Coal transport in BOXN and BOBR open hoppers', () => {
      expect(isWagonCompatibleWithCommodity('BOXN', 'Coal').compatible).toBe(true);
      expect(isWagonCompatibleWithCommodity('BOBR', 'Coal').compatible).toBe(true);
      // Coal in liquid tanker or flatcar is invalid
      expect(isWagonCompatibleWithCommodity('BTPN', 'Coal').compatible).toBe(false);
      expect(isWagonCompatibleWithCommodity('BFKN', 'Coal').compatible).toBe(false);
    });

    it('validates Petroleum / POL transport exclusively in BTPN / tanker stock', () => {
      expect(isWagonCompatibleWithCommodity('BTPN', 'POL').compatible).toBe(true);
      expect(isWagonCompatibleWithCommodity('tanker', 'Petroleum').compatible).toBe(true);
      // Liquid POL in open hopper is strictly incompatible
      const coalInTanker = isWagonCompatibleWithCommodity('BOXN', 'POL');
      expect(coalInTanker.compatible).toBe(false);
      expect(coalInTanker.reason).toContain('incompatible with commodity "POL"');
    });

    it('validates Cement transport in BCNA and covered cars', () => {
      expect(isWagonCompatibleWithCommodity('BCNA', 'Cement').compatible).toBe(true);
      expect(isWagonCompatibleWithCommodity('BCN', 'Cement').compatible).toBe(true);
      // Cement in open hopper without covering or tanker
      expect(isWagonCompatibleWithCommodity('BTPN', 'Cement').compatible).toBe(false);
    });

    it('validates Steel transport in BFNSM and BOST flat/gondola stock', () => {
      expect(isWagonCompatibleWithCommodity('BFNSM', 'Steel').compatible).toBe(true);
      expect(isWagonCompatibleWithCommodity('BOST', 'Steel').compatible).toBe(true);
      expect(isWagonCompatibleWithCommodity('BTPN', 'Steel').compatible).toBe(false);
    });
  });

  describe('4. CSV Formula Injection Detection (containsCsvFormulaInjection)', () => {
    it('detects formula injection trigger characters at string start', () => {
      expect(containsCsvFormulaInjection('=SUM(A1:A10)')).toBe(true);
      expect(containsCsvFormulaInjection('+cmd|"/C calc"!A0')).toBe(true);
      expect(containsCsvFormulaInjection('-2+3+cmd|')).toBe(true);
      expect(containsCsvFormulaInjection('@HYPERLINK("http://attacker.com")')).toBe(true);
      expect(containsCsvFormulaInjection('\t=1+1')).toBe(true);
      expect(containsCsvFormulaInjection('\r=cmd')).toBe(true);
    });

    it('permits legitimate Indian Railway identifiers and alphanumeric text', () => {
      expect(containsCsvFormulaInjection('IR-BOXN-10023')).toBe(false);
      expect(containsCsvFormulaInjection('NDLS')).toBe(false);
      expect(containsCsvFormulaInjection('Mumbai Central Yard')).toBe(false);
      expect(containsCsvFormulaInjection('58')).toBe(false);
      expect(containsCsvFormulaInjection('available')).toBe(false);
    });
  });

  describe('5. Transaction Unsupported Error Identification', () => {
    it('identifies MongoDB standalone and topology transaction errors', () => {
      expect(
        isTransactionUnsupportedError(
          new Error('Transaction numbers are only allowed on a replica set member or mongos')
        )
      ).toBe(true);

      expect(
        isTransactionUnsupportedError(
          new Error('This MongoDB deployment does not support transactions')
        )
      ).toBe(true);

      expect(
        isTransactionUnsupportedError({
          code: 20,
          message: 'Cannot start transaction on standalone instance',
        })
      ).toBe(true);

      expect(
        isTransactionUnsupportedError({
          name: 'UnsupportedTopologyError',
          message: 'FATAL: MongoDB deployment topology does not support multi-document ACID transactions.',
        })
      ).toBe(true);
    });

    it('does not misclassify unrelated application errors as transaction unsupported', () => {
      expect(isTransactionUnsupportedError(new Error('Validation failed'))).toBe(false);
      expect(isTransactionUnsupportedError(new Error('Cast to ObjectId failed'))).toBe(false);
      expect(isTransactionUnsupportedError(new Error('E11000 duplicate key error'))).toBe(false);
    });
  });
});
