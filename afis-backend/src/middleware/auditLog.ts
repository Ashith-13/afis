/**
 * auditLog.ts
 * Audit Logging Middleware for Government-Grade Compliance
 * Logs all mutating operations with before/after state for tamper-evident audit trail
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import AuditLog, { IAuditLog } from '../models/AuditLog';
import logger from '../utils/logger';

// Global hash chain for tamper detection
let lastHash: string = '0'.repeat(64);

/**
 * Generate SHA-256 hash of log entry for tamper detection
 */
function generateHash(entry: Partial<IAuditLog>): string {
  const hashInput = JSON.stringify({
    correlationId: entry.correlationId,
    timestamp: entry.timestamp,
    userId: entry.userId,
    action: entry.action,
    resource: entry.resource,
    resourceId: entry.resourceId,
    before: entry.before,
    after: entry.after,
    previousHash: lastHash,
  }, Object.keys(entry).sort()); // Deterministic key ordering

  return crypto.createHash('sha256').update(hashInput).digest('hex');
}

/**
 * Generate correlation ID for request tracing
 */
function generateCorrelationId(): string {
  return `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
}

/**
 * Generate device fingerprint from request headers
 */
function generateDeviceFingerprint(req: Request): string {
  const components = [
    req.headers['user-agent'] || '',
    req.headers['accept-language'] || '',
    req.headers['accept-encoding'] || '',
    req.ip || '',
  ];
  return crypto.createHash('sha256').update(components.join('|')).digest('hex').substring(0, 16);
}

/**
 * Sanitize sensitive data from request/response
 */
function sanitizeData(data: any, sensitiveFields: string[] = []): any {
  if (!data || typeof data !== 'object') return data;

  const defaultSensitive = [
    'password', 'token', 'secret', 'key', 'authorization',
    'creditCard', 'ssn', 'aadhar', 'pan', 'bankAccount',
    'jwt', 'refreshToken', 'accessToken',
  ];

  const allSensitive = [...new Set([...defaultSensitive, ...sensitiveFields])];
  const result = Array.isArray(data) ? [...data] : { ...data };

  for (const key of Object.keys(result)) {
    if (allSensitive.some(s => key.toLowerCase().includes(s.toLowerCase()))) {
      result[key] = '[REDACTED]';
    } else if (typeof result[key] === 'object' && result[key] !== null) {
      result[key] = sanitizeData(result[key], sensitiveFields);
    }
  }

  return result;
}

/**
 * Determine compliance flags based on resource and action
 */
function getComplianceFlags(resource: string, action: string, data?: any): string[] {
  const flags: string[] = [];

  // PII-containing resources
  if (['User', 'FreightRequest', 'Wagon'].includes(resource)) {
    flags.push('PII');
  }

  // Financial/sensitive operations
  if (['APPROVE', 'REJECT', 'CREATE', 'UPDATE'].includes(action)) {
    if (resource === 'FreightRequest' && data?.quantity) {
      flags.push('FINANCIAL');
    }
  }

  // Export operations always flagged
  if (action === 'EXPORT') {
    flags.push('SENSITIVE');
  }

  return flags;
}

/**
 * Determine retention category
 */
function getRetentionCategory(resource: string, action: string): 'standard' | 'extended' | 'permanent' {
  // Permanent: User management, security events
  if (resource === 'User' && ['CREATE', 'DELETE', 'LOGIN', 'LOGOUT'].includes(action)) {
    return 'permanent';
  }

  // Extended: Financial, approval workflows
  if (['FreightRequest', 'Route', 'Analytics'].includes(resource) &&
      ['CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'REJECT'].includes(action)) {
    return 'extended';
  }

  return 'standard';
}

/**
 * Capture response body for audit logging
 */
function captureResponseBody(res: Response, next: NextFunction): void {
  const originalSend = res.send.bind(res);

  res.send = function (body?: any): Response {
    (res as any).auditResponseBody = body;
    return originalSend(body);
  };

  next();
}

/**
 * Audit logging middleware
 * Logs all mutating operations (POST, PUT, PATCH, DELETE) with before/after state
 */
export const auditLog = (options: {
  sensitiveFields?: string[];
  excludePaths?: string[];
  captureRequestBody?: boolean;
  captureResponseBody?: boolean;
} = {}) => {
  const {
    sensitiveFields = [],
    excludePaths = ['/health', '/metrics', '/api/docs', '/api/auth/login', '/api/auth/refresh'],
    captureRequestBody = true,
    captureResponseBody = true,
  } = options;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Skip excluded paths
    if (excludePaths.some(path => req.path.startsWith(path))) {
      return next();
    }

    // Only audit mutating operations and sensitive reads
    const mutatingMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const isMutating = mutatingMethods.includes(req.method);
    const isSensitiveRead = req.method === 'GET' && req.path.includes('/export');

    if (!isMutating && !isSensitiveRead) {
      return next();
    }

    const correlationId = generateCorrelationId();
    const startTime = Date.now();

    // Capture request body
    let requestBody: any;
    if (captureRequestBody && req.body && Object.keys(req.body).length > 0) {
      requestBody = sanitizeData(req.body, sensitiveFields);
    }

    // Capture query params
    const queryParams = sanitizeData(req.query, sensitiveFields);

    // Store original resource state for UPDATE/DELETE operations
    let beforeState: Record<string, any> | undefined;

    // For UPDATE/DELETE, we need to fetch the current state before modification
    // This is a simplified approach - in production, you'd want to hook into the controller
    if (['PUT', 'PATCH', 'DELETE'].includes(req.method) && req.params.id) {
      // Preserve beforeState if already populated, otherwise initialize
      if ((req as any).auditBeforeState === undefined) {
        (req as any).auditBeforeState = undefined;
      }
    }

    // Capture response
    if (captureResponseBody) {
      const originalSend = res.send.bind(res);
      res.send = function (body?: any): Response {
        (res as any).auditResponseBody = body;
        return originalSend(body);
      };
    }

    // Generate device fingerprint
    const deviceFingerprint = generateDeviceFingerprint(req);

    // Attach audit context to request for controllers to use
    (req as any).auditContext = {
      correlationId,
      startTime,
      requestBody,
      queryParams,
      deviceFingerprint,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };

    // Hook into response finish to log after response is sent
    res.on('finish', async () => {
      try {
        // Skip if response indicates error (will be logged by error handler)
        if (res.statusCode >= 500) return;

        const user = (req as any).user;
        const auditContext = (req as any).auditContext;
        const beforeState = (req as any).auditBeforeState;
        const afterState = (res as any).auditResponseBody;

        if (!auditContext) return;

        const resource = extractResourceFromPath(req.path);
        const action = mapMethodToAction(req.method, req.path);

        const complianceFlags = getComplianceFlags(resource, action, requestBody);
        const retentionCategory = getRetentionCategory(resource, action);

        const logEntry: Partial<IAuditLog> = {
          correlationId: auditContext.correlationId,
          timestamp: new Date(auditContext.startTime),
          userId: user?.id,
          userRole: user?.role,
          userEmail: user?.email,
          ipAddress: auditContext.ipAddress,
          userAgent: auditContext.userAgent,
          deviceFingerprint: auditContext.deviceFingerprint,
          action,
          resource,
          resourceId: req.params.id,
          before: beforeState ? sanitizeData(beforeState, sensitiveFields) : undefined,
          after: afterState ? sanitizeData(afterState, sensitiveFields) : undefined,
          changedFields: beforeState && afterState ? getChangedFields(beforeState, afterState) : undefined,
          method: req.method,
          endpoint: req.path,
          queryParams: auditContext.queryParams,
          requestBody: auditContext.requestBody,
          responseStatus: res.statusCode,
          businessContext: extractBusinessContext(req, afterState),
          complianceFlags,
          retentionCategory,
          previousHash: lastHash,
        };

        // Generate hash for tamper detection
        logEntry.hash = generateHash(logEntry);
        lastHash = logEntry.hash;

        // Async write (fire and forget with error handling)
        AuditLog.create(logEntry).catch(err => {
          logger.error('Audit log write failed:', err);
        });
      } catch (err) {
        logger.error('Audit logging error:', err);
      }
    });

    next();
  };
};

/**
 * Extract resource name from request path
 */
export function extractResourceFromPath(path: string): string {
  const segments = path.split('/').filter(Boolean);
  let resourceIndex = 0;
  if (segments[0] === 'api') {
    resourceIndex = segments[1] && /^v\d+$/i.test(segments[1]) ? 2 : 1;
  }
  const resource = segments[resourceIndex] || 'Unknown';

  // Map plural to singular
  const resourceMap: Record<string, string> = {
    'freight-requests': 'FreightRequest',
    'freight': 'FreightRequest',
    'wagons': 'Wagon',
    'rakes': 'Rake',
    'routes': 'Route',
    'users': 'User',
    'alerts': 'Alert',
    'analytics': 'Analytics',
    'simulations': 'Simulation',
    'ai': 'AIModel',
  };

  return resourceMap[resource] || resource.charAt(0).toUpperCase() + resource.slice(1);
}

/**
 * Map HTTP method to audit action
 */
export function mapMethodToAction(method: string, path: string): IAuditLog['action'] {
  if (path.includes('/login')) return 'LOGIN';
  if (path.includes('/logout')) return 'LOGOUT';
  if (path.includes('/approve')) return 'APPROVE';
  if (path.includes('/reject')) return 'REJECT';
  if (path.includes('/export')) return 'EXPORT';
  if (path.includes('/import')) return 'IMPORT';
  if (path.includes('/sync')) return 'SYNC';

  switch (method) {
    case 'POST': return 'CREATE';
    case 'GET': return 'READ';
    case 'PUT':
    case 'PATCH': return 'UPDATE';
    case 'DELETE': return 'DELETE';
    default: return 'OTHER';
  }
}

/**
 * Get changed fields between before and after states
 */
export function getChangedFields(before: Record<string, any>, after: Record<string, any>): string[] {
  const fields: string[] = [];
  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);

  for (const key of allKeys) {
    const beforeVal = JSON.stringify(before[key]);
    const afterVal = JSON.stringify(after[key]);
    if (beforeVal !== afterVal) {
      fields.push(key);
    }
  }

  return fields;
}

/**
 * Extract business context from request and response
 */
function extractBusinessContext(req: Request, responseBody: any): IAuditLog['businessContext'] {
  const context: IAuditLog['businessContext'] = {};

  // From params
  if (req.params.freightId) context.freightRequestId = req.params.freightId;
  if (req.params.wagonId) context.wagonId = req.params.wagonId;
  if (req.params.routeId) context.routeId = req.params.routeId;
  if (req.params.station) context.station = req.params.station;

  // From response body
  if (responseBody?.data) {
    const data = responseBody.data;
    if (data.freightRequestId) context.freightRequestId = data.freightRequestId;
    if (data.wagonId) context.wagonId = data.wagonId;
    if (data.routeId) context.routeId = data.routeId;
    if (data.commodity) context.commodity = data.commodity;
  }

  // From request body
  if (req.body) {
    if (req.body.commodity) context.commodity = req.body.commodity;
    if (req.body.sourceStation) context.station = req.body.sourceStation;
  }

  return Object.keys(context).length > 0 ? context : undefined;
}

/**
 * Helper to set before state in controller
 * Usage: setAuditBeforeState(req, existingDocument.toObject())
 */
export function setAuditBeforeState(req: Request, beforeState: Record<string, any>): void {
  (req as any).auditBeforeState = beforeState;
}

/**
 * Helper to add business context in controller
 * Usage: addAuditBusinessContext(req, { freightRequestId: '123', commodity: 'coal' })
 */
export function addAuditBusinessContext(req: Request, context: IAuditLog['businessContext']): void {
  const auditContext = (req as any).auditContext;
  if (auditContext) {
    auditContext.businessContext = { ...auditContext.businessContext, ...context };
  }
}

export default auditLog;