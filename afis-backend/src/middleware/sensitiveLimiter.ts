import rateLimit from 'express-rate-limit';
import env from '../config/env';

/**
 * Tighter per-IP limit for unauthenticated, enumeration-sensitive endpoints
 * (password reset, invitation preview). Applied on top of the global /api limiter.
 */
export const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please wait a few minutes and try again.' },
});

export default sensitiveLimiter;
