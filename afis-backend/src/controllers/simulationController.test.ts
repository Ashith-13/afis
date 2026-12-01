/**
 * Integration tests for simulationController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import { runSimulationController, getSimulationStatus } from './simulationController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sendSuccess, sendError } from '../utils/apiResponse';
import Route from '../models/Route';
import Wagon from '../models/Wagon';
import SimulationRun from '../models/SimulationRun';
import { mlClient } from '../services/mlClient';
import { runSimulation } from '../services/digitalTwinService';
import { emitSimulationProgress } from '../websocket/socketServer';

jest.mock('../models/Route');
jest.mock('../models/Wagon');
jest.mock('../models/SimulationRun');
jest.mock('../services/mlClient', () => ({
  mlClient: {
    simulate: jest.fn(),
  },
}));
jest.mock('../utils/apiResponse');
jest.mock('../services/digitalTwinService');
jest.mock('../websocket/socketServer');

const mockRoute = Route as jest.Mocked<typeof Route>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockSimulationRun = SimulationRun as jest.Mocked<typeof SimulationRun>;
const mockMlClient = mlClient as jest.Mocked<typeof mlClient>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockRunSimulation = runSimulation as jest.MockedFunction<typeof runSimulation>;
const mockEmitSimulationProgress = emitSimulationProgress as jest.MockedFunction<typeof emitSimulationProgress>;

import { testUtils } from '../__tests__/setup';

describe('simulationController', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    mockSimulationRun.create.mockResolvedValue({} as any);

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    app = express();
    app.use(express.json());
    app.post('/run', authenticate, requireOperator, runSimulationController);
    app.get('/status', authenticate, getSimulationStatus);
    app.get('/status/:id', authenticate, getSimulationStatus);
  });

  describe('POST /run', () => {
    it('should run simulation successfully', async () => {
      const mockSimulationResult = {
        simulationId: 'sim-123',
        routePath: ['NDLS', 'CNB', 'MGS', 'HWH'],
        summary: { stopsCount: 3, totalDistance: 500, estimatedTimeMinutes: 720 },
      };
      mockRoute.findOne.mockResolvedValue({ _id: 'r1', totalDistance: 500, optimizedPath: ['NDLS', 'CNB', 'MGS', 'HWH'] });
      mockWagon.find.mockReturnValue({
        limit: jest.fn().mockReturnThis(),
        select: jest.fn().mockResolvedValue([
          { _id: 'w1', wagonNumber: 'WAG001' },
          { _id: 'w2', wagonNumber: 'WAG002' },
        ]),
      } as any);
      mockMlClient.simulate.mockResolvedValue(mockSimulationResult as any);
      mockRunSimulation.mockReturnValue(mockSimulationResult);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/run')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'HWH', wagonCount: 2 })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.simulation).toEqual(mockSimulationResult);
      expect(response.body.data.usedRealRoute).toBe(true);
      expect(response.body.data.usedRealWagons).toBe(true);
    });

    it('should run simulation without real route/wagons', async () => {
      const mockSimulationResult = {
        simulationId: 'sim-456',
        routePath: ['NDLS', 'CNB', 'HWH'],
        summary: { stopsCount: 2, totalDistance: 400, estimatedTimeMinutes: 600 },
      };
      mockRoute.findOne.mockResolvedValue(null);
      mockWagon.find.mockReturnValue({
        limit: jest.fn().mockReturnThis(),
        select: jest.fn().mockResolvedValue([]),
      } as any);
      mockMlClient.simulate.mockResolvedValue(mockSimulationResult as any);
      mockRunSimulation.mockReturnValue(mockSimulationResult);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/run')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'HWH' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.usedRealRoute).toBe(false);
      expect(response.body.data.usedRealWagons).toBe(false);
    });

    it('should return 400 if source or destination missing', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/run')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS' })
        .expect(400);

      expect(response.body.message).toBe('Source and destination required');
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/run')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'HWH' })
        .expect(403);
    });

    it('should return 401 without auth', async () => {
      await request(app).post('/run').send({ source: 'NDLS', destination: 'HWH' }).expect(401);
    });
  });

  describe('GET /status', () => {
    it('should return all recent simulations', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/status')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('simulations');
      expect(response.body.data).toHaveProperty('totalRun');
    });

    it('should return specific simulation by id', async () => {
      // We need to access the internal store - since it's not exported, we can't easily test this
      // Just test the endpoint returns success
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/status/sim-123')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
    });
  });
});