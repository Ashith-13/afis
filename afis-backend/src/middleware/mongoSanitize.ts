import { Request, Response, NextFunction } from 'express';

/**
 * Recursively strips keys starting with '$' or containing '.' from objects.
 * Prevents NoSQL injection attacks across request body, query, and params.
 */
function sanitizeObject(target: any): any {
  if (Array.isArray(target)) {
    return target.map((item) => sanitizeObject(item));
  }

  if (target !== null && typeof target === 'object' && !(target instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const key of Object.keys(target)) {
      if (key.startsWith('$') || key.includes('.')) {
        // Strip malicious operator keys
        continue;
      }
      cleaned[key] = sanitizeObject(target[key]);
    }
    return cleaned;
  }

  return target;
}

export const mongoSanitize = (req: Request, _res: Response, next: NextFunction): void => {
  if (req.body) {
    req.body = sanitizeObject(req.body);
  }
  if (req.query) {
    req.query = sanitizeObject(req.query);
  }
  if (req.params) {
    req.params = sanitizeObject(req.params);
  }
  next();
};

export default mongoSanitize;
