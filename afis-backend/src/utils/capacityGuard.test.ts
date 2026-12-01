/**
 * capacityGuard.test.ts
 *
 * Unit tests for atomic capacity reservation, rolling stock inventory guard,
 * overbooking protection, and slot capacity release.
 *
 * Spec: AFIS 2.0 — Task P1-F / IP-18: Configurable Booking Windows & Capacity Guard
 */

import mongoose from 'mongoose';
import {
  reserveStationSlotCapacity,
  releaseStationSlotCapacity,
  checkAndEnforceInventoryCapacity,
  getStationDailyCapacity,
} from './capacityGuard';
import StationDailySlot from '../models/StationDailySlot';
import Station from '../models/Station';
import Wagon from '../models/Wagon';
import Alert from '../models/Alert';

jest.mock('../models/StationDailySlot');
jest.mock('../models/Station');
jest.mock('../models/Wagon');
jest.mock('../models/Alert');

const mockStationDailySlot = StationDailySlot as jest.Mocked<typeof StationDailySlot>;
const mockStation = Station as jest.Mocked<typeof Station>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockAlert = Alert as jest.Mocked<typeof Alert>;

describe('CapacityGuard (IP-18)', () => {
  let mockSession: any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSession = {
      id: 'mock-session-id',
    } as any;
  });

  describe('getStationDailyCapacity', () => {
    it('should return configured default capacity when station has no yardCapacity', async () => {
      mockStation.findOne.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      const capacity = await getStationDailyCapacity('NDLS', mockSession);
      expect(capacity).toBe(50000);
    });

    it('should scale yardCapacity to metric tonnes (60 MT per wagon slot)', async () => {
      mockStation.findOne.mockReturnValue({
        session: jest.fn().mockResolvedValue({
          code: 'NDLS',
          yardCapacity: 1000, // 1000 wagons * 60 MT = 60,000 MT
        }),
      } as any);

      const capacity = await getStationDailyCapacity('NDLS', mockSession);
      expect(capacity).toBe(60000);
    });
  });

  describe('reserveStationSlotCapacity', () => {
    it('should reserve slot capacity successfully when under max limit', async () => {
      mockStationDailySlot.updateOne.mockResolvedValue({} as any);
      mockStationDailySlot.findOneAndUpdate.mockResolvedValue({
        stationCode: 'NDLS',
        date: '2026-10-25',
        bookedQuantity: 5000,
        maxCapacity: 50000,
        bookingCount: 1,
      } as any);

      const result = await reserveStationSlotCapacity(
        'NDLS',
        '2026-10-25',
        5000,
        mockSession,
        50000
      );

      expect(result.success).toBe(true);
      expect(result.bookedQuantity).toBe(5000);
      expect(result.availableCapacity).toBe(45000);
      expect(mockStationDailySlot.updateOne).toHaveBeenCalledWith(
        { stationCode: 'NDLS', date: '2026-10-25' },
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({
            stationCode: 'NDLS',
            date: '2026-10-25',
            bookedQuantity: 0,
            maxCapacity: 50000,
          }),
        }),
        { upsert: true, session: mockSession }
      );
      expect(mockStationDailySlot.findOneAndUpdate).toHaveBeenCalledWith(
        {
          stationCode: 'NDLS',
          date: '2026-10-25',
          $expr: {
            $lte: [{ $add: ['$bookedQuantity', 5000] }, '$maxCapacity'],
          },
        },
        {
          $inc: {
            bookedQuantity: 5000,
            bookingCount: 1,
          },
        },
        { session: mockSession, new: true }
      );
    });

    it('should reject reservation and return 409 when slot capacity would be exceeded', async () => {
      mockStationDailySlot.updateOne.mockResolvedValue({} as any);
      // Atomic conditional update returns null when condition ($lte) fails
      mockStationDailySlot.findOneAndUpdate.mockResolvedValue(null);
      mockStationDailySlot.findOne.mockReturnValue({
        session: jest.fn().mockResolvedValue({
          stationCode: 'NDLS',
          date: '2026-10-25',
          bookedQuantity: 48000,
          maxCapacity: 50000,
        }),
      } as any);

      const result = await reserveStationSlotCapacity(
        'NDLS',
        '2026-10-25',
        5000, // 48000 + 5000 = 53000 > 50000
        mockSession,
        50000
      );

      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
      expect(result.availableCapacity).toBe(2000);
      expect(result.message).toContain('Daily station capacity limit exceeded');
      expect(result.message).toContain('Available: 2000 MT, Requested: 5000 MT');
    });
  });

  describe('releaseStationSlotCapacity', () => {
    it('should decrement bookedQuantity and bookingCount upon release', async () => {
      mockStationDailySlot.updateOne.mockResolvedValue({} as any);

      await releaseStationSlotCapacity('NDLS', '2026-10-25', 2500, mockSession);

      expect(mockStationDailySlot.updateOne).toHaveBeenCalledWith(
        { stationCode: 'NDLS', date: '2026-10-25' },
        {
          $inc: {
            bookedQuantity: -2500,
            bookingCount: -1,
          },
        },
        { session: mockSession }
      );
    });
  });

  describe('checkAndEnforceInventoryCapacity', () => {
    it('should create an operational critical alert when available wagons are 0', async () => {
      mockWagon.countDocuments.mockResolvedValue(0 as any);
      mockAlert.create.mockResolvedValue({} as any);

      const result = await checkAndEnforceInventoryCapacity(
        'Coal',
        'NDLS',
        'HWH',
        1000,
        mockSession
      );

      expect(mockAlert.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            message: 'No wagons available for booking from NDLS to HWH',
            severity: 'critical',
            category: 'wagon',
          }),
        ]),
        { session: mockSession }
      );
      // By default with enforceInventoryCapacityGuard=false, booking passes for operator review
      expect(result.allowed).toBe(true);
      expect(result.availableWagonsCount).toBe(0);
    });

    it('should allow booking when available rolling stock exists', async () => {
      mockWagon.countDocuments.mockResolvedValue(10 as any);

      const result = await checkAndEnforceInventoryCapacity(
        'Steel',
        'BBS',
        'SBC',
        500,
        mockSession
      );

      expect(result.allowed).toBe(true);
      expect(result.availableWagonsCount).toBe(10);
      expect(result.availableWagonCapacityMt).toBe(580);
      expect(mockAlert.create).not.toHaveBeenCalled();
    });
  });
});
