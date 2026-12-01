/**
 * Unit tests for WagonDemandForecastService
 * Validates real WagonDemandForecastService static API
 */

import WagonDemandForecastService from './wagonDemandForecastService';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import CacheService from './cacheService';

jest.mock('../models/FreightRequest');
jest.mock('../models/Wagon');
jest.mock('./cacheService');

const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockCacheService = CacheService as jest.Mocked<typeof CacheService>;

describe('WagonDemandForecastService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCacheService.get.mockResolvedValue(null);
    mockCacheService.set.mockResolvedValue(undefined as any);
  });

  describe('forecastWagonDemand', () => {
    beforeEach(() => {
      // Mock wagon counts for availability
      mockWagon.countDocuments.mockImplementation((filter: any) => {
        if (!filter || Object.keys(filter).length === 0) return Promise.resolve(100) as any;
        if (filter.status === 'available') return Promise.resolve(40) as any;
        if (filter.status === 'assigned') return Promise.resolve(50) as any;
        if (filter.status === 'maintenance') return Promise.resolve(10) as any;
        return Promise.resolve(20) as any;
      });

      // Mock FreightRequest aggregation
      mockFreightRequest.aggregate.mockResolvedValue([
        {
          _id: { dayOfWeek: 2, commodity: 'Coal', destination: 'HWH' },
          count: 5,
          avgQuantity: 120,
        },
        {
          _id: { dayOfWeek: 4, commodity: 'Steel', destination: 'NDLS' },
          count: 3,
          avgQuantity: 100,
        },
      ]);

      // Mock pending requests find
      mockFreightRequest.find.mockReturnValue({
        select: jest.fn().mockResolvedValue([
          {
            commodityType: 'Coal',
            destinationStation: 'HWH',
            quantity: 120,
            createdAt: new Date(),
            estimatedDelivery: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
          },
        ]),
      } as any);

      // Mock maintenance wagons find
      mockWagon.find.mockReturnValue({
        select: jest.fn().mockResolvedValue([]),
      } as any);

      // Mock Wagon aggregate for wagon types
      mockWagon.aggregate.mockResolvedValue([
        { _id: 'BOXN', count: 60 },
        { _id: 'BOST', count: 40 },
      ]);
    });

    it('returns cached forecast when available', async () => {
      const cached = {
        station: 'NDLS',
        forecastHorizonDays: 7,
        generatedAt: new Date(),
        currentAvailability: { total: 100, available: 40, assigned: 50, maintenance: 10, utilizationRate: 50 },
        forecast: [],
        summary: {
          peakDay: null,
          peakDemand: 0,
          averageDemand: 0,
          shortfallDays: 0,
          overallRisk: 'low' as const,
          recommendation: 'Adequate wagons available.',
        },
        dataSource: 'Cache',
      };
      mockCacheService.get.mockResolvedValue(cached);

      const result = await WagonDemandForecastService.forecastWagonDemand({ station: 'NDLS', daysAhead: 7 });

      expect(result).toEqual(cached);
      expect(mockCacheService.get).toHaveBeenCalledWith('wagon-demand:NDLS:7:all');
      expect(mockWagon.countDocuments).not.toHaveBeenCalled();
    });

    it('generates a 7-day forecast with availability, daily breakdown, and summary', async () => {
      const result = await WagonDemandForecastService.forecastWagonDemand({ station: 'NDLS' });

      expect(result.station).toBe('NDLS');
      expect(result.forecastHorizonDays).toBe(7);
      expect(result.forecast).toHaveLength(7);
      expect(result.currentAvailability.total).toBe(100);
      expect(result.currentAvailability.available).toBe(40);
      expect(result.currentAvailability.utilizationRate).toBe(50);
      expect(result.summary).toHaveProperty('peakDemand');
      expect(result.summary).toHaveProperty('overallRisk');
      expect(result.summary).toHaveProperty('recommendation');
      expect(mockCacheService.set).toHaveBeenCalled();
    });

    it('filters forecast by wagonType when specified', async () => {
      const result = await WagonDemandForecastService.forecastWagonDemand({
        station: 'NDLS',
        daysAhead: 5,
        wagonType: 'BOXN',
      });

      expect(result.forecastHorizonDays).toBe(5);
      expect(result.forecast).toHaveLength(5);
      expect(mockCacheService.get).toHaveBeenCalledWith('wagon-demand:NDLS:5:BOXN');
    });

    it('handles zero historical bookings cleanly with heuristic baseline', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockFreightRequest.find.mockReturnValue({
        select: jest.fn().mockResolvedValue([]),
      } as any);

      const result = await WagonDemandForecastService.forecastWagonDemand({ station: 'EMPTY_STATION', daysAhead: 3 });

      expect(result.station).toBe('EMPTY_STATION');
      expect(result.forecast).toHaveLength(3);
      expect(result.dataSource).toBe('Heuristic baseline');
      expect(result.summary.overallRisk).toBeDefined();
    });

    it('computes shortfall and elevates risk level when demand exceeds availability', async () => {
      // Set zero available wagons so any demand triggers shortfall
      mockWagon.countDocuments.mockImplementation((filter: any) => {
        if (!filter || Object.keys(filter).length === 0) return Promise.resolve(50) as any;
        if (filter.status === 'available') return Promise.resolve(0) as any;
        if (filter.status === 'assigned') return Promise.resolve(50) as any;
        return Promise.resolve(0) as any;
      });

      const result = await WagonDemandForecastService.forecastWagonDemand({ station: 'NDLS', daysAhead: 7 });

      expect(result.summary.shortfallDays).toBeGreaterThan(0);
      expect(['medium', 'high', 'critical']).toContain(result.summary.overallRisk);
      expect(result.summary.recommendation).toMatch(/CRITICAL|HIGH|MEDIUM/i);
    });

    it('propagates errors when database query fails', async () => {
      mockWagon.countDocuments.mockRejectedValue(new Error('DB connection lost'));

      await expect(
        WagonDemandForecastService.forecastWagonDemand({ station: 'NDLS' })
      ).rejects.toThrow('DB connection lost');
    });
  });
});