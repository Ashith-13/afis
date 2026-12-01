import { Request, Response, NextFunction } from 'express';
import { verifyToken, generateToken, JwtPayload } from '../utils/jwt';
import { sendError, sendSuccess } from '../utils/apiResponse';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import logger from '../utils/logger';
import crypto from 'crypto';
import env from '../config/env';
import {
  isTokenRevoked,
  revokeToken,
  RevocationServiceUnavailableError,
} from '../services/tokenRevocationService';
import { evaluateAccountAuthorization } from '../utils/authPolicy';
import { generateCustomerId } from '../utils/customerId';

/**
 * ARCHITECTURAL SPECIFICATION:
 * The primary, authoritative implementation for user registration, login, token refresh,
 * and session revocation is located in `src/controllers/authController.ts` using
 * persistent MongoDB collections (`RefreshToken`, `AuditLog`, `User`).
 *
 * This file (`src/middleware/auth.ts`) provides:
 * 1. `authenticate` and `optionalAuth` Express middleware for route authorization.
 * 2. In-process token blacklisting utility (`blacklistToken`).
 *    NOTE ON REVOCATION: In this stateless JWT architecture, access tokens remain cryptographically
 *    valid until their short expiration (default 15m). Process-local blacklisting does not synchronize
 *    across distributed instances without Redis. Session continuation is authoritatively revoked
 *    via persistent RefreshToken records in MongoDB.
 * 3. Backward-compatible exports for any legacy consumers.
 */

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload & {
        _id?: string;
        deviceId?: string;
        customerId?: string;
        /** From the user's database record, never from the client. */
        companyId?: string;
        companyRole?: 'owner' | 'admin' | 'member';
      };
    }
  }
}

// In-memory store for refresh tokens (use Redis in production)
// Map: userId -> Set of { token: string, deviceId: string, createdAt: Date, expiresAt: Date }
const refreshTokenStore = new Map<string, Array<{
  token: string;
  deviceId: string;
  createdAt: Date;
  expiresAt: Date;
  userAgent?: string;
  ip?: string;
}>>();

// Blacklisted access tokens (for logout/revocation)
const tokenBlacklist = new Set<string>();

// Token reuse detection store
const usedRefreshTokens = new Map<string, Date>(); // tokenHash -> usedAt

const REFRESH_TOKEN_TTL_DAYS = parseInt(env.JWT_REFRESH_EXPIRES_IN || '30d');
const MAX_CONCURRENT_SESSIONS = env.MAX_CONCURRENT_SESSIONS;
const REUSE_DETECTION_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Generate device ID from request
 */
function generateDeviceId(req: Request): string {
  const components = [
    req.headers['user-agent'] || '',
    req.headers['accept-language'] || '',
    req.ip || '',
  ];
  return crypto.createHash('sha256').update(components.join('|')).digest('hex').substring(0, 32);
}

/**
 * Hash token for secure storage
 */
function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Generate refresh token
 */
function generateRefreshToken(): string {
  return crypto.randomBytes(64).toString('hex');
}

/**
 * Store refresh token for user
 */
function storeRefreshToken(userId: string, refreshToken: string, deviceId: string, req: Request): void {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  const tokenEntry = {
    token: hashToken(refreshToken),
    deviceId,
    createdAt: now,
    expiresAt,
    userAgent: req.headers['user-agent'],
    ip: req.ip,
  };

  const userTokens = refreshTokenStore.get(userId) || [];

  // Remove expired tokens
  const validTokens = userTokens.filter(t => t.expiresAt > now);

  // Enforce max concurrent sessions
  if (validTokens.length >= MAX_CONCURRENT_SESSIONS) {
    // Remove oldest session
    validTokens.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    validTokens.shift();
    logger.warn(`Max sessions reached for user ${userId}, removed oldest session`);
  }

  validTokens.push(tokenEntry);
  refreshTokenStore.set(userId, validTokens);
}

/**
 * Validate and consume refresh token
 */
function validateRefreshToken(userId: string, refreshToken: string, deviceId: string): boolean {
  const tokenHash = hashToken(refreshToken);
  const userTokens = refreshTokenStore.get(userId) || [];

  const tokenEntry = userTokens.find(t =>
    t.token === tokenHash &&
    t.deviceId === deviceId &&
    t.expiresAt > new Date()
  );

  if (!tokenEntry) {
    return false;
  }

  // Check for token reuse (potential theft)
  const lastUsed = usedRefreshTokens.get(tokenHash);
  if (lastUsed && Date.now() - lastUsed.getTime() < REUSE_DETECTION_WINDOW_MS) {
    // Token reuse detected - revoke all sessions for this user
    logger.error(`TOKEN REUSE DETECTED for user ${userId} - revoking all sessions`);
    revokeAllUserSessions(userId);
    return false;
  }

  // Mark token as used
  usedRefreshTokens.set(tokenHash, new Date());

  // Clean old used tokens periodically
  if (usedRefreshTokens.size > 10000) {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [token, usedAt] of usedRefreshTokens.entries()) {
      if (usedAt.getTime() < cutoff) {
        usedRefreshTokens.delete(token);
      }
    }
  }

  return true;
}

/**
 * Revoke a specific refresh token
 */
function revokeRefreshToken(userId: string, refreshToken: string): boolean {
  const tokenHash = hashToken(refreshToken);
  const userTokens = refreshTokenStore.get(userId) || [];
  const index = userTokens.findIndex(t => t.token === tokenHash);

  if (index >= 0) {
    userTokens.splice(index, 1);
    refreshTokenStore.set(userId, userTokens);
    return true;
  }
  return false;
}

/**
 * Revoke all sessions for a user
 */
function revokeAllUserSessions(userId: string): void {
  refreshTokenStore.delete(userId);
}

/**
 * Blacklist access token
 */
export function blacklistToken(token: string): void {
  tokenBlacklist.add(token);
  revokeToken(token).catch((err) => {
    logger.warn('Failed to broadcast token revocation:', err);
  });
}

/**
 * Check if token is blacklisted in-memory
 */
function isTokenBlacklisted(token: string): boolean {
  return tokenBlacklist.has(token);
}

/**
 * Clean expired blacklisted tokens periodically
 */
setInterval(() => {
  // In production, use Redis with TTL instead
  if (tokenBlacklist.size > 50000) {
    tokenBlacklist.clear();
  }
}, 60 * 60 * 1000); // Every hour

/**
 * Main authentication middleware
 */
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      sendError(res, 'No token provided.', 401);
      return;
    }

    const token = authHeader.split(' ')[1];

    // Check distributed & in-memory token revocation
    try {
      const revoked = await isTokenRevoked(token);
      if (revoked || isTokenBlacklisted(token)) {
        sendError(res, 'Token has been revoked.', 401);
        return;
      }
    } catch (revErr: any) {
      if (
        revErr instanceof RevocationServiceUnavailableError ||
        revErr?.name === 'RevocationServiceUnavailableError'
      ) {
        sendError(res, 'Authentication verification service temporarily unavailable.', 503);
        return;
      }
      throw revErr;
    }

    const decoded = verifyToken(token);

    // Re-verify with decoded claims (userId & iat check for logoutAll)
    try {
      const revokedWithClaims = await isTokenRevoked(token, decoded);
      if (revokedWithClaims) {
        sendError(res, 'Token has been revoked.', 401);
        return;
      }
    } catch (revErr: any) {
      if (
        revErr instanceof RevocationServiceUnavailableError ||
        revErr?.name === 'RevocationServiceUnavailableError'
      ) {
        sendError(res, 'Authentication verification service temporarily unavailable.', 503);
        return;
      }
      throw revErr;
    }

    const user = await User.findById(decoded.id).select('+password'); // Include password hash if needed

    if (!user) {
      sendError(res, 'User no longer exists.', 401);
      return;
    }

    // Check account authorization policy
    const authDecision = evaluateAccountAuthorization(user);
    if (!authDecision.authorized) {
      sendError(res, authDecision.message || 'Access denied.', authDecision.httpStatus, { code: authDecision.code });
      return;
    }

    const membershipBlock = membershipDenial(user, decoded);
    if (membershipBlock) {
      sendError(res, membershipBlock.message, membershipBlock.status, { code: membershipBlock.code });
      return;
    }

    if (user.role === 'industry' && !user.customerId) {
      user.customerId = generateCustomerId();
      if (typeof user.save === 'function') {
        await user.save().catch(() => {});
      }
    }

    const deviceId = generateDeviceId(req);
    req.user = { ...decoded, _id: decoded.id, deviceId, customerId: user.customerId, ...companyClaims(user) };
    next();
  } catch (err: any) {
    if (err?.name === 'RevocationServiceUnavailableError') {
      sendError(res, 'Authentication verification service temporarily unavailable.', 503);
      return;
    }
    sendError(res, 'Invalid or expired token.', 401);
  }
};

/** Company membership taken from the stored user record (never from the client). */
function companyClaims(user: any): { companyId?: string; companyRole?: 'owner' | 'admin' | 'member' } {
  return {
    companyId: user?.companyId ? String(user.companyId) : undefined,
    companyRole: user?.companyRole || undefined,
  };
}

/**
 * Rejects removed company members and tokens issued before the last password change
 * (a password reset ends every existing session, with or without Redis).
 */
function membershipDenial(user: any, decoded: any): { status: number; message: string; code: string } | null {
  if (user?.membershipStatus === 'removed') {
    return { status: 403, message: 'This account has been removed from its company.', code: 'MEMBERSHIP_REMOVED' };
  }
  if (user?.passwordChangedAt && typeof decoded?.iat === 'number') {
    const changedAtSeconds = Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);
    if (decoded.iat < changedAtSeconds) {
      return { status: 401, message: 'Session ended after a password change. Please sign in again.', code: 'PASSWORD_CHANGED' };
    }
  }
  return null;
}

/**
 * Optional authentication - doesn't fail if no token
 */
export const optionalAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }

    const token = authHeader.split(' ')[1];

    const revoked = await isTokenRevoked(token).catch(() => false);
    if (revoked || isTokenBlacklisted(token)) {
      return next();
    }

    const decoded = verifyToken(token);
    const revokedWithClaims = await isTokenRevoked(token, decoded).catch(() => false);
    if (revokedWithClaims) {
      return next();
    }

    const user = await User.findById(decoded.id);

    if (user && evaluateAccountAuthorization(user).authorized && !membershipDenial(user, decoded)) {
      if (user.role === 'industry' && !user.customerId) {
        user.customerId = generateCustomerId();
        if (typeof user.save === 'function') {
          await user.save().catch(() => {});
        }
      }
      const deviceId = generateDeviceId(req);
      req.user = { ...decoded, _id: decoded.id, deviceId, customerId: user.customerId, ...companyClaims(user) };
    }
  } catch {
    // Ignore errors for optional auth
  }
  next();
};

/**
 * Login endpoint handler - generates access and refresh tokens
 */
export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      sendError(res, 'Email and password required.', 400);
      return;
    }

    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      sendError(res, 'Invalid credentials.', 401);
      return;
    }

    if (user.isActive === false) {
      sendError(res, 'Account is deactivated.', 403);
      return;
    }

    // Verify password (assuming User model has comparePassword method)
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      sendError(res, 'Invalid credentials.', 401);
      return;
    }

    const deviceId = generateDeviceId(req);
    const accessToken = generateToken(user);
    const refreshToken = generateRefreshToken();

    // Store refresh token
    storeRefreshToken(user._id.toString(), refreshToken, deviceId, req);

    // Update last login
    user.lastLoginAt = new Date();
    await user.save();

    logger.info(`User logged in: ${user.email} (${user.role}) from ${req.ip}`);

    sendSuccess(res, {
      user: {
        id: user._id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      tokens: {
        accessToken,
        refreshToken,
        expiresIn: env.JWT_EXPIRES_IN || '7d',
      },
    }, 'Login successful');
  } catch (error) {
    logger.error('Login error:', error);
    sendError(res, 'Login failed.', 500);
  }
};

/**
 * Refresh access token using refresh token
 */
export const refreshAccessToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      sendError(res, 'Refresh token required.', 400);
      return;
    }

    // We need to find which user this refresh token belongs to
    // In production, store userId with the token or use a token that encodes userId
    const tokenHash = hashToken(refreshToken);

    // Find user by scanning (inefficient - use Redis in production with userId index)
    let foundUserId: string | null = null;
    let foundDeviceId: string | null = null;

    for (const [userId, tokens] of refreshTokenStore.entries()) {
      const match = tokens.find(t => t.token === tokenHash && t.expiresAt > new Date());
      if (match) {
        foundUserId = userId;
        foundDeviceId = match.deviceId;
        break;
      }
    }

    if (!foundUserId || !foundDeviceId) {
      sendError(res, 'Invalid or expired refresh token.', 401);
      return;
    }

    // Validate refresh token (includes reuse detection)
    if (!validateRefreshToken(foundUserId, refreshToken, foundDeviceId)) {
      sendError(res, 'Refresh token validation failed.', 401);
      return;
    }

    const user = await User.findById(foundUserId);
    if (!user || user.isActive === false) {
      sendError(res, 'User not found or deactivated.', 401);
      return;
    }

    // Generate new tokens (rotate refresh token)
    const newAccessToken = generateToken(user);
    const newRefreshToken = generateRefreshToken();

    // Revoke old refresh token and store new one
    revokeRefreshToken(foundUserId, refreshToken);
    storeRefreshToken(foundUserId, newRefreshToken, foundDeviceId, req);

    sendSuccess(res, {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      expiresIn: env.JWT_EXPIRES_IN || '7d',
    }, 'Token refreshed');
  } catch (error) {
    logger.error('Token refresh error:', error);
    sendError(res, 'Token refresh failed.', 500);
  }
};

/**
 * Logout - revoke refresh token and blacklist access token
 */
export const logout = async (req: Request, res: Response): Promise<void> => {
  try {
    const { refreshToken } = req.body;
    const authHeader = req.headers.authorization;

    // Blacklist current access token
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const accessToken = authHeader.split(' ')[1];
      blacklistToken(accessToken);
    }

    // Revoke refresh token
    if (refreshToken && req.user) {
      revokeRefreshToken(req.user._id!, refreshToken);
      try {
        const tokenHash = hashToken(refreshToken);
        await RefreshToken.updateOne({ tokenHash }, { revokedAt: new Date() });
      } catch {
        // Fallback if DB unavailable
      }
    }

    logger.info(`User logged out: ${req.user?.email || 'unknown'}`);

    sendSuccess(res, null, 'Logged out successfully');
  } catch (error) {
    logger.error('Logout error:', error);
    sendError(res, 'Logout failed.', 500);
  }
};

/**
 * Logout from all devices
 */
export const logoutAll = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      sendError(res, 'Authentication required.', 401);
      return;
    }

    // Revoke all refresh tokens in-memory and in persistent store
    revokeAllUserSessions(req.user._id!);
    try {
      await RefreshToken.updateMany(
        { userId: req.user.id || req.user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
    } catch {
      // Fallback if DB unavailable
    }

    // Blacklist current access token
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const accessToken = authHeader.split(' ')[1];
      blacklistToken(accessToken);
    }

    logger.info(`User logged out from all devices: ${req.user.email}`);

    sendSuccess(res, null, 'Logged out from all devices');
  } catch (error) {
    logger.error('Logout all error:', error);
    sendError(res, 'Logout failed.', 500);
  }
};

/**
 * Get active sessions for current user
 */
export const getSessions = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      sendError(res, 'Authentication required.', 401);
      return;
    }

    const userTokens = refreshTokenStore.get(req.user._id!) || [];
    const now = new Date();

    const sessions = userTokens
      .filter(t => t.expiresAt > now)
      .map(t => ({
        deviceId: t.deviceId.substring(0, 8) + '...',
        userAgent: t.userAgent,
        ip: t.ip,
        createdAt: t.createdAt,
        expiresAt: t.expiresAt,
        current: t.deviceId === req.user?.deviceId,
      }));

    sendSuccess(res, { sessions });
  } catch (error) {
    logger.error('Get sessions error:', error);
    sendError(res, 'Failed to fetch sessions.', 500);
  }
};

/**
 * Revoke a specific session
 */
export const revokeSession = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      sendError(res, 'Authentication required.', 401);
      return;
    }

    const { deviceId } = req.body;

    if (!deviceId) {
      sendError(res, 'Device ID required.', 400);
      return;
    }

    const userTokens = refreshTokenStore.get(req.user._id!) || [];
    const tokenIndex = userTokens.findIndex(t => t.deviceId.startsWith(deviceId));

    if (tokenIndex >= 0) {
      userTokens.splice(tokenIndex, 1);
      refreshTokenStore.set(req.user._id!, userTokens);
      sendSuccess(res, null, 'Session revoked');
    } else {
      sendError(res, 'Session not found.', 404);
    }
  } catch (error) {
    logger.error('Revoke session error:', error);
    sendError(res, 'Failed to revoke session.', 500);
  }
};

export default {
  authenticate,
  optionalAuth,
  login,
  refreshAccessToken,
  logout,
  logoutAll,
  getSessions,
  revokeSession,
};