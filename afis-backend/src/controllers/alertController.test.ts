/**
 * Integration tests for alertController
 * Target: 80% coverage
 */

import express from 'express';
import request from 'supertest';
import { getAlerts, createAlert, resolveAlert, checkAndGenerateAlerts } from './alertController';
import { sendSuccess, sendError } from '../utils/apiResponse';
import Alert from '../models/Alert';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import FreightRequest from '../models/FreightRequest';
import User from '../models/User';
import axios from 'axios';

import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog';

// Mock the authenticate middleware to bypass authentication
jest.mock('../middleware/auth', () => ({
  authenticate: (req: any, res: any, next: any) => {
    req.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'operator', _id: '507f1f77bcf86cd799439011', deviceId: 'test-device' };
    next();
  },
}));

jest.mock('../models/Alert');
jest.mock('../models/Wagon');
jest.mock('../models/Route');
jest.mock('../models/FreightRequest');
jest.mock('../models/User');
jest.mock('../models/AuditLog');
jest.mock('../utils/apiResponse');
jest.mock('axios');
jest.mock('../utils/logger');

const mockAlert = Alert as jest.Mocked<typeof Alert>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockRoute = Route as jest.Mocked<typeof Route>;
const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockUser = User as jest.Mocked<typeof User>;
const mockAuditLog = AuditLog as jest.Mocked<typeof AuditLog>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockAxios = axios as jest.Mocked<typeof axios>;

import { testUtils } from '../__tests__/setup';

describe('alertController', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    const mockSession = {
      withTransaction: jest.fn(async (fn: any) => fn()),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      abortTransaction: jest.fn(),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    jest.spyOn(mongoose, 'startSession').mockResolvedValue(mockSession as any);
    mockAuditLog.create = jest.fn().mockResolvedValue([] as any);

    mockWagon.find.mockReturnValue({
      limit: jest.fn().mockResolvedValue([]),
    } as any);

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    app = express();
    app.use(express.json());

    app.get('/alerts', getAlerts);
    app.post('/alerts', createAlert);
    app.put('/alerts/:id/resolve', resolveAlert);
  });

  describe('GET /alerts', () => {
    it('should return alerts with summary', async () => {
      const mockAlerts = [
        { _id: 'a1', message: 'Test alert 1', severity: 'critical', category: 'delay', isResolved: false },
        { _id: 'a2', message: 'Test alert 2', severity: 'warning', category: 'wagon', isResolved: false },
        { _id: 'a3', message: 'Test alert 3', severity: 'info', category: 'maintenance', isResolved: true },
      ];

      mockAlert.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue(mockAlerts),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/alerts')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('alerts');
      expect(response.body.data.alerts).toHaveLength(3);
      expect(response.body.data).toHaveProperty('summary');
      expect(response.body.data.summary).toHaveProperty('total', 3);
      expect(response.body.data.summary).toHaveProperty('critical', 1);
      expect(response.body.data.summary).toHaveProperty('warning', 1);
      expect(response.body.data.summary).toHaveProperty('info', 1);
    });

    it('should filter by resolved query', async () => {
      mockAlert.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/alerts?resolved=true')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockAlert.find).toHaveBeenCalledWith({ isResolved: true });
    });

    it('should filter by severity query', async () => {
      mockAlert.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/alerts?severity=critical')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockAlert.find).toHaveBeenCalledWith({ isResolved: false, severity: 'critical' });
    });

    it('should filter by category query', async () => {
      mockAlert.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/alerts?category=wagon')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockAlert.find).toHaveBeenCalledWith({ isResolved: false, category: 'wagon' });
    });

    it('should respect limit query', async () => {
      mockAlert.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/alerts?limit=10')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(mockAlert.find().sort().limit).toHaveBeenCalledWith(10);
    });

    it('should handle errors', async () => {
      mockAlert.find.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockRejectedValue(new Error('DB error')),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/alerts')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
    });
  });

  describe('POST /alerts', () => {
    it('should create alert successfully', async () => {
      const mockAlertInstance = {
        _id: 'a1',
        message: 'Test alert',
        severity: 'warning',
        category: 'delay',
        isResolved: false,
      };

      mockAlert.create.mockResolvedValue(mockAlertInstance);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .post('/alerts')
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'Test alert', severity: 'warning', category: 'delay' })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toBe('Alert created');
      expect(response.body.data.alert).toEqual(mockAlertInstance);
    });

    it('should handle errors', async () => {
      mockAlert.create.mockRejectedValue(new Error('DB error'));

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .post('/alerts')
        .set('Authorization', `Bearer ${token}`)
        .send({ message: 'Test alert', severity: 'warning', category: 'delay' })
        .expect(500);
    });
  });

  describe('PUT /alerts/:id/resolve', () => {
    it('should resolve alert successfully', async () => {
      const mockResolvedAlert = {
        _id: 'a1',
        message: 'Test alert',
        severity: 'warning',
        category: 'delay',
        isResolved: false,
        resolvedAt: undefined,
        resolvedBy: undefined,
        save: jest.fn().mockResolvedValue(true),
      };

      mockAlert.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(mockResolvedAlert),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .put('/alerts/a1/resolve')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toBe('Alert resolved');
      expect(response.body.data.alert).toHaveProperty('isResolved', true);
    });

    it('should return 404 if alert not found', async () => {
      mockAlert.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .put('/alerts/a999/resolve')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect(response.body.success).toBe(false);
      expect(response.body.message).toBe('Alert not found');
    });

    it('should handle errors', async () => {
      mockAlert.findById.mockReturnValue({
        session: jest.fn().mockRejectedValue(new Error('DB error')),
      } as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .put('/alerts/a1/resolve')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
    });
  });

  describe('checkAndGenerateAlerts', () => {
    it('should run all alert checks', async () => {
      mockAlert.findOne.mockResolvedValue(null);
      mockAlert.create.mockResolvedValue({} as any);

      mockWagon.countDocuments
        .mockResolvedValueOnce(10) // available
        .mockResolvedValueOnce(100); // total

      mockRoute.find.mockResolvedValue([
        { _id: 'r1', source: 'NDLS', destination: 'HWH', delayMinutes: 45 },
      ]);

      mockFreightRequest.countDocuments.mockResolvedValue(3);

      mockWagon.find.mockReturnValue({
        limit: jest.fn().mockResolvedValue([
          { _id: 'w1', wagonNumber: 'WAG001', currentLocation: 'NDLS', nextMaintenanceDue: new Date() },
        ]),
      } as any);

      await checkAndGenerateAlerts();

      // Verify all checks were run
      expect(mockWagon.countDocuments).toHaveBeenCalledTimes(2);
      expect(mockRoute.find).toHaveBeenCalled();
      expect(mockFreightRequest.countDocuments).toHaveBeenCalled();
      expect(mockWagon.find).toHaveBeenCalled();
    });

    it('should create wagon shortage alert when availability < 15%', async () => {
      mockFreightRequest.find.mockResolvedValue([]);
      mockWagon.countDocuments
        .mockResolvedValueOnce(10) // available (10% of 100)
        .mockResolvedValueOnce(100); // total
      mockAlert.findOne.mockResolvedValue(null);
      mockAlert.create.mockResolvedValue({});
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockResolvedValue([]);

      await checkAndGenerateAlerts();

      expect(mockAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Critical wagon shortage'),
          severity: 'warning',
          category: 'wagon',
        })
      );
    });

    it('should create critical wagon shortage alert when 0 available', async () => {
      mockFreightRequest.find.mockResolvedValue([]);
      mockWagon.countDocuments
        .mockResolvedValueOnce(0) // available
        .mockResolvedValueOnce(100); // total
      mockAlert.findOne.mockResolvedValue(null);
      mockAlert.create.mockResolvedValue({});
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockResolvedValue([]);

      await checkAndGenerateAlerts();

      expect(mockAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Critical wagon shortage'),
          severity: 'critical',
          category: 'wagon',
        })
      );
    });

    it('should create route delay alerts for delays > 30 minutes', async () => {
      mockFreightRequest.find.mockResolvedValue([]);
      mockWagon.countDocuments.mockResolvedValueOnce(50).mockResolvedValueOnce(100);
      mockRoute.find.mockResolvedValue([
        { _id: 'r1', source: 'NDLS', destination: 'HWH', delayMinutes: 45 },
        { _id: 'r2', source: 'BOM', destination: 'NDLS', delayMinutes: 75 },
      ]);
      mockAlert.findOne.mockResolvedValue(null);
      mockAlert.create.mockResolvedValue({});
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockResolvedValue([]);

      await checkAndGenerateAlerts();

      expect(mockAlert.create).toHaveBeenCalledTimes(2);
    });

    it('should create pending freight backlog alert when > 5 pending for > 1 hour', async () => {
      mockFreightRequest.find.mockResolvedValue([]);
      mockWagon.countDocuments.mockResolvedValueOnce(50).mockResolvedValueOnce(100);
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.countDocuments.mockResolvedValue(10);
      mockAlert.findOne.mockResolvedValue(null);
      mockAlert.create.mockResolvedValue({});
      mockWagon.find.mockResolvedValue([]);

      await checkAndGenerateAlerts();

      expect(mockAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('freight requests pending'),
          severity: 'warning',
          category: 'demand',
        })
      );
    });

    it('should create maintenance overdue alerts', async () => {
      mockFreightRequest.find.mockResolvedValue([]);
      mockWagon.countDocuments.mockResolvedValueOnce(50).mockResolvedValueOnce(100);
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockReturnValue({
        limit: jest.fn().mockResolvedValue([
          { _id: 'w1', wagonNumber: 'WAG001', currentLocation: 'NDLS', nextMaintenanceDue: new Date(Date.now() - 1000) },
        ]),
      } as any);
      mockAlert.findOne.mockResolvedValue(null);
      mockAlert.create.mockResolvedValue({});

      await checkAndGenerateAlerts();

      expect(mockAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('WAG001 maintenance overdue'),
          severity: 'warning',
          category: 'maintenance',
        })
      );
    });

    it('should handle IRCTC API errors gracefully', async () => {
      mockFreightRequest.find.mockResolvedValue([
        { _id: 'fr1', pnrNumber: '1234567890', status: 'approved' },
      ]);
      mockAxios.get.mockRejectedValue(new Error('API error'));
      mockWagon.countDocuments.mockResolvedValueOnce(50).mockResolvedValueOnce(100);
      mockRoute.find.mockResolvedValue([]);
      mockFreightRequest.countDocuments.mockResolvedValue(0);
      mockWagon.find.mockResolvedValue([]);

      // Should not throw
      await expect(checkAndGenerateAlerts()).resolves.not.toThrow();
    });
  });
});