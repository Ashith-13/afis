/**
 * Integration tests for demandController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import { getDemandPrediction, trainDemandModel } from './demandController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { predictDemand, getHistoricalDemand, getTopDemandStations } from '../services/demandPredictionService';

jest.mock('../utils/apiResponse');
jest.mock('../services/demandPredictionService');

const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockPredictDemand = predictDemand as jest.MockedFunction<typeof predictDemand>;
const mockGetHistoricalDemand = getHistoricalDemand as jest.MockedFunction<typeof getHistoricalDemand>;
const mockGetTopDemandStations = getTopDemandStations as jest.MockedFunction<typeof getTopDemandStations>;

import { testUtils } from '../__tests__/setup';

describe('demandController', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    app = express();
    app.use(express.json());
    app.get('/predict', authenticate, getDemandPrediction);
    app.post('/train-model', authenticate, requireOperator, trainDemandModel);
  });

  describe('GET /predict', () => {
    it('should return demand prediction with defaults', async () => {
      mockPredictDemand.mockResolvedValue([
        { month: '2024-02', predictedDemand: 1000, confidence: 0.8, lowerBound: 800, upperBound: 1200 },
      ]);
      mockGetHistoricalDemand.mockResolvedValue([
        { month: '2024-01', actualDemand: 950, predictedDemand: 900 },
      ]);
      mockGetTopDemandStations.mockResolvedValue([
        { station: 'Mumbai', commodity: 'Coal', totalDemand: 5000 },
      ]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/predict')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.predictions).toHaveLength(1);
      expect(response.body.data.historical).toHaveLength(1);
      expect(response.body.data.topStations).toHaveLength(1);
      expect(response.body.data.meta).toEqual(
        expect.objectContaining({ station: 'Mumbai', commodity: 'Coal', monthsAhead: 3 })
      );
    });

    it('should use custom query parameters', async () => {
      mockPredictDemand.mockResolvedValue([]);
      mockGetHistoricalDemand.mockResolvedValue([]);
      mockGetTopDemandStations.mockResolvedValue([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .get('/predict?station=Delhi&commodity=Steel&monthsAhead=6')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockPredictDemand).toHaveBeenCalledWith('Delhi', 'Steel', 6);
    });

    it('should return 400 if monthsAhead exceeds 12', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/predict?monthsAhead=15')
        .set('Authorization', `Bearer ${token}`)
        .expect(400);

      expect(response.body.message).toBe('monthsAhead cannot exceed 12');
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/predict').expect(401);
    });
  });

  describe('POST /train-model', () => {
    it('should train model successfully', async () => {
      mockGetHistoricalDemand.mockResolvedValue([
        { month: '2024-01', actualDemand: 1000, predictedDemand: 950 },
        { month: '2024-02', actualDemand: 1100, predictedDemand: 1050 },
      ]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/train-model')
        .set('Authorization', `Bearer ${token}`)
        .send({ station: 'Mumbai', commodity: 'Coal' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.model).toHaveProperty('station', 'Mumbai');
      expect(response.body.data.model).toHaveProperty('commodity', 'Coal');
      expect(response.body.data.model).toHaveProperty('trainedAt');
      expect(response.body.data.model).toHaveProperty('accuracy');
      expect(response.body.data.model).toHaveProperty('trainingDataPoints');
      expect(response.body.data.model).toHaveProperty('algorithm');
      expect(response.body.data.model).toHaveProperty('status');
    });

    it('should return 400 if station or commodity missing', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/train-model')
        .set('Authorization', `Bearer ${token}`)
        .send({ station: 'Mumbai' })
        .expect(400);

      expect(response.body.message).toBe('station and commodity are required');
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/train-model')
        .set('Authorization', `Bearer ${token}`)
        .send({ station: 'Mumbai', commodity: 'Coal' })
        .expect(403);
    });

    it('should return 401 without auth', async () => {
      await request(app)
        .post('/train-model')
        .send({ station: 'Mumbai', commodity: 'Coal' })
        .expect(401);
    });
  });
});