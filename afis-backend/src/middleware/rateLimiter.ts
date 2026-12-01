/**
 * rateLimiter.ts
 * Per-User Rate Limiting Middleware with Redis
 * Supports different limits by role, endpoint, and operation type
 */

import { Request, Response, NextFunction } from 'express';
import Redis from 'ioredis';
import { sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import env from '../config/env';

// Rate limit configuration by role
interface RateLimitConfig {
  windowMs: number;       // Time window in milliseconds
  maxRequests: number;    // Max requests per window
  blockDurationMs?: number; // Optional block duration after limit exceeded
}

interface RateLimitRule {
  pathPattern: RegExp;
  methods?: string[];
  limits: Record<string, RateLimitConfig>; // By role: 'industry', 'operator', 'admin', 'anonymous'
  keyPrefix?: string;
}

// Default rate limit rules
const DEFAULT_RULES: RateLimitRule[] = [
  // Auth endpoints - stricter limits
  {
    pathPattern: /^\/api\/auth\/(login|register|refresh|resend-verification|verify-email)/,
    methods: ['POST', 'GET'],
    limits: {
      anonymous: { windowMs: 15 * 60 * 1000, maxRequests: 5, blockDurationMs: 15 * 60 * 1000 }, // 5 per 15 min
      industry: { windowMs: 15 * 60 * 1000, maxRequests: 10 },
      operator: { windowMs: 15 * 60 * 1000, maxRequests: 20 },
      admin: { windowMs: 15 * 60 * 1000, maxRequests: 50 },
    },
    keyPrefix: 'ratelimit:auth',
  },
  // Freight booking - write operations
  {
    pathPattern: /^\/api\/freight/,
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 10 },
      industry: { windowMs: 60 * 1000, maxRequests: 30 },
      operator: { windowMs: 60 * 1000, maxRequests: 100 },
      admin: { windowMs: 60 * 1000, maxRequests: 200 },
    },
    keyPrefix: 'ratelimit:freight:write',
  },
  // Freight reading - higher limits
  {
    pathPattern: /^\/api\/freight/,
    methods: ['GET'],
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 30 },
      industry: { windowMs: 60 * 1000, maxRequests: 100 },
      operator: { windowMs: 60 * 1000, maxRequests: 300 },
      admin: { windowMs: 60 * 1000, maxRequests: 1000 },
    },
    keyPrefix: 'ratelimit:freight:read',
  },
  // AI/ML endpoints - expensive operations
  {
    pathPattern: /^\/api\/ai/,
    methods: ['POST', 'GET'],
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 5 },
      industry: { windowMs: 60 * 1000, maxRequests: 20 },
      operator: { windowMs: 60 * 1000, maxRequests: 50 },
      admin: { windowMs: 60 * 1000, maxRequests: 100 },
    },
    keyPrefix: 'ratelimit:ai',
  },
  // Simulation - very expensive
  {
    pathPattern: /^\/api\/simulation/,
    methods: ['POST'],
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 1 },
      industry: { windowMs: 60 * 1000, maxRequests: 3 },
      operator: { windowMs: 60 * 1000, maxRequests: 10 },
      admin: { windowMs: 60 * 1000, maxRequests: 20 },
    },
    keyPrefix: 'ratelimit:simulation',
  },
  // Wagon/Route management
  {
    pathPattern: /^\/api\/(wagons|routes|rakes)/,
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 5 },
      industry: { windowMs: 60 * 1000, maxRequests: 10 },
      operator: { windowMs: 60 * 1000, maxRequests: 50 },
      admin: { windowMs: 60 * 1000, maxRequests: 100 },
    },
    keyPrefix: 'ratelimit:management:write',
  },
  {
    pathPattern: /^\/api\/(wagons|routes|rakes)/,
    methods: ['GET'],
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 30 },
      industry: { windowMs: 60 * 1000, maxRequests: 100 },
      operator: { windowMs: 60 * 1000, maxRequests: 300 },
      admin: { windowMs: 60 * 1000, maxRequests: 1000 },
    },
    keyPrefix: 'ratelimit:management:read',
  },
  // WebSocket connections
  {
    pathPattern: /^\/socket\.io/,
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 5 },
      industry: { windowMs: 60 * 1000, maxRequests: 10 },
      operator: { windowMs: 60 * 1000, maxRequests: 20 },
      admin: { windowMs: 60 * 1000, maxRequests: 50 },
    },
    keyPrefix: 'ratelimit:ws',
  },
  // Default catch-all
  {
    pathPattern: /.*/,
    limits: {
      anonymous: { windowMs: 60 * 1000, maxRequests: 60 },
      industry: { windowMs: 60 * 1000, maxRequests: 200 },
      operator: { windowMs: 60 * 1000, maxRequests: 500 },
      admin: { windowMs: 60 * 1000, maxRequests: 1000 },
    },
    keyPrefix: 'ratelimit:default',
  },
];

let redisClient: Redis | null = null;
let redisEnabled = false;
let redisInitPromise: Promise<Redis | null> | null = null;

/**
 * Initialize Redis client for rate limiting
 */
async function getRedisClient(): Promise<Redis | null> {
  if (redisClient && redisEnabled) return redisClient;
  if (redisInitPromise) return redisInitPromise;
  if (!env.REDIS_URL) {
    redisEnabled = false;
    return null;
  }

  redisInitPromise = (async () => {
    try {
      const redisUrl = env.REDIS_URL;
      if (!redisUrl) {
        redisEnabled = false;
        return null;
      }
      const client = new Redis(redisUrl, {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
        retryStrategy: (times) => {
          if (times > 3) return null;
          return Math.min(times * 200, 2000);
        },
      });

      client.on('error', (err) => {
        logger.debug('Rate limiter Redis error:', err.message);
        redisEnabled = false;
      });

      client.on('connect', () => {
        logger.info('Rate limiter Redis connected');
        redisEnabled = true;
      });

      await client.connect();
      redisEnabled = true;
      redisClient = client;
      return redisClient;
    } catch (err) {
      logger.warn('Rate limiter Redis not available, using in-memory fallback:', err);
      redisEnabled = false;
      return null;
    } finally {
      redisInitPromise = null;
    }
  })();

  return redisInitPromise;
}

// In-memory fallback store (for when Redis is unavailable)
const memoryStore = new Map<string, { count: number; resetAt: number; blockedUntil?: number }>();

/**
 * Clean expired entries from memory store
 */
function cleanMemoryStore(): void {
  const now = Date.now();
  for (const [key, value] of memoryStore.entries()) {
    if (value.resetAt < now && (!value.blockedUntil || value.blockedUntil < now)) {
      memoryStore.delete(key);
    }
  }
}

// Periodic cleanup
setInterval(cleanMemoryStore, 5 * 60 * 1000); // Every 5 minutes

/**
 * Find matching rate limit rule for request
 */
function findMatchingRule(path: string, method: string): RateLimitRule {
  for (const rule of DEFAULT_RULES) {
    if (rule.pathPattern.test(path)) {
      if (!rule.methods || rule.methods.includes(method)) {
        return rule;
      }
    }
  }
  return DEFAULT_RULES[DEFAULT_RULES.length - 1]; // Default rule
}

/**
 * Get user role for rate limiting
 */
function getUserRole(req: Request): string {
  if (!req.user) return 'anonymous';
  return req.user.role || 'anonymous';
}

/**
 * Generate rate limit key
 */
function generateRateLimitKey(req: Request, rule: RateLimitRule): string {
  const role = getUserRole(req);
  const userId = req.user?._id || req.ip || 'unknown';
  const prefix = rule.keyPrefix || 'ratelimit';
  return `${prefix}:${role}:${userId}:${req.method}:${req.path}`;
}

/**
 * Check and increment rate limit using Redis
 */
async function checkRateLimitRedis(
  key: string,
  config: RateLimitConfig
): Promise<{ allowed: boolean; remaining: number; resetAt: number; blockedUntil?: number }> {
  const redis = await getRedisClient();
  if (!redis) {
    throw new Error('Redis not available');
  }

  const now = Date.now();
  const windowSec = Math.ceil(config.windowMs / 1000);
  const resetAt = now + config.windowMs;

  // Lua script for atomic check-and-increment
  const script = `
    local key = KEYS[1]
    local limit = tonumber(ARGV[1])
    local window = tonumber(ARGV[2])
    local now = tonumber(ARGV[3])
    local blockDuration = tonumber(ARGV[4]) or 0

    -- Check if blocked
    local blockedUntil = redis.call('GET', key .. ':blocked')
    if blockedUntil and tonumber(blockedUntil) > now then
      return {0, 0, tonumber(blockedUntil), tonumber(blockedUntil)}
    end

    -- Get current count
    local current = redis.call('GET', key)
    local count = current and tonumber(current) or 0

    if count >= limit then
      -- Limit exceeded
      if blockDuration > 0 then
        local blockUntil = now + blockDuration
        redis.call('SET', key .. ':blocked', blockUntil, 'EX', math.ceil(blockDuration / 1000))
        return {0, 0, now + window, blockUntil}
      end
      return {0, 0, now + window, 0}
    end

    -- Increment counter
    local newCount = redis.call('INCR', key)
    if newCount == 1 then
      redis.call('EXPIRE', key, window)
    end

    local ttl = redis.call('TTL', key)
    return {1, limit - newCount, now + (ttl * 1000), 0}
  `;

  const result = await redis.eval(
    script,
    1,
    key,
    config.maxRequests.toString(),
    windowSec.toString(),
    now.toString(),
    (config.blockDurationMs || 0).toString()
  ) as [number, number, number, number];

  return {
    allowed: result[0] === 1,
    remaining: Math.max(0, result[1]),
    resetAt: result[2],
    blockedUntil: result[3] > 0 ? result[3] : undefined,
  };
}

/**
 * Check and increment rate limit using in-memory store
 */
function checkRateLimitMemory(
  key: string,
  config: RateLimitConfig
): { allowed: boolean; remaining: number; resetAt: number; blockedUntil?: number } {
  const now = Date.now();
  const resetAt = now + config.windowMs;

  let entry = memoryStore.get(key);

  // Check if blocked
  if (entry?.blockedUntil && entry.blockedUntil > now) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: entry.resetAt,
      blockedUntil: entry.blockedUntil,
    };
  }

  // Reset if window expired
  if (!entry || entry.resetAt < now) {
    entry = { count: 0, resetAt };
    memoryStore.set(key, entry);
  }

  // Check limit
  if (entry.count >= config.maxRequests) {
    const blockedUntil = config.blockDurationMs ? now + config.blockDurationMs : undefined;
    if (blockedUntil) {
      entry.blockedUntil = blockedUntil;
    }
    return {
      allowed: false,
      remaining: 0,
      resetAt: entry.resetAt,
      blockedUntil,
    };
  }

  // Increment
  entry.count++;
  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - entry.count),
    resetAt: entry.resetAt,
  };
}

/**
 * Main rate limiter middleware
 */
export const rateLimiter = (customRules?: RateLimitRule[]) => {
  const rules = customRules || DEFAULT_RULES;

  // Initialize Redis on first use
  getRedisClient().catch(() => {});

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Skip health checks and metrics
    if (req.path.startsWith('/health') || req.path.startsWith('/metrics')) {
      return next();
    }

    try {
      const rule = findMatchingRule(req.path, req.method);
      const role = getUserRole(req);
      const config = rule.limits[role] || rule.limits.anonymous || rules[rules.length - 1].limits.anonymous!;
      const key = generateRateLimitKey(req, rule);

      if (!redisEnabled && env.REDIS_URL) {
        await getRedisClient().catch(() => {});
      }

      let result;
      if (redisEnabled) {
        try {
          result = await checkRateLimitRedis(key, config);
        } catch (err) {
          logger.warn('Redis rate limit check failed, falling back to memory:', err);
          result = checkRateLimitMemory(key, config);
        }
      } else {
        result = checkRateLimitMemory(key, config);
      }

      // Set rate limit headers
      res.setHeader('X-RateLimit-Limit', config.maxRequests);
      res.setHeader('X-RateLimit-Remaining', result.remaining);
      res.setHeader('X-RateLimit-Reset', new Date(result.resetAt).toISOString());

      if (result.blockedUntil) {
        res.setHeader('X-RateLimit-Blocked-Until', new Date(result.blockedUntil).toISOString());
        res.setHeader('Retry-After', Math.ceil((result.blockedUntil - Date.now()) / 1000));
      }

      if (!result.allowed) {
        logger.warn(`Rate limit exceeded: ${key} (role: ${role}, method: ${req.method}, path: ${req.path})`);
        sendError(
          res,
          'Too many requests. Please try again later.',
          429,
          {
            limit: config.maxRequests,
            windowMs: config.windowMs,
            resetAt: result.resetAt,
            blockedUntil: result.blockedUntil,
          }
        );
        return;
      }

      next();
    } catch (err) {
      logger.error('Rate limiter error:', err);
      // Fail open - allow request through if rate limiter fails
      next();
    }
  };
};

/**
 * Create custom rate limiter for specific endpoints
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: Request) => string;
  skipSuccessfulRequests?: boolean;
  skipFailedRequests?: boolean;
  blockDurationMs?: number;
}) {
  const { windowMs, maxRequests, keyGenerator, blockDurationMs } = options;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = keyGenerator ? keyGenerator(req) : `custom:${req.ip}:${req.path}`;
    const config: RateLimitConfig = { windowMs, maxRequests, blockDurationMs };

    if (!redisEnabled && env.REDIS_URL) {
      await getRedisClient().catch(() => {});
    }

    let result;
    if (redisEnabled) {
      try {
        result = await checkRateLimitRedis(key, config);
      } catch {
        result = checkRateLimitMemory(key, config);
      }
    } else {
      result = checkRateLimitMemory(key, config);
    }

    res.setHeader('X-RateLimit-Limit', config.maxRequests);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    res.setHeader('X-RateLimit-Reset', new Date(result.resetAt).toISOString());

    if (!result.allowed) {
      sendError(res, 'Rate limit exceeded', 429);
      return;
    }

    next();
  };
}

/**
 * Get current rate limit status for a user/key (for dashboard/admin)
 */
export async function getRateLimitStatus(
  identifier: string,
  role: string,
  ruleKeyPrefix: string
): Promise<{ current: number; limit: number; remaining: number; resetAt: number } | null> {
  const key = `${ruleKeyPrefix}:${role}:${identifier}`;
  const rule = DEFAULT_RULES.find(r => r.keyPrefix === ruleKeyPrefix);
  const config = rule?.limits[role] || rule?.limits.anonymous;

  if (!config) return null;

  if (redisEnabled && redisClient) {
    try {
      const current = parseInt(await redisClient.get(key) || '0');
      const ttl = await redisClient.ttl(key);
      return {
        current,
        limit: config.maxRequests,
        remaining: Math.max(0, config.maxRequests - current),
        resetAt: Date.now() + (ttl > 0 ? ttl * 1000 : config.windowMs),
      };
    } catch {
      // Fall through to memory
    }
  }

  const entry = memoryStore.get(key);
  if (!entry) {
    return {
      current: 0,
      limit: config.maxRequests,
      remaining: config.maxRequests,
      resetAt: Date.now() + config.windowMs,
    };
  }

  return {
    current: entry.count,
    limit: config.maxRequests,
    remaining: Math.max(0, config.maxRequests - entry.count),
    resetAt: entry.resetAt,
  };
}

/**
 * Reset rate limit for a specific key (admin operation)
 */
export async function resetRateLimit(key: string): Promise<boolean> {
  if (redisEnabled && redisClient) {
    try {
      await redisClient.del(key, `${key}:blocked`);
      return true;
    } catch {
      // Fall through
    }
  }
  memoryStore.delete(key);
  memoryStore.delete(`${key}:blocked`);
  return true;
}

/**
 * Serialized rate limit rule for API responses
 */
export interface SerializedRateLimitRule {
  pathPattern: string;
  methods?: string[];
  limits: Record<string, { windowMs: number; maxRequests: number; blockDurationMs?: number }>;
  keyPrefix?: string;
}

/**
 * Get all rate limit rules (for admin dashboard)
 */
export function getRateLimitRules(): SerializedRateLimitRule[] {
  return DEFAULT_RULES.map(rule => ({
    pathPattern: rule.pathPattern.source,
    methods: rule.methods,
    limits: Object.fromEntries(
      Object.entries(rule.limits).map(([role, config]) => [
        role,
        { windowMs: config.windowMs, maxRequests: config.maxRequests, blockDurationMs: config.blockDurationMs },
      ])
    ),
    keyPrefix: rule.keyPrefix,
  }));
}

export default {
  rateLimiter,
  createRateLimiter,
  getRateLimitStatus,
  resetRateLimit,
  getRateLimitRules,
};