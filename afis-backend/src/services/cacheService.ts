/**
 * cacheService.ts
 * Redis-based caching service for AFIS
 * Provides get/set with TTL support, lazy initialization
 */

import Redis from 'ioredis';
import logger from '../utils/logger';
import env from '../config/env';

let redisClient: Redis | null = null;
let isInitialized = false;

async function getRedisClient(): Promise<Redis | null> {
  if (isInitialized) return redisClient;
  if (!env.REDIS_URL) {
    isInitialized = true;
    redisClient = null;
    return null;
  }

  try {
    const redisUrl = env.REDIS_URL;

    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
      retryStrategy: (times: number) => {
        if (times > 3) return null; // Stop retrying
        return Math.min(times * 200, 2000);
      },
    });

    redisClient.on('error', (err: Error) => {
      logger.debug('Redis connection error:', err.message);
    });

    redisClient.on('connect', () => {
      logger.info('Redis cache connected');
    });

    await redisClient.connect();
    isInitialized = true;
    return redisClient;
  } catch (err) {
    logger.warn('Redis cache not available, using no-op cache:', err instanceof Error ? err.message : 'Unknown error');
    isInitialized = true;
    redisClient = null;
    return null;
  }
}

export class CacheService {
  /**
   * Get value from cache
   */
  static async get<T>(key: string): Promise<T | null> {
    try {
      const client = await getRedisClient();
      if (!client) return null;

      const data = await client.get(key);
      if (!data) return null;

      return JSON.parse(data) as T;
    } catch (err) {
      logger.debug(`Cache get error for ${key}:`, err instanceof Error ? err.message : 'Unknown');
      return null;
    }
  }

  /**
   * Set value in cache with TTL (seconds)
   */
  static async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    try {
      const client = await getRedisClient();
      if (!client) return;

      await client.setex(key, ttlSeconds, JSON.stringify(value));
    } catch (err) {
      logger.debug(`Cache set error for ${key}:`, err instanceof Error ? err.message : 'Unknown');
    }
  }

  /**
   * Delete value from cache
   */
  static async delete(key: string): Promise<void> {
    try {
      const client = await getRedisClient();
      if (!client) return;

      await client.del(key);
    } catch (err) {
      logger.debug(`Cache delete error for ${key}:`, err instanceof Error ? err.message : 'Unknown');
    }
  }

  /**
   * Delete multiple keys by pattern
   */
  static async deletePattern(pattern: string): Promise<void> {
    try {
      const client = await getRedisClient();
      if (!client) return;

      let cursor = '0';
      do {
        const [newCursor, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        cursor = newCursor;
        if (keys.length > 0) {
          await client.del(...keys);
        }
      } while (cursor !== '0');
    } catch (err) {
      logger.debug(`Cache delete pattern error for ${pattern}:`, err instanceof Error ? err.message : 'Unknown');
    }
  }

  /**
   * Check if key exists
   */
  static async exists(key: string): Promise<boolean> {
    try {
      const client = await getRedisClient();
      if (!client) return false;

      const result = await client.exists(key);
      return result === 1;
    } catch (err) {
      logger.debug(`Cache exists error for ${key}:`, err instanceof Error ? err.message : 'Unknown');
      return false;
    }
  }

  /**
   * Get TTL for key
   */
  static async getTTL(key: string): Promise<number> {
    try {
      const client = await getRedisClient();
      if (!client) return -1;

      return await client.ttl(key);
    } catch (err) {
      logger.debug(`Cache TTL error for ${key}:`, err instanceof Error ? err.message : 'Unknown');
      return -1;
    }
  }

  /**
   * Increment counter
   */
  static async increment(key: string, ttlSeconds?: number): Promise<number> {
    try {
      const client = await getRedisClient();
      if (!client) return 0;

      const count = await client.incr(key);
      if (ttlSeconds && count === 1) {
        await client.expire(key, ttlSeconds);
      }
      return count;
    } catch (err) {
      logger.debug(`Cache increment error for ${key}:`, err instanceof Error ? err.message : 'Unknown');
      return 0;
    }
  }

  /**
   * Get or set pattern (compute if missing)
   */
  static async getOrSet<T>(
    key: string,
    compute: () => Promise<T>,
    ttlSeconds: number
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;

    const computed = await compute();
    await this.set(key, computed, ttlSeconds);
    return computed;
  }

  /**
   * Health check
   */
  static async healthCheck(): Promise<{ healthy: boolean; latency?: number }> {
    try {
      const client = await getRedisClient();
      if (!client) return { healthy: false };

      const start = Date.now();
      await client.ping();
      const latency = Date.now() - start;

      return { healthy: true, latency };
    } catch (err) {
      return { healthy: false };
    }
  }

  /**
   * Close connection
   */
  static async close(): Promise<void> {
    if (redisClient) {
      await redisClient.quit();
      redisClient = null;
      isInitialized = false;
    }
  }
}

export default CacheService;