/**
 * prometheus.ts
 * Prometheus Metrics Collection for AFIS
 * Custom business and system metrics with HTTP endpoint
 */

import { Registry, Counter, Gauge, Histogram, Summary, collectDefaultMetrics } from 'prom-client';
import logger from '../utils/logger';
import env from '../config/env';

// Create a Registry to register the metrics
const register = new Registry();

// Add default Node.js metrics (CPU, memory, GC, etc.)
collectDefaultMetrics({ register, prefix: 'nodejs_' });

// Custom label names for consistent labeling
const COMMON_LABELS = ['service', 'environment'] as const;
const HTTP_LABELS = ['method', 'route', 'status_code'] as const;
const DB_LABELS = ['operation', 'collection', 'status'] as const;
const BUSINESS_LABELS = ['resource', 'action', 'status'] as const;

// ─────────────────────────────────────────────────────────────────
// HTTP Request Metrics
// ─────────────────────────────────────────────────────────────────

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: [...HTTP_LABELS, 'service', 'environment'],
  registers: [register],
});

export const httpRequestDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: [...HTTP_LABELS, 'service', 'environment'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

export const httpRequestSize = new Histogram({
  name: 'http_request_size_bytes',
  help: 'Size of HTTP request body in bytes',
  labelNames: ['method', 'route', 'service', 'environment'],
  buckets: [100, 500, 1000, 5000, 10000, 50000, 100000, 500000, 1000000],
  registers: [register],
});

export const httpResponseSize = new Histogram({
  name: 'http_response_size_bytes',
  help: 'Size of HTTP response body in bytes',
  labelNames: ['method', 'route', 'status_code', 'service', 'environment'],
  buckets: [100, 500, 1000, 5000, 10000, 50000, 100000, 500000, 1000000],
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// Database Metrics
// ─────────────────────────────────────────────────────────────────

export const dbOperationsTotal = new Counter({
  name: 'db_operations_total',
  help: 'Total number of database operations',
  labelNames: [...DB_LABELS, 'service', 'environment'],
  registers: [register],
});

export const dbOperationDuration = new Histogram({
  name: 'db_operation_duration_seconds',
  help: 'Duration of database operations in seconds',
  labelNames: [...DB_LABELS, 'service', 'environment'],
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

export const dbConnectionPool = new Gauge({
  name: 'db_connection_pool',
  help: 'Database connection pool status',
  labelNames: ['state', 'service', 'environment'], // state: available, in_use, waiting
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// External API Metrics
// ─────────────────────────────────────────────────────────────────

export const externalApiRequestsTotal = new Counter({
  name: 'external_api_requests_total',
  help: 'Total number of external API requests',
  labelNames: ['api', 'endpoint', 'status', 'service', 'environment'],
  registers: [register],
});

export const externalApiDuration = new Histogram({
  name: 'external_api_duration_seconds',
  help: 'Duration of external API calls in seconds',
  labelNames: ['api', 'endpoint', 'service', 'environment'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// Service Health & Error Metrics (Section J)
// ─────────────────────────────────────────────────────────────────

export const serviceErrorsTotal = new Counter({
  name: 'service_errors_total',
  help: 'Total number of service errors by type',
  labelNames: ['error_type', 'service', 'environment'],
  registers: [register],
});

export const serviceDependencyHealth = new Gauge({
  name: 'service_dependency_health',
  help: 'Health status of service dependencies (1 = healthy, 0 = unhealthy)',
  labelNames: ['dependency', 'service', 'environment'],
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// Business Metrics
// ─────────────────────────────────────────────────────────────────

export const freightRequestsTotal = new Counter({
  name: 'freight_requests_total',
  help: 'Total number of freight requests',
  labelNames: ['status', 'commodity', 'priority', 'service', 'environment'],
  registers: [register],
});

export const freightRequestDuration = new Histogram({
  name: 'freight_request_duration_seconds',
  help: 'Time from freight request creation to delivery',
  labelNames: ['commodity', 'priority', 'service', 'environment'],
  buckets: [3600, 7200, 14400, 28800, 86400, 172800, 604800, 2592000], // 1h to 30 days
  registers: [register],
});

export const wagonUtilization = new Gauge({
  name: 'wagon_utilization_percent',
  help: 'Current wagon utilization percentage',
  labelNames: ['wagon_type', 'zone', 'service', 'environment'],
  registers: [register],
});

export const wagonCount = new Gauge({
  name: 'wagon_count',
  help: 'Number of wagons by status and type',
  labelNames: ['status', 'wagon_type', 'zone', 'service', 'environment'],
  registers: [register],
});

export const rakeFormationsTotal = new Counter({
  name: 'rake_formations_total',
  help: 'Total number of rake formations',
  labelNames: ['status', 'service', 'environment'],
  registers: [register],
});

export const activeRakes = new Gauge({
  name: 'active_rakes',
  help: 'Number of currently active rakes',
  labelNames: ['service', 'environment'],
  registers: [register],
});

export const alertsTotal = new Counter({
  name: 'alerts_total',
  help: 'Total number of alerts generated',
  labelNames: ['severity', 'type', 'acknowledged', 'service', 'environment'],
  registers: [register],
});

export const activeAlerts = new Gauge({
  name: 'active_alerts',
  help: 'Number of currently active (unacknowledged) alerts',
  labelNames: ['severity', 'service', 'environment'],
  registers: [register],
});

export const simulationsTotal = new Counter({
  name: 'simulations_total',
  help: 'Total number of simulations run',
  labelNames: ['type', 'status', 'service', 'environment'],
  registers: [register],
});

export const simulationDuration = new Histogram({
  name: 'simulation_duration_seconds',
  help: 'Duration of digital twin simulations',
  labelNames: ['type', 'service', 'environment'],
  buckets: [1, 5, 10, 30, 60, 120, 300, 600, 1800, 3600],
  registers: [register],
});

export const aiPredictionsTotal = new Counter({
  name: 'ai_predictions_total',
  help: 'Total number of AI predictions made',
  labelNames: ['model', 'endpoint', 'status', 'service', 'environment'],
  registers: [register],
});

export const aiPredictionAccuracy = new Gauge({
  name: 'ai_prediction_accuracy',
  help: 'AI model prediction accuracy (0-1)',
  labelNames: ['model', 'version', 'service', 'environment'],
  registers: [register],
});

export const aiRecommendationsTotal = new Counter({
  name: 'ai_recommendations_total',
  help: 'Total number of AI recommendations generated',
  labelNames: ['type', 'accepted', 'service', 'environment'],
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// WebSocket Metrics
// ─────────────────────────────────────────────────────────────────

export const wsConnections = new Gauge({
  name: 'ws_connections_active',
  help: 'Number of active WebSocket connections',
  labelNames: ['role', 'service', 'environment'],
  registers: [register],
});

export const wsConnectionsTotal = new Counter({
  name: 'ws_connections_total',
  help: 'Total number of WebSocket connections',
  labelNames: ['status', 'role', 'service', 'environment'], // status: connected, disconnected, error
  registers: [register],
});

export const wsMessagesTotal = new Counter({
  name: 'ws_messages_total',
  help: 'Total number of WebSocket messages',
  labelNames: ['direction', 'event', 'service', 'environment'], // direction: sent, received
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// Cache/Redis Metrics
// ─────────────────────────────────────────────────────────────────

export const cacheOperationsTotal = new Counter({
  name: 'cache_operations_total',
  help: 'Total number of cache operations',
  labelNames: ['operation', 'status', 'service', 'environment'], // operation: get, set, del
  registers: [register],
});

export const cacheHitRate = new Gauge({
  name: 'cache_hit_rate',
  help: 'Cache hit rate (0-1)',
  labelNames: ['cache_name', 'service', 'environment'],
  registers: [register],
});

export const cacheSize = new Gauge({
  name: 'cache_size_bytes',
  help: 'Current cache size in bytes',
  labelNames: ['cache_name', 'service', 'environment'],
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// Authentication & Security Metrics
// ─────────────────────────────────────────────────────────────────

export const authAttemptsTotal = new Counter({
  name: 'auth_attempts_total',
  help: 'Total number of authentication attempts',
  labelNames: ['result', 'method', 'service', 'environment'], // result: success, failure, locked
  registers: [register],
});

export const activeSessions = new Gauge({
  name: 'active_sessions',
  help: 'Number of active user sessions',
  labelNames: ['role', 'service', 'environment'],
  registers: [register],
});

export const rateLimitExceeded = new Counter({
  name: 'rate_limit_exceeded_total',
  help: 'Total number of rate limit exceeded events',
  labelNames: ['endpoint', 'role', 'service', 'environment'],
  registers: [register],
});

export const tokenRefreshesTotal = new Counter({
  name: 'token_refreshes_total',
  help: 'Total number of token refreshes',
  labelNames: ['result', 'service', 'environment'], // result: success, failure
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// Job/Queue Metrics
// ─────────────────────────────────────────────────────────────────

export const jobsTotal = new Counter({
  name: 'jobs_total',
  help: 'Total number of background jobs processed',
  labelNames: ['job_name', 'status', 'service', 'environment'], // status: started, completed, failed
  registers: [register],
});

export const jobDuration = new Histogram({
  name: 'job_duration_seconds',
  help: 'Duration of background jobs',
  labelNames: ['job_name', 'service', 'environment'],
  buckets: [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 7200],
  registers: [register],
});

export const queueSize = new Gauge({
  name: 'queue_size',
  help: 'Current job queue size',
  labelNames: ['queue_name', 'service', 'environment'],
  registers: [register],
});

// ─────────────────────────────────────────────────────────────────
// System/Process Metrics (already collected by collectDefaultMetrics)
// ─────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────
// Metrics Middleware
// ─────────────────────────────────────────────────────────────────

import { Request, Response, NextFunction } from 'express';

const SERVICE_NAME = 'afis-backend';
const ENVIRONMENT = env.NODE_ENV;

/**
 * Express middleware to collect HTTP metrics
 */
export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startTime = process.hrtime.bigint();
  const requestSize = parseInt(req.headers['content-length'] || '0', 10);

  // Record request size
  httpRequestSize.observe(
    { method: req.method, route: normalizeRoute(req.route?.path || req.path), service: SERVICE_NAME, environment: ENVIRONMENT },
    requestSize
  );

  // Hook into response finish
  res.on('finish', () => {
    const endTime = process.hrtime.bigint();
    const duration = Number(endTime - startTime) / 1e9; // Convert to seconds
    const responseSize = parseInt(res.getHeader('content-length')?.toString() || '0', 10);
    const route = normalizeRoute(req.route?.path || req.path);

    httpRequestsTotal.inc({
      method: req.method,
      route,
      status_code: res.statusCode.toString(),
      service: SERVICE_NAME,
      environment: ENVIRONMENT,
    });

    httpRequestDuration.observe(
      { method: req.method, route, status_code: res.statusCode.toString(), service: SERVICE_NAME, environment: ENVIRONMENT },
      duration
    );

    httpResponseSize.observe(
      { method: req.method, route, status_code: res.statusCode.toString(), service: SERVICE_NAME, environment: ENVIRONMENT },
      responseSize
    );
  });

  next();
}

/**
 * Normalize route path for consistent metrics labels
 * Converts /api/freight/123 to /api/freight/:id
 */
function normalizeRoute(path: string): string {
  return path
    .replace(/\/[0-9a-fA-F]{24}/g, '/:id') // MongoDB ObjectId
    .replace(/\/[0-9]+/g, '/:id') // Numeric IDs
    .replace(/\/[^/]{32,}/g, '/:token') // Long tokens
    .replace(/\/[^/]{8}-[^/]{4}-[^/]{4}-[^/]{4}-[^/]{12}/g, '/:uuid'); // UUIDs
}

/**
 * Metrics endpoint for Prometheus scraping
 */
export async function metricsEndpoint(req: Request, res: Response): Promise<void> {
  try {
    res.set('Content-Type', register.contentType);
    const metrics = await register.metrics();
    res.send(metrics);
  } catch (err) {
    logger.error('Failed to generate metrics:', err);
    res.status(500).send('Failed to generate metrics');
  }
}

/**
 * Get metrics as JSON (for internal use)
 */
export async function getMetricsAsJson(): Promise<any> {
  return register.getMetricsAsJSON();
}

/**
 * Record business metric for freight request
 */
export function recordFreightRequest(status: string, commodity: string, priority: string): void {
  freightRequestsTotal.inc({
    status,
    commodity,
    priority,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record wagon utilization
 */
export function recordWagonUtilization(wagonType: string, zone: string, percent: number): void {
  wagonUtilization.set(
    { wagon_type: wagonType, zone, service: SERVICE_NAME, environment: ENVIRONMENT },
    percent
  );
}

/**
 * Record wagon count by status
 */
export function recordWagonCount(status: string, wagonType: string, zone: string, count: number): void {
  wagonCount.set(
    { status, wagon_type: wagonType, zone, service: SERVICE_NAME, environment: ENVIRONMENT },
    count
  );
}

/**
 * Record alert
 */
export function recordAlert(severity: string, type: string, acknowledged: boolean): void {
  alertsTotal.inc({
    severity,
    type,
    acknowledged: acknowledged.toString(),
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Update active alerts gauge
 */
export function updateActiveAlerts(severity: string, count: number): void {
  activeAlerts.set(
    { severity, service: SERVICE_NAME, environment: ENVIRONMENT },
    count
  );
}

/**
 * Record simulation
 */
export function recordSimulation(type: string, status: string, durationSeconds: number): void {
  simulationsTotal.inc({
    type,
    status,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });

  simulationDuration.observe(
    { type, service: SERVICE_NAME, environment: ENVIRONMENT },
    durationSeconds
  );
}

/**
 * Record AI prediction
 */
export function recordAIPrediction(model: string, endpoint: string, success: boolean): void {
  aiPredictionsTotal.inc({
    model,
    endpoint,
    status: success ? 'success' : 'error',
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Update AI model accuracy
 */
export function updateAIAccuracy(model: string, version: string, accuracy: number): void {
  aiPredictionAccuracy.set(
    { model, version, service: SERVICE_NAME, environment: ENVIRONMENT },
    accuracy
  );
}

/**
 * Record AI recommendation
 */
export function recordAIRecommendation(type: string, accepted: boolean): void {
  aiRecommendationsTotal.inc({
    type,
    accepted: accepted.toString(),
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record WebSocket connection
 */
export function recordWSConnection(role: string, status: 'connected' | 'disconnected' | 'error'): void {
  wsConnectionsTotal.inc({
    status,
    role,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });

  if (status === 'connected') {
    wsConnections.inc({ role, service: SERVICE_NAME, environment: ENVIRONMENT });
  } else if (status === 'disconnected') {
    wsConnections.dec({ role, service: SERVICE_NAME, environment: ENVIRONMENT });
  }
}

/**
 * Record WebSocket message
 */
export function recordWSMessage(direction: 'sent' | 'received', event: string): void {
  wsMessagesTotal.inc({
    direction,
    event,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record auth attempt
 */
export function recordAuthAttempt(result: 'success' | 'failure' | 'locked', method: string = 'password'): void {
  authAttemptsTotal.inc({
    result,
    method,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record rate limit exceeded
 */
export function recordRateLimitExceeded(endpoint: string, role: string): void {
  rateLimitExceeded.inc({
    endpoint,
    role,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record token refresh
 */
export function recordTokenRefresh(success: boolean): void {
  tokenRefreshesTotal.inc({
    result: success ? 'success' : 'failure',
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record background job
 */
export function recordJob(jobName: string, status: 'started' | 'completed' | 'failed', durationSeconds?: number): void {
  jobsTotal.inc({
    job_name: jobName,
    status,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });

  if (durationSeconds !== undefined && (status === 'completed' || status === 'failed')) {
    jobDuration.observe(
      { job_name: jobName, service: SERVICE_NAME, environment: ENVIRONMENT },
      durationSeconds
    );
  }
}

/**
 * Record database operation
 */
export function recordDBOperation(operation: string, collection: string, status: 'success' | 'error', durationSeconds: number): void {
  dbOperationsTotal.inc({
    operation,
    collection,
    status,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });

  dbOperationDuration.observe(
    { operation, collection, status, service: SERVICE_NAME, environment: ENVIRONMENT },
    durationSeconds
  );
}

/**
 * Record external API call
 */
export function recordExternalAPI(api: string, endpoint: string, status: 'success' | 'error', durationSeconds: number): void {
  externalApiRequestsTotal.inc({
    api,
    endpoint,
    status,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });

  externalApiDuration.observe(
    { api, endpoint, service: SERVICE_NAME, environment: ENVIRONMENT },
    durationSeconds
  );
}

/**
 * Record cache operation
 */
export function recordCacheOperation(operation: 'get' | 'set' | 'del', status: 'hit' | 'miss' | 'error'): void {
  cacheOperationsTotal.inc({
    operation,
    status,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Record service error by type (Section J)
 */
export function recordServiceError(errorType: string): void {
  serviceErrorsTotal.inc({
    error_type: errorType,
    service: SERVICE_NAME,
    environment: ENVIRONMENT,
  });
}

/**
 * Update dependency health status (Section J)
 */
export function updateDependencyHealth(dependency: string, isHealthy: boolean): void {
  serviceDependencyHealth.set(
    { dependency, service: SERVICE_NAME, environment: ENVIRONMENT },
    isHealthy ? 1 : 0
  );
}

export { register };
export default register;