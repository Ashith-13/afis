import { Request, Response, NextFunction } from 'express';
import { Error as MongooseError } from 'mongoose';
import logger from '../utils/logger';
import env from '../config/env';
import { recordServiceError } from '../metrics/prometheus';
interface AppError extends Error { statusCode?: number; code?: number; path?: string; value?: string; keyValue?: Record<string, string>; errors?: Record<string, { message: string }>; }
export const errorHandler = (err: AppError, _req: Request, res: Response, _next: NextFunction): void => {
  logger.error(err.message, { stack: err.stack });
  recordServiceError(err.name || 'InternalServerError');
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  if (err.code === 11000 && err.keyValue) { statusCode = 400; message = `${Object.keys(err.keyValue)[0]} already exists.`; }
  else if (err.name === 'MongoServerError') { statusCode = 503; message = 'Database service temporarily unavailable. Please try again later.'; }
  else if (statusCode >= 500 && (message.includes('not allowed to do action') || message.includes('ECONNREFUSED') || message.includes('MongoServerError'))) { message = 'An internal server error occurred. Please try again later.'; }
  if (err instanceof MongooseError.ValidationError || err.name === 'ValidationError') { statusCode = 400; message = err.errors ? Object.values(err.errors).map((e: any) => e.message).join(', ') : err.message; }
  if (err instanceof MongooseError.CastError || err.name === 'CastError') { statusCode = 400; message = `Invalid ${err.path}: ${err.value}`; }
  res.status(statusCode).json({ success: false, message, ...(env.NODE_ENV === 'development' && { stack: err.stack }), timestamp: new Date().toISOString() });
};
export const notFound = (_req: Request, res: Response): void => {
  res.status(404).json({ success: false, message: 'Route not found', timestamp: new Date().toISOString() });
};
