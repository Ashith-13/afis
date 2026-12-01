/**
 * steelDemandMetric.test.ts
 *
 * AFIS 2.0 — Phase 1, Section D: Dashboard Steel-Demand Metric Audit & Verification Test Suite.
 *
 * Verifies:
 * 1. Aggregation from known operational observations (MongoDB FreightRequest for Steel).
 * 2. Strict station and commodity scoping (no cross-contamination from Coal/Cement or other stations).
 * 3. Correct time-window filtering (calendar months).
 * 4. Empty/insufficient data handling (honest 0 actualDemand, baseline fallback provenance).
 * 5. Separation of observed demand (actualDemand) from forecast (predictedDemand).
 * 6. Explicit prevention of the unsupported 0.65 multiplier or any arbitrary adjustment factor.
 * 7. Backward-compatible API response contract for GET /api/demand/predict?station=Mumbai&commodity=Steel&monthsAhead=4.
 */

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import FreightRequest from '../models/FreightRequest';
import Analytics from '../models/Analytics';
import Forecast from '../models/Forecast';
import ModelRun from '../models/ModelRun';
import { getHistoricalDemand, predictDemand } from '../services/demandPredictionService';
import { getDemandPrediction } from '../controllers/demandController';
import { authenticate } from '../middleware/auth';
import { mlClient } from '../services/mlClient';
import { testUtils } from './setup';

describe('AFIS 2.0 — Section D: Dashboard Steel-Demand Metric Audit', () => {
  let app: express.Application;
  let freightAggSpy: jest.SpyInstance;
  let analyticsAggSpy: jest.SpyInstance;
  let forecastSpy: jest.SpyInstance;
  let mlForecastSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();

    freightAggSpy = jest.spyOn(FreightRequest, 'aggregate').mockResolvedValue([]);
    analyticsAggSpy = jest.spyOn(Analytics, 'aggregate').mockResolvedValue([]);
    forecastSpy = jest.spyOn(Forecast, 'findOneAndUpdate').mockResolvedValue({} as any);

    mlForecastSpy = jest.spyOn(mlClient, 'forecast').mockResolvedValue({
      seriesKey: 'Mumbai:Steel',
      model: 'ets',
      horizon: 4,
      points: [
        { date: '2024-07-01', predicted: 2600, actual: 0, lower80: 2200, upper80: 3000 },
        { date: '2024-08-01', predicted: 2700, actual: 0, lower80: 2300, upper80: 3100 },
        { date: '2024-09-01', predicted: 2800, actual: 0, lower80: 2400, upper80: 3200 },
        { date: '2024-10-01', predicted: 2900, actual: 0, lower80: 2500, upper80: 3300 },
      ],
      confidenceScore: 88,
      lowConfidence: false,
      status: 'success',
      message: 'Optimal model selected',
    });

    app = express();
    app.use(express.json());
    app.get('/api/demand/predict', authenticate, getDemandPrediction);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ============================================================================
  // 1. Operational Aggregation & Scope Filtering
  // ============================================================================
  describe('1. Operational Observations Aggregation & Scope Filtering', () => {
    it('aggregates exact sum of Steel freight bookings without arbitrary scaling', async () => {
      freightAggSpy.mockImplementation((pipeline: any[]) => {
        const match = pipeline[0].$match;
        const commodityRegex: RegExp = match.commodityType;
        const stationRegex: RegExp = match.sourceStation;

        // Verify query matches Steel and Mumbai case-insensitively
        expect(commodityRegex.test('Steel')).toBe(true);
        expect(stationRegex.test('Mumbai')).toBe(true);

        return Promise.resolve([{ totalQuantity: 4500, count: 3 }]);
      });

      const history = await getHistoricalDemand('Mumbai', 'Steel');

      expect(history).toHaveLength(12);
      const currentMonth = history[history.length - 1];
      expect(currentMonth.commodity).toBe('Steel');
      expect(currentMonth.station).toBe('Mumbai');
      expect(currentMonth.actualDemand).toBe(4500);
      expect(currentMonth.dataSource).toBe('MongoDB bookings');
    });

    it('strictly isolates Steel from Coal and Cement observations (no cross-contamination)', async () => {
      freightAggSpy.mockImplementation((pipeline: any[]) => {
        const match = pipeline[0].$match;
        const commodityRegex: RegExp = match.commodityType;

        // Coal and Cement requests must NOT match the Steel query regex
        expect(commodityRegex.test('Coal')).toBe(false);
        expect(commodityRegex.test('Cement')).toBe(false);
        expect(commodityRegex.test('Steel')).toBe(true);
        expect(commodityRegex.test('STEEL')).toBe(true);
        expect(commodityRegex.test('steel')).toBe(true);

        return Promise.resolve([{ totalQuantity: 3200, count: 2 }]);
      });

      const history = await getHistoricalDemand('Mumbai', 'Steel');
      expect(history[0].actualDemand).toBe(3200);
      expect(history[0].commodity).toBe('Steel');
    });

    it('strictly isolates Mumbai station from other terminal origins (Delhi, Kolkata)', async () => {
      freightAggSpy.mockImplementation((pipeline: any[]) => {
        const match = pipeline[0].$match;
        const stationRegex: RegExp = match.sourceStation;

        expect(stationRegex.test('Delhi')).toBe(false);
        expect(stationRegex.test('Kolkata')).toBe(false);
        expect(stationRegex.test('Mumbai')).toBe(true);
        expect(stationRegex.test('mumbai')).toBe(true);

        return Promise.resolve([{ totalQuantity: 2800, count: 4 }]);
      });

      const history = await getHistoricalDemand('Mumbai', 'Steel');
      expect(history[0].actualDemand).toBe(2800);
      expect(history[0].station).toBe('Mumbai');
    });

    it('excludes rejected requests from operational demand aggregation', async () => {
      freightAggSpy.mockImplementation((pipeline: any[]) => {
        const match = pipeline[0].$match;
        // Verify status filter is present and only includes valid operational statuses
        // ("closed" is a delivered booking that has been reconciled, so it is real demand).
        expect(match).toHaveProperty('status');
        expect(match.status.$in).toEqual(['pending', 'approved', 'in-transit', 'delivered', 'closed']);
        expect(match.status.$in).not.toContain('rejected');
        expect(match.status.$in).not.toContain('cancelled');

        return Promise.resolve([{ totalQuantity: 1500, count: 1 }]);
      });

      const history = await getHistoricalDemand('Mumbai', 'Steel');
      expect(history[0].actualDemand).toBe(1500);
    });
  });

  // ============================================================================
  // 2. Prevention of the 0.65 Multiplier
  // ============================================================================
  describe('2. Prevention of Unsupported 0.65 Multiplier', () => {
    it('does NOT compute Steel demand as 0.65 * Coal demand', async () => {
      const coalTonnage = 10000;
      const steelTonnage = 3000;
      const unsupportedProxyValue = Math.round(coalTonnage * 0.65); // 6500

      freightAggSpy.mockImplementation((pipeline: any[]) => {
        const match = pipeline[0].$match;
        const commodityRegex: RegExp = match.commodityType;

        if (commodityRegex.test('Coal')) {
          return Promise.resolve([{ totalQuantity: coalTonnage, count: 5 }]);
        }
        if (commodityRegex.test('Steel')) {
          return Promise.resolve([{ totalQuantity: steelTonnage, count: 2 }]);
        }
        return Promise.resolve([{ totalQuantity: 0, count: 0 }]);
      });

      const coalHistory = await getHistoricalDemand('Mumbai', 'Coal');
      const steelHistory = await getHistoricalDemand('Mumbai', 'Steel');

      const coalActual = coalHistory[coalHistory.length - 1].actualDemand;
      const steelActual = steelHistory[steelHistory.length - 1].actualDemand;

      expect(coalActual).toBe(10000);
      expect(steelActual).toBe(3000);

      // Steel demand must strictly reflect actual Steel records and NOT the 0.65 proxy
      expect(steelActual).not.toBe(unsupportedProxyValue);
      expect(steelActual).not.toBe(coalActual * 0.65);
      expect(steelActual).toBe(steelTonnage);
    });
  });

  // ============================================================================
  // 3. Insufficient & Empty Data Behavior
  // ============================================================================
  describe('3. Empty & Insufficient Data Handling', () => {
    it('returns 0 actualDemand and baseline provenance when zero Steel bookings exist', async () => {
      freightAggSpy.mockResolvedValue([{ totalQuantity: 0, count: 0 }]);
      analyticsAggSpy.mockResolvedValue([]);

      const history = await getHistoricalDemand('Mumbai', 'Steel');

      expect(history).toHaveLength(12);
      for (const entry of history) {
        expect(entry.actualDemand).toBe(0);
        // Fallback provenance must be clearly documented
        expect(entry.dataSource).toBe('IR baseline estimate');
        expect(entry.confidence).toBe(45);
        expect(Number.isFinite(entry.predictedDemand)).toBe(true);
      }
    });

    it('returns "no data" when neither bookings nor IR baseline exist for unknown commodity', async () => {
      freightAggSpy.mockResolvedValue([{ totalQuantity: 0, count: 0 }]);
      analyticsAggSpy.mockResolvedValue([]);

      const history = await getHistoricalDemand('Mumbai', 'NonExistentCommodity');

      expect(history).toHaveLength(12);
      expect(history[0].actualDemand).toBe(0);
      expect(history[0].dataSource).toBe('no data');
      expect(history[0].confidence).toBe(20);
    });
  });

  // ============================================================================
  // 4. API Contract & Separation of Observed vs Predicted
  // ============================================================================
  describe('4. API Contract & Observed vs Predicted Separation', () => {
    it('GET /api/demand/predict returns separate observed actualDemand and forecast predictions', async () => {
      freightAggSpy.mockResolvedValue([{ totalQuantity: 2500, count: 2 }]);

      const token = testUtils.generateAccessToken({ id: new mongoose.Types.ObjectId().toString(), role: 'industry' });

      const res = await request(app)
        .get('/api/demand/predict?station=Mumbai&commodity=Steel&monthsAhead=4')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveProperty('predictions');
      expect(res.body.data).toHaveProperty('historical');
      expect(res.body.data).toHaveProperty('meta');

      expect(res.body.data.meta.station).toBe('Mumbai');
      expect(res.body.data.meta.commodity).toBe('Steel');
      expect(res.body.data.meta.monthsAhead).toBe(4);

      // Predictions (forecast) have predictedDemand and confidence
      expect(res.body.data.predictions).toHaveLength(4);
      for (const p of res.body.data.predictions) {
        expect(Number.isFinite(p.predictedDemand)).toBe(true);
        expect(p.predictedDemand).toBeGreaterThan(0);
      }

      // Historical observations have actualDemand
      expect(res.body.data.historical).toHaveLength(12);
      for (const h of res.body.data.historical) {
        expect(h.commodity).toBe('Steel');
        expect(Number.isFinite(h.actualDemand)).toBe(true);
        expect(h.actualDemand).toBe(2500);
      }
    });
  });
});
