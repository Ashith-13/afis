/**
 * Unit tests for DemandPredictionService
 * Target: 80% coverage
 */

import mongoose from 'mongoose';
import { getHistoricalDemand, predictDemand, retrainDemandModel, getTopDemandStations } from './demandPredictionService';
import FreightRequest from '../models/FreightRequest';
import Analytics from '../models/Analytics';
import logger from '../utils/logger';

// Mock dependencies
jest.mock('../models/FreightRequest');
jest.mock('../models/Analytics');
jest.mock('../utils/logger');

const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockAnalytics = Analytics as jest.Mocked<typeof Analytics>;
const mockLogger = logger as jest.Mocked<typeof logger>;

describe('DemandPredictionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAnalytics.aggregate = jest.fn().mockResolvedValue([]);
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-06-15'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('getHistoricalDemand', () => {
    it('should return historical demand with MongoDB data when available', async () => {
      const mockAgg = [{
        totalQuantity: 5000,
        count: 10,
      }];

      mockFreightRequest.aggregate.mockResolvedValue(mockAgg);

      const result = await getHistoricalDemand('NDLS', 'coal');

      expect(result).toHaveLength(12);
      expect(result[0]).toHaveProperty('month');
      expect(result[0]).toHaveProperty('station', 'NDLS');
      expect(result[0]).toHaveProperty('commodity', 'coal');
      expect(result[0]).toHaveProperty('actualDemand');
      expect(result[0]).toHaveProperty('predictedDemand');
      expect(result[0]).toHaveProperty('confidence');
      expect(result[0]).toHaveProperty('dataSource');
      expect(mockFreightRequest.aggregate).toHaveBeenCalledTimes(12);
    });

    it('should return fallback data when no MongoDB bookings exist', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([{ totalQuantity: 0, count: 0 }]);

      const result = await getHistoricalDemand('NDLS', 'coal');

      expect(result).toHaveLength(12);
      expect(result[0].dataSource).toBe('IR baseline estimate');
      expect(result[0].confidence).toBe(45);
    });

    it('should use data.gov.in baseline when available', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([{ totalQuantity: 0, count: 0 }]);
      mockAnalytics.aggregate.mockResolvedValue([{ totalDemand: 3000 }]);

      const result = await getHistoricalDemand('NDLS', 'coal');

      expect(result).toHaveLength(12);
      expect(result[0].dataSource).toBe('data.gov.in');
      expect(result[0].confidence).toBe(85);
    });

    it('should return no data when no baseline exists', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([{ totalQuantity: 0, count: 0 }]);
      mockAnalytics.aggregate.mockResolvedValue([]);

      const result = await getHistoricalDemand('UNKNOWN', 'unknown_commodity');

      expect(result).toHaveLength(12);
      expect(result[0].dataSource).toBe('no data');
      expect(result[0].confidence).toBe(20);
      expect(result[0].actualDemand).toBe(0);
    });
  });

  describe('predictDemand', () => {
    it('should predict demand using linear regression on historical data', async () => {
      // Mock historical demand to return data with trend
      const historicalData = [
        { month: 'Jan 2024', station: 'NDLS', commodity: 'coal', actualDemand: 1000, predictedDemand: 1000, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Feb 2024', station: 'NDLS', commodity: 'coal', actualDemand: 1200, predictedDemand: 1200, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Mar 2024', station: 'NDLS', commodity: 'coal', actualDemand: 1400, predictedDemand: 1400, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Apr 2024', station: 'NDLS', commodity: 'coal', actualDemand: 1600, predictedDemand: 1600, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'May 2024', station: 'NDLS', commodity: 'coal', actualDemand: 1800, predictedDemand: 1800, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Jun 2024', station: 'NDLS', commodity: 'coal', actualDemand: 2000, predictedDemand: 2000, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Jul 2024', station: 'NDLS', commodity: 'coal', actualDemand: 2200, predictedDemand: 2200, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Aug 2024', station: 'NDLS', commodity: 'coal', actualDemand: 2400, predictedDemand: 2400, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Sep 2024', station: 'NDLS', commodity: 'coal', actualDemand: 2600, predictedDemand: 2600, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Oct 2024', station: 'NDLS', commodity: 'coal', actualDemand: 2800, predictedDemand: 2800, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Nov 2024', station: 'NDLS', commodity: 'coal', actualDemand: 3000, predictedDemand: 3000, confidence: 92, dataSource: 'MongoDB bookings' },
        { month: 'Dec 2024', station: 'NDLS', commodity: 'coal', actualDemand: 3200, predictedDemand: 3200, confidence: 92, dataSource: 'MongoDB bookings' },
      ];

      // Spy on getHistoricalDemand
      jest.spyOn(await import('./demandPredictionService'), 'getHistoricalDemand').mockResolvedValue(historicalData as any);

      // Mock countDocuments to return > 0 (has real DB data)
      mockFreightRequest.countDocuments.mockResolvedValue(100);

      const result = await predictDemand('NDLS', 'coal', 3);

      expect(result).toHaveLength(3);
      expect(result[0]).toHaveProperty('month');
      expect(result[0]).toHaveProperty('predictedDemand');
      expect(result[0].predictedDemand).toBeGreaterThan(0);
      expect(result[0].confidence).toBeGreaterThanOrEqual(60);
      expect(result[0].dataSource).toBe('MongoDB + regression');
    });

    it('should predict with lower confidence when no real DB data', async () => {
      const historicalData = Array.from({ length: 12 }, (_, i) => ({
        month: `Month ${i}`,
        station: 'NDLS',
        commodity: 'coal',
        actualDemand: 1000,
        predictedDemand: 1000,
        confidence: 65,
        dataSource: 'IR statistics',
      }));

      jest.spyOn(await import('./demandPredictionService'), 'getHistoricalDemand').mockResolvedValue(historicalData as any);
      mockFreightRequest.countDocuments.mockResolvedValue(0);

      const result = await predictDemand('NDLS', 'coal', 3);

      expect(result).toHaveLength(3);
      expect(result[0].confidence).toBeLessThanOrEqual(65);
      expect(result[0].dataSource).toBe('IR baseline + regression');
    });

    it('should handle monthsAhead parameter correctly', async () => {
      const historicalData = Array.from({ length: 12 }, (_, i) => ({
        month: `Month ${i}`,
        station: 'NDLS',
        commodity: 'coal',
        actualDemand: 1000 + i * 100,
        predictedDemand: 1000 + i * 100,
        confidence: 92,
        dataSource: 'MongoDB bookings',
      }));

      jest.spyOn(await import('./demandPredictionService'), 'getHistoricalDemand').mockResolvedValue(historicalData as any);
      mockFreightRequest.countDocuments.mockResolvedValue(100);

      const result = await predictDemand('NDLS', 'coal', 6);

      expect(result).toHaveLength(6);
    });

    it('should apply seasonal factors to predictions', async () => {
      const historicalData = Array.from({ length: 12 }, (_, i) => ({
        month: `Month ${i}`,
        station: 'NDLS',
        commodity: 'coal',
        actualDemand: 1000,
        predictedDemand: 1000,
        confidence: 92,
        dataSource: 'MongoDB bookings',
      }));

      jest.spyOn(await import('./demandPredictionService'), 'getHistoricalDemand').mockResolvedValue(historicalData as any);
      mockFreightRequest.countDocuments.mockResolvedValue(100);

      const result = await predictDemand('NDLS', 'coal', 3);

      // July (month 7) has monsoon seasonal factor 0.88
      expect(result[0].predictedDemand).toBe(880);
    });
  });

  describe('retrainDemandModel', () => {
    it('should validate model accuracy on station-commodity pairs', async () => {
      const historicalData = Array.from({ length: 12 }, (_, i) => ({
        month: `Month ${i}`,
        station: 'NDLS',
        commodity: 'coal',
        actualDemand: 1000 + i * 100,
        predictedDemand: 1000 + i * 100,
        confidence: 92,
        dataSource: 'MongoDB bookings',
      }));

      jest.spyOn(await import('./demandPredictionService'), 'getHistoricalDemand').mockResolvedValue(historicalData as any);
      jest.spyOn(await import('./demandPredictionService'), 'predictDemand').mockResolvedValue([
        { month: 'Jul 2024', station: 'NDLS', commodity: 'coal', actualDemand: 0, predictedDemand: 2500, confidence: 80, dataSource: 'MongoDB + regression' },
      ] as any);
      mockFreightRequest.countDocuments.mockResolvedValue(100);

      const result = await retrainDemandModel();

      expect(result.success).toBe(true);
      expect(result.accuracy).toBeGreaterThanOrEqual(0);
      expect(result.accuracy).toBeLessThanOrEqual(100);
      expect(result.message).toContain('evaluated');
    });

    it('should handle errors gracefully', async () => {
      jest.spyOn(await import('./demandPredictionService'), 'getHistoricalDemand').mockRejectedValue(new Error('DB Error'));

      const result = await retrainDemandModel();

      expect(result.success).toBe(false);
      expect(result.accuracy).toBe(0);
      expect(result.message).toContain('Model validation failed');
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('getTopDemandStations', () => {
    it('should return top stations from MongoDB when bookings exist', async () => {
      const mockAgg = [
        { _id: 'NDLS', totalDemand: 50000 },
        { _id: 'HWH', totalDemand: 40000 },
        { _id: 'BCT', totalDemand: 30000 },
      ];

      mockFreightRequest.aggregate.mockResolvedValue(mockAgg);

      const result = await getTopDemandStations();

      expect(result).toHaveLength(3);
      expect(result[0]).toEqual({ station: 'NDLS', totalDemand: 50000, dataSource: 'MongoDB bookings' });
      expect(result[1]).toEqual({ station: 'HWH', totalDemand: 40000, dataSource: 'MongoDB bookings' });
      expect(result[2]).toEqual({ station: 'BCT', totalDemand: 30000, dataSource: 'MongoDB bookings' });
    });

    it('should return IR statistics fallback when no MongoDB bookings', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([]);

      const result = await getTopDemandStations();

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('dataSource', 'IR baseline data');
      for (let i = 0; i < result.length - 1; i++) {
        expect(result[i].totalDemand).toBeGreaterThanOrEqual(result[i + 1].totalDemand);
      }
    });
  });
});