import { Request, Response, NextFunction } from 'express';
import { validationResult } from 'express-validator';
import crypto from 'crypto';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import AuditLog from '../models/AuditLog';
import { generateToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt';
import { sendSuccess, sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import env from '../config/env';
import { revokeToken, revokeAllUserTokens } from '../services/tokenRevocationService';
import emailService from '../services/emailService';
import { evaluateAccountAuthorization } from '../utils/authPolicy';
import { appendAuditDeadLetter } from '../utils/auditDeadLetter';
import { generateCustomerId } from '../utils/customerId';
import Company from '../models/Company';
import CompanyInvitation from '../models/CompanyInvitation';
import { updateMyCompany, decideCompany } from './companyController';
import {
  CompanyError,
  createRegistrationCompany,
  claimInvitation,
  releaseInvitation,
} from '../services/companyService';
import {
  normalizeCompanyName,
  normalizeTaxIdentifier,
  normalizeRegistrationNumber,
  canTransitionCompanyStatus,
  validateCompanyRejectionNotes,
} from '../utils/companyPolicy';

const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const getCookieOptions = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: (env.NODE_ENV === 'production' ? 'strict' : 'lax') as 'strict' | 'lax',
  path: '/api/auth',
  maxAge: REFRESH_TOKEN_TTL_MS,
});

const getClearCookieOptions = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: (env.NODE_ENV === 'production' ? 'strict' : 'lax') as 'strict' | 'lax',
  path: '/api/auth',
});

function getRefreshTokenFromRequest(req: Request): string | undefined {
  if (req.body && typeof req.body.refreshToken === 'string') {
    return req.body.refreshToken;
  }
  if ((req as any).cookies && (req as any).cookies.refreshToken) {
    return (req as any).cookies.refreshToken;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)refreshToken=([^;]+)/);
    if (match) {
      return decodeURIComponent(match[1]);
    }
  }
  return undefined;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Public registration restricted exclusively to 'industry' role.
 * Server ignores or rejects any attempt to register as operator or admin.
 */
export const register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      sendError(res, 'Validation failed', 400, errors.array());
      return;
    }

    const rawName = req.body.contactName || req.body.name;
    const rawCompany = req.body.companyName || req.body.company;
    const rawCin = req.body.businessRegistrationNumber || req.body.cin;
    const rawTax = req.body.taxIdentifier || req.body.gstin || req.body.pan;
    const { email, password, phone } = req.body;
    const normalizedEmail = String(email).toLowerCase().trim();

    if (await User.findOne({ email: normalizedEmail })) {
      sendError(res, 'Email already registered.', 400);
      return;
    }

    // Joining an existing company by invitation: the invitation (not the client) decides
    // the company and role, and it is consumed atomically so it can be used only once.
    const invitationToken = typeof req.body.invitationToken === 'string' ? req.body.invitationToken.trim() : '';
    if (invitationToken) {
      await registerInvitedMember(req, res, next, { invitationToken, normalizedEmail, name: String(rawName).trim(), password, phone });
      return;
    }

    if (!rawCompany || typeof rawCompany !== 'string' || rawCompany.trim().length < 2) {
      sendError(res, 'Company name is required. To join an existing company, ask its administrator for an invitation.', 400);
      return;
    }

    let normalizedCompany: string | undefined;
    if (rawCompany && typeof rawCompany === 'string' && rawCompany.trim().length > 0) {
      normalizedCompany = normalizeCompanyName(rawCompany);
      if (normalizedCompany) {
        const existingCompany = await User.findOne({
          role: 'industry',
          normalizedCompanyName: normalizedCompany,
        });
        if (existingCompany) {
          sendError(
            res,
            `Company "${String(rawCompany).trim()}" is already registered in the AFIS network. Ask your company administrator to invite you, or contact AFIS support.`,
            409
          );
          return;
        }
      }
    }

    const normalizedCin = rawCin ? normalizeRegistrationNumber(String(rawCin)) : undefined;
    if (normalizedCin) {
      const existingCin = await User.findOne({ businessRegistrationNumber: normalizedCin });
      if (existingCin) {
        sendError(res, `Business registration number "${normalizedCin}" is already registered.`, 409);
        return;
      }
    }

    const normalizedTax = rawTax ? normalizeTaxIdentifier(String(rawTax)) : undefined;
    if (normalizedTax) {
      const existingTax = await User.findOne({ taxIdentifier: normalizedTax });
      if (existingTax) {
        sendError(res, `Tax identifier "${normalizedTax}" is already registered.`, 409);
        return;
      }
    }

    // The company record is authoritative and unique; the registrant becomes its owner.
    let company: any;
    try {
      company = await createRegistrationCompany({
        name: String(rawCompany),
        businessRegistrationNumber: normalizedCin,
        taxIdentifier: normalizedTax,
      });
    } catch (companyErr: any) {
      if (companyErr instanceof CompanyError) {
        sendError(res, companyErr.message, companyErr.statusCode);
        return;
      }
      throw companyErr;
    }
    const discardCompany = () => Company.deleteOne({ _id: company._id }).catch(() => {});

    // Server-enforced role assignment: always 'industry' for public registration
    // Generate secure single-use 256-bit token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    let user: any = null;
    let attempts = 0;
    while (!user && attempts < 3) {
      try {
        attempts++;
        user = await User.create({
          name: String(rawName).trim(),
          email: normalizedEmail,
          password,
          role: 'industry',
          customerId: generateCustomerId(),
          company: rawCompany ? String(rawCompany).trim() : undefined,
          normalizedCompanyName: normalizedCompany,
          businessRegistrationNumber: normalizedCin,
          taxIdentifier: normalizedTax,
          companyVerificationStatus: rawCompany ? 'pending' : 'unverified',
          companyId: company._id,
          companyRole: 'owner',
          membershipStatus: 'active',
          phone: phone ? String(phone).trim() : undefined,
          isActive: true,
          isEmailVerified: env.NODE_ENV === 'development' && env.EMAIL_MODE === 'stub',
          emailVerifiedAt: env.NODE_ENV === 'development' && env.EMAIL_MODE === 'stub' ? new Date() : undefined,
          emailVerificationTokenHash: tokenHash,
          emailVerificationExpires,
        });
      } catch (createErr: any) {
        if (createErr?.code === 11000 && createErr?.keyPattern?.customerId && attempts < 3) {
          logger.warn(`Collision detected for customerId on attempt ${attempts}, regenerating...`);
          continue;
        }
        await discardCompany();
        if (createErr?.code === 11000) {
          if (createErr?.keyPattern?.normalizedCompanyName || createErr?.message?.includes('normalizedCompanyName')) {
            sendError(
              res,
              `Company "${String(rawCompany || '').trim()}" is already registered in the AFIS network.`,
              409
            );
            return;
          }
          if (createErr?.keyPattern?.businessRegistrationNumber || createErr?.message?.includes('businessRegistrationNumber')) {
            sendError(res, 'Business registration number is already registered in the AFIS network.', 409);
            return;
          }
          if (createErr?.keyPattern?.taxIdentifier || createErr?.message?.includes('taxIdentifier')) {
            sendError(res, 'Tax identifier is already registered in the AFIS network.', 409);
            return;
          }
          if (createErr?.keyPattern?.email || createErr?.message?.includes('email')) {
            sendError(res, 'Email already registered.', 400);
            return;
          }
        }
        throw createErr;
      }
    }

    const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();

    // Security audit log - Fail-closed: Never commit registration without audit
    try {
      await AuditLog.create({
        correlationId,
        action: 'CREATE',
        resource: 'User',
        resourceId: user._id.toString(),
        userId: user._id.toString(),
        userEmail: user.email,
        userRole: user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        retentionCategory: 'standard',
      });
    } catch (auditErr) {
      logger.error('CRITICAL: AuditLog creation failed during user registration; reverting registration:', auditErr);
      await User.deleteOne({ _id: user._id }).catch(() => {});
      await discardCompany();
      sendError(res, 'Registration audit logging failed; registration aborted for compliance.', 500);
      return;
    }

    await Company.updateOne({ _id: company._id }, { $set: { ownerUserId: user._id } }).catch((err) =>
      logger.warn('Could not record company owner', err)
    );

    // Dispatch verification email
    let emailDeliveryFailed = false;
    try {
      await emailService.sendVerificationEmail(user.email, rawToken, correlationId);
    } catch (emailErr) {
      emailDeliveryFailed = true;
      logger.error('Failed to dispatch verification email during registration:', emailErr);
    }

    // Withhold tokens and session cookies for unverified accounts
    sendSuccess(
      res,
      {
        user: {
          id: user._id,
          customerId: user.customerId,
          name: user.name,
          email: user.email,
          role: user.role,
          company: user.company,
          companyVerificationStatus: user.companyVerificationStatus || 'unverified',
          phone: user.phone,
          isEmailVerified: false,
          companyId: company._id,
          companyRole: 'owner',
        },
      },
      emailDeliveryFailed
        ? 'Registration successful, but verification email delivery failed. Please request a resend.'
        : 'Registration successful. A verification link has been sent to your email. Please verify before signing in.',
      201
    );
  } catch (e) {
    next(e);
  }
};

/**
 * Registration through a company invitation. The invitation fixes the company and role;
 * it is claimed atomically for this email and released again if account creation fails.
 */
async function registerInvitedMember(
  req: Request,
  res: Response,
  next: NextFunction,
  input: { invitationToken: string; normalizedEmail: string; name: string; password: string; phone?: string }
): Promise<void> {
  const invitation = await claimInvitation(input.invitationToken, input.normalizedEmail);
  if (!invitation) {
    sendError(res, 'This invitation is invalid, expired, already used, or was sent to a different email address.', 400);
    return;
  }
  const company = await Company.findById(invitation.companyId);
  if (!company) {
    await releaseInvitation(invitation._id);
    sendError(res, 'The inviting company no longer exists.', 400);
    return;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  let user: any;
  try {
    user = await User.create({
      name: input.name,
      email: input.normalizedEmail,
      password: input.password,
      role: 'industry',
      customerId: generateCustomerId(),
      companyId: company._id,
      companyRole: invitation.role,
      membershipStatus: 'active',
      phone: input.phone ? String(input.phone).trim() : undefined,
      isActive: true,
      isEmailVerified: false,
      emailVerificationTokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
      emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  } catch (createErr: any) {
    await releaseInvitation(invitation._id);
    if (createErr?.code === 11000 && (createErr?.keyPattern?.email || createErr?.message?.includes('email'))) {
      sendError(res, 'Email already registered.', 400);
      return;
    }
    next(createErr);
    return;
  }

  const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
  try {
    await AuditLog.create({
      correlationId,
      action: 'CREATE',
      resource: 'User',
      resourceId: user._id.toString(),
      userId: user._id.toString(),
      userEmail: user.email,
      userRole: user.role,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
      after: { companyId: String(company._id), companyRole: invitation.role, invitation: String(invitation._id) },
      retentionCategory: 'standard',
    });
  } catch (auditErr) {
    logger.error('CRITICAL: AuditLog creation failed during invited registration; reverting:', auditErr);
    await User.deleteOne({ _id: user._id }).catch(() => {});
    await releaseInvitation(invitation._id);
    sendError(res, 'Registration audit logging failed; registration aborted for compliance.', 500);
    return;
  }
  await CompanyInvitation.updateOne({ _id: invitation._id }, { $set: { acceptedUserId: user._id } });

  let emailDeliveryFailed = false;
  try {
    await emailService.sendVerificationEmail(user.email, rawToken, correlationId);
  } catch (emailErr) {
    emailDeliveryFailed = true;
    logger.error('Failed to dispatch verification email during invited registration:', emailErr);
  }

  sendSuccess(
    res,
    {
      user: {
        id: user._id,
        customerId: user.customerId,
        name: user.name,
        email: user.email,
        role: user.role,
        company: company.name,
        companyId: company._id,
        companyRole: invitation.role,
        isEmailVerified: false,
      },
    },
    emailDeliveryFailed
      ? `Account created in ${company.name}, but verification email delivery failed. Please request a resend.`
      : `Account created in ${company.name}. Verify your email address before signing in.`,
    201
  );
}

/**
 * User login with lockout defense, rotating refresh tokens, and HTTP-only cookies.
 */
export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      sendError(res, 'Validation failed', 400, errors.array());
      return;
    }

    const { email, password } = req.body;
    const normalizedEmail = String(email).toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      sendError(res, 'Invalid email or password.', 401);
      return;
    }

    // 1. Account Lockout check
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const remainingMinutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      sendError(
        res,
        `Account is temporarily locked due to consecutive failed logins. Try again in ${remainingMinutes} minute(s).`,
        423
      );
      return;
    }

    // 2. Validate password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      const currentFailures = (user.failedLogins || 0) + 1;
      user.failedLogins = currentFailures;

      if (currentFailures >= LOCKOUT_THRESHOLD) {
        user.lockedUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
        if (typeof user.save === 'function') await user.save();
        logger.warn(`Account ${normalizedEmail} locked after ${LOCKOUT_THRESHOLD} failed attempts`);
        sendError(
          res,
          'Account locked due to 5 consecutive failed login attempts. Try again in 15 minutes.',
          423
        );
        return;
      }

      if (typeof user.save === 'function') await user.save();
      sendError(res, 'Invalid email or password.', 401);
      return;
    }

    // 3. Check authorization state via unified policy
    const authDecision = evaluateAccountAuthorization(user);
    if (!authDecision.authorized) {
      sendError(res, authDecision.message || 'Access denied.', authDecision.httpStatus, { code: authDecision.code });
      return;
    }

    if (authDecision.status === 'legacy') {
      logger.warn('LEGACY_UNVERIFIED_LOGIN: Account authenticated under legacy grace window', {
        userId: user._id.toString(),
      });
    }

    // 4. Successful login: reset failed counter and lockout
    user.failedLogins = 0;
    user.lockedUntil = undefined as any;
    user.lastLoginAt = new Date();
    if (user.role === 'industry' && !user.customerId) {
      user.customerId = generateCustomerId();
    }
    if (env.NODE_ENV === 'development' && env.EMAIL_MODE === 'stub' && !user.isEmailVerified) {
      user.isEmailVerified = true;
      user.emailVerifiedAt = new Date();
    }
    if (typeof user.save === 'function') await user.save();

    const accessToken = generateToken(user);
    const refreshTokenValue = generateRefreshToken(user);
    const family = crypto.randomUUID();

    try {
      await RefreshToken.create({
        userId: user._id,
        tokenHash: hashToken(refreshTokenValue),
        family,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        userAgent: req.headers['user-agent'] as string,
        ip: req.ip,
      });
    } catch (saveErr) {
      logger.warn('Could not save refresh token record:', saveErr);
    }

    if (typeof res.cookie === 'function') {
      res.cookie('refreshToken', refreshTokenValue, getCookieOptions());
    }

    // Security audit log - Fail-closed: Never issue active session/tokens without audit
    try {
      await AuditLog.create({
        correlationId: (req.headers['x-correlation-id'] as string) || crypto.randomUUID(),
        action: 'LOGIN',
        resource: 'User',
        resourceId: user._id.toString(),
        userId: user._id.toString(),
        userEmail: user.email,
        userRole: user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        retentionCategory: 'standard',
      });
    } catch (auditErr) {
      logger.error('CRITICAL: AuditLog creation failed during login; aborting session:', auditErr);
      if (typeof res.clearCookie === 'function') {
        res.clearCookie('refreshToken', getClearCookieOptions());
      }
      await RefreshToken.deleteOne({ tokenHash: hashToken(refreshTokenValue) }).catch(() => {});
      sendError(res, 'Authentication audit logging failed; login aborted for compliance.', 500);
      return;
    }

    sendSuccess(
      res,
      {
        accessToken,
        refreshToken: refreshTokenValue,
        user: {
          id: user._id,
          customerId: user.customerId,
          name: user.name,
          email: user.email,
          role: user.role,
          company: user.company,
          companyVerificationStatus: user.companyVerificationStatus || 'unverified',
          phone: user.phone,
          companyId: user.companyId,
          companyRole: user.companyRole,
        },
      },
      'Login successful'
    );
  } catch (e) {
    next(e);
  }
};

/**
 * Refresh access token with family-based rotation and token reuse detection.
 */
export const refreshToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawToken = getRefreshTokenFromRequest(req);
    if (!rawToken) {
      sendError(res, 'Refresh token required', 400);
      return;
    }

    let decoded: any;
    try {
      decoded = verifyRefreshToken(rawToken);
    } catch {
      sendError(res, 'Invalid or expired refresh token', 401);
      return;
    }

    const tokenHash = hashToken(rawToken);

    // Atomic rotation: atomically find the unrevoked token and mark it revoked
    const updatedToken = await RefreshToken.findOneAndUpdate(
      { tokenHash, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { new: false }
    );

    if (!updatedToken) {
      // Either token doesn't exist OR was already revoked
      const existingToken = await RefreshToken.findOne({ tokenHash });
      if (!existingToken) {
        sendError(res, 'Invalid refresh token', 401);
        return;
      }

      // Safe concurrency handling: if revoked within 10-second grace window,
      // return the active session token without revoking the family.
      const CONCURRENCY_GRACE_MS = 10000;
      const isConcurrent =
        existingToken.revokedAt &&
        Date.now() - existingToken.revokedAt.getTime() < CONCURRENCY_GRACE_MS;

      if (isConcurrent) {
        let activeToken = await RefreshToken.findOne({
          family: existingToken.family,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });

        // If concurrent request is still writing the new rotated token, wait briefly and retry
        if (!activeToken) {
          for (let retry = 0; retry < 4 && !activeToken; retry++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
            activeToken = await RefreshToken.findOne({
              family: existingToken.family,
              revokedAt: null,
              expiresAt: { $gt: new Date() },
            }).sort({ createdAt: -1 });
          }
        }

        if (activeToken) {
          const user = await User.findById(activeToken.userId);
          if (!user) {
            sendError(res, 'User not found', 401);
            return;
          }
          const authDecision = evaluateAccountAuthorization(user);
          if (!authDecision.authorized) {
            sendError(res, authDecision.message || 'Access denied.', authDecision.httpStatus, { code: authDecision.code });
            return;
          }
          const newAccessToken = generateToken(user);
          sendSuccess(res, { accessToken: newAccessToken }, 'Token refreshed');
          return;
        }
      }

      // Beyond grace window: Token reuse detected! Revoke entire token family.
      await RefreshToken.updateMany({ userId: existingToken.userId, family: existingToken.family }, { revokedAt: new Date() });
      logger.error(`Security alert: Refresh token reuse detected for user ${existingToken.userId}. Family ${existingToken.family} revoked.`);
      if (typeof res.clearCookie === 'function') {
        res.clearCookie('refreshToken', getClearCookieOptions());
      }
      sendError(res, 'Token reuse detected. All sessions in this family have been revoked.', 401);
      return;
    }

    // Expiry check
    if (updatedToken.expiresAt < new Date()) {
      if (typeof res.clearCookie === 'function') {
        res.clearCookie('refreshToken', getClearCookieOptions());
      }
      sendError(res, 'Refresh token expired', 401);
      return;
    }

    const user = await User.findById(updatedToken.userId || decoded.id);
    if (!user) {
      sendError(res, 'User not found or inactive', 401);
      return;
    }

    const authDecision = evaluateAccountAuthorization(user);
    if (!authDecision.authorized) {
      await RefreshToken.updateMany(
        { userId: user._id, family: updatedToken.family },
        { $set: { revokedAt: new Date() } }
      );
      if (typeof res.clearCookie === 'function') {
        res.clearCookie('refreshToken', getClearCookieOptions());
      }
      sendError(res, authDecision.message || 'Access denied.', authDecision.httpStatus, { code: authDecision.code });
      return;
    }

    // Rotate: Issue new token in the same family
    const newAccessToken = generateToken(user);
    const newRefreshTokenValue = generateRefreshToken(user);

    await RefreshToken.create({
      userId: user._id,
      tokenHash: hashToken(newRefreshTokenValue),
      family: updatedToken.family,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      userAgent: req.headers['user-agent'] as string,
      ip: req.ip,
    });

    if (typeof res.cookie === 'function') {
      res.cookie('refreshToken', newRefreshTokenValue, getCookieOptions());
    }

    sendSuccess(
      res,
      { accessToken: newAccessToken, refreshToken: newRefreshTokenValue },
      'Token refreshed'
    );
  } catch (e) {
    next(e);
  }
};

/**
 * Logout: Revokes current refresh token and clears HTTP-only cookie.
 */
export const logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawToken = getRefreshTokenFromRequest(req);
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      await RefreshToken.updateOne({ tokenHash }, { revokedAt: new Date() });
    }

    // Revoke the current access token
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const accessToken = authHeader.split(' ')[1];
      await revokeToken(accessToken).catch((err) => {
        logger.warn('Failed to revoke access token during logout:', err);
      });
    }

    if (typeof res.clearCookie === 'function') {
      res.clearCookie('refreshToken', getClearCookieOptions());
    }

    if (req.user?.id) {
      try {
        await AuditLog.create({
          correlationId: (req.headers['x-correlation-id'] as string) || crypto.randomUUID(),
          action: 'LOGOUT',
          resource: 'User',
          resourceId: req.user.id,
          userId: req.user.id,
          userEmail: req.user.email,
          userRole: req.user.role,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'] as string,
          retentionCategory: 'standard',
        });
      } catch (auditErr) {
        logger.error('CRITICAL: AuditLog creation failed during logout; session termination stands:', auditErr);
      }
    }

    sendSuccess(res, {}, 'Logged out successfully');
  } catch (e) {
    next(e);
  }
};

/**
 * Logout from all devices: Revokes all active refresh tokens for the authenticated user.
 */
export const logoutAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user?.id) {
      sendError(res, 'Authentication required.', 401);
      return;
    }
    const userId = req.user.id;

    await RefreshToken.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );

    // Revoke all access tokens issued for this user prior to now
    await revokeAllUserTokens(userId).catch((err) => {
      logger.warn(`Failed to revoke access tokens for user ${userId} during logoutAll:`, err);
    });

    // Also revoke the specific access token used to make the logout request
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const accessToken = authHeader.split(' ')[1];
      await revokeToken(accessToken).catch((err) => {
        logger.warn('Failed to revoke calling access token during logoutAll:', err);
      });
    }

    if (typeof res.clearCookie === 'function') {
      res.clearCookie('refreshToken', getClearCookieOptions());
    }

    try {
      await AuditLog.create({
        correlationId: (req.headers['x-correlation-id'] as string) || crypto.randomUUID(),
        action: 'LOGOUT',
        resource: 'User',
        resourceId: req.user.id,
        userId: req.user.id,
        userEmail: req.user.email,
        userRole: req.user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        retentionCategory: 'standard',
      });
    } catch (auditErr) {
      logger.error('CRITICAL: AuditLog creation failed during logoutAll; session termination stands:', auditErr);
    }

    sendSuccess(res, {}, 'Logged out from all devices');
  } catch (e) {
    next(e);
  }
};

/**
 * Get profile of current authenticated user.
 */
export const getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await User.findById(req.user?.id);
    if (!user) {
      sendError(res, 'User not found', 404);
      return;
    }
    const company = user.companyId ? await Company.findById(user.companyId).lean() : null;
    sendSuccess(res, {
      user: {
        id: user._id,
        customerId: user.customerId,
        name: user.name,
        email: user.email,
        role: user.role,
        company: company?.name ?? user.company,
        companyVerificationStatus: company?.verificationStatus ?? (user.companyVerificationStatus || 'unverified'),
        businessRegistrationNumber: company?.businessRegistrationNumber ?? user.businessRegistrationNumber,
        taxIdentifier: company?.taxIdentifier ?? user.taxIdentifier,
        isActive: user.isActive,
        isEmailVerified: user.isEmailVerified,
        companyId: user.companyId,
        companyRole: user.companyRole,
      },
    });
  } catch (e) {
    next(e);
  }
};

/**
 * Verify email address via cryptographic single-use token.
 */
export const verifyEmail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawToken = String(req.query.token || req.body?.token || '').trim();

    // Strict 64-character hex validation
    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
      sendError(res, 'Invalid verification token format.', 400);
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    // Single-use atomic update
    const user = await User.findOneAndUpdate(
      {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpires: { $gt: new Date() },
        isEmailVerified: false,
      },
      {
        $set: {
          isEmailVerified: true,
          emailVerifiedAt: new Date(),
        },
        $unset: {
          emailVerificationTokenHash: 1,
          emailVerificationExpires: 1,
        },
      },
      { new: true }
    );

    if (!user) {
      sendError(res, 'Verification link is invalid or has expired.', 400);
      return;
    }

    // Set privacy and caching security headers
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();

    // Audit log with dead-letter fallback
    try {
      await AuditLog.create({
        correlationId,
        action: 'UPDATE',
        resource: 'User',
        resourceId: user._id.toString(),
        userId: user._id.toString(),
        userEmail: user.email,
        userRole: user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        changedFields: ['isEmailVerified', 'emailVerifiedAt'],
        retentionCategory: 'standard',
      });
    } catch (auditErr: any) {
      logger.error('CRITICAL_AUDIT_FAILURE: Email verification audit write failed', {
        userId: user._id.toString(),
        correlationId,
        error: auditErr?.message,
      });
      appendAuditDeadLetter({
        timestamp: new Date().toISOString(),
        correlationId,
        action: 'UPDATE',
        resource: 'User',
        resourceId: user._id.toString(),
        userId: user._id.toString(),
        userEmail: user.email,
        userRole: user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        changedFields: ['isEmailVerified', 'emailVerifiedAt'],
        retentionCategory: 'standard',
        error: auditErr?.message,
      });
    }

    // Browser navigation redirect or API response
    if (req.method === 'GET') {
      res.redirect(302, `${env.FRONTEND_URL}/login?verified=true`);
      return;
    }

    sendSuccess(
      res,
      {
        verified: true,
        user: {
          id: user._id,
          customerId: user.customerId,
          name: user.name,
          email: user.email,
          isEmailVerified: true,
        },
      },
      'Email verified successfully. You may now sign in.'
    );
  } catch (e) {
    next(e);
  }
};

const resendCooldowns = new Map<string, number>();
const RESEND_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Resend email verification link with anti-enumeration defense and rate throttling.
 */
export const resendVerification = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      sendError(res, 'Email is required', 400);
      return;
    }

    const normalizedEmail = email.toLowerCase().trim();
    const genericMessage = 'If an unverified account exists for this email address, a verification link has been sent.';

    // Check 15-minute per-email cooldown
    const lastSent = resendCooldowns.get(normalizedEmail);
    if (lastSent && Date.now() - lastSent < RESEND_COOLDOWN_MS) {
      // Return same generic message without sending email or error
      sendSuccess(res, null, genericMessage);
      return;
    }

    const user = await User.findOne({ email: normalizedEmail });
    if (!user || user.isEmailVerified === true) {
      // Anti-enumeration: Return same message without generating token
      sendSuccess(res, null, genericMessage);
      return;
    }

    // Update cooldown
    resendCooldowns.set(normalizedEmail, Date.now());

    // Generate fresh token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    user.emailVerificationTokenHash = tokenHash;
    user.emailVerificationExpires = emailVerificationExpires;
    if (typeof user.save === 'function') {
      await user.save();
    }

    const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();

    try {
      await emailService.sendVerificationEmail(user.email, rawToken, correlationId);
    } catch (emailErr) {
      logger.error('Failed to dispatch verification email on resend:', emailErr);
    }

    try {
      await AuditLog.create({
        correlationId,
        action: 'UPDATE',
        resource: 'User',
        resourceId: user._id.toString(),
        userId: user._id.toString(),
        userEmail: user.email,
        userRole: user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        changedFields: ['emailVerificationTokenHash', 'emailVerificationExpires'],
        retentionCategory: 'standard',
      });
    } catch (auditErr) {
      logger.warn('Non-fatal: Resend verification audit log write failed:', auditErr);
    }

    sendSuccess(res, null, genericMessage);
  } catch (e) {
    next(e);
  }
};

// ─── Password reset ─────────────────────────────────────────────────────────

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const PASSWORD_RESET_THROTTLE_MS = 60 * 1000;
const RESET_RESPONSE_FLOOR_MS = 200;
const INVALID_RESET_LINK = 'This reset link is invalid, has expired, or has already been used. Request a new one.';

function waitUntil(startedAt: number, floorMs: number): Promise<void> {
  const remaining = floorMs - (Date.now() - startedAt);
  return remaining > 0 ? new Promise((resolve) => setTimeout(resolve, remaining)) : Promise.resolve();
}

/**
 * POST /api/auth/forgot-password { email }
 * Always answers the same way whether or not the account exists (no enumeration), with a
 * minimum response time. Says plainly when no email service is configured.
 */
export const forgotPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const startedAt = Date.now();
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      sendError(res, 'A valid email address is required.', 400);
      return;
    }
    const normalizedEmail = String(req.body.email).toLowerCase().trim();
    const deliveryConfigured = emailService.providerName() !== 'stub' && emailService.isConfigured();
    const genericMessage = deliveryConfigured
      ? 'If an account exists for this email address, a password reset link has been sent.'
      : 'If an account exists for this email address, a reset link has been generated. Email delivery is not configured on this server, so the link was not emailed; contact your AFIS administrator.';

    const user = await User.findOne({ email: normalizedEmail }).select('+passwordResetRequestedAt');
    const eligible = user && user.isActive !== false && user.membershipStatus !== 'removed';
    const throttled = eligible && user!.passwordResetRequestedAt &&
      Date.now() - new Date(user!.passwordResetRequestedAt).getTime() < PASSWORD_RESET_THROTTLE_MS;

    if (eligible && !throttled) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const now = new Date();
      await User.updateOne(
        { _id: user!._id },
        {
          $set: {
            passwordResetTokenHash: hashToken(rawToken),
            passwordResetExpires: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
            passwordResetRequestedAt: now,
          },
        }
      );
      const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
      try {
        await emailService.sendPasswordResetEmail(user!.email, rawToken, correlationId);
      } catch (emailErr: any) {
        logger.error('Password reset email could not be dispatched', { userId: String(user!._id), error: emailErr?.message });
      }
      await AuditLog.create({
        correlationId,
        action: 'UPDATE',
        resource: 'User',
        resourceId: String(user!._id),
        userId: String(user!._id),
        userEmail: user!.email,
        userRole: user!.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        changedFields: ['passwordResetTokenHash', 'passwordResetExpires'],
        after: { event: 'password-reset-requested', emailProvider: emailService.providerName() },
        retentionCategory: 'standard',
      }).catch((auditErr: any) => logger.warn('Password reset request audit write failed', auditErr));
    }

    await waitUntil(startedAt, RESET_RESPONSE_FLOOR_MS);
    sendSuccess(res, { emailDeliveryConfigured: deliveryConfigured }, genericMessage);
  } catch (e) {
    next(e);
  }
};

/**
 * POST /api/auth/reset-password { token, password }
 * Single use: the token is consumed atomically. Every existing session is revoked.
 */
export const resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawToken = String(req.body?.token || '').trim();
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      sendError(res, 'New password must be between 8 and 128 characters.', 400);
      return;
    }
    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
      sendError(res, INVALID_RESET_LINK, 400);
      return;
    }
    const tokenHash = hashToken(rawToken);

    const candidate = await User.findOne({ passwordResetTokenHash: tokenHash, passwordResetExpires: { $gt: new Date() } })
      .select('+password');
    if (!candidate) {
      sendError(res, INVALID_RESET_LINK, 400);
      return;
    }
    if (await candidate.comparePassword(password)) {
      sendError(res, 'Choose a password different from your current one.', 400);
      return;
    }

    // Consume the token atomically: a concurrent or repeated request finds nothing.
    const claimed = await User.findOneAndUpdate(
      { _id: candidate._id, passwordResetTokenHash: tokenHash, passwordResetExpires: { $gt: new Date() } },
      { $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 } },
      { new: true }
    ).select('+password');
    if (!claimed) {
      sendError(res, INVALID_RESET_LINK, 400);
      return;
    }

    const changedAt = new Date();
    claimed.password = password; // hashed by the pre-save hook
    claimed.passwordChangedAt = changedAt;
    claimed.failedLogins = 0;
    claimed.lockedUntil = undefined;
    if (!claimed.isEmailVerified) {
      // Following the emailed link proves control of the mailbox.
      claimed.isEmailVerified = true;
      claimed.emailVerifiedAt = changedAt;
    }
    await claimed.save();

    await RefreshToken.updateMany({ userId: claimed._id, revokedAt: null }, { $set: { revokedAt: changedAt } });
    await revokeAllUserTokens(String(claimed._id)).catch((err) =>
      logger.warn('Access-token revocation after password reset failed (passwordChangedAt still ends sessions)', err)
    );

    await AuditLog.create({
      correlationId: (req.headers['x-correlation-id'] as string) || crypto.randomUUID(),
      action: 'UPDATE',
      resource: 'User',
      resourceId: String(claimed._id),
      userId: String(claimed._id),
      userEmail: claimed.email,
      userRole: claimed.role,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
      changedFields: ['password', 'passwordChangedAt'],
      after: { event: 'password-reset-completed', sessionsRevoked: true },
      retentionCategory: 'standard',
    }).catch((auditErr: any) => logger.error('CRITICAL: password reset audit write failed', auditErr));

    sendSuccess(res, {}, 'Password updated. All existing sessions were signed out; sign in with your new password.');
  } catch (e) {
    next(e);
  }
};

/**
 * Get company profile and verification status of current authenticated user.
 */
export const getCompanyProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await User.findById(req.user?.id);
    if (!user) {
      sendError(res, 'User not found', 404);
      return;
    }

    if (user.companyId) {
      const company = await Company.findById(user.companyId);
      if (company) {
        sendSuccess(
          res,
          {
            customerId: company.customerId,
            company: company.name,
            normalizedCompanyName: company.normalizedName,
            businessRegistrationNumber: company.businessRegistrationNumber,
            taxIdentifier: company.taxIdentifier,
            companyVerificationStatus: company.verificationStatus,
            companyVerifiedAt: company.verifiedAt,
            companyVerifiedBy: company.verifiedBy,
            companyRejectionReason: company.rejectionReason,
            companyVerificationNotes: company.verificationNotes,
            companyId: company._id,
            companyRole: user.companyRole,
          },
          'Company profile retrieved successfully'
        );
        return;
      }
    }

    sendSuccess(
      res,
      {
        customerId: user.customerId,
        company: user.company,
        normalizedCompanyName: user.normalizedCompanyName,
        businessRegistrationNumber: user.businessRegistrationNumber,
        taxIdentifier: user.taxIdentifier,
        companyVerificationStatus: user.companyVerificationStatus || 'unverified',
        companyVerifiedAt: user.companyVerifiedAt,
        companyVerifiedBy: user.companyVerifiedBy,
        companyRejectionReason: user.companyRejectionReason,
        companyVerificationNotes: user.companyVerificationNotes,
      },
      'Company profile retrieved successfully'
    );
  } catch (e) {
    next(e);
  }
};

/**
 * Update company profile for current authenticated user.
 * Re-evaluates company uniqueness and transitions status to 'pending' for review.
 */
export const updateCompanyProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      sendError(res, 'Validation failed', 400, errors.array());
      return;
    }

    const user = await User.findById(req.user?.id);
    if (!user) {
      sendError(res, 'User not found', 404);
      return;
    }

    if (user.role !== 'industry') {
      sendError(res, 'Company profiles are only applicable to industry customer accounts.', 403);
      return;
    }

    const rawCompany = req.body.companyName || req.body.company;
    const rawCin = req.body.businessRegistrationNumber || req.body.cin;
    const rawTax = req.body.taxIdentifier || req.body.gstin || req.body.pan;

    // Members of a company record: the company (not the user) is updated, with role checks.
    if (user.companyId) {
      req.body = {
        ...(rawCompany !== undefined ? { name: rawCompany } : {}),
        ...(rawCin !== undefined ? { businessRegistrationNumber: rawCin } : {}),
        ...(rawTax !== undefined ? { taxIdentifier: rawTax } : {}),
      };
      await updateMyCompany(req, res, next);
      return;
    }

    if (rawCompany && typeof rawCompany === 'string' && rawCompany.trim().length > 0) {
      const normalized = normalizeCompanyName(rawCompany);
      if (normalized) {
        const duplicate = await User.findOne({
          _id: { $ne: user._id },
          role: 'industry',
          normalizedCompanyName: normalized,
        });
        if (duplicate) {
          sendError(res, `Company "${String(rawCompany).trim()}" is already registered by another organization.`, 409);
          return;
        }
        user.company = String(rawCompany).trim();
        user.normalizedCompanyName = normalized;
      }
    }

    if (rawCin !== undefined) {
      const normalizedCin = rawCin ? normalizeRegistrationNumber(String(rawCin)) : undefined;
      if (normalizedCin) {
        const duplicateCin = await User.findOne({
          _id: { $ne: user._id },
          businessRegistrationNumber: normalizedCin,
        });
        if (duplicateCin) {
          sendError(res, `Business registration number "${normalizedCin}" is already registered.`, 409);
          return;
        }
      }
      user.businessRegistrationNumber = normalizedCin;
    }

    if (rawTax !== undefined) {
      const normalizedTax = rawTax ? normalizeTaxIdentifier(String(rawTax)) : undefined;
      if (normalizedTax) {
        const duplicateTax = await User.findOne({
          _id: { $ne: user._id },
          taxIdentifier: normalizedTax,
        });
        if (duplicateTax) {
          sendError(res, `Tax identifier "${normalizedTax}" is already registered.`, 409);
          return;
        }
      }
      user.taxIdentifier = normalizedTax;
    }

    // Material update to company profile transitions status back to pending for verification
    const previousStatus = user.companyVerificationStatus;
    user.companyVerificationStatus = 'pending';
    user.companyVerifiedAt = undefined;
    user.companyVerifiedBy = undefined;
    user.companyRejectionReason = undefined;

    try {
      await user.save();
    } catch (saveErr: any) {
      if (saveErr?.code === 11000) {
        if (saveErr?.keyPattern?.normalizedCompanyName || saveErr?.message?.includes('normalizedCompanyName')) {
          sendError(res, 'Company name is already registered by another organization.', 409);
          return;
        }
        if (saveErr?.keyPattern?.businessRegistrationNumber || saveErr?.message?.includes('businessRegistrationNumber')) {
          sendError(res, 'Business registration number is already registered.', 409);
          return;
        }
        if (saveErr?.keyPattern?.taxIdentifier || saveErr?.message?.includes('taxIdentifier')) {
          sendError(res, 'Tax identifier is already registered.', 409);
          return;
        }
      }
      throw saveErr;
    }

    // Audit log
    const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
    try {
      await AuditLog.create({
        correlationId,
        action: 'UPDATE',
        resource: 'CompanyProfile',
        resourceId: user._id.toString(),
        userId: user._id.toString(),
        userEmail: user.email,
        userRole: user.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        retentionCategory: 'standard',
        before: { companyVerificationStatus: previousStatus },
        after: {
          company: user.company,
          normalizedCompanyName: user.normalizedCompanyName,
          businessRegistrationNumber: user.businessRegistrationNumber,
          taxIdentifier: user.taxIdentifier,
          companyVerificationStatus: user.companyVerificationStatus,
        },
      });
    } catch (auditErr) {
      logger.warn('Non-fatal: Company profile update audit log write failed:', auditErr);
    }

    sendSuccess(
      res,
      {
        customerId: user.customerId,
        company: user.company,
        normalizedCompanyName: user.normalizedCompanyName,
        businessRegistrationNumber: user.businessRegistrationNumber,
        taxIdentifier: user.taxIdentifier,
        companyVerificationStatus: user.companyVerificationStatus,
      },
      'Company profile updated successfully and submitted for verification.'
    );
  } catch (e) {
    next(e);
  }
};

/**
 * List pending company verifications for railway operators/administrators.
 */
export const getPendingCompanyVerifications = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const skip = (page - 1) * limit;

    const query = {
      role: 'industry',
      companyVerificationStatus: 'pending',
    };

    const [items, total] = await Promise.all([
      User.find(query)
        .select('name email customerId company normalizedCompanyName businessRegistrationNumber taxIdentifier companyVerificationStatus createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(query),
    ]);

    sendSuccess(
      res,
      {
        items,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
      'Pending company verifications retrieved successfully'
    );
  } catch (e) {
    next(e);
  }
};

/**
 * Approve and verify an industry company profile (Operator/Admin only).
 */
export const verifyCompany = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const targetUserId = req.params.id;
    const targetUser = await User.findById(targetUserId);

    if (!targetUser) {
      sendError(res, 'User not found', 404);
      return;
    }

    if (targetUser.role !== 'industry') {
      sendError(res, 'Verification is only applicable to industry customer accounts.', 400);
      return;
    }

    if (targetUser.companyId) {
      req.params.id = String(targetUser.companyId);
      await decideCompany('verified')(req, res, next);
      return;
    }

    if (!canTransitionCompanyStatus(targetUser.companyVerificationStatus, 'verified')) {
      sendError(
        res,
        `Cannot verify company with current status "${targetUser.companyVerificationStatus}". Only pending verifications can be approved.`,
        400
      );
      return;
    }

    const previousStatus = targetUser.companyVerificationStatus;
    targetUser.companyVerificationStatus = 'verified';
    targetUser.companyVerifiedAt = new Date();
    targetUser.companyVerifiedBy = req.user?.id as any;
    targetUser.companyRejectionReason = undefined;
    if (req.body?.notes) {
      targetUser.companyVerificationNotes = String(req.body.notes).trim();
    }

    await targetUser.save();

    const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
    try {
      await AuditLog.create({
        correlationId,
        action: 'APPROVE',
        resource: 'CompanyProfile',
        resourceId: targetUser._id.toString(),
        userId: req.user?.id,
        userEmail: req.user?.email,
        userRole: req.user?.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        retentionCategory: 'standard',
        before: { companyVerificationStatus: previousStatus },
        after: {
          companyVerificationStatus: 'verified',
          companyVerifiedAt: targetUser.companyVerifiedAt,
          companyVerifiedBy: req.user?.id,
          company: targetUser.company,
        },
      });
    } catch (auditErr) {
      logger.warn('Non-fatal: Company verification audit write failed:', auditErr);
    }

    sendSuccess(
      res,
      {
        id: targetUser._id,
        customerId: targetUser.customerId,
        company: targetUser.company,
        companyVerificationStatus: targetUser.companyVerificationStatus,
        companyVerifiedAt: targetUser.companyVerifiedAt,
        companyVerifiedBy: targetUser.companyVerifiedBy,
      },
      `Company "${targetUser.company}" verified successfully.`
    );
  } catch (e) {
    next(e);
  }
};

/**
 * Reject an industry company verification with mandatory rejection notes (Operator/Admin only).
 */
export const rejectCompany = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rawReason = req.body?.rejectionReason || req.body?.reason || req.body?.notes;
    const reasonValidation = validateCompanyRejectionNotes(rawReason);
    if (!reasonValidation.valid) {
      sendError(res, reasonValidation.error || 'A detailed rejection reason is required.', 400);
      return;
    }

    const targetUserId = req.params.id;
    const targetUser = await User.findById(targetUserId);

    if (!targetUser) {
      sendError(res, 'User not found', 404);
      return;
    }

    if (targetUser.role !== 'industry') {
      sendError(res, 'Verification is only applicable to industry customer accounts.', 400);
      return;
    }

    if (targetUser.companyId) {
      req.params.id = String(targetUser.companyId);
      req.body = { ...req.body, rejectionReason: reasonValidation.reason };
      await decideCompany('rejected')(req, res, next);
      return;
    }

    if (!canTransitionCompanyStatus(targetUser.companyVerificationStatus, 'rejected')) {
      sendError(
        res,
        `Cannot reject company with current status "${targetUser.companyVerificationStatus}". Only pending verifications can be rejected.`,
        400
      );
      return;
    }

    const previousStatus = targetUser.companyVerificationStatus;
    targetUser.companyVerificationStatus = 'rejected';
    targetUser.companyRejectionReason = reasonValidation.reason;
    targetUser.companyVerifiedAt = undefined;
    targetUser.companyVerifiedBy = req.user?.id as any;

    await targetUser.save();

    const correlationId = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
    try {
      await AuditLog.create({
        correlationId,
        action: 'REJECT',
        resource: 'CompanyProfile',
        resourceId: targetUser._id.toString(),
        userId: req.user?.id,
        userEmail: req.user?.email,
        userRole: req.user?.role,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
        retentionCategory: 'standard',
        before: { companyVerificationStatus: previousStatus },
        after: {
          companyVerificationStatus: 'rejected',
          companyRejectionReason: reasonValidation.reason,
          rejectedBy: req.user?.id,
          company: targetUser.company,
        },
      });
    } catch (auditErr) {
      logger.warn('Non-fatal: Company rejection audit write failed:', auditErr);
    }

    sendSuccess(
      res,
      {
        id: targetUser._id,
        customerId: targetUser.customerId,
        company: targetUser.company,
        companyVerificationStatus: targetUser.companyVerificationStatus,
        companyRejectionReason: targetUser.companyRejectionReason,
      },
      `Company "${targetUser.company}" verification rejected.`
    );
  } catch (e) {
    next(e);
  }
};