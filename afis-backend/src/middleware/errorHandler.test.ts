/**
 * Unit tests for ErrorHandler Middleware
 * Target: 80% coverage
 */

import { Request, Response, NextFunction } from 'express';
import { errorHandler, notFound } from './errorHandler';

describe('ErrorHandler Middleware', () => {
  let mockReq: Partial<Request>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;

  beforeEach(() => {
    jest.clearAllMocks();

    mockReq = {
      method: 'GET',
      path: '/api/test',
      ip: '127.0.0.1',
      headers: { 'user-agent': 'test-agent' },
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    mockNext = jest.fn();
  });

  describe('errorHandler', () => {
    it('should handle custom AppError with statusCode and code', () => {
      const error: any = new Error('Custom error');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Custom error',
        timestamp: expect.any(String),
      }));
    });

    it('should handle generic Error with 500 status', () => {
      const error = new Error('Internal server error');

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(500);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Internal server error',
        timestamp: expect.any(String),
      }));
    });

    it('should handle Mongoose validation error', () => {
      const error: any = new Error('Validation failed');
      error.name = 'ValidationError';
      error.errors = {
        field1: { message: 'Field 1 is required' },
        field2: { message: 'Field 2 is invalid' },
      };

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Field 1 is required, Field 2 is invalid',
        timestamp: expect.any(String),
      }));
    });

    it('should handle Mongoose duplicate key error', () => {
      const error: any = new Error('Duplicate key');
      error.name = 'MongoServerError';
      error.code = 11000;
      error.keyValue = { email: 'test@example.com' };

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'email already exists.',
        timestamp: expect.any(String),
      }));
    });

    it('should handle Mongoose cast error', () => {
      const error: any = new Error('Invalid ID');
      error.name = 'CastError';
      error.path = '_id';
      error.value = 'invalid-id';

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Invalid _id: invalid-id',
        timestamp: expect.any(String),
      }));
    });

    it('should handle JWT errors', () => {
      const error: any = new Error('Invalid token');
      error.name = 'JsonWebTokenError';

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      expect(mockRes.status).toHaveBeenCalledWith(500); // JWT errors don't have special handling, falls to 500
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Invalid token',
        timestamp: expect.any(String),
      }));
    });

    it('should include stack trace in development', () => {
      process.env.NODE_ENV = 'development';

      const error = new Error('Test error');

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      const response = mockRes.json.mock.calls[0][0];
      expect(response).toHaveProperty('stack');
    });

    it('should not include stack trace in production', () => {
      process.env.NODE_ENV = 'production';

      const error = new Error('Test error');

      errorHandler(error, mockReq as Request, mockRes as Response, mockNext);

      const response = mockRes.json.mock.calls[0][0];
      expect(response).not.toHaveProperty('stack');
    });
  });

  describe('notFound', () => {
    it('should return 404 for unknown routes', () => {
      mockReq.method = 'GET';
      mockReq.path = '/api/unknown';

      notFound(mockReq as Request, mockRes as Response);

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        message: 'Route not found',
        timestamp: expect.any(String),
      }));
    });
  });
});