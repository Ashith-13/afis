/**
 * mlIntegration.test.ts
 * Comprehensive test suite for Phase 5B-4 Node-Python Integration & Persistence.
 * Covers:
 * - MLClient authentication, bounded timeouts, transient retries
 * - Circuit breaker lifecycle (CLOSED, OPEN, HALF_OPEN)
 * - Error sanitization (no token leakage, HTTP 503 mapping)
 * - Explicit field translation (snake_case to camelCase)
 * - F4 Forecast & Training persistence (ForecastModel, ModelRunModel)
 * - F8 Wagon Allocation & Operator Approval (OptimizationRunModel, AuditLog)
 * - F9 Congestion calculation integration
 * - F10 Simulation persistence (SimulationRunModel) with simulated provenance
 */

import axios from 'axios';
import mongoose from 'mongoose';
import { MLClient, CircuitBreaker, MLServiceError } from '../services/mlClient';
import Forecast from '../models/Forecast';
import ModelRun from '../models/ModelRun';
import OptimizationRun from '../models/OptimizationRun';
import SimulationRun from '../models/SimulationRun';
import AuditLog from '../models/AuditLog';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import { getDemandPrediction, trainDemandModel } from '../controllers/demandController';
import { runAllocationOptimization, applyAllocationRun } from '../controllers/optimizationController';
import { runSimulationController } from '../controllers/simulationController';
import { getCongestionForecast } from '../controllers/aiController';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Phase 5B-4: Node–Python ML Integration & Persistence', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ============================================================================
  // 1. MLClient & Circuit Breaker Unit Tests
  // ============================================================================
  describe('1. MLClient & Circuit Breaker', () => {
    it('attaches X-Service-Token header and content-type to outgoing requests', async () => {
      const mockInstance = {
        request: jest.fn().mockResolvedValue({
          data: { status: 'healthy', environment: 'test' },
        }),
      } as any;

      const client = new MLClient({
        baseUrl: 'http://localhost:8000',
        token: 'test_secret_token_at_least_32_characters_long_afis',
        axiosInstance: mockInstance,
      });

      await client.getHealth();

      expect(mockInstance.request).toHaveBeenCalledTimes(1);
      const requestConfig = mockInstance.request.mock.calls[0][0];
      expect(requestConfig.url).toBe('http://localhost:8000/health');
      expect(requestConfig.headers['X-Service-Token']).toBe('test_secret_token_at_least_32_characters_long_afis');
      expect(requestConfig.headers['Content-Type']).toBe('application/json');
    });

    it('retries transient failures up to maxRetries for idempotent calls', async () => {
      const mockInstance = {
        request: jest
          .fn()
          .mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 }, message: 'Service Unavailable' })
          .mockResolvedValueOnce({ data: { series_key: 'A:B', chosen_model: 'ets', points: [], horizon: 3, low_confidence: false, status: 'success', message: 'ok' } }),
      } as any;

      const client = new MLClient({
        baseUrl: 'http://localhost:8000',
        token: 'test_token_32_chars_long_placeholder',
        maxRetries: 2,
        axiosInstance: mockInstance,
      });

      const res = await client.forecast({ seriesKey: 'A:B', history: [{ date: '2025-01-01', value: 100 }] });
      expect(mockInstance.request).toHaveBeenCalledTimes(2);
      expect(res.seriesKey).toBe('A:B');
      expect(res.model).toBe('ets');
    });

    it('does NOT retry when isIdempotent is false', async () => {
      const mockInstance = {
        request: jest.fn().mockRejectedValue({
          isAxiosError: true,
          response: { status: 503 },
          message: 'Service Unavailable',
        }),
      } as any;

      const client = new MLClient({
        baseUrl: 'http://localhost:8000',
        maxRetries: 2,
        axiosInstance: mockInstance,
      });

      await expect(client.executeRequest('/non-idempotent-action', 'POST', {}, false)).rejects.toThrow(MLServiceError);
      expect(mockInstance.request).toHaveBeenCalledTimes(1); // Only 1 attempt
    });

    it('opens circuit breaker after failureThreshold and immediately fails subsequent requests', async () => {
      const mockInstance = {
        request: jest.fn().mockRejectedValue({
          isAxiosError: true,
          response: { status: 500 },
          message: 'Internal Error',
        }),
      } as any;

      const client = new MLClient({
        circuitBreakerOptions: { failureThreshold: 3, resetTimeoutMs: 10000 },
        maxRetries: 0,
        axiosInstance: mockInstance,
      });

      expect(client.circuitBreaker.getState()).toBe('CLOSED');

      // Fail 3 times
      for (let i = 0; i < 3; i++) {
        await expect(client.executeRequest('/test', 'GET')).rejects.toThrow();
      }

      expect(client.circuitBreaker.getState()).toBe('OPEN');

      // 4th request must be rejected immediately without calling axios
      await expect(client.executeRequest('/test', 'GET')).rejects.toThrow('ML Service circuit breaker is OPEN');
      expect(mockInstance.request).toHaveBeenCalledTimes(3); // Not 4!
    });

    it('recovers circuit breaker from OPEN to HALF_OPEN after reset timeout', () => {
      const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 100 });
      cb.recordFailure();
      cb.recordFailure();
      expect(cb.getState()).toBe('OPEN');
      expect(cb.canExecute()).toBe(false);

      // Advance clock past reset timeout
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 150);
      expect(cb.getState()).toBe('HALF_OPEN');
      expect(cb.canExecute()).toBe(true);

      // Successful probe resets to CLOSED
      cb.recordSuccess();
      expect(cb.getState()).toBe('CLOSED');
      jest.restoreAllMocks();
    });

    it('never leaks secret token or credentials in MLServiceError messages', async () => {
      const secretToken = 'SUPER_SECRET_TOKEN_DO_NOT_LEAK_IN_LOGS_OR_STACKS_32';
      const mockInstance = {
        request: jest.fn().mockRejectedValue({
          isAxiosError: true,
          response: { status: 503 },
          message: `Network error connecting with token ${secretToken}`,
        }),
      } as any;

      const client = new MLClient({
        token: secretToken,
        maxRetries: 0,
        axiosInstance: mockInstance,
      });

      try {
        await client.executeRequest('/endpoint', 'GET');
        fail('Should have thrown');
      } catch (err: any) {
        expect(err).toBeInstanceOf(MLServiceError);
        expect(err.statusCode).toBe(503);
        expect(err.message).not.toContain(secretToken);
        expect(err.message).toBe('ML service is currently unavailable. Please try again later.');
      }
    });

    it('translates Python snake_case forecast response to camelCase ForecastResult', async () => {
      const mockInstance = {
        request: jest.fn().mockResolvedValue({
          data: {
            series_key: 'Delhi:Coal',
            chosen_model: 'sarimax',
            horizon: 3,
            points: [
              { date: '2025-02-01', predicted: 120.0, lower80: 100.0, upper80: 140.0, lower95: 90.0, upper95: 150.0 },
            ],
            backtest_metrics: { mae: 4.5, rmse: 5.2, mape: 3.8, folds: 4 },
            confidence_score: 96.2,
            low_confidence: false,
            status: 'success',
            message: 'Optimal model selected',
          },
        }),
      } as any;

      const client = new MLClient({ axiosInstance: mockInstance });
      const result = await client.forecast({ seriesKey: 'Delhi:Coal', history: [{ date: '2025-01-01', value: 100 }] });

      expect(result.seriesKey).toBe('Delhi:Coal');
      expect(result.model).toBe('sarimax');
      expect(result.backtestMetrics?.MAE).toBe(4.5);
      expect(result.backtestMetrics?.RMSE).toBe(5.2);
      expect(result.backtestMetrics?.MAPE).toBe(3.8);
      expect(result.backtestMetrics?.folds).toBe(4);
      expect(result.confidenceScore).toBe(96.2);
      expect(result.lowConfidence).toBe(false);
    });

    it('trips back to OPEN immediately if probe fails while in HALF_OPEN state', () => {
      const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 100 });
      cb.recordFailure();
      cb.recordFailure();
      expect(cb.getState()).toBe('OPEN');

      // Advance clock past reset timeout to enter HALF_OPEN
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 150);
      expect(cb.getState()).toBe('HALF_OPEN');

      // A single failure in HALF_OPEN immediately trips to OPEN
      cb.recordFailure();
      expect(cb.getState()).toBe('OPEN');
      expect(cb.canExecute()).toBe(false);
      jest.restoreAllMocks();
    });

    it('enforces overall totalBudgetMs and aborts with 504 if budget exceeded across retries', async () => {
      const mockInstance = {
        request: jest.fn().mockImplementation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 80));
          throw { isAxiosError: true, response: { status: 503 }, message: 'Service Unavailable' };
        }),
      } as any;

      const client = new MLClient({
        baseUrl: 'http://localhost:8000',
        timeoutMs: 100,
        totalBudgetMs: 120, // Budget allows 1 attempt + small delay, second attempt will exceed budget
        maxRetries: 3,
        axiosInstance: mockInstance,
      });

      await expect(client.executeRequest('/test-budget', 'GET', undefined, true)).rejects.toMatchObject({
        statusCode: 504,
        message: expect.stringContaining('exceeded overall time budget'),
      });
    });

    it('rejects malformed forecast response with non-finite predicted value (HTTP 502)', async () => {
      const mockInstance = {
        request: jest.fn().mockResolvedValue({
          data: {
            series_key: 'Mumbai:Coal',
            chosen_model: 'sarimax',
            horizon: 1,
            points: [
              { date: '2025-01-01', predicted: 'NOT_A_NUMBER' },
            ],
            status: 'success',
            message: 'ok',
          },
        }),
      } as any;

      const client = new MLClient({ axiosInstance: mockInstance });
      await expect(client.forecast({ seriesKey: 'Mumbai:Coal', history: [{ date: '2024-01-01', value: 100 }] })).rejects.toMatchObject({
        statusCode: 502,
        message: expect.stringContaining('validation failed'),
      });
    });

    it('rejects malformed congestion response with non-finite congestion_index (HTTP 502)', async () => {
      const mockInstance = {
        request: jest.fn().mockResolvedValue({
          data: {
            station: 'Mumbai',
            congestion_index: 'INVALID_NUMBER',
          },
        }),
      } as any;

      const client = new MLClient({ axiosInstance: mockInstance });
      await expect(client.calculateCongestion({ station: 'Mumbai' })).rejects.toMatchObject({
        statusCode: 502,
        message: expect.stringContaining('validation failed'),
      });
    });
  });

  // ============================================================================
  // 2. Forecasting Integration & Persistence (Feature F4)
  // ============================================================================
  // ============================================================================
  // 2. Forecasting Integration & Persistence (Feature F4)
  // ============================================================================
  describe('2. Feature F4: Demand Forecasting Integration', () => {
    it('persists model run to ModelRunModel on successful training with operational data', async () => {
      const mockTrainResponse = {
        seriesKey: 'Nagpur:Steel',
        selectedModel: 'ets',
        metrics: { MAE: 5.1, RMSE: 6.2, MAPE: 4.8, folds: 3 },
        trainedAt: new Date().toISOString(),
        status: 'success',
        message: 'Training complete',
      };

      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'train').mockResolvedValue(mockTrainResponse);
      const modelRunCreateSpy = jest.spyOn(ModelRun, 'create').mockResolvedValue({ _id: 'run123' } as any);

      const req = {
        body: { station: 'Nagpur', commodity: 'Steel' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      } as any;
      const next = jest.fn();

      // Mock historical data with > 6 points from genuine bookings
      const demandService = require('../services/demandPredictionService');
      jest.spyOn(demandService, 'getHistoricalDemand').mockResolvedValue([
        { month: '2024-01-01', actualDemand: 100, dataSource: 'MongoDB bookings' },
        { month: '2024-02-01', actualDemand: 110, dataSource: 'MongoDB bookings' },
        { month: '2024-03-01', actualDemand: 105, dataSource: 'MongoDB bookings' },
        { month: '2024-04-01', actualDemand: 115, dataSource: 'MongoDB bookings' },
        { month: '2024-05-01', actualDemand: 120, dataSource: 'MongoDB bookings' },
        { month: '2024-06-01', actualDemand: 125, dataSource: 'MongoDB bookings' },
        { month: '2024-07-01', actualDemand: 130, dataSource: 'MongoDB bookings' },
      ]);

      await trainDemandModel(req, res, next);

      expect(mlClientMock.train).toHaveBeenCalledWith({
        seriesKey: 'Nagpur:Steel',
        history: expect.any(Array),
      });

      expect(modelRunCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          task: 'demand_forecast',
          algorithm: 'ets',
          MAE: 5.1,
          RMSE: 6.2,
          MAPE: 4.8,
          dataSource: 'real-operational',
          status: 'success',
        })
      );

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            model: expect.objectContaining({
              algorithm: 'ets',
              status: 'trained',
              dataSource: 'real-operational',
            }),
          }),
        })
      );
    });

    it('persists forecast points to ForecastModel on successful prediction with operational data', async () => {
      const mockForecastResponse = {
        seriesKey: 'Mumbai:Coal',
        model: 'seasonal_naive',
        horizon: 3,
        points: [
          { date: '2025-08-01', predicted: 100.0, lower80: 80.0, upper80: 120.0 },
          { date: '2025-09-01', predicted: 105.0, lower80: 85.0, upper80: 125.0 },
          { date: '2025-10-01', predicted: 110.0, lower80: 90.0, upper80: 130.0 },
        ],
        confidenceScore: 85.0,
        lowConfidence: false,
        status: 'success',
        message: 'Forecast generated',
      };

      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'forecast').mockResolvedValue(mockForecastResponse);
      const forecastFindOneAndUpdateSpy = jest.spyOn(Forecast, 'findOneAndUpdate').mockResolvedValue({ _id: 'f1' } as any);

      const demandService = require('../services/demandPredictionService');
      jest.spyOn(demandService, 'predictDemand').mockResolvedValue([]);
      jest.spyOn(demandService, 'getTopDemandStations').mockResolvedValue([]);
      jest.spyOn(demandService, 'getHistoricalDemand').mockResolvedValue([
        { month: '2024-01-01', actualDemand: 100, dataSource: 'MongoDB bookings' },
        { month: '2024-02-01', actualDemand: 110, dataSource: 'MongoDB bookings' },
        { month: '2024-03-01', actualDemand: 105, dataSource: 'MongoDB bookings' },
        { month: '2024-04-01', actualDemand: 115, dataSource: 'MongoDB bookings' },
        { month: '2024-05-01', actualDemand: 120, dataSource: 'MongoDB bookings' },
        { month: '2024-06-01', actualDemand: 125, dataSource: 'MongoDB bookings' },
      ]);

      const req = {
        query: { station: 'Mumbai', commodity: 'Coal', monthsAhead: '3' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      } as any;
      const next = jest.fn();

      await getDemandPrediction(req, res, next);

      expect(forecastFindOneAndUpdateSpy).toHaveBeenCalledWith(
        { seriesKey: 'Mumbai:Coal', model: 'seasonal_naive', horizon: 3 },
        expect.objectContaining({
          seriesKey: 'Mumbai:Coal',
          model: 'seasonal_naive',
          points: mockForecastResponse.points,
          dataSource: 'real-operational',
          historyObservationsCount: 6,
        }),
        { upsert: true, new: true }
      );

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            meta: expect.objectContaining({
              model: 'seasonal_naive',
              confidenceScore: 85.0,
              dataSource: 'real-operational',
            }),
          }),
        })
      );
    });

    it('rejects synthetic seasonal estimates from ML forecast and returns honest insufficient_data', async () => {
      const mlClientMock = require('../services/mlClient').mlClient;
      const forecastSpy = jest.spyOn(mlClientMock, 'forecast');
      const forecastFindOneAndUpdateSpy = jest.spyOn(Forecast, 'findOneAndUpdate');

      const demandService = require('../services/demandPredictionService');
      jest.spyOn(demandService, 'predictDemand').mockResolvedValue([
        { month: '2025-01-01', station: 'Kolkata', commodity: 'Coal', actualDemand: 0, predictedDemand: 5000, confidence: 45, dataSource: 'IR baseline estimate (seasonal)' },
      ]);
      jest.spyOn(demandService, 'getTopDemandStations').mockResolvedValue([]);
      // Historical data consists ONLY of synthetic IR fallback entries (no bookings, no gov data)
      jest.spyOn(demandService, 'getHistoricalDemand').mockResolvedValue([
        { month: '2024-01-01', actualDemand: 0, predictedDemand: 5000, confidence: 45, dataSource: 'IR baseline estimate' },
        { month: '2024-02-01', actualDemand: 0, predictedDemand: 5200, confidence: 45, dataSource: 'IR baseline estimate' },
        { month: '2024-03-01', actualDemand: 0, predictedDemand: 4800, confidence: 45, dataSource: 'IR baseline estimate' },
      ]);

      const req = {
        query: { station: 'Kolkata', commodity: 'Coal', monthsAhead: '3' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      } as any;
      const next = jest.fn();

      await getDemandPrediction(req, res, next);

      // mlClient.forecast must NOT be called with synthetic data
      expect(forecastSpy).not.toHaveBeenCalled();
      // Forecast model must NOT be stored claiming real-operational provenance
      expect(forecastFindOneAndUpdateSpy).not.toHaveBeenCalled();

      // Honest insufficient_data metadata returned
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            meta: expect.objectContaining({
              status: 'insufficient_data',
              dataSource: 'baseline-estimate',
            }),
          }),
        })
      );
    });

    it('rejects synthetic seasonal estimates from ML training, returns insufficient_data, and does not persist ModelRun', async () => {
      const mlClientMock = require('../services/mlClient').mlClient;
      const trainSpy = jest.spyOn(mlClientMock, 'train');
      const modelRunCreateSpy = jest.spyOn(ModelRun, 'create');

      const demandService = require('../services/demandPredictionService');
      // Mix of 2 real records and fallback records
      jest.spyOn(demandService, 'getHistoricalDemand').mockResolvedValue([
        { month: '2024-01-01', actualDemand: 100, dataSource: 'MongoDB bookings' },
        { month: '2024-02-01', actualDemand: 120, dataSource: 'MongoDB bookings' },
        { month: '2024-03-01', actualDemand: 0, predictedDemand: 4000, confidence: 45, dataSource: 'IR baseline estimate' },
        { month: '2024-04-01', actualDemand: 0, predictedDemand: 4100, confidence: 45, dataSource: 'IR baseline estimate' },
      ]);

      const req = {
        body: { station: 'Kolkata', commodity: 'Coal' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      } as any;
      const next = jest.fn();

      await trainDemandModel(req, res, next);

      // mlClient.train must NOT be called
      expect(trainSpy).not.toHaveBeenCalled();
      // ModelRun must NOT be created
      expect(modelRunCreateSpy).not.toHaveBeenCalled();

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            model: expect.objectContaining({
              status: 'insufficient_data',
              accuracy: null,
              algorithm: 'None',
              trainingDataPoints: 2,
              dataSource: 'baseline-estimate',
            }),
          }),
        })
      );
    });

    it('returns fallback_heuristic metadata with honest baseline when ML forecast call fails for valid history', async () => {
      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'forecast').mockRejectedValue(new MLServiceError('ML service unavailable', 503));
      const forecastFindOneAndUpdateSpy = jest.spyOn(Forecast, 'findOneAndUpdate');

      const demandService = require('../services/demandPredictionService');
      jest.spyOn(demandService, 'predictDemand').mockResolvedValue([
        { month: '2025-01-01', station: 'Kolkata', commodity: 'Coal', actualDemand: 0, predictedDemand: 4500, confidence: 0.5, dataSource: 'Linear Regression Baseline' },
      ]);
      jest.spyOn(demandService, 'getTopDemandStations').mockResolvedValue([]);
      // Historical data with 6 real operational bookings
      jest.spyOn(demandService, 'getHistoricalDemand').mockResolvedValue([
        { month: '2024-01-01', actualDemand: 100, dataSource: 'MongoDB bookings' },
        { month: '2024-02-01', actualDemand: 120, dataSource: 'MongoDB bookings' },
        { month: '2024-03-01', actualDemand: 130, dataSource: 'MongoDB bookings' },
        { month: '2024-04-01', actualDemand: 140, dataSource: 'MongoDB bookings' },
        { month: '2024-05-01', actualDemand: 150, dataSource: 'MongoDB bookings' },
        { month: '2024-06-01', actualDemand: 160, dataSource: 'MongoDB bookings' },
      ]);

      const req = {
        query: { station: 'Kolkata', commodity: 'Coal', monthsAhead: '3' },
      } as any;
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      } as any;
      const next = jest.fn();

      await getDemandPrediction(req, res, next);

      // Model must NOT be stored to MongoDB when ML call failed
      expect(forecastFindOneAndUpdateSpy).not.toHaveBeenCalled();

      // Honest fallback_heuristic metadata returned
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            meta: expect.objectContaining({
              status: 'fallback_heuristic',
              dataSource: 'heuristic-baseline',
              message: 'ML service unavailable; using verifiable heuristic baseline.',
            }),
          }),
        })
      );
    });
  });

  // ============================================================================
  // 3. Wagon Allocation & Operator Approval (Feature F8)
  // ============================================================================
  describe('3. Feature F8: Wagon Allocation Optimization & Operator Approval', () => {
    it('persists optimization results into OptimizationRunModel without mutating fleet', async () => {
      jest.spyOn(Wagon, 'find').mockReturnValue({
        select: jest.fn().mockReturnValue({
          limit: jest.fn().mockResolvedValue([
            { _id: 'w1', wagonNumber: 'W1', wagonType: 'BOXN', capacity: 58, currentLocation: 'NDLS', status: 'available' },
          ]),
        }),
      } as any);

      jest.spyOn(FreightRequest, 'find').mockReturnValue({
        select: jest.fn().mockReturnValue({
          limit: jest.fn().mockResolvedValue([
            { _id: 'd1', sourceStation: 'NDLS', destinationStation: 'CNB', commodityType: 'Coal', quantity: 50 },
          ]),
        }),
      } as any);

      jest.spyOn(Station, 'find').mockReturnValue({
        select: jest.fn().mockResolvedValue([{ code: 'NDLS', yardCapacity: 50 }]),
      } as any);

      jest.spyOn(RailEdge, 'find').mockReturnValue({
        select: jest.fn().mockResolvedValue([{ from: 'NDLS', to: 'CNB', distanceKm: 440, distanceSource: 'osm-derived' }]),
      } as any);

      const mockAllocResult = {
        solverStatus: 'OPTIMAL',
        optimizedKPIs: { emptyKm: 0, loadedKm: 440, utilizationRate: 100, fulfilledTonnes: 50, unmetTonnes: 0, durationMs: 12 },
        baselineKPIs: { emptyKm: 0, loadedKm: 440, utilizationRate: 100, fulfilledTonnes: 50, unmetTonnes: 0, durationMs: 2 },
        improvementVsBaselinePct: 0,
        moves: [{ wagonId: 'w1', wagonNumber: 'W1', fromStation: 'NDLS', toStation: 'CNB', assignedRequestId: 'd1', emptyKm: 0, loadedKm: 440, provenance: 'verified-local' }],
        unassignedRequests: [],
        distanceProvenanceSummary: 'osm-derived',
        constraintChecks: { single_assignment: true, station_yard_capacity: true },
        timestamp: new Date().toISOString(),
        message: 'Completed',
      };

      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'allocate').mockResolvedValue(mockAllocResult);

      const optRunSpy = jest.spyOn(OptimizationRun, 'create').mockResolvedValue([
        {
          _id: 'optRun999',
          ...mockAllocResult,
        },
      ] as any);

      const auditSpy = jest.spyOn(AuditLog, 'create').mockResolvedValue([
        {
          _id: 'auditLog999',
        },
      ] as any);

      // Verify Wagon.findByIdAndUpdate was NOT called (no auto mutation)
      const wagonUpdateSpy = jest.spyOn(Wagon, 'findByIdAndUpdate');

      const req = { user: { _id: 'operator1', role: 'operator' } } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await runAllocationOptimization(req, res, next);

      expect(optRunSpy).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            solverStatus: 'OPTIMAL',
            durationMs: 12,
          }),
        ],
        expect.objectContaining({
          session: expect.anything(),
        })
      );

      expect(auditSpy).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            action: 'CREATE',
            resource: 'OptimizationRun',
            resourceId: 'optRun999',
          }),
        ],
        expect.objectContaining({
          session: expect.anything(),
        })
      );

      expect(wagonUpdateSpy).not.toHaveBeenCalled(); // No automatic mutation!

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            requiresOperatorApproval: true,
            optimizationRunId: 'optRun999',
          }),
        })
      );
    });

    it('atomically applies allocation using MongoDB transaction and updates wagon, request, run, and audit log', async () => {
      // The controller runs all writes inside session.withTransaction(). The test server is a
      // standalone mongod, so the callback is run directly; real commit/rollback behaviour is
      // covered against a replica set in bookingWorkflow.test.ts.
      const session = await mongoose.connection.startSession();
      const withTxSpy = jest
        .spyOn(session, 'withTransaction')
        .mockImplementation((async (cb: any) => cb(session)) as any);
      const endSessionSpy = jest.spyOn(session, 'endSession').mockResolvedValue(undefined as any);
      jest.spyOn(mongoose, 'startSession').mockResolvedValue(session);

      // Create real DB records
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-TX-101',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'NDLS',
        status: 'available',
      });

      const request = await FreightRequest.create({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        preferredDate: new Date(),
        quantity: 58,
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'tx-test-hash-1',
        status: 'pending',
        solverStatus: 'OPTIMAL',
        durationMs: 15,
        moves: [
          {
            wagonId: wagon._id,
            wagonNumber: wagon.wagonNumber,
            fromStation: 'NDLS',
            toStation: 'CNB',
            assignedRequestId: request._id,
            commodity: 'Coal',
            emptyKm: 0,
            loadedKm: 440,
            provenance: 'verified-local',
          },
        ],
      });

      const opId = new mongoose.Types.ObjectId();
      const req = {
        params: { runId: optRun._id.toString() },
        user: { _id: opId, role: 'operator', email: 'op@railways.gov.in' },
        headers: { 'x-correlation-id': 'tx-audit-corr-1' },
        originalUrl: `/api/optimization/apply/${optRun._id}`,
        method: 'POST',
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(withTxSpy).toHaveBeenCalledTimes(1);
      expect(endSessionSpy).toHaveBeenCalled();

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            optimizationRunId: optRun._id,
            status: 'applied',
            appliedMovesCount: 1,
            affectedWagonIds: [wagon._id.toString()],
            affectedRequestIds: [request._id.toString()],
          }),
        })
      );

      // Verify DB mutations
      const updatedWagon = await Wagon.findById(wagon._id);
      expect(updatedWagon?.status).toBe('assigned');

      const updatedRequest = await FreightRequest.findById(request._id);
      expect(updatedRequest?.status).toBe('approved');
      expect(updatedRequest?.assignedWagons).toContainEqual(wagon._id);
      expect(updatedRequest?.optimizationRunId?.toString()).toBe(optRun._id.toString());
      expect(
        updatedRequest?.trackingEvents?.some((e) => e.event.includes('Approved by operator'))
      ).toBe(true);

      const updatedRun = await OptimizationRun.findById(optRun._id);
      expect(updatedRun?.status).toBe('applied');
      expect(updatedRun?.appliedAt).toBeDefined();

      const auditRecord = await AuditLog.findOne({ resourceId: optRun._id.toString() });
      expect(auditRecord).toBeDefined();
      expect(auditRecord?.action).toBe('APPROVE');
    });

    it('handles multi-wagon allocation to a single freight request atomically', async () => {
      const session = await mongoose.connection.startSession();
      jest.spyOn(session, 'startTransaction').mockImplementation(() => {});
      jest.spyOn(session, 'commitTransaction').mockResolvedValue(undefined as any);
      jest.spyOn(session, 'abortTransaction').mockResolvedValue(undefined as any);
      jest.spyOn(session, 'endSession').mockResolvedValue(undefined as any);
      jest.spyOn(mongoose, 'startSession').mockResolvedValue(session);

      const wagon1 = await Wagon.create({
        wagonNumber: 'WAG-TX-MULTI-1',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'NDLS',
        status: 'available',
      });

      const wagon2 = await Wagon.create({
        wagonNumber: 'WAG-TX-MULTI-2',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'NDLS',
        status: 'available',
      });

      const request = await FreightRequest.create({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        preferredDate: new Date(),
        quantity: 116,
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'tx-multi-wagon-hash',
        status: 'pending',
        solverStatus: 'OPTIMAL',
        durationMs: 20,
        moves: [
          {
            wagonId: wagon1._id,
            wagonNumber: wagon1.wagonNumber,
            fromStation: 'NDLS',
            toStation: 'CNB',
            assignedRequestId: request._id,
            commodity: 'Coal',
          },
          {
            wagonId: wagon2._id,
            wagonNumber: wagon2.wagonNumber,
            fromStation: 'NDLS',
            toStation: 'CNB',
            assignedRequestId: request._id,
            commodity: 'Coal',
          },
        ],
      });

      const req = {
        params: { runId: optRun._id.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'operator', email: 'op@railways.gov.in' },
        headers: { 'x-correlation-id': 'multi-wagon-audit-1' },
        originalUrl: `/api/optimization/apply/${optRun._id}`,
        method: 'POST',
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            optimizationRunId: optRun._id,
            status: 'applied',
            appliedMovesCount: 2,
            affectedWagonIds: expect.arrayContaining([wagon1._id.toString(), wagon2._id.toString()]),
            affectedRequestIds: [request._id.toString()],
          }),
        })
      );

      const reloadedReq = await FreightRequest.findById(request._id);
      expect(reloadedReq?.status).toBe('approved');
      expect(reloadedReq?.assignedWagons?.length).toBe(2);
      expect(reloadedReq?.assignedWagons).toContainEqual(wagon1._id);
      expect(reloadedReq?.assignedWagons).toContainEqual(wagon2._id);
    });

    it('rejects already-applied optimization run with HTTP 409', async () => {
      const optRun = await OptimizationRun.create({
        inputsHash: 'applied-hash-1',
        status: 'applied',
        appliedAt: new Date(),
        moves: [{ wagonId: new mongoose.Types.ObjectId(), assignedRequestId: new mongoose.Types.ObjectId() }],
      });

      const req = {
        params: { runId: optRun._id.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: 'Optimization run has already been applied',
        })
      );
    });

    it('safely rejects legacy optimization run lacking status field with HTTP 400', async () => {
      const legacyId = new mongoose.Types.ObjectId();
      await OptimizationRun.collection.insertOne({
        _id: legacyId,
        inputsHash: 'legacy-hash-no-status',
        moves: [{ wagonId: new mongoose.Types.ObjectId(), assignedRequestId: new mongoose.Types.ObjectId() }],
        solverStatus: 'OPTIMAL',
        durationMs: 10,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const req = {
        params: { runId: legacyId.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining('Legacy optimization run lacks verifiable lifecycle status'),
        })
      );

      // Verify non-destructive preservation: document in DB was NOT mutated or deleted
      const preservedDoc = await OptimizationRun.collection.findOne({ _id: legacyId });
      expect(preservedDoc).toBeDefined();
      expect(preservedDoc?.status).toBeUndefined();
    });

    it('aborts transaction and returns 409 when target wagon is no longer available', async () => {
      const session = await mongoose.connection.startSession();
      jest.spyOn(session, 'startTransaction').mockImplementation(() => {});
      const commitTxSpy = jest.spyOn(session, 'commitTransaction').mockResolvedValue(undefined as any);
      const abortTxSpy = jest.spyOn(session, 'abortTransaction').mockResolvedValue(undefined as any);
      jest.spyOn(mongoose, 'startSession').mockResolvedValue(session);

      const wagon = await Wagon.create({
        wagonNumber: 'WAG-BUSY-101',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'NDLS',
        status: 'maintenance', // NOT available!
      });

      const request = await FreightRequest.create({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        preferredDate: new Date(),
        quantity: 58,
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'abort-test-hash',
        status: 'pending',
        solverStatus: 'OPTIMAL',
        moves: [{ wagonId: wagon._id, assignedRequestId: request._id }],
      });

      const req = {
        params: { runId: optRun._id.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(abortTxSpy).toHaveBeenCalled();
      expect(commitTxSpy).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining('no longer available'),
        })
      );

      // Verify ROLLBACK: freight request was NOT mutated
      const reloadedRequest = await FreightRequest.findById(request._id);
      expect(reloadedRequest?.assignedWagons?.length || 0).toBe(0);

      const reloadedRun = await OptimizationRun.findById(optRun._id);
      expect(reloadedRun?.status).toBe('pending');
    });

    it('aborts transaction and returns 409 when target freight request is no longer eligible', async () => {
      const session = await mongoose.connection.startSession();
      jest.spyOn(session, 'startTransaction').mockImplementation(() => {});
      const commitTxSpy = jest.spyOn(session, 'commitTransaction').mockResolvedValue(undefined as any);
      const abortTxSpy = jest.spyOn(session, 'abortTransaction').mockResolvedValue(undefined as any);
      jest.spyOn(mongoose, 'startSession').mockResolvedValue(session);

      const wagon = await Wagon.create({
        wagonNumber: 'WAG-AVAIL-102',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'NDLS',
        status: 'available',
      });

      const request = await FreightRequest.create({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        preferredDate: new Date(),
        quantity: 58,
        status: 'delivered', // Already completed / not pending
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'ineligible-req-hash',
        status: 'pending',
        solverStatus: 'OPTIMAL',
        moves: [{ wagonId: wagon._id, assignedRequestId: request._id }],
      });

      const req = {
        params: { runId: optRun._id.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(abortTxSpy).toHaveBeenCalled();
      expect(commitTxSpy).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining('no longer eligible'),
        })
      );

      // Verify ROLLBACK: wagon remains available!
      const reloadedWagon = await Wagon.findById(wagon._id);
      expect(reloadedWagon?.status).toBe('available');
    });

    it('returns HTTP 500 when database configuration does not support multi-document transactions', async () => {
      // applyAllocationRun uses session.withTransaction(); a standalone server rejects it this way.
      const mockSession = {
        withTransaction: jest.fn().mockRejectedValue(
          new Error('Transaction numbers are only allowed on a replica set member or mongos')
        ),
        startTransaction: jest.fn(),
        abortTransaction: jest.fn(),
        endSession: jest.fn().mockResolvedValue(undefined),
        inTransaction: jest.fn().mockReturnValue(false),
      };
      jest.spyOn(mongoose, 'startSession').mockResolvedValue(mockSession as any);

      const optRun = await OptimizationRun.create({
        inputsHash: 'unsupported-tx-hash',
        status: 'pending',
        solverStatus: 'OPTIMAL',
        moves: [{ wagonId: new mongoose.Types.ObjectId(), assignedRequestId: new mongoose.Types.ObjectId() }],
      });

      const req = {
        params: { runId: optRun._id.toString() },
        user: { _id: 'op1', role: 'operator' },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await applyAllocationRun(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: expect.stringContaining('does not support multi-document transactions'),
        })
      );
    });
  });

  // ============================================================================
  // 4. Congestion & Simulation Integration (Features F9 & F10)
  // ============================================================================
  describe('4. Features F9 & F10: Congestion & Simulation Integration', () => {
    it('enriches congestion forecast with deterministic calculation', async () => {
      jest.spyOn(Station, 'findOne').mockResolvedValue({ code: 'NDLS', yardCapacity: 100 } as any);
      jest.spyOn(Wagon, 'countDocuments').mockResolvedValue(70);
      jest.spyOn(FreightRequest, 'find').mockReturnValue({
        select: jest.fn().mockResolvedValue([{ _id: 'r1', quantity: 120, assignedRake: 'rake1', estimatedDelivery: new Date() }]),
      } as any);

      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'calculateCongestion').mockResolvedValue({
        station: 'NDLS',
        observedInventory: 70,
        reportedYardCapacity: 100,
        availableCapacity: 30,
        scheduledArrivalsCount: 3,
        congestionIndex: 73.0,
        congestionLevel: 'medium',
        status: 'reliable',
        reasons: [],
        dataSource: 'derived',
      });

      const req = { params: { station: 'NDLS' }, query: {} } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await getCongestionForecast(req, res, next);

      expect(mlClientMock.calculateCongestion).toHaveBeenCalledWith(
        expect.objectContaining({
          station: 'NDLS',
          yardCapacity: 100,
          currentInventory: 70,
          scheduledArrivals: [
            expect.objectContaining({
              id: 'r1',
              is_forecast: false, // verified rake + ETA -> scheduled
            }),
          ],
        })
      );

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            currentCongestion: 73.0,
            deterministicMetrics: expect.objectContaining({
              congestionIndex: 73.0,
              congestionLevel: 'medium',
            }),
          }),
        })
      );
    });

    it('correctly passes missing inventory as undefined when inventory is unverified', async () => {
      jest.spyOn(Station, 'findOne').mockResolvedValue({ code: 'CNB', yardCapacity: 80 } as any);
      jest.spyOn(Wagon, 'countDocuments').mockResolvedValue(0);
      jest.spyOn(FreightRequest, 'find').mockReturnValue({
        select: jest.fn().mockResolvedValue([]),
      } as any);

      const mlClientMock = require('../services/mlClient').mlClient;
      const calcSpy = jest.spyOn(mlClientMock, 'calculateCongestion').mockResolvedValue({
        station: 'CNB',
        observedInventory: null,
        reportedYardCapacity: 80,
        availableCapacity: null,
        scheduledArrivalsCount: 0,
        congestionIndex: null,
        congestionLevel: 'unknown',
        status: 'insufficient_data',
        reasons: ['Missing observed inventory'],
        dataSource: 'derived',
      });

      const req = { params: { station: 'CNB' }, query: { inventoryMissing: 'true' } } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await getCongestionForecast(req, res, next);

      expect(calcSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          station: 'CNB',
          yardCapacity: 80,
          currentInventory: undefined, // NOT silently coerced to zero!
        })
      );
    });

    it('does not omit stations with unknown yard capacity and classifies unverified in-transit arrivals as unverified (not automatically forecast)', async () => {
      // Station with unknown yard capacity (0 or undefined)
      jest.spyOn(Station, 'findOne').mockResolvedValue({ code: 'UNKNOWN_STN', yardCapacity: 0 } as any);
      jest.spyOn(Wagon, 'countDocuments').mockResolvedValue(10);
      jest.spyOn(FreightRequest, 'find').mockReturnValue({
        select: jest.fn().mockResolvedValue([
          { _id: 'req_unverified_1', quantity: 60 }, // Missing assignedRake and estimatedDelivery
        ]),
      } as any);

      const mlClientMock = require('../services/mlClient').mlClient;
      const calcSpy = jest.spyOn(mlClientMock, 'calculateCongestion').mockResolvedValue({
        station: 'UNKNOWN_STN',
        observedInventory: 10,
        reportedYardCapacity: null,
        availableCapacity: null,
        scheduledArrivalsCount: 0,
        forecastArrivalsCount: 0,
        unverifiedArrivalsCount: 2,
        congestionIndex: null,
        congestionLevel: 'unknown',
        status: 'insufficient_data',
        reasons: ['Missing reported yard_capacity', 'Excluded 2 unverified in-transit wagons'],
        dataSource: 'derived',
      });

      const req = { params: { station: 'UNKNOWN_STN' }, query: {} } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await getCongestionForecast(req, res, next);

      expect(calcSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          station: 'UNKNOWN_STN',
          yardCapacity: undefined, // unknown yard capacity passed honestly as undefined
          currentInventory: 10,
          scheduledArrivals: [
            expect.objectContaining({
              id: 'req_unverified_1',
              classification: 'unverified',
              is_forecast: false, // NOT automatically forecast!
              estimated_arrival: undefined, // No invented ETA!
            }),
          ],
        })
      );
    });

    it('correctly classifies verified scheduled arrivals and genuine forecast arrivals with provenance', async () => {
      const deliveryDate = new Date('2026-10-15T10:00:00Z');
      jest.spyOn(Station, 'findOne').mockResolvedValue({ code: 'NDLS', yardCapacity: 120 } as any);
      jest.spyOn(Wagon, 'countDocuments').mockResolvedValue(0); // Verified 0 inventory at known station
      jest.spyOn(FreightRequest, 'find').mockReturnValue({
        select: jest.fn().mockResolvedValue([
          { _id: 'req_sched_1', quantity: 58, assignedRake: new mongoose.Types.ObjectId(), estimatedDelivery: deliveryDate },
          { _id: 'req_fcst_1', quantity: 116, isForecast: true },
        ]),
      } as any);

      const mlClientMock = require('../services/mlClient').mlClient;
      const calcSpy = jest.spyOn(mlClientMock, 'calculateCongestion').mockResolvedValue({
        station: 'NDLS',
        observedInventory: 0,
        reportedYardCapacity: 120,
        availableCapacity: 120,
        scheduledArrivalsCount: 1,
        forecastArrivalsCount: 2,
        congestionIndex: 1.7,
        congestionLevel: 'low',
        status: 'reliable',
        reasons: [],
        dataSource: 'derived',
      });

      const req = { params: { station: 'NDLS' }, query: {} } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await getCongestionForecast(req, res, next);

      expect(calcSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          station: 'NDLS',
          yardCapacity: 120,
          currentInventory: 0, // Verified zero inventory preserved as 0
          scheduledArrivals: [
            expect.objectContaining({
              id: 'req_sched_1',
              classification: 'scheduled',
              is_forecast: false,
              estimated_arrival: deliveryDate.toISOString(),
            }),
            expect.objectContaining({
              id: 'req_fcst_1',
              classification: 'forecast',
              is_forecast: true,
            }),
          ],
        })
      );
    });

    it('fails-fast with HTTP 503 when Python SimPy simulation engine fails (no fake fallback)', async () => {
      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'simulate').mockRejectedValue(new Error('Connection refused to SimPy service'));

      const simRunCreateSpy = jest.spyOn(SimulationRun, 'create');

      const req = {
        body: { source: 'NDLS', destination: 'CNB', wagonCount: 3, speedMultiplier: 1.0, seed: 42 },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();

      await runSimulationController(req, res, next);

      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          message: 'SimPy simulation engine unavailable',
        })
      );

      // Verify: NO SimulationRun document was created or persisted!
      expect(simRunCreateSpy).not.toHaveBeenCalled();
    });

    it('persists simulation run to SimulationRunModel with simulated provenance on ML success', async () => {
      const mockSimResult = {
        simulationId: 'sim-ndls-cnb-42-12345',
        source: 'NDLS',
        destination: 'CNB',
        totalDistance: 440.0,
        totalTimeMinutes: 520,
        steps: [
          { step: 0, timestamp: '10:00', wagonId: 'w1', wagonNumber: 'W1', location: 'NDLS', progressPercent: 0, speedKmh: 0, distanceCovered: 0, remainingDistance: 440, status: 'stopped' },
          { step: 1, timestamp: '18:40', wagonId: 'w1', wagonNumber: 'W1', location: 'CNB', progressPercent: 100, speedKmh: 0, distanceCovered: 440, remainingDistance: 0, status: 'arrived' },
        ],
        completedAt: new Date().toISOString(),
        routePath: ['NDLS', 'CNB'],
        dataSource: 'simulated',
        summary: { avgSpeedKmh: 50.8, stopsCount: 1, onTime: true, predictedDelay: 0, routeStops: 2 },
        seed: 42,
        status: 'completed',
        limitationsAndAssumptions: ['SimPy discrete-event model'],
      };

      const mlClientMock = require('../services/mlClient').mlClient;
      jest.spyOn(mlClientMock, 'simulate').mockResolvedValue(mockSimResult);

      const simRunCreateSpy = jest.spyOn(SimulationRun, 'create').mockResolvedValue({ _id: 'simRun1' } as any);

      const req = {
        body: { source: 'NDLS', destination: 'CNB', wagonCount: 3, speedMultiplier: 1.0, seed: 42 },
      } as any;
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as any;
      const next = jest.fn();
      await runSimulationController(req, res, next);

      expect(simRunCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          simulationId: 'sim-ndls-cnb-42-12345',
          seed: 42,
          dataSource: 'simulated',
        })
      );

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: expect.objectContaining({
            simulation: expect.objectContaining({
              dataSource: 'simulated',
            }),
          }),
        })
      );
    });
  });
});
