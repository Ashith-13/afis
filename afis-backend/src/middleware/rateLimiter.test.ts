/**
 * Unit tests for RateLimiter Middleware
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import { rateLimiter, createRateLimiter, getRateLimitStatus, resetRateLimit, getRateLimitRules } from './rateLimiter';

// Mock ioredis
jest.mock('ioredis', () => {
  const mockRedis = {
    on: jest.fn(),
    connect: jest.fn().mockResolvedValue(undefined),
    eval: jest.fn().mockResolvedValue([1, 10, Date.now() + 60000, 0]),
    get: jest.fn().mockResolvedValue('0'),
    ttl: jest.fn().mockResolvedValue(60),
    del: jest.fn().mockResolvedValue(1),
  };
  return jest.fn(() => mockRedis);
});

describe('RateLimiter Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();

    mockReq = {
      ip: '127.0.0.1',
      method: 'GET',
      path: '/api/test',
      headers: {},
      user: undefined,
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();
  });

  afterEach(() => {
    delete process.env.REDIS_URL;
  });

  describe('rateLimiter (default)', () => {
    it('should allow requests within limit', async () => {
      const middleware = rateLimiter();
      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
      expect(mockRes.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', expect.any(Number));
      expect(mockRes.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', expect.any(Number));
    });

    it('should block requests exceeding limit', async () => {
      // Create a fresh module to test blocking
      process.env.REDIS_URL = 'redis://localhost:6379';
      jest.resetModules();
      const mockRedisBlocking = {
        on: jest.fn(),
        connect: jest.fn().mockResolvedValue(undefined),
        eval: jest.fn().mockResolvedValue([0, 0, Date.now() + 60000, Date.now() + 900000]),
        get: jest.fn().mockResolvedValue('100'),
        ttl: jest.fn().mockResolvedValue(60),
        del: jest.fn().mockResolvedValue(1),
      };
      jest.doMock('ioredis', () => jest.fn(() => mockRedisBlocking));

      const { rateLimiter: blockingLimiter } = await import('./rateLimiter');
      const middleware = blockingLimiter();
      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(429);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Too many requests. Please try again later.',
      }));
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should skip health checks', async () => {
      mockReq.path = '/health';

      const middleware = rateLimiter();
      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should use different limits for different roles', async () => {
      mockReq.user = { _id: 'user1', role: 'industry' };

      const middleware = rateLimiter();
      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });
  });

  describe('createRateLimiter', () => {
    it('should create custom rate limiter', async () => {
      const customLimiter = createRateLimiter({
        windowMs: 60000,
        maxRequests: 10,
      });

      await customLimiter(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should respect custom max requests', async () => {
      process.env.REDIS_URL = 'redis://localhost:6379';
      jest.resetModules();
      const mockRedisBlocking = {
        on: jest.fn(),
        connect: jest.fn().mockResolvedValue(undefined),
        eval: jest.fn().mockResolvedValue([0, 0, Date.now() + 60000, 0]),
        get: jest.fn().mockResolvedValue('5'),
        ttl: jest.fn().mockResolvedValue(60),
        del: jest.fn().mockResolvedValue(1),
      };
      jest.doMock('ioredis', () => jest.fn(() => mockRedisBlocking));

      const { createRateLimiter: customLimiter } = await import('./rateLimiter');
      const limiter = customLimiter({
        windowMs: 60000,
        maxRequests: 2,
      });

      await limiter(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(429);
    });

    it('should use custom key generator', async () => {
      const customLimiter = createRateLimiter({
        windowMs: 60000,
        maxRequests: 10,
        keyGenerator: (req) => `custom:${req.user?._id || req.ip}`,
      });

      mockReq.user = { _id: 'user1', role: 'industry' };
      await customLimiter(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });
  });

  describe('getRateLimitStatus', () => {
    it('should return rate limit info for identifier', async () => {
      const result = await getRateLimitStatus('127.0.0.1', 'anonymous', 'ratelimit:default');

      expect(result).toEqual(expect.objectContaining({
        current: expect.any(Number),
        limit: expect.any(Number),
        remaining: expect.any(Number),
        resetAt: expect.any(Number),
      }));
    });
  });

  describe('resetRateLimit', () => {
    it('should reset rate limit for a key', async () => {
      const result = await resetRateLimit('test-key');
      expect(result).toBe(true);
    });
  });

  describe('getRateLimitRules', () => {
    it('should return all rate limit rules', () => {
      const rules = getRateLimitRules();
      expect(Array.isArray(rules)).toBe(true);
      expect(rules.length).toBeGreaterThan(0);
      expect(rules[0]).toHaveProperty('pathPattern');
      expect(rules[0]).toHaveProperty('limits');
    });
  });
});