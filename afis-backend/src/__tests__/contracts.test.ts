/**
 * AFIS Contract Snapshot Tests — Phase 0B
 *
 * Verifies that every API endpoint the frontend calls returns a response body
 * whose top-level keys and their JS types match the JSON contract snapshots stored
 * in afis-backend/tests/contracts/*.json.
 *
 * Uses the in-memory MongoDB and Redis mock initialized by setup.ts.
 */

import path from 'path';
import fs from 'fs';
import express, { Application } from 'express';
import supertest from 'supertest';
import jwt from 'jsonwebtoken';

import authRoutes from '../routes/authRoutes';
import alertRoutes from '../routes/alertRoutes';
import analyticsRoutes from '../routes/analyticsRoutes';
import wagonRoutes from '../routes/wagonRoutes';
import rakeRoutes from '../routes/rakeRoutes';
import routeRoutes from '../routes/routeRoutes';
import freightRoutes from '../routes/freightRoutes';
import demandRoutes from '../routes/demandRoutes';
import simulationRoutes from '../routes/simulationRoutes';
import aiRoutes from '../routes/aiRoutes';
import { mlClient } from '../services/mlClient';

import User from '../models/User';
import Alert from '../models/Alert';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import FreightRequest from '../models/FreightRequest';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CONTRACT_DIR = path.resolve(__dirname, '../../tests/contracts');

interface ContractFile {
  description: string;
  status: number;
  shape: Record<string, unknown>;
}

function loadContract(filename: string): ContractFile {
  const full = path.join(CONTRACT_DIR, filename);
  return JSON.parse(fs.readFileSync(full, 'utf-8')) as ContractFile;
}

/**
 * Recursively verify that every key in `shape` exists in `actual` and that
 * the typeof value matches (or the value is null when shape type is "object|null").
 */
function verifyShape(
  actual: Record<string, unknown>,
  shape: Record<string, unknown>,
  prefix = 'data'
): void {
  for (const [key, expectedType] of Object.entries(shape)) {
    const fullKey = `${prefix}.${key}`;
    expect(actual).toHaveProperty(key);

    const val = actual[key];

    if (typeof expectedType === 'string') {
      const acceptedTypes = expectedType.split('|');
      const actualType = val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val;
      expect(acceptedTypes).toContain(actualType);
    } else if (typeof expectedType === 'object' && expectedType !== null && val !== null) {
      verifyShape(val as Record<string, unknown>, expectedType as Record<string, unknown>, fullKey);
    }
  }
}

/** Verify the full response against a contract snapshot */
function verifyContract(
  response: { status: number; body: Record<string, unknown> },
  contract: ContractFile
): void {
  expect(response.status).toBe(contract.status);

  const body = response.body;
  expect(typeof body.success).toBe('boolean');
  expect(typeof body.message).toBe('string');
  expect(typeof body.timestamp).toBe('string');
  expect(body.data).toBeDefined();

  verifyShape(body.data as Record<string, unknown>, contract.shape.data as Record<string, unknown>);
}

// ─── Express App Setup ────────────────────────────────────────────────────────

const app: Application = express();
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/wagons', wagonRoutes);
app.use('/api/rakes', rakeRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/freight', freightRoutes);
app.use('/api/demand', demandRoutes);
app.use('/api/simulation', simulationRoutes);
app.use('/api/ai', aiRoutes);

let industryToken: string;
let operatorToken: string;

const INDUSTRY_ID = '507f1f77bcf86cd799439011';
const OPERATOR_ID = '507f1f77bcf86cd799439012';

beforeAll(async () => {
  const secret = process.env.JWT_SECRET || 'test-jwt-secret-key-for-testing-only';
  industryToken = jwt.sign({ id: INDUSTRY_ID, email: 'ind@afis.test', role: 'industry' }, secret, { expiresIn: '1h' });
  operatorToken = jwt.sign({ id: OPERATOR_ID, email: 'ops@afis.test', role: 'operator' }, secret, { expiresIn: '1h' });

  // Mock User.findById with .select() support
  (User.findById as jest.Mock).mockImplementation((id: string) => {
    const isIndustry = id === INDUSTRY_ID;
    const userObj = {
      _id: id,
      email: isIndustry ? 'ind@afis.test' : 'ops@afis.test',
      name: isIndustry ? 'Industry User' : 'Operator User',
      role: isIndustry ? 'industry' : 'operator',
      isActive: true,
      isEmailVerified: true,
      customerId: isIndustry ? 'CUST-IND-001' : undefined,
      comparePassword: jest.fn().mockResolvedValue(true),
    };
    return {
      select: jest.fn().mockResolvedValue(userObj),
      then: (resolve: any) => Promise.resolve(userObj).then(resolve),
    };
  });

  // Mock User.findOne with .select() support
  (User.findOne as jest.Mock).mockImplementation(() => {
    const userObj = {
      _id: INDUSTRY_ID,
      email: 'ind@afis.test',
      name: 'Industry User',
      role: 'industry',
      isActive: true,
      isEmailVerified: true,
      customerId: 'CUST-IND-001',
      comparePassword: jest.fn().mockResolvedValue(true),
    };
    return {
      select: jest.fn().mockResolvedValue(userObj),
      then: (resolve: any) => Promise.resolve(userObj).then(resolve),
    };
  });

  // Mock User.find with .select() and .exec() support for populate
  (User.find as jest.Mock).mockImplementation(() => {
    const list = [
      { _id: INDUSTRY_ID, name: 'Industry User', email: 'ind@afis.test' },
      { _id: OPERATOR_ID, name: 'Operator User', email: 'ops@afis.test' },
    ];
    return {
      select: jest.fn().mockResolvedValue(list),
      exec: jest.fn().mockResolvedValue(list),
      then: (resolve: any) => Promise.resolve(list).then(resolve),
    };
  });
});

beforeEach(async () => {
  // Seed minimal test data in the in-memory database for each test
  await Alert.create({
    message: 'Test corridor alert',
    severity: 'warning',
    category: 'route',
    isResolved: false,
    timestamp: new Date(),
  });

  await Wagon.create({
    wagonNumber: 'WGN-1001',
    wagonType: 'boxcar',
    capacity: 58,
    status: 'available',
    currentLocation: 'Mumbai',
    createdAt: new Date(),
  });

  await Rake.create({
    rakeNumber: 'RAKE-TEST',
    status: 'idle',
    currentLocation: 'Delhi',
    wagons: [],
    totalCapacity: 500,
    driver: 'Test Driver',
    createdAt: new Date(),
  });

  await FreightRequest.create({
    userId: INDUSTRY_ID,
    commodityType: 'Coal',
    sourceStation: 'Mumbai',
    destinationStation: 'Delhi',
    preferredDate: new Date(),
    quantity: 1200,
    unit: 'tonnes',
    status: 'pending',
    trackingEvents: [{ event: 'Created', timestamp: new Date(), location: 'Mumbai' }],
    createdAt: new Date(),
  });
});

// ─── Contract Tests ────────────────────────────────────────────────────────────

describe('API Contract Snapshots', () => {
  // ── Auth ──────────────────────────────────────────────────────────────────
  test('POST /api/auth/login — contract', async () => {
    const contract = loadContract('auth.login.json');
    const res = await supertest(app)
      .post('/api/auth/login')
      .send({ email: 'ind@afis.test', password: 'password123' });
    verifyContract(res, contract);
  });

  // ── Alerts ────────────────────────────────────────────────────────────────
  test('GET /api/alerts — contract', async () => {
    const contract = loadContract('alerts.list.json');
    const res = await supertest(app)
      .get('/api/alerts?resolved=false&limit=5')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  // ── Analytics ─────────────────────────────────────────────────────────────
  test('GET /api/analytics/dashboard — contract', async () => {
    const contract = loadContract('analytics.dashboard.json');
    const res = await supertest(app)
      .get('/api/analytics/dashboard')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  // ── Wagons ────────────────────────────────────────────────────────────────
  test('GET /api/wagons — contract', async () => {
    const contract = loadContract('wagons.list.json');
    const res = await supertest(app)
      .get('/api/wagons')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  // ── Rakes ─────────────────────────────────────────────────────────────────
  test('GET /api/rakes — contract', async () => {
    const contract = loadContract('rakes.list.json');
    const res = await supertest(app)
      .get('/api/rakes')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  // ── Routes ────────────────────────────────────────────────────────────────
  test('GET /api/routes — contract', async () => {
    const contract = loadContract('routes.list.json');
    const res = await supertest(app)
      .get('/api/routes')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  test('GET /api/routes/stations/coordinates — contract', async () => {
    const contract = loadContract('routes.stations.coordinates.json');
    const res = await supertest(app)
      .get('/api/routes/stations/coordinates')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  test('POST /api/routes/optimize — contract', async () => {
    const contract = loadContract('routes.optimize.json');
    const res = await supertest(app)
      .post('/api/routes/optimize')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ source: 'Mumbai', destination: 'Delhi', trafficFactor: 1.0 });
    verifyContract(res, contract);
  });

  test('POST /api/routes/alternatives — contract', async () => {
    const contract = loadContract('routes.alternatives.json');
    const res = await supertest(app)
      .post('/api/routes/alternatives')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ source: 'Mumbai', destination: 'Delhi', k: 3 });
    verifyContract(res, contract);
  });

  // ── Freight ───────────────────────────────────────────────────────────────
  test('GET /api/freight/my-requests — contract', async () => {
    const contract = loadContract('freight.my-requests.json');
    const res = await supertest(app)
      .get('/api/freight/my-requests?limit=20')
      .set('Authorization', `Bearer ${industryToken}`);
    verifyContract(res, contract);
  });

  test('GET /api/freight/all — contract', async () => {
    const contract = loadContract('freight.all.json');
    const res = await supertest(app)
      .get('/api/freight/all?limit=50')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  test('POST /api/freight/book — contract', async () => {
    const contract = loadContract('freight.book.json');
    const res = await supertest(app)
      .post('/api/freight/book')
      .set('Authorization', `Bearer ${industryToken}`)
      .send({
        commodityType: 'Coal',
        sourceStation: 'Mumbai',
        destinationStation: 'Delhi',
        quantity: 500,
        unit: 'tonnes',
        preferredDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
        requiredDeliveryDate: new Date(Date.now() + 8 * 86400000).toISOString().split('T')[0],
      });
    verifyContract(res, contract);
  });

  // ── Demand ────────────────────────────────────────────────────────────────
  test('GET /api/demand/predict — contract', async () => {
    const contract = loadContract('demand.predict.json');
    const res = await supertest(app)
      .get('/api/demand/predict?station=Mumbai&commodity=Coal&monthsAhead=4')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  // ── AI ────────────────────────────────────────────────────────────────────
  test('GET /api/ai/recommendations — contract', async () => {
    const contract = loadContract('ai.recommendations.json');
    const res = await supertest(app)
      .get('/api/ai/recommendations')
      .set('Authorization', `Bearer ${operatorToken}`);
    verifyContract(res, contract);
  });

  // ── Simulation ────────────────────────────────────────────────────────────
  test('POST /api/simulation/run — contract', async () => {
    jest.spyOn(mlClient, 'simulate').mockResolvedValue({
      simulationId: 'sim-mumbai-delhi-42-12345',
      source: 'Mumbai',
      destination: 'Delhi',
      totalDistance: 1400.0,
      totalTimeMinutes: 1200,
      steps: [
        {
          step: 0,
          timestamp: '10:00',
          wagonId: 'w1',
          wagonNumber: 'W1',
          location: 'Mumbai',
          progressPercent: 0,
          speedKmh: 0,
          distanceCovered: 0,
          remainingDistance: 1400,
          status: 'stopped',
        },
      ],
      completedAt: new Date().toISOString(),
      routePath: ['Mumbai', 'Delhi'],
      dataSource: 'simulated',
      summary: {
        avgSpeedKmh: 50.0,
        stopsCount: 1,
        onTime: true,
        predictedDelay: 0,
        routeStops: 2,
      },
      seed: 42,
      status: 'completed',
      limitationsAndAssumptions: ['SimPy simulation model'],
    });

    const contract = loadContract('simulation.run.json');
    const res = await supertest(app)
      .post('/api/simulation/run')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        source: 'Mumbai',
        destination: 'Delhi',
        scenario: 'normal',
        weatherFactor: 1.0,
      });
    verifyContract(res, contract);
  });
});
