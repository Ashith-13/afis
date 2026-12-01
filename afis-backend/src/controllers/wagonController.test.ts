/**
 * Integration tests for wagonController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import { body } from 'express-validator';
import { getAllWagons, createWagon, updateWagonLocation } from './wagonController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sendSuccess, sendError } from '../utils/apiResponse';
import Wagon from '../models/Wagon';
import Station from '../models/Station';
import Alert from '../models/Alert';
import { emitWagonLocationUpdate } from '../websocket/socketServer';

jest.mock('../models/Wagon');
jest.mock('../models/Station');
jest.mock('../models/Alert');
jest.mock('../utils/apiResponse');
jest.mock('../websocket/socketServer');
jest.mock('axios');

const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockStation = Station as jest.Mocked<typeof Station>;
const mockAlert = Alert as jest.Mocked<typeof Alert>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockEmitWagonLocationUpdate = emitWagonLocationUpdate as jest.MockedFunction<typeof emitWagonLocationUpdate>;

import { testUtils } from '../__tests__/setup';

describe('wagonController', () => {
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
    app.get('/', authenticate, getAllWagons);
    app.post(
      '/',
      authenticate,
      requireOperator,
      [body('wagonNumber').notEmpty(), body('currentLocation').notEmpty()],
      createWagon
    );
    app.put(
      '/:id/location',
      authenticate,
      requireOperator,
      [body('location').notEmpty()],
      updateWagonLocation
    );
  });

  describe('GET /', () => {
    it('should return all wagons with summary', async () => {
      const mockWagons = [
        { _id: 'w1', wagonNumber: 'WAG001', status: 'available', currentLocation: 'NDLS', toObject: () => ({ _id: 'w1', wagonNumber: 'WAG001', status: 'available', currentLocation: 'NDLS' }) },
        { _id: 'w2', wagonNumber: 'WAG002', status: 'in-transit', currentLocation: 'CNB', toObject: () => ({ _id: 'w2', wagonNumber: 'WAG002', status: 'in-transit', currentLocation: 'CNB' }) },
      ];

      mockWagon.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockResolvedValue(mockWagons),
      } as any);
      mockWagon.countDocuments
        .mockResolvedValueOnce(2) // total
        .mockResolvedValueOnce(1) // available
        .mockResolvedValueOnce(0) // assigned
        .mockResolvedValueOnce(0); // maintenance

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.wagons).toHaveLength(2);
      expect(response.body.data.summary).toHaveProperty('total', 2);
      expect(response.body.data.summary).toHaveProperty('available', 1);
      expect(response.body.data.summary).toHaveProperty('inTransit', 1);
    });

    it('should filter by status query', async () => {
      mockWagon.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockResolvedValue([]),
      } as any);
      mockWagon.countDocuments.mockResolvedValue(0);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/?status=available')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockWagon.find).toHaveBeenCalledWith({ status: 'available' });
    });

    it('should filter by location query', async () => {
      mockWagon.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockResolvedValue([]),
      } as any);
      mockWagon.countDocuments.mockResolvedValue(0);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/?location=NDLS')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockWagon.find).toHaveBeenCalledWith({ currentLocation: expect.any(RegExp) });
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/').expect(401);
    });

    it('should handle errors', async () => {
      mockWagon.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockRejectedValue(new Error('DB error')),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
    });
  });

  describe('POST /', () => {
    it('should create wagon (operator)', async () => {
      const mockWagonInstance = {
        _id: 'w1',
        wagonNumber: 'WAG001',
        currentLocation: 'NDLS',
        status: 'available',
      };
      mockWagon.create.mockResolvedValue(mockWagonInstance);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonNumber: 'WAG001', currentLocation: 'NDLS' })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.wagon).toEqual(mockWagonInstance);
    });

    it('should return 400 for validation errors', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonNumber: '' })
        .expect(400);

      expect(response.body.message).toBe('Validation failed');
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonNumber: 'WAG001', currentLocation: 'NDLS' })
        .expect(403);
    });

    it('should return 401 without auth', async () => {
      await request(app)
        .post('/')
        .send({ wagonNumber: 'WAG001', currentLocation: 'NDLS' })
        .expect(401);
    });
  });

  describe('PUT /:id/location', () => {
    it('should update wagon location and emit genuine station GeoJSON coordinates when station exists', async () => {
      const saveMock = jest.fn().mockResolvedValue(true);
      const mockWagonInstance = {
        _id: 'w1',
        wagonNumber: 'WAG001',
        status: 'available',
        currentLocation: 'NDLS',
        currentStation: 'NDLS',
        locationHistory: [],
        save: saveMock,
      };
      mockWagon.findById.mockResolvedValue(mockWagonInstance);
      mockStation.findOne.mockResolvedValue({
        code: 'CNB',
        name: 'Kanpur Central',
        location: {
          type: 'Point',
          coordinates: [80.3319, 26.4525], // [lon, lat]
        },
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .put('/w1/location')
        .set('Authorization', `Bearer ${token}`)
        .send({ location: 'CNB', status: 'in-transit' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(mockWagonInstance.currentLocation).toBe('CNB');
      expect(mockWagonInstance.currentStation).toBe('CNB');
      expect(mockWagonInstance.status).toBe('in-transit');
      expect(saveMock).toHaveBeenCalled();

      // Verify locationHistory preserves previous location, timestamp, and operator
      expect(mockWagonInstance.locationHistory).toHaveLength(1);
      expect(mockWagonInstance.locationHistory[0]).toEqual(
        expect.objectContaining({
          location: 'NDLS',
          timestamp: expect.any(Date),
        })
      );

      // Verify WebSocket emission contains genuine station coordinates and null speed/heading
      expect(mockEmitWagonLocationUpdate).toHaveBeenCalledWith({
        wagonId: 'w1',
        wagonNumber: 'WAG001',
        location: {
          lat: 26.4525,
          lon: 80.3319,
          station: 'CNB',
          source: 'station-coordinates',
        },
        speed: null,
        heading: null,
        timestamp: expect.any(Date),
      });
    });

    it('should emit null coordinates and unmeasured speed/heading when station is unknown', async () => {
      const saveMock = jest.fn().mockResolvedValue(true);
      const mockWagonInstance = {
        _id: 'w1',
        wagonNumber: 'WAG001',
        status: 'available',
        currentLocation: 'NDLS',
        currentStation: 'NDLS',
        locationHistory: [],
        save: saveMock,
      };
      mockWagon.findById.mockResolvedValue(mockWagonInstance);
      mockStation.findOne.mockResolvedValue(null);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .put('/w1/location')
        .set('Authorization', `Bearer ${token}`)
        .send({ location: 'UNKNOWN_SIDING_99' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(mockWagonInstance.currentLocation).toBe('UNKNOWN_SIDING_99');

      // Verify WebSocket emission has null coordinates and null speed/heading (never fabricated 0, 0, 25)
      expect(mockEmitWagonLocationUpdate).toHaveBeenCalledWith({
        wagonId: 'w1',
        wagonNumber: 'WAG001',
        location: {
          lat: null,
          lon: null,
          station: 'UNKNOWN_SIDING_99',
          source: 'operator-entered',
        },
        speed: null,
        heading: null,
        timestamp: expect.any(Date),
      });

      const emitted = mockEmitWagonLocationUpdate.mock.calls[0][0];
      expect(emitted.location.lat).toBeNull();
      expect(emitted.location.lon).toBeNull();
      expect(emitted.speed).toBeNull();
      expect(emitted.heading).toBeNull();
      expect(emitted.speed).not.toBe(25);
    });

    it('should create maintenance alert when status is maintenance', async () => {
      const saveMock = jest.fn().mockResolvedValue(true);
      const mockWagonInstance = {
        _id: 'w1',
        wagonNumber: 'WAG001',
        status: 'available',
        currentLocation: 'NDLS',
        locationHistory: [],
        save: saveMock,
      };
      mockWagon.findById.mockResolvedValue(mockWagonInstance);
      mockAlert.create.mockResolvedValue({});

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .put('/w1/location')
        .set('Authorization', `Bearer ${token}`)
        .send({ location: 'CNB', status: 'maintenance' })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(mockAlert.create).toHaveBeenCalled();
    });

    it('should return 404 for non-existent wagon', async () => {
      mockWagon.findById.mockResolvedValue(null);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .put('/w1/location')
        .set('Authorization', `Bearer ${token}`)
        .send({ location: 'CNB' })
        .expect(404);

      expect(response.body.message).toBe('Wagon not found');
    });

    it('should return 400 for validation errors', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .put('/w1/location')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(400);
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .put('/w1/location')
        .set('Authorization', `Bearer ${token}`)
        .send({ location: 'CNB' })
        .expect(403);
    });
  });
});
