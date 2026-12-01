import { WagonType, WagonStatus } from '../models/Wagon';

/**
 * fleetCompatibilityService.ts
 * Domain rules and invariants for IR Rolling Stock classification,
 * rake co-marshaling compatibility, commodity-to-wagon assignment,
 * and wagon lifecycle state transitions.
 *
 * Spec: AFIS 2.0 — Phase 1, Section E: Fleet & Rake Management Hardening.
 */

export interface CompatibilityResult {
  compatible: boolean;
  reason?: string;
}

/**
 * Standard Indian Railway Rolling Stock families.
 * Wagons belonging to different incompatible functional families
 * cannot be co-marshaled into a single block freight rake.
 */
export const WAGON_FAMILIES: Record<string, WagonType[]> = {
  bulk_open: ['BOXN', 'BOBR', 'BOST', 'hopper', 'gondola'],
  covered_freight: ['BCN', 'BCNA', 'boxcar'],
  liquid_tanker: ['BTPN', 'tanker'],
  flat_intermodal: ['BFNSM', 'BFKN', 'flatcar'],
};

/**
 * Permitted commodity-to-wagon-type compatibility matrix based on
 * Indian Railways operating standards and documented project constraints.
 */
export const COMMODITY_WAGON_MATRIX: Record<string, WagonType[]> = {
  Coal: ['BOXN', 'BOBR', 'hopper', 'gondola'],
  'Iron Ore': ['BOST', 'BOXN', 'gondola'],
  Cement: ['BCNA', 'BCN', 'boxcar'],
  Steel: ['BFNSM', 'BOST', 'flatcar'],
  Foodgrains: ['BCN', 'BCNA', 'boxcar'],
  Fertilizer: ['BCN', 'BCNA', 'boxcar'],
  POL: ['BTPN', 'tanker'],
  Petroleum: ['BTPN', 'tanker'],
  Container: ['BFKN', 'flatcar'],
  Automobiles: ['flatcar', 'boxcar'],
  General: ['BOXN', 'BCNA', 'BCN', 'boxcar'],
  Other: ['BOXN', 'BCNA', 'BCN', 'boxcar', 'flatcar'],
};

/**
 * Booking-form commodity labels that differ from the matrix keys.
 */
const COMMODITY_ALIASES: Record<string, string> = {
  grains: 'Foodgrains',
  foodgrain: 'Foodgrains',
  containers: 'Container',
  'steel coils': 'Steel',
};

/**
 * Maps a commodity label to its key in COMMODITY_WAGON_MATRIX ('Other' when unknown).
 */
export function normalizeCommodity(commodity: string): string {
  const trimmed = (commodity || '').trim().toLowerCase();
  if (COMMODITY_ALIASES[trimmed]) return COMMODITY_ALIASES[trimmed];
  return Object.keys(COMMODITY_WAGON_MATRIX).find((k) => k.toLowerCase() === trimmed) || 'Other';
}

/**
 * Valid lifecycle state transitions for Wagon entities.
 * Enforces that fleet units cannot jump states illegally (e.g. available directly to in-transit,
 * or maintenance directly to assigned).
 */
export const VALID_WAGON_TRANSITIONS: Record<WagonStatus, WagonStatus[]> = {
  available: ['available', 'assigned', 'in-transit', 'maintenance'],
  assigned: ['assigned', 'in-transit', 'available', 'maintenance'],
  'in-transit': ['in-transit', 'assigned', 'available', 'maintenance'],
  maintenance: ['maintenance', 'available'],
};

/**
 * Validates whether a wagon status transition is permitted by the domain model.
 */
export function isValidWagonTransition(from: WagonStatus, to: WagonStatus): boolean {
  if (from === to) return true;
  const allowed = VALID_WAGON_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

/**
 * Returns the family name for a given wagon type.
 */
export function getWagonFamily(wagonType: WagonType): string | undefined {
  for (const [family, types] of Object.entries(WAGON_FAMILIES)) {
    if (types.includes(wagonType)) {
      return family;
    }
  }
  return undefined;
}

/**
 * Validates whether an array of wagon types are mutually compatible to be marshaled
 * into the same block rake.
 */
export function areWagonsCompatible(wagonTypes: WagonType[]): CompatibilityResult {
  if (!wagonTypes || wagonTypes.length <= 1) {
    return { compatible: true };
  }

  const firstType = wagonTypes[0];
  const firstFamily = getWagonFamily(firstType);

  if (!firstFamily) {
    return {
      compatible: true, // Unknown custom type treated leniently unless conflicting
    };
  }

  for (let i = 1; i < wagonTypes.length; i++) {
    const currentType = wagonTypes[i];
    const currentFamily = getWagonFamily(currentType);

    if (currentFamily && currentFamily !== firstFamily) {
      return {
        compatible: false,
        reason: `Incompatible rolling stock types in rake: "${firstType}" (${firstFamily}) cannot be co-marshaled with "${currentType}" (${currentFamily}). Block rakes must contain homogeneous or compatible wagon classes.`,
      };
    }
  }

  return { compatible: true };
}

/**
 * Validates whether a wagon type can transport a specified commodity.
 */
export function isWagonCompatibleWithCommodity(
  wagonType: WagonType,
  commodity: string
): CompatibilityResult {
  if (!commodity) {
    return { compatible: true };
  }

  const allowedTypes = COMMODITY_WAGON_MATRIX[normalizeCommodity(commodity)];

  if (!allowedTypes || allowedTypes.includes(wagonType)) {
    return { compatible: true };
  }

  return {
    compatible: false,
    reason: `Wagon type "${wagonType}" is incompatible with commodity "${commodity}". Permitted rolling stock types: ${allowedTypes.join(', ')}.`,
  };
}

/**
 * Detects whether a database error indicates that multi-document ACID transactions
 * are unsupported by the underlying MongoDB deployment topology (e.g. standalone mongod).
 */
export function isTransactionUnsupportedError(error: any): boolean {
  if (!error) return false;
  if (error.code === 20 || error.codeName === 'IllegalOperation' || error.name === 'UnsupportedTopologyError') {
    return true;
  }
  if (typeof error.message === 'string') {
    const msg = error.message.toLowerCase();
    return Boolean(
      msg.includes('transaction numbers are only allowed') ||
      msg.includes('transactions are not supported') ||
      msg.includes('does not support transactions') ||
      msg.includes('replica set member or mongos') ||
      msg.includes('cannot start transaction on standalone')
    );
  }
  return false;
}

/**
 * Detects potential CSV formula injection payloads in input string.
 * Spreadsheet software (Excel, Calc, Sheets) evaluates cells starting with =, +, -, @, \t, \r as dynamic formulas.
 * In railway operations, identifiers must never begin with these characters.
 */
export function containsCsvFormulaInjection(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  const firstChar = trimmed[0];
  return ['=', '+', '-', '@', '\t', '\r'].includes(firstChar);
}
