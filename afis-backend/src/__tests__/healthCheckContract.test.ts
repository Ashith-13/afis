import supertest from 'supertest';
import app from '../app';
import * as databaseConfig from '../config/database';
import * as redisConfig from '../config/redis';
import * as systemHealth from '../utils/systemHealth';
import * as externalApiHealth from '../utils/externalApiHealth';
import * as certHealth from '../utils/certHealth';

describe('Fix 4: Production Health-Check Contract Alignment', () => {
  const request = supertest(app);

  const mockAllHealthy = () => {
    jest.spyOn(databaseConfig, 'checkMongoHealth').mockResolvedValue({
      healthy: true,
      latency: 2,
    });
    jest.spyOn(redisConfig, 'checkRedisHealth').mockResolvedValue({
      healthy: true,
      latency: 1,
    });
    jest.spyOn(redisConfig, 'getRedisStats').mockResolvedValue({
      connected: true,
      memoryUsed: '25M',
      memoryPeak: '30M',
      keysCount: 15,
      connectedClients: 3,
      uptime: 3600,
    });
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
      datagov: { healthy: true, latency: 15 },
    } as any);
    jest.spyOn(certHealth, 'checkCertificateExpiry').mockResolvedValue({
      healthy: true,
      certificates: [],
      soonestExpiryDays: 90,
    });
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Helper simulating the shell gate logic in cd-production.yml line 192
  const evaluateCdWorkflowHealthGate = (liveStatus: string, readyStatus: string): boolean => {
    return liveStatus === 'OK' && readyStatus === 'HEALTHY';
  };

  describe('1. Liveness Probe Contract (/health/live)', () => {
    it('returns HTTP 200 with status OK when process is running', async () => {
      const res = await request.get('/health/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
      expect(res.body.service).toBe('AFIS Backend');
      expect(typeof res.body.uptime).toBe('number');
      expect(res.body.correlationId).toBeDefined();
    });
  });

  describe('2. Healthy Readiness Contract (/health/ready)', () => {
    it('returns HTTP 200 with status HEALTHY when all critical and non-critical checks pass', async () => {
      mockAllHealthy();

      const res = await request.get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('HEALTHY');
      expect(res.body.checks.mongodb.healthy).toBe(true);
      expect(res.body.checks.redis.healthy).toBe(true);
      expect(res.body.checks.system.disk.healthy).toBe(true);
      expect(res.body.checks.system.memory.healthy).toBe(true);
      expect(res.body.checks.system.cpu.healthy).toBe(true);
      expect(res.body.checks.externalApis.datagov.healthy).toBe(true);
      expect(res.body.checks.system.certificates.healthy).toBe(true);
    });

    it('satisfies the CD workflow gate when both liveness and readiness are healthy', async () => {
      mockAllHealthy();

      const liveRes = await request.get('/health/live');
      const readyRes = await request.get('/health/ready');

      const liveStatus = liveRes.body.status;
      const readyStatus = readyRes.body.status;

      // Demonstrates that the aligned contract succeeds
      expect(evaluateCdWorkflowHealthGate(liveStatus, readyStatus)).toBe(true);

      // Demonstrates that the legacy mismatched contract ('READY') would have falsely failed
      const legacyGate = liveStatus === 'OK' && readyStatus === 'READY';
      expect(legacyGate).toBe(false);
    });
  });

  describe('3. Degraded Readiness Contract (/health/ready)', () => {
    it('returns HTTP 200 with status DEGRADED when non-critical check (data.gov.in) is down', async () => {
      mockAllHealthy();
      jest.spyOn(externalApiHealth, 'checkExternalAPIsHealth').mockResolvedValue({
        datagov: { healthy: false, error: 'Connection timed out' },
      } as any);

      const res = await request.get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('DEGRADED');
      expect(res.body.checks.externalApis.datagov.healthy).toBe(false);
      expect(res.body.checks.mongodb.healthy).toBe(true);
    });

    it('returns HTTP 200 with status DEGRADED when certificate is expiring soon', async () => {
      mockAllHealthy();
      jest.spyOn(certHealth, 'checkCertificateExpiry').mockResolvedValue({
        healthy: false,
        certificates: [],
        soonestExpiryDays: 5,
        error: 'Certificate expiring in 5 days',
      });

      const res = await request.get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('DEGRADED');
      expect(res.body.checks.system.certificates.healthy).toBe(false);
    });

    it('rejects promotion in the CD workflow gate when readiness is DEGRADED', async () => {
      mockAllHealthy();
      jest.spyOn(externalApiHealth, 'checkExternalAPIsHealth').mockResolvedValue({
        datagov: { healthy: false, error: 'API unreachable' },
      } as any);

      const liveRes = await request.get('/health/live');
      const readyRes = await request.get('/health/ready');

      expect(readyRes.body.status).toBe('DEGRADED');
      // Must not pass healthy gate
      expect(evaluateCdWorkflowHealthGate(liveRes.body.status, readyRes.body.status)).toBe(false);
    });
  });

  describe('4. Unhealthy Readiness Contract (/health/ready)', () => {
    it('returns HTTP 503 with status UNHEALTHY when MongoDB critical check fails', async () => {
      mockAllHealthy();
      jest.spyOn(databaseConfig, 'checkMongoHealth').mockResolvedValue({
        healthy: false,
        error: 'MongoNetworkTimeout',
      });

      const res = await request.get('/health/ready');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('UNHEALTHY');
      expect(res.body.checks.mongodb.healthy).toBe(false);
    });

    it('returns HTTP 503 with status UNHEALTHY when Redis fails in production', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      mockAllHealthy();
      jest.spyOn(redisConfig, 'checkRedisHealth').mockResolvedValue({
        healthy: false,
        error: 'Redis connection refused',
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

    it('returns HTTP 503 with status UNHEALTHY when system resources (Disk/CPU/Memory) fail', async () => {
      mockAllHealthy();
      jest.spyOn(systemHealth, 'checkDiskSpace').mockResolvedValue({
        healthy: false,
        totalGB: 500,
        freeGB: 10,
        usedPercent: 98,
        thresholdPercent: 85,
      });

      const res = await request.get('/health/ready');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('UNHEALTHY');
      expect(res.body.checks.system.disk.healthy).toBe(false);
    });

    it('triggers CD workflow rollback when readiness is UNHEALTHY', async () => {
      mockAllHealthy();
      jest.spyOn(databaseConfig, 'checkMongoHealth').mockResolvedValue({
        healthy: false,
        error: 'Database offline',
      });

      const liveRes = await request.get('/health/live');
      const readyRes = await request.get('/health/ready');

      expect(readyRes.status).toBe(503);
      expect(readyRes.body.status).toBe('UNHEALTHY');
      expect(evaluateCdWorkflowHealthGate(liveRes.body.status, readyRes.body.status)).toBe(false);
    });
  });
});
