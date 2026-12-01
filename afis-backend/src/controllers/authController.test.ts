/**
 * Unit tests for authController
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import {
  register,
  login,
  refreshToken,
  logout,
  getMe,
  verifyEmail,
  resendVerification,
  getCompanyProfile,
  updateCompanyProfile,
  getPendingCompanyVerifications,
  verifyCompany,
  rejectCompany,
} from './authController';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import AuditLog from '../models/AuditLog';
import * as tokenRevocationService from '../services/tokenRevocationService';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { generateToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt';
import emailService from '../services/emailService';

jest.mock('../models/User');
jest.mock('../models/RefreshToken');
jest.mock('../models/AuditLog');
jest.mock('../services/tokenRevocationService');
jest.mock('../services/emailService', () => ({
  sendVerificationEmail: jest.fn().mockResolvedValue({ messageId: 'msg-123', success: true, provider: 'stub' }),
  getInstance: jest.fn().mockReturnValue({
    sendVerificationEmail: jest.fn().mockResolvedValue({ messageId: 'msg-123', success: true, provider: 'stub' }),
  }),
}));
jest.mock('../utils/jwt');
jest.mock('../utils/apiResponse');
jest.mock('express-validator', () => ({
  validationResult: jest.fn(),
}));

const mockUser = User as jest.Mocked<typeof User>;
const mockRefreshToken = RefreshToken as jest.Mocked<typeof RefreshToken>;
const mockAuditLog = AuditLog as jest.Mocked<typeof AuditLog>;
const mockSendSuccess = sendSuccess as jest.MockedFunction<typeof sendSuccess>;
const mockSendError = sendError as jest.MockedFunction<typeof sendError>;
const mockGenerateToken = generateToken as jest.MockedFunction<typeof generateToken>;
const mockGenerateRefreshToken = generateRefreshToken as jest.MockedFunction<typeof generateRefreshToken>;
const mockVerifyRefreshToken = verifyRefreshToken as jest.MockedFunction<typeof verifyRefreshToken>;

import { validationResult } from 'express-validator';
const mockValidationResult = validationResult as jest.MockedFunction<typeof validationResult>;

describe('authController', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();

    mockAuditLog.create = jest.fn().mockResolvedValue({} as any);
    mockRefreshToken.create = jest.fn().mockResolvedValue({} as any);
    mockRefreshToken.findOneAndUpdate = jest.fn().mockResolvedValue({
      userId: '507f1f77bcf86cd799439011',
      family: 'test-family-123',
      expiresAt: new Date(Date.now() + 86400000),
    } as any);
    mockRefreshToken.findOne = jest.fn().mockResolvedValue(null);
    mockRefreshToken.updateOne = jest.fn().mockResolvedValue({} as any);
    mockRefreshToken.updateMany = jest.fn().mockResolvedValue({} as any);
    mockRefreshToken.deleteOne = jest.fn().mockResolvedValue({} as any);
    mockRefreshToken.deleteMany = jest.fn().mockResolvedValue({} as any);
    (mockUser as any).findOneAndUpdate = jest.fn();
    (mockUser as any).findById = jest.fn();
    (mockUser as any).find = jest.fn();
    (mockUser as any).countDocuments = jest.fn();
    (mockUser as any).findOne = jest.fn();

    mockReq = {
      body: {},
      params: {},
      query: {},
      headers: {},
      cookies: {},
      ip: '127.0.0.1',
      user: { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' },
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
      cookie: jest.fn().mockReturnThis(),
      clearCookie: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
      redirect: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();

    mockSendSuccess.mockImplementation((res: any, data: any, message: string, statusCode?: number) => {
      return res.status(statusCode || 200).json({ success: true, message, data });
    });
    mockSendError.mockImplementation((res: any, message: string, statusCode: number, errors?: any) => {
      return res.status(statusCode).json({ success: false, message, errors });
    });
  });

  describe('register', () => {
    it('should register a new user successfully', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Test User',
        email: 'test@example.com',
        password: 'password123',
        role: 'industry',
        companyName: 'Test Freight Co',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
      };

      mockUser.findOne.mockResolvedValue(null);
      mockUser.create.mockResolvedValue(mockUserInstance as any);
      mockGenerateToken.mockReturnValue('mock-access-token');
      mockGenerateRefreshToken.mockReturnValue('mock-refresh-token');

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockUser.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Test User',
          email: 'test@example.com',
          password: 'password123',
          role: 'industry',
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          user: expect.objectContaining({
            id: '507f1f77bcf86cd799439011',
            name: 'Test User',
            email: 'test@example.com',
            role: 'industry',
            isEmailVerified: false,
          }),
        }),
        expect.stringContaining('Registration successful'),
        201
      );
    });

    it('should return 400 if email already registered', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Test User',
        email: 'test@example.com',
        password: 'password123',
        role: 'industry',
      };

      mockUser.findOne.mockResolvedValue({ _id: 'existing-id', email: 'test@example.com' } as any);

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Email already registered.', 400);
      expect(mockUser.create).not.toHaveBeenCalled();
    });

    it('should return 400 for validation errors', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => false,
        array: () => [{ msg: 'Invalid email' }],
      } as any);

      mockReq.body = { name: 'T', email: 'invalid-email', password: '123' };

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Validation failed', 400, expect.any(Array));
    });

    it('should always enforce industry role for public registration', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Test User',
        email: 'test@example.com',
        password: 'password123',
        companyName: 'Role Test Co',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
      };

      mockUser.findOne.mockResolvedValue(null);
      mockUser.create.mockResolvedValue(mockUserInstance as any);
      mockGenerateToken.mockReturnValue('mock-access-token');
      mockGenerateRefreshToken.mockReturnValue('mock-refresh-token');

      await register(mockReq as Request, mockRes as Response, mockNext);

      // Server enforces 'industry' role
      expect(mockUser.create).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'industry' })
      );
    });

    it('should generate a permanent unique customerId for industry registration (IP-06)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Steel Customer',
        email: 'steel@industry.com',
        password: 'password123',
        companyName: 'Steel Customer Co',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439099',
        customerId: 'AFIS-CUST-A1B2C3D4E5',
        name: 'Steel Customer',
        email: 'steel@industry.com',
        role: 'industry',
        isEmailVerified: false,
      };

      mockUser.findOne.mockResolvedValue(null);
      mockUser.create.mockResolvedValue(mockUserInstance as any);

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockUser.create).toHaveBeenCalledWith(
        expect.objectContaining({
          role: 'industry',
          customerId: expect.stringMatching(/^AFIS-CUST-[0-9A-F]{10}$/),
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          user: expect.objectContaining({
            customerId: 'AFIS-CUST-A1B2C3D4E5',
          }),
        }),
        expect.any(String),
        201
      );
    });

    it('should retry and generate a fresh customerId upon duplicate key collision (IP-06)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Collision User',
        email: 'collision@industry.com',
        password: 'password123',
        companyName: 'Collision Co',
      };

      const collisionError: any = new Error('Duplicate key');
      collisionError.code = 11000;
      collisionError.keyPattern = { customerId: 1 };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439088',
        customerId: 'AFIS-CUST-E5D4C3B2A1',
        name: 'Collision User',
        email: 'collision@industry.com',
        role: 'industry',
        isEmailVerified: false,
      };

      mockUser.findOne.mockResolvedValue(null);
      mockUser.create
        .mockRejectedValueOnce(collisionError)
        .mockResolvedValueOnce(mockUserInstance as any);

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockUser.create).toHaveBeenCalledTimes(2);
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          user: expect.objectContaining({
            customerId: 'AFIS-CUST-E5D4C3B2A1',
          }),
        }),
        expect.any(String),
        201
      );
    });

    it('should return 409 if company name is already registered (IP-01)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'New Officer',
        email: 'officer@tatasteel.com',
        password: 'password123',
        company: 'Tata Steel Limited',
      };

      mockUser.findOne.mockImplementation(((query: any) => {
        if (query.email) return Promise.resolve(null);
        if (query.normalizedCompanyName === 'tata steel') {
          return Promise.resolve({
            _id: 'existing-corp-user',
            company: 'Tata Steel Ltd',
            normalizedCompanyName: 'tata steel',
          } as any);
        }
        return Promise.resolve(null);
      }) as any);

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('already registered in the AFIS network'),
        409
      );
      expect(mockUser.create).not.toHaveBeenCalled();
    });

    it('should return 409 if business registration number is already registered (IP-01)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'New Officer',
        email: 'officer@newcorp.com',
        password: 'password123',
        company: 'New Corp',
        cin: 'L27100MH1907PLC002604',
      };

      mockUser.findOne.mockImplementation(((query: any) => {
        if (query.email) return Promise.resolve(null);
        if (query.businessRegistrationNumber === 'L27100MH1907PLC002604') {
          return Promise.resolve({ _id: 'existing-cin-user' } as any);
        }
        return Promise.resolve(null);
      }) as any);

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('already registered'),
        409
      );
      expect(mockUser.create).not.toHaveBeenCalled();
    });

    it('should handle concurrent duplicate key error on normalizedCompanyName with HTTP 409 (IP-01)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Race User',
        email: 'race@example.com',
        password: 'password123',
        company: 'Concurrent Steel Ltd',
      };

      mockUser.findOne.mockResolvedValue(null);
      const dupError: any = new Error('E11000 duplicate key error collection: afis.users index: normalizedCompanyName_1');
      dupError.code = 11000;
      dupError.keyPattern = { normalizedCompanyName: 1 };
      mockUser.create.mockRejectedValue(dupError);

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('already registered in the AFIS network'),
        409
      );
    });

    it('should call next with error for internal server error', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        name: 'Test User',
        email: 'test@example.com',
        password: 'password123',
        companyName: 'Role Test Co',
      };

      mockUser.findOne.mockRejectedValue(new Error('Database error'));

      await register(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('login', () => {
    it('should login successfully with valid credentials', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'test@example.com',
        password: 'password123',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
        comparePassword: jest.fn().mockResolvedValue(true),
        lastLoginAt: undefined,
        save: jest.fn().mockResolvedValue(true),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserInstance),
      } as any);
      mockGenerateToken.mockReturnValue('mock-access-token');
      mockGenerateRefreshToken.mockReturnValue('mock-refresh-token');

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          accessToken: 'mock-access-token',
          refreshToken: 'mock-refresh-token',
          user: expect.objectContaining({
            id: '507f1f77bcf86cd799439011',
            name: 'Test User',
            email: 'test@example.com',
            role: 'industry',
          }),
        }),
        'Login successful'
      );
    });

    it('should return 401 for invalid email', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'nonexistent@example.com',
        password: 'password123',
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(null),
      } as any);

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Invalid email or password.', 401);
    });

    it('should return 401 for invalid password', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'test@example.com',
        password: 'wrongpassword',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
        comparePassword: jest.fn().mockResolvedValue(false),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserInstance),
      } as any);

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Invalid email or password.', 401);
    });

    it('should return 403 for deactivated account', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'test@example.com',
        password: 'password123',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        isActive: false,
        comparePassword: jest.fn().mockResolvedValue(true),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserInstance),
      } as any);

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Account is deactivated.', 403, { code: 'ACCOUNT_DEACTIVATED' });
    });

    it('should return 403 for unverified account', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'unverified@example.com',
        password: 'password123',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Unverified User',
        email: 'unverified@example.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: false,
        comparePassword: jest.fn().mockResolvedValue(true),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserInstance),
      } as any);

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Email verification required. Please verify your email before logging in.',
        403,
        { code: 'EMAIL_VERIFICATION_REQUIRED' }
      );
    });

    it('should return 400 for validation errors', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => false,
        array: () => [{ msg: 'Invalid email' }],
      } as any);

      mockReq.body = { email: 'invalid-email', password: '' };

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Validation failed', 400, expect.any(Array));
    });

    it('should include customerId in user object on successful login (IP-06)', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'customer@industry.com',
        password: 'password123',
      };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        customerId: 'AFIS-CUST-1A2B3C4D5E',
        name: 'Test Customer',
        email: 'customer@industry.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
        comparePassword: jest.fn().mockResolvedValue(true),
        save: jest.fn().mockResolvedValue(true),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserInstance),
      } as any);
      mockGenerateToken.mockReturnValue('mock-access-token');
      mockGenerateRefreshToken.mockReturnValue('mock-refresh-token');

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          user: expect.objectContaining({
            customerId: 'AFIS-CUST-1A2B3C4D5E',
          }),
        }),
        'Login successful'
      );
    });

    it('should call next with error for internal server error', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => true,
        array: () => [],
      } as any);

      mockReq.body = {
        email: 'test@example.com',
        password: 'password123',
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockRejectedValue(new Error('Database error')),
      } as any);

      await login(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('refreshToken', () => {
    it('should refresh token successfully', async () => {
      mockReq.body = { refreshToken: 'valid-refresh-token' };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      };

      mockVerifyRefreshToken.mockReturnValue({ id: '507f1f77bcf86cd799439011', type: 'refresh' });
      mockUser.findById.mockResolvedValue(mockUserInstance as any);
      mockGenerateToken.mockReturnValue('new-access-token');
      mockGenerateRefreshToken.mockReturnValue('new-refresh-token');

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          accessToken: 'new-access-token',
          refreshToken: 'new-refresh-token',
        }),
        'Token refreshed'
      );
    });

    it('should return 403 and revoke token family for unverified user on refresh', async () => {
      mockReq.body = { refreshToken: 'valid-refresh-token' };

      const unverifiedUser = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Unverified User',
        email: 'test@example.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: false,
      };

      mockVerifyRefreshToken.mockReturnValue({ id: '507f1f77bcf86cd799439011', type: 'refresh' });
      mockUser.findById.mockResolvedValue(unverifiedUser as any);

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRefreshToken.updateMany).toHaveBeenCalledWith(
        { userId: unverifiedUser._id, family: 'test-family-123' },
        expect.objectContaining({ $set: { revokedAt: expect.any(Date) } })
      );
      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Email verification required. Please verify your email before logging in.',
        403,
        { code: 'EMAIL_VERIFICATION_REQUIRED' }
      );
    });

    it('should return 400 if refresh token not provided', async () => {
      mockReq.body = {};

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Refresh token required', 400);
    });

    it('should refresh token successfully when token is supplied via cookie', async () => {
      mockReq.body = {};
      (mockReq as any).cookies = { refreshToken: 'cookie-refresh-token' };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Cookie User',
        email: 'cookie@example.com',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      };

      mockVerifyRefreshToken.mockReturnValue({ id: '507f1f77bcf86cd799439011', type: 'refresh' });
      mockUser.findById.mockResolvedValue(mockUserInstance as any);
      mockGenerateToken.mockReturnValue('new-cookie-access-token');
      mockGenerateRefreshToken.mockReturnValue('new-cookie-refresh-token');

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          accessToken: 'new-cookie-access-token',
          refreshToken: 'new-cookie-refresh-token',
        }),
        'Token refreshed'
      );
    });

    it('should return 401 for invalid refresh token', async () => {
      mockReq.body = { refreshToken: 'invalid-token' };

      mockVerifyRefreshToken.mockImplementation(() => {
        throw new Error('Invalid token');
      });

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Invalid or expired refresh token', 401);
    });

    it('should return 401 if user not found', async () => {
      mockReq.body = { refreshToken: 'valid-refresh-token' };

      mockVerifyRefreshToken.mockReturnValue({ id: 'nonexistent-id', type: 'refresh' });
      mockUser.findById.mockResolvedValue(null);

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'User not found or inactive', 401);
    });

    it('should return 401 if user is inactive', async () => {
      mockReq.body = { refreshToken: 'valid-refresh-token' };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        isActive: false,
      };

      mockVerifyRefreshToken.mockReturnValue({ id: '507f1f77bcf86cd799439011', type: 'refresh' });
      mockUser.findById.mockResolvedValue(mockUserInstance as any);

      await refreshToken(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Account is deactivated.',
        403,
        { code: 'ACCOUNT_DEACTIVATED' }
      );
    });
  });

  describe('logout', () => {
    it('should logout successfully', async () => {
      mockReq.body = { refreshToken: 'some-refresh-token' };
      mockReq.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' };

      await logout(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(mockRes, {}, 'Logged out successfully');
    });

    it('should call next with error for internal server error', async () => {
      mockReq.body = { refreshToken: 'some-refresh-token' };
      mockReq.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' };

      // Force an error by making sendSuccess throw
      mockSendSuccess.mockImplementationOnce(() => { throw new Error('Error'); });

      await logout(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('getMe', () => {
    it('should return current user profile', async () => {
      mockReq.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Test User',
        email: 'test@example.com',
        role: 'industry',
        company: 'Test Company',
        isActive: true,
      };

      mockUser.findById.mockResolvedValue(mockUserInstance as any);

      await getMe(mockReq as Request, mockRes as Response, mockNext);

      expect(mockUser.findById).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          user: expect.objectContaining({
            id: '507f1f77bcf86cd799439011',
            name: 'Test User',
            email: 'test@example.com',
            role: 'industry',
            company: 'Test Company',
            isActive: true,
          }),
        })
      );
    });

    it('should return customerId in user profile response (IP-06)', async () => {
      mockReq.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' };

      const mockUserInstance = {
        _id: '507f1f77bcf86cd799439011',
        customerId: 'AFIS-CUST-9988776655',
        name: 'Profile User',
        email: 'test@example.com',
        role: 'industry',
        company: 'Profile Company',
        isActive: true,
        isEmailVerified: true,
      };

      mockUser.findById.mockResolvedValue(mockUserInstance as any);

      await getMe(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          user: expect.objectContaining({
            customerId: 'AFIS-CUST-9988776655',
          }),
        })
      );
    });

    it('should return 404 if user not found', async () => {
      mockReq.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' };

      mockUser.findById.mockResolvedValue(null);

      await getMe(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'User not found', 404);
    });

    it('should call next with error for internal server error', async () => {
      mockReq.user = { id: '507f1f77bcf86cd799439011', email: 'test@example.com', role: 'industry' };

      mockUser.findById.mockRejectedValue(new Error('Database error'));

      await getMe(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('verifyEmail', () => {
    it('should return 400 for malformed token format', async () => {
      mockReq.query = { token: 'invalid-non-hex' };

      await verifyEmail(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Invalid verification token format.', 400);
      expect(mockUser.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should return 400 for short or non-64 hex token', async () => {
      mockReq.query = { token: '1234567890abcdef' };

      await verifyEmail(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Invalid verification token format.', 400);
      expect(mockUser.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should return 400 if token is invalid or expired', async () => {
      const validHexToken = 'a'.repeat(64);
      mockReq.query = { token: validHexToken };
      mockUser.findOneAndUpdate.mockResolvedValue(null);

      await verifyEmail(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Verification link is invalid or has expired.', 400);
    });

    it('should successfully verify email and redirect on GET request', async () => {
      const validHexToken = 'b'.repeat(64);
      mockReq.query = { token: validHexToken };
      mockReq.method = 'GET';
      const verifiedUser = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Verified User',
        email: 'verified@example.com',
        role: 'industry',
        isEmailVerified: true,
      };
      mockUser.findOneAndUpdate.mockResolvedValue(verifiedUser as any);

      await verifyEmail(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      expect(mockRes.setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
      expect(mockRes.redirect).toHaveBeenCalledWith(302, expect.stringContaining('/login?verified=true'));
    });

    it('should successfully verify email and return JSON on POST request', async () => {
      const validHexToken = 'c'.repeat(64);
      mockReq.body = { token: validHexToken };
      mockReq.method = 'POST';
      const verifiedUser = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Verified User',
        email: 'verified@example.com',
        role: 'industry',
        isEmailVerified: true,
      };
      mockUser.findOneAndUpdate.mockResolvedValue(verifiedUser as any);

      await verifyEmail(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({ verified: true }),
        'Email verified successfully. You may now sign in.'
      );
    });

    it('should handle audit failure gracefully with dead-letter fallback', async () => {
      const validHexToken = 'd'.repeat(64);
      mockReq.query = { token: validHexToken };
      mockReq.method = 'GET';
      const verifiedUser = {
        _id: '507f1f77bcf86cd799439011',
        name: 'Verified User',
        email: 'verified@example.com',
        role: 'industry',
        isEmailVerified: true,
      };
      mockUser.findOneAndUpdate.mockResolvedValue(verifiedUser as any);
      mockAuditLog.create.mockRejectedValueOnce(new Error('Audit DB write error'));

      await verifyEmail(mockReq as Request, mockRes as Response, mockNext);

      // User verification still commits and redirects cleanly
      expect(mockRes.redirect).toHaveBeenCalledWith(302, expect.stringContaining('/login?verified=true'));
    });
  });

  describe('resendVerification', () => {
    it('should return 400 if email is missing', async () => {
      mockReq.body = {};

      await resendVerification(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Email is required', 400);
    });

    it('should return 200 with generic message for non-existent email (anti-enumeration)', async () => {
      mockReq.body = { email: 'nonexistent-resend@example.com' };
      mockUser.findOne.mockResolvedValue(null);

      await resendVerification(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        null,
        'If an unverified account exists for this email address, a verification link has been sent.'
      );
    });

    it('should return 200 with generic message for already verified email (anti-enumeration)', async () => {
      mockReq.body = { email: 'already-verified@example.com' };
      mockUser.findOne.mockResolvedValue({
        _id: '507f1f77bcf86cd799439011',
        email: 'already-verified@example.com',
        isEmailVerified: true,
      } as any);

      await resendVerification(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        null,
        'If an unverified account exists for this email address, a verification link has been sent.'
      );
    });

    it('should generate fresh token, save, and send email for unverified user', async () => {
      mockReq.body = { email: 'fresh-unverified@example.com' };
      const unverifiedUser = {
        _id: '507f1f77bcf86cd799439011',
        email: 'fresh-unverified@example.com',
        role: 'industry',
        isEmailVerified: false,
        save: jest.fn().mockResolvedValue(true),
      };
      mockUser.findOne.mockResolvedValue(unverifiedUser as any);

      await resendVerification(mockReq as Request, mockRes as Response, mockNext);

      expect(unverifiedUser.save).toHaveBeenCalled();
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        null,
        'If an unverified account exists for this email address, a verification link has been sent.'
      );
    });
  });

  describe('getCompanyProfile (IP-01)', () => {
    it('should return company profile and verification status for authenticated user', async () => {
      const userDoc = {
        _id: '507f1f77bcf86cd799439011',
        customerId: 'AFIS-CUST-1122334455',
        company: 'Tata Steel Ltd',
        normalizedCompanyName: 'tata steel',
        businessRegistrationNumber: 'L27100MH1907PLC002604',
        taxIdentifier: '27AAACT2727Q1ZW',
        companyVerificationStatus: 'verified',
        companyVerifiedAt: new Date('2026-03-01T10:00:00Z'),
        companyVerifiedBy: 'operator-123',
        companyRejectionReason: undefined,
        companyVerificationNotes: 'MCA registry verified',
      };
      mockUser.findById.mockResolvedValue(userDoc as any);

      await getCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          customerId: 'AFIS-CUST-1122334455',
          company: 'Tata Steel Ltd',
          companyVerificationStatus: 'verified',
          businessRegistrationNumber: 'L27100MH1907PLC002604',
          taxIdentifier: '27AAACT2727Q1ZW',
        }),
        'Company profile retrieved successfully'
      );
    });

    it('should return 404 if user not found', async () => {
      mockUser.findById.mockResolvedValue(null);

      await getCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'User not found', 404);
    });
  });

  describe('updateCompanyProfile (IP-01)', () => {
    it('should update company details and transition status to pending for review', async () => {
      mockValidationResult.mockReturnValue({ isEmpty: () => true, array: () => [] } as any);

      const userDoc = {
        _id: '507f1f77bcf86cd799439011',
        role: 'industry',
        customerId: 'AFIS-CUST-1122334455',
        company: 'Old Name Ltd',
        companyVerificationStatus: 'unverified',
        save: jest.fn().mockResolvedValue(true),
      };
      mockUser.findById.mockResolvedValue(userDoc as any);
      mockUser.findOne.mockResolvedValue(null);

      mockReq.body = {
        company: 'Tata Steel Ltd',
        cin: 'L27100MH1907PLC002604',
        gstin: '27AAACT2727Q1ZW',
      };

      await updateCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(userDoc.company).toBe('Tata Steel Ltd');
      expect((userDoc as any).normalizedCompanyName).toBe('tata steel');
      expect((userDoc as any).businessRegistrationNumber).toBe('L27100MH1907PLC002604');
      expect((userDoc as any).taxIdentifier).toBe('27AAACT2727Q1ZW');
      expect(userDoc.companyVerificationStatus).toBe('pending');
      expect(userDoc.save).toHaveBeenCalled();
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          resource: 'CompanyProfile',
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          company: 'Tata Steel Ltd',
          companyVerificationStatus: 'pending',
        }),
        expect.stringContaining('submitted for verification')
      );
    });

    it('should return 409 if company is already registered by another user', async () => {
      mockValidationResult.mockReturnValue({ isEmpty: () => true, array: () => [] } as any);

      const userDoc = {
        _id: '507f1f77bcf86cd799439011',
        role: 'industry',
      };
      mockUser.findById.mockResolvedValue(userDoc as any);
      mockUser.findOne.mockResolvedValue({ _id: 'other-user-id', company: 'Tata Steel' } as any);

      mockReq.body = { company: 'Tata Steel Limited' };

      await updateCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('already registered by another organization'),
        409
      );
    });

    it('should return 409 if business registration number is already registered by another user', async () => {
      mockValidationResult.mockReturnValue({ isEmpty: () => true, array: () => [] } as any);

      const userDoc = {
        _id: '507f1f77bcf86cd799439011',
        role: 'industry',
      };
      mockUser.findById.mockResolvedValue(userDoc as any);
      mockUser.findOne.mockImplementation(((query: any) => {
        if (query.businessRegistrationNumber) {
          return Promise.resolve({ _id: 'other-cin-user' } as any);
        }
        return Promise.resolve(null);
      }) as any);

      mockReq.body = {
        company: 'Unique Company',
        cin: 'L27100MH1907PLC002604',
      };

      await updateCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('already registered'),
        409
      );
    });

    it('should return 403 if non-industry user attempts to update company profile', async () => {
      mockValidationResult.mockReturnValue({ isEmpty: () => true, array: () => [] } as any);

      const operatorDoc = {
        _id: '507f1f77bcf86cd799439099',
        role: 'operator',
      };
      mockUser.findById.mockResolvedValue(operatorDoc as any);

      mockReq.body = { company: 'Rail Ops Corp' };

      await updateCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Company profiles are only applicable to industry customer accounts.',
        403
      );
    });

    it('should return 400 for validation errors', async () => {
      mockValidationResult.mockReturnValue({
        isEmpty: () => false,
        array: () => [{ msg: 'Company name too short' }],
      } as any);

      await updateCompanyProfile(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'Validation failed', 400, expect.any(Array));
    });
  });

  describe('getPendingCompanyVerifications (IP-01)', () => {
    it('should return paginated pending verifications for operators', async () => {
      const pendingUsers = [
        {
          _id: 'user-1',
          name: 'Priya Sharma',
          email: 'priya@sail.com',
          company: 'SAIL',
          normalizedCompanyName: 'sail',
          companyVerificationStatus: 'pending',
        },
      ];

      const chainMock: any = {
        select: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(pendingUsers),
      };
      mockUser.find.mockReturnValue(chainMock);
      mockUser.countDocuments.mockResolvedValue(1 as any);

      mockReq.query = { page: '1', limit: '10' };

      await getPendingCompanyVerifications(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          items: pendingUsers,
          pagination: expect.objectContaining({ total: 1, page: 1, limit: 10 }),
        }),
        'Pending company verifications retrieved successfully'
      );
    });
  });

  describe('verifyCompany (IP-01)', () => {
    it('should approve pending company verification, stamp details, and audit decision', async () => {
      const targetUser = {
        _id: 'target-user-123',
        role: 'industry',
        customerId: 'AFIS-CUST-8899AABBCC',
        company: 'UltraTech Cement Ltd',
        companyVerificationStatus: 'pending',
        save: jest.fn().mockResolvedValue(true),
      };
      mockUser.findById.mockResolvedValue(targetUser as any);
      mockReq.params = { id: 'target-user-123' };
      mockReq.user = { id: 'operator-admin-id', email: 'operator@afis.com', role: 'operator' };
      mockReq.body = { notes: 'Verified against MCA Corporate Master Data' };

      await verifyCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(targetUser.companyVerificationStatus).toBe('verified');
      expect((targetUser as any).companyVerifiedBy).toBe('operator-admin-id');
      expect((targetUser as any).companyVerifiedAt).toBeInstanceOf(Date);
      expect((targetUser as any).companyVerificationNotes).toBe('Verified against MCA Corporate Master Data');
      expect(targetUser.save).toHaveBeenCalled();
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'APPROVE',
          resource: 'CompanyProfile',
          resourceId: 'target-user-123',
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          companyVerificationStatus: 'verified',
        }),
        expect.stringContaining('verified successfully')
      );
    });

    it('should reject verification approval if company status is not pending', async () => {
      const targetUser = {
        _id: 'target-user-123',
        role: 'industry',
        company: 'Already Done Corp',
        companyVerificationStatus: 'unverified',
        save: jest.fn(),
      };
      mockUser.findById.mockResolvedValue(targetUser as any);
      mockReq.params = { id: 'target-user-123' };

      await verifyCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('Only pending verifications can be approved'),
        400
      );
      expect(targetUser.save).not.toHaveBeenCalled();
    });

    it('should return 404 if target user not found', async () => {
      mockUser.findById.mockResolvedValue(null);
      mockReq.params = { id: 'non-existent' };

      await verifyCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(mockRes, 'User not found', 404);
    });

    it('should return 400 if target user is not industry', async () => {
      mockUser.findById.mockResolvedValue({ _id: 'op-1', role: 'operator' } as any);
      mockReq.params = { id: 'op-1' };

      await verifyCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'Verification is only applicable to industry customer accounts.',
        400
      );
    });
  });

  describe('rejectCompany (IP-01)', () => {
    it('should reject company verification with reason and audit decision', async () => {
      const targetUser = {
        _id: 'target-user-456',
        role: 'industry',
        customerId: 'AFIS-CUST-9900AABBCC',
        company: 'Suspect Steel Ltd',
        companyVerificationStatus: 'pending',
        save: jest.fn().mockResolvedValue(true),
      };
      mockUser.findById.mockResolvedValue(targetUser as any);
      mockReq.params = { id: 'target-user-456' };
      mockReq.user = { id: 'operator-admin-id', email: 'operator@afis.com', role: 'operator' };
      mockReq.body = { rejectionReason: 'CIN does not match Ministry of Corporate Affairs records.' };

      await rejectCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(targetUser.companyVerificationStatus).toBe('rejected');
      expect((targetUser as any).companyRejectionReason).toBe('CIN does not match Ministry of Corporate Affairs records.');
      expect((targetUser as any).companyVerifiedAt).toBeUndefined();
      expect(targetUser.save).toHaveBeenCalled();
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'REJECT',
          resource: 'CompanyProfile',
          resourceId: 'target-user-456',
        })
      );
      expect(mockSendSuccess).toHaveBeenCalledWith(
        mockRes,
        expect.objectContaining({
          companyVerificationStatus: 'rejected',
          companyRejectionReason: 'CIN does not match Ministry of Corporate Affairs records.',
        }),
        expect.stringContaining('verification rejected')
      );
    });

    it('should reject rejection request if reason is missing or shorter than 5 chars', async () => {
      mockReq.params = { id: 'target-user-456' };
      mockReq.body = { rejectionReason: 'bad' };

      await rejectCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        'A detailed rejection reason is required (minimum 5 characters).',
        400
      );
    });

    it('should reject rejection request if status is not pending', async () => {
      const targetUser = {
        _id: 'target-user-456',
        role: 'industry',
        companyVerificationStatus: 'unverified',
        save: jest.fn(),
      };
      mockUser.findById.mockResolvedValue(targetUser as any);
      mockReq.params = { id: 'target-user-456' };
      mockReq.body = { rejectionReason: 'Valid reason exceeding 5 chars.' };

      await rejectCompany(mockReq as Request, mockRes as Response, mockNext);

      expect(mockSendError).toHaveBeenCalledWith(
        mockRes,
        expect.stringContaining('Only pending verifications can be rejected'),
        400
      );
      expect(targetUser.save).not.toHaveBeenCalled();
    });
  });
});