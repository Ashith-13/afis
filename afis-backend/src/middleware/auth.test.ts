/**
 * Unit tests for Auth Middleware
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import {
  authenticate,
  optionalAuth,
  login,
  refreshAccessToken,
  logout,
  getSessions,
  revokeSession,
  blacklistToken,
} from './auth';
import { verifyToken, generateToken, generateRefreshToken } from '../utils/jwt';
import User from '../models/User';
import { isTokenRevoked } from '../services/tokenRevocationService';

jest.mock('../utils/jwt');
jest.mock('../models/User');
jest.mock('../services/tokenRevocationService', () => ({
  isTokenRevoked: jest.fn().mockResolvedValue(false),
  revokeToken: jest.fn().mockResolvedValue(undefined),
  RevocationServiceUnavailableError: class RevocationServiceUnavailableError extends Error {},
}));

const mockVerifyToken = verifyToken as jest.MockedFunction<typeof verifyToken>;
const mockGenerateToken = generateToken as jest.MockedFunction<typeof generateToken>;
const mockGenerateRefreshToken = generateRefreshToken as jest.MockedFunction<typeof generateRefreshToken>;
const mockUser = User as jest.Mocked<typeof User>;
const mockIsTokenRevoked = isTokenRevoked as jest.MockedFunction<typeof isTokenRevoked>;

describe('Auth Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsTokenRevoked.mockResolvedValue(false);

    mockReq = {
      headers: {},
      cookies: {},
      params: {},
      body: {},
      ip: '127.0.0.1',
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      cookie: jest.fn().mockReturnThis(),
      clearCookie: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();
  });

  describe('authenticate', () => {
    it('should authenticate valid access token', async () => {
      mockReq.headers = { authorization: 'Bearer valid-access-token' };
      mockVerifyToken.mockReturnValue({ id: 'user1', email: 'test@example.com', role: 'operator' });
      mockUser.findById.mockReturnValue({
        select: jest.fn().mockResolvedValue({
          _id: 'user1',
          email: 'test@example.com',
          role: 'operator',
          isActive: true,
          isEmailVerified: true,
        }),
      } as any);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockVerifyToken).toHaveBeenCalledWith('valid-access-token');
      expect(mockUser.findById).toHaveBeenCalledWith('user1');
      expect(mockReq.user).toEqual(expect.objectContaining({ id: 'user1', role: 'operator' }));
      expect(mockNext).toHaveBeenCalled();
    });

    it('should return 401 for missing token', async () => {
      mockReq.headers = {};

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'No token provided.',
          success: false,
        })
      );
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should return 401 for revoked token', async () => {
      mockReq.headers = { authorization: 'Bearer revoked-token' };
      mockIsTokenRevoked.mockResolvedValue(true);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Token has been revoked.',
          success: false,
        })
      );
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should return 401 for invalid token', async () => {
      mockReq.headers = { authorization: 'Bearer invalid-token' };
      mockVerifyToken.mockImplementation(() => {
        throw new Error('Invalid token');
      });

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Invalid or expired token.',
          success: false,
        })
      );
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should return 403 for inactive user', async () => {
      mockReq.headers = { authorization: 'Bearer valid-token' };
      mockVerifyToken.mockReturnValue({ id: 'user1', email: 'test@example.com', role: 'operator' });
      mockUser.findById.mockReturnValue({
        select: jest.fn().mockResolvedValue({
          _id: 'user1',
          isActive: false,
        }),
      } as any);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Account is deactivated.',
          success: false,
        })
      );
    });

    it('should return 401 for non-existent user', async () => {
      mockReq.headers = { authorization: 'Bearer valid-token' };
      mockVerifyToken.mockReturnValue({ id: 'user1', email: 'test@example.com', role: 'operator' });
      mockUser.findById.mockReturnValue({
        select: jest.fn().mockResolvedValue(null),
      } as any);

      await authenticate(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User no longer exists.',
          success: false,
        })
      );
    });
  });

  describe('optionalAuth', () => {
    it('should attach user when valid token provided', async () => {
      mockReq.headers = { authorization: 'Bearer valid-token' };
      mockVerifyToken.mockReturnValue({ id: 'user1', email: 'test@example.com', role: 'operator' });
      mockUser.findById.mockResolvedValue({
        _id: 'user1',
        email: 'test@example.com',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      } as any);

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeDefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without user when no token', async () => {
      mockReq.headers = {};

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });

    it('should continue without user when invalid token', async () => {
      mockReq.headers = { authorization: 'Bearer invalid-token' };
      mockVerifyToken.mockImplementation(() => {
        throw new Error('Invalid token');
      });

      await optionalAuth(mockReq as Request, mockRes as Response, mockNext);

      expect(mockReq.user).toBeUndefined();
      expect(mockNext).toHaveBeenCalled();
    });
  });

  describe('login and session handlers', () => {
    it('should login user and generate tokens', async () => {
      mockReq.body = { email: 'operator@railways.gov.in', password: 'password123' };

      const mockUserDoc = {
        _id: 'user123',
        email: 'operator@railways.gov.in',
        name: 'Station Master',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
        comparePassword: jest.fn().mockResolvedValue(true),
        save: jest.fn().mockResolvedValue(true),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserDoc),
      } as any);

      mockGenerateToken.mockReturnValue('new-access-token');

      await login(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(200);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: 'Login successful',
          data: expect.objectContaining({
            tokens: expect.objectContaining({
              accessToken: 'new-access-token',
            }),
          }),
        })
      );
    });

    it('should return 400 when missing email or password', async () => {
      mockReq.body = { email: 'user@test.com' };

      await login(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Email and password required.',
        })
      );
    });

    it('should return 401 when invalid password', async () => {
      mockReq.body = { email: 'user@test.com', password: 'wrong' };

      const mockUserDoc = {
        _id: 'user123',
        email: 'user@test.com',
        isActive: true,
        comparePassword: jest.fn().mockResolvedValue(false),
      };

      mockUser.findOne.mockReturnValue({
        select: jest.fn().mockResolvedValue(mockUserDoc),
      } as any);

      await login(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Invalid credentials.',
        })
      );
    });

    it('should return 400 when refreshAccessToken called with no token', async () => {
      mockReq.body = {};

      await refreshAccessToken(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Refresh token required.',
        })
      );
    });

    it('should blacklist token', () => {
      expect(() => blacklistToken('test-token')).not.toThrow();
    });
  });
});