jest.unmock('../models/User');

import express, { Application } from 'express';
import supertest from 'supertest';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import authRoutes from '../routes/authRoutes';
import routeRoutes from '../routes/routeRoutes';
import freightRoutes from '../routes/freightRoutes';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import FreightRequest from '../models/FreightRequest';
import mongoSanitize from '../middleware/mongoSanitize';
import { generateToken, generateRefreshToken } from '../utils/jwt';
import env from '../config/env';
import { authenticate } from '../middleware/auth';
import { requireOperator, requireIndustry, requireAny } from '../middleware/roleCheck';

const app: Application = express();
app.use(express.json());
app.use(mongoSanitize);
app.use('/api/auth', authRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/freight', freightRoutes);

app.get('/test/operator-only', authenticate, requireOperator, (_req, res) => res.json({ ok: true, role: 'operator' }));
app.get('/test/industry-only', authenticate, requireIndustry, (_req, res) => res.json({ ok: true, role: 'industry' }));
app.get('/test/any-role', authenticate, requireAny, (_req, res) => res.json({ ok: true, role: 'any' }));

describe('AFIS Post-Fix Acceptance & Regression Suite', () => {
  const request = supertest(app);

  beforeEach(async () => {
    await User.deleteMany({});
    await RefreshToken.deleteMany({});
    await FreightRequest.deleteMany({});
  });

  describe('1 & 2. Station Coordinates Access Control', () => {
    it('unauthenticated request to /api/routes/stations/coordinates strictly returns 401', async () => {
      const res = await request.get('/api/routes/stations/coordinates');
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/no token provided/i);
    });

    it('authenticated industry user can successfully load station coordinates', async () => {
      const industryUser = await User.create({
        name: 'Industry Freight User',
        email: 'freight@industry.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const token = generateToken(industryUser);
      const res = await request
        .get('/api/routes/stations/coordinates')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.coordinates).toBeDefined();
      expect(res.body.data.coordinates['Delhi']).toBeDefined();
      expect(res.body.data.coordinates['Mumbai']).toBeDefined();
    });

    it('authenticated railway operator can successfully load station coordinates', async () => {
      const operatorUser = await User.create({
        name: 'Railway Controller',
        email: 'controller@railways.test',
        password: 'Password123!',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      });

      const token = generateToken(operatorUser);
      const res = await request
        .get('/api/routes/stations/coordinates')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.coordinates).toBeDefined();
    });
  });

  describe('3, 4 & 5. Refresh Token Security & Cookie Handling', () => {
    it('rejects missing refresh token with 400 Refresh token required', async () => {
      const res = await request.post('/api/auth/refresh').send({});
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/refresh token required/i);
    });

    it('rejects invalid or malformed refresh token with 401', async () => {
      const res = await request.post('/api/auth/refresh').send({ refreshToken: 'malformed.jwt.token' });
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/invalid or expired/i);
    });

    it('refreshes token via HTTP-only cookie with empty request body and enforces cookie policy', async () => {
      const user = await User.create({
        name: 'Cookie Test User',
        email: 'cookie@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const rawRefreshToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      const res = await request
        .post('/api/auth/refresh')
        .set('Cookie', [`refreshToken=${rawRefreshToken}`])
        .send({}); // Empty JSON body

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();

      const cookies = res.headers['set-cookie'];
      expect(cookies).toBeDefined();
      const cookieStr = Array.isArray(cookies) ? cookies.join(';') : cookies;
      expect(cookieStr).toContain('refreshToken=');
      expect(cookieStr.toLowerCase()).toContain('httponly');
      expect(cookieStr).toContain('Path=/api/auth');
    });

    it('rejects expired refresh token and clears cookie', async () => {
      const user = await User.create({
        name: 'Expired Token User',
        email: 'expired@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const expiredToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(expiredToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() - 1000), // Expired 1 second ago
      });

      const res = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: expiredToken });

      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/expired/i);
    });

    it('revokes entire token family upon token reuse attempt', async () => {
      const user = await User.create({
        name: 'Reuse User',
        email: 'reuse@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const familyId = crypto.randomUUID();
      const initialToken = generateRefreshToken(user);
      const initialHash = crypto.createHash('sha256').update(initialToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash: initialHash,
        family: familyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      // Legitimate rotation 1
      const rotRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: initialToken });
      expect(rotRes.status).toBe(200);
      const newRefreshToken = rotRes.body.data.refreshToken;

      // Age initial token past grace window (15 seconds)
      await RefreshToken.updateOne({ tokenHash: initialHash }, { revokedAt: new Date(Date.now() - 15000) });

      // Attacker attempts to replay initialToken
      const replayRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: initialToken });
      expect(replayRes.status).toBe(401);
      expect(replayRes.body.message).toContain('revoked');

      // The legitimately rotated token is now also revoked due to family revocation
      const compromisedRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: newRefreshToken });
      expect(compromisedRes.status).toBe(401);
    });

    it('handles concurrent refresh requests within grace window without revoking family', async () => {
      const user = await User.create({
        name: 'Concurrent User',
        email: 'concurrent@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const familyId = crypto.randomUUID();
      const initialToken = generateRefreshToken(user);
      const initialHash = crypto.createHash('sha256').update(initialToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash: initialHash,
        family: familyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      // Legitimate rotation 1
      const rotRes1 = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: initialToken });
      expect(rotRes1.status).toBe(200);
      expect(rotRes1.body.data.accessToken).toBeDefined();

      // Immediate concurrent request with initialToken within grace window (< 10 seconds)
      const rotRes2 = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: initialToken });
      expect(rotRes2.status).toBe(200);
      expect(rotRes2.body.data.accessToken).toBeDefined();

      // Family remains active, not revoked
      const activeCount = await RefreshToken.countDocuments({ family: familyId, revokedAt: null });
      expect(activeCount).toBeGreaterThanOrEqual(1);
    });

    it('user logout revokes refresh token in database and clears HTTP-only cookie', async () => {
      const user = await User.create({
        name: 'Logout Test User',
        email: 'logout@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const rawRefreshToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      const res = await request
        .post('/api/auth/logout')
        .set('Cookie', [`refreshToken=${rawRefreshToken}`])
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Verify token in MongoDB has been revoked
      const storedToken = await RefreshToken.findOne({ tokenHash });
      expect(storedToken?.revokedAt).toBeDefined();
      expect(storedToken?.revokedAt).not.toBeNull();

      // Verify Set-Cookie header cleared the cookie
      const cookies = res.headers['set-cookie'];
      expect(cookies).toBeDefined();
      const cookieStr = Array.isArray(cookies) ? cookies.join(';') : cookies;
      expect(cookieStr).toContain('refreshToken=;');
    });

    it('old-token replay after logout is strictly rejected with 401 and cannot refresh session', async () => {
      const user = await User.create({
        name: 'Replay After Logout User',
        email: 'replaypostlogout@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const rawRefreshToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      // User logs out
      const logoutRes = await request
        .post('/api/auth/logout')
        .set('Cookie', [`refreshToken=${rawRefreshToken}`])
        .send({});
      expect(logoutRes.status).toBe(200);

      // Replay the logged-out token
      const replayRes = await request
        .post('/api/auth/refresh')
        .set('Cookie', [`refreshToken=${rawRefreshToken}`])
        .send({});
      expect(replayRes.status).toBe(401);
      expect(replayRes.body.message).toMatch(/token reuse detected|invalid or expired/i);
    });

    it('refresh attempt after account deactivation is rejected with 403 and revokes token family', async () => {
      const user = await User.create({
        name: 'Deactivated Refresh User',
        email: 'deactrefresh@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const familyId = crypto.randomUUID();
      const rawRefreshToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: familyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      // Deactivate user in database
      await User.updateOne({ _id: user._id }, { $set: { isActive: false } });

      const res = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: rawRefreshToken });

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/account is deactivated/i);

      // Verify token family was revoked in database
      const activeCount = await RefreshToken.countDocuments({ family: familyId, revokedAt: null });
      expect(activeCount).toBe(0);
    });

    it('refresh attempt after user deletion is rejected with 401', async () => {
      const user = await User.create({
        name: 'Deleted User',
        email: 'deleted@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const rawRefreshToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      // Delete user
      await User.deleteOne({ _id: user._id });

      const res = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: rawRefreshToken });

      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/user not found/i);
    });

    it('refresh attempt when email verification is revoked is rejected with 403 and revokes token family', async () => {
      const user = await User.create({
        name: 'Unverified Refresh User',
        email: 'unverrefresh@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const familyId = crypto.randomUUID();
      const rawRefreshToken = generateRefreshToken(user);
      const tokenHash = crypto.createHash('sha256').update(rawRefreshToken).digest('hex');

      await RefreshToken.create({
        userId: user._id,
        tokenHash,
        family: familyId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      // Revoke email verification
      await User.updateOne({ _id: user._id }, { $set: { isEmailVerified: false } });

      const res = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: rawRefreshToken });

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/email verification required/i);

      // Verify token family was revoked in database
      const activeCount = await RefreshToken.countDocuments({ family: familyId, revokedAt: null });
      expect(activeCount).toBe(0);
    });
  });

  describe('6. Role-Based Access Boundary Enforcement', () => {
    it('prevents industry user from accessing operator-restricted endpoints', async () => {
      const industryUser = await User.create({
        name: 'Industry User',
        email: 'ind@role.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const token = generateToken(industryUser);
      const res = await request
        .get('/test/operator-only')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/access denied/i);
    });

    it('prevents operator user from accessing industry-restricted endpoints', async () => {
      const operatorUser = await User.create({
        name: 'Operator User',
        email: 'op@role.test',
        password: 'Password123!',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      });

      const token = generateToken(operatorUser);
      const res = await request
        .get('/test/industry-only')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/access denied/i);
    });

    it('allows both industry and operator on shared endpoints', async () => {
      const industryUser = await User.create({
        name: 'Industry User',
        email: 'ind2@role.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });
      const operatorUser = await User.create({
        name: 'Operator User',
        email: 'op2@role.test',
        password: 'Password123!',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      });

      const indRes = await request
        .get('/test/any-role')
        .set('Authorization', `Bearer ${generateToken(industryUser)}`);
      expect(indRes.status).toBe(200);

      const opRes = await request
        .get('/test/any-role')
        .set('Authorization', `Bearer ${generateToken(operatorUser)}`);
      expect(opRes.status).toBe(200);
    });

    it('cross-customer tenant isolation: industry user cannot view or track another customers freight request', async () => {
      const customerA = await User.create({
        name: 'Customer A',
        email: 'customerA@tenant.test',
        password: 'Password123!',
        role: 'industry',
        customerId: 'AFIS-CUST-AAAA111122',
        isActive: true,
        isEmailVerified: true,
      });

      const customerB = await User.create({
        name: 'Customer B',
        email: 'customerB@tenant.test',
        password: 'Password123!',
        role: 'industry',
        customerId: 'AFIS-CUST-BBBB222233',
        isActive: true,
        isEmailVerified: true,
      });

      // Customer A creates a freight booking
      const bookingA = await FreightRequest.create({
        userId: customerA._id,
        customerId: customerA.customerId,
        commodityType: 'Coal',
        sourceStation: 'Mumbai',
        destinationStation: 'Delhi',
        quantity: 500,
        preferredDate: new Date(),
        status: 'pending',
      });

      // Customer B attempts to track Customer A's freight booking
      const res = await request
        .get(`/api/freight/track/${bookingA._id}`)
        .set('Authorization', `Bearer ${generateToken(customerB)}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/unauthorized/i);

      // Customer A tracking own booking succeeds
      const ownRes = await request
        .get(`/api/freight/track/${bookingA._id}`)
        .set('Authorization', `Bearer ${generateToken(customerA)}`);

      expect(ownRes.status).toBe(200);
      expect(ownRes.body.data.freight._id.toString()).toBe(bookingA._id.toString());
    });
  });

  describe('7 & 8. Email Verification & Mongoose Document Persistence', () => {
    it('strictly blocks unverified user from accessing protected endpoints', async () => {
      const unverifiedUser = await User.create({
        name: 'Unverified User',
        email: 'unverified@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: false,
      });

      const token = generateToken(unverifiedUser);
      const res = await request
        .get('/test/any-role')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/email verification required/i);
    });

    it('strictly blocks deactivated user from accessing protected endpoints', async () => {
      const deactivatedUser = await User.create({
        name: 'Deactivated User',
        email: 'deactivated@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: false,
        isEmailVerified: true,
      });

      const token = generateToken(deactivatedUser);
      const res = await request
        .get('/test/any-role')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/account is deactivated/i);
    });

    it('automatically generates and persists customerId for industry user on real Mongoose doc when missing', async () => {
      const user = await User.create({
        name: 'Legacy No-CustomerId User',
        email: 'nocust@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      // Simulate legacy record without customerId via low-level collection update
      await User.collection.updateOne({ _id: user._id }, { $unset: { customerId: 1 } });
      const strippedUser = await User.findById(user._id);
      expect(strippedUser?.customerId).toBeUndefined();

      const token = generateToken(strippedUser!);
      const res = await request
        .get('/test/any-role')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);

      // Verify customerId was auto-generated and persisted to MongoDB by auth middleware
      const updatedUser = await User.findById(user._id);
      expect(updatedUser?.customerId).toBeDefined();
      expect(updatedUser?.customerId).toMatch(/^AFIS-CUST-[A-Z0-9]{10}$/);
    });

    it('resendVerification enforces anti-enumeration and creates verification token for unverified account', async () => {
      const unverified = await User.create({
        name: 'Pending Verify User',
        email: 'pending@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: false,
      });

      // Request resend for existing unverified user
      const res = await request
        .post('/api/auth/resend-verification')
        .send({ email: 'pending@afis.test' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toMatch(/if an unverified account exists/i);

      // Verify token hash was created on document in MongoDB
      const updated = await User.findById(unverified._id).select('+emailVerificationTokenHash +emailVerificationExpires');
      expect(updated?.emailVerificationTokenHash).toBeDefined();
      expect(updated?.emailVerificationExpires).toBeDefined();
      expect(updated?.emailVerificationExpires! > new Date()).toBe(true);

      // Request resend for non-existent email produces identical generic response (anti-enumeration)
      const fakeRes = await request
        .post('/api/auth/resend-verification')
        .send({ email: 'nonexistent@afis.test' });

      expect(fakeRes.status).toBe(200);
      expect(fakeRes.body.message).toBe(res.body.message);
    });

    it('verifyEmail strictly rejects malformed, expired, and already-used verification tokens', async () => {
      // 1. Malformed token (not 64-character hex)
      const malformedRes = await request
        .post('/api/auth/verify-email')
        .send({ token: 'too-short-token' });
      expect(malformedRes.status).toBe(400);
      expect(malformedRes.body.message).toMatch(/invalid verification token format/i);

      // 2. Setup user with valid token
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      const user = await User.create({
        name: 'Email Token Test User',
        email: 'tokenverify@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: false,
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });

      // 3. Expired token check
      await User.updateOne({ _id: user._id }, { $set: { emailVerificationExpires: new Date(Date.now() - 5000) } });
      const expiredRes = await request
        .post('/api/auth/verify-email')
        .send({ token: rawToken });
      expect(expiredRes.status).toBe(400);
      expect(expiredRes.body.message).toMatch(/invalid or has expired/i);

      // Reset to unexpired
      await User.updateOne({ _id: user._id }, { $set: { emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000) } });

      // 4. Successful verification
      const verifyRes = await request
        .post('/api/auth/verify-email')
        .send({ token: rawToken });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.success).toBe(true);

      const verifiedUser = await User.findById(user._id).select('+emailVerificationTokenHash');
      expect(verifiedUser?.isEmailVerified).toBe(true);
      expect(verifiedUser?.emailVerificationTokenHash).toBeUndefined();

      // 5. Replay attempt with same token fails immediately
      const replayRes = await request
        .post('/api/auth/verify-email')
        .send({ token: rawToken });
      expect(replayRes.status).toBe(400);
      expect(replayRes.body.message).toMatch(/invalid or has expired/i);
    });

    it('resendVerification enforces 15-minute rate-limiting cooldown per email address', async () => {
      const user = await User.create({
        name: 'Cooldown Test User',
        email: 'cooldown@afis.test',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: false,
      });

      // Request 1: successfully generates token
      const res1 = await request
        .post('/api/auth/resend-verification')
        .send({ email: 'cooldown@afis.test' });
      expect(res1.status).toBe(200);

      const u1 = await User.findById(user._id).select('+emailVerificationTokenHash');
      const initialHash = u1?.emailVerificationTokenHash;
      expect(initialHash).toBeDefined();

      // Immediate Request 2: within 15-minute cooldown
      const res2 = await request
        .post('/api/auth/resend-verification')
        .send({ email: 'cooldown@afis.test' });
      expect(res2.status).toBe(200);

      // Verify token in database was NOT regenerated (request was throttled)
      const u2 = await User.findById(user._id).select('+emailVerificationTokenHash');
      expect(u2?.emailVerificationTokenHash).toBe(initialHash);
    });
  });
});
