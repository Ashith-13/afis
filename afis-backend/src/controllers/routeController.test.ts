/**
 * Integration tests for routeController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import {
  optimizeRoute,
  getAllRoutes,
  getStationCoordinates,
  getStationCoordinate,
  getElevationProfile,
  getAlternativeRoutes,
  getDistanceMatrix,
} from './routeController';
import { authenticate } from '../middleware/auth';
import { requireAny } from '../middleware/roleCheck';
import { sendSuccess, sendError } from '../utils/apiResponse';
import Route from '../models/Route';
import User from '../models/User';
import { dijkstra, getRealDistance, getAllStationCoordinates, getStationCoordinates as getStationCoords, getElevationProfile as getElevation, getKShortestPaths, routeToGeoJSON } from '../services/routeOptimizationService';

jest.mock('../models/Route');
jest.mock('../models/User');
jest.mock('../utils/apiResponse');
jest.mock('../services/routeOptimizationService');
jest.mock('../services/weatherService', () => ({
  getCorridorWeather: jest.fn().mockResolvedValue({
    corridorRiskScore: 0,
    corridorRiskTier: 'LOW',
    highestRiskStation: 'None',
    stations: [],
    hasStaleData: false,
    weatherRiskApplied: false,
    weatherPenalty: 0,
    disclaimer: 'Test disclaimer',
    attribution: 'Test attribution',
  }),
}));

const mockRoute = Route as jest.Mocked<typeof Route>;
const mockUser = User as jest.Mocked<typeof User>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockDijkstra = dijkstra as jest.MockedFunction<typeof dijkstra>;
const mockGetRealDistance = getRealDistance as jest.MockedFunction<typeof getRealDistance>;
const mockGetAllStationCoordinates = getAllStationCoordinates as jest.MockedFunction<typeof getAllStationCoordinates>;
const mockGetStationCoords = getStationCoords as jest.MockedFunction<typeof getStationCoords>;
const mockGetElevation = getElevation as jest.MockedFunction<typeof getElevation>;
const mockGetKShortestPaths = getKShortestPaths as jest.MockedFunction<typeof getKShortestPaths>;
const mockRouteToGeoJSON = routeToGeoJSON as jest.MockedFunction<typeof routeToGeoJSON>;

import { testUtils } from '../__tests__/setup';

describe('routeController', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    // Mock User.findById to return a valid user for authentication
    (mockUser.findById as jest.Mock) = jest.fn().mockReturnValue({
      select: jest.fn().mockResolvedValue({
        _id: '507f1f77bcf86cd799439011',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
        customerId: 'IND-TEST-001',
      }),
    });

    mockRouteToGeoJSON.mockReturnValue({
      type: 'LineString',
      coordinates: [[77.22, 28.65], [88.36, 22.57]],
    });

    app = express();
    app.use(express.json());
    app.post('/optimize', authenticate, requireAny, optimizeRoute);
    app.get('/', authenticate, requireAny, getAllRoutes);
    app.get('/stations/coordinates', authenticate, requireAny, getStationCoordinates);
    app.get('/stations/:station/coordinate', authenticate, requireAny, getStationCoordinate);
    app.get(['/elevation/:source/:destination', '/elevation//:destination', '/elevation/:destination', '/elevation'], authenticate, requireAny, getElevationProfile);
    app.post('/alternatives', authenticate, requireAny, getAlternativeRoutes);
    app.get('/distance-matrix', authenticate, requireAny, getDistanceMatrix);
  });

  describe('POST /optimize', () => {
    it('should optimize route successfully', async () => {
      mockGetRealDistance.mockResolvedValue({ distance: 500, duration: 600 });
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'NDLS', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'CNB', distanceFromPrevious: 440, estimatedTimeMinutes: 1000 },
          { station: 'MGS', distanceFromPrevious: 340, estimatedTimeMinutes: 800 },
          { station: 'HWH', distanceFromPrevious: 670, estimatedTimeMinutes: 1600 },
        ],
        totalDistance: 500,
        totalTime: 720,
      } as any);
      mockRoute.findOne.mockResolvedValue(null);
      mockRoute.create.mockResolvedValue({
        _id: 'r1', source: 'NDLS', destination: 'HWH', totalDistance: 500, estimatedTime: 720,
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/optimize')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'HWH' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.route).toBeDefined();
      expect(response.body.data.geojson).toBeDefined();
      expect(response.body.data.optimization.pathFound).toBe(true);
    });

    it('should return 400 if source equals destination', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/optimize')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'NDLS' })
        .expect(400);

      expect(response.body.message).toBe('Source and destination cannot be the same');
    });

    it('should return 404 if no route found', async () => {
      mockGetRealDistance.mockResolvedValue(null);
      mockDijkstra.mockReturnValue({ found: false, path: [], totalDistance: 0 });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/optimize')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'UNKNOWN' })
        .expect(404);

      expect(response.body.message).toContain('No route found');
    });

    it('should return 400 for validation errors', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/optimize')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: '' })
        .expect(400);
    });

    it('should return 401 without auth', async () => {
      await request(app).post('/optimize').send({ source: 'NDLS', destination: 'HWH' }).expect(401);
    });
  });

  describe('GET /', () => {
    it('should return all routes', async () => {
      const mockRoutes = [
        { _id: 'r1', source: 'NDLS', destination: 'HWH', totalDistance: 500 },
        { _id: 'r2', source: 'BOM', destination: 'NDLS', totalDistance: 1400 },
      ];
      mockRoute.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue(mockRoutes),
      } as any);
      mockRoute.countDocuments.mockResolvedValue(2);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.routes).toHaveLength(2);
      expect(response.body.data.total).toBe(2);
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/').expect(401);
    });
  });

  describe('GET /stations/coordinates', () => {
    it('should return all station coordinates', async () => {
      mockGetAllStationCoordinates.mockReturnValue({
        NDLS: [28.65, 77.22],
        CNB: [26.47, 80.33],
      });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/stations/coordinates')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.coordinates).toHaveProperty('NDLS');
      expect(response.body.data.coordinates).toHaveProperty('CNB');
    });
  });

  describe('GET /stations/:station/coordinate', () => {
    it('should return single station coordinate', async () => {
      mockGetStationCoords.mockReturnValue([28.65, 77.22]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/stations/NDLS/coordinate')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.station).toBe('NDLS');
      expect(response.body.data.coordinates).toEqual([28.65, 77.22]);
    });

    it('should return 404 for unknown station', async () => {
      mockGetStationCoords.mockReturnValue(null);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/stations/UNKNOWN/coordinate')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect(response.body.message).toContain('not found');
    });
  });

  describe('GET /elevation/:source/:destination', () => {
    it('should return elevation profile', async () => {
      mockGetElevation.mockResolvedValue([
        { distance: 0, elevation: 200 },
        { distance: 100, elevation: 250 },
      ]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/elevation/NDLS/HWH')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.elevationProfile).toHaveLength(2);
    });

    it('should return 404 if no elevation data', async () => {
      mockGetElevation.mockResolvedValue(null);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/elevation/NDLS/HWH')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect(response.body.message).toContain('not available');
    });

    it('should return 400 for missing params', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .get('/elevation//HWH')
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });
  });

  describe('POST /alternatives', () => {
    it('should return alternative routes', async () => {
      mockGetKShortestPaths.mockResolvedValue([
        { path: ['NDLS', 'CNB', 'HWH'], totalDistance: 500, geojson: { type: 'LineString', coordinates: [] } },
        { path: ['NDLS', 'MGS', 'HWH'], totalDistance: 550, geojson: { type: 'LineString', coordinates: [] } },
      ]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/alternatives')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'HWH', k: 2 })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.alternatives).toHaveLength(2);
    });

    it('should return 400 if source equals destination', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .post('/alternatives')
        .set('Authorization', `Bearer ${token}`)
        .send({ source: 'NDLS', destination: 'NDLS' })
        .expect(400);

      expect(response.body.message).toBe('Source and destination cannot be the same');
    });
  });

  describe('GET /distance-matrix', () => {
    it('should return distance matrix', async () => {
      mockGetRealDistance.mockResolvedValue({ distance: 500, duration: 600 });

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      const response = await request(app)
        .get('/distance-matrix?sources=NDLS,BOM&destinations=HWH,CNB')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.matrix).toBeDefined();
    });

    it('should return 400 for missing params', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .get('/distance-matrix')
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });
  });
});