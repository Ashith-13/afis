/**
 * tokenRevocationService.ts
 * Distributed Access-Token Revocation Service for AFIS
 *
 * Implements token revocation tracking across multiple backend instances via Redis
 * with an explicit, single-instance in-memory fallback when REDIS_URL is unconfigured.
 *
 * OUTAGE POLICY:
 * When Redis is configured (required for multi-instance deployments), any connectivity
 * failure throws RevocationServiceUnavailableError, forcing callers to fail-closed
 * with HTTP 503 rather than silently allowing potentially revoked tokens.
 */

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getRedisClient, isRedisConfigured } from '../config/redis';
import { JwtPayload } from '../utils/jwt';
import logger from '../utils/logger';

export class RevocationServiceUnavailableError extends Error {
  constructor(message = 'Authentication verification service temporarily unavailable.') {
    super(message);
    this.name = 'RevocationServiceUnavailableError';
  }
}

// In-memory fallback stores for single-instance development/testing mode
const memoryRevokedJtis = new Map<string, number>(); // jti -> expiresAtMs
const memoryRevokedTokenHashes = new Map<string, number>(); // tokenHash -> expiresAtMs
const memoryUserRevokedAt = new Map<string, number>(); // userId -> revokedAtTimestampMs

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Clean up expired in-memory revocation entries
 */
function cleanupMemoryStores(): void {
  const now = Date.now();
  for (const [key, exp] of memoryRevokedJtis.entries()) {
    if (now >= exp) memoryRevokedJtis.delete(key);
  }
  for (const [key, exp] of memoryRevokedTokenHashes.entries()) {
    if (now >= exp) memoryRevokedTokenHashes.delete(key);
  }
}

/**
 * Revoke a single access token upon logout.
 * Computes remaining TTL based on exp claim so keys expire automatically.
 */
export async function revokeToken(token: string): Promise<void> {
  if (!token) return;

  let decoded: any = null;
  try {
    decoded = jwt.decode(token);
  } catch {
    // If token cannot be decoded, still hash and store briefly
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expSeconds = decoded && typeof decoded.exp === 'number' ? decoded.exp : nowSeconds + 900;
  const ttlSeconds = Math.max(1, expSeconds - nowSeconds);
  const tokenHash = hashToken(token);
  const jti = decoded && typeof decoded.jti === 'string' ? decoded.jti : undefined;

  const expMs = expSeconds * 1000;
  if (jti) {
    memoryRevokedJtis.set(jti, expMs);
  }
  memoryRevokedTokenHashes.set(tokenHash, expMs);
  cleanupMemoryStores();

  if (isRedisConfigured()) {
    const redis = getRedisClient();
    if (!redis) {
      throw new RevocationServiceUnavailableError('Redis configured but client unavailable for token revocation');
    }
    try {
      const pipeline = redis.pipeline();
      if (jti) {
        pipeline.set(`auth:revoked:jti:${jti}`, '1', 'EX', ttlSeconds);
      }
      pipeline.set(`auth:revoked:thash:${tokenHash}`, '1', 'EX', ttlSeconds);
      await pipeline.exec();
    } catch (err: any) {
      logger.error('Failed to write token revocation to Redis:', err);
      throw new RevocationServiceUnavailableError(`Failed to persist token revocation: ${err.message}`);
    }
  }
}

/**
 * Revoke all access tokens issued for a user prior to now.
 * Used during logout-all to invalidate all active sessions immediately.
 */
export async function revokeAllUserTokens(userId: string): Promise<void> {
  if (!userId) return;

  const nowMs = Date.now();
  memoryUserRevokedAt.set(userId, nowMs);

  // Max retention needed is the maximum access token TTL (default 15m, keep 24 hours to be safe)
  const ttlSeconds = 24 * 60 * 60;

  if (isRedisConfigured()) {
    const redis = getRedisClient();
    if (!redis) {
      throw new RevocationServiceUnavailableError('Redis configured but client unavailable for user revocation');
    }
    try {
      await redis.set(`auth:revoked:user:${userId}`, String(nowMs), 'EX', ttlSeconds);
    } catch (err: any) {
      logger.error(`Failed to write user revocation for ${userId} to Redis:`, err);
      throw new RevocationServiceUnavailableError(`Failed to persist user revocation: ${err.message}`);
    }
  }
}

/**
 * Check whether an access token has been revoked.
 * Checks both individual token revocation (by jti or token hash) and user-level logout-all timestamp.
 *
 * FAILS CLOSED: If Redis is configured but unreachable, throws RevocationServiceUnavailableError.
 */
export async function isTokenRevoked(token: string, preDecoded?: JwtPayload): Promise<boolean> {
  if (!token) return true;

  let decoded = preDecoded;
  if (!decoded) {
    try {
      decoded = jwt.decode(token) as JwtPayload;
    } catch {
      return false;
    }
  }

  const jti = decoded && typeof (decoded as any).jti === 'string' ? (decoded as any).jti : undefined;
  const userId = decoded && typeof decoded.id === 'string' ? decoded.id : undefined;
  const iatSeconds = decoded && typeof (decoded as any).iat === 'number' ? (decoded as any).iat : undefined;
  const iatMs = decoded && typeof (decoded as any).iatMs === 'number' ? (decoded as any).iatMs : undefined;
  const tokenHash = hashToken(token);

  // Derive issuance timestamp with millisecond resolution when available (fallback to integer seconds)
  const tokenIssuedAtMs = iatMs !== undefined
    ? iatMs
    : (iatSeconds !== undefined ? iatSeconds * 1000 : undefined);

  // Local in-memory check (fast-path and local defense-in-depth)
  const now = Date.now();
  if (jti && memoryRevokedJtis.has(jti)) {
    const exp = memoryRevokedJtis.get(jti)!;
    if (now < exp) return true;
    memoryRevokedJtis.delete(jti);
  }
  if (memoryRevokedTokenHashes.has(tokenHash)) {
    const exp = memoryRevokedTokenHashes.get(tokenHash)!;
    if (now < exp) return true;
    memoryRevokedTokenHashes.delete(tokenHash);
  }
  if (userId && memoryUserRevokedAt.has(userId)) {
    const userRevokedAtMs = memoryUserRevokedAt.get(userId)!;
    if (tokenIssuedAtMs !== undefined && tokenIssuedAtMs <= userRevokedAtMs) {
      return true;
    }
  }

  if (isRedisConfigured()) {
    const redis = getRedisClient();
    if (!redis) {
      throw new RevocationServiceUnavailableError('Redis is configured but client is unavailable');
    }

    try {
      const keysToCheck: string[] = [];
      if (jti) keysToCheck.push(`auth:revoked:jti:${jti}`);
      keysToCheck.push(`auth:revoked:thash:${tokenHash}`);
      if (userId) keysToCheck.push(`auth:revoked:user:${userId}`);

      const results = await redis.mget(...keysToCheck);

      let idx = 0;
      if (jti) {
        if (results[idx] !== null) return true;
        idx++;
      }
      if (results[idx] !== null) return true;
      idx++;

      if (userId && results[idx] !== null) {
        const userRevokedAtMs = parseInt(results[idx]!, 10);
        if (!isNaN(userRevokedAtMs) && tokenIssuedAtMs !== undefined) {
          // Token issued before or at user revocation timestamp is revoked
          if (tokenIssuedAtMs <= userRevokedAtMs) {
            return true;
          }
        }
      }

      return false;
    } catch (err: any) {
      if (err instanceof RevocationServiceUnavailableError) throw err;
      logger.error('Redis error during token revocation check:', err);
      throw new RevocationServiceUnavailableError(`Revocation store unavailable: ${err.message}`);
    }
  } else {
    return false;
  }
}

/**
 * Utility for tests: resets all revocation state
 */
export async function clearRevocationState(): Promise<void> {
  memoryRevokedJtis.clear();
  memoryRevokedTokenHashes.clear();
  memoryUserRevokedAt.clear();

  if (isRedisConfigured()) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const keys = await redis.keys('auth:revoked:*');
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } catch {
        // Ignore test cleanup errors
      }
    }
  }
}
