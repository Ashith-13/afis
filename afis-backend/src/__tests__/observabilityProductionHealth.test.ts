import supertest from 'supertest';
import app from '../app';
import * as databaseConfig from '../config/database';
import * as redisConfig from '../config/redis';
import * as systemHealth from '../utils/systemHealth';
import * as externalApiHealth from '../utils/externalApiHealth';
import * as certHealth from '../utils/certHealth';
import { redactSensitiveData } from '../utils/logger';
import {
  register,
  serviceDependencyHealth,
  serviceErrorsTotal,
  recordServiceError,
  updateDependencyHealth,
} from '../metrics/prometheus';

describe('Section J: Production Health, Containerization & Observability', () => {
  const request = supertest(app);

  const mockAllDependenciesHealthy = () => {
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
      mlService: { healthy: true, latency: 8 },
    });
    jest.spyOn(certHealth, 'checkCertificateExpiry').mockResolvedValue({
      healthy: true,
      certificates: [],
      soonestExpiryDays: 90,
    });
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('1. Health Check Probes (/health/live and /health/ready)', () => {
    it('liveness probe returns HTTP 200 with process metadata and correlation ID', async () => {
      const res = await request.get('/health/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('OK');
      expect(res.body.service).toBe('AFIS Backend');
      expect(typeof res.body.uptime).toBe('number');
      expect(res.body.correlationId).toBeDefined();
      expect(res.body.timestamp).toBeDefined();
    });

    it('readiness probe returns 200 HEALTHY with structured checks for all dependencies', async () => {
      mockAllDependenciesHealthy();

      const res = await request.get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('HEALTHY');
      expect(res.body.checks.mongodb.healthy).toBe(true);
      expect(res.body.checks.redis.healthy).toBe(true);
      expect(res.body.checks.externalApis.datagov.healthy).toBe(true);
      expect(res.body.checks.externalApis.mlService.healthy).toBe(true);
      expect(res.body.checks.system.disk.healthy).toBe(true);
    });

    it('readiness probe returns 200 DEGRADED when ML service is unavailable without failing critical path', async () => {
      mockAllDependenciesHealthy();
      jest.spyOn(externalApiHealth, 'checkExternalAPIsHealth').mockResolvedValue({
        datagov: { healthy: true, latency: 15 },
        mlService: { healthy: false, error: 'ECONNREFUSED 127.0.0.1:8000' },
      });

      const res = await request.get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('DEGRADED');
      expect(res.body.checks.externalApis.mlService.healthy).toBe(false);
      expect(res.body.checks.externalApis.mlService.error).toBe('ECONNREFUSED 127.0.0.1:8000');
    });

    it('readiness probe returns 503 UNHEALTHY when MongoDB critical check fails', async () => {
      mockAllDependenciesHealthy();
      jest.spyOn(databaseConfig, 'checkMongoHealth').mockResolvedValue({
        healthy: false,
        error: 'Connection timeout',
      });

      const res = await request.get('/health/ready');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe('UNHEALTHY');
      expect(res.body.checks.mongodb.healthy).toBe(false);
    });
  });

  describe('2. Prometheus Metrics Exposition (/metrics)', () => {
    it('emits Prometheus exposition text format with standard headers and expected metrics', async () => {
      const res = await request.get('/metrics');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/plain');

      const body = res.text;
      expect(body).toContain('http_requests_total');
      expect(body).toContain('http_request_duration_seconds');
      expect(body).toContain('service_dependency_health');
      expect(body).toContain('service_errors_total');
      expect(body).toContain('nodejs_version_info');
    });

    it('updates service_dependency_health gauge for all monitored subsystems', async () => {
      updateDependencyHealth('mongodb', true);
      updateDependencyHealth('redis', false);

      const metrics = await register.getMetricsAsJSON();
      const depMetric = metrics.find((m) => m.name === 'service_dependency_health');
      expect(depMetric).toBeDefined();

      const values = depMetric!.values;
      const mongoVal = values.find((v: any) => v.labels.dependency === 'mongodb');
      const redisVal = values.find((v: any) => v.labels.dependency === 'redis');

      expect(mongoVal?.value).toBe(1);
      expect(redisVal?.value).toBe(0);
    });

    it('records service_errors_total without high-cardinality or sensitive data', async () => {
      recordServiceError('ValidationError');
      recordServiceError('DatabaseError');

      const metrics = await register.getMetricsAsJSON();
      const errorMetric = metrics.find((m) => m.name === 'service_errors_total');
      expect(errorMetric).toBeDefined();

      const validationErr = errorMetric!.values.find((v: any) => v.labels.error_type === 'ValidationError');
      expect(validationErr).toBeDefined();
      expect(validationErr?.value).toBeGreaterThanOrEqual(1);
    });
  });

  describe('3. Structured Log Redaction & Credential Protection', () => {
    it('redacts sensitive keys (password, token, secret, apiKey, authorization) from log metadata', () => {
      const input = {
        userId: 'user-123',
        username: 'operator@rail.gov.in',
        password: 'SuperSecretPassword123!',
        jwtToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0',
        refreshToken: 'refresh-token-xyz',
        apiSecretKey: 'top-secret-api-key',
        nested: {
          authorizationHeader: 'Bearer secret_token_value',
          publicInfo: 'visible',
        },
      };

      const redacted = redactSensitiveData(input);
      expect(redacted.userId).toBe('user-123');
      expect(redacted.username).toBe('operator@rail.gov.in');
      expect(redacted.password).toBe('[REDACTED]');
      expect(redacted.jwtToken).toBe('[REDACTED]');
      expect(redacted.refreshToken).toBe('[REDACTED]');
      expect(redacted.apiSecretKey).toBe('[REDACTED]');
      expect(redacted.nested.authorizationHeader).toBe('[REDACTED]');
      expect(redacted.nested.publicInfo).toBe('visible');
    });

    it('masks embedded credentials in database and cache connection URIs', () => {
      const input = {
        mongoUri: 'mongodb+srv://admin_user:P%40ssw0rd!@cluster0.afis.mongodb.net/afis?retryWrites=true',
        redisUri: 'redis://:super_redis_password@redis-cluster.internal:6379/0',
        plainMsg: 'Connecting to mongodb://user:pass123@localhost:27017/afis',
      };

      const redacted = redactSensitiveData(input);
      expect(redacted.mongoUri).toBe('mongodb+srv://***:***@cluster0.afis.mongodb.net/afis?retryWrites=true');
      expect(redacted.redisUri).toBe('redis://***:***@redis-cluster.internal:6379/0');
      expect(redacted.plainMsg).toBe('Connecting to mongodb://***:***@localhost:27017/afis');
    });
  });

  describe('4. Graceful Shutdown & Resource Cleanup', () => {
    it('disconnectRedis cleanly terminates Redis connection pool when called', async () => {
      await expect(redisConfig.disconnectRedis()).resolves.toBeUndefined();
    });
  });
});
