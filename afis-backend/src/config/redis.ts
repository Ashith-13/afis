/**
 * redis.ts
 * Redis connection and health utilities for AFIS
 *
 * NOTE ON REDIS & SINGLE-INSTANCE LIMIT:
 * Redis is optional. If REDIS_URL is omitted or Redis is unreachable,
 * AFIS runs in single-instance mode (using in-memory caching and local WebSocket broadcast).
 * Single-instance limit: caching and Socket.io pub/sub do not synchronize across
 * multiple server instances unless Redis is configured.
 */

import Redis from 'ioredis';
import logger from '../utils/logger';
import env from './env';

let redisClient: Redis | null = null;

export const isRedisConfigured = (): boolean => {
  return Boolean(env.REDIS_URL);
};

export const getRedisClient = (): Redis | null => {
  if (!isRedisConfigured()) {
    return null;
  }

  if (!redisClient) {
    const redisUrl = env.REDIS_URL!;
    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => {
        if (times > 3) {
          logger.error('Redis connection failed after 3 retries');
          return null; // Stop retrying
        }
        return Math.min(times * 200, 2000);
      },
      enableReadyCheck: true,
      lazyConnect: true,
    });

    redisClient.on('connect', () => logger.info('Redis connected'));
    redisClient.on('error', (err) => logger.error('Redis error:', err));
    redisClient.on('close', () => logger.warn('Redis connection closed'));
    redisClient.on('reconnecting', () => logger.info('Redis reconnecting...'));
  }
  return redisClient;
};

export const connectRedis = async (): Promise<Redis | null> => {
  const client = getRedisClient();
  if (!client) return null;

  if (client.status === 'wait') {
    await client.connect();
  }
  return client;
};

export const disconnectRedis = async (): Promise<void> => {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
};

export const checkRedisHealth = async (): Promise<{ healthy: boolean; latency?: number; error?: string }> => {
  if (!isRedisConfigured()) {
    return { healthy: true, latency: 0, error: 'Redis not configured (single-instance mode)' };
  }

  try {
    const client = getRedisClient();
    if (!client) {
      return { healthy: false, latency: 0, error: 'Redis client is unavailable' };
    }
    const start = Date.now();
    let timeoutId: NodeJS.Timeout | undefined;
    await Promise.race([
      client.ping(),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Redis ping timed out after 2000ms')), 2000);
      }),
    ]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
    });
    const latency = Date.now() - start;
    return { healthy: true, latency };
  } catch (error: any) {
    return { healthy: false, error: error.message };
  }
};

export const getRedisStats = async (): Promise<{
  connected: boolean;
  memoryUsed?: string;
  memoryPeak?: string;
  keysCount?: number;
  connectedClients?: number;
  uptime?: number;
  error?: string;
}> => {
  if (!isRedisConfigured()) {
    return { connected: false, error: 'Redis not configured (single-instance mode)' };
  }

  try {
    const client = getRedisClient();
    if (!client || client.status !== 'ready') {
      return { connected: false, error: 'Not connected' };
    }

    const info = await client.info('memory');
    const clients = await client.info('clients');
    const stats = await client.info('stats');
    const keyspace = await client.info('keyspace');

    // Parse memory info
    const memoryUsed = info.match(/used_memory_human:(\S+)/)?.[1] || 'unknown';
    const memoryPeak = info.match(/used_memory_peak_human:(\S+)/)?.[1] || 'unknown';

    // Parse connected clients
    const connectedClients = parseInt(clients.match(/connected_clients:(\d+)/)?.[1] || '0', 10);

    // Parse uptime
    const uptime = parseInt(stats.match(/uptime_in_seconds:(\d+)/)?.[1] || '0', 10);

    // Parse keys count (sum across all databases)
    let keysCount = 0;
    const dbMatches = keyspace.matchAll(/db\d+:keys=(\d+)/g);
    for (const match of dbMatches) {
      keysCount += parseInt(match[1], 10);
    }

    return {
      connected: true,
      memoryUsed,
      memoryPeak,
      keysCount,
      connectedClients,
      uptime,
    };
  } catch (error: any) {
    return { connected: false, error: error.message };
  }
};

export default { getRedisClient, connectRedis, disconnectRedis, checkRedisHealth, getRedisStats, isRedisConfigured };