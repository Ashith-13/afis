/**
 * digitalTwinCongestionHardening.test.ts
 *
 * AFIS 2.0 — Phase 1, Section H: Digital Twin & Congestion Hardening Test Suite
 *
 * Verifies:
 * 1. Digital Twin deterministic repeatability: identical seeds yield identical outputs.
 * 2. Invalid & infeasible scenario validation: identical endpoints, invalid parameters, disconnected routes.
 * 3. Track and yard occupancy calculations: verified formula and units.
 * 4. Congestion alert threshold (85%) and deduplication.
 * 5. Zero-valued observations, missing history, and no data leakage.
 * 6. ML simulation service failure handling (HTTP 503).
 */

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import Station from '../models/Station';
import Alert from '../models/Alert';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import Route from '../models/Route';
import SimulationRun from '../models/SimulationRun';
import { runSimulation } from '../services/digitalTwinService';
import { CongestionForecastService } from '../services/congestionForecastService';
import { runSimulationController, getSimulationStatus } from '../controllers/simulationController';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { mlClient } from '../services/mlClient';
import { testUtils } from './setup';

jest.mock('../services/mlClient');
const mockedMlClient = mlClient as jest.Mocked<typeof mlClient>;

describe('Section H: Digital Twin & Congestion Hardening', () => {
  let app: express.Application;
  let operatorToken: string;
  let industryToken: string;

  beforeAll(() => {
    app = express();
    app.use(express.json());
    app.post('/api/simulation/run', authenticate, requireOperator, runSimulationController);
    app.get('/api/simulation/status', authenticate, getSimulationStatus);
  });

  beforeEach(async () => {
    await Station.deleteMany({});
    await Alert.deleteMany({});
    await Wagon.deleteMany({});
    await FreightRequest.deleteMany({});
    await Route.deleteMany({});
    await SimulationRun.deleteMany({});
    jest.clearAllMocks();

    operatorToken = testUtils.generateAccessToken({
      id: '507f1f77bcf86cd799439011',
      email: 'operator@railways.gov.in',
      role: 'operator',
    });

    industryToken = testUtils.generateAccessToken({
      id: '507f1f77bcf86cd799439022',
      email: 'industry@steelcorp.com',
      role: 'industry',
    });
  });

  describe('1. Digital Twin Reproducibility & Determinism', () => {
    it('produces identical simulation outputs when given identical inputs and seed', () => {
      const fixedBaseTime = new Date('2026-05-01T08:00:00.000Z');
      const seed = 12345;

      const run1 = runSimulation('NDLS', 'CNB', 4, 1.2, undefined, 440, null, seed, fixedBaseTime);
      const run2 = runSimulation('NDLS', 'CNB', 4, 1.2, undefined, 440, null, seed, fixedBaseTime);

      expect(run1.simulationId).toBe(run2.simulationId);
      expect(run1.totalDistance).toBe(run2.totalDistance);
      expect(run1.totalTimeMinutes).toBe(run2.totalTimeMinutes);
      expect(run1.steps.length).toBe(run2.steps.length);
      expect(run1.summary).toEqual(run2.summary);

      // Verify every single step is identical
      for (let i = 0; i < run1.steps.length; i++) {
        expect(run1.steps[i].timestamp).toBe(run2.steps[i].timestamp);
        expect(run1.steps[i].speedKmh).toBe(run2.steps[i].speedKmh);
        expect(run1.steps[i].distanceCovered).toBe(run2.steps[i].distanceCovered);
        expect(run1.steps[i].status).toBe(run2.steps[i].status);
      }
    });

    it('produces distinct pseudo-random variation when seeds differ', () => {
      const fixedBaseTime = new Date('2026-05-01T08:00:00.000Z');

      const runSeedA = runSimulation('NDLS', 'CNB', 3, 1.0, undefined, 440, null, 111, fixedBaseTime);
      const runSeedB = runSimulation('NDLS', 'CNB', 3, 1.0, undefined, 440, null, 999, fixedBaseTime);

      // Speed profiles should reflect different pseudo-random sequences
      const speedsA = runSeedA.steps.map((s) => s.speedKmh);
      const speedsB = runSeedB.steps.map((s) => s.speedKmh);

      expect(speedsA).not.toEqual(speedsB);
    });

    it('labels simulated outputs accurately and disclaims live telemetry', () => {
      const run = runSimulation('NDLS', 'CNB', 2, 1.0, undefined, 440, null, 42);

      expect(run.dataSource).toContain('simulated');
      expect(run.dataSource).toContain('Not live Indian Railways telemetry');
    });
  });

  describe('2. Scenario Input Validation & Infeasible Route Handling', () => {
    it('rejects simulation when source and destination are identical', async () => {
      const res = await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ source: 'NDLS', destination: 'NDLS' })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Source and destination cannot be identical');
    });

    it('rejects simulation when wagonCount is negative or zero', async () => {
      const res = await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ source: 'NDLS', destination: 'CNB', wagonCount: 0 })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('wagonCount must be a positive integer');
    });

    it('rejects simulation when speedMultiplier is non-positive', async () => {
      const res = await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ source: 'NDLS', destination: 'CNB', speedMultiplier: -1.5 })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('speedMultiplier must be a positive number');
    });

    it('rejects invalid scenario types with HTTP 400', async () => {
      const res = await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ source: 'NDLS', destination: 'CNB', scenario: 'nuclear_blast' })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain("Invalid scenario 'nuclear_blast'");
    });

    it('explicitly handles disconnected or infeasible route simulations with HTTP 400', async () => {
      mockedMlClient.simulate.mockResolvedValueOnce({
        simulationId: 'SIM-DISCONNECTED-1',
        status: 'route_disconnected',
        found: false,
        steps: [],
        routePath: ['NDLS', 'ISOLATED_STN'],
        totalDistance: 0,
        totalTimeMinutes: 0,
        dataSource: 'simulated - route disconnected',
        summary: { avgSpeedKmh: 0, stopsCount: 0, onTime: false, predictedDelay: 0, routeStops: 0 },
        limitations_and_assumptions: ['Route disconnected in railway network graph'],
      } as any);

      const res = await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ source: 'NDLS', destination: 'ISOLATED_STN' })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Infeasible simulation');
      expect(res.body.errors.infeasible).toBe(true);
    });

    it('handles Python SimPy ML service failure with HTTP 503 without crashing', async () => {
      mockedMlClient.simulate.mockRejectedValueOnce(new Error('Connection refused to SimPy service'));

      const res = await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ source: 'NDLS', destination: 'CNB' })
        .expect(503);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('SimPy simulation engine unavailable');
    });
  });

  describe('3. Track & Yard Occupancy Calculations', () => {
    it('calculates occupancy accurately using Station.yardCapacity', async () => {
      // Create Station with custom yardCapacity of 50 wagons
      await Station.create({
        name: 'Kanpur Central',
        code: 'CNB',
        location: { type: 'Point', coordinates: [80.3319, 26.4499] },
        yardCapacity: 50,
      });

      // Place 20 wagons at CNB
      for (let i = 1; i <= 20; i++) {
        await Wagon.create({
          wagonNumber: `BOXN-CNB-${i}`,
          wagonType: 'BOXN',
          capacity: 58,
          currentLocation: 'CNB',
          currentStation: 'CNB',
          status: 'available',
        });
      }

      // 10 in-transit freight requests arriving at CNB
      for (let i = 1; i <= 10; i++) {
        await FreightRequest.create({
          userId: new mongoose.Types.ObjectId(),
          commodityType: 'Coal',
          sourceStation: 'NDLS',
          destinationStation: 'CNB',
          quantity: 50,
          preferredDate: new Date(),
          status: 'in-transit',
        });
      }

      // Expected occupancy: (20 inventory + 10 in-transit) / 50 yardCapacity * 100 = 60%
      const forecast = await CongestionForecastService.forecastCongestion({
        station: 'CNB',
        hoursAhead: 12,
      });

      expect(forecast.yardCapacity).toBe(50);
      expect(forecast.occupancyRate).toBe(60);
      expect(forecast.currentCongestion).toBe(60);
    });

    it('falls back to documented 100-wagon divisional baseline when station has no recorded capacity', async () => {
      // 15 wagons at an unconfigured station
      for (let i = 1; i <= 15; i++) {
        await Wagon.create({
          wagonNumber: `BOXN-UNK-${i}`,
          wagonType: 'BOXN',
          capacity: 58,
          currentLocation: 'UNCONFIGURED_STN',
          currentStation: 'UNCONFIGURED_STN',
          status: 'available',
        });
      }

      const forecast = await CongestionForecastService.forecastCongestion({
        station: 'UNCONFIGURED_STN',
        hoursAhead: 6,
      });

      expect(forecast.yardCapacity).toBe(100);
      expect(forecast.occupancyRate).toBe(15);
      expect(forecast.currentCongestion).toBe(15);
    });
  });

  describe('4. Congestion Alerts & Deduplication at 85% Threshold', () => {
    it('creates an alert when occupancy reaches or exceeds 85%', async () => {
      await Station.create({
        name: 'New Delhi',
        code: 'NDLS',
        location: { type: 'Point', coordinates: [77.2167, 28.6139] },
        yardCapacity: 100,
      });

      // Seed 88 wagons at NDLS (88% occupancy)
      for (let i = 1; i <= 88; i++) {
        await Wagon.create({
          wagonNumber: `BOXN-NDLS-${i}`,
          wagonType: 'BOXN',
          capacity: 58,
          currentLocation: 'NDLS',
          currentStation: 'NDLS',
          status: 'available',
        });
      }

      await CongestionForecastService.forecastCongestion({
        station: 'NDLS',
        hoursAhead: 24,
      });

      // Verify alert was created in MongoDB
      const alerts = await Alert.find({ relatedEntity: 'Station' });
      expect(alerts.length).toBe(1);
      expect(alerts[0].message).toContain('NDLS track and yard occupancy at 88%');
      expect(alerts[0].severity).toBe('warning');
    });

    it('escalates alert severity to critical when occupancy exceeds 95%', async () => {
      await Station.create({
        name: 'Dugda Yard',
        code: 'DGD',
        location: { type: 'Point', coordinates: [86.15, 23.75] },
        yardCapacity: 50,
      });

      // 48 wagons out of 50 capacity = 96% occupancy
      for (let i = 1; i <= 48; i++) {
        await Wagon.create({
          wagonNumber: `BOXN-DGD-${i}`,
          wagonType: 'BOXN',
          capacity: 58,
          currentLocation: 'DGD',
          currentStation: 'DGD',
          status: 'available',
        });
      }

      await CongestionForecastService.forecastCongestion({
        station: 'DGD',
        hoursAhead: 6,
      });

      const alert = await Alert.findOne({ relatedEntity: 'Station' });
      expect(alert).not.toBeNull();
      expect(alert?.severity).toBe('critical');
      expect(alert?.message).toContain('96%');
    });

    it('does not create duplicate alerts on repeated calls within the same hour bucket', async () => {
      await Station.create({
        name: 'Tundla Junction',
        code: 'TDL',
        location: { type: 'Point', coordinates: [78.2333, 27.2] },
        yardCapacity: 100,
      });

      for (let i = 1; i <= 90; i++) {
        await Wagon.create({
          wagonNumber: `BOXN-TDL-${i}`,
          wagonType: 'BOXN',
          capacity: 58,
          currentLocation: 'TDL',
          currentStation: 'TDL',
          status: 'available',
        });
      }

      // First call: generates alert
      await CongestionForecastService.forecastCongestion({ station: 'TDL', hoursAhead: 12 });
      // Second call: same station and time window
      await CongestionForecastService.forecastCongestion({ station: 'TDL', hoursAhead: 12 });
      // Third call
      await CongestionForecastService.forecastCongestion({ station: 'TDL', hoursAhead: 12 });

      const alertCount = await Alert.countDocuments({ relatedEntity: 'Station' });
      expect(alertCount).toBe(1);
    });
  });

  describe('5. Data Integrity, Zero-Handling & Provenance', () => {
    it('handles station with zero observations gracefully without fabricated confidence', async () => {
      const forecast = await CongestionForecastService.forecastCongestion({
        station: 'GHOST_YARD',
        hoursAhead: 24,
      });

      expect(forecast.currentCongestion).toBe(0);
      expect(forecast.occupancyRate).toBe(0);
      expect(forecast.dataSource).toBe('Heuristic baseline');
      expect(forecast.forecast).toHaveLength(24);
    });

    it('rejects empty or whitespace-only station input with clear error', async () => {
      await expect(
        CongestionForecastService.forecastCongestion({ station: '   ' })
      ).rejects.toThrow('Station parameter must be a non-empty string');
    });

    it('enforces RBAC blocking industry users from running digital twin simulations', async () => {
      await request(app)
        .post('/api/simulation/run')
        .set('Authorization', `Bearer ${industryToken}`)
        .send({ source: 'NDLS', destination: 'CNB' })
        .expect(403);
    });
  });
});
