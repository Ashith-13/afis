/**
 * Integration and Unit tests for analyticsController (F11 Operational KPI Integrity)
 */

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import {
  getDashboardAnalytics,
  getCalendarMonthBounds,
  getActualDeliveryTimestamp,
  isTerminalDeliveryEvent,
} from './analyticsController';
import { authenticate } from '../middleware/auth';
import { sendSuccess, sendError } from '../utils/apiResponse';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import Alert from '../models/Alert';
import Rake from '../models/Rake';
import HistoricalFreightStat from '../models/HistoricalFreightStat';
import axios from 'axios';

jest.mock('../models/FreightRequest');
jest.mock('../models/Wagon');
jest.mock('../models/Route');
jest.mock('../models/Alert');
jest.mock('../models/Rake');
jest.mock('../utils/apiResponse');
jest.mock('axios');

const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockRoute = Route as jest.Mocked<typeof Route>;
const mockAlert = Alert as jest.Mocked<typeof Alert>;
const mockRake = Rake as jest.Mocked<typeof Rake>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockAxios = axios as jest.Mocked<typeof axios>;

import { testUtils } from '../__tests__/setup';

describe('analyticsController — Unit Helpers', () => {
  describe('getCalendarMonthBounds', () => {
    it('computes exact month boundaries in Asia/Kolkata (IST)', () => {
      // 2026-10-15 12:00:00 UTC
      const refDate = new Date('2026-10-15T12:00:00.000Z');
      const { startOfMonth, startOfNextMonth } = getCalendarMonthBounds(refDate, 'Asia/Kolkata');

      // October 1, 2026 00:00:00 IST is September 30, 2026 18:30:00 UTC
      expect(startOfMonth.toISOString()).toBe('2026-09-30T18:30:00.000Z');
      // November 1, 2026 00:00:00 IST is October 31, 2026 18:30:00 UTC
      expect(startOfNextMonth.toISOString()).toBe('2026-10-31T18:30:00.000Z');

      // Interval is half-open: start boundary included, next month start excluded
      expect(startOfMonth.getTime()).toBeLessThan(startOfNextMonth.getTime());
      const justBeforeStart = new Date(startOfMonth.getTime() - 1);
      const justBeforeEnd = new Date(startOfNextMonth.getTime() - 1);

      expect(justBeforeStart.getTime() >= startOfMonth.getTime()).toBe(false);
      expect(startOfMonth.getTime() >= startOfMonth.getTime()).toBe(true);
      expect(justBeforeEnd.getTime() < startOfNextMonth.getTime()).toBe(true);
      expect(startOfNextMonth.getTime() < startOfNextMonth.getTime()).toBe(false);
    });

    it('correctly transitions year boundaries (December to January)', () => {
      const refDate = new Date('2026-12-25T10:00:00.000Z');
      const { startOfMonth, startOfNextMonth } = getCalendarMonthBounds(refDate, 'Asia/Kolkata');

      // Dec 1, 2026 00:00 IST = Nov 30, 2026 18:30 UTC
      expect(startOfMonth.toISOString()).toBe('2026-11-30T18:30:00.000Z');
      // Jan 1, 2027 00:00 IST = Dec 31, 2026 18:30 UTC
      expect(startOfNextMonth.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    });
  });

  describe('isTerminalDeliveryEvent', () => {
    it('accepts genuine supported terminal delivery events', () => {
      expect(isTerminalDeliveryEvent('Delivered')).toBe(true);
      expect(isTerminalDeliveryEvent('delivered')).toBe(true);
      expect(isTerminalDeliveryEvent('Delivered to Delhi')).toBe(true);
      expect(isTerminalDeliveryEvent('Delivered at Mumbai')).toBe(true);
      expect(isTerminalDeliveryEvent('Terminal delivery completed')).toBe(true);
      expect(isTerminalDeliveryEvent('Arrived at Delhi')).toBe(true);
      expect(isTerminalDeliveryEvent('Arrived at destination')).toBe(true);
      expect(isTerminalDeliveryEvent('Arrived')).toBe(true);
    });

    it('rejects delivery_delayed, arrival_expected, ETA updates, and generic non-terminal events', () => {
      expect(isTerminalDeliveryEvent('delivery_delayed')).toBe(false);
      expect(isTerminalDeliveryEvent('delivery delayed')).toBe(false);
      expect(isTerminalDeliveryEvent('arrival_expected')).toBe(false);
      expect(isTerminalDeliveryEvent('arrival expected')).toBe(false);
      expect(isTerminalDeliveryEvent('ETA updated')).toBe(false);
      expect(isTerminalDeliveryEvent('ETA updated to tomorrow')).toBe(false);
      expect(isTerminalDeliveryEvent('In transit via Kanpur')).toBe(false);
      expect(isTerminalDeliveryEvent('Departed from Mumbai')).toBe(false);
      expect(isTerminalDeliveryEvent('Booking created')).toBe(false);
      expect(isTerminalDeliveryEvent('Approved by operator')).toBe(false);
      expect(isTerminalDeliveryEvent('Customer notified')).toBe(false);
      expect(isTerminalDeliveryEvent('')).toBe(false);
      expect(isTerminalDeliveryEvent(undefined)).toBe(false);
    });
  });

  describe('getActualDeliveryTimestamp', () => {
    it('returns null for shipments that are not delivered', () => {
      expect(getActualDeliveryTimestamp({ status: 'in-transit', trackingEvents: [] })).toBeNull();
      expect(getActualDeliveryTimestamp({ status: 'pending' })).toBeNull();
      expect(getActualDeliveryTimestamp({ status: 'approved' })).toBeNull();
      expect(getActualDeliveryTimestamp(null as any)).toBeNull();
    });

    it('returns timestamp from explicit Delivered event', () => {
      const deliveredTime = new Date('2026-10-10T14:30:00.000Z');
      const freight = {
        status: 'delivered',
        trackingEvents: [
          { event: 'Created', timestamp: new Date('2026-10-08T10:00:00.000Z') },
          { event: 'Departed from Mumbai', timestamp: new Date('2026-10-09T08:00:00.000Z') },
          { event: 'Delivered to Delhi', timestamp: deliveredTime },
        ],
      };
      const res = getActualDeliveryTimestamp(freight);
      expect(res).toEqual(deliveredTime);
    });

    it('returns timestamp from arrival event if event is terminal arrival at destination', () => {
      const arrivalTime = new Date('2026-10-11T16:00:00.000Z');
      const freight = {
        status: 'delivered',
        trackingEvents: [
          { event: 'Departed', timestamp: new Date('2026-10-10T08:00:00.000Z') },
          { event: 'Arrived at destination', timestamp: arrivalTime },
        ],
      };
      expect(getActualDeliveryTimestamp(freight)).toEqual(arrivalTime);
    });

    it('rejects delivery_delayed and returns null when no terminal delivery event is present', () => {
      const freight = {
        status: 'delivered',
        trackingEvents: [
          { event: 'Booking accepted', timestamp: new Date('2026-10-10T08:00:00.000Z') },
          { event: 'delivery_delayed', timestamp: new Date('2026-10-12T11:00:00.000Z') },
        ],
      };
      expect(getActualDeliveryTimestamp(freight)).toBeNull();
    });

    it('rejects arrival_expected and returns null when no terminal delivery event is present', () => {
      const freight = {
        status: 'delivered',
        trackingEvents: [
          { event: 'Departed from Mumbai', timestamp: new Date('2026-10-10T08:00:00.000Z') },
          { event: 'arrival_expected', timestamp: new Date('2026-10-12T11:00:00.000Z') },
        ],
      };
      expect(getActualDeliveryTimestamp(freight)).toBeNull();
    });

    it('rejects ETA updated and does NOT use it as a delivery timestamp', () => {
      const freight = {
        status: 'delivered',
        trackingEvents: [
          { event: 'Departed', timestamp: new Date('2026-10-10T08:00:00.000Z') },
          { event: 'ETA updated', timestamp: new Date('2026-10-12T11:00:00.000Z') },
        ],
      };
      expect(getActualDeliveryTimestamp(freight)).toBeNull();
    });

    it('does NOT fall back to an unrelated last tracking event (no fallback certainty fabrication)', () => {
      const freight = {
        status: 'delivered',
        trackingEvents: [
          { event: 'Booking created', timestamp: new Date('2026-10-10T08:00:00.000Z') },
          { event: 'Customer notified of status', timestamp: new Date('2026-10-12T11:00:00.000Z') },
        ],
      };
      expect(getActualDeliveryTimestamp(freight)).toBeNull();
    });

    it('returns null when tracking events are empty or invalid without guessing from updatedAt', () => {
      const freightNoEvents = {
        status: 'delivered',
        trackingEvents: [],
      };
      expect(getActualDeliveryTimestamp(freightNoEvents)).toBeNull();

      const freightInvalidDate = {
        status: 'delivered',
        trackingEvents: [{ event: 'Delivered', timestamp: 'not-a-date' }],
      };
      expect(getActualDeliveryTimestamp(freightInvalidDate)).toBeNull();
    });
  });
});

describe('analyticsController — Integration Endpoints', () => {
  let app: express.Application;

  beforeEach(() => {
    jest.clearAllMocks();

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });

    // Default mock: empty delivered requests list
    mockFreightRequest.find.mockResolvedValue([] as any);
    mockRake.aggregate.mockResolvedValue([{ _id: 'active', count: 2 }, { _id: 'idle', count: 3 }] as any);

    app = express();
    app.use(express.json());
    app.get('/dashboard', authenticate, getDashboardAnalytics);
  });

  describe('GET /dashboard', () => {
    it('should return dashboard analytics successfully with API shape compatibility', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([
          { _id: 'pending', count: 5 },
          { _id: 'approved', count: 10 },
          { _id: 'in-transit', count: 3 },
          { _id: 'delivered', count: 15 },
        ])
        .mockResolvedValueOnce([
          { _id: '2024-01-01', bookings: 5, approved: 3, quantity: 500 },
          { _id: '2024-01-02', bookings: 3, approved: 2, quantity: 300 },
        ])
        .mockResolvedValueOnce([
          { _id: 'Coal', count: 8, totalQuantity: 2000 },
          { _id: 'Steel', count: 5, totalQuantity: 1500 },
        ]);

      mockWagon.aggregate.mockResolvedValue([
        { _id: 'available', count: 50 },
        { _id: 'assigned', count: 30 },
        { _id: 'in-transit', count: 20 },
      ]);

      mockRoute.aggregate.mockResolvedValue([
        { _id: 'active', count: 10, avgDelay: 5 },
        { _id: 'delayed', count: 2, avgDelay: 45 },
      ]);

      mockAlert.aggregate.mockResolvedValue([
        { _id: 'critical', count: 2 },
        { _id: 'warning', count: 5 },
      ]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('kpi');
      expect(response.body.data.kpi).toHaveProperty('totalFreightRequests');
      expect(response.body.data.kpi).toHaveProperty('pendingApprovals');
      expect(response.body.data.kpi).toHaveProperty('activeShipments');
      expect(response.body.data.kpi).toHaveProperty('deliveredThisMonth');
      expect(response.body.data.kpi).toHaveProperty('wagonUtilizationRate');
      expect(response.body.data.kpi).toHaveProperty('onTimeDeliveryRate');
      expect(response.body.data.kpi).toHaveProperty('routeHealthRate');
      expect(response.body.data).toHaveProperty('freightStatusBreakdown');
      expect(response.body.data).toHaveProperty('wagonUtilization');
      expect(response.body.data).toHaveProperty('routeStats');
      expect(response.body.data).toHaveProperty('alertSeverityBreakdown');
      expect(response.body.data).toHaveProperty('monthlyTrend');
      expect(response.body.data).toHaveProperty('topCommodities');
      expect(response.body.data).toHaveProperty('govData');
      expect(response.body.data).toHaveProperty('dataSource');
      expect(response.body.data).toHaveProperty('generatedAt');
    });

    it('should calculate on-time delivery rate from genuine delivery evidence and promised deadlines', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'delivered', count: 2 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([{ _id: 'available', count: 10 }]);
      mockRoute.aggregate.mockResolvedValue([{ _id: 'active', count: 5, avgDelay: 0 }]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      // Delivery 1: On-time (delivered Oct 10 10:00, deadline Oct 10 12:00)
      // Delivery 2: Late (delivered Oct 10 14:00, deadline Oct 10 12:00)
      mockFreightRequest.find.mockResolvedValueOnce([
        {
          status: 'delivered',
          estimatedDelivery: new Date('2026-10-10T12:00:00.000Z'),
          trackingEvents: [{ event: 'Delivered', timestamp: new Date('2026-10-10T10:00:00.000Z') }],
        },
        {
          status: 'delivered',
          estimatedDelivery: new Date('2026-10-10T12:00:00.000Z'),
          trackingEvents: [{ event: 'Delivered', timestamp: new Date('2026-10-10T14:00:00.000Z') }],
        },
      ] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.kpi.eligibleDeliveries).toBe(2);
      expect(response.body.data.kpi.onTimeDeliveries).toBe(1);
      // 1 out of 2 = 50.0%
      expect(response.body.data.kpi.onTimeDeliveryRate).toBe('50.0');
    });

    it('should return 100.0% when all eligible deliveries are on time', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'delivered', count: 1 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      mockFreightRequest.find.mockResolvedValueOnce([
        {
          status: 'delivered',
          estimatedDelivery: new Date('2026-10-12T18:00:00.000Z'),
          trackingEvents: [{ event: 'Arrived at destination', timestamp: new Date('2026-10-12T16:00:00.000Z') }],
        },
      ] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.kpi.eligibleDeliveries).toBe(1);
      expect(response.body.data.kpi.onTimeDeliveries).toBe(1);
      expect(response.body.data.kpi.onTimeDeliveryRate).toBe('100.0');
    });

    it('should return 0.0% when all eligible deliveries are late', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'delivered', count: 1 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      mockFreightRequest.find.mockResolvedValueOnce([
        {
          status: 'delivered',
          estimatedDelivery: new Date('2026-10-12T12:00:00.000Z'),
          trackingEvents: [{ event: 'Delivered', timestamp: new Date('2026-10-12T15:00:00.000Z') }],
        },
      ] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.kpi.eligibleDeliveries).toBe(1);
      expect(response.body.data.kpi.onTimeDeliveries).toBe(0);
      expect(response.body.data.kpi.onTimeDeliveryRate).toBe('0.0');
    });

    it('should return null (not 100%) when zero eligible deliveries exist', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      mockFreightRequest.find.mockResolvedValueOnce([] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.kpi.eligibleDeliveries).toBe(0);
      expect(response.body.data.kpi.onTimeDeliveryRate).toBeNull();
      expect(response.body.data.kpi.deliveredThisMonth).toBe(0);
    });

    it('should exclude records missing actual delivery timestamp or missing deadline', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'delivered', count: 3 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      mockFreightRequest.find.mockResolvedValueOnce([
        // Missing actual delivery timestamp (no tracking events)
        {
          status: 'delivered',
          estimatedDelivery: new Date('2026-10-12T12:00:00.000Z'),
          trackingEvents: [],
        },
        // Missing deadline
        {
          status: 'delivered',
          trackingEvents: [{ event: 'Delivered', timestamp: new Date('2026-10-12T12:00:00.000Z') }],
        },
        // Complete and on-time
        {
          status: 'delivered',
          estimatedDelivery: new Date('2026-10-12T18:00:00.000Z'),
          trackingEvents: [{ event: 'Delivered', timestamp: new Date('2026-10-12T14:00:00.000Z') }],
        },
      ] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.kpi.eligibleDeliveries).toBe(1);
      expect(response.body.data.kpi.onTimeDeliveries).toBe(1);
      expect(response.body.data.kpi.excludedDeliveriesMissingEvidence).toBe(2);
      expect(response.body.data.kpi.onTimeDeliveryRate).toBe('100.0');
    });

    it('should exclude delivery_delayed, arrival_expected, and ETA updated from delivery calculations', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'delivered', count: 4 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      const deadline = new Date('2026-10-15T12:00:00.000Z');
      mockFreightRequest.find.mockResolvedValueOnce([
        // Record 1: delivery_delayed (must be rejected)
        {
          status: 'delivered',
          estimatedDelivery: deadline,
          trackingEvents: [{ event: 'delivery_delayed', timestamp: new Date('2026-10-14T10:00:00.000Z') }],
        },
        // Record 2: arrival_expected (must be rejected)
        {
          status: 'delivered',
          estimatedDelivery: deadline,
          trackingEvents: [{ event: 'arrival_expected', timestamp: new Date('2026-10-14T11:00:00.000Z') }],
        },
        // Record 3: ETA updated (must be rejected)
        {
          status: 'delivered',
          estimatedDelivery: deadline,
          trackingEvents: [{ event: 'ETA updated to tomorrow', timestamp: new Date('2026-10-14T12:00:00.000Z') }],
        },
        // Record 4: Genuine terminal delivery (must be accepted and counted as on-time)
        {
          status: 'delivered',
          estimatedDelivery: deadline,
          trackingEvents: [{ event: 'Delivered to Delhi', timestamp: new Date('2026-10-14T10:00:00.000Z') }],
        },
      ] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.kpi.eligibleDeliveries).toBe(1);
      expect(response.body.data.kpi.onTimeDeliveries).toBe(1);
      expect(response.body.data.kpi.excludedDeliveriesMissingEvidence).toBe(3);
      expect(response.body.data.kpi.onTimeDeliveryRate).toBe('100.0');
    });

    it('should accurately count deliveries within the current calendar month and exclude past months', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'delivered', count: 3 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });

      const now = new Date();
      const { startOfMonth } = getCalendarMonthBounds(now, 'Asia/Kolkata');

      // Date safely inside current month
      const currentMonthDelivery = new Date(startOfMonth.getTime() + 2 * 24 * 60 * 60 * 1000);
      // Date in previous month (10 days before start of current month)
      const previousMonthDelivery = new Date(startOfMonth.getTime() - 10 * 24 * 60 * 60 * 1000);

      mockFreightRequest.find.mockResolvedValueOnce([
        {
          status: 'delivered',
          estimatedDelivery: currentMonthDelivery,
          trackingEvents: [{ event: 'Delivered', timestamp: currentMonthDelivery }],
        },
        {
          status: 'delivered',
          estimatedDelivery: previousMonthDelivery,
          trackingEvents: [{ event: 'Delivered', timestamp: previousMonthDelivery }],
        },
        // Missing delivery event (should not be counted in monthly deliveries)
        {
          status: 'delivered',
          trackingEvents: [],
        },
      ] as any);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      // Only the current-month delivery is counted
      expect(response.body.data.kpi.deliveredThisMonth).toBe(1);
    });

    it('should separate route status health from freight delivery rate', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'pending', count: 5 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      // 8 active, 2 delayed routes
      mockRoute.aggregate.mockResolvedValue([
        { _id: 'active', count: 8, avgDelay: 5 },
        { _id: 'delayed', count: 2, avgDelay: 45 },
      ]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockAxios.get.mockResolvedValue({ data: { records: [] } });
      mockFreightRequest.find.mockResolvedValueOnce([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      // Freight on-time delivery rate is null (no eligible freight deliveries)
      expect(response.body.data.kpi.onTimeDeliveryRate).toBeNull();
      // Route health rate is reported independently: (8 / 10) * 100 = 80.0%
      expect(response.body.data.kpi.routeHealthRate).toBe('80.0');
    });

    it('does not call data.gov.in, and says historical statistics are unavailable when none are published', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'pending', count: 5 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([{ _id: 'available', count: 10 }]);
      mockRoute.aggregate.mockResolvedValue([{ _id: 'active', count: 5, avgDelay: 0 }]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockFreightRequest.find.mockResolvedValueOnce([]);
      mockAxios.get.mockClear();

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      // The dashboard used to query the Mandi price resource and label it as railway data.
      expect(mockAxios.get).not.toHaveBeenCalled();
      expect(response.body.data.govData.freightStats).toEqual({ records: [], source: expect.stringContaining('unavailable') });
      expect(response.body.data.govData.delayStats.source).toContain('unavailable');
      expect(response.body.data.dataSource).toBe('MongoDB (bookings, wagons, routes, alerts)');
    });

    it('reports the latest published historical figures with their dataset and source, never staged rows', async () => {
      const base = {
        rowKey: '', unit: 'million_tonnes', scope: 'national', periodKind: 'financial-year', valueStatus: 'reported',
        isPublishedTotal: false, sourceLine: 2, importRunId: new mongoose.Types.ObjectId(), metric: 'freight_loading',
        datasetId: 'rs270-q3332-national-freight-loading',
      };
      await HistoricalFreightStat.create([
        { ...base, rowKey: 'a', stage: 'published', periodKey: 'FY2023-24', periodLabel: '2023-24', periodStart: new Date('2023-04-01'), periodEnd: new Date('2024-03-31'), value: 1591 },
        { ...base, rowKey: 'b', stage: 'published', periodKey: 'FY2024-25', periodLabel: '2024-25', periodStart: new Date('2024-04-01'), periodEnd: new Date('2025-03-31'), value: 1617 },
        { ...base, rowKey: 'c', stage: 'staged', datasetId: 'rs263-q937-national-freight-key-stats', periodKey: 'FY2022-23', periodLabel: '2022-2023', periodStart: new Date('2022-04-01'), periodEnd: new Date('2023-03-31'), value: 1509.1 },
      ]);
      mockFreightRequest.aggregate.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockFreightRequest.find.mockResolvedValueOnce([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });
      const response = await request(app).get('/dashboard').set('Authorization', `Bearer ${token}`).expect(200);

      const stats = response.body.data.govData.freightStats;
      expect(stats.records).toEqual([expect.objectContaining({
        datasetId: 'rs270-q3332-national-freight-loading', period: '2024-25', value: 1617, unit: 'million_tonnes',
        reference: 'Rajya Sabha Session 270, Unstarred Question No. 3332',
      })]);
      expect(stats.source).toMatch(/not live/);
      expect(response.body.data.dataSource).toContain('historical Indian Railways statistics');
    });

    it('should return 401 without authentication', async () => {
      await request(app).get('/dashboard').expect(401);
    });

    it('should handle database aggregation errors gracefully', async () => {
      mockFreightRequest.aggregate.mockRejectedValue(new Error('DB error'));

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
    });

    it('should handle database find errors gracefully', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockFreightRequest.find.mockRejectedValue(new Error('DB find failure'));

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);
    });

    it('should handle zero total wagons for utilization', async () => {
      mockFreightRequest.aggregate
        .mockResolvedValueOnce([{ _id: 'pending', count: 5 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      mockWagon.aggregate.mockResolvedValue([]);
      mockRoute.aggregate.mockResolvedValue([{ _id: 'active', count: 5, avgDelay: 0 }]);
      mockAlert.aggregate.mockResolvedValue([]);
      mockFreightRequest.find.mockResolvedValueOnce([]);

      const token = testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', role: 'operator' });

      const response = await request(app)
        .get('/dashboard')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.kpi.wagonUtilizationRate).toBe('0.0');
    });
  });
});