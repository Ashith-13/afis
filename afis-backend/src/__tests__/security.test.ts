jest.unmock('../models/User');

import express, { Application } from 'express';
import supertest from 'supertest';
import crypto from 'crypto';
import authRoutes from '../routes/authRoutes';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import AuditLog from '../models/AuditLog';
import mongoSanitize from '../middleware/mongoSanitize';
import { generateToken } from '../utils/jwt';
import env from '../config/env';
import { authenticate } from '../middleware/auth';
import { requireOperator, requireAdmin, requireAny } from '../middleware/roleCheck';
import jwt from 'jsonwebtoken';

const app: Application = express();
app.use(express.json());
app.use(mongoSanitize);
app.use('/api/auth', authRoutes);

app.get('/test/operator', authenticate, requireOperator, (_req, res) => res.json({ ok: true }));
app.get('/test/admin', authenticate, requireAdmin, (_req, res) => res.json({ ok: true }));
app.get('/test/any', authenticate, requireAny, (_req, res) => res.json({ ok: true }));

describe('Phase 3 — Authentication & Security Hardening', () => {
  const request = supertest(app);

  beforeEach(async () => {
    await User.deleteMany({});
    await RefreshToken.deleteMany({});
    await AuditLog.deleteMany({});
  });

  describe('Public Registration', () => {
    it('creates an industry user and ignores attempted privilege escalation to operator/admin', async () => {
      const res = await request
        .post('/api/auth/register')
        .send({
          name: 'Jane Doe',
          email: 'jane@example.com',
          password: 'Password123!',
          companyName: 'Doe Logistics',
          role: 'admin', // Attempted privilege escalation
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.role).toBe('industry'); // Must be enforced as industry

      const dbUser = await User.findOne({ email: 'jane@example.com' });
      expect(dbUser).toBeDefined();
      expect(dbUser?.role).toBe('industry');
    });

    it('rejects registration with invalid email or weak password', async () => {
      const res = await request
        .post('/api/auth/register')
        .send({
          name: 'J',
          email: 'invalid-email',
          password: '123',
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('creates an audit log entry on user registration', async () => {
      await request
        .post('/api/auth/register')
        .send({
          name: 'Audit User',
          email: 'audit@example.com',
          password: 'Password123!',
          companyName: 'Audit Freight Pvt Ltd',
        });

      const logs = await AuditLog.find({ userEmail: 'audit@example.com' });
      expect(logs.length).toBeGreaterThanOrEqual(1);
      expect(logs[0].action).toBe('CREATE');
    });
  });

  describe('Login & Account Lockout', () => {
    beforeEach(async () => {
      const user = new User({
        name: 'Test Login User',
        email: 'test@example.com',
        password: 'ValidPassword123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });
      await user.save();
    });

    it('successfully logs in with valid credentials, sets cookie and returns tokens', async () => {
      const res = await request
        .post('/api/auth/login')
        .send({
          email: 'test@example.com',
          password: 'ValidPassword123!',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).toBeDefined();
      expect(res.body.data.user.email).toBe('test@example.com');

      // Verify Set-Cookie header contains refreshToken and HttpOnly
      const cookies = res.headers['set-cookie'];
      expect(cookies).toBeDefined();
      const cookieStr = Array.isArray(cookies) ? cookies.join(';') : cookies;
      expect(cookieStr).toContain('refreshToken=');
      expect(cookieStr.toLowerCase()).toContain('httponly');

      // Verify AuditLog
      const logs = await AuditLog.find({ action: 'LOGIN', userEmail: 'test@example.com' });
      expect(logs.length).toBe(1);
    });

    it('locks account after 5 consecutive failed attempts (returns 423)', async () => {
      // 4 failed attempts
      for (let i = 0; i < 4; i++) {
        const res = await request
          .post('/api/auth/login')
          .send({
            email: 'test@example.com',
            password: 'WrongPassword!',
          });
        expect(res.status).toBe(401);
      }

      // 5th failed attempt triggers lockout
      const fifthRes = await request
        .post('/api/auth/login')
        .send({
          email: 'test@example.com',
          password: 'WrongPassword!',
        });
      expect(fifthRes.status).toBe(423);
      expect(fifthRes.body.message).toMatch(/Account.*locked/i);

      // Even correct password is now blocked while locked
      const blockedRes = await request
        .post('/api/auth/login')
        .send({
          email: 'test@example.com',
          password: 'ValidPassword123!',
        });
      expect(blockedRes.status).toBe(423);
    });
  });

  describe('Refresh Token Rotation and Reuse Detection', () => {
    it('rotates refresh token and detects reuse to revoke family', async () => {
      // 1. Create verified user and login to obtain initial refresh token
      await User.create({
        name: 'Token User',
        email: 'token@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const loginRes = await request
        .post('/api/auth/login')
        .send({
          email: 'token@example.com',
          password: 'Password123!',
        });

      const initialRefreshToken = loginRes.body.data.refreshToken;
      expect(initialRefreshToken).toBeDefined();

      // Verify refresh token is stored hashed in MongoDB
      const initialHash = crypto.createHash('sha256').update(initialRefreshToken).digest('hex');
      const tokenDoc = await RefreshToken.findOne({ tokenHash: initialHash });
      expect(tokenDoc).toBeDefined();
      expect(tokenDoc?.tokenHash).toBe(initialHash);
      const initialFamily = tokenDoc?.family;

      // 2. Perform rotation (refresh)
      const refreshRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: initialRefreshToken });

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.success).toBe(true);
      const newAccessToken = refreshRes.body.data.accessToken;
      const newRefreshToken = refreshRes.body.data.refreshToken;
      expect(newAccessToken).toBeDefined();
      expect(newRefreshToken).toBeDefined();
      expect(newRefreshToken).not.toBe(initialRefreshToken);

      // Verify old token is marked revoked
      const oldTokenDoc = await RefreshToken.findOne({ tokenHash: initialHash });
      expect(oldTokenDoc?.revokedAt).toBeDefined();

      // Verify new token exists with same family
      const newHash = crypto.createHash('sha256').update(newRefreshToken).digest('hex');
      const newTokenDoc = await RefreshToken.findOne({ tokenHash: newHash });
      expect(newTokenDoc).toBeDefined();
      expect(newTokenDoc?.family).toBe(initialFamily);

      // 3. Token Reuse Detection: Age the revoked token beyond the concurrency grace window (15s ago)
      await RefreshToken.updateOne({ tokenHash: initialHash }, { revokedAt: new Date(Date.now() - 15000) });

      const reuseRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: initialRefreshToken });

      expect(reuseRes.status).toBe(401);
      expect(reuseRes.body.message).toContain('revoked');

      // Entire family should now be revoked
      const allFamilyTokens = await RefreshToken.find({ family: initialFamily });
      expect(allFamilyTokens.length).toBeGreaterThan(0);
      for (const t of allFamilyTokens) {
        expect(t.revokedAt).toBeDefined();
      }

      // The new token should now also fail because family was compromised
      const compromisedRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: newRefreshToken });
      expect(compromisedRes.status).toBe(401);
    });

    it('handles concurrent refresh requests safely without revoking session', async () => {
      await User.create({
        name: 'Concurrent User',
        email: 'concurrent@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const loginRes = await request
        .post('/api/auth/login')
        .send({
          email: 'concurrent@example.com',
          password: 'Password123!',
        });

      const refreshTokenVal = loginRes.body.data.refreshToken;

      // Send 2 concurrent refresh requests simultaneously
      const [res1, res2] = await Promise.all([
        request.post('/api/auth/refresh').send({ refreshToken: refreshTokenVal }),
        request.post('/api/auth/refresh').send({ refreshToken: refreshTokenVal }),
      ]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(res1.body.success).toBe(true);
      expect(res2.body.success).toBe(true);
    });
  });

  describe('Logout Revocation', () => {
    it('revokes the refresh token and clears cookie on logout', async () => {
      await User.create({
        name: 'Logout User',
        email: 'logout@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const loginRes = await request
        .post('/api/auth/login')
        .send({
          email: 'logout@example.com',
          password: 'Password123!',
        });

      const refreshTokenVal = loginRes.body.data.refreshToken;
      const tokenHash = crypto.createHash('sha256').update(refreshTokenVal).digest('hex');

      // Call logout
      const logoutRes = await request
        .post('/api/auth/logout')
        .set('Cookie', [`refreshToken=${refreshTokenVal}`])
        .send({ refreshToken: refreshTokenVal });

      expect(logoutRes.status).toBe(200);
      expect(logoutRes.body.success).toBe(true);

      // Verify DB token is marked revoked
      const tokenDoc = await RefreshToken.findOne({ tokenHash });
      expect(tokenDoc?.revokedAt).toBeDefined();

      // Subsequent refresh with this token must fail
      const refreshRes = await request
        .post('/api/auth/refresh')
        .send({ refreshToken: refreshTokenVal });
      expect(refreshRes.status).toBe(401);
    });
  });

  describe('MongoDB Input Sanitization Middleware', () => {
    it('strips $ and . keys from body to prevent NoSQL injection', async () => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use(mongoSanitize);
      let capturedBody: any;
      testApp.post('/test-sanitize', (req, res) => {
        capturedBody = req.body;
        res.json({ ok: true });
      });

      const maliciousPayload = {
        username: 'admin',
        $where: 'this.password.length > 0',
        nested: {
          $gt: '',
          'dot.key': 'bad',
          validKey: 'good',
        },
      };

      await supertest(testApp)
        .post('/test-sanitize')
        .send(maliciousPayload);

      expect(capturedBody).toBeDefined();
      expect(capturedBody.$where).toBeUndefined();
      expect(capturedBody.username).toBe('admin');
      expect(capturedBody.nested.$gt).toBeUndefined();
      expect(capturedBody.nested['dot.key']).toBeUndefined();
      expect(capturedBody.nested.validKey).toBe('good');
    });
  });

  describe('Logout All Sessions Revocation', () => {
    it('revokes all refresh tokens for user across all sessions', async () => {
      // 1. Create user and login twice (simulating two devices)
      const user = await User.create({
        name: 'Multi Session User',
        email: 'multisession@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const token1 = jwt.sign({ id: user._id.toString(), email: user.email, role: user.role }, env.JWT_REFRESH_SECRET, { expiresIn: '7d' });
      const token2 = jwt.sign({ id: user._id.toString(), email: user.email, role: user.role }, env.JWT_REFRESH_SECRET, { expiresIn: '7d' });

      await RefreshToken.create({
        userId: user._id,
        tokenHash: crypto.createHash('sha256').update(token1).digest('hex'),
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      await RefreshToken.create({
        userId: user._id,
        tokenHash: crypto.createHash('sha256').update(token2).digest('hex'),
        family: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      const accessToken = generateToken(user);

      // Call logout-all with valid bearer token
      const res = await request
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Both tokens in DB must be revoked
      const tokensInDb = await RefreshToken.find({ userId: user._id });
      expect(tokensInDb.length).toBe(2);
      for (const t of tokensInDb) {
        expect(t.revokedAt).toBeDefined();
      }

      // Refresh attempts with either token must now be rejected
      const refreshRes1 = await request.post('/api/auth/refresh').send({ refreshToken: token1 });
      expect(refreshRes1.status).toBe(401);

      const refreshRes2 = await request.post('/api/auth/refresh').send({ refreshToken: token2 });
      expect(refreshRes2.status).toBe(401);
    });
  });

  describe('Access Token Verification and Expiry', () => {
    it('accepts valid access token and returns user profile', async () => {
      const user = await User.create({
        name: 'Profile User',
        email: 'profile@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const accessToken = generateToken(user);
      const res = await request
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.user.email).toBe('profile@example.com');
    });

    it('rejects expired access token', async () => {
      const user = await User.create({
        name: 'Expired User',
        email: 'expired@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const expiredToken = jwt.sign(
        { id: user._id.toString(), email: user.email, role: user.role },
        env.JWT_SECRET,
        { expiresIn: '-1s' }
      );

      const res = await request
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);

      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/invalid or expired/i);
    });

    it('rejects token with forged/wrong signature', async () => {
      const fakeToken = jwt.sign(
        { id: 'fakeid', email: 'fake@example.com', role: 'admin' },
        'wrong_secret_signature_key_that_is_at_least_32_chars_long'
      );

      const res = await request
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${fakeToken}`);

      expect(res.status).toBe(401);
    });

    it('rejects unauthenticated request', async () => {
      const res = await request.get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/no token provided/i);
    });
  });

  describe('Explicit Role-Based Access Control (RBAC) Policy', () => {
    let industryUser: any;
    let operatorUser: any;
    let adminUser: any;

    beforeEach(async () => {
      industryUser = await User.create({
        name: 'Industry User',
        email: 'ind@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });
      operatorUser = await User.create({
        name: 'Operator User',
        email: 'op@example.com',
        password: 'Password123!',
        role: 'operator',
        isActive: true,
        isEmailVerified: true,
      });
      adminUser = await User.create({
        name: 'Admin User',
        email: 'admin@example.com',
        password: 'Password123!',
        role: 'admin',
        isActive: true,
        isEmailVerified: true,
      });
    });

    it('requireOperator: allows operator and admin, but denies industry', async () => {
      const indToken = generateToken(industryUser);
      const opToken = generateToken(operatorUser);
      const adminToken = generateToken(adminUser);

      const indRes = await request.get('/test/operator').set('Authorization', `Bearer ${indToken}`);
      expect(indRes.status).toBe(403);
      expect(indRes.body.message).toMatch(/access denied/i);

      const opRes = await request.get('/test/operator').set('Authorization', `Bearer ${opToken}`);
      expect(opRes.status).toBe(200);
      expect(opRes.body.ok).toBe(true);

      const adminRes = await request.get('/test/operator').set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.ok).toBe(true);
    });

    it('requireAdmin: allows admin, but denies operator and industry', async () => {
      const indToken = generateToken(industryUser);
      const opToken = generateToken(operatorUser);
      const adminToken = generateToken(adminUser);

      const indRes = await request.get('/test/admin').set('Authorization', `Bearer ${indToken}`);
      expect(indRes.status).toBe(403);

      const opRes = await request.get('/test/admin').set('Authorization', `Bearer ${opToken}`);
      expect(opRes.status).toBe(403);

      const adminRes = await request.get('/test/admin').set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.ok).toBe(true);
    });

    it('requireAny: allows industry, operator, and admin, but denies unauthenticated', async () => {
      const indToken = generateToken(industryUser);
      const opToken = generateToken(operatorUser);
      const adminToken = generateToken(adminUser);

      const indRes = await request.get('/test/any').set('Authorization', `Bearer ${indToken}`);
      expect(indRes.status).toBe(200);

      const opRes = await request.get('/test/any').set('Authorization', `Bearer ${opToken}`);
      expect(opRes.status).toBe(200);

      const adminRes = await request.get('/test/any').set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);

      const unauthRes = await request.get('/test/any');
      expect(unauthRes.status).toBe(401);
    });
  });
});
