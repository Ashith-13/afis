/**
 * Global test setup for AFIS backend
 * Configures mocks, test utilities, and common test helpers
 */

// Wrap setInterval/clearInterval with unref to allow driver heartbeats while preventing hanging processes
const realSetInterval = global.setInterval;
const realClearInterval = global.clearInterval;

global.setInterval = ((callback: any, delay: number, ...args: any[]) => {
  const timer = realSetInterval(callback, delay, ...args);
  if (timer && typeof (timer as any).unref === 'function') {
    (timer as any).unref();
  }
  return timer;
}) as any;

global.clearInterval = ((id: any) => {
  realClearInterval(id);
}) as any;

import { MongoMemoryServer, MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import RedisMock from 'ioredis-mock';
import jwt from 'jsonwebtoken';

// Set test environment variables immediately so modules importing config/env validate cleanly
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-testing-only-32chars';
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-key-for-testing-only-32chars';
process.env.JWT_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.FRONTEND_URL = 'http://localhost:8080';
process.env.PORT = '5001';
process.env.MONGODB_URI = 'mongodb://localhost:27017/afis_test';
process.env.DATA_GOV_KEY = 'test-data-gov-key';

// Global test containers
let mongoServer: MongoMemoryReplSet | MongoMemoryServer;
let redisMock: RedisMock;

// Setup before all tests
beforeAll(async () => {
  // Start in-memory MongoDB
  mongoServer = await MongoMemoryServer.create();
  const mongoUri = mongoServer.getUri();

  await mongoose.connect(mongoUri, {
    maxPoolSize: 10,
  });

  // Ensure all Mongoose models are registered for populate() operations
  const modelPaths = [
    '../models/User',
    '../models/Rake',
    '../models/Route',
    '../models/FreightRequest',
    '../models/Wagon',
    '../models/Alert',
    '../models/AuditLog',
    '../models/Analytics',
    '../models/Station',
    '../models/RailEdge',
    '../models/WeatherSnapshot',
    '../models/RefreshToken',
    '../models/FreightStat',
    '../models/Forecast',
    '../models/ModelRun',
    '../models/OptimizationRun',
    '../models/SimulationRun',
    '../models/JobRun',
    '../models/InboundEvent',
  ];
  for (const modelPath of modelPaths) {
    try {
      jest.requireActual(modelPath);
    } catch {
      // Ignore if already compiled
    }
  }

  // Create Redis mock
  const RedisMock = (await import('ioredis-mock')).default;
  redisMock = new RedisMock();

  // Mock withTransaction on startSession for standalone in-memory Mongo test environment
  const realStartSession = mongoose.startSession.bind(mongoose);
  jest.spyOn(mongoose, 'startSession').mockImplementation(async (...args: any[]) => {
    const session = await realStartSession(...args);
    session.withTransaction = (async (cb: any) => {
      return await cb(session);
    }) as any;
    return session;
  });
}, 120000);

// Cleanup after all tests
afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
  if (redisMock) await redisMock.quit();
});

// Clear database between tests
beforeEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
  redisMock.flushall();
});

// Export test utilities
export const testUtils = {
  /**
   * Create a valid JWT access token for testing
   */
  generateAccessToken: (payload: object = {}) => {
    const defaultPayload = {
      id: '507f1f77bcf86cd799439011',
      email: 'test@example.com',
      role: 'industry',
      ...payload,
    };
    return jwt.sign(defaultPayload, process.env.JWT_SECRET!, { expiresIn: '15m' });
  },

  /**
   * Create a valid JWT refresh token for testing
   */
  generateRefreshToken: (payload: object = {}) => {
    const defaultPayload = {
      id: '507f1f77bcf86cd799439011',
      type: 'refresh',
      ...payload,
    };
    return jwt.sign(defaultPayload, process.env.JWT_REFRESH_SECRET!, { expiresIn: '7d' });
  },

  /**
   * Create an expired token for testing
   */
  generateExpiredToken: (payload: object = {}) => {
    const defaultPayload = {
      id: '507f1f77bcf86cd799439011',
      email: 'test@example.com',
      role: 'industry',
      ...payload,
    };
    return jwt.sign(defaultPayload, process.env.JWT_SECRET!, { expiresIn: '-1h' });
  },

  /**
   * Create mock Express request object
   */
  createMockRequest: (overrides: object = {}) => ({
    body: {},
    params: {},
    query: {},
    headers: {},
    ip: '127.0.0.1',
    method: 'GET',
    path: '/',
    originalUrl: '/',
    user: undefined,
    ...overrides,
  }),

  /**
   * Create mock Express response object
   */
  createMockResponse: () => {
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
      cookie: jest.fn().mockReturnThis(),
      clearCookie: jest.fn().mockReturnThis(),
      locals: {},
    };
    return res;
  },

  /**
   * Create mock Express next function
   */
  createMockNext: () => jest.fn(),

  /**
   * Create a valid MongoDB ObjectId string
   */
  createObjectId: () => new mongoose.Types.ObjectId().toString(),

  /**
   * Wait for a specified time (for async testing)
   */
  wait: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),

  /**
   * Get the Redis mock instance
   */
  getRedisMock: () => redisMock,
};

// Mock external API calls
jest.mock('axios', () => {
  const originalAxios = jest.requireActual('axios');
  return {
    ...originalAxios,
    create: () => ({
      get: jest.fn(),
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      interceptors: {
        request: { use: jest.fn() },
        response: { use: jest.fn() },
      },
    }),
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  };
});

// Mock ioredis
jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => redisMock);
});

// Mock node-cron
jest.mock('node-cron', () => ({
  schedule: jest.fn(() => ({ stop: jest.fn() })),
  validate: jest.fn(() => true),
}));

// Mock User model globally for authentication
jest.mock('../models/User', () => {
  const mockUser = {
    _id: '507f1f77bcf86cd799439011',
    email: 'test@example.com',
    name: 'Test User',
    role: 'operator',
    isActive: true,
    isEmailVerified: true,
    customerId: 'CUST-TEST-001',
  };
  return {
    findById: jest.fn().mockImplementation(() => ({
      select: jest.fn().mockResolvedValue(mockUser),
      then: (resolve: any) => Promise.resolve(mockUser).then(resolve),
      catch: (reject: any) => Promise.resolve(mockUser).catch(reject),
    })),
    findOne: jest.fn().mockImplementation(() => ({
      select: jest.fn().mockResolvedValue(mockUser),
      then: (resolve: any) => Promise.resolve(mockUser).then(resolve),
      catch: (reject: any) => Promise.resolve(mockUser).catch(reject),
    })),
    create: jest.fn().mockResolvedValue(mockUser),
    updateMany: jest.fn().mockResolvedValue({ acknowledged: true }),
    findByIdAndUpdate: jest.fn().mockResolvedValue(mockUser),
    countDocuments: jest.fn().mockResolvedValue(1),
    find: jest.fn().mockImplementation(() => ({
      select: jest.fn().mockResolvedValue([mockUser]),
      then: (resolve: any) => Promise.resolve([mockUser]).then(resolve),
    })),
    aggregate: jest.fn().mockResolvedValue([]),
  };
});

// Mock socket.io
jest.mock('socket.io', () => ({
  Server: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    emit: jest.fn(),
    to: jest.fn().mockReturnThis(),
    use: jest.fn(),
  })),
}));

// Suppress console.log/error in tests unless explicitly needed
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;

beforeAll(() => {
  console.log = jest.fn();
  console.error = jest.fn();
  console.warn = jest.fn();
});

afterAll(() => {
  console.log = originalConsoleLog;
  console.error = originalConsoleError;
  console.warn = originalConsoleWarn;
});