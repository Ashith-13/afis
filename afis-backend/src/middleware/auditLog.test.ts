/**
 * Unit tests for AuditLog Middleware
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import { auditLog, setAuditBeforeState, addAuditBusinessContext, mapMethodToAction, getChangedFields } from './auditLog';
import AuditLog from '../models/AuditLog';
import crypto from 'crypto';

jest.mock('../models/AuditLog');
jest.mock('../utils/logger');

const mockAuditLog = AuditLog as jest.Mocked<typeof AuditLog>;

describe('AuditLog Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();

    mockReq = {
      method: 'POST',
      path: '/api/freight-requests',
      body: { commodityType: 'coal', quantity: 1000 },
      query: {},
      params: {},
      headers: {
        'user-agent': 'test-agent',
        'accept-language': 'en-US',
      },
      ip: '127.0.0.1',
      user: { id: 'user1', email: 'test@example.com', role: 'industry' },
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
      statusCode: 201,
      on: jest.fn().mockImplementation((event: string, cb: Function) => {
        if (event === 'finish') {
          setImmediate(() => cb());
        }
        return mockRes;
      }),
    };

    mockNext = jest.fn();

    mockAuditLog.create.mockResolvedValue({} as any);
  });

  describe('auditLog', () => {
    it('should log mutating operations', async () => {
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();

      // Wait for async logging
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CREATE',
          resource: 'FreightRequest',
          method: 'POST',
          endpoint: '/api/freight-requests',
          responseStatus: 201,
          userId: 'user1',
          userRole: 'industry',
          userEmail: 'test@example.com',
        })
      );
    });

    it('should skip excluded paths', async () => {
      mockReq.path = '/health';
      const middleware = auditLog({ excludePaths: ['/health'] });

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(mockAuditLog.create).not.toHaveBeenCalled();
    });

    it('should skip non-mutating GET requests', async () => {
      mockReq.method = 'GET';
      mockReq.path = '/api/freight-requests';
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(mockAuditLog.create).not.toHaveBeenCalled();
    });

    it('should log GET requests with /export path', async () => {
      mockReq.method = 'GET';
      mockReq.path = '/api/freight-requests/export';
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'EXPORT' })
      );
    });

    it('should sanitize sensitive fields', async () => {
      mockReq.body = { password: 'secret123', commodityType: 'coal' };
      const middleware = auditLog({ sensitiveFields: ['password'] });

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          requestBody: expect.objectContaining({ password: '[REDACTED]' }),
        })
      );
    });

    it('should capture before state for UPDATE', async () => {
      mockReq.method = 'PUT';
      mockReq.params = { id: '123' };
      setAuditBeforeState(mockReq as Request, { quantity: 500, status: 'pending' });

      const middleware = auditLog();

      mockRes.statusCode = 200;

      await middleware(mockReq as Request, mockRes as Response, mockNext);
      (mockRes.send as any)({ quantity: 1000, status: 'pending' });

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          before: expect.objectContaining({ quantity: 500 }),
          changedFields: expect.arrayContaining(['quantity']),
        })
      );
    });

    it('should handle response body capture', async () => {
      const middleware = auditLog({ captureResponseBody: true });

      await middleware(mockReq as Request, mockRes as Response, mockNext);
      (mockRes.send as any)({ status: 'success', data: { id: '123' } });

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          after: expect.any(Object),
        })
      );
    });

    it('should not log 5xx responses', async () => {
      mockRes.statusCode = 500;
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).not.toHaveBeenCalled();
    });

    it('should include compliance flags', async () => {
      mockReq.body = { commodityType: 'coal', quantity: 1000 };
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          complianceFlags: expect.arrayContaining(['PII', 'FINANCIAL']),
        })
      );
    });

    it('should include retention category', async () => {
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(mockAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          retentionCategory: 'extended',
        })
      );
    });

    it('should generate hash chain for tamper detection', async () => {
      const middleware = auditLog();

      await middleware(mockReq as Request, mockRes as Response, mockNext);

      await new Promise(resolve => setTimeout(resolve, 10));

      const callArgs = mockAuditLog.create.mock.calls[0][0];
      expect(callArgs).toHaveProperty('hash');
      expect(callArgs).toHaveProperty('previousHash');
      expect(callArgs.hash).toHaveLength(64); // SHA-256
    });
  });

  describe('setAuditBeforeState', () => {
    it('should set before state on request', () => {
      const beforeState = { quantity: 500, status: 'pending' };
      setAuditBeforeState(mockReq as Request, beforeState);

      expect((mockReq as any).auditBeforeState).toEqual(beforeState);
    });
  });

  describe('addAuditBusinessContext', () => {
    it('should add business context to audit context', () => {
      // First run auditLog to create auditContext
      const middleware = auditLog();
      middleware(mockReq as Request, mockRes as Response, mockNext);

      // Now add business context
      addAuditBusinessContext(mockReq as Request, { freightRequestId: '123', commodity: 'coal' });

      expect((mockReq as any).auditContext?.businessContext).toEqual({
        freightRequestId: '123',
        commodity: 'coal',
      });
    });
  });

  describe('extractResourceFromPath', () => {
    it('should map plural paths to singular resources', async () => {
      const testCases = [
        { path: '/api/freight-requests', expected: 'FreightRequest' },
        { path: '/api/wagons', expected: 'Wagon' },
        { path: '/api/rakes', expected: 'Rake' },
        { path: '/api/routes', expected: 'Route' },
        { path: '/api/users', expected: 'User' },
        { path: '/api/alerts', expected: 'Alert' },
        { path: '/api/analytics', expected: 'Analytics' },
        { path: '/api/simulations', expected: 'Simulation' },
        { path: '/api/ai', expected: 'AIModel' },
      ];

      for (const { path, expected } of testCases) {
        mockReq.method = 'POST';
        mockReq.path = path;
        const middleware = auditLog();
        await middleware(mockReq as Request, mockRes as Response, mockNext);
        await new Promise(resolve => setTimeout(resolve, 10));

        const callArgs = mockAuditLog.create.mock.calls.pop()?.[0];
        expect(callArgs?.resource).toBe(expected);
        jest.clearAllMocks();
      }
    });
  });

  describe('mapMethodToAction', () => {
    it('should map HTTP methods to actions', () => {
      const testCases = [
        { method: 'POST', path: '/api/test', expected: 'CREATE' },
        { method: 'GET', path: '/api/test', expected: 'READ' },
        { method: 'PUT', path: '/api/test', expected: 'UPDATE' },
        { method: 'PATCH', path: '/api/test', expected: 'UPDATE' },
        { method: 'DELETE', path: '/api/test', expected: 'DELETE' },
        { method: 'POST', path: '/api/auth/login', expected: 'LOGIN' },
        { method: 'POST', path: '/api/auth/logout', expected: 'LOGOUT' },
        { method: 'POST', path: '/api/freight/approve', expected: 'APPROVE' },
        { method: 'POST', path: '/api/freight/reject', expected: 'REJECT' },
        { method: 'GET', path: '/api/export', expected: 'EXPORT' },
      ];

      for (const { method, path, expected } of testCases) {
        expect(mapMethodToAction(method, path)).toBe(expected);
      }
    });
  });

  describe('getChangedFields', () => {
    it('should detect changed fields', () => {
      const before = { quantity: 500, status: 'pending', commodity: 'coal' };
      const after = { quantity: 1000, status: 'approved', commodity: 'coal' };

      expect(getChangedFields(before, after)).toEqual(['quantity', 'status']);
    });
  });
});