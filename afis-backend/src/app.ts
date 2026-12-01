import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { createServer } from 'http';
import crypto from 'crypto';

import env from './config/env';
import connectDB, { checkMongoHealth, gracefulShutdown, getConnectionPoolStats } from './config/database';
import logger from './utils/logger';
import { errorHandler, notFound } from './middleware/errorHandler';
import { checkAndGenerateAlerts } from './controllers/alertController';
import { runFollowUpCycle } from './services/offerFollowUpService';
import { initGovDataSyncJob } from './jobs/govDataSync';
import { initWeatherPollingJob } from './services/weatherService';
import { metricsMiddleware, metricsEndpoint, updateDependencyHealth } from './metrics/prometheus';
import { initSocketServer, shutdownSocketServer, getSocketStats } from './websocket/socketServer';
import { setupSwagger } from './docs/swagger';
import { checkRedisHealth, getRedisStats, isRedisConfigured, disconnectRedis } from './config/redis';
import { checkExternalAPIsHealth } from './utils/externalApiHealth';
import { checkDiskSpace, checkMemoryHealth, checkCPUHealth } from './utils/systemHealth';
import { checkCertificateExpiry } from './utils/certHealth';
import mongoSanitize from './middleware/mongoSanitize';

import authRoutes       from './routes/authRoutes';
import freightRoutes    from './routes/freightRoutes';
import wagonRoutes      from './routes/wagonRoutes';
import rakeRoutes       from './routes/rakeRoutes';
import routeRoutes      from './routes/routeRoutes';
import simulationRoutes from './routes/simulationRoutes';
import demandRoutes     from './routes/demandRoutes';
import analyticsRoutes  from './routes/analyticsRoutes';
import alertRoutes      from './routes/alertRoutes';
import aiRoutes         from './routes/aiRoutes';
import weatherRoutes    from './routes/weatherRoutes';
import optimizationRoutes from './routes/optimizationRoutes';
import eventRoutes        from './routes/eventRoutes';
import notificationRoutes from './routes/notificationRoutes';
import operationsRoutes   from './routes/operationsRoutes';
import geoRoutes          from './routes/geoRoutes';
import datasetRoutes      from './routes/datasetRoutes';
import companyRoutes      from './routes/companyRoutes';
import devOutboxRoutes, { devOutboxEnabled } from './routes/devOutboxRoutes';
import paymentRoutes      from './routes/paymentRoutes';
import documentRoutes     from './routes/documentRoutes';

const app: Application = express();
const PORT = env.PORT;

// ─── CORS ─────────────────────────────────────────────────────
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);

      const allowed = [
        'http://localhost:8080',
        'http://localhost:5173',
        'http://localhost:3000',
        'http://localhost:4173',
        env.FRONTEND_URL,
      ].filter(Boolean) as string[];

      if (allowed.includes(origin)) {
        callback(null, true);
      } else {
        logger.warn(`CORS blocked request from: ${origin}`);
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  })
);

// ─── SECURITY HEADERS ─────────────────────────────────────────
app.use(helmet());

// ─── BODY PARSING & SANITIZATION ─────────────────────────────
app.use(
  express.json({
    limit: '10mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(mongoSanitize);

// ─── RATE LIMITING (Always-on) ───────────────────────────────
app.set('trust proxy', 1);
const limiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.NODE_ENV === 'test' ? 1000 : env.RATE_LIMIT_MAX_REQUESTS,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.',
    timestamp: new Date().toISOString(),
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Provider webhooks are authenticated by signature and must not be throttled away.
  skip: (req) => req.path.startsWith('/payments/webhooks/'),
});
app.use('/api', limiter);

// ─── LOGGING ──────────────────────────────────────────────────
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// ─── CORRELATION ID MIDDLEWARE ────────────────────────────────
app.use((req, res, next) => {
  const correlationId = (req.headers['x-correlation-id'] as string) ||
    (req.headers['x-request-id'] as string) ||
    crypto.randomUUID();
  req.headers['x-correlation-id'] = correlationId;
  res.setHeader('X-Correlation-ID', correlationId);
  next();
});

// ─── METRICS MIDDLEWARE ─────────────────────────────────────────
app.use(metricsMiddleware);

// ─── HEALTH CHECKS ─────────────────────────────────────────────
const generateCorrelationId = () => crypto.randomUUID();

// Startup probe - Kubernetes startup probe
app.get('/health/startup', async (_req, res) => {
  const correlationId = generateCorrelationId();
  const startTime = Date.now();

  try {
    const mongoHealth = await checkMongoHealth();

    const checks = {
      mongodb: { healthy: mongoHealth.healthy, latency: mongoHealth.latency },
    };

    const healthy = mongoHealth.healthy;
    const statusCode = healthy ? 200 : 503;

    res.status(statusCode).json({
      status: healthy ? 'STARTING' : 'FAILED',
      service: 'AFIS Backend',
      version: env.APP_VERSION,
      timestamp: new Date().toISOString(),
      correlationId,
      checks,
      startupDurationMs: Date.now() - startTime,
    });
  } catch (error: any) {
    res.status(503).json({
      status: 'FAILED',
      service: 'AFIS Backend',
      version: env.APP_VERSION,
      timestamp: new Date().toISOString(),
      correlationId,
      error: error.message,
      startupDurationMs: Date.now() - startTime,
    });
  }
});

// Version probe - build info
app.get('/health/version', (_req, res) => {
  const correlationId = generateCorrelationId();

  res.status(200).json({
    service: 'AFIS Backend',
    version: env.APP_VERSION,
    gitCommit: env.GIT_COMMIT_SHA,
    buildTimestamp: env.BUILD_TIMESTAMP || new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    architecture: process.arch,
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    correlationId,
  });
});

// Liveness probe - process is alive
app.get('/health/live', (_req, res) => {
  const correlationId = generateCorrelationId();

  res.status(200).json({
    status: 'OK',
    service: 'AFIS Backend',
    version: env.APP_VERSION,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    correlationId,
  });
});

// Readiness probe - dependencies are reachable
app.get('/health/ready', async (_req, res) => {
  const correlationId = generateCorrelationId();
  const startTime = Date.now();

  try {
    const [
      mongoHealth,
      redisHealth,
      redisStats,
      externalApisHealth,
      mongoPoolStats,
      socketStats,
      diskSpace,
      memoryHealth,
      cpuHealth,
      certHealth,
    ] = await Promise.allSettled([
      checkMongoHealth(),
      checkRedisHealth(),
      getRedisStats(),
      checkExternalAPIsHealth(),
      getConnectionPoolStats(),
      getSocketStats(),
      checkDiskSpace(),
      Promise.resolve(checkMemoryHealth()),
      Promise.resolve(checkCPUHealth()),
      checkCertificateExpiry(),
    ]);

    const getValue = <T>(result: PromiseSettledResult<T>, fallback: T): T =>
      result.status === 'fulfilled' ? result.value : fallback;

    const checks = {
      mongodb: {
        healthy: getValue(mongoHealth, { healthy: false, latency: undefined, error: undefined, replicaSet: undefined }).healthy,
        latency: getValue(mongoHealth, { healthy: false, latency: undefined, error: undefined, replicaSet: undefined }).latency,
        replicaSet: getValue(mongoHealth, { healthy: false, latency: undefined, error: undefined, replicaSet: undefined }).replicaSet,
        connectionPool: getValue(mongoPoolStats, null),
      },
      redis: {
        healthy: getValue(redisHealth, { healthy: false, latency: undefined, error: undefined }).healthy,
        latency: getValue(redisHealth, { healthy: false, latency: undefined, error: undefined }).latency,
        memoryUsed: getValue(redisStats, { connected: false, memoryUsed: undefined, memoryPeak: undefined, keysCount: undefined, connectedClients: undefined, uptime: undefined }).memoryUsed,
        memoryPeak: getValue(redisStats, { connected: false, memoryUsed: undefined, memoryPeak: undefined, keysCount: undefined, connectedClients: undefined, uptime: undefined }).memoryPeak,
        keysCount: getValue(redisStats, { connected: false, memoryUsed: undefined, memoryPeak: undefined, keysCount: undefined, connectedClients: undefined, uptime: undefined }).keysCount,
        connectedClients: getValue(redisStats, { connected: false, memoryUsed: undefined, memoryPeak: undefined, keysCount: undefined, connectedClients: undefined, uptime: undefined }).connectedClients,
        uptime: getValue(redisStats, { connected: false, memoryUsed: undefined, memoryPeak: undefined, keysCount: undefined, connectedClients: undefined, uptime: undefined }).uptime,
      },
      externalApis: getValue(externalApisHealth, { datagov: { healthy: false } }),
      websocket: {
        totalConnections: getValue(socketStats, { connectedClients: 0, rooms: 0 }).connectedClients,
        activeRooms: getValue(socketStats, { connectedClients: 0, rooms: 0 }).rooms,
      },
      system: {
        disk: {
          healthy: getValue(diskSpace, { healthy: false, freeGB: 0, totalGB: 0, usedPercent: 100, thresholdPercent: 85 }).healthy,
          freeGB: getValue(diskSpace, { healthy: false, freeGB: 0, totalGB: 0, usedPercent: 100, thresholdPercent: 85 }).freeGB,
          totalGB: getValue(diskSpace, { healthy: false, freeGB: 0, totalGB: 0, usedPercent: 100, thresholdPercent: 85 }).totalGB,
          usedPercent: getValue(diskSpace, { healthy: false, freeGB: 0, totalGB: 0, usedPercent: 100, thresholdPercent: 85 }).usedPercent,
        },
        memory: {
          healthy: getValue(memoryHealth, { healthy: false, totalGB: 0, freeGB: 0, usedPercent: 100, heapUsedMB: 0, heapTotalMB: 0, thresholdPercent: 85 }).healthy,
          heapUsedMB: getValue(memoryHealth, { healthy: false, totalGB: 0, freeGB: 0, usedPercent: 100, heapUsedMB: 0, heapTotalMB: 0, thresholdPercent: 85 }).heapUsedMB,
          heapTotalMB: getValue(memoryHealth, { healthy: false, totalGB: 0, freeGB: 0, usedPercent: 100, heapUsedMB: 0, heapTotalMB: 0, thresholdPercent: 85 }).heapTotalMB,
          rssMB: Math.round(process.memoryUsage().rss / 1024 / 1024 * 100) / 100,
        },
        cpu: {
          healthy: getValue(cpuHealth, { healthy: false, loadAverage: [0,0,0], cpus: 1, loadPerCPU: 0, threshold: 2.0 }).healthy,
          loadAverage: getValue(cpuHealth, { healthy: false, loadAverage: [0,0,0], cpus: 1, loadPerCPU: 0, threshold: 2.0 }).loadAverage,
          loadPerCPU: getValue(cpuHealth, { healthy: false, loadAverage: [0,0,0], cpus: 1, loadPerCPU: 0, threshold: 2.0 }).loadPerCPU,
        },
        certificates: {
          healthy: getValue(certHealth, { healthy: false, certificates: [], soonestExpiryDays: -1 }).healthy,
          soonestExpiryDays: getValue(certHealth, { healthy: false, certificates: [], soonestExpiryDays: -1 }).soonestExpiryDays,
          count: getValue(certHealth, { healthy: false, certificates: [], soonestExpiryDays: -1 }).certificates?.length || 0,
        },
      },
    };

    // Determine overall health status
    // Note: In production, Redis is mandatory for distributed revocation and rate limiting, so its health is critical.
    const criticalChecks = [
      checks.mongodb.healthy,
      checks.system.disk.healthy,
      checks.system.memory.healthy,
      checks.system.cpu.healthy,
    ];

    if (env.NODE_ENV === 'production') {
      criticalChecks.push(checks.redis.healthy);
    }

    const degradedChecks = [
      !checks.externalApis.datagov.healthy,
      !checks.system.certificates.healthy,
      ...(checks.externalApis.mlService ? [!checks.externalApis.mlService.healthy] : []),
    ];

    const allCriticalHealthy = criticalChecks.every(c => c === true);
    const anyDegraded = degradedChecks.some(c => c === true);

    // Record Prometheus service dependency health metrics (Section J)
    updateDependencyHealth('mongodb', checks.mongodb.healthy);
    updateDependencyHealth('redis', checks.redis.healthy);
    updateDependencyHealth('system_disk', checks.system.disk.healthy);
    updateDependencyHealth('system_memory', checks.system.memory.healthy);
    updateDependencyHealth('system_cpu', checks.system.cpu.healthy);
    updateDependencyHealth('external_datagov', checks.externalApis.datagov.healthy);
    if (checks.externalApis.mlService) {
      updateDependencyHealth('ml_service', checks.externalApis.mlService.healthy);
    }

    let status: 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';
    let statusCode: number;

    if (allCriticalHealthy && !anyDegraded) {
      status = 'HEALTHY';
      statusCode = 200;
    } else if (allCriticalHealthy && anyDegraded) {
      status = 'DEGRADED';
      statusCode = 200;
    } else {
      status = 'UNHEALTHY';
      statusCode = 503;
    }

    res.status(statusCode).json({
      status,
      service: 'AFIS Backend',
      version: env.APP_VERSION,
      timestamp: new Date().toISOString(),
      correlationId,
      checks,
      uptime: process.uptime(),
      checkDurationMs: Date.now() - startTime,
    });
  } catch (error: any) {
    res.status(503).json({
      status: 'UNHEALTHY',
      service: 'AFIS Backend',
      version: env.APP_VERSION,
      timestamp: new Date().toISOString(),
      correlationId,
      error: error.message,
      checkDurationMs: Date.now() - startTime,
    });
  }
});

// Basic health (legacy)
app.get('/health', (_req, res) => {
  const correlationId = generateCorrelationId();

  res.status(200).json({
    status: 'OK',
    service: 'AFIS Backend',
    version: env.APP_VERSION,
    timestamp: new Date().toISOString(),
    correlationId,
  });
});

// ─── API ROUTES ───────────────────────────────────────────────
app.use('/api/auth',       authRoutes);
app.use('/api/freight',    freightRoutes);
app.use('/api/wagons',     wagonRoutes);
app.use('/api/rakes',      rakeRoutes);
app.use('/api/routes',     routeRoutes);
app.use('/api/simulation', simulationRoutes);
app.use('/api/demand',     demandRoutes);
app.use('/api/analytics',  analyticsRoutes);
app.use('/api/alerts',       alertRoutes);
app.use('/api/ai',           aiRoutes);
app.use('/api/weather',      weatherRoutes);
app.use('/api/optimization', optimizationRoutes);
app.use('/api/events',       eventRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/operations',   operationsRoutes);
app.use('/api/geo',          geoRoutes);
app.use('/api/datasets',     datasetRoutes);
app.use('/api/company',      companyRoutes);
app.use('/api/payments',     paymentRoutes);
app.use('/api/documents',    documentRoutes);
if (devOutboxEnabled()) {
  logger.warn('DEV OUTBOX ENABLED: /api/dev/outbox exposes stub (undelivered) emails to loopback clients. Development only.');
  app.use('/api/dev', devOutboxRoutes);
}

// ─── METRICS ENDPOINT (Prometheus) ─────────────────────────────
app.get('/metrics', metricsEndpoint);

// ─── API DOCUMENTATION (Swagger/OpenAPI) ───────────────────────
setupSwagger(app);

// ─── ERROR HANDLING ───────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// ─── BOOT ─────────────────────────────────────────────────────
const startServer = async (): Promise<void> => {
  await connectDB();

  // Initialize scheduled jobs
  if (env.ENABLE_SCHEDULED_JOBS) {
    initGovDataSyncJob();     // Government data sync daily at 2 AM
    initWeatherPollingJob(); // Weather polling every 30 minutes
  } else {
    logger.warn('Scheduled jobs disabled (ENABLE_SCHEDULED_JOBS=false): no data sync, weather polling or alert checks');
  }

  // Create HTTP server and attach Socket.io
  const httpServer = createServer(app);
  initSocketServer(httpServer);

  const server = httpServer.listen(PORT, () => {
    logger.info(`AFIS Backend running on http://localhost:${PORT}`);
    logger.info(`Environment: ${env.NODE_ENV}`);
    logger.info(`CORS allowed origin: ${env.FRONTEND_URL}`);
    logger.info(`WebSocket server initialized`);
    logger.info(`Metrics endpoint: http://localhost:${PORT}/metrics`);
  });

  if (env.ENABLE_SCHEDULED_JOBS) {
    setInterval(checkAndGenerateAlerts, 10 * 60 * 1000);
    // Offer reminders/deadlines and re-evaluation of waiting bookings (AFIS records only).
    setInterval(() => {
      runFollowUpCycle().catch((err) => logger.error('Offer follow-up cycle failed:', { message: err?.message }));
    }, env.REEVALUATION_INTERVAL_MINUTES * 60 * 1000);
  }

  // Graceful shutdown handlers
  const shutdown = async (signal: string) => {
    logger.info(`${signal} received, starting graceful shutdown...`);

    // Stop accepting new connections
    server.close(async () => {
      logger.info('HTTP server closed');

      // Close Socket.io
      await shutdownSocketServer();

      // Close Redis connection
      await disconnectRedis();

      // Close database connections
      await gracefulShutdown();

      logger.info('Graceful shutdown complete');
      process.exit(0);
    });

    // Force shutdown after 30 seconds
    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 30000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
};

if (process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    logger.error('Server failed to start:', err);
    process.exit(1);
  });
}

export default app;