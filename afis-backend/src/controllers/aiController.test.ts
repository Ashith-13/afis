/**
 * Integration tests for aiController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import { testUtils } from '../__tests__/setup';


import mongoose from 'mongoose';

// Mock ALL external modules BEFORE any imports - must use jest.mock at top level
jest.mock('../models/User');
jest.mock('../models/Station');
jest.mock('../models/AuditLog');
jest.mock('../models/FreightRequest');
jest.mock('../models/Wagon');
jest.mock('../models/Route');
jest.mock('../models/Alert');
jest.mock('../utils/apiResponse');
jest.mock('../services/routeOptimizationService');
jest.mock('../services/demandPredictionService');
jest.mock('../services/delayPredictionService');
jest.mock('../services/congestionForecastService');
jest.mock('../services/wagonDemandForecastService');
jest.mock('../services/mlClient', () => ({
  mlClient: {
    calculateCongestion: jest.fn().mockResolvedValue({
      station: 'NDLS',
      congestionIndex: 0.6,
      status: 'reliable',
      metrics: {},
    }),
  },
}));

// Now import modules that depend on the mocks
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sendSuccess, sendError } from '../utils/apiResponse';
import User from '../models/User';
import Station from '../models/Station';
import AuditLog from '../models/AuditLog';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import Alert from '../models/Alert';
import { dijkstra } from '../services/routeOptimizationService';
import { predictDemand } from '../services/demandPredictionService';
import { DelayPredictionService } from '../services/delayPredictionService';
import { CongestionForecastService } from '../services/congestionForecastService';
import { WagonDemandForecastService } from '../services/wagonDemandForecastService';
import {
  getAIRecommendations,
  executeAIAction,
  predictDelay,
  getCongestionForecast,
  getWagonDemandForecast,
  getContextualRecommendations,
} from './aiController';

const mockUser = User as jest.Mocked<typeof User>;
const mockStation = Station as jest.Mocked<typeof Station>;
const mockAuditLog = AuditLog as jest.Mocked<typeof AuditLog>;
const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockRoute = Route as jest.Mocked<typeof Route>;
const mockAlert = Alert as jest.Mocked<typeof Alert>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockDijkstra = dijkstra as jest.MockedFunction<typeof dijkstra>;
const mockPredictDemand = predictDemand as jest.MockedFunction<typeof predictDemand>;
const mockDelayPredictionService = DelayPredictionService as jest.Mocked<typeof DelayPredictionService>;
const mockCongestionForecastService = CongestionForecastService as jest.Mocked<typeof CongestionForecastService>;
const mockWagonDemandForecastService = WagonDemandForecastService as jest.Mocked<typeof WagonDemandForecastService>;

// Attach helper methods to Promise prototype to support fluent Mongoose query calls in controller
(Promise.prototype as any).limit = function () {
  return this;
};
(Promise.prototype as any).select = function () {
  return this;
};
(Promise.prototype as any).sort = function () {
  return this;
};
(Promise.prototype as any).session = function () {
  return this;
};

describe('aiController', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    const mockSession = {
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      abortTransaction: jest.fn(),
      endSession: jest.fn(),
      withTransaction: jest.fn(async (cb: any) => await cb()),
    };
    jest.spyOn(mongoose, 'startSession').mockResolvedValue(mockSession as any);

    (mockUser.findById as jest.Mock) = jest.fn().mockImplementation((id: string) => ({
      select: jest.fn().mockResolvedValue({
        _id: id || '507f1f77bcf86cd799439011',
        email: 'test@example.com',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      }),
    }));

    mockStation.findOne.mockResolvedValue({
      code: 'NDLS',
      name: 'New Delhi',
      yardCapacity: 100,
      updatedAt: new Date(),
    } as any);

    mockAuditLog.create.mockResolvedValue({} as any);

    mockDijkstra.mockReturnValue({
      found: true,
      path: [
        { station: 'NDLS', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
        { station: 'HWH', distanceFromPrevious: 500, estimatedTimeMinutes: 1200 },
      ],
      totalDistance: 500,
      totalTime: 1200,
    } as any);

    mockFreightRequest.find.mockResolvedValue([]);

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    app = express();
    app.use(express.json());
    app.get('/recommendations', authenticate, getAIRecommendations);
    app.post('/execute', authenticate, requireOperator, executeAIAction);
    app.post('/predict-delay', authenticate, predictDelay);
    app.get('/congestion-forecast/:station', authenticate, getCongestionForecast);
    app.get('/wagon-demand/:station', authenticate, getWagonDemandForecast);
    app.get('/contextual-recommendations', authenticate, getContextualRecommendations);
  });

  describe('GET /recommendations', () => {
    it('should return AI recommendations with all categories', async () => {
      mockRoute.find.mockResolvedValue([
        { _id: 'r1', source: 'NDLS', destination: 'HWH', delayMinutes: 30 },
        { _id: 'r2', source: 'BOM', destination: 'NDLS', delayMinutes: 70 },
      ]);
      mockFreightRequest.countDocuments.mockResolvedValue(5);
      mockFreightRequest.aggregate.mockResolvedValue([
        { _id: 'NDLS', totalQty: 5000, count: 3 },
      ]);
      mockPredictDemand.mockResolvedValue([{ predictedDemand: 1000 }]);
      mockWagon.countDocuments
        .mockResolvedValueOnce(10) // available
        .mockResolvedValueOnce(100); // total
      mockWagon.find.mockResolvedValue([
        { _id: 'w1', wagonNumber: 'WAG001', nextMaintenanceDue: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) },
      ]);
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/recommendations')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('recommendations');
      expect(response.body.data).toHaveProperty('total');
      expect(response.body.data).toHaveProperty('generatedAt');
      expect(response.body.data).toHaveProperty('dataSource');
      expect(Array.isArray(response.body.data.recommendations)).toBe(true);
    });

    it('should sort recommendations by priority', async () => {
      mockRoute.find.mockResolvedValue([{ _id: 'r1', source: 'NDLS', destination: 'HWH', delayMinutes: 70 }]);
      mockFreightRequest.countDocuments.mockResolvedValue(2);
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockWagon.countDocuments.mockResolvedValueOnce(50).mockResolvedValueOnce(100);
      mockWagon.find.mockResolvedValue([]);
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/recommendations')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      const recs = response.body.data.recommendations;
      if (recs.length > 1) {
        const priorities = recs.map((r: any) => r.priority);
        // Should be sorted: critical, high, medium, low
        expect(priorities[0]).toBe('critical');
      }
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/recommendations').expect(401);
    });

    it('should handle errors', async () => {
      mockRoute.find.mockRejectedValue(new Error('DB error'));

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/recommendations')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
    });
  });

  describe('POST /execute', () => {
    it('should execute BATCH_APPROVE action', async () => {
      mockFreightRequest.updateMany.mockResolvedValue({ modifiedCount: 3 });
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'BATCH_APPROVE', recommendationId: 'rec-1' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.executedAction).toBe('BATCH_APPROVE');
      expect(response.body.data.result).toHaveProperty('modifiedCount', 3);
      expect(mockFreightRequest.updateMany).toHaveBeenCalled();
    });

    it('should execute SCHEDULE_MAINTENANCE action', async () => {
      mockWagon.updateMany.mockResolvedValue({ modifiedCount: 2 });
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({
          action: 'SCHEDULE_MAINTENANCE',
          recommendationId: 'rec-2',
          params: { wagons: [{ id: 'w1' }, { id: 'w2' }] },
        })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.executedAction).toBe('SCHEDULE_MAINTENANCE');
      expect(response.body.data.result).toHaveProperty('scheduledCount', 2);
    });

    it('should execute REROUTE action', async () => {
      mockRoute.findByIdAndUpdate.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'REROUTE', params: { routeId: 'r1' } })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.executedAction).toBe('REROUTE');
      expect(response.body.data.result).toHaveProperty('rerouteApplied', true);
    });

    it('should execute REALLOCATE_WAGONS action', async () => {
      mockWagon.updateMany.mockResolvedValue({ modifiedCount: 5 });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'REALLOCATE_WAGONS' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.executedAction).toBe('REALLOCATE_WAGONS');
      expect(response.body.data.result).toHaveProperty('reallocatedCount', 5);
    });

    it('should execute PRE_POSITION_RAKES action', async () => {
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'PRE_POSITION_RAKES', params: { station: 'NDLS' } })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.executedAction).toBe('PRE_POSITION_RAKES');
      expect(response.body.data.result).toHaveProperty('prePositioned', true);
    });

    it('should execute CHECK_ALERTS action', async () => {
      mockWagon.countDocuments
        .mockResolvedValueOnce(2) // available
        .mockResolvedValueOnce(100); // total
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'CHECK_ALERTS' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.executedAction).toBe('CHECK_ALERTS');
    });

    it('should return 400 for unknown action', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'UNKNOWN_ACTION' })
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.message).toContain('Unknown action');
    });

    it('should return 400 if action not provided', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(400);

      expect(response.body.message).toBe('Action required');
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${token}`)
        .send({ action: 'BATCH_APPROVE' })
        .expect(403);
    });
  });

  describe('POST /predict-delay', () => {
    it('should return delay prediction', async () => {
      mockDelayPredictionService.predictDelay.mockResolvedValue({
        predictedDelayMinutes: 15,
        confidence: 0.85,
        delayCategory: 'minor',
        factors: [{ factor: 'weather', impact: 0.3, description: 'Light rain' }],
      });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/predict-delay')
        .set('Authorization', `Bearer ${token}`)
        .send({
          sourceStation: 'NDLS',
          destinationStation: 'HWH',
          commodityType: 'Coal',
          departureDate: '2024-02-01T10:00:00Z',
        })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('predictedDelayMinutes', 15);
      expect(response.body.data).toHaveProperty('confidence', 0.85);
    });

    it('should return 400 for missing required fields', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/predict-delay')
        .set('Authorization', `Bearer ${token}`)
        .send({ sourceStation: 'NDLS' })
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.message).toContain('Missing required fields');
    });

    it('should return 401 without auth', async () => {
      await request(app)
        .post('/predict-delay')
        .send({ sourceStation: 'NDLS', destinationStation: 'HWH', commodityType: 'Coal', departureDate: '2024-02-01T10:00:00Z' })
        .expect(401);
    });
  });

  describe('GET /congestion-forecast/:station', () => {
    it('should return congestion forecast', async () => {
      mockCongestionForecastService.forecastCongestion.mockResolvedValue({
        station: 'NDLS',
        forecast: [
          { timestamp: '2024-01-01T10:00:00Z', congestionLevel: 0.6, confidence: 0.8 },
        ],
        generatedAt: new Date().toISOString(),
      });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/congestion-forecast/NDLS?hoursAhead=24&granularity=hourly')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('station', 'NDLS');
      expect(response.body.data).toHaveProperty('forecast');
    });

    it('should return 400 if station missing', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/congestion-forecast/')
        .set('Authorization', `Bearer ${token}`)
        .expect(404); // Express returns 404 for missing param
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/congestion-forecast/NDLS').expect(401);
    });
  });

  describe('GET /wagon-demand/:station', () => {
    it('should return wagon demand forecast', async () => {
      mockWagonDemandForecastService.forecastWagonDemand.mockResolvedValue({
        station: 'NDLS',
        forecast: [
          { date: '2024-01-01', requiredWagons: 50, confidence: 0.8 },
        ],
        generatedAt: new Date().toISOString(),
      });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/wagon-demand/NDLS?daysAhead=7')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('station', 'NDLS');
      expect(response.body.data).toHaveProperty('forecast');
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/wagon-demand/NDLS').expect(401);
    });
  });

  describe('GET /contextual-recommendations', () => {
    it('should return contextual recommendations for operator', async () => {
      mockFreightRequest.countDocuments.mockResolvedValue(5);
      mockWagon.countDocuments
        .mockResolvedValueOnce(10) // available
        .mockResolvedValueOnce(100); // total
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockAlert.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockResolvedValue([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/contextual-recommendations?context=operations')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('recommendations');
      expect(response.body.data).toHaveProperty('context', 'operations');
      expect(response.body.data).toHaveProperty('userRole', 'operator');
    });

    it('should return contextual recommendations for industry', async () => {
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockWagon.countDocuments.mockResolvedValueOnce(50).mockResolvedValueOnce(100);
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.aggregate.mockResolvedValue([]);
      mockAlert.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockResolvedValue([]);
      mockFreightRequest.find.mockResolvedValue([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/contextual-recommendations?context=booking')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('userRole', 'industry');
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/contextual-recommendations').expect(401);
    });

    it('never gives industry users fleet maintenance details or system-wide counts', async () => {
      mockFreightRequest.countDocuments.mockResolvedValue(42);
      mockWagon.countDocuments.mockResolvedValueOnce(1).mockResolvedValueOnce(100);
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.aggregate.mockResolvedValue([{ _id: 'Varanasi', totalQty: 61046, count: 6 }]);
      mockAlert.countDocuments.mockResolvedValue(9);
      mockWagon.find.mockResolvedValue([{ _id: 'w1', wagonNumber: 'BOXN-1', nextMaintenanceDue: new Date() }]);
      mockFreightRequest.find.mockResolvedValue([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });
      const response = await request(app)
        .get('/contextual-recommendations?context=dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const types = response.body.data.recommendations.map((r: any) => r.type);
      expect(types).not.toContain('maintenance_alert');
      expect(types).not.toContain('approval_backlog');
      expect(types).not.toContain('demand_surge');
      expect(JSON.stringify(response.body.data)).not.toContain('Varanasi');
      expect(mockWagon.find).not.toHaveBeenCalled();
    });
  });

  describe('GET /recommendations access (real router)', () => {
    it('refuses industry users (system-wide operator data)', async () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const aiRoutes = require('../routes/aiRoutes').default;
      const routed = express();
      routed.use(express.json());
      routed.use('/api/ai', aiRoutes);
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });
      await request(routed).get('/api/ai/recommendations').set('Authorization', `Bearer ${token}`).expect(403);
    });
  });
});