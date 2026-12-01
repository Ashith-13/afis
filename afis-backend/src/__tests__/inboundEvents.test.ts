import express, { Application } from 'express';
import supertest from 'supertest';
import crypto from 'crypto';
import mongoose from 'mongoose';
import eventRoutes from '../routes/eventRoutes';
import InboundEvent from '../models/InboundEvent';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import AuditLog from '../models/AuditLog';
import mongoSanitize from '../middleware/mongoSanitize';

const PARTNER_ID = 'partner-telematics-01';
const PARTNER_SECRET = 'afis_partner_telematics_hmac_secret_key_32chars_min';
const DEPOT_ID = 'station-depot-gateway';
const DEPOT_SECRET = 'afis_depot_gateway_hmac_secret_key_32chars_min';

const buildTestApp = (): Application => {
  const app = express();
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(mongoSanitize);
  app.use('/api/events', eventRoutes);
  return app;
};

const generateHmacHeaders = (
  producerId: string,
  secret: string,
  body: any,
  timestampOverride?: number | string
) => {
  const timestamp = timestampOverride !== undefined ? String(timestampOverride) : String(Date.now());
  const bodyString = typeof body === 'string' ? body : JSON.stringify(body);
  const dataToSign = `${producerId}:${timestamp}:${bodyString}`;
  const signature = crypto.createHmac('sha256', secret).update(dataToSign).digest('hex');
  return {
    'x-producer-id': producerId,
    'x-timestamp': timestamp,
    'x-signature': signature,
    'content-type': 'application/json',
  };
};

describe('F14: Authenticated Inbound Events API', () => {
  let app: Application;
  let request: any;

  beforeAll(() => {
    app = buildTestApp();
    request = supertest(app);
  });

  beforeEach(async () => {
    await InboundEvent.deleteMany({});
    await Wagon.deleteMany({});
    await FreightRequest.deleteMany({});
    await AuditLog.deleteMany({});
  });

  describe('1. Authentication & Security (HMAC, Timestamps, Producer Context)', () => {
    it('rejects requests missing required HMAC headers with HTTP 401', async () => {
      const payload = {
        eventId: 'evt_001',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      // Missing all headers
      const resNoHeaders = await request.post('/api/events/inbound').send(payload);
      expect(resNoHeaders.status).toBe(401);
      expect(resNoHeaders.body.message).toMatch(/Missing required HMAC headers/i);

      // Missing signature
      const resNoSig = await request
        .post('/api/events/inbound')
        .set('x-producer-id', PARTNER_ID)
        .set('x-timestamp', String(Date.now()))
        .send(payload);
      expect(resNoSig.status).toBe(401);
      expect(resNoSig.body.message).toMatch(/Missing required HMAC headers/i);
    });

    it('rejects invalid or tampered HMAC signature with HTTP 401', async () => {
      const payload = {
        eventId: 'evt_002',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      const validHeaders = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const tamperedHeaders = {
        ...validHeaders,
        'x-signature': 'deadbeef00000000000000000000000000000000000000000000000000000000',
      };

      const res = await request.post('/api/events/inbound').set(tamperedHeaders).send(payload);
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/Invalid HMAC signature/i);
    });

    it('rejects stale or replayed requests with expired timestamps (> 5 minutes drift)', async () => {
      const payload = {
        eventId: 'evt_003',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      // 6 minutes in the past
      const expiredTimestamp = Date.now() - 6 * 60 * 1000;
      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload, expiredTimestamp);

      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/expired or exceeds maximum allowed clock drift/i);
    });

    it('rejects requests with timestamps exceeding maximum allowed future drift (> 5 minutes in future)', async () => {
      const payload = {
        eventId: 'evt_003_future',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      // 6 minutes in the future
      const futureTimestamp = Date.now() + 6 * 60 * 1000;
      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload, futureTimestamp);

      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/expired or exceeds maximum allowed clock drift/i);
    });

    it('accepts valid HMAC signature with sha256= prefix', async () => {
      await Wagon.create({
        wagonNumber: 'WAG-PREFIX-1',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'CNB',
        status: 'available',
      });

      const payload = {
        eventId: 'evt_prefix_1',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-PREFIX-1',
        payload: { stationCode: 'NDLS' },
      };

      const validHeaders = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      validHeaders['x-signature'] = `sha256=${validHeaders['x-signature']}`;

      const res = await request.post('/api/events/inbound').set(validHeaders).send(payload);
      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
    });

    it('rejects unknown or deactivated event producers with HTTP 401', async () => {
      const payload = {
        eventId: 'evt_004',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: 'disabled-producer',
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      const headers = generateHmacHeaders('disabled-producer', 'deactivated_producer_secret_key_32chars_min', payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/Invalid, unregistered, or deactivated event producer/i);
    });

    it('rejects producers attempting unauthorized event types with HTTP 403', async () => {
      const payload = {
        eventId: 'evt_005',
        eventType: 'WAGON_LOCATION_UPDATE', // restricted-test-producer only allowed FREIGHT_MILESTONE_UPDATE
        occurredAt: new Date().toISOString(),
        source: 'restricted-test-producer',
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      const headers = generateHmacHeaders('restricted-test-producer', 'test_restricted_producer_secret_key_32chars_min', payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/not authorized to submit event type/i);
    });

    it('rejects source mismatch where body source does not match authenticated producer with HTTP 403', async () => {
      const payload = {
        eventId: 'evt_006',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: 'spoofed-source-name', // Mismatched source
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/does not match authenticated producer/i);
    });
  });

  describe('2. Validation & Payload Schemas', () => {
    it('rejects malformed payloads failing Zod schema with HTTP 400', async () => {
      const payload = {
        eventId: '', // Empty eventId
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: 'not-a-date',
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'N' }, // Station code too short
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(400);
      expect(res.body.errors).toBeDefined();
    });

    it('rejects unsupported event types with HTTP 400', async () => {
      const payload = {
        eventId: 'evt_007',
        eventType: 'UNSUPPORTED_RANDOM_EVENT',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: {},
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(400);
    });

    it('rejects mismatched entityType and eventType (e.g. Wagon with FREIGHT_MILESTONE_UPDATE) with HTTP 400', async () => {
      const payload = {
        eventId: 'evt_008',
        eventType: 'FREIGHT_MILESTONE_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon', // Mismatch! Milestone requires FreightRequest
        entityId: 'WAG-01',
        payload: { milestone: 'DEPARTED', stationCode: 'NDLS' },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(400);
      expect(res.body.errors[0].message).toMatch(/entityType must be 'FreightRequest'/i);
    });

    it('rejects events with occurredAt in the future beyond allowed clock drift with HTTP 400', async () => {
      const futureDate = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const payload = {
        eventId: 'evt_future_occurred_at',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: futureDate,
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'WAG-01',
        payload: { stationCode: 'NDLS' },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(400);
      expect(res.body.errors[0].message).toMatch(/occurredAt timestamp cannot be in the future/i);
    });
  });

  describe('3. Business Processing & State Transitions', () => {
    it('successfully processes WAGON_LOCATION_UPDATE, updating currentLocation, history, and emitting audit log', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-LOC-101',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'CNB',
        currentStation: 'CNB',
        status: 'available',
      });

      const occurredAt = new Date().toISOString();
      const payload = {
        eventId: 'evt_wagon_loc_1',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt,
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: wagon.wagonNumber,
        payload: {
          stationCode: 'NDLS',
          status: 'in-transit',
          coordinates: [77.209, 28.6139],
          remarks: 'Passed Okhla outer junction',
        },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.eventId).toBe('evt_wagon_loc_1');
      expect(res.body.data.status).toBe('PROCESSED');

      // Verify Wagon state updated in database
      const updatedWagon = await Wagon.findById(wagon._id);
      expect(updatedWagon!.currentLocation).toBe('NDLS');
      expect(updatedWagon!.currentStation).toBe('NDLS');
      expect(updatedWagon!.status).toBe('in-transit');
      expect(updatedWagon!.locationHistory.length).toBeGreaterThanOrEqual(1);

      const lastHistory = updatedWagon!.locationHistory[updatedWagon!.locationHistory.length - 1];
      expect(lastHistory.location).toBe('NDLS');
      expect(lastHistory.operator).toBe(`external:${PARTNER_ID}`);

      // Verify InboundEvent record persisted
      const eventRecord = await InboundEvent.findOne({ eventId: 'evt_wagon_loc_1', source: PARTNER_ID });
      expect(eventRecord).not.toBeNull();
      expect(eventRecord!.status).toBe('PROCESSED');
      expect(eventRecord!.payloadHash).toBeDefined();

      // Verify mandatory AuditLog recorded
      const audit = await AuditLog.findOne({ resourceId: wagon._id.toString(), action: 'IMPORT' });
      expect(audit).not.toBeNull();
      expect(audit!.userId).toBe(PARTNER_ID);
      expect(audit!.userRole).toBe('external-producer');
    });

    it('successfully processes WAGON_STATUS_UPDATE for maintenance tracking', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-STAT-202',
        wagonType: 'BCNA',
        capacity: 60,
        currentLocation: 'MGS',
        status: 'available',
      });

      const payload = {
        eventId: 'evt_wagon_stat_1',
        eventType: 'WAGON_STATUS_UPDATE',
        occurredAt: new Date().toISOString(),
        source: DEPOT_ID,
        entityType: 'Wagon',
        entityId: wagon.wagonNumber,
        payload: {
          status: 'maintenance',
          reason: 'Wheel bearing routine overhaul',
          maintenanceType: 'Periodic Overhaul',
        },
      };

      const headers = generateHmacHeaders(DEPOT_ID, DEPOT_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);

      expect(res.status).toBe(201);

      const updated = await Wagon.findById(wagon._id);
      expect(updated!.status).toBe('maintenance');
    });

    it('successfully processes FREIGHT_MILESTONE_UPDATE on an existing FreightRequest', async () => {
      const freight = await FreightRequest.create({
        userId: new mongoose.Types.ObjectId(),
        commodityType: 'Steel',
        sourceStation: 'BNDM',
        destinationStation: 'TKD',
        preferredDate: new Date(),
        quantity: 1200,
        status: 'in-transit',
      });

      const payload = {
        eventId: 'evt_freight_milestone_1',
        eventType: 'FREIGHT_MILESTONE_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'FreightRequest',
        entityId: freight._id.toString(),
        payload: {
          milestone: 'PASSED_INTERMEDIATE_YARD',
          stationCode: 'CNB',
          remarks: 'On schedule through Kanpur yard',
        },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);

      expect(res.status).toBe(201);

      const updated = await FreightRequest.findById(freight._id);
      expect(updated!.trackingEvents.length).toBeGreaterThanOrEqual(1);
      const lastEvent = updated!.trackingEvents[updated!.trackingEvents.length - 1];
      expect(lastEvent.event).toBe('PASSED_INTERMEDIATE_YARD');
      expect(lastEvent.location).toBe('CNB');
    });

    it('returns HTTP 404 when target entity does not exist in registry', async () => {
      const payload = {
        eventId: 'evt_not_found_1',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: 'NON-EXISTENT-WAGON-999',
        payload: { stationCode: 'NDLS' },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res.status).toBe(404);
      expect(res.body.message).toMatch(/Target Wagon 'NON-EXISTENT-WAGON-999' not found/i);
    });
  });

  describe('4. Idempotency & Conflict Safety', () => {
    it('returns HTTP 200 with idempotentReplay: true on exact duplicate transmission without reapplying state changes', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-IDEMP-303',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'ALD',
        status: 'available',
      });

      const payload = {
        eventId: 'evt_idemp_repeat_1',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: wagon.wagonNumber,
        payload: { stationCode: 'GZB', remarks: 'First arrival' },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);

      // First transmission -> 201 Created
      const res1 = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res1.status).toBe(201);
      expect(res1.body.data.idempotentReplay).toBe(false);

      const wagonAfterFirst = await Wagon.findById(wagon._id);
      const historyCountFirst = wagonAfterFirst!.locationHistory.length;

      // Duplicate transmission with same payload -> 200 OK (idempotent replay)
      const res2 = await request.post('/api/events/inbound').set(headers).send(payload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.idempotentReplay).toBe(true);
      expect(res2.body.data.eventId).toBe('evt_idemp_repeat_1');

      // Verify no duplicate history entries or mutations occurred
      const wagonAfterSecond = await Wagon.findById(wagon._id);
      expect(wagonAfterSecond!.locationHistory.length).toBe(historyCountFirst);

      // Verify exactly one InboundEvent record exists
      const count = await InboundEvent.countDocuments({ eventId: 'evt_idemp_repeat_1', source: PARTNER_ID });
      expect(count).toBe(1);
    });

    it('returns HTTP 409 Conflict when duplicate eventId is transmitted with a modified/conflicting payload', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-CONF-404',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'ALD',
        status: 'available',
      });

      const payload1 = {
        eventId: 'evt_conflict_999',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: wagon.wagonNumber,
        payload: { stationCode: 'NDLS', remarks: 'Arrived at New Delhi' },
      };

      // Initial transmission
      const headers1 = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload1);
      const res1 = await request.post('/api/events/inbound').set(headers1).send(payload1);
      expect(res1.status).toBe(201);

      // Transmit duplicate eventId with conflicting payload (different station)
      const payload2 = {
        ...payload1,
        payload: { stationCode: 'HWH', remarks: 'Conflicting station claim!' },
      };

      const headers2 = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload2);
      const res2 = await request.post('/api/events/inbound').set(headers2).send(payload2);

      expect(res2.status).toBe(409);
      expect(res2.body.message).toMatch(/Conflict: An event with eventId 'evt_conflict_999' has already been processed with a different payload/i);

      // Verify wagon location was NOT overwritten by conflicting payload
      const wagonCheck = await Wagon.findById(wagon._id);
      expect(wagonCheck!.currentLocation).toBe('NDLS');
    });
  });

  describe('5. Transactional Rollback & Integrity', () => {
    it('rolls back wagon state updates and InboundEvent record when AuditLog creation fails', async () => {
      const wagon = await Wagon.create({
        wagonNumber: 'WAG-TX-ROLL-505',
        wagonType: 'BOXN',
        capacity: 58,
        currentLocation: 'MGS',
        status: 'available',
      });

      // Force AuditLog creation to fail inside the transaction
      jest.spyOn(AuditLog, 'create').mockRejectedValue(new Error('Audit disk write failed'));

      const payload = {
        eventId: 'evt_tx_fail_1',
        eventType: 'WAGON_LOCATION_UPDATE',
        occurredAt: new Date().toISOString(),
        source: PARTNER_ID,
        entityType: 'Wagon',
        entityId: wagon.wagonNumber,
        payload: { stationCode: 'BSB' },
      };

      const headers = generateHmacHeaders(PARTNER_ID, PARTNER_SECRET, payload);
      const res = await request.post('/api/events/inbound').set(headers).send(payload);

      expect(res.status).toBe(500);

      // Verify wagon location was rolled back to original MGS
      const wagonUnchanged = await Wagon.findById(wagon._id);
      expect(wagonUnchanged!.currentLocation).toBe('MGS');
      expect(wagonUnchanged!.locationHistory.length).toBe(0);

      // Verify InboundEvent record was rolled back
      const eventNotCreated = await InboundEvent.findOne({ eventId: 'evt_tx_fail_1' });
      expect(eventNotCreated).toBeNull();

      jest.restoreAllMocks();
    });
  });
});
