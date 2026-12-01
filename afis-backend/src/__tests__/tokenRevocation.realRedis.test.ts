jest.unmock('ioredis');
jest.unmock('../models/User');

import express, { Application } from 'express';
import supertest from 'supertest';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { spawn, spawnSync, ChildProcess } from 'child_process';
import Redis from 'ioredis';
import authRoutes from '../routes/authRoutes';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import mongoSanitize from '../middleware/mongoSanitize';
import { generateToken } from '../utils/jwt';
import env from '../config/env';
import { authenticate } from '../middleware/auth';
import * as redisConfig from '../config/redis';
import * as tokenRevocationService from '../services/tokenRevocationService';

const TEST_REDIS_PORT = 6389;

// Explicit safety invariant: Refuse to connect to default development/production Redis port
if (TEST_REDIS_PORT === 6379) {
  throw new Error('SECURITY VIOLATION: Isolated test suite must never target port 6379');
}

// This suite launches its own redis-server binary. Where none is installed (e.g. a Windows
// workstation) it is reported as skipped rather than failed; set REQUIRE_REAL_REDIS=1 (as CI
// should) to make a missing redis-server a hard failure.
const redisServerAvailable = spawnSync('redis-server', ['--version'], { stdio: 'ignore' }).status === 0;
const describeRealRedis =
  redisServerAvailable || process.env.REQUIRE_REAL_REDIS === '1' ? describe : describe.skip;

describeRealRedis(`F13 Correction 12 — Real Redis Integration & Multi-Instance Validation${
  redisServerAvailable ? '' : ' (skipped: redis-server not installed)'
}`, () => {
  let redisProcess: ChildProcess | null = null;
  let ownedPid: number | null = null;
  let redisClientA: Redis;
  let redisClientB: Redis;
  let probeClient: Redis;
  let appA: Application;
  let appB: Application;
  let requestA: any;
  let requestB: any;
  let activeClientForRequest: Redis;

  const createRedisClient = (name: string): Redis => {
    return new Redis(`redis://127.0.0.1:${TEST_REDIS_PORT}`, {
      maxRetriesPerRequest: 1, // Fail fast during outage simulation
      connectTimeout: 2000,
      commandTimeout: 2000,
      retryStrategy: (times) => {
        if (times > 50) return null;
        return 100; // Fast retry to reconnect during recovery test
      },
      enableReadyCheck: true,
      lazyConnect: true,
    });
  };

  const startIsolatedRedisProcess = (): Promise<ChildProcess> => {
    return new Promise((resolve, reject) => {
      const proc = spawn('redis-server', [
        '--port', String(TEST_REDIS_PORT),
        '--dir', '/tmp',
        '--save', '""',
        '--appendonly', 'no',
        '--daemonize', 'no',
        '--protected-mode', 'no',
      ], {
        stdio: 'ignore',
      });

      proc.on('error', (err) => {
        reject(new Error(`Failed to launch isolated redis-server on port ${TEST_REDIS_PORT}: ${err.message}`));
      });

      if (proc.pid) {
        ownedPid = proc.pid;
        redisProcess = proc;
        resolve(proc);
      } else {
        reject(new Error('Process spawned without valid PID'));
      }
    });
  };

  const stopIsolatedRedisProcess = async () => {
    if (redisProcess && ownedPid && redisProcess.pid === ownedPid) {
      try {
        redisProcess.kill('SIGTERM');
      } catch {
        // Process may already have terminated
      }
      await new Promise((r) => setTimeout(r, 400));
      redisProcess = null;
      ownedPid = null;
    }
  };

  const waitForRedisReady = async (client: Redis, timeoutMs = 6000): Promise<void> => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        if (client.status === 'wait') {
          await client.connect();
        }
        const pong = await client.ping();
        if (pong === 'PONG') return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw new Error(`Isolated Redis did not become ready on port ${TEST_REDIS_PORT} within ${timeoutMs}ms`);
  };

  const cleanTestKeys = async () => {
    if (probeClient && probeClient.status === 'ready') {
      try {
        const keys = await probeClient.keys('auth:revoked:*');
        if (keys.length > 0) {
          await probeClient.del(...keys);
        }
      } catch {
        // Safe ignore during outage tests
      }
    }
  };

  beforeAll(async () => {
    // 1. Start dedicated isolated Redis server on port 6389
    await startIsolatedRedisProcess();

    // 2. Initialize real TCP clients for Backend Instance 1, Backend Instance 2, and management probe
    redisClientA = createRedisClient('InstanceA');
    redisClientB = createRedisClient('InstanceB');
    probeClient = createRedisClient('ProbeClient');

    await waitForRedisReady(probeClient);
    await redisClientA.connect();
    await redisClientB.connect();

    // 3. Configure mock hooks to route token revocation calls to the active instance's real TCP Redis client
    jest.spyOn(redisConfig, 'isRedisConfigured').mockReturnValue(true);
    jest.spyOn(redisConfig, 'getRedisClient').mockImplementation(() => activeClientForRequest);

    // 4. Construct two distinct Express applications representing two backend instances
    const buildAppInstance = (instanceName: string, client: Redis): Application => {
      const app = express();
      app.use(express.json());
      app.use(mongoSanitize);
      app.use((req, res, next) => {
        activeClientForRequest = client;
        res.setHeader('X-AFIS-Instance', instanceName);
        next();
      });
      app.use('/api/auth', authRoutes);
      app.get('/api/test/protected', authenticate, (req: any, res) => {
        res.json({ success: true, instance: instanceName, user: req.user });
      });
      return app;
    };

    appA = buildAppInstance('Backend-Instance-1', redisClientA);
    appB = buildAppInstance('Backend-Instance-2', redisClientB);
    requestA = supertest(appA);
    requestB = supertest(appB);
  }, 15000);

  afterAll(async () => {
    // 1. Cleanly delete test keys
    await cleanTestKeys();

    // 2. Disconnect real Redis clients
    try {
      await redisClientA.quit();
    } catch {
      redisClientA.disconnect();
    }
    try {
      await redisClientB.quit();
    } catch {
      redisClientB.disconnect();
    }
    try {
      await probeClient.quit();
    } catch {
      probeClient.disconnect();
    }

    // 3. Stop only the spawned test Redis process
    await stopIsolatedRedisProcess();
  }, 10000);

  beforeEach(async () => {
    await User.deleteMany({});
    await RefreshToken.deleteMany({});
    await cleanTestKeys();
  });

  afterEach(async () => {
    await cleanTestKeys();
  });

  describe('1. Cross-Instance Token Revocation via Real Redis', () => {
    it('revokes an access token on Instance A and enforces immediate revocation on Instance B', async () => {
      const user = await User.create({
        name: 'Distributed Operator',
        email: 'operator-dist@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
      });

      const token = generateToken(user);

      // Verify token is accepted on both backend instances
      const resA1 = await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(resA1.status).toBe(200);
      expect(resA1.body.instance).toBe('Backend-Instance-1');

      const resB1 = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(resB1.status).toBe(200);
      expect(resB1.body.instance).toBe('Backend-Instance-2');

      // User performs logout on Backend Instance 1
      const logoutRes = await requestA
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      expect(logoutRes.status).toBe(200);

      // Backend Instance 2 must immediately reject subsequent requests using that token
      const resB2 = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(resB2.status).toBe(401);
      expect(resB2.body.message).toMatch(/revoked/i);

      // Backend Instance 1 also rejects the token
      const resA2 = await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(resA2.status).toBe(401);
      expect(resA2.body.message).toMatch(/revoked/i);
    });

    it('enforces cross-instance logout-all and preserves immediate new session validity', async () => {
      const user = await User.create({
        name: 'Multi-Session User',
        email: 'multi-real@afis.org',
        password: 'Password123!',
        role: 'industry',
        status: 'active',
      });

      // Session 1 on Instance A, Session 2 on Instance B
      const token1 = generateToken(user);
      const token2 = generateToken(user);

      expect((await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token1}`)).status).toBe(200);
      expect((await requestB.get('/api/test/protected').set('Authorization', `Bearer ${token2}`)).status).toBe(200);

      // Advance clock slightly (15ms)
      await new Promise((r) => setTimeout(r, 15));

      // User invokes logout-all on Instance 2
      const logoutAllRes = await requestB
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${token2}`);
      expect(logoutAllRes.status).toBe(200);

      // Both historical tokens are rejected across both instances
      expect((await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token1}`)).status).toBe(401);
      expect((await requestB.get('/api/test/protected').set('Authorization', `Bearer ${token2}`)).status).toBe(401);

      // Issue a fresh token immediately (sub-second resolution check: iatMs > userRevokedAtMs)
      await new Promise((r) => setTimeout(r, 5));
      const freshToken = generateToken(user);

      // Fresh token is immediately valid on Instance 1 and Instance 2
      const freshResA = await requestA.get('/api/test/protected').set('Authorization', `Bearer ${freshToken}`);
      expect(freshResA.status).toBe(200);
      expect(freshResA.body.success).toBe(true);

      const freshResB = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${freshToken}`);
      expect(freshResB.status).toBe(200);
      expect(freshResB.body.success).toBe(true);

      // Historical tokens remain strictly rejected
      expect((await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token1}`)).status).toBe(401);
    });
  });

  describe('2. Real Redis Key Privacy & TTL Validation', () => {
    it('sets positive expiration TTLs in real Redis and never exposes raw tokens', async () => {
      const user = await User.create({
        name: 'Privacy Audit User',
        email: 'audit-privacy@afis.org',
        password: 'Password123!',
        role: 'admin',
        status: 'active',
      });

      const token = generateToken(user);
      const decoded = jwt.decode(token) as any;
      const expectedTokenHash = crypto.createHash('sha256').update(token).digest('hex');

      // Logout on Instance 1
      await requestA.post('/api/auth/logout').set('Authorization', `Bearer ${token}`);

      // Inspect actual keys in real Redis via probe client
      const allRevokedKeys = await probeClient.keys('auth:revoked:*');
      expect(allRevokedKeys.length).toBeGreaterThanOrEqual(2);

      const jtiKey = `auth:revoked:jti:${decoded.jti}`;
      const thashKey = `auth:revoked:thash:${expectedTokenHash}`;

      expect(allRevokedKeys).toContain(jtiKey);
      expect(allRevokedKeys).toContain(thashKey);

      // Verify TTL in real Redis
      const jtiTtl = await probeClient.ttl(jtiKey);
      expect(jtiTtl).toBeGreaterThan(0);
      expect(jtiTtl).toBeLessThanOrEqual(900); // 15-minute token lifetime

      const thashTtl = await probeClient.ttl(thashKey);
      expect(thashTtl).toBeGreaterThan(0);
      expect(thashTtl).toBeLessThanOrEqual(900);

      // Strict privacy check: No key name or value may contain the raw JWT
      for (const k of allRevokedKeys) {
        expect(k).not.toContain(token);
        const val = await probeClient.get(k);
        expect(val).not.toContain(token);
      }
    });

    it('enforces 24-hour TTL for user-level logout-all revocation keys', async () => {
      const user = await User.create({
        name: 'TTL Check User',
        email: 'ttl-check@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
      });

      const token = generateToken(user);
      await requestB.post('/api/auth/logout-all').set('Authorization', `Bearer ${token}`);

      const userKey = `auth:revoked:user:${user._id.toString()}`;
      const userTtl = await probeClient.ttl(userKey);

      expect(userTtl).toBeGreaterThan(86300); // ~24 hours (86400 seconds)
      expect(userTtl).toBeLessThanOrEqual(86400);

      const userVal = await probeClient.get(userKey);
      expect(userVal).not.toBeNull();
      expect(Number(userVal)).toBeGreaterThan(0);
    });
  });

  describe('3. Legacy Token Revocation Compatibility', () => {
    it('revokes legacy tokens without jti claim using SHA-256 token hash across instances', async () => {
      const user = await User.create({
        name: 'Legacy Real User',
        email: 'legacy-real@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
      });

      // Legacy token signed without jti
      const legacyToken = jwt.sign(
        { id: user._id.toString(), email: user.email, role: user.role },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );

      const decoded = jwt.decode(legacyToken) as any;
      expect(decoded.jti).toBeUndefined();

      // Valid on Instance B initially
      const preRes = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${legacyToken}`);
      expect(preRes.status).toBe(200);

      // Revoke on Instance A
      await requestA.post('/api/auth/logout').set('Authorization', `Bearer ${legacyToken}`);

      // Rejected on Instance B
      const postRes = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${legacyToken}`);
      expect(postRes.status).toBe(401);
      expect(postRes.body.message).toMatch(/revoked/i);

      // Verify SHA-256 key exists in real Redis
      const expectedHash = crypto.createHash('sha256').update(legacyToken).digest('hex');
      const hashKey = `auth:revoked:thash:${expectedHash}`;
      const exists = await probeClient.exists(hashKey);
      expect(exists).toBe(1);
    });
  });

  describe('4. Real Redis Outage & Fail-Closed Recovery', () => {
    it('fails closed with HTTP 503 during real Redis process termination and recovers automatically upon restart', async () => {
      const user = await User.create({
        name: 'Outage Test User',
        email: 'outage-real@afis.org',
        password: 'Password123!',
        role: 'operator',
        status: 'active',
      });

      const token = generateToken(user);

      // Verify normal operation before outage
      const preRes = await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(preRes.status).toBe(200);

      // ─── SIMULATE REAL REDIS OUTAGE ───
      // Terminate the real Redis process
      await stopIsolatedRedisProcess();

      // Protected requests on both instances must FAIL CLOSED with HTTP 503
      const outageResA = await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(outageResA.status).toBe(503);
      expect(outageResA.body.success).toBe(false);
      expect(outageResA.body.message).toMatch(/temporarily unavailable/i);

      const outageResB = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(outageResB.status).toBe(503);
      expect(outageResB.body.success).toBe(false);
      expect(outageResB.body.message).toMatch(/temporarily unavailable/i);

      // ─── RECOVERY: RESTART REAL REDIS PROCESS ───
      await startIsolatedRedisProcess();
      await waitForRedisReady(probeClient);

      // Allow TCP clients to complete auto-reconnect
      let reconnected = false;
      for (let i = 0; i < 30; i++) {
        try {
          const pongA = await redisClientA.ping();
          const pongB = await redisClientB.ping();
          if (pongA === 'PONG' && pongB === 'PONG') {
            reconnected = true;
            break;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      expect(reconnected).toBe(true);

      // Protected requests now recover and succeed with HTTP 200
      const recoveryResA = await requestA.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(recoveryResA.status).toBe(200);
      expect(recoveryResA.body.success).toBe(true);

      const recoveryResB = await requestB.get('/api/test/protected').set('Authorization', `Bearer ${token}`);
      expect(recoveryResB.status).toBe(200);
      expect(recoveryResB.body.success).toBe(true);
    });
  });
});
