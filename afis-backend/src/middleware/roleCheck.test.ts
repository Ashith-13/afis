/**
 * Unit tests for RoleCheck Middleware
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import { requireRole, requireOperator, requireAdmin, requireAny } from './roleCheck';

describe('RoleCheck Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();

    mockReq = {
      user: undefined,
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();
  });

  describe('requireRole', () => {
    it('should allow access for matching role', () => {
      mockReq.user = { id: 'user1', role: 'operator' };
      const middleware = requireRole('operator');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
      expect(mockRes.status).not.toHaveBeenCalled();
    });

    it('should allow access for any of multiple roles', () => {
      mockReq.user = { id: 'user1', role: 'admin' };
      const middleware = requireRole('operator', 'admin');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should deny access for non-matching role', () => {
      mockReq.user = { id: 'user1', role: 'industry' };
      const middleware = requireRole('operator');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        message: expect.stringMatching(/access denied/i),
      }));
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should deny access when user not authenticated', () => {
      mockReq.user = undefined;
      const middleware = requireRole('operator');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        message: expect.stringMatching(/authentication required/i),
      }));
    });

    it('should deny access when user has no role', () => {
      mockReq.user = { id: 'user1' };
      const middleware = requireRole('operator');

      middleware(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(403);
    });
  });

  describe('requireOperator', () => {
    it('should allow operator', () => {
      mockReq.user = { id: 'user1', role: 'operator' };

      requireOperator(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should allow admin', () => {
      mockReq.user = { id: 'user1', role: 'admin' };

      requireOperator(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should deny industry', () => {
      mockReq.user = { id: 'user1', role: 'industry' };

      requireOperator(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(403);
    });
  });

  describe('requireAdmin', () => {
    it('should allow admin', () => {
      mockReq.user = { id: 'user1', role: 'admin' };

      requireAdmin(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should deny operator', () => {
      mockReq.user = { id: 'user1', role: 'operator' };

      requireAdmin(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    it('should deny industry', () => {
      mockReq.user = { id: 'user1', role: 'industry' };

      requireAdmin(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(403);
    });
  });

  describe('requireAny', () => {
    it('should allow industry user', () => {
      mockReq.user = { id: 'user1', role: 'industry' };

      requireAny(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should allow operator user', () => {
      mockReq.user = { id: 'user1', role: 'operator' };

      requireAny(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should allow admin user', () => {
      mockReq.user = { id: 'user1', role: 'admin' };

      requireAny(mockReq as Request, mockRes as Response, mockNext);

      expect(mockNext).toHaveBeenCalled();
    });

    it('should deny unauthenticated user', () => {
      mockReq.user = undefined;

      requireAny(mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(401);
    });
  });
});