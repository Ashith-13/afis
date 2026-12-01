import express, { Application } from 'express';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';
import * as redisConfig from '../config/redis';
import { checkRedisHealth } from '../config/redis';
import * as databaseConfig from '../config/database';
import * as systemHealth from '../utils/systemHealth';
import * as externalApiHealth from '../utils/externalApiHealth';
import * as certHealth from '../utils/certHealth';
import env from '../config/env';
import app from '../app';
import { authenticate } from '../middleware/auth';
import * as tokenRevocationService from '../services/tokenRevocationService';
import { generateToken } from '../utils/jwt';
import User from '../models/User';

describe('Fix 2: Redis Enforcement & Readiness Health Checks', () => {
  const request = supertest(app);

  beforeEach(() => {
    jest.spyOn(databaseConfig, 'checkMongoHealth').mockResolvedValue({ healthy: true, latency: 1 });
    jest.spyOn(systemHealth, 'checkDiskSpace').mockResolvedValue({
      healthy: true,
      totalGB: 500,
      freeGB: 200,
      usedPercent: 60,
      thresholdPercent: 85,
    });
    jest.spyOn(systemHealth, 'checkMemoryHealth').mockReturnValue({
      healthy: true,
      totalGB: 16,
      freeGB: 8,
      usedPercent: 50,
      heapUsedMB: 50,
      heapTotalMB: 100,
      thresholdPercent: 85,
    });
    jest.spyOn(systemHealth, 'checkCPUHealth').mockReturnValue({
      healthy: true,
      loadAverage: [1, 1, 1],
      cpus: 8,
      loadPerCPU: 0.12,
      threshold: 2.0,
    });
    jest.spyOn(externalApiHealth, 'checkExternalAPIsHealth').mockResolvedValue({
      datagov: { healthy: true },
    } as any);
    jest.spyOn(certHealth, 'checkCertificateExpiry').mockResolvedValue({
      healthy: true,
      certificates: [],
      soonestExpiryDays: 90,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('1. checkRedisHealth() Unit Checks', () => {
    it('reports healthy with single-instance fallback notice when Redis is not configured', async () => {
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(false);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(null);

      const health = await checkRedisHealth();
      expect(health.healthy).toBe(true);
      expect(health.error).toMatch(/single-instance/i);
    });

    it('reports unhealthy when Redis is configured but client is unavailable', async () => {
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(null);

      const health = await checkRedisHealth();
      expect(health.healthy).toBe(false);
      expect(health.error).toMatch(/unavailable/i);
    });

    it('reports unhealthy when Redis ping throws or times out (unreachable)', async () => {
      const mockClient = {
        ping: jest.fn().mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:6389')),
      };
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(mockClient as any);

      const health = await checkRedisHealth();
      expect(health.healthy).toBe(false);
      expect(health.error).toMatch(/ECONNREFUSED/);
    });

    it('reports healthy with latency when Redis ping succeeds', async () => {
      const mockClient = {
        ping: jest.fn().mockResolvedValue('PONG'),
      };
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(mockClient as any);

      const health = await checkRedisHealth();
      expect(health.healthy).toBe(true);
      expect(typeof health.latency).toBe('number');
      expect(health.latency).toBeGreaterThanOrEqual(0);
    });
  });

  describe('2. Application Readiness (/health/ready) vs Liveness (/health/live)', () => {
    it('liveness probe returns 200 OK regardless of Redis health', async () => {
      // Even if Redis is down
      jest.spyOn(redisConfig, 'checkRedisHealth').mockResolvedValue({
        healthy: false,
        error: 'Redis offline',
      });

      const res = await request.get('/health/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
    });

    it('returns 503 UNHEALTHY in production when Redis is unreachable', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      jest.spyOn(redisConfig, 'checkRedisHealth').mockResolvedValue({
        healthy: false,
        error: 'ECONNREFUSED: Redis cluster partitioned',
      });

      try {
        const res = await request.get('/health/ready');
        expect(res.status).toBe(503);
        expect(res.body.status).toBe('UNHEALTHY');
        expect(res.body.checks.redis.healthy).toBe(false);
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
      }
    });

    it('returns 200 HEALTHY in production when Redis and all critical systems are healthy', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      jest.spyOn(redisConfig, 'checkRedisHealth').mockResolvedValue({
        healthy: true,
        latency: 2,
      });

      try {
        const res = await request.get('/health/ready');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('HEALTHY');
        expect(res.body.checks.redis.healthy).toBe(true);
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
      }
    });
  });

  describe('3. Fail-Closed Authentication & Outage Recovery', () => {
    let testApp: Application;
    let testRequest: any;

    beforeEach(() => {
      testApp = express();
      testApp.use(express.json());
      testApp.get('/test/protected', authenticate, (req: any, res) => {
        res.json({ success: true, user: req.user });
      });
      testRequest = supertest(testApp);
    });

    it('fails closed with HTTP 503 when Redis is down, and recovers immediately when Redis is restored', async () => {
      const mockUser = {
        _id: '507f1f77bcf86cd799439011',
        email: 'operator@afis.gov.in',
        role: 'operator',
      } as any;

      const token = generateToken(mockUser);

      // Phase 1: Redis is configured but fails during query -> HTTP 503
      const failingRedis = {
        mget: jest.fn().mockRejectedValue(new Error('Connection lost to Redis')),
      };
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(failingRedis as any);

      const failRes = await testRequest
        .get('/test/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(failRes.status).toBe(503);
      expect(failRes.body.message).toMatch(/temporarily unavailable/i);

      // Phase 2: Redis recovers and returns null (token not revoked) -> HTTP 200
      const recoveredRedis = {
        mget: jest.fn().mockResolvedValue([null, null, null]),
      };
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(recoveredRedis as any);

      const recoveredRes = await testRequest
        .get('/test/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(recoveredRes.status).toBe(200);
      expect(recoveredRes.body.success).toBe(true);
      expect(recoveredRes.body.user._id).toBe(mockUser._id);
    });
  });
});
