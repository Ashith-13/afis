import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app';
import Wagon from '../models/Wagon';
import AuditLog from '../models/AuditLog';
import { testUtils } from './setup';

describe('POST /api/wagons/import — Batch Wagon CSV Import', () => {
  let operatorToken: string;
  let adminToken: string;
  let industryToken: string;

  beforeAll(async () => {
    operatorToken = testUtils.generateAccessToken({
      id: new mongoose.Types.ObjectId().toString(),
      email: 'operator@afis.com',
      role: 'operator',
    });
    adminToken = testUtils.generateAccessToken({
      id: new mongoose.Types.ObjectId().toString(),
      email: 'admin@afis.com',
      role: 'admin',
    });
    industryToken = testUtils.generateAccessToken({
      id: new mongoose.Types.ObjectId().toString(),
      email: 'industry@afis.com',
      role: 'industry',
    });
  });

  beforeEach(async () => {
    await Wagon.deleteMany({});
    await AuditLog.deleteMany({});
  });

  describe('1. Role-Based Access Control (RBAC)', () => {
    it('rejects unauthenticated requests with HTTP 401', async () => {
      const res = await request(app)
        .post('/api/wagons/import')
        .send({ csvContent: 'wagonNumber,currentLocation\nIR-1001,Mumbai' });

      expect(res.status).toBe(401);
    });

    it('rejects industry users with HTTP 403', async () => {
      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${industryToken}`)
        .send({ csvContent: 'wagonNumber,currentLocation\nIR-1001,Mumbai' });

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/Forbidden|Access denied/i);
    });

    it('allows operators to access the endpoint', async () => {
      const res = await request(app)
        .post('/api/wagons/import?dryRun=true')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: 'wagonNumber,currentLocation\nIR-1001,Mumbai' });

      expect(res.status).toBe(200);
    });

    it('allows admins to access the endpoint', async () => {
      const res = await request(app)
        .post('/api/wagons/import?dryRun=true')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ csvContent: 'wagonNumber,currentLocation\nIR-1001,Mumbai' });

      expect(res.status).toBe(200);
    });
  });

  describe('2. CSV Header & Payload Validation', () => {
    it('returns 400 when csvContent is missing or empty', async () => {
      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('csvContent');
    });

    it('returns 400 when CSV has no data rows', async () => {
      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: 'wagonNumber,currentLocation\n' });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('at least one data row');
    });

    it('returns 400 when required header columns are missing', async () => {
      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: 'wagonType,capacity\nBOXN,58' });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('wagonNumber');
    });
  });

  describe('3. Row-Level Validation & Error Diagnostics', () => {
    it('catches invalid wagonType, invalid capacity, and duplicate numbers', async () => {
      const invalidCsv = [
        'wagonNumber,wagonType,capacity,currentLocation,status',
        'IR-W001,INVALID_TYPE,58,Mumbai,available',
        'IR-W002,BOXN,-10,Delhi,available',
        'IR-W001,BCNA,60,Kolkata,available', // Duplicate in same batch
      ].join('\n');

      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: invalidCsv });

      expect(res.status).toBe(400);
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors.length).toBeGreaterThanOrEqual(3);

      const typeErr = res.body.errors.find((e: any) => e.field === 'wagonType');
      expect(typeErr).toBeDefined();
      expect(typeErr.row).toBe(2);

      const capErr = res.body.errors.find((e: any) => e.field === 'capacity');
      expect(capErr).toBeDefined();
      expect(capErr.row).toBe(3);

      const dupErr = res.body.errors.find((e: any) => e.message.includes('Duplicate wagonNumber'));
      expect(dupErr).toBeDefined();
      expect(dupErr.row).toBe(4);
    });

    it('catches duplicate wagonNumber when wagon already exists in database', async () => {
      // Seed existing wagon
      await Wagon.create({
        wagonNumber: 'EXISTING-01',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'Mumbai',
        status: 'available',
      });

      const csv = [
        'wagonNumber,wagonType,capacity,currentLocation,status',
        'EXISTING-01,BCNA,64,Delhi,available',
        'NEW-02,BOXN,58,Chennai,available',
      ].join('\n');

      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: csv });

      expect(res.status).toBe(400);
      const existingErr = res.body.errors.find((e: any) => e.message.includes('already exists in database'));
      expect(existingErr).toBeDefined();
    });
  });

  describe('4. Dry-Run Mode Validation', () => {
    it('returns preview report and does NOT persist wagons when dryRun is true', async () => {
      const validCsv = [
        'wagonNumber,wagonType,capacity,currentLocation,status',
        'DRY-001,BOXN,58,Mumbai,available',
        'DRY-002,BCNA,64,Delhi,available',
        'DRY-003,BFNSM,70,Kolkata,available',
      ].join('\n');

      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: validCsv, dryRun: true });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.dryRun).toBe(true);
      expect(res.body.data.totalRows).toBe(3);
      expect(res.body.data.validCount).toBe(3);
      expect(res.body.data.invalidCount).toBe(0);
      expect(res.body.data.preview.length).toBe(3);

      // Verify no records written to MongoDB
      const count = await Wagon.countDocuments({});
      expect(count).toBe(0);
    });
  });

  describe('5. Safe Transactional Persistence & Audit Logging', () => {
    it('atomically imports valid wagons, initializes locationHistory, and records AuditLog', async () => {
      const validCsv = [
        'wagonNumber,wagonType,capacity,currentLocation,status',
        'IMP-101,BOXN,58,Mumbai,available',
        'IMP-102,BCNA,64,Delhi,maintenance',
        'IMP-103,BFNSM,72,Kolkata,in-transit',
      ].join('\n');

      const res = await request(app)
        .post('/api/wagons/import')
        .set('Authorization', `Bearer ${operatorToken}`)
        .send({ csvContent: validCsv });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.count).toBe(3);

      // Verify persistence in MongoDB
      const wagons = await Wagon.find({}).sort({ wagonNumber: 1 });
      expect(wagons.length).toBe(3);
      expect(wagons[0].wagonNumber).toBe('IMP-101');
      expect(wagons[0].wagonType).toBe('BOXN');
      expect(wagons[0].capacity).toBe(58);
      expect(wagons[0].currentLocation).toBe('Mumbai');
      expect(wagons[0].status).toBe('available');
      expect(wagons[0].locationHistory.length).toBe(1);
      expect(wagons[0].locationHistory[0].location).toBe('Mumbai');
      expect(wagons[0].locationHistory[0].operator).toBe('operator@afis.com');

      expect(wagons[1].wagonNumber).toBe('IMP-102');
      expect(wagons[1].status).toBe('maintenance');

      // Verify AuditLog creation
      const auditEntry = await AuditLog.findOne({ action: 'IMPORT', resource: 'Wagon' });
      expect(auditEntry).not.toBeNull();
      expect(auditEntry!.after?.importedCount).toBe(3);
      expect(auditEntry!.userEmail).toBe('operator@afis.com');
    });
  });
});
