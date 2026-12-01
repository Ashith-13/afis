jest.unmock('../models/User');

import mongoose from 'mongoose';
import { Wagon } from '../models/Wagon';
import { FreightRequest } from '../models/FreightRequest';
import { Rake } from '../models/Rake';
import { Alert } from '../models/Alert';
import { AuditLog } from '../models/AuditLog';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import { bookFreight } from '../controllers/freightController';
import { createWagon, updateWagonLocation } from '../controllers/wagonController';
import { createRake } from '../controllers/rakeController';
import { createAlert, resolveAlert } from '../controllers/alertController';
import { register, login, logout } from '../controllers/authController';

jest.mock('express-validator', () => ({
  validationResult: jest.fn().mockReturnValue({ isEmpty: () => true, array: () => [] }),
}));

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    body: null,
    cookies: {} as Record<string, any>,
    clearedCookies: [] as string[],
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
    cookie(name: string, val: any, opts: any) {
      this.cookies[name] = { val, opts };
      return this;
    },
    clearCookie(name: string, opts: any) {
      this.clearedCookies.push(name);
      delete this.cookies[name];
      return this;
    },
  };
  return res;
}

describe('AFIS F13: Controller Audit Logging Integrity', () => {
  beforeEach(async () => {
    await Promise.all([
      Wagon.deleteMany({}),
      FreightRequest.deleteMany({}),
      Rake.deleteMany({}),
      Alert.deleteMany({}),
      AuditLog.deleteMany({}),
      User.deleteMany({}),
      RefreshToken.deleteMany({}),
    ]);
  });

  it('bookFreight creates an explicit AuditLog entry with domain context', async () => {
    const userId = new mongoose.Types.ObjectId();
    const req: any = {
      user: { id: userId.toString(), role: 'industry', email: 'shipper@example.com' },
      body: {
        commodityType: 'Coal',
        sourceStation: 'NDLS',
        destinationStation: 'CNB',
        quantity: 1200,
        preferredDate: '2026-12-01',
        requiredDeliveryDate: '2026-12-15',
      },
      headers: { 'x-correlation-id': 'corr-book-1', 'user-agent': 'JestAudit' },
      ip: '127.0.0.1',
      originalUrl: '/api/freight/book',
      method: 'POST',
    };
    const res = createMockResponse();
    const next = jest.fn();

    await bookFreight(req, res, next);

    expect(res.statusCode).toBe(201);
    expect(res.body?.success).toBe(true);
    const createdRequestId = res.body?.data?.freight?._id;
    expect(createdRequestId).toBeDefined();

    const audit = await AuditLog.findOne({ resourceId: createdRequestId.toString() });
    expect(audit).not.toBeNull();
    expect(audit?.action).toBe('CREATE');
    expect(audit?.resource).toBe('FreightRequest');
    expect(audit?.userId).toBe(userId.toString());
    expect(audit?.userRole).toBe('industry');
    expect(audit?.correlationId).toBe('corr-book-1');
    expect(audit?.businessContext?.commodity).toBe('Coal');
    expect(audit?.businessContext?.station).toBe('NDLS');
  });

  it('createWagon writes an AuditLog entry with actor details', async () => {
    const userId = new mongoose.Types.ObjectId();
    const req: any = {
      user: { id: userId.toString(), role: 'operator', email: 'operator@railways.gov.in' },
      body: {
        wagonNumber: 'WAG-AUDIT-001',
        wagonType: 'BOXN',
        capacity: 60,
        currentLocation: 'HWH',
      },
      headers: { 'x-correlation-id': 'corr-wagon-create', 'user-agent': 'JestAudit' },
      ip: '127.0.0.1',
      originalUrl: '/api/wagons',
      method: 'POST',
    };
    const res = createMockResponse();
    const next = jest.fn();

    await createWagon(req, res, next);

    expect(res.statusCode).toBe(201);
    const wagonId = res.body?.data?.wagon?._id;
    expect(wagonId).toBeDefined();

    const audit = await AuditLog.findOne({ resource: 'Wagon', resourceId: wagonId.toString() });
    expect(audit).not.toBeNull();
    expect(audit?.action).toBe('CREATE');
    expect(audit?.userId).toBe(userId.toString());
    expect(audit?.after?.wagonNumber).toBe('WAG-AUDIT-001');
  });

  it('updateWagonLocation captures before, after, and changedFields in AuditLog', async () => {
    const wagon = await Wagon.create({
      wagonNumber: 'WAG-AUDIT-002',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'MGS',
      status: 'available',
    });

    const userId = new mongoose.Types.ObjectId();
    const req: any = {
      params: { id: wagon._id.toString() },
      user: { id: userId.toString(), role: 'operator', email: 'operator@railways.gov.in' },
      body: { location: 'DDU' },
      headers: { 'x-correlation-id': 'corr-wagon-loc', 'user-agent': 'JestAudit' },
      ip: '127.0.0.1',
      originalUrl: `/api/wagons/${wagon._id}/location`,
      method: 'PUT',
    };
    const res = createMockResponse();
    const next = jest.fn();

    await updateWagonLocation(req, res, next);

    expect(res.statusCode).toBe(200);

    const audit = await AuditLog.findOne({ resource: 'Wagon', resourceId: wagon._id.toString() });
    expect(audit).not.toBeNull();
    expect(audit?.action).toBe('UPDATE');
    expect(audit?.before?.location).toBe('MGS');
    expect(audit?.after?.location).toBe('DDU');
    expect(audit?.changedFields).toEqual(expect.arrayContaining(['currentLocation', 'currentStation']));
  });

  it('createAlert and resolveAlert write audit logs with state transitions', async () => {
    const userId = new mongoose.Types.ObjectId();
    const createReq: any = {
      user: { id: userId.toString(), role: 'operator', email: 'operator@railways.gov.in' },
      body: {
        category: 'system',
        severity: 'warning',
        message: 'Severe congestion at junction',
      },
      headers: { 'x-correlation-id': 'corr-alert-1', 'user-agent': 'JestAudit' },
      ip: '127.0.0.1',
      originalUrl: '/api/alerts',
      method: 'POST',
    };
    const createRes = createMockResponse();
    const next = jest.fn();

    await createAlert(createReq, createRes, next);
    expect(createRes.statusCode).toBe(201);
    const alertId = createRes.body?.data?.alert?._id;
    expect(alertId).toBeDefined();

    const createAudit = await AuditLog.findOne({ resource: 'Alert', action: 'CREATE', resourceId: alertId.toString() });
    expect(createAudit).not.toBeNull();
    expect(createAudit?.after?.severity).toBe('warning');

    // Resolve Alert
    const resolveReq: any = {
      params: { id: alertId.toString() },
      user: { id: userId.toString(), role: 'operator', email: 'operator@railways.gov.in' },
      body: {},
      headers: { 'x-correlation-id': 'corr-alert-2', 'user-agent': 'JestAudit' },
      ip: '127.0.0.1',
      originalUrl: `/api/alerts/${alertId}/resolve`,
      method: 'POST',
    };
    const resolveRes = createMockResponse();

    await resolveAlert(resolveReq, resolveRes, next);
    expect(resolveRes.statusCode).toBe(200);

    const resolveAudit = await AuditLog.findOne({ resource: 'Alert', action: 'UPDATE', resourceId: alertId.toString() });
    expect(resolveAudit).not.toBeNull();
    expect(resolveAudit?.before?.isResolved).toBe(false);
    expect(resolveAudit?.after?.isResolved).toBe(true);
    expect(resolveAudit?.changedFields).toEqual(expect.arrayContaining(['isResolved', 'resolvedAt', 'resolvedBy']));
  });

  it('createRake without wagons creates an AuditLog entry', async () => {
    const userId = new mongoose.Types.ObjectId();
    const req: any = {
      user: { id: userId.toString(), role: 'operator', email: 'operator@railways.gov.in' },
      body: {
        rakeNumber: 'RAKE-EMPTY-001',
        totalCapacity: 0,
        status: 'maintenance',
      },
      headers: { 'x-correlation-id': 'corr-rake-create', 'user-agent': 'JestAudit' },
      ip: '127.0.0.1',
      originalUrl: '/api/rakes',
      method: 'POST',
    };
    const res = createMockResponse();
    const next = jest.fn();

    await createRake(req, res, next);

    expect(res.statusCode).toBe(201);
    const rakeId = res.body?.data?.rake?._id;
    expect(rakeId).toBeDefined();

    const audit = await AuditLog.findOne({ resource: 'Rake', resourceId: rakeId.toString() });
    expect(audit).not.toBeNull();
    expect(audit?.action).toBe('CREATE');
    expect(audit?.userId).toBe(userId.toString());
    expect(audit?.after?.rakeNumber).toBe('RAKE-EMPTY-001');
  });

  describe('AFIS F13 Correction 9: Mandatory Audit Persistence Failure Semantics', () => {
    it('bookFreight aborts when AuditLog.create rejects', async () => {
      const originalCreate = AuditLog.create;
      AuditLog.create = jest.fn().mockRejectedValue(new Error('Audit persistence disk failure'));

      const userId = new mongoose.Types.ObjectId();
      const req: any = {
        user: { id: userId.toString(), role: 'industry', email: 'shipper@example.com' },
        body: {
          commodityType: 'Grain',
          sourceStation: 'PUN',
          destinationStation: 'BOM',
          quantity: 500,
          preferredDate: '2026-12-05',
          requiredDeliveryDate: '2026-12-20',
        },
        headers: { 'x-correlation-id': 'corr-book-fail' },
        ip: '127.0.0.1',
        originalUrl: '/api/freight/book',
        method: 'POST',
      };
      const res = createMockResponse();
      let caughtError: any = null;
      const next = jest.fn((err) => { caughtError = err; });

      try {
        await bookFreight(req, res, next);
      } finally {
        AuditLog.create = originalCreate;
      }

      // Propagates error to next handler without swallowing or sending success
      expect(caughtError).toBeDefined();
      expect(caughtError.message).toBe('Audit persistence disk failure');
      expect(res.body).toBeNull();
    });

    it('createWagon aborts when AuditLog.create rejects', async () => {
      const originalCreate = AuditLog.create;
      AuditLog.create = jest.fn().mockRejectedValue(new Error('Audit DB failure'));

      const userId = new mongoose.Types.ObjectId();
      const req: any = {
        user: { id: userId.toString(), role: 'operator', email: 'operator@railways.gov.in' },
        body: {
          wagonNumber: 'WAG-FAIL-001',
          wagonType: 'BOXN',
          capacity: 60,
          currentLocation: 'HWH',
        },
        headers: { 'x-correlation-id': 'corr-wagon-fail' },
        ip: '127.0.0.1',
        originalUrl: '/api/wagons',
        method: 'POST',
      };
      const res = createMockResponse();
      let caughtError: any = null;
      const next = jest.fn((err) => { caughtError = err; });

      try {
        await createWagon(req, res, next);
      } finally {
        AuditLog.create = originalCreate;
      }

      expect(caughtError).toBeDefined();
      expect(caughtError.message).toBe('Audit DB failure');
      expect(res.body).toBeNull();
    });

    it('register fails closed and reverts user/token records if AuditLog.create rejects', async () => {
      const originalCreate = AuditLog.create;
      AuditLog.create = jest.fn().mockRejectedValue(new Error('Audit persistence failure'));

      const req: any = {
        body: {
          name: 'Audit Test Shipper',
          email: 'audit_shipper@example.com',
          password: 'Password123!',
          company: 'Audit Rail Logistics',
        },
        headers: { 'user-agent': 'JestAudit' },
        ip: '127.0.0.1',
      };
      const res = createMockResponse();
      const next = jest.fn();

      try {
        await register(req, res, next);
      } finally {
        AuditLog.create = originalCreate;
      }

      expect(res.statusCode).toBe(500);
      expect(res.body?.success).toBe(false);
      expect(res.body?.message).toContain('Registration audit logging failed');
      // Registration never issues a session (tokens are withheld until email verification),
      // so there is no cookie to clear; assert none was set.
      expect(res.cookies.refreshToken).toBeUndefined();

      // User and RefreshToken must have been rolled back / deleted
      const userCount = await User.countDocuments({ email: 'audit_shipper@example.com' });
      expect(userCount).toBe(0);
      const tokenCount = await RefreshToken.countDocuments();
      expect(tokenCount).toBe(0);
    });

    it('login fails closed and deletes refresh token if AuditLog.create rejects', async () => {
      const user = await User.create({
        name: 'Login Shipper',
        email: 'login_audit@example.com',
        password: 'Password123!',
        role: 'industry',
        isActive: true,
        isEmailVerified: true,
      });

      const originalCreate = AuditLog.create;
      AuditLog.create = jest.fn().mockRejectedValue(new Error('Audit disk full'));

      const req: any = {
        body: {
          email: 'login_audit@example.com',
          password: 'Password123!',
        },
        headers: { 'user-agent': 'JestAudit' },
        ip: '127.0.0.1',
      };
      const res = createMockResponse();
      const next = jest.fn();

      try {
        await login(req, res, next);
      } finally {
        AuditLog.create = originalCreate;
      }

      expect(res.statusCode).toBe(500);
      expect(res.body?.success).toBe(false);
      expect(res.body?.message).toContain('Authentication audit logging failed');
      expect(res.clearedCookies).toContain('refreshToken');

      // Refresh token must not exist
      const tokenCount = await RefreshToken.countDocuments({ userId: user._id });
      expect(tokenCount).toBe(0);
    });

    it('logout retains irrevocable token revocation and cookie clearing even if AuditLog.create rejects', async () => {
      const userId = new mongoose.Types.ObjectId();
      const rawToken = 'test-refresh-token-value';
      const crypto = require('crypto');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      await RefreshToken.create({
        userId,
        tokenHash,
        family: 'fam-audit-1',
        expiresAt: new Date(Date.now() + 100000),
      });

      const originalCreate = AuditLog.create;
      AuditLog.create = jest.fn().mockRejectedValue(new Error('Audit disk full'));

      const req: any = {
        body: { refreshToken: rawToken },
        user: { id: userId.toString(), email: 'logout@example.com', role: 'industry' },
        headers: { 'user-agent': 'JestAudit' },
        ip: '127.0.0.1',
      };
      const res = createMockResponse();
      const next = jest.fn();

      try {
        await logout(req, res, next);
      } finally {
        AuditLog.create = originalCreate;
      }

      // Logout must succeed (HTTP 200) so the user is never trapped in a session
      expect(res.statusCode).toBe(200);
      expect(res.body?.success).toBe(true);
      expect(res.clearedCookies).toContain('refreshToken');

      // The refresh token must remain REVOKED in database
      const tokenRecord = await RefreshToken.findOne({ tokenHash });
      expect(tokenRecord).not.toBeNull();
      expect(tokenRecord?.revokedAt).not.toBeNull();
    });
  });
});

