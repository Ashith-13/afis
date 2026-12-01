/**
 * Unit tests for FreightController
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import {
  bookFreight,
  getMyRequests,
  trackFreight,
  getAllFreightRequests,
  approveFreight,
  rejectFreight,
  dispatchFreight,
  deliverFreight,
  deleteFreight,
  updateFreightStatusDirect,
  estimateFreightCost,
} from './freightController';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import Alert from '../models/Alert';
import AuditLog from '../models/AuditLog';
import StationDailySlot from '../models/StationDailySlot';
import Station from '../models/Station';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { emitFreightStatusChange } from '../websocket/socketServer';

jest.mock('../models/FreightRequest');
jest.mock('../models/Wagon');
jest.mock('../models/Rake');
jest.mock('../models/Alert');
jest.mock('../models/AuditLog');
jest.mock('../models/StationDailySlot');
jest.mock('../models/Station');
jest.mock('../utils/apiResponse');
jest.mock('../websocket/socketServer');
jest.mock('../services/bookingNotificationService');
jest.mock('express-validator', () => ({
  validationResult: jest.fn(),
}));

const mockFreightRequest = FreightRequest as jest.Mocked<typeof FreightRequest>;
const mockWagon = Wagon as jest.Mocked<typeof Wagon>;
const mockRake = Rake as jest.Mocked<typeof Rake>;
const mockAlert = Alert as jest.Mocked<typeof Alert>;
const mockAuditLog = AuditLog as jest.Mocked<typeof AuditLog>;
const mockStationDailySlot = StationDailySlot as jest.Mocked<typeof StationDailySlot>;
const mockStation = Station as jest.Mocked<typeof Station>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockEmitFreightStatusChange = emitFreightStatusChange as jest.MockedFunction<typeof emitFreightStatusChange>;

import { validationResult } from 'express-validator';
const mockValidationResult = validationResult as jest.MockedFunction<typeof validationResult>;

describe('FreightController', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();

    const mockSession = {
      withTransaction: jest.fn().mockImplementation(async (cb: any) => await cb()),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    jest.spyOn(mongoose, 'startSession').mockResolvedValue(mockSession as any);
    mockAuditLog.create.mockResolvedValue({} as any);
    mockWagon.updateMany.mockResolvedValue({} as any);
    mockRake.updateOne.mockResolvedValue({} as any);
    mockFreightRequest.findOne.mockResolvedValue(null as any);
    mockStationDailySlot.updateOne.mockResolvedValue({} as any);
    mockStationDailySlot.findOneAndUpdate.mockResolvedValue({
      stationCode: 'NDLS',
      date: '2026-12-31',
      bookedQuantity: 1000,
      maxCapacity: 50000,
      bookingCount: 1,
    } as any);
    mockStationDailySlot.findOne.mockResolvedValue({
      stationCode: 'NDLS',
      date: '2026-12-31',
      bookedQuantity: 0,
      maxCapacity: 50000,
    } as any);
    mockStation.findOne.mockResolvedValue(null as any);

    mockReq = {
      body: {},
      params: {},
      query: {},
      user: { id: '507f1f77bcf86cd799439011', role: 'industry' },
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });
  });

  describe('bookFreight', () => {
    it('should create freight request successfully', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      mockWagon.countDocuments.mockResolvedValue(5);

      const mockFreight = {
        _id: '507f1f77bcf86cd799439011',
        ...mockReq.body,
        userId: mockReq.user?.id,
        status: 'pending',
        trackingEvents: [{ event: 'Booking created', timestamp: new Date(), location: 'NDLS' }],
        save: jest.fn().mockResolvedValue(true),
      };

      mockFreightRequest.create.mockResolvedValue(mockFreight as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            userId: mockReq.user?.id,
            commodityType: 'coal',
            sourceStation: 'NDLS',
            destinationStation: 'HWH',
            quantity: 1000,
          }),
        ]),
        expect.objectContaining({ session: expect.anything() })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockFreight }),
        'Freight booking submitted',
        201
      );
    });

    it('should calculate and persist estimatedCost and tariffBreakdown on booking creation (IP-17)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'steel',
        sourceStation: 'Bhubaneswar',
        destinationStation: 'Bengaluru',
        quantity: 500,
        unit: 'tonnes',
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      mockWagon.countDocuments.mockResolvedValue(10);

      const mockFreight = {
        _id: '507f1f77bcf86cd799439011',
        ...mockReq.body,
        userId: mockReq.user?.id,
        status: 'pending',
        estimatedCost: 652344,
        tariffBreakdown: { isEstimate: true, totalEstimatedCost: 652344 },
      };

      mockFreightRequest.create.mockResolvedValue(mockFreight as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            commodityType: 'steel',
            quantity: 500,
            estimatedCost: expect.any(Number),
            tariffBreakdown: expect.objectContaining({
              isEstimate: true,
              rateSource: 'AFIS-CONFIGURABLE-ESTIMATE-TABLE',
              currency: 'INR',
            }),
          }),
        ]),
        expect.anything()
      );
    });

    it('should create alert when no wagons available', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      mockWagon.countDocuments.mockResolvedValue(0);
      mockAlert.create.mockResolvedValue({} as any);

      const mockFreight = {
        _id: '507f1f77bcf86cd799439011',
        ...mockReq.body,
        userId: mockReq.user?.id,
        status: 'pending',
      };

      mockFreightRequest.create.mockResolvedValue(mockFreight as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockAlert.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            message: 'No wagons available for booking from NDLS to HWH',
            severity: 'critical',
            category: 'wagon',
          }),
        ]),
        expect.objectContaining({ session: expect.anything() })
      );
    });

    it('should return validation error for missing fields', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => false,
        array: () => [{ msg: 'Quantity is required' }],
      } as any);

      mockReq.body = { commodityType: 'coal' };

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Validation failed', 400, expect.any(Array));
    });

    it('should reject booking when source and destination stations are identical', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'NDLS',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Source and destination stations cannot be the same.',
        400
      );
    });

    it('should return existing booking when duplicate submitted within 5-second window', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      const existingBooking = {
        _id: '507f1f77bcf86cd799439099',
        ...mockReq.body,
        userId: mockReq.user?.id,
        status: 'pending',
      };

      mockFreightRequest.findOne.mockResolvedValue(existingBooking as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        { freight: existingBooking },
        'Freight booking already submitted',
        200
      );
      expect(mockFreightRequest.create).not.toHaveBeenCalled();
    });

    it('should return existing booking when matching idempotencyKey is supplied', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'steel',
        sourceStation: 'BBS',
        destinationStation: 'SBC',
        quantity: 2500,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };
      mockReq.headers = { 'idempotency-key': 'idemp-tx-12345' };

      const existingBooking = {
        _id: '507f1f77bcf86cd799439088',
        ...mockReq.body,
        userId: mockReq.user?.id,
        idempotencyKey: 'idemp-tx-12345',
        status: 'pending',
      };

      mockFreightRequest.findOne.mockResolvedValueOnce(existingBooking as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        { freight: existingBooking },
        'Freight booking already submitted',
        200
      );
      expect(mockFreightRequest.create).not.toHaveBeenCalled();
    });

    it('should persist explicit Critical priority when specified', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'steel',
        sourceStation: 'BBS',
        destinationStation: 'SBC',
        quantity: 2500,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
        priority: 'Critical',
      };

      const mockFreight = {
        _id: '507f1f77bcf86cd799439099',
        ...mockReq.body,
        userId: mockReq.user?.id,
        status: 'pending',
      };

      mockFreightRequest.create.mockResolvedValue([mockFreight] as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            priority: 'Critical',
          }),
        ]),
        expect.anything()
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockFreight }),
        'Freight booking submitted',
        201
      );
    });

    it('should default missing priority to Medium', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      const mockFreight = {
        _id: '507f1f77bcf86cd799439011',
        ...mockReq.body,
        priority: 'Medium',
        userId: mockReq.user?.id,
        status: 'pending',
      };

      mockFreightRequest.create.mockResolvedValue([mockFreight] as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            priority: 'Medium',
          }),
        ]),
        expect.anything()
      );
    });

    it('should reject invalid priority with HTTP 400', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
        priority: 'Urgent',
      };

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Priority must be one of: Critical, High, Medium, Low.',
        400
      );
      expect(mockFreightRequest.create).not.toHaveBeenCalled();
    });

    it('should attach authenticated user customerId and ignore untrusted client-supplied customerId in body', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.user = {
        id: '507f1f77bcf86cd799439011',
        role: 'industry',
        customerId: 'AFIS-CUST-A1B2C3D4E5',
      };
      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
        customerId: 'AFIS-CUST-MALICIOUS1',
      };

      const mockFreight = {
        _id: '507f1f77bcf86cd799439011',
        ...mockReq.body,
        customerId: 'AFIS-CUST-A1B2C3D4E5',
        userId: mockReq.user.id,
        status: 'pending',
      };

      mockFreightRequest.create.mockResolvedValue([mockFreight] as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            userId: '507f1f77bcf86cd799439011',
            customerId: 'AFIS-CUST-A1B2C3D4E5',
          }),
        ]),
        expect.anything()
      );
      const createCall = mockFreightRequest.create.mock.calls[0][0] as any[];
      expect(createCall[0].customerId).toBe('AFIS-CUST-A1B2C3D4E5');
    });

    it('should reject booking when preferred date is an invalid calendar date (IP-18)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2026-02-31',
      };

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Preferred date is invalid.',
        400
      );
      expect(mockFreightRequest.create).not.toHaveBeenCalled();
    });

    it('should reject booking when preferred date is in the past (IP-18)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 1000,
        preferredDate: '2020-01-01',
      };

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Preferred date cannot be in the past.',
        400
      );
      expect(mockFreightRequest.create).not.toHaveBeenCalled();
    });

    it('should reject booking with HTTP 409 when daily station slot capacity is exceeded (IP-18)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 10000,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      mockWagon.countDocuments.mockResolvedValue(50);
      mockStationDailySlot.updateOne.mockResolvedValue({} as any);
      mockStationDailySlot.findOneAndUpdate.mockResolvedValue(null);
      mockStationDailySlot.findOne.mockReturnValue({
        session: jest.fn().mockResolvedValue({
          stationCode: 'NDLS',
          date: '2026-12-31',
          bookedQuantity: 45000,
          maxCapacity: 50000,
        }),
      } as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('Daily station capacity limit exceeded for station NDLS on 2026-12-31'),
        409
      );
      expect(mockFreightRequest.create).not.toHaveBeenCalled();
    });

    it('should atomically reserve station slot capacity upon successful booking (IP-18)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 2500,
        preferredDate: '2026-12-31',
        requiredDeliveryDate: '2027-01-10',
      };

      mockWagon.countDocuments.mockResolvedValue(20);
      mockStationDailySlot.updateOne.mockResolvedValue({} as any);
      mockStationDailySlot.findOneAndUpdate.mockResolvedValue({
        stationCode: 'NDLS',
        date: '2026-12-31',
        bookedQuantity: 2500,
        maxCapacity: 50000,
        bookingCount: 1,
      } as any);

      const mockFreight = {
        _id: '507f1f77bcf86cd799439011',
        ...mockReq.body,
        userId: mockReq.user?.id,
        status: 'pending',
      };
      mockFreightRequest.create.mockResolvedValue([mockFreight] as any);

      await bookFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockStationDailySlot.findOneAndUpdate).toHaveBeenCalledWith(
        {
          stationCode: 'NDLS',
          date: '2026-12-31',
          $expr: {
            $lte: [{ $add: ['$bookedQuantity', 2500] }, '$maxCapacity'],
          },
        },
        {
          $inc: {
            bookedQuantity: 2500,
            bookingCount: 1,
          },
        },
        expect.objectContaining({ session: expect.anything(), new: true })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockFreight }),
        'Freight booking submitted',
        201
      );
    });
  });

  describe('getMyRequests', () => {
    it('should return paginated freight requests for user', async () => {
      mockReq.query = { page: '1', limit: '10' };

      const mockRequests = [
        { _id: '1', commodityType: 'coal', quantity: 1000 },
        { _id: '2', commodityType: 'steel', quantity: 500 },
      ];

      mockFreightRequest.find.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              skip: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue(mockRequests),
              }),
            }),
          }),
        }),
      } as any);

      mockFreightRequest.countDocuments.mockResolvedValue(2);

      await getMyRequests(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.find).toHaveBeenCalledWith({ userId: mockReq.user?.id });
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          requests: mockRequests,
          pagination: expect.objectContaining({
            page: 1,
            limit: 10,
            total: 2,
            pages: 1,
          }),
        })
      );
    });

    it('should return stored priority in booking history', async () => {
      mockReq.query = { page: '1', limit: '10' };

      const mockRequests = [
        { _id: '1', commodityType: 'coal', quantity: 1000, priority: 'Critical' },
        { _id: '2', commodityType: 'steel', quantity: 500, priority: 'Low' },
      ];

      mockFreightRequest.find.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              skip: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue(mockRequests),
              }),
            }),
          }),
        }),
      } as any);

      mockFreightRequest.countDocuments.mockResolvedValue(2);

      await getMyRequests(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          requests: expect.arrayContaining([
            expect.objectContaining({ priority: 'Critical' }),
            expect.objectContaining({ priority: 'Low' }),
          ]),
        })
      );
    });

    it('should remain backward compatible and readable for legacy records without priority', async () => {
      mockReq.query = { page: '1', limit: '10' };

      const legacyRequests = [
        { _id: '1', commodityType: 'coal', quantity: 1000 },
      ];

      mockFreightRequest.find.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              skip: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue(legacyRequests),
              }),
            }),
          }),
        }),
      } as any);

      mockFreightRequest.countDocuments.mockResolvedValue(1);

      await getMyRequests(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          requests: legacyRequests,
        })
      );
    });
  });

  describe('FreightRequest Schema Priority Invariants', () => {
    const ActualFreightRequest = jest.requireActual('../models/FreightRequest').default;

    it('should default priority to Medium when not provided in document', () => {
      const doc = new ActualFreightRequest({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        preferredDate: new Date('2026-12-31'),
        quantity: 1000,
      });
      expect(doc.priority).toBe('Medium');
    });

    it('should accept valid explicit priority values', () => {
      for (const p of ['Critical', 'High', 'Medium', 'Low']) {
        const doc = new ActualFreightRequest({
          userId: new mongoose.Types.ObjectId(),
          commodityType: 'Coal',
          sourceStation: 'NDLS',
          destinationStation: 'HWH',
          preferredDate: new Date('2026-12-31'),
          quantity: 1000,
          priority: p,
        });
        expect(doc.priority).toBe(p);
      }
    });

    it('should reject invalid priority values during schema validation', () => {
      const doc = new ActualFreightRequest({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        preferredDate: new Date('2026-12-31'),
        quantity: 1000,
        priority: 'InvalidPriority',
      });
      const err = doc.validateSync();
      expect(err?.errors['priority']).toBeDefined();
    });

    it('should support customerId field on FreightRequest document', () => {
      const doc = new ActualFreightRequest({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        preferredDate: new Date('2026-12-31'),
        quantity: 1000,
        customerId: 'AFIS-CUST-1234567890',
      });
      expect(doc.customerId).toBe('AFIS-CUST-1234567890');
    });
  });

  describe('trackFreight', () => {
    it('should return freight request by ID for industry owner with populated userId document', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.user = { id: '507f1f77bcf86cd799439011', role: 'industry' };

      // Realistic populated document where userId is an object with _id
      const mockRequest = {
        _id: '507f1f77bcf86cd799439011',
        commodityType: 'coal',
        quantity: 1000,
        userId: {
          _id: '507f1f77bcf86cd799439011',
          name: 'Industry Owner',
          email: 'owner@example.com',
        },
      };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(mockRequest),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.findById).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockRequest })
      );
    });

    it('should return freight request for industry owner with unpopulated userId ObjectId', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.user = { id: '507f1f77bcf86cd799439011', role: 'industry' };

      const mockRequest = {
        _id: '507f1f77bcf86cd799439011',
        commodityType: 'steel',
        quantity: 500,
        userId: '507f1f77bcf86cd799439011',
      };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(mockRequest),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockRequest })
      );
    });

    it('should return 403 for industry user accessing another user request (populated userId)', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.user = { id: 'industry-user-1', role: 'industry' };

      const mockRequest = {
        _id: '507f1f77bcf86cd799439011',
        userId: {
          _id: 'industry-user-2',
          name: 'Other Owner',
          email: 'other@example.com',
        },
      };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(mockRequest),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Unauthorized', 403);
    });

    it('should allow authorized operator to view freight owned by any user', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.user = { id: 'operator-1', role: 'operator' };

      const mockRequest = {
        _id: '507f1f77bcf86cd799439011',
        commodityType: 'grain',
        userId: {
          _id: 'industry-user-99',
          name: 'Some Industry',
          email: 'client@example.com',
        },
      };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(mockRequest),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockRequest })
      );
    });

    it('should return 404 for non-existent request', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(null),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Freight request not found', 404);
    });

    it('should grant access to industry user when customerId matches even if userId differs', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.user = {
        id: 'industry-user-1',
        role: 'industry',
        customerId: 'AFIS-CUST-CORP000001',
      };

      const mockRequest = {
        _id: '507f1f77bcf86cd799439011',
        customerId: 'AFIS-CUST-CORP000001',
        userId: {
          _id: 'industry-user-colleague',
          name: 'Colleague',
          email: 'colleague@example.com',
        },
      };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(mockRequest),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: mockRequest })
      );
    });

    it('should enforce tenant isolation and return 403 when both userId and customerId belong to another customer', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.user = {
        id: 'industry-user-1',
        role: 'industry',
        customerId: 'AFIS-CUST-AAA111BBB2',
      };

      const mockRequest = {
        _id: '507f1f77bcf86cd799439011',
        customerId: 'AFIS-CUST-ZZZ999YYY8',
        userId: {
          _id: 'industry-user-2',
          name: 'Other Company User',
          email: 'other@competitor.com',
        },
      };

      mockFreightRequest.findById.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue(mockRequest),
          }),
        }),
      } as any);

      await trackFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Unauthorized', 403);
    });
  });

  describe('getAllFreightRequests', () => {
    it('should return all freight requests with pagination', async () => {
      mockReq.query = { page: '1', limit: '20' };

      const mockRequests = [
        { _id: '1', commodityType: 'coal', quantity: 1000 },
        { _id: '2', commodityType: 'steel', quantity: 500 },
      ];

      mockFreightRequest.find.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              skip: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue(mockRequests),
              }),
            }),
          }),
        }),
      } as any);

      mockFreightRequest.countDocuments.mockResolvedValue(2);

      await getAllFreightRequests(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.find).toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          requests: mockRequests,
          pagination: expect.objectContaining({
            page: 1,
            limit: 20,
            total: 2,
            pages: 1,
          }),
        })
      );
    });

    it('should filter by status when provided', async () => {
      mockReq.query = { status: 'pending' };

      mockFreightRequest.find.mockReturnValue({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              skip: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue([]),
              }),
            }),
          }),
        }),
      } as any);

      mockFreightRequest.countDocuments.mockResolvedValue(0);

      await getAllFreightRequests(mockReq as Request, mockRes as Response, mockNext);

      expect(mockFreightRequest.find).toHaveBeenCalledWith({ status: 'pending' });
    });
  });

  describe('approveFreight', () => {
    it('should approve freight request', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Approved', estimatedDelivery: '2024-12-31' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await approveFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('approved');
      expect(existingRequest.operatorNotes).toBe('Approved');
      expect(existingRequest.estimatedDelivery).toBeDefined();
      expect(existingRequest.save).toHaveBeenCalled();
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'APPROVE',
            resource: 'FreightRequest',
            resourceId: '507f1f77bcf86cd799439011',
          }),
        ]),
        expect.any(Object)
      );
      expect(mockEmitFreightStatusChange).toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Approved successfully'
      );
    });

    it('should return 404 for non-existent request', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      await approveFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Not found', 404);
    });

    it('should return 400 for invalid status transition', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'approved',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await approveFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot approve status: approved', 400);
    });
  });

  describe('rejectFreight', () => {
    it('should reject freight request and release assigned wagons if eligible', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Rejected due to capacity' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        assignedWagons: ['507f1f77bcf86cd799439022'],
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      // No other active request holds this wagon
      mockFreightRequest.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([]),
      } as any);

      // Wagon is assigned and eligible
      mockWagon.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([
          { _id: '507f1f77bcf86cd799439022', status: 'assigned' },
        ]),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('rejected');
      expect(existingRequest.operatorNotes).toBe('Rejected due to capacity');
      expect(mockWagon.updateMany).toHaveBeenCalledWith(
        { _id: { $in: ['507f1f77bcf86cd799439022'] }, status: 'assigned' },
        { $set: { status: 'available' } },
        expect.any(Object)
      );
      expect(existingRequest.assignedWagons).toEqual([]);
      expect(existingRequest.save).toHaveBeenCalled();
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'REJECT',
            resource: 'FreightRequest',
            resourceId: '507f1f77bcf86cd799439011',
          }),
        ]),
        expect.any(Object)
      );
      expect(mockEmitFreightStatusChange).toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Rejected'
      );
    });

    it('should trim surrounding whitespace from valid rejection notes', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: '   Rake allocation unavailable at source yard   ' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        commodityType: 'steel',
        sourceStation: 'BBS',
        destinationStation: 'SBC',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('rejected');
      expect(existingRequest.operatorNotes).toBe('Rake allocation unavailable at source yard');
    });

    it('should refuse rejection when the reason is missing or whitespace only', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: '    \t  \n  ' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('pending');
      expect(existingRequest.save).not.toHaveBeenCalled();
      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'A reason of at least 5 characters is required for this decision.',
        400
      );
    });

    it('should NOT release a wagon in maintenance upon rejection', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Rake capacity unavailable' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        assignedWagons: ['507f1f77bcf86cd799439022'],
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      mockFreightRequest.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([]),
      } as any);

      // Wagon is in maintenance
      mockWagon.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([
          { _id: '507f1f77bcf86cd799439022', status: 'maintenance' },
        ]),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('rejected');
      expect(mockWagon.updateMany).not.toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(mockRes, expect.anything(), 'Rejected');
    });

    it('should NOT release a wagon in transit upon rejection', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Rake capacity unavailable' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        assignedWagons: ['507f1f77bcf86cd799439022'],
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      mockFreightRequest.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([]),
      } as any);

      // Wagon is in transit
      mockWagon.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([
          { _id: '507f1f77bcf86cd799439022', status: 'in-transit' },
        ]),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('rejected');
      expect(mockWagon.updateMany).not.toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(mockRes, expect.anything(), 'Rejected');
    });

    it('should NOT release a wagon associated with another active request', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Rake capacity unavailable' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        assignedWagons: ['507f1f77bcf86cd799439022'],
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      // Another active request also references this wagon
      mockFreightRequest.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([
          { _id: 'other-active-req', assignedWagons: ['507f1f77bcf86cd799439022'] },
        ]),
      } as any);

      mockWagon.find.mockReturnValue({
        session: jest.fn().mockResolvedValue([
          { _id: '507f1f77bcf86cd799439022', status: 'assigned' },
        ]),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('rejected');
      expect(mockWagon.updateMany).not.toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(mockRes, expect.anything(), 'Rejected');
    });

    it('should safely handle post-commit WebSocket error without reporting failure', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Rake capacity unavailable' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      mockEmitFreightStatusChange.mockImplementationOnce(() => {
        throw new Error('SIMULATED_WS_EMIT_FAILURE');
      });

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('rejected');
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Rejected'
      );
    });

    it('should return 404 for non-existent request', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Not found', 404);
    });

    it('should return 400 for invalid status transition', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'rejected',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot reject status: rejected', 400);
    });

    it('should release reserved station slot capacity upon rejection (IP-18)', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { operatorNotes: 'Rejected due to slot cancellation' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        quantity: 3000,
        preferredDate: new Date('2026-12-31'),
        assignedWagons: [],
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await rejectFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockStationDailySlot.updateOne).toHaveBeenCalledWith(
        { stationCode: 'NDLS', date: '2026-12-31' },
        {
          $inc: {
            bookedQuantity: -3000,
            bookingCount: -1,
          },
        },
        expect.anything()
      );
    });
  });

  describe('dispatchFreight (IP-25)', () => {
    it('should dispatch approved freight request with assigned wagons', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { location: 'NDLS-YARD', operatorNotes: 'Dispatched on schedule' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'approved',
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        assignedWagons: ['507f1f77bcf86cd799439022'],
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('in-transit');
      expect(existingRequest.operatorNotes).toBe('Dispatched on schedule');
      expect(existingRequest.trackingEvents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'Consignment dispatched in-transit',
            location: 'NDLS-YARD',
          }),
        ])
      );
      expect(mockWagon.updateMany).toHaveBeenCalledWith(
        { _id: { $in: existingRequest.assignedWagons }, status: { $ne: 'maintenance' } },
        { $set: { status: 'in-transit' } },
        expect.any(Object)
      );
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'DISPATCH',
            resource: 'FreightRequest',
            resourceId: '507f1f77bcf86cd799439011',
            before: { status: 'approved' },
            after: expect.objectContaining({ status: 'in-transit', location: 'NDLS-YARD' }),
          }),
        ]),
        expect.any(Object)
      );
      expect(mockEmitFreightStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({
          freightRequestId: '507f1f77bcf86cd799439011',
          oldStatus: 'approved',
          newStatus: 'in-transit',
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Dispatched successfully'
      );
    });

    it('should dispatch approved freight request with assigned rake', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = {};

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'approved',
        commodityType: 'steel',
        sourceStation: 'BBS',
        destinationStation: 'SBC',
        assignedRake: '507f1f77bcf86cd799439099',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('in-transit');
      expect(mockRake.updateOne).toHaveBeenCalledWith(
        { _id: '507f1f77bcf86cd799439099', status: { $ne: 'maintenance' } },
        expect.objectContaining({
          $set: expect.objectContaining({ status: 'en-route' }),
        }),
        expect.any(Object)
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Dispatched successfully'
      );
    });

    it('should return 400 when dispatching without assigned rolling stock', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = {};

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'approved',
        assignedWagons: [],
        assignedRake: undefined,
        trackingEvents: [],
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Cannot dispatch freight consignment without assigned rolling stock (rake or wagons).',
        400
      );
    });

    it('should return 404 for non-existent freight request on dispatch', async () => {
      mockReq.params = { id: 'non-existent-id' };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Not found', 404);
    });

    it('should return 400 when dispatching from pending status', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot dispatch status: pending', 400);
    });

    it('should return 400 when dispatching from already in-transit status', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'in-transit',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot dispatch status: in-transit', 400);
    });

    it('should return 400 when dispatching from delivered terminal status', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'delivered',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot dispatch status: delivered', 400);
    });

    it('should return 400 when dispatching from rejected terminal status', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'rejected',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot dispatch status: rejected', 400);
    });

    it('should safely handle post-commit WebSocket failure on dispatch', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = {};

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'approved',
        assignedRake: '507f1f77bcf86cd799439099',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      mockEmitFreightStatusChange.mockImplementationOnce(() => {
        throw new Error('SIMULATED_WS_DISPATCH_FAILURE');
      });

      await dispatchFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('in-transit');
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Dispatched successfully'
      );
    });
  });

  describe('deliverFreight (IP-25)', () => {
    it('should deliver in-transit freight request and release assigned rolling stock at destination', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = { location: 'HWH-TERMINAL', operatorNotes: 'Delivered in good condition' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'in-transit',
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'HWH',
        assignedWagons: ['507f1f77bcf86cd799439022'],
        assignedRake: '507f1f77bcf86cd799439099',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('delivered');
      expect(existingRequest.operatorNotes).toBe('Delivered in good condition');
      expect(existingRequest.trackingEvents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: 'Consignment delivered to destination',
            location: 'HWH-TERMINAL',
          }),
        ])
      );
      expect(mockWagon.updateMany).toHaveBeenCalledWith(
        {
          _id: { $in: existingRequest.assignedWagons },
          status: { $in: ['assigned', 'in-transit'] },
        },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: 'available',
            currentLocation: 'HWH-TERMINAL',
            currentStation: 'HWH-TERMINAL',
          }),
          $push: expect.objectContaining({
            locationHistory: expect.objectContaining({ location: 'HWH-TERMINAL' }),
          }),
        }),
        expect.any(Object)
      );
      expect(mockRake.updateOne).toHaveBeenCalledWith(
        { _id: '507f1f77bcf86cd799439099', status: { $ne: 'maintenance' } },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: 'idle',
            currentLocation: 'HWH-TERMINAL',
          }),
        }),
        expect.any(Object)
      );
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'DELIVER',
            resource: 'FreightRequest',
            resourceId: '507f1f77bcf86cd799439011',
            before: { status: 'in-transit' },
            after: expect.objectContaining({ status: 'delivered', location: 'HWH-TERMINAL' }),
          }),
        ]),
        expect.any(Object)
      );
      expect(mockEmitFreightStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({
          freightRequestId: '507f1f77bcf86cd799439011',
          oldStatus: 'in-transit',
          newStatus: 'delivered',
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Delivered successfully'
      );
    });

    it('should return 404 for non-existent freight request on deliver', async () => {
      mockReq.params = { id: 'non-existent-id' };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      } as any);

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Not found', 404);
    });

    it('should return 400 when delivering from pending status', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'pending',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot deliver status: pending', 400);
    });

    it('should return 400 when delivering from approved status without prior dispatch', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'approved',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot deliver status: approved', 400);
    });

    it('should return 400 when delivering from already delivered status (terminal)', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'delivered',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot deliver status: delivered', 400);
    });

    it('should return 400 when delivering from rejected status (terminal)', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'rejected',
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Cannot deliver status: rejected', 400);
    });

    it('should safely handle post-commit WebSocket failure on deliver', async () => {
      mockReq.params = { id: '507f1f77bcf86cd799439011' };
      mockReq.body = {};

      const existingRequest = {
        _id: '507f1f77bcf86cd799439011',
        status: 'in-transit',
        trackingEvents: [],
        save: jest.fn().mockResolvedValue({}),
      };

      mockFreightRequest.findById.mockReturnValue({
        session: jest.fn().mockResolvedValue(existingRequest),
      } as any);

      mockEmitFreightStatusChange.mockImplementationOnce(() => {
        throw new Error('SIMULATED_WS_DELIVER_FAILURE');
      });

      await deliverFreight(mockReq as Request, mockRes as Response, mockNext);

      expect(existingRequest.status).toBe('delivered');
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ freight: existingRequest }),
        'Delivered successfully'
      );
    });
  });

  describe('deleteFreight (IP-25)', () => {
    it('should return 405 Method Not Allowed and preserve operational consignment history', async () => {
      await deleteFreight(mockReq as Request, mockRes as Response);

      expect(mockRes.setHeader).toHaveBeenCalledWith('Allow', 'GET, POST, PUT');
      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Freight bookings cannot be deleted to preserve regulatory operational history.',
        405
      );
    });
  });

  describe('updateFreightStatusDirect (IP-25)', () => {
    it('should block arbitrary client status modifications with HTTP 400', async () => {
      await updateFreightStatusDirect(mockReq as Request, mockRes as Response);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Direct modification of freight status is prohibited. Use dedicated lifecycle endpoints: /approve, /reject, /request-info, /offer, /defer, /dispatch, or /deliver.',
        400
      );
    });
  });

  describe('estimateFreightCost (IP-17)', () => {
    it('should return 200 and calculate tariff estimate for valid parameters', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'Steel Coils',
        sourceStation: 'Bhubaneswar',
        destinationStation: 'Bengaluru',
        quantity: 3500,
        unit: 'tonnes',
        distanceKm: 1520,
      };

      await estimateFreightCost(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          totalEstimatedCost: expect.any(Number),
          currency: 'INR',
          isEstimate: true,
          rateSource: 'AFIS-CONFIGURABLE-ESTIMATE-TABLE',
          rateVersion: '2026.1-demo',
          commodityClass: 'Class 150',
          chargeableQuantityTonnes: 3500,
        }),
        'Freight tariff estimate calculated successfully',
        200
      );
    });

    it('should return 400 when validation errors are present', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => false,
        array: () => [{ msg: 'quantity is required' }],
      } as any);

      await estimateFreightCost(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Validation failed',
        400,
        expect.any(Array)
      );
    });

    it('should return 400 when quantity is zero or negative', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        quantity: -50,
      };

      await estimateFreightCost(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Quantity must be a positive number.',
        400
      );
    });

    it('should return 400 when source and destination stations are identical', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NDLS',
        destinationStation: 'NDLS',
        quantity: 100,
      };

      await estimateFreightCost(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Source and destination stations cannot be the same.',
        400
      );
    });

    it('should return 422 when reliable distance cannot be determined and allowDemoFallback is false', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NONEXISTENT_HUB_1',
        destinationStation: 'NONEXISTENT_HUB_2',
        quantity: 100,
        allowDemoFallback: false,
      };

      await estimateFreightCost(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('Verifiable railway distance could not be determined'),
        422
      );
    });

    it('should return 200 with disclosed demo fallback when allowDemoFallback is explicitly enabled', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        commodityType: 'coal',
        sourceStation: 'NONEXISTENT_HUB_1',
        destinationStation: 'NONEXISTENT_HUB_2',
        quantity: 100,
        allowDemoFallback: true,
      };

      await estimateFreightCost(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          isEstimatedFallback: true,
          fallbackDisclosure: expect.stringContaining('DEMO FALLBACK'),
          distanceSource: 'default-fallback',
          totalEstimatedCost: expect.any(Number),
        }),
        'Freight tariff estimate calculated successfully',
        200
      );
    });
  });
});
