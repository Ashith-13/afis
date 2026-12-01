/**
 * capacityGuard.ts
 *
 * Concurrency-safe, authoritative capacity enforcement and rolling stock inventory guard.
 * Prevents overbooking under high concurrent load using atomic conditional database operations.
 *
 * Domain: AFIS 2.0 — Task P1-F / IP-18: Configurable Booking Windows & Capacity Guard
 */

import mongoose from 'mongoose';
import StationDailySlot from '../models/StationDailySlot';
import Station from '../models/Station';
import Wagon from '../models/Wagon';
import Alert from '../models/Alert';
import { getBookingWindowConfig } from './bookingWindowPolicy';
import logger from './logger';

export interface CapacityReservationResult {
  success: boolean;
  stationCode: string;
  date: string;
  requestedQuantity: number;
  availableCapacity: number;
  maxCapacity: number;
  bookedQuantity: number;
  message?: string;
  statusCode?: number;
}

export interface InventoryCheckResult {
  allowed: boolean;
  availableWagonsCount: number;
  availableWagonCapacityMt: number;
  requestedQuantity: number;
  message?: string;
  statusCode?: number;
}

/**
 * Resolves maximum daily booking capacity for a station yard.
 */
export async function getStationDailyCapacity(
  stationCode: string,
  session?: mongoose.ClientSession
): Promise<number> {
  const config = getBookingWindowConfig();
  try {
    const stationQuery = Station.findOne({ code: stationCode.toUpperCase().trim() });
    const station = session && typeof (stationQuery as any)?.session === 'function'
      ? await (stationQuery as any).session(session)
      : await stationQuery;

    if (station && station.yardCapacity && station.yardCapacity > 0) {
      // In Indian Railways yards, each yard track wagon capacity translates to ~60 MT per wagon slot.
      // Yard capacity is respected, with a floor of the station yard capacity * 60 MT or configured default.
      return Math.max(station.yardCapacity * 60, config.maxDailyStationCapacityMt);
    }
  } catch (err: any) {
    logger.warn(`Could not resolve yard capacity for station ${stationCode}: ${err.message}`);
  }

  return config.maxDailyStationCapacityMt;
}

/**
 * Concurrency-safe atomic capacity reservation for a station and date.
 * Uses conditional MongoDB update with document locking to prevent overbooking races.
 */
export async function reserveStationSlotCapacity(
  stationCode: string,
  date: string,
  requestedQuantity: number,
  session: mongoose.ClientSession,
  overrideMaxCapacity?: number
): Promise<CapacityReservationResult> {
  const cleanStation = stationCode.toUpperCase().trim();
  const maxCapacity = overrideMaxCapacity || (await getStationDailyCapacity(cleanStation, session));

  // Step 1: Ensure slot record exists (idempotent upsert without altering bookedQuantity)
  await StationDailySlot.updateOne(
    { stationCode: cleanStation, date },
    {
      $setOnInsert: {
        stationCode: cleanStation,
        date,
        bookedQuantity: 0,
        maxCapacity,
        bookingCount: 0,
      },
    },
    { upsert: true, session }
  );

  // Step 2: Atomic conditional increment
  // Concurrently safe: only succeeds if (bookedQuantity + requestedQuantity <= maxCapacity)
  const reserved = await StationDailySlot.findOneAndUpdate(
    {
      stationCode: cleanStation,
      date,
      $expr: {
        $lte: [{ $add: ['$bookedQuantity', requestedQuantity] }, '$maxCapacity'],
      },
    },
    {
      $inc: {
        bookedQuantity: requestedQuantity,
        bookingCount: 1,
      },
    },
    {
      session,
      new: true,
    }
  );

  if (!reserved) {
    // Capacity exceeded: query current utilization for precise diagnostic error
    const currentQuery = StationDailySlot.findOne({ stationCode: cleanStation, date });
    const current = session && typeof (currentQuery as any)?.session === 'function'
      ? await (currentQuery as any).session(session)
      : await currentQuery;

    const currentBooked = current ? current.bookedQuantity : 0;
    const currentMax = current ? current.maxCapacity : maxCapacity;
    const available = Math.max(0, currentMax - currentBooked);

    return {
      success: false,
      stationCode: cleanStation,
      date,
      requestedQuantity,
      availableCapacity: available,
      maxCapacity: currentMax,
      bookedQuantity: currentBooked,
      statusCode: 409,
      message: `Daily station capacity limit exceeded for station ${cleanStation} on ${date}. Available: ${available} MT, Requested: ${requestedQuantity} MT, Max capacity: ${currentMax} MT.`,
    };
  }

  return {
    success: true,
    stationCode: cleanStation,
    date,
    requestedQuantity,
    availableCapacity: Math.max(0, reserved.maxCapacity - reserved.bookedQuantity),
    maxCapacity: reserved.maxCapacity,
    bookedQuantity: reserved.bookedQuantity,
  };
}

/**
 * Releases previously reserved slot capacity (e.g. upon freight rejection or cancellation).
 */
export async function releaseStationSlotCapacity(
  stationCode: string,
  date: string,
  quantity: number,
  session?: mongoose.ClientSession
): Promise<void> {
  const cleanStation = stationCode.toUpperCase().trim();
  try {
    await StationDailySlot.updateOne(
      { stationCode: cleanStation, date },
      {
        $inc: {
          bookedQuantity: -quantity,
          bookingCount: -1,
        },
      },
      session ? { session } : {}
    );
  } catch (err: any) {
    logger.error(`Failed to release station slot capacity for ${cleanStation} on ${date}: ${err.message}`);
    if (session && typeof (session as any).inTransaction === 'function' && (session as any).inTransaction()) {
      throw err;
    }
  }
}

/**
 * Enforces rolling stock fleet inventory and triggers operational alerts when depleted.
 */
export async function checkAndEnforceInventoryCapacity(
  commodityType: string,
  sourceStation: string,
  destinationStation: string,
  requestedQuantity: number,
  session: mongoose.ClientSession
): Promise<InventoryCheckResult> {
  const config = getBookingWindowConfig();

  // Query available wagons in authoritative inventory
  const countQuery = Wagon.countDocuments({ status: 'available' });
  const availCount = typeof (countQuery as any)?.session === 'function'
    ? await (countQuery as any).session(session)
    : await countQuery;

  // Approximate available capacity (~58 MT per available wagon)
  const approxAvailableCapacityMt = availCount * 58;

  // Trigger alert if zero available wagons in network
  if (availCount === 0) {
    await Alert.create(
      [
        {
          message: `No wagons available for booking from ${sourceStation} to ${destinationStation}`,
          severity: 'critical',
          category: 'wagon',
        },
      ],
      { session }
    );
  }

  // If inventory capacity guard is strictly enforced
  if (config.enforceInventoryCapacityGuard) {
    if (availCount < config.minAvailableWagons || approxAvailableCapacityMt < requestedQuantity) {
      return {
        allowed: false,
        availableWagonsCount: availCount,
        availableWagonCapacityMt: approxAvailableCapacityMt,
        requestedQuantity,
        statusCode: 409,
        message: `Unavailable rolling stock inventory: Requested ${requestedQuantity} MT requires available rolling stock. Currently available: ${availCount} wagons (~${approxAvailableCapacityMt} MT).`,
      };
    }
  }

  return {
    allowed: true,
    availableWagonsCount: availCount,
    availableWagonCapacityMt: approxAvailableCapacityMt,
    requestedQuantity,
  };
}
