/**
 * Integration tests for rakeController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { createRake, getAllRakes, assignWagonsToRake } from './rakeController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sendSuccess, sendError } from '../utils/apiResponse';
import Rake from '../models/Rake';
import Wagon from '../models/Wagon';
import User from '../models/User';
import AuditLog from '../models/AuditLog';

jest.mock('../models/Rake');
jest.mock('../models/Wagon');
jest.mock('../models/User');
jest.mock('../models/AuditLog');
jest.mock('../utils/apiResponse');
jest.mock('express-validator', () => ({
  validationResult: jest.fn(),
}));

import { validationResult } from 'express-validator';
const mockValidationResult = validationResult as jest.MockedFunction<typeof validationResult>;

const mockRake = Rake as jest.Mocked<typeof Rake>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockUser = User as jest.Mocked<typeof User>;
const mockAuditLog = AuditLog as jest.Mocked<typeof AuditLog>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;

import { testUtils } from '../__tests__/setup';

describe('rakeController', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    mockValidationResult.mockReturnValue({
      isEmpty: () => true,
      array: () => [],
    } as any);

    const mockSession = {
      withTransaction: jest.fn(async (fn: any) => fn()),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      abortTransaction: jest.fn(),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    jest.spyOn(mongoose, 'startSession').mockResolvedValue(mockSession as any);

    mockAuditLog.create = jest.fn().mockResolvedValue([] as any);

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    // Mock User.findById to return a valid user for authentication with .select()
    mockUser.findById.mockReturnValue({
      select: jest.fn().mockResolvedValue({
        _id: '507f1f77bcf86cd799439011',
        email: 'test@example.com',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      }),
    } as any);

    app = express();
    app.use(express.json());
    app.get('/', authenticate, getAllRakes);
    app.post('/', authenticate, requireOperator, createRake);
    app.post('/:rakeId/assign-wagons', authenticate, requireOperator, assignWagonsToRake);
  });

  describe('GET /', () => {
    it('should return all rakes', async () => {
      const mockRakes = [
        { _id: 'r1', rakeNumber: 'RAKE001', wagons: [], route: null },
        { _id: 'r2', rakeNumber: 'RAKE002', wagons: [], route: null },
      ];
      mockRake.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockResolvedValue(mockRakes),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.rakes).toHaveLength(2);
      expect(response.body.data.total).toBe(2);
    });

    it('should return 401 without auth', async () => {
      await request(app).get('/').expect(401);
    });

    it('should handle errors', async () => {
      mockRake.find.mockReturnValue({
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
    it('should create rake (operator)', async () => {
      const mockRakeInstance = { _id: 'r1', rakeNumber: 'RAKE001', status: 'active' };
      mockRake.findOne.mockResolvedValue(null);
      mockRake.create.mockResolvedValue([mockRakeInstance] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/')
        .set('Authorization', `Bearer ${token}`)
        .send({ rakeNumber: 'RAKE001' })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.rake).toEqual(mockRakeInstance);
    });

    it('should return 400 if rake number already exists', async () => {
      mockRake.findOne.mockResolvedValue({ rakeNumber: 'RAKE001' } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/')
        .set('Authorization', `Bearer ${token}`)
        .send({ rakeNumber: 'RAKE001' })
        .expect(400);

      expect(response.body.message).toBe('Rake number already exists');
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/')
        .set('Authorization', `Bearer ${token}`)
        .send({ rakeNumber: 'RAKE001' })
        .expect(403);
    });
  });

  describe('POST /:rakeId/assign-wagons', () => {
    it('should assign wagons to rake', async () => {
      const mockRakeInstance = {
        _id: 'r1',
        rakeNumber: 'RAKE001',
        wagons: [],
        totalCapacity: 0,
        status: 'inactive',
        save: jest.fn().mockResolvedValue(true),
      };
      const mockWagons = [
        { _id: 'w1', wagonNumber: 'WAG001', capacity: 60, status: 'available' },
        { _id: 'w2', wagonNumber: 'WAG002', capacity: 60, status: 'available' },
      ];
      const mockUpdatedRake = { _id: 'r1', rakeNumber: 'RAKE001', wagons: mockWagons };

      mockRake.findById.mockImplementation(() => ({
        session: jest.fn().mockResolvedValue(mockRakeInstance),
        populate: jest.fn().mockResolvedValue(mockUpdatedRake),
      } as any));
      mockWagon.find.mockReturnValue({
        session: jest.fn().mockResolvedValue(mockWagons),
      } as any);
      mockWagon.updateMany.mockResolvedValue({ modifiedCount: 2 } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/r1/assign-wagons')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonIds: ['w1', 'w2'] })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toBe('2 wagon(s) assigned');
      expect(mockWagon.updateMany).toHaveBeenCalled();
    });

    it('should return 400 if some wagons not available', async () => {
      const mockRakeInstance = {
        _id: 'r1',
        rakeNumber: 'RAKE001',
        wagons: [],
        totalCapacity: 0,
        status: 'inactive',
        save: jest.fn().mockResolvedValue(true),
      };
      const mockWagons = [{ _id: 'w1', wagonNumber: 'WAG001', capacity: 60, status: 'available' }];

      mockRake.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(mockRakeInstance),
      } as any);
      mockWagon.find.mockReturnValue({
        session: jest.fn().mockResolvedValue(mockWagons),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/r1/assign-wagons')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonIds: ['w1', 'w2'] })
        .expect(400);

      expect(response.body.message).toBe('Some wagons are not available');
    });

    it('should return 404 if rake not found', async () => {
      mockRake.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/r1/assign-wagons')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonIds: ['w1'] })
        .expect(404);

      expect(response.body.message).toBe('Rake not found');
    });

    it('should return 403 for industry role', async () => {
      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'industry' });

      await request(app)
        .post('/r1/assign-wagons')
        .set('Authorization', `Bearer ${token}`)
        .send({ wagonIds: ['w1'] })
        .expect(403);
    });
  });
});