/**
 * Unit tests for CongestionForecastService
 * Target: 80% coverage
 */

import { CongestionForecastService } from './congestionForecastService';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import CacheService from './cacheService';

jest.mock('../models/FreightRequest');
jest.mock('../models/Wagon');
jest.mock('./cacheService');

const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockCacheService = CacheService as jest.Mocked<typeof CacheService>;

describe('CongestionForecastService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCacheService.get.mockResolvedValue(null);
    mockCacheService.set.mockResolvedValue(true);
  });

  describe('forecastCongestion', () => {
    const mockHistoricalData = [
      { _id: 8, count: 10 },
      { _id: 9, count: 12 },
      { _id: 10, count: 8 },
      { _id: 18, count: 15 },
      { _id: 19, count: 13 },
    ];

    beforeEach(() => {
      mockFreightRequest.aggregate.mockResolvedValue(mockHistoricalData);
      mockFreightRequest.countDocuments.mockResolvedValue(5);
      mockWagon.countDocuments.mockResolvedValue(100);
      mockFreightRequest.find.mockReturnValue({
        select: jest.fn().mockResolvedValue([]),
      } as any);
    });

    it('should forecast congestion for a station', async () => {
      const result = await CongestionForecastService.forecastCongestion({
        station: 'NDLS',
        hoursAhead: 24,
      });

      expect(result).toHaveProperty('station');
      expect(result.station).toBe('NDLS');
      expect(result).toHaveProperty('forecast');
      expect(result.forecast).toHaveLength(24);
      expect(result.forecast[0]).toHaveProperty('timestamp');
      expect(result.forecast[0]).toHaveProperty('predictedCongestion');
      expect(result.forecast[0]).toHaveProperty('confidenceInterval');
      expect(result.forecast[0]).toHaveProperty('predictedThroughput');
      expect(result.forecast[0]).toHaveProperty('bottleneckRisk');
      expect(result.forecast[0]).toHaveProperty('recommendation');
    });

    it('should use cached forecast when available', async () => {
      const cachedForecast = {
        station: 'NDLS',
        forecastHorizon: 24,
        granularity: 'hourly' as const,
        generatedAt: new Date(),
        currentCongestion: 50,
        currentThroughput: 10,
        forecast: [{ timestamp: new Date(), predictedCongestion: 40, confidenceInterval: { lower: 35, upper: 45 }, predictedThroughput: 5, bottleneckRisk: 'low' as const, recommendation: 'Normal' }],
        summary: { peakCongestionTime: null, maxCongestion: 40, avgCongestion: 40, criticalPeriods: 0, recommendation: 'Normal' },
        dataSource: 'cached',
      };
      mockCacheService.get.mockResolvedValue(cachedForecast);

      const result = await CongestionForecastService.forecastCongestion({
        station: 'NDLS',
        hoursAhead: 24,
      });

      expect(result).toEqual(cachedForecast);
      expect(mockFreightRequest.aggregate).not.toHaveBeenCalled();
    });

    it('should handle station with no historical data', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockFreightRequest.countDocuments.mockResolvedValue(0);

      const result = await CongestionForecastService.forecastCongestion({
        station: 'UNKNOWN',
        hoursAhead: 24,
      });

      expect(result.forecast).toHaveLength(24);
      expect(result.dataSource).toBe('Heuristic baseline');
    });

    it('should respect hoursAhead parameter', async () => {
      const result = await CongestionForecastService.forecastCongestion({
        station: 'NDLS',
        hoursAhead: 12,
      });

      expect(result.forecast).toHaveLength(12);
    });

    it('should default to 24 hours when not specified', async () => {
      const result = await CongestionForecastService.forecastCongestion({
        station: 'NDLS',
      });

      expect(result.forecast).toHaveLength(24);
    });

    it('should set summary with peak congestion', async () => {
      const result = await CongestionForecastService.forecastCongestion({
        station: 'NDLS',
        hoursAhead: 24,
      });

      expect(result.summary).toHaveProperty('peakCongestionTime');
      expect(result.summary).toHaveProperty('maxCongestion');
      expect(result.summary).toHaveProperty('avgCongestion');
      expect(result.summary).toHaveProperty('criticalPeriods');
      expect(result.summary).toHaveProperty('recommendation');
    });
  });

  describe('getTimeMultiplier', () => {
    it('should return higher multiplier for morning peak', () => {
      const morningPeak = (CongestionForecastService as any).getTimeMultiplier(8);
      expect(morningPeak).toBe(1.3);
    });

    it('should return higher multiplier for evening peak', () => {
      const eveningPeak = (CongestionForecastService as any).getTimeMultiplier(18);
      expect(eveningPeak).toBe(1.25);
    });

    it('should return lower multiplier for night', () => {
      const night = (CongestionForecastService as any).getTimeMultiplier(2);
      expect(night).toBe(0.7);
    });

    it('should return 1.0 for off-peak', () => {
      const offPeak = (CongestionForecastService as any).getTimeMultiplier(13);
      expect(offPeak).toBe(1.0);
    });
  });

  describe('getBottleneckRisk', () => {
    it('should return low for congestion <= 30', () => {
      expect((CongestionForecastService as any).getBottleneckRisk(25)).toBe('low');
    });

    it('should return medium for congestion 31-55', () => {
      expect((CongestionForecastService as any).getBottleneckRisk(40)).toBe('medium');
    });

    it('should return high for congestion 56-80', () => {
      expect((CongestionForecastService as any).getBottleneckRisk(70)).toBe('high');
    });

    it('should return critical for congestion > 80', () => {
      expect((CongestionForecastService as any).getBottleneckRisk(90)).toBe('critical');
    });
  });

  describe('getRecommendation', () => {
    it('should return reroute for critical', () => {
      expect((CongestionForecastService as any).getRecommendation(90, 8, 'critical')).toContain('Reroute');
    });

    it('should return increase capacity for high', () => {
      expect((CongestionForecastService as any).getRecommendation(70, 8, 'high')).toContain('capacity');
    });

    it('should return schedule outside peak for medium morning', () => {
      expect((CongestionForecastService as any).getRecommendation(40, 8, 'medium')).toContain('outside peak');
    });

    it('should return monitor for medium non-peak', () => {
      expect((CongestionForecastService as any).getRecommendation(40, 13, 'medium')).toContain('Monitor');
    });

    it('should return normal for low', () => {
      expect((CongestionForecastService as any).getRecommendation(20, 13, 'low')).toContain('Normal');
    });
  });

  describe('computeSummary', () => {
    it('should handle empty forecast', () => {
      const summary = (CongestionForecastService as any).computeSummary([]);
      expect(summary.maxCongestion).toBe(0);
      expect(summary.avgCongestion).toBe(0);
    });

    it('should compute summary from forecast', () => {
      const forecast = [
        { predictedCongestion: 50, timestamp: new Date(), bottleneckRisk: 'medium' },
        { predictedCongestion: 90, timestamp: new Date(), bottleneckRisk: 'critical' },
      ];
      const summary = (CongestionForecastService as any).computeSummary(forecast);
      expect(summary.maxCongestion).toBe(90);
      expect(summary.avgCongestion).toBe(70);
      expect(summary.criticalPeriods).toBe(1);
    });
  });
});