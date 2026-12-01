jest.unmock('../models/User');

import express, { Application } from 'express';
import supertest from 'supertest';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import RedisMock from 'ioredis-mock';
import authRoutes from '../routes/authRoutes';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import mongoSanitize from '../middleware/mongoSanitize';
import { generateToken, verifyToken } from '../utils/jwt';
import env from '../config/env';
import { authenticate } from '../middleware/auth';
import * as redisConfig from '../config/redis';
import * as tokenRevocationService from '../services/tokenRevocationService';
import { RevocationServiceUnavailableError } from '../services/tokenRevocationService';

const app: Application = express();
app.use(express.json());
app.use(mongoSanitize);
app.use('/api/auth', authRoutes);
app.get('/api/test/protected', authenticate, (req: any, res) => {
  res.json({ success: true, user: req.user });
});

describe('F13 Correction 10 — Distributed Token Revocation', () => {
  const request = supertest(app);
  let mockRedis: any;

  beforeEach(async () => {
    await User.deleteMany({});
    await RefreshToken.deleteMany({});
    await tokenRevocationService.clearRevocationState();
    mockRedis = new RedisMock();
    jest.restoreAllMocks();
  });

  afterEach(async () => {
    await tokenRevocationService.clearRevocationState();
    jest.restoreAllMocks();
  });

  describe('Part A.1: JTI Issuance & Legacy Compatibility', () => {
    it('generates tokens with a unique jti and standard claims', () => {
      const mockUser1 = { _id: '507f1f77bcf86cd799439011', email: 'test1@afis.org', role: 'operator' } as any;
      const mockUser2 = { _id: '507f1f77bcf86cd799439011', email: 'test1@afis.org', role: 'operator' } as any;
      const token1 = generateToken(mockUser1);
      const token2 = generateToken(mockUser2);

      const decoded1 = jwt.decode(token1) as any;
      const decoded2 = jwt.decode(token2) as any;

      expect(decoded1.jti).toBeDefined();
      expect(typeof decoded1.jti).toBe('string');
      expect(decoded1.jti.length).toBeGreaterThan(10);

      expect(decoded2.jti).toBeDefined();
      expect(decoded1.jti).not.toEqual(decoded2.jti); // Unique jti per token
    });

    it('authenticates legacy tokens without a jti claim seamlessly', async () => {
      const user = await User.create({
        name: 'Legacy User',
        email: 'legacy@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      // Legacy token without jti
      const legacyToken = jwt.sign(
        { id: user._id.toString(), email: user.email, role: user.role },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );

      const decoded = jwt.decode(legacyToken) as any;
      expect(decoded.jti).toBeUndefined();

      const res = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${legacyToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.user._id).toBe(user._id.toString());
    });
  });

  describe('Part A.2: In-Memory Revocation Fallback (Single-Instance Mode)', () => {
    beforeEach(() => {
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(false);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(null);
    });

    it('revokes an individual token on logout and rejects subsequent requests', async () => {
      const user = await User.create({
        name: 'Operator User',
        email: 'op@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const token = generateToken(user);

      // Verify active
      const preRes = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${token}`);
      expect(preRes.status).toBe(200);

      // Logout
      const logoutRes = await request
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      expect(logoutRes.status).toBe(200);

      // Verify revoked
      const postRes = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${token}`);
      expect(postRes.status).toBe(401);
      expect(postRes.body.message).toMatch(/revoked/i);
    });

    it('revokes all existing tokens on logout-all while allowing new tokens', async () => {
      const user = await User.create({
        name: 'Multi Session User',
        email: 'multi@afis.org',
        password: 'Password123!',
        role: 'industry',
        status: 'active',
        isEmailVerified: true,
      });

      // Create two tokens issued before logoutAll
      const token1 = generateToken(user);
      const token2 = generateToken(user);

      // Both should work initially
      const res1 = await request.get('/api/test/protected').set('Authorization', `Bearer ${token1}`);
      const res2 = await request.get('/api/test/protected').set('Authorization', `Bearer ${token2}`);
      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);

      // Ensure timestamp advances slightly
      await new Promise((r) => setTimeout(r, 50));

      // Call logout-all with token1
      const logoutAllRes = await request
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${token1}`);
      expect(logoutAllRes.status).toBe(200);

      // Both token1 and token2 must be rejected
      const postRes1 = await request.get('/api/test/protected').set('Authorization', `Bearer ${token1}`);
      const postRes2 = await request.get('/api/test/protected').set('Authorization', `Bearer ${token2}`);
      expect(postRes1.status).toBe(401);
      expect(postRes2.status).toBe(401);

      // A newly issued token (issued immediately in the same second, iatMs > userRevokedAtMs) must succeed
      await new Promise((r) => setTimeout(r, 10)); // Advance only 10ms (same calendar second!)
      const newToken = generateToken(user);
      const postResNew = await request.get('/api/test/protected').set('Authorization', `Bearer ${newToken}`);
      expect(postResNew.status).toBe(200);
      expect(postResNew.body.success).toBe(true);
    });

    it('rejects tokens issued before logout-all while accepting tokens issued immediately after in the same second', async () => {
      const user = await User.create({
        name: 'Same Second User',
        email: 'same-second@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const oldToken = generateToken(user);
      expect((jwt.decode(oldToken) as any).iatMs).toBeDefined();

      // Logout all
      await tokenRevocationService.revokeAllUserTokens(user._id.toString());

      // Old token is rejected
      const oldRes = await request.get('/api/test/protected').set('Authorization', `Bearer ${oldToken}`);
      expect(oldRes.status).toBe(401);

      // Immediately issue a new token (advance 5ms to simulate immediate subsequent login)
      await new Promise((r) => setTimeout(r, 5));
      const freshToken = generateToken(user);

      // Verify both tokens share the exact same integer iat second
      const oldDecoded = jwt.decode(oldToken) as any;
      const freshDecoded = jwt.decode(freshToken) as any;
      expect(freshDecoded.iat).toBe(oldDecoded.iat); // Same second!
      expect(freshDecoded.iatMs).toBeGreaterThan(oldDecoded.iatMs);

      // Fresh token succeeds immediately
      const freshRes = await request.get('/api/test/protected').set('Authorization', `Bearer ${freshToken}`);
      expect(freshRes.status).toBe(200);

      // Old token remains strictly revoked
      const oldRetryRes = await request.get('/api/test/protected').set('Authorization', `Bearer ${oldToken}`);
      expect(oldRetryRes.status).toBe(401);
    });

    it('revokes a legacy token without jti by token hash', async () => {
      const user = await User.create({
        name: 'Legacy Token User',
        email: 'legacy2@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const legacyToken = jwt.sign(
        { id: user._id.toString(), email: user.email, role: user.role },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );

      const preRes = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${legacyToken}`);
      expect(preRes.status).toBe(200);

      // Revoke
      await tokenRevocationService.revokeToken(legacyToken);

      const postRes = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${legacyToken}`);
      expect(postRes.status).toBe(401);
      expect(postRes.body.message).toMatch(/revoked/i);
    });
  });

  describe('Part A.3: Redis Distributed Revocation & Key Privacy', () => {
    beforeEach(() => {
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(mockRedis);
    });

    it('writes hashed token keys and jti keys to Redis, never raw tokens', async () => {
      const user = await User.create({
        name: 'Privacy User',
        email: 'privacy@afis.org',
        password: 'Password123!',
        role: 'admin',
        status: 'active',
        isEmailVerified: true,
      });

      const token = generateToken(user);
      const decoded = jwt.decode(token) as any;
      const expectedHash = crypto.createHash('sha256').update(token).digest('hex');

      await tokenRevocationService.revokeToken(token);

      const allKeys = await mockRedis.keys('*');
      expect(allKeys.length).toBeGreaterThan(0);

      // Check key formats
      expect(allKeys).toContain(`auth:revoked:jti:${decoded.jti}`);
      expect(allKeys).toContain(`auth:revoked:thash:${expectedHash}`);

      // Crucial: ensure no key contains the raw token
      for (const key of allKeys) {
        expect(key).not.toContain(token);
      }

      // Check TTL exists
      const ttl = await mockRedis.ttl(`auth:revoked:jti:${decoded.jti}`);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(900); // 15 min default
    });

    it('simulates cross-instance revocation visibility via shared Redis', async () => {
      const user = await User.create({
        name: 'Cluster User',
        email: 'cluster@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const token = generateToken(user);

      // Instance 1 checks token: valid
      const isRevokedBefore = await tokenRevocationService.isTokenRevoked(token);
      expect(isRevokedBefore).toBe(false);

      // Instance 2 processes logout and revokes token in shared Redis
      await tokenRevocationService.revokeToken(token);

      // Instance 1 checks token again: immediately detected as revoked
      const isRevokedAfter = await tokenRevocationService.isTokenRevoked(token);
      expect(isRevokedAfter).toBe(true);

      // Express request to Instance 1 receives 401
      const res = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/revoked/i);
    });

    it('enforces same-second logout-all revocation across Redis without blocking immediate new tokens', async () => {
      const user = await User.create({
        name: 'Redis Cluster User',
        email: 'redis-cluster@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const oldToken = generateToken(user);

      // Verify active in Redis mode
      expect(await tokenRevocationService.isTokenRevoked(oldToken)).toBe(false);

      // Logout all across Redis
      await tokenRevocationService.revokeAllUserTokens(user._id.toString());

      // Old token is immediately revoked
      expect(await tokenRevocationService.isTokenRevoked(oldToken)).toBe(true);

      // Issue new token 5ms later (within the same calendar second)
      await new Promise((r) => setTimeout(r, 5));
      const freshToken = generateToken(user);

      const oldDecoded = jwt.decode(oldToken) as any;
      const freshDecoded = jwt.decode(freshToken) as any;
      expect(freshDecoded.iat).toBe(oldDecoded.iat); // Identical integer-second claim
      expect(freshDecoded.iatMs).toBeGreaterThan(oldDecoded.iatMs);

      // Fresh token is valid across Redis immediately
      expect(await tokenRevocationService.isTokenRevoked(freshToken)).toBe(false);

      const freshRes = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${freshToken}`);
      expect(freshRes.status).toBe(200);

      // Old token remains blocked
      const oldRes = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${oldToken}`);
      expect(oldRes.status).toBe(401);
    });
  });

  describe('Part A.4: Outage Policy & Fail-Closed Behavior', () => {
    it('fails closed with HTTP 503 when Redis is configured but client is unavailable', async () => {
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(null);

      const user = await User.create({
        name: 'Fail User',
        email: 'fail@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const token = generateToken(user);

      const res = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/temporarily unavailable/i);
    });

    it('fails closed with HTTP 503 when Redis operations throw during revocation check', async () => {
      const failingRedis = {
        mget: jest.fn().mockRejectedValue(new Error('ECONNREFUSED: Redis cluster partitioned')),
      };
      jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
      jest.spyOn(redisConfig, 'getRedisClient').mockReturnValue(failingRedis as any);

      const user = await User.create({
        name: 'Outage User',
        email: 'outage@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
        isEmailVerified: true,
      });

      const token = generateToken(user);

      const res = await request
        .get('/api/test/protected')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toMatch(/temporarily unavailable/i);
    });
  });
});
