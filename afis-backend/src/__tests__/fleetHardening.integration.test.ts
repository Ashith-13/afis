/**
 * fleetHardening.integration.test.ts
 * Integration tests for Fleet & Rake Management Hardening.
 * Tests HTTP endpoints, RBAC, payload validations, formula injection prevention,
 * and safe 503 failover on standalone deployments to guarantee no partial updates.
 */

import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import AuditLog from '../models/AuditLog';
import { testUtils } from './setup';

describe('Fleet & Rake Hardening — Integration & Failure Boundary Tests', () => {
  let operatorToken: string;
  let adminToken: string;
  let industryToken: string;

  beforeAll(async () => {
    operatorToken = testUtils.generateAccessToken({
      id: new mongoose.Types.ObjectId().toString(),
      email: 'operator@indianrailways.gov.in',
      role: 'operator',
    });
    adminToken = testUtils.generateAccessToken({
      id: new mongoose.Types.ObjectId().toString(),
      email: 'admin@indianrailways.gov.in',
      role: 'admin',
    });
    industryToken = testUtils.generateAccessToken({
      id: new mongoose.Types.ObjectId().toString(),
      email: 'industry@steelcorp.com',
      role: 'industry',
    });
  });

  beforeEach(async () => {
    await Wagon.deleteMany({});
    await Rake.deleteMany({});
    await AuditLog.deleteMany({});
  });

  describe('1. Duplicate Identifiers & Pre-Transaction Validations', () => {
    it('rejects duplicate wagon IDs within the same allocation payload with HTTP 400', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-DUP-001',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      const res = await request(app)
        .post('/api/rakes')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          rakeNumber: 'RAKE-DUP-01',
          wagons: [wagon._id.toString(), wagon._id.toString()], // Duplicate ID in array
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Duplicate wagon IDs');

      // Verify no rake was created
      const rakeCount = await Rake.countDocuments();
      expect(rakeCount).toBe(0);
    });

    it('rejects assignment of duplicate wagon IDs to an existing rake with HTTP 400', async () => {
      const rake = await Rake.create({
        rakeNumber: 'RAKE-EXISTING-01',
        status: 'idle',
        currentLocation: 'Delhi',
      });

      const wagon = await Wagon.create({
        wagonNumber: 'WAG-DUP-002',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Delhi',
        status: 'available',
      });

      const res = await request(app)
        .post(`/api/rakes/${rake._id}/assign-wagons`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          wagonIds: [wagon._id.toString(), wagon._id.toString()],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Duplicate wagon IDs');
    });

    it('rejects assignment if wagon is already part of the rake with HTTP 400', async () => {
      const wagonId = new mongoose.Types.ObjectId();
      const rake = await Rake.create({
        rakeNumber: 'RAKE-ALREADY-ASSIGNED',
        wagons: [wagonId],
        status: 'active',
        currentLocation: 'Delhi',
      });

      const res = await request(app)
        .post(`/api/rakes/${rake._id}/assign-wagons`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          wagonIds: [wagonId.toString()],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('already assigned to this rake');
    });

    it('rejects assignment if rake is en-route or in maintenance with HTTP 400', async () => {
      const enRouteRake = await Rake.create({
        rakeNumber: 'RAKE-EN-ROUTE-01',
        status: 'en-route',
        currentLocation: 'Kanpur',
      });

      const wagon = await Wagon.create({
        wagonNumber: 'WAG-ENROUTE-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Kanpur',
        status: 'available',
      });

      const res = await request(app)
        .post(`/api/rakes/${enRouteRake._id}/assign-wagons`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          wagonIds: [wagon._id.toString()],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Cannot assign wagons to rake with status "en-route"');
    });
  });

  describe('2. Rolling Stock & Commodity Incompatibility Rejection', () => {
    it('rejects creating a rake with mutually incompatible wagon classes (BTPN liquid tanker + BOXN open hopper)', async () => {
      const boxnWagon = await Wagon.create({
        wagonNumber: 'WAG-BOXN-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      const btpnWagon = await Wagon.create({
        wagonNumber: 'WAG-BTPN-01',
        wagonType: 'BTPN',
        capacity: 52,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      const res = await request(app)
        .post('/api/rakes')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          rakeNumber: 'RAKE-INCOMPAT-01',
          wagons: [boxnWagon._id.toString(), btpnWagon._id.toString()],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Incompatible rolling stock types');

      // Verify neither wagon was marked assigned
      const refreshedBoxn = await Wagon.findById(boxnWagon._id);
      const refreshedBtpn = await Wagon.findById(btpnWagon._id);
      expect(refreshedBoxn?.status).toBe('available');
      expect(refreshedBtpn?.status).toBe('available');
    });

    it('rejects creating a rake when wagon type is incompatible with specified commodity', async () => {
      const boxnWagon = await Wagon.create({
        wagonNumber: 'WAG-COAL-ONLY-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      const res = await request(app)
        .post('/api/rakes')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          rakeNumber: 'RAKE-COMM-INCOMPAT-01',
          commodity: 'POL', // Petroleum cannot travel in open hopper
          wagons: [boxnWagon._id.toString()],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('incompatible with commodity "POL"');

      // Invariant: wagon status remains available
      const refreshed = await Wagon.findById(boxnWagon._id);
      expect(refreshed?.status).toBe('available');
    });
  });

  describe('3. Wagon Lifecycle Transition Invariants via PUT /api/wagons/:id/location', () => {
    it('rejects illegal status transition from maintenance directly to in-transit with HTTP 400', async () => {
      const brokenWagon = await Wagon.create({
        wagonNumber: 'WAG-BROKEN-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Workshop-A',
        status: 'maintenance',
      });

      const res = await request(app)
        .put(`/api/wagons/${brokenWagon._id}/location`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          location: 'Workshop-A',
          status: 'in-transit',
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Invalid status transition');
      expect(res.body.message).toContain('maintenance');

      // Invariant: wagon remains in maintenance
      const refreshed = await Wagon.findById(brokenWagon._id);
      expect(refreshed?.status).toBe('maintenance');
    });

    it('rejects unknown status strings with HTTP 400', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-STATUS-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Delhi',
        status: 'available',
      });

      const res = await request(app)
        .put(`/api/wagons/${wagon._id}/location`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          location: 'Delhi',
          status: 'decommissioned',
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Invalid status');
    });
  });

  describe('4. CSV Batch Import Formula Injection & Integrity', () => {
    it('rejects CSV rows with formula injection triggers (=, +, -, @) with HTTP 400', async () => {
      const maliciousCsv = [
        'wagonNumber,wagonType,capacity,currentLocation,status',
        '=CMD|"/C calc"!A0,BOXN,58,Mumbai,available',
        '@HYPERLINK("http://evil.com"),BCNA,60,Delhi,available',
      ].join('\n');

      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: maliciousCsv });

      expect(res.status).toBe(400);
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors.some((e: any) => e.message.includes('CSV formula injection'))).toBe(true);

      // Invariant: zero records written to MongoDB
      const count = await Wagon.countDocuments();
      expect(count).toBe(0);
    });

    it('rejects CSV importing wagons with status "assigned" without an active rake', async () => {
      const csv = [
        'wagonNumber,wagonType,capacity,currentLocation,status',
        'WAG-ORPHAN-01,BOXN,58,Mumbai,assigned',
      ].join('\n');

      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: csv });

      expect(res.status).toBe(400);
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].message).toContain('cannot be imported with status "assigned"');

      const count = await Wagon.countDocuments();
      expect(count).toBe(0);
    });
  });

  describe('5. Standalone Topology Failure Boundary & Safe 503 Fallback', () => {
    it('fails safely with HTTP 503 and performs NO partial writes when transactions are unavailable', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-STANDALONE-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      // Simulate MongoDB standalone topology throwing transaction unsupported error
      const mockSession = {
        withTransaction: jest.fn().mockRejectedValue(
          new Error('Transaction numbers are only allowed on a replica set member or mongos')
        ),
        endSession: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(mongoose, 'startSession').mockResolvedValueOnce(mockSession as any);

      const res = await request(app)
        .post('/api/rakes')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          rakeNumber: 'RAKE-STANDALONE-01',
          wagons: [wagon._id.toString()],
        });

      // Must fail safely with 503 informing that multi-document transactions are required
      expect(res.status).toBe(503);
      expect(res.body.message).toContain('does not support multi-document ACID transactions');

      // CRITICAL INVARIANT: Wagon status MUST NOT be partially modified to 'assigned'
      const refreshedWagon = await Wagon.findById(wagon._id);
      expect(refreshedWagon?.status).toBe('available');
      expect(refreshedWagon?.assignedRake).toBeUndefined();

      // Rake MUST NOT be created
      const rake = await Rake.findOne({ rakeNumber: 'RAKE-STANDALONE-01' });
      expect(rake).toBeNull();
    });
  });

  describe('6. Full Rake Assembly & Release Wagons Flow', () => {
    it('creates rake, assigns compatible wagons, updates capacity, and releases wagons cleanly', async () => {
      const w1 = await Wagon.create({
        wagonNumber: 'WAG-REL-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Mumbai',
        status: 'available',
      });
      const w2 = await Wagon.create({
        wagonNumber: 'WAG-REL-02',
        wagonType: 'BOXN',
        capacity: 62,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      // 1. Create rake with wagons
      const createRes = await request(app)
        .post('/api/rakes')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          rakeNumber: 'RAKE-LIFECYCLE-01',
          wagons: [w1._id.toString(), w2._id.toString()],
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data.rake.wagons).toHaveLength(2);
      expect(createRes.body.data.rake.totalCapacity).toBe(120);
      const rakeId = createRes.body.data.rake._id;

      // Invariant: both wagons now marked assigned
      const assignedW1 = await Wagon.findById(w1._id);
      const assignedW2 = await Wagon.findById(w2._id);
      expect(assignedW1?.status).toBe('assigned');
      expect(assignedW1?.assignedRake?.toString()).toBe(rakeId.toString());
      expect(assignedW2?.status).toBe('assigned');

      // 2. Release one wagon (w1)
      const releaseRes = await request(app)
        .post(`/api/rakes/${rakeId}/release-wagons`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({
          wagonIds: [w1._id.toString()],
        });

      expect(releaseRes.status).toBe(200);
      expect(releaseRes.body.data.releasedCount).toBe(1);
      expect(releaseRes.body.data.rake.wagons).toHaveLength(1);
      expect(releaseRes.body.data.rake.totalCapacity).toBe(62);

      // Invariant: w1 is returned to available, assignedRake unset
      const releasedW1 = await Wagon.findById(w1._id);
      expect(releasedW1?.status).toBe('available');
      expect(releasedW1?.assignedRake).toBeUndefined();

      // w2 remains assigned
      const stillAssignedW2 = await Wagon.findById(w2._id);
      expect(stillAssignedW2?.status).toBe('assigned');

      // 3. Release all remaining wagons
      const releaseAllRes = await request(app)
        .post(`/api/rakes/${rakeId}/release-wagons`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({});

      expect(releaseAllRes.status).toBe(200);
      expect(releaseAllRes.body.data.releasedCount).toBe(1);
      expect(releaseAllRes.body.data.rake.wagons).toHaveLength(0);
      expect(releaseAllRes.body.data.rake.totalCapacity).toBe(0);
      expect(releaseAllRes.body.data.rake.status).toBe('idle');

      const releasedW2 = await Wagon.findById(w2._id);
      expect(releasedW2?.status).toBe('available');
      expect(releasedW2?.assignedRake).toBeUndefined();
    });

    it('rejects releasing wagons when rake is en-route with HTTP 400', async () => {
      const rake = await Rake.create({
        rakeNumber: 'RAKE-MOVING-01',
        status: 'en-route',
        wagons: [new mongoose.Types.ObjectId()],
      });

      const res = await request(app)
        .post(`/api/rakes/${rake._id}/release-wagons`)
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Cannot release wagons from an en-route rake');
    });
  });

  describe('7. Role-Based Access Control (RBAC) & Contracts', () => {
    it('rejects unauthenticated requests to rake and wagon mutation routes with HTTP 401', async () => {
      const resRake = await request(app).post('/api/rakes').send({ rakeNumber: 'R1' });
      expect(resRake.status).toBe(401);

      const resWagon = await request(app).post('/api/wagons').send({ wagonNumber: 'W1' });
      expect(resWagon.status).toBe(401);
    });

    it('rejects industry users from mutating fleet state with HTTP 403', async () => {
      const resRake = await request(app)
        .post('/api/rakes')
        .set('Authorization', `Bearer ${industryToken}`)
        .send({ rakeNumber: 'R1' });
      expect(resRake.status).toBe(403);

      const resRelease = await request(app)
        .post('/api/rakes/507f1f77bcf86cd799439011/release-wagons')
        .set('Authorization', `Bearer ${industryToken}`)
        .send({});
      expect(resRelease.status).toBe(403);
    });
  });
});
