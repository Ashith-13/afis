import winston from 'winston';
import path from 'path';

const SENSITIVE_KEY_REGEX = /(password|secret|token|authorization|cookie|apiKey|privateKey|credential)/i;
const URI_CREDENTIAL_REGEX = /(mongodb(?:\+srv)?|redis|postgres|mysql|amqp):\/\/[^@]+@/gi;

export function redactSensitiveData(data: any): any {
  if (data === null || data === undefined) return data;
  if (typeof data === 'string') {
    return data.replace(URI_CREDENTIAL_REGEX, '$1://***:***@');
  }
  if (typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    return data.map(redactSensitiveData);
  }
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      result[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      result[key] = redactSensitiveData(value);
    } else if (typeof value === 'string') {
      result[key] = value.replace(URI_CREDENTIAL_REGEX, '$1://***:***@');
    } else {
      result[key] = value;
    }
  }
  return result;
}

const redactFormat = winston.format((info) => {
  if (typeof info.message === 'string') {
    info.message = info.message.replace(URI_CREDENTIAL_REGEX, '$1://***:***@');
  }
  for (const key of Object.keys(info)) {
    if (key !== 'level' && key !== 'timestamp') {
      info[key] = redactSensitiveData(info[key]);
    }
  }
  return info;
});

// Custom log format with structured JSON for production
const jsonFormat = winston.format.combine(
  redactFormat(),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
  winston.format.errors({ stack: true }),
  winston.format.metadata({ fillExcept: ['message', 'level', 'timestamp', 'service'] }),
  winston.format.json()
);

// Human-readable format for development
const devFormat = winston.format.combine(
  redactFormat(),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
  winston.format.errors({ stack: true }),
  winston.format.colorize({ all: true }),
  winston.format.printf(({ timestamp, level, message, stack, service, traceId, spanId, userId, ...metadata }) => {
    let msg = `[${timestamp}] ${level}: ${message}`;
    if (service) msg += ` [service=${service}]`;
    if (traceId) msg += ` [traceId=${traceId}]`;
    if (spanId) msg += ` [spanId=${spanId}]`;
    if (userId) msg += ` [userId=${userId}]`;
    if (Object.keys(metadata).length > 0) msg += ` ${JSON.stringify(metadata)}`;
    if (stack) msg += `\n${stack}`;
    return msg;
  })
);

import env from '../config/env';

const isProduction = env.NODE_ENV === 'production';
const logLevel = env.LOG_LEVEL || (isProduction ? 'info' : 'debug');

// Ensure logs directory exists
import fs from 'fs';
const logsDir = path.join(process.cwd(), 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const transports: winston.transport[] = [
  new winston.transports.Console({
    format: isProduction ? jsonFormat : devFormat,
  }),
];

// Add file transports in production
if (isProduction || env.LOG_TO_FILE) {
  transports.push(
    new winston.transports.File({
      filename: path.join(logsDir, 'error.log'),
      level: 'error',
      format: jsonFormat,
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
    }),
    new winston.transports.File({
      filename: path.join(logsDir, 'combined.log'),
      format: jsonFormat,
      maxsize: 10 * 1024 * 1024,
      maxFiles: 10,
    }),
    new winston.transports.File({
      filename: path.join(logsDir, 'audit.log'),
      level: 'info',
      format: jsonFormat,
      maxsize: 50 * 1024 * 1024, // 50MB
      maxFiles: 30,
    })
  );
}

const logger = winston.createLogger({
  level: logLevel,
  defaultMeta: {
    service: 'afis-backend',
    version: env.APP_VERSION,
    environment: env.NODE_ENV,
  },
  transports,
  exitOnError: false,
});

/**
 * Create child logger with additional context
 */
export function createChildLogger(meta: Record<string, any>): winston.Logger {
  return logger.child(meta);
}

/**
 * Log with trace context (for distributed tracing)
 */
export function logWithTrace(traceId: string, spanId: string) {
  return logger.child({ traceId, spanId });
}

/**
 * Structured logging helpers
 */
export const log = {
  error: (message: string, meta?: Record<string, any>) => logger.error(message, meta),
  warn: (message: string, meta?: Record<string, any>) => logger.warn(message, meta),
  info: (message: string, meta?: Record<string, any>) => logger.info(message, meta),
  http: (message: string, meta?: Record<string, any>) => logger.http(message, meta),
  debug: (message: string, meta?: Record<string, any>) => logger.debug(message, meta),
  verbose: (message: string, meta?: Record<string, any>) => logger.verbose(message, meta),
  silly: (message: string, meta?: Record<string, any>) => logger.silly(message, meta),
};

export default logger;