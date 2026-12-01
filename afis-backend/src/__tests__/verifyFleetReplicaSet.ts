/**
 * verifyFleetReplicaSet.ts
 * Standalone verification script running against a live MongoMemoryReplSet.
 * Verifies real multi-document ACID transactions, optimistic concurrency locking,
 * real atomic rollbacks, and dual-allocation prevention in a genuine Replica Set.
 */

import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import AuditLog from '../models/AuditLog';
import { createRake, assignWagonsToRake, releaseWagonsFromRake } from '../controllers/rakeController';

interface MockResponse {
  statusCode: number;
  body: any;
  status: (code: number) => MockResponse;
  json: (data: any) => MockResponse;
}

function createMockRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
  };
  return res;
}

async function runReplicaSetFleetAudit() {
  console.log('===============================================================');
  console.log('AFIS 2.0 — SECTION E: REAL REPLICA SET FLEET TRANSACTION AUDIT');
  console.log('===============================================================');

  console.log('\n[1/4] Starting MongoMemoryReplSet...');
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const replUri = replSet.getUri();
  console.log('  Replica Set URI:', replUri);

  await mongoose.connect(replUri);
  console.log('  Mongoose connected to Replica Set.');

  // Pre-initialize collections & sync indexes
  await Promise.all([Wagon.init(), Rake.init(), AuditLog.init()]);
  console.log('  Collections and indexes initialized.');

  let passedTests = 0;
  const totalTests = 4;

  // ── TEST 1: Real Multi-Document Atomic Rake Assembly ─────────────
  console.log('\n[TEST 1] Real Multi-Document Atomic Rake Assembly Commit');
  {
    const w1 = await Wagon.create({
      wagonNumber: 'WAG-RS-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'Mumbai',
      status: 'available',
    });
    const w2 = await Wagon.create({
      wagonNumber: 'WAG-RS-002',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'Mumbai',
      status: 'available',
    });

    const req = {
      body: {
        rakeNumber: 'RAKE-RS-001',
        wagons: [w1._id.toString(), w2._id.toString()],
        currentLocation: 'Mumbai',
      },
      user: { id: new mongoose.Types.ObjectId(), role: 'operator', email: 'op@afis.com' },
      headers: { 'x-correlation-id': 'rs-corr-1' },
      originalUrl: '/api/rakes',
      method: 'POST',
    } as any;
    const res = createMockRes();

    await createRake(req, res as any, (err) => {
      if (err) throw err;
    });

    if (res.statusCode !== 201) {
      throw new Error(`Expected 201, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    }

    const createdRake = await Rake.findOne({ rakeNumber: 'RAKE-RS-001' });
    if (!createdRake || createdRake.wagons.length !== 2) {
      throw new Error('Rake was not committed properly');
    }

    const refW1 = await Wagon.findById(w1._id);
    const refW2 = await Wagon.findById(w2._id);
    if (refW1?.status !== 'assigned' || refW2?.status !== 'assigned') {
      throw new Error('Wagons were not committed to assigned status');
    }

    console.log('  PASS: Real multi-document commit verified.');
    passedTests++;
  }

  // ── TEST 2: Real Atomic Rollback on Incompatibility ──────────────
  console.log('\n[TEST 2] Real Atomic Rollback on Incompatible Wagon Marshaling');
  {
    const boxnWagon = await Wagon.create({
      wagonNumber: 'WAG-ROLLBACK-BOXN',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'Delhi',
      status: 'available',
    });
    const btpnWagon = await Wagon.create({
      wagonNumber: 'WAG-ROLLBACK-BTPN',
      wagonType: 'BTPN',
      capacity: 52,
      currentLocation: 'Delhi',
      status: 'available',
    });

    const req = {
      body: {
        rakeNumber: 'RAKE-ROLLBACK-001',
        wagons: [boxnWagon._id.toString(), btpnWagon._id.toString()],
        currentLocation: 'Delhi',
      },
      user: { id: new mongoose.Types.ObjectId(), role: 'operator', email: 'op@afis.com' },
      headers: { 'x-correlation-id': 'rs-corr-2' },
      originalUrl: '/api/rakes',
      method: 'POST',
    } as any;
    const res = createMockRes();

    await createRake(req, res as any, (err) => {
      if (err) throw err;
    });

    if (res.statusCode !== 400) {
      throw new Error(`Expected 400 rejection, got ${res.statusCode}`);
    }

    // Verify zero documents persisted in MongoDB
    const rake = await Rake.findOne({ rakeNumber: 'RAKE-ROLLBACK-001' });
    if (rake) throw new Error('Rake document should not exist after rollback');

    const refBoxn = await Wagon.findById(boxnWagon._id);
    const refBtpn = await Wagon.findById(btpnWagon._id);
    if (refBoxn?.status !== 'available' || refBtpn?.status !== 'available') {
      throw new Error('Wagons should have remained in available status');
    }

    console.log('  PASS: Real multi-document rollback verified.');
    passedTests++;
  }

  // ── TEST 3: Concurrent Race Condition & Dual-Allocation Prevention ──
  console.log('\n[TEST 3] Concurrent Race Condition — Exactly One Rake Claims Wagon');
  {
    const contestedWagon = await Wagon.create({
      wagonNumber: 'WAG-CONTESTED-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'Kolkata',
      status: 'available',
    });

    const rakeA = await Rake.create({
      rakeNumber: 'RAKE-RACE-A',
      currentLocation: 'Kolkata',
      status: 'idle',
      wagons: [],
    });
    const rakeB = await Rake.create({
      rakeNumber: 'RAKE-RACE-B',
      currentLocation: 'Kolkata',
      status: 'idle',
      wagons: [],
    });

    const reqA = {
      params: { rakeId: rakeA._id.toString() },
      body: { wagonIds: [contestedWagon._id.toString()] },
      user: { id: new mongoose.Types.ObjectId(), role: 'operator', email: 'op-a@afis.com' },
      headers: { 'x-correlation-id': 'race-a' },
      originalUrl: `/api/rakes/${rakeA._id}/assign-wagons`,
      method: 'POST',
    } as any;
    const resA = createMockRes();

    const reqB = {
      params: { rakeId: rakeB._id.toString() },
      body: { wagonIds: [contestedWagon._id.toString()] },
      user: { id: new mongoose.Types.ObjectId(), role: 'operator', email: 'op-b@afis.com' },
      headers: { 'x-correlation-id': 'race-b' },
      originalUrl: `/api/rakes/${rakeB._id}/assign-wagons`,
      method: 'POST',
    } as any;
    const resB = createMockRes();

    // Fire both assignment requests concurrently across separate sessions
    await Promise.all([
      assignWagonsToRake(reqA, resA as any, () => {}),
      assignWagonsToRake(reqB, resB as any, () => {}),
    ]);

    const results = [resA.statusCode, resB.statusCode];
    console.log('  Concurrent allocation responses:', results);

    // Exactly one request must succeed (200), and the other must fail (409 or 400)
    const successCount = results.filter((c) => c === 200).length;
    const conflictCount = results.filter((c) => c === 409 || c === 400).length;

    if (successCount !== 1 || conflictCount !== 1) {
      throw new Error(`Expected exactly 1 success and 1 conflict, got: ${JSON.stringify(results)}`);
    }

    // Verify database state: wagon belongs to exactly ONE rake
    const refContested = await Wagon.findById(contestedWagon._id);
    if (refContested?.status !== 'assigned' || !refContested.assignedRake) {
      throw new Error('Contested wagon should be assigned to winning rake');
    }

    const refRakeA = await Rake.findById(rakeA._id);
    const refRakeB = await Rake.findById(rakeB._id);
    const assignedRakeCount = (refRakeA!.wagons.length > 0 ? 1 : 0) + (refRakeB!.wagons.length > 0 ? 1 : 0);

    if (assignedRakeCount !== 1) {
      throw new Error(`Dual-allocation detected! Wagons assigned to ${assignedRakeCount} rakes`);
    }

    console.log('  PASS: Dual-allocation strictly prevented; concurrency collision handled safely.');
    passedTests++;
  }

  // ── TEST 4: Real Release Wagons Transaction ───────────────────────
  console.log('\n[TEST 4] Real Release Wagons Transaction');
  {
    const w = await Wagon.create({
      wagonNumber: 'WAG-RELEASE-TX',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'Chennai',
      status: 'assigned',
    });

    const rake = await Rake.create({
      rakeNumber: 'RAKE-RELEASE-TX',
      currentLocation: 'Chennai',
      status: 'active',
      wagons: [w._id],
      totalCapacity: 58,
    });
    w.assignedRake = rake._id as any;
    await w.save();

    const req = {
      params: { rakeId: rake._id.toString() },
      body: { wagonIds: [w._id.toString()] },
      user: { id: new mongoose.Types.ObjectId(), role: 'operator', email: 'op@afis.com' },
      headers: { 'x-correlation-id': 'release-corr' },
      originalUrl: `/api/rakes/${rake._id}/release-wagons`,
      method: 'POST',
    } as any;
    const res = createMockRes();

    await releaseWagonsFromRake(req, res as any, (err) => {
      if (err) throw err;
    });

    if (res.statusCode !== 200) {
      throw new Error(`Expected 200, got ${res.statusCode}`);
    }

    const refW = await Wagon.findById(w._id);
    if (refW?.status !== 'available' || refW.assignedRake !== undefined) {
      throw new Error('Wagon should have returned to available status');
    }

    const refRake = await Rake.findById(rake._id);
    if (refRake?.wagons.length !== 0 || refRake.status !== 'idle' || refRake.totalCapacity !== 0) {
      throw new Error('Rake should have zero wagons and status idle');
    }

    console.log('  PASS: Real release wagons transaction committed successfully.');
    passedTests++;
  }

  await mongoose.disconnect();
  await replSet.stop();

  console.log('\n===============================================================');
  console.log(`FLEET REPLICA SET AUDIT RESULT: ${passedTests}/${totalTests} TESTS PASSED`);
  console.log('GENUINE MONGODB REPLICA SET TRANSACTIONS & CONCURRENCY VERIFIED');
  console.log('===============================================================');
}

runReplicaSetFleetAudit()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n*** FLEET REPLICA SET AUDIT FAILED ***\n', err);
    process.exit(1);
  });
