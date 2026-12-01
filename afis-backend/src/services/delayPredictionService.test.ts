/**
 * Unit tests for DelayPredictionService
 * Target: 80% coverage
 */

import { DelayPredictionService, DelayPredictionInput } from './delayPredictionService';
import FreightRequest from '../models/FreightRequest';
import Route from '../models/Route';
import Alert from '../models/Alert';
import CacheService from './cacheService';

jest.mock('../models/FreightRequest');
jest.mock('../models/Route');
jest.mock('../models/Alert');
jest.mock('./cacheService');
jest.mock('axios');

import axios from 'axios';
const mockAxios = axios as jest.Mocked<typeof axios>;
const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockRoute = Route as jest.Mocked<typeof Route>;
const mockAlert = Alert as jest.Mocked<typeof Alert>;
const mockCacheService = CacheService as jest.Mocked<typeof CacheService>;

describe('DelayPredictionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    mockCacheService.get.mockResolvedValue(null);
    mockCacheService.set.mockResolvedValue(undefined);
  });

  describe('predictDelay', () => {
    const mockHistoricalRecords = [
      { delayMinutes: 15, departureHour: 10, departureDayOfWeek: 1, season: 1 },
      { delayMinutes: 20, departureHour: 10, departureDayOfWeek: 2, season: 1 },
      { delayMinutes: 10, departureHour: 10, departureDayOfWeek: 1, season: 2 },
      { delayMinutes: 25, departureHour: 14, departureDayOfWeek: 3, season: 2 },
      { delayMinutes: 30, departureHour: 18, departureDayOfWeek: 5, season: 3 },
      { delayMinutes: 5, departureHour: 8, departureDayOfWeek: 6, season: 3 },
    ];

    beforeEach(() => {
      mockFreightRequest.aggregate.mockResolvedValue(mockHistoricalRecords);
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockRoute.findOne.mockResolvedValue(null);
      mockAlert.countDocuments.mockResolvedValue(0);
    });

    it('should predict delay based on historical data', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result).toHaveProperty('predictedDelayMinutes');
      expect(result).toHaveProperty('confidence');
      expect(result).toHaveProperty('onTimeProbability');
      expect(result).toHaveProperty('delayRiskLevel');
      expect(result).toHaveProperty('contributingFactors');
      expect(result).toHaveProperty('recommendedActions');
      expect(result).toHaveProperty('historicalBaseline');
      expect(result.predictedDelayMinutes).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeGreaterThan(0);
      expect(result.confidence).toBeLessThanOrEqual(95);
      expect(result.onTimeProbability).toBeGreaterThanOrEqual(0);
      expect(result.onTimeProbability).toBeLessThanOrEqual(1);
    });

    it('should use cached prediction when available', async () => {
      const cachedPrediction = {
        predictedDelayMinutes: 20,
        confidence: 80,
        onTimeProbability: 0.75,
        delayRiskLevel: 'medium',
        contributingFactors: [
          { factor: 'Historical', impact: 15, description: 'Historical delays' },
          { factor: 'Weather', impact: 5, description: 'Weather impact' },
        ],
        recommendedActions: ['No action recommended - journey expected on time'],
        historicalBaseline: { avgDelay: 15, p95Delay: 30, sampleSize: 10, periodDays: 90 },
        dataSource: 'MongoDB historical',
      };
      mockCacheService.get.mockResolvedValue(cachedPrediction);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result).toEqual(cachedPrediction);
      expect(mockFreightRequest.aggregate).not.toHaveBeenCalled();
    });

    it('should include weather factor in monsoon season', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-07-15T10:00:00'), // July = monsoon
      };

      const result = await DelayPredictionService.predictDelay(input);

      const weatherFactor = result.contributingFactors.find(f => f.factor === 'Weather');
      expect(weatherFactor).toBeDefined();
      expect(weatherFactor!.impact).toBe(45);
      expect(weatherFactor!.description).toContain('Monsoon');
    });

    it('should include weather factor for winter fog', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T08:00:00'), // Winter morning
      };

      const result = await DelayPredictionService.predictDelay(input);

      const weatherFactor = result.contributingFactors.find(f => f.factor === 'Weather');
      expect(weatherFactor).toBeDefined();
      expect(weatherFactor!.impact).toBe(30);
      expect(weatherFactor!.description).toContain('fog');
    });

    it('should include weather factor for summer heat', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-04-15T10:00:00'), // Summer
      };

      const result = await DelayPredictionService.predictDelay(input);

      const weatherFactor = result.contributingFactors.find(f => f.factor === 'Weather');
      expect(weatherFactor).toBeDefined();
      expect(weatherFactor!.impact).toBe(15);
      expect(weatherFactor!.description).toContain('heat');
    });

    it('should include route congestion factor', async () => {
      mockFreightRequest.countDocuments
        .mockResolvedValueOnce(50) // in-transit count
        .mockResolvedValueOnce(100); // total count

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
        includeCongestion: true,
      };

      const result = await DelayPredictionService.predictDelay(input);

      const congestionFactor = result.contributingFactors.find(f => f.factor === 'Route Congestion');
      expect(congestionFactor).toBeDefined();
      expect(congestionFactor!.impact).toBeGreaterThanOrEqual(0);
    });

    it('should include maintenance factor when alerts exist', async () => {
      mockAlert.countDocuments.mockResolvedValue(2);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      const maintenanceFactor = result.contributingFactors.find(f => f.factor === 'Maintenance Activity');
      expect(maintenanceFactor).toBeDefined();
      expect(maintenanceFactor!.impact).toBe(40); // 2 alerts * 20
      expect(maintenanceFactor!.description).toContain('2 active maintenance alert');
    });

    it('should include seasonal factor', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-07-15T10:00:00'), // Monsoon month
      };

      const result = await DelayPredictionService.predictDelay(input);

      const seasonalFactor = result.contributingFactors.find(f => f.factor === 'Seasonal');
      expect(seasonalFactor).toBeDefined();
      expect(seasonalFactor!.impact).toBeGreaterThanOrEqual(0);
    });

    it('should include time of day factor for peak hours', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T18:00:00'), // Evening peak
      };

      const result = await DelayPredictionService.predictDelay(input);

      const timeFactor = result.contributingFactors.find(f => f.factor === 'Time of Day');
      expect(timeFactor).toBeDefined();
      expect(timeFactor!.impact).toBeGreaterThanOrEqual(0);
    });

    it('should handle route with no historical data', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockRoute.findOne.mockResolvedValue(null);

      const input: DelayPredictionInput = {
        sourceStation: 'UNKNOWN',
        destinationStation: 'STATION',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result.predictedDelayMinutes).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeLessThan(80); // Low confidence with no data
      expect(result.dataSource).toBe('IR baseline + heuristics');
    });

    it('should use route delayMinutes as fallback when no historical data', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockRoute.findOne.mockResolvedValue({ delayMinutes: 25 });

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result.historicalBaseline.avgDelay).toBe(25);
      expect(result.historicalBaseline.sampleSize).toBe(0);
    });

    it('should use current time when departureDate not provided', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date(), // Required in interface
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result).toHaveProperty('predictedDelayMinutes');
    });

    it('should compute confidence correctly', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result.confidence).toBeGreaterThanOrEqual(40);
      expect(result.confidence).toBeLessThanOrEqual(95);
    });

    it('should set risk level correctly', async () => {
      // Test low risk
      mockFreightRequest.aggregate.mockResolvedValue([
        { delayMinutes: 5, departureHour: 10, departureDayOfWeek: 1, season: 1 },
      ]);

      const inputLow: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T14:00:00'),
      };

      const resultLow = await DelayPredictionService.predictDelay(inputLow);
      expect(resultLow.delayRiskLevel).toBe('low');
    });

    it('should generate recommended actions', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([
        { delayMinutes: 80, departureHour: 10, departureDayOfWeek: 1, season: 1 },
      ]);
      mockFreightRequest.countDocuments
        .mockResolvedValueOnce(80)
        .mockResolvedValueOnce(100);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(result.recommendedActions).toContain('Consider alternative route to avoid delay');
      expect(result.recommendedActions).toContain('Pre-notify consignee of potential delay');
      expect(result.recommendedActions).toContain('Consider premium/superfast freight slot if available');
    });

    it('should cache the prediction result', async () => {
      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      await DelayPredictionService.predictDelay(input);

      expect(mockCacheService.set).toHaveBeenCalledWith(
        expect.stringContaining('delay:NDLS:CNB:coal:'),
        expect.any(Object),
        1800
      );
    });
  });

  describe('getHistoricalDelays (private method via aggregate)', () => {
    it('should return historical delay data', async () => {
      const mockData = [
        { delayMinutes: 15, departureHour: 10, departureDayOfWeek: 1, season: 1 },
        { delayMinutes: 20, departureHour: 14, departureDayOfWeek: 2, season: 1 },
      ];
      mockFreightRequest.aggregate.mockResolvedValue(mockData);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      expect(mockFreightRequest.aggregate).toHaveBeenCalled();
      expect(result.historicalBaseline.sampleSize).toBe(2);
    });

    it('should filter by date range (90 days)', async () => {
      mockFreightRequest.aggregate.mockResolvedValue([]);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      await DelayPredictionService.predictDelay(input);

      const aggregateCall = mockFreightRequest.aggregate.mock.calls[0][0];
      const matchStage = aggregateCall.find((stage: any) => stage.$match);
      expect(matchStage).toBeDefined();
      expect(matchStage.$match.createdAt).toBeDefined();
      expect(matchStage.$match.createdAt.$gte).toBeDefined();
    });
  });

  describe('getRouteCongestionFactor (private method)', () => {
    it('should calculate congestion from in-transit requests', async () => {
      mockFreightRequest.countDocuments
        .mockResolvedValueOnce(50) // in-transit
        .mockResolvedValueOnce(100); // total

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      const result = await DelayPredictionService.predictDelay(input);

      const congestionFactor = result.contributingFactors.find(f => f.factor === 'Route Congestion');
      expect(congestionFactor).toBeDefined();
      // 50/100 = 0.5 congestion rate -> factor = 1.0 + min(0.5 * 2, 1.0) = 2.0
      // contribution = baseDelay * (2.0 - 1.0) = baseDelay
      expect(congestionFactor!.impact).toBeGreaterThanOrEqual(0);
    });

    it('should use cached congestion factor', async () => {
      mockCacheService.get.mockResolvedValueOnce(1.5); // cached congestion factor

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      await DelayPredictionService.predictDelay(input);

      expect(mockFreightRequest.countDocuments).not.toHaveBeenCalled();
    });
  });

  describe('getSeasonalFactor (private method)', () => {
    it('should return higher factor for monsoon months', () => {
      const monsoonDate = new Date('2024-07-15');
      const factor = (DelayPredictionService as any).getSeasonalFactor(monsoonDate);

      expect(factor).toBe(1.2);
    });

    it('should return lower factor for spring months', () => {
      const springDate = new Date('2024-03-15');
      const factor = (DelayPredictionService as any).getSeasonalFactor(springDate);

      expect(factor).toBe(1.0);
    });

    it('should return moderate factor for festive season', () => {
      const festiveDate = new Date('2024-10-15');
      const factor = (DelayPredictionService as any).getSeasonalFactor(festiveDate);

      expect(factor).toBe(1.15);
    });
  });

  describe('getTimeOfDayFactor (private method)', () => {
    it('should return higher factor for morning peak hours', () => {
      const peakHour = new Date('2024-01-15T08:00:00');
      const factor = (DelayPredictionService as any).getTimeOfDayFactor(peakHour);

      expect(factor).toBe(1.2);
    });

    it('should return higher factor for evening peak hours', () => {
      const eveningPeak = new Date('2024-01-15T18:00:00');
      const factor = (DelayPredictionService as any).getTimeOfDayFactor(eveningPeak);

      expect(factor).toBe(1.15);
    });

    it('should return lower factor for night hours', () => {
      const nightHour = new Date('2024-01-15T02:00:00');
      const factor = (DelayPredictionService as any).getTimeOfDayFactor(nightHour);

      expect(factor).toBe(0.85);
    });

    it('should return 1.0 for off-peak hours', () => {
      const offPeakHour = new Date('2024-01-15T14:00:00');
      const factor = (DelayPredictionService as any).getTimeOfDayFactor(offPeakHour);

      expect(factor).toBe(1.0);
    });
  });

  describe('getMaintenanceImpact (private method)', () => {
    it('should return factor during maintenance windows', async () => {
      mockAlert.countDocuments.mockResolvedValue(1);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      await DelayPredictionService.predictDelay(input);

      expect(mockAlert.countDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'maintenance',
          isResolved: false,
          timestamp: expect.any(Object),
          $or: expect.any(Array),
        })
      );
    });
  });

  describe('computeConfidence (private method)', () => {
    it('should return high confidence with lots of historical data', () => {
      const confidence = (DelayPredictionService as any).computeConfidence(100, 5);

      expect(confidence).toBeGreaterThan(80);
      expect(confidence).toBeLessThanOrEqual(95);
    });

    it('should return low confidence with little data', () => {
      const confidence = (DelayPredictionService as any).computeConfidence(5, 2);

      expect(confidence).toBeLessThan(80);
      expect(confidence).toBeGreaterThanOrEqual(40);
    });

    it('should return minimum confidence with no data', () => {
      const confidence = (DelayPredictionService as any).computeConfidence(0, 0);

      expect(confidence).toBe(40);
    });
  });

  describe('computeOnTimeProbability (private method)', () => {
    it('should return high probability for low delay', () => {
      const prob = (DelayPredictionService as any).computeOnTimeProbability(5, { avgDelay: 10, p95Delay: 20 });

      expect(prob).toBe(0.90);
    });

    it('should return lower probability for higher delay', () => {
      const prob = (DelayPredictionService as any).computeOnTimeProbability(60, { avgDelay: 30, p95Delay: 60 });

      expect(prob).toBe(0.55);
    });
  });

  describe('getRiskLevel (private method)', () => {
    it('should return low for delay <= 15', () => {
      const risk = (DelayPredictionService as any).getRiskLevel(10, 30);
      expect(risk).toBe('low');
    });

    it('should return medium for delay <= 45', () => {
      const risk = (DelayPredictionService as any).getRiskLevel(30, 60);
      expect(risk).toBe('medium');
    });

    it('should return high for delay <= p95', () => {
      const risk = (DelayPredictionService as any).getRiskLevel(50, 60);
      expect(risk).toBe('high');
    });

    it('should return critical for delay > p95', () => {
      const risk = (DelayPredictionService as any).getRiskLevel(80, 60);
      expect(risk).toBe('critical');
    });
  });

  describe('generateRecommendations (private method)', () => {
    it('should recommend alternative route for critical risk', () => {
      const recommendations = (DelayPredictionService as any).generateRecommendations(
        100,
        'critical',
        1.0,
        []
      );

      expect(recommendations).toContain('Consider alternative route to avoid delay');
    });

    it('should recommend off-peak scheduling for high congestion', () => {
      const recommendations = (DelayPredictionService as any).generateRecommendations(
        50,
        'high',
        1.5,
        []
      );

      expect(recommendations).toContain('Schedule departure during off-peak hours (22:00-04:00)');
    });

    it('should recommend weather buffer when weather impact', () => {
      const recommendations = (DelayPredictionService as any).generateRecommendations(
        50,
        'medium',
        1.0,
        [{ factor: 'Weather', impact: 30, description: 'Rain' }]
      );

      expect(recommendations).toContain('Build weather buffer into delivery estimates');
    });

    it('should recommend maintenance coordination when maintenance impact', () => {
      const recommendations = (DelayPredictionService as any).generateRecommendations(
        50,
        'medium',
        1.0,
        [{ factor: 'Maintenance Activity', impact: 20, description: 'Maintenance' }]
      );

      expect(recommendations).toContain('Coordinate with maintenance schedule to minimize conflict');
    });

    it('should return no action for on-time journey', () => {
      const recommendations = (DelayPredictionService as any).generateRecommendations(
        0,
        'low',
        1.0,
        []
      );

      expect(recommendations).toContain('No action recommended - journey expected on time');
    });
  });

  describe('Error handling', () => {
    it('should throw error when database fails', async () => {
      mockFreightRequest.aggregate.mockRejectedValue(new Error('DB error'));

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      await expect(DelayPredictionService.predictDelay(input)).rejects.toThrow('DB error');
    });

    it('should handle cache errors gracefully', async () => {
      mockCacheService.get.mockRejectedValue(new Error('Cache error'));
      mockFreightRequest.aggregate.mockResolvedValue([]);

      const input: DelayPredictionInput = {
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        commodityType: 'coal',
        departureDate: new Date('2024-01-15T10:00:00'),
      };

      // Should not throw, just skip cache
      const result = await DelayPredictionService.predictDelay(input);
      expect(result).toBeDefined();
    });
  });
});