import mongoose from 'mongoose';
import Wagon, { WagonType } from '../models/Wagon';
import { COMMODITY_WAGON_MATRIX, normalizeCommodity } from './fleetCompatibilityService';

/**
 * Estimates how many wagons a booking needs so the customer never has to work it out.
 *
 * Payload per wagon comes from the operator's own fleet records (median recorded
 * capacity of wagons of that type). Only when the fleet holds no wagons of a compatible
 * type is the reference payload table used, and the source is always reported.
 * "Available now" is a count of wagons whose recorded status is 'available' — a
 * confirmed record count, not a forecast of future availability.
 */

/**
 * Reference payloads (tonnes) from the AFIS allocation study (paper §II-A). Used only as a
 * labelled fallback; operators should confirm against RDSO wagon specifications.
 */
export const REFERENCE_PAYLOAD_TONNES: Partial<Record<WagonType, number>> = {
  BOXN: 58.81,
  BCNA: 58.8,
  BFNSM: 59.0,
  BTPN: 54.28,
  BOBR: 61.2,
};
export const REFERENCE_PAYLOAD_SOURCE = 'AFIS reference payload table (allocation study §II-A); verify against RDSO specifications';

export interface WagonOption {
  wagonType: WagonType;
  payloadTonnes: number;
  payloadSource: 'fleet-records' | 'reference-table';
  wagonsRequired: number;
  fleetWagonsOfType: number;
  availableNow: number;
  shortfallNow: number;
}

export interface WagonRequirementEstimate {
  commodity: string;
  normalizedCommodity: string;
  quantityTonnes: number | null;
  options: WagonOption[];
  recommended: WagonOption | null;
  computedAt: string;
  notes: string[];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function toTonnes(quantity: number, unit?: string): number | null {
  const u = (unit || 'tonnes').toLowerCase();
  if (['tonnes', 'tonne', 'mt', 'metric tonnes'].includes(u)) return quantity;
  if (['kg', 'kilograms'].includes(u)) return quantity / 1000;
  return null; // containers / TEU: tonnage unknown
}

export async function estimateWagonRequirement(
  commodity: string,
  quantity: number,
  unit?: string,
  session?: mongoose.ClientSession
): Promise<WagonRequirementEstimate> {
  const normalized = normalizeCommodity(commodity);
  const compatible = COMMODITY_WAGON_MATRIX[normalized] || COMMODITY_WAGON_MATRIX.Other;
  const quantityTonnes = toTonnes(quantity, unit);
  const notes: string[] = [];
  const computedAt = new Date().toISOString();

  if (quantityTonnes === null) {
    notes.push(`Wagon count cannot be estimated for quantities in "${unit}"; tonnage is required.`);
    return { commodity, normalizedCommodity: normalized, quantityTonnes, options: [], recommended: null, computedAt, notes };
  }

  const pipeline: mongoose.PipelineStage[] = [
    { $match: { wagonType: { $in: compatible }, capacity: { $gt: 0 } } },
    {
      $group: {
        _id: '$wagonType',
        capacities: { $push: '$capacity' },
        available: { $sum: { $cond: [{ $eq: ['$status', 'available'] }, 1, 0] } },
      },
    },
  ];
  const aggregate = Wagon.aggregate(pipeline);
  if (session) aggregate.session(session);
  const fleet = new Map<string, { capacities: number[]; available: number }>();
  for (const row of await aggregate) fleet.set(row._id, { capacities: row.capacities, available: row.available });

  const options: WagonOption[] = [];
  for (const wagonType of compatible) {
    const stats = fleet.get(wagonType);
    let payloadTonnes: number | undefined;
    let payloadSource: WagonOption['payloadSource'] = 'fleet-records';
    if (stats && stats.capacities.length > 0) {
      payloadTonnes = median(stats.capacities);
    } else if (REFERENCE_PAYLOAD_TONNES[wagonType]) {
      payloadTonnes = REFERENCE_PAYLOAD_TONNES[wagonType];
      payloadSource = 'reference-table';
    }
    if (!payloadTonnes) continue;
    const wagonsRequired = Math.ceil(quantityTonnes / payloadTonnes);
    const availableNow = stats?.available ?? 0;
    options.push({
      wagonType,
      payloadTonnes: Math.round(payloadTonnes * 100) / 100,
      payloadSource,
      wagonsRequired,
      fleetWagonsOfType: stats?.capacities.length ?? 0,
      availableNow,
      shortfallNow: Math.max(0, wagonsRequired - availableNow),
    });
  }

  if (options.length === 0) {
    notes.push(`No payload data for wagon types compatible with ${normalized} (${compatible.join(', ')}).`);
  }
  if (options.some((o) => o.payloadSource === 'reference-table')) notes.push(`Reference payloads: ${REFERENCE_PAYLOAD_SOURCE}.`);
  notes.push('"Available now" counts wagons recorded as available in AFIS; it is not a forecast and is not FOIS-verified.');

  // Prefer the option the current fleet can best cover, then the fewest wagons.
  const recommended =
    [...options].sort((a, b) => a.shortfallNow - b.shortfallNow || a.wagonsRequired - b.wagonsRequired)[0] || null;

  return { commodity, normalizedCommodity: normalized, quantityTonnes, options, recommended, computedAt, notes };
}
