/**
 * AFIS 2.0 - Phase 1, Section G: OR-Tools Allocation & Approval Workflow Hardening Tests
 *
 * Verifies:
 * 1. OR-Tools allocation execution, solverEngine recording, and objective value capture.
 * 2. Explicit handling of zero wagons (NO_WAGONS) and zero demands (NO_DEMAND).
 * 3. Graceful and explicit handling of solver failure/timeout (FAILED, UNAVAILABLE).
 * 4. Blocking application of infeasible or failed runs (HTTP 400).
 * 5. Atomic multi-document application of approved runs (wagons assigned, requests approved, run applied).
 * 6. Concurrent conflict detection and duplicate approval prevention (HTTP 409).
 * 7. Incompatible wagon-to-commodity rejection (HTTP 400).
 * 8. Rake constraint enforcement (marshaled wagons cannot be allocated individually).
 * 9. Explicit operator rejection of optimization runs (POST /api/optimization/reject/:runId).
 * 10. Role-based authorization boundaries (industry/unauthenticated blocked).
 */

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import Rake from '../models/Rake';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import OptimizationRun from '../models/OptimizationRun';
import AuditLog from '../models/AuditLog';
import optimizationRoutes from '../routes/optimizationRoutes';
import freightRoutes from '../routes/freightRoutes';
import { mlClient } from '../services/mlClient';
import { testUtils } from './setup';

jest.mock('../services/mlClient');
const mockedMlClient = mlClient as jest.Mocked<typeof mlClient>;

describe('Section G: OR-Tools Allocation & Approval Workflow Hardening', () => {
  let app: express.Application;
  let operatorToken: string;
  let industryToken: string;
  const industryUserId = '507f1f77bcf86cd799439022';

  beforeEach(async () => {
    await Wagon.deleteMany({});
    await FreightRequest.deleteMany({});
    await Rake.deleteMany({});
    await Station.deleteMany({});
    await RailEdge.deleteMany({});
    await OptimizationRun.deleteMany({});
    await AuditLog.deleteMany({});
    jest.clearAllMocks();

    operatorToken = testUtils.generateAccessToken({
      id: '507f1f77bcf86cd799439011',
      email: 'operator@railways.gov.in',
      role: 'operator',
    });

    industryToken = testUtils.generateAccessToken({
      id: '507f1f77bcf86cd799439022',
      email: 'logistics@steelcorp.com',
      role: 'industry',
    });

    app = express();
    app.use(express.json());
    app.use('/api/optimization', optimizationRoutes);
    app.use('/api/freight', freightRoutes);
  });

  describe('1. OR-Tools Allocation Execution & Transparent Provenance', () => {
    it('executes allocation, records solverEngine as OR_TOOLS_MIP, and captures objective value', async () => {
      // Seed the rail network, an available wagon and a pending freight request
      await RailEdge.create({ from: 'BCT', to: 'NDLS', distanceKm: 1384, distanceSource: 'osm-derived' });
      const wagon = await Wagon.create({
        wagonNumber: 'BOXN-1001',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const demand = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        unit: 'tonnes',
        preferredDate: new Date(),
        status: 'pending',
      });

      mockedMlClient.allocate.mockResolvedValueOnce({
        solverStatus: 'OPTIMAL',
        optimizedKPIs: {
          emptyKm: 120.5,
          loadedKm: 1384.0,
          utilizationRate: 95.0,
          fulfilledTonnes: 50.0,
          unmetTonnes: 0.0,
          durationMs: 45.2,
        },
        baselineKPIs: {
          emptyKm: 250.0,
          loadedKm: 1384.0,
          utilizationRate: 75.0,
          fulfilledTonnes: 50.0,
          unmetTonnes: 0.0,
          durationMs: 12.0,
        },
        improvementVsBaselinePct: 51.8,
        moves: [
          {
            wagonId: wagon._id.toString(),
            wagonNumber: wagon.wagonNumber,
            fromStation: 'BCT',
            toStation: 'NDLS',
            assignedRequestId: demand._id.toString(),
            commodity: 'Coal',
            emptyKm: 120.5,
            loadedKm: 1384.0,
            provenance: 'verified-rail',
          },
        ],
        unassignedRequests: [],
        distanceProvenanceSummary: 'verified-rail',
        constraintChecks: {
          single_assignment: true,
          station_yard_capacity: true,
          commodity_compatibility: true,
          network_connectivity: true,
        },
      } as any);

      const res = await request(app)
        .post('/api/optimization/allocate')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.solverEngine).toBe('OR_TOOLS_MIP');
      expect(res.body.data.solverStatus).toBe('OPTIMAL');
      // The solver does not report its objective value; empty km stays a KPI, not "the objective".
      expect(res.body.data.objectiveValue).toBeNull();
      expect(res.body.data.objectiveReported).toBe(false);
      expect(res.body.data.optimizedKPIs.emptyKm).toBe(120.5);
      expect(res.body.data.optimalityStatement).toMatch(/optimal only for that model and these inputs/);
      expect(res.body.data.moves).toHaveLength(1);
      expect(res.body.data.requiresOperatorApproval).toBe(true);

      // Verify persisted OptimizationRun document
      const runDoc = await OptimizationRun.findById(res.body.data.optimizationRunId);
      expect(runDoc).not.toBeNull();
      expect(runDoc?.solverEngine).toBe('OR_TOOLS_MIP');
      expect(runDoc?.solverStatus).toBe('OPTIMAL');
      expect(runDoc?.objectiveValue).toBeUndefined();
      expect(runDoc?.status).toBe('pending');
    });

    it('returns explicit solverStatus=NO_WAGONS without calling solver when fleet is unavailable', async () => {
      await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      const res = await request(app)
        .post('/api/optimization/allocate')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);

      expect(res.body.data.solverStatus).toBe('NO_WAGONS');
      expect(res.body.data.requiresOperatorApproval).toBe(false);
      expect(mockedMlClient.allocate).not.toHaveBeenCalled();
    });

    it('returns explicit solverStatus=NO_DEMAND without calling solver when no pending requests', async () => {
      await Wagon.create({
        wagonNumber: 'BOXN-1002',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const res = await request(app)
        .post('/api/optimization/allocate')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);

      expect(res.body.data.solverStatus).toBe('NO_DEMAND');
      expect(res.body.data.requiresOperatorApproval).toBe(false);
      expect(mockedMlClient.allocate).not.toHaveBeenCalled();
    });

    it('records failed run and returns HTTP 503 when OR-Tools service is down without claiming fallback', async () => {
      await RailEdge.create({ from: 'BCT', to: 'NDLS', distanceKm: 1384, distanceSource: 'osm-derived' });
      await Wagon.create({
        wagonNumber: 'BOXN-1003',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      mockedMlClient.allocate.mockRejectedValueOnce(
        new Error('Connection refused to http://afis-ml:8000/allocate')
      );
      mockedMlClient.sanitize.mockImplementation((s: string) => s);

      const res = await request(app)
        .post('/api/optimization/allocate')
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(503);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Optimization service unavailable');

      // Verify a failed OptimizationRun was recorded with solverEngine=UNAVAILABLE
      const failedRun = await OptimizationRun.findOne({ solverStatus: 'FAILED' });
      expect(failedRun).not.toBeNull();
      expect(failedRun?.solverEngine).toBe('UNAVAILABLE');
      expect(failedRun?.status).toBe('rejected');
      expect(failedRun?.fallbackReason).toContain('Connection refused');
    });
  });

  describe('2. Safe Operator Approval & Infeasible Allocation Protection', () => {
    it('blocks applying an infeasible optimization run with HTTP 400', async () => {
      const infeasibleRun = await OptimizationRun.create({
        inputsHash: 'dummyhash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'INFEASIBLE',
        moves: [],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${infeasibleRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Cannot apply optimization run with solver status "INFEASIBLE"');
    });

    it('blocks applying an already applied run with HTTP 409', async () => {
      const appliedRun = await OptimizationRun.create({
        inputsHash: 'dummyhash',
        status: 'applied',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [{ fromStation: 'A', toStation: 'B' }],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${appliedRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(409);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Optimization run has already been applied');
    });

    it('blocks applying an already rejected run with HTTP 400', async () => {
      const rejectedRun = await OptimizationRun.create({
        inputsHash: 'dummyhash',
        status: 'rejected',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [{ fromStation: 'A', toStation: 'B' }],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${rejectedRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Optimization run has been rejected');
    });
  });

  describe('3. Multi-Document Atomic Application & Constraint Validation', () => {
    it('applies optimal allocation atomically and writes immutable audit log', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'BOXN-2001',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const demand = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'validhash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [
          {
            wagonId: wagon._id,
            wagonNumber: wagon.wagonNumber,
            fromStation: 'BCT',
            toStation: 'NDLS',
            assignedRequestId: demand._id,
            commodity: 'Coal',
            emptyKm: 0,
            loadedKm: 1384,
          },
        ],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${optRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe('applied');

      // Verify wagon status changed to 'assigned'
      const updatedWagon = await Wagon.findById(wagon._id);
      expect(updatedWagon?.status).toBe('assigned');

      // Verify freight request status changed to 'approved'
      const updatedDemand = await FreightRequest.findById(demand._id);
      expect(updatedDemand?.status).toBe('approved');
      expect(updatedDemand?.assignedWagons).toContainEqual(wagon._id);

      // Verify optimization run marked 'applied'
      const updatedRun = await OptimizationRun.findById(optRun._id);
      expect(updatedRun?.status).toBe('applied');

      // Verify immutable audit log recorded
      const audit = await AuditLog.findOne({ resourceId: optRun._id.toString(), action: 'APPROVE' });
      expect(audit).not.toBeNull();
    });

    it('rejects allocation when wagon is incompatible with the commodity', async () => {
      // Petrol tanker (BTPN) cannot carry Coal!
      const tankerWagon = await Wagon.create({
        wagonNumber: 'BTPN-3001',
        wagonType: 'BTPN',
        capacity: 50.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const coalDemand = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'incompat-hash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [
          {
            wagonId: tankerWagon._id,
            wagonNumber: tankerWagon.wagonNumber,
            fromStation: 'BCT',
            toStation: 'NDLS',
            assignedRequestId: coalDemand._id,
            commodity: 'Coal',
          },
        ],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${optRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Incompatible allocation');

      // Verify wagon was NOT assigned
      const wagonCheck = await Wagon.findById(tankerWagon._id);
      expect(wagonCheck?.status).toBe('available');
    });

    it('rejects allocation when wagon is marshaled into an active rake', async () => {
      const marshaledWagon = await Wagon.create({
        wagonNumber: 'BOXN-4001',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
        assignedRake: new mongoose.Types.ObjectId(), // Currently marshaled in a rake
        rakeId: new mongoose.Types.ObjectId(),
      });

      const demand = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'rake-conflict-hash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [
          {
            wagonId: marshaledWagon._id,
            wagonNumber: marshaledWagon.wagonNumber,
            fromStation: 'BCT',
            toStation: 'NDLS',
            assignedRequestId: demand._id,
            commodity: 'Coal',
          },
        ],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${optRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(409);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('marshaled in a rake and cannot be allocated individually');
    });

    it('returns HTTP 409 when wagon was already assigned by concurrent process', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'BOXN-5001',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'assigned', // Already assigned concurrently
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const demand = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      const optRun = await OptimizationRun.create({
        inputsHash: 'concurrent-hash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [
          {
            wagonId: wagon._id,
            wagonNumber: wagon.wagonNumber,
            fromStation: 'BCT',
            toStation: 'NDLS',
            assignedRequestId: demand._id,
            commodity: 'Coal',
          },
        ],
      });

      const res = await request(app)
        .post(`/api/optimization/apply/${optRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(409);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('is no longer available');
    });
  });

  describe('4. Explicit Operator Rejection of Optimization Runs', () => {
    it('allows operator to reject pending optimization run and records reason in audit log', async () => {
      const optRun = await OptimizationRun.create({
        inputsHash: 'reject-hash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [],
      });

      const res = await request(app)
        .post(`/api/optimization/reject/${optRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ reason: 'Operational maintenance priority shifted' })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe('rejected');
      expect(res.body.data.rejectionReason).toBe('Operational maintenance priority shifted');

      const updated = await OptimizationRun.findById(optRun._id);
      expect(updated?.status).toBe('rejected');

      const audit = await AuditLog.findOne({ resourceId: optRun._id.toString(), action: 'REJECT' });
      expect(audit).not.toBeNull();
    });

    it('prevents rejecting an already applied optimization run with HTTP 409', async () => {
      const appliedRun = await OptimizationRun.create({
        inputsHash: 'applied-hash',
        status: 'applied',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [],
      });

      const res = await request(app)
        .post(`/api/optimization/reject/${appliedRun._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .expect(409);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('already been applied');
    });
  });

  describe('5. Freight Approval Hardening (PUT /api/freight/approve/:id)', () => {
    it('rejects approval request when duplicate wagon IDs are specified', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'BOXN-6001',
        wagonType: 'BOXN',
        capacity: 58.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const freight = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Coal',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 100,
        preferredDate: new Date(),
        status: 'pending',
      });

      const res = await request(app)
        .put(`/api/freight/approve/${freight._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          assignedWagons: [wagon._id.toString(), wagon._id.toString()], // Duplicate ID!
        })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Duplicate wagon IDs specified');
    });

    it('rejects approval request when assigned wagon is incompatible with commodity', async () => {
      const tanker = await Wagon.create({
        wagonNumber: 'BTPN-6002',
        wagonType: 'BTPN',
        capacity: 50.0,
        status: 'available',
        currentLocation: 'BCT',
        currentStation: 'BCT',
      });

      const cementFreight = await FreightRequest.create({
        userId: industryUserId,
        commodityType: 'Cement',
        sourceStation: 'BCT',
        destinationStation: 'NDLS',
        quantity: 50,
        preferredDate: new Date(),
        status: 'pending',
      });

      const res = await request(app)
        .put(`/api/freight/approve/${cementFreight._id}`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          assignedWagons: [tanker._id.toString()],
        })
        .expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Incompatible wagon');
    });
  });

  describe('6. Authorization Boundaries', () => {
    it('blocks industry users from running optimization with HTTP 403', async () => {
      await request(app)
        .post('/api/optimization/allocate')
        .set('Authorization', `Bearer ${industryToken}`)
        .expect(403);
    });

    it('blocks industry users from applying an optimization run with HTTP 403', async () => {
      const run = await OptimizationRun.create({
        inputsHash: 'auth-hash',
        status: 'pending',
        solverEngine: 'OR_TOOLS_MIP',
        solverStatus: 'OPTIMAL',
        moves: [],
      });

      await request(app)
        .post(`/api/optimization/apply/${run._id}`)
        .set('Authorization', `Bearer ${industryToken}`)
        .expect(403);
    });

    it('blocks unauthenticated requests with HTTP 401', async () => {
      await request(app).post('/api/optimization/allocate').expect(401);
    });
  });
});
