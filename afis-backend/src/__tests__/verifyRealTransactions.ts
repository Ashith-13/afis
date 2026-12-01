/**
 * Verification Suite for Real MongoDB Multi-Document Transactions
 * Requirement: AFIS STAGE 5B-4 — Section 4
 *
 * Runs against a live in-memory MongoDB Replica Set (MongoMemoryReplSet)
 * to verify authentic multi-document ACID transactions with real commit,
 * real rollback, optimistic concurrency locking, and topology failure guards.
 */

import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { Wagon } from '../models/Wagon';
import { FreightRequest } from '../models/FreightRequest';
import { OptimizationRun } from '../models/OptimizationRun';
import { AuditLog } from '../models/AuditLog';
import { Rake } from '../models/Rake';
import { applyAllocationRun } from '../controllers/optimizationController';
import { rejectFreight, bookFreight } from '../controllers/freightController';
import { createWagon, updateWagonLocation } from '../controllers/wagonController';
import { createRake } from '../controllers/rakeController';
import { validateTransactionTopology, UnsupportedTopologyError } from '../config/database';
import * as socketServer from '../websocket/socketServer';
import '../middleware/auth';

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

async function runRealTransactionAudit() {
  console.log('===============================================================');
  console.log('AFIS STAGE 5B-4: REAL MONGODB TRANSACTION VERIFICATION AUDIT');
  console.log('===============================================================');

  console.log('\n[1/8] Starting live MongoMemoryReplSet...');
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const replUri = replSet.getUri();
  console.log('  Replica Set URI:', replUri);

  await mongoose.connect(replUri);
  console.log('  Mongoose connected to Replica Set. Topology:', mongoose.connection.readyState);

  // Initialize collections and sync indexes prior to transactional operations
  // Model.init() creates collections and finishes background index creation to prevent WriteConflict errors
  await Promise.all([
    Wagon.init(),
    FreightRequest.init(),
    OptimizationRun.init(),
    AuditLog.init(),
    Rake.init(),
  ]);
  console.log('  Collections and indexes initialized.');

  let passedTests = 0;
  let totalTests = 21;

  // ── TEST 1: Successful approval commits every expected document ──────────────
  console.log('\n[TEST 1] Successful approval commits every expected document atomically');
  {
    const wagon = await Wagon.create({
      wagonNumber: 'WAG-REAL-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const request = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-hash-1',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 25,
      moves: [
        {
          wagonId: wagon._id,
          wagonNumber: wagon.wagonNumber,
          fromStation: 'NDLS',
          toStation: 'CNB',
          assignedRequestId: request._id,
          commodity: 'Coal',
        },
      ],
    });

    const operatorId = new mongoose.Types.ObjectId();
    const req = {
      params: { runId: run._id.toString() },
      user: { _id: operatorId, role: 'operator', email: 'operator@railways.gov.in' },
      headers: { 'x-correlation-id': 'real-tx-audit-corr-1' },
      originalUrl: `/api/optimization/apply/${run._id}`,
      method: 'POST',
    } as any;
    const res = createMockRes();
    const next = (err: any) => { if (err) console.error('Next called with error:', err); };

    await applyAllocationRun(req, res as any, next);

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 1 Failed: Expected HTTP 200, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    }

    // Direct Database State Assertions:
    const reloadedWagon = await Wagon.findById(wagon._id);
    const reloadedRequest = await FreightRequest.findById(request._id);
    const reloadedRun = await OptimizationRun.findById(run._id);
    const auditRecord = await AuditLog.findOne({ resourceId: run._id.toString() });

    if (reloadedWagon?.status !== 'assigned') throw new Error(`Wagon status was not committed: ${reloadedWagon?.status}`);
    if (reloadedRequest?.status !== 'approved') {
      throw new Error(`FreightRequest status was not committed as approved: ${reloadedRequest?.status}`);
    }
    if (!reloadedRequest?.assignedWagons?.some(id => id.toString() === wagon._id.toString())) {
      throw new Error('FreightRequest assignedWagons was not updated');
    }
    if (reloadedRequest?.optimizationRunId?.toString() !== run._id.toString()) {
      throw new Error('FreightRequest optimizationRunId was not set');
    }
    const hasApprovalEvent = reloadedRequest?.trackingEvents?.some(e =>
      e.event.includes('Approved by operator')
    );
    if (!hasApprovalEvent) {
      throw new Error('FreightRequest tracking event for approval was not appended');
    }
    if (reloadedRun?.status !== 'applied' || !reloadedRun?.appliedAt) {
      throw new Error(`OptimizationRun status was not committed as applied: ${reloadedRun?.status}`);
    }
    if (!auditRecord || auditRecord.action !== 'APPROVE') {
      throw new Error('AuditLog entry was not committed within the transaction');
    }

    console.log('  PASS: Wagon (assigned), Request (approved), Run (applied), AuditLog (APPROVE) committed atomically.');
    passedTests++;
  }

  // ── TEST 2: Mid-operation failure and complete rollback ─────────────────────
  console.log('\n[TEST 2] Mid-operation failure (wagon reserved but request update fails) rolls back all writes');
  {
    const wagon1 = await Wagon.create({
      wagonNumber: 'WAG-REAL-002A',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const wagon2 = await Wagon.create({
      wagonNumber: 'WAG-REAL-002B',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const validReq = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const fakeReqId = new mongoose.Types.ObjectId(); // Does NOT exist in DB!

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-hash-2',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [
        { wagonId: wagon1._id, assignedRequestId: validReq._id },
        { wagonId: wagon2._id, assignedRequestId: fakeReqId },
      ],
    });

    const req = {
      params: { runId: run._id.toString() },
      user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      headers: {},
      originalUrl: `/api/optimization/apply/${run._id}`,
      method: 'POST',
    } as any;
    const res = createMockRes();
    await applyAllocationRun(req, res as any, () => {});

    if (res.statusCode !== 404) {
      throw new Error(`Test 2 Failed: Expected HTTP 404, got ${res.statusCode}`);
    }

    // Direct Database State Assertions: ZERO PARTIAL WRITES
    const reloadedWagon1 = await Wagon.findById(wagon1._id);
    const reloadedWagon2 = await Wagon.findById(wagon2._id);
    const reloadedValidReq = await FreightRequest.findById(validReq._id);
    const reloadedRun = await OptimizationRun.findById(run._id);
    const auditRecord = await AuditLog.findOne({ resourceId: run._id.toString() });

    if (reloadedWagon1?.status !== 'available') throw new Error(`Wagon1 was not rolled back: ${reloadedWagon1?.status}`);
    if (reloadedWagon2?.status !== 'available') throw new Error(`Wagon2 was not rolled back: ${reloadedWagon2?.status}`);
    if (reloadedValidReq?.assignedWagons && reloadedValidReq.assignedWagons.length > 0) {
      throw new Error('ValidReq was partially mutated!');
    }
    if (reloadedRun?.status !== 'pending') throw new Error('Run was partially marked applied');
    if (auditRecord) throw new Error('AuditLog was written on aborted transaction!');

    console.log('  PASS: Mid-operation failure aborted transaction. All documents rolled back to initial state.');
    passedTests++;
  }

  // ── TEST 3: AuditLog creation failure rolls back all writes ─────────────────
  console.log('\n[TEST 3] AuditLog creation failure rolls back all writes');
  {
    const wagon = await Wagon.create({
      wagonNumber: 'WAG-REAL-003',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const request = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-hash-3',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: wagon._id, assignedRequestId: request._id }],
    });

    // Force AuditLog.create to throw an error inside the transaction
    const origCreate = AuditLog.create;
    AuditLog.create = (async () => {
      throw new Error('SIMULATED_AUDIT_LOG_STORAGE_FAILURE');
    }) as any;

    const req = {
      params: { runId: run._id.toString() },
      user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      headers: {},
      originalUrl: `/api/optimization/apply/${run._id}`,
      method: 'POST',
    } as any;
    const res = createMockRes();
    const next = () => {};

    try {
      await applyAllocationRun(req, res as any, next);
    } finally {
      AuditLog.create = origCreate; // Restore
    }

    // Direct Database State Assertions: Complete Rollback
    const reloadedWagon = await Wagon.findById(wagon._id);
    const reloadedRequest = await FreightRequest.findById(request._id);
    const reloadedRun = await OptimizationRun.findById(run._id);

    if (reloadedWagon?.status !== 'available') {
      throw new Error(`ROLLBACK FAILED on audit error: Wagon status is ${reloadedWagon?.status}`);
    }
    if (reloadedRequest?.assignedWagons && reloadedRequest.assignedWagons.length > 0) {
      throw new Error('ROLLBACK FAILED on audit error: FreightRequest assignedWagons was mutated');
    }
    if (reloadedRun?.status !== 'pending') {
      throw new Error(`ROLLBACK FAILED on audit error: OptimizationRun status is ${reloadedRun?.status}`);
    }

    console.log('  PASS: AuditLog failure aborted transaction. All document updates completely rolled back.');
    passedTests++;
  }

  // ── TEST 4: Concurrent approvals of the same run ────────────────────────────
  console.log('\n[TEST 4] Concurrent approvals of the same run cannot double-apply');
  {
    const wagon = await Wagon.create({
      wagonNumber: 'WAG-REAL-004',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const request = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-hash-4',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: wagon._id, assignedRequestId: request._id }],
    });

    const req1 = {
      params: { runId: run._id.toString() },
      user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      headers: { 'x-correlation-id': 'corr-concurrent-1' },
      originalUrl: `/api/optimization/apply/${run._id}`,
      method: 'POST',
    } as any;
    const res1 = createMockRes();

    const req2 = {
      params: { runId: run._id.toString() },
      user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
      headers: { 'x-correlation-id': 'corr-concurrent-2' },
      originalUrl: `/api/optimization/apply/${run._id}`,
      method: 'POST',
    } as any;
    const res2 = createMockRes();

    // Fire both concurrent requests simultaneously
    await Promise.all([
      applyAllocationRun(req1, res1 as any, () => {}),
      applyAllocationRun(req2, res2 as any, () => {}),
    ]);

    const statuses = [res1.statusCode, res2.statusCode].sort();
    if (statuses[0] !== 200 || statuses[1] !== 409) {
      throw new Error(`Concurrency race test failed: expected [200, 409], got [${statuses.join(', ')}]`);
    }

    // Direct Database State Assertions: applied exactly once
    const reloadedRun = await OptimizationRun.findById(run._id);
    const auditCount = await AuditLog.countDocuments({ resourceId: run._id.toString() });

    if (reloadedRun?.status !== 'applied') throw new Error('Run was not marked applied');
    if (auditCount !== 1) throw new Error(`Expected exactly 1 audit log, got ${auditCount}`);

    console.log('  PASS: Exactly one concurrent approval succeeded (200), second rejected (409). Run applied exactly once.');
    passedTests++;
  }

  // ── TEST 5: Competing runs attempting to assign the same wagon ──────────────
  console.log('\n[TEST 5] Competing runs attempting to assign the same wagon cannot both assign it');
  {
    const contestedWagon = await Wagon.create({
      wagonNumber: 'WAG-REAL-005',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const reqA = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const reqB = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Steel',
      sourceStation: 'NDLS',
      destinationStation: 'HWH',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const runA = await OptimizationRun.create({
      inputsHash: 'real-tx-compete-A',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: contestedWagon._id, assignedRequestId: reqA._id }],
    });

    const runB = await OptimizationRun.create({
      inputsHash: 'real-tx-compete-B',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: contestedWagon._id, assignedRequestId: reqB._id }],
    });

    const resA = createMockRes();
    const resB = createMockRes();

    // Apply Run A
    await applyAllocationRun(
      { params: { runId: runA._id.toString() }, user: { _id: new mongoose.Types.ObjectId(), role: 'operator' }, headers: {} } as any,
      resA as any,
      () => {}
    );

    // Apply Run B (competing for same wagon)
    await applyAllocationRun(
      { params: { runId: runB._id.toString() }, user: { _id: new mongoose.Types.ObjectId(), role: 'operator' }, headers: {} } as any,
      resB as any,
      () => {}
    );

    if (resA.statusCode !== 200) throw new Error(`Run A failed: ${resA.statusCode}`);
    if (resB.statusCode !== 409) throw new Error(`Run B should be rejected with 409, got ${resB.statusCode}`);

    // Direct Database State Assertions:
    const reloadedWagon = await Wagon.findById(contestedWagon._id);
    const reloadedReqA = await FreightRequest.findById(reqA._id);
    const reloadedReqB = await FreightRequest.findById(reqB._id);
    const reloadedRunB = await OptimizationRun.findById(runB._id);

    if (reloadedWagon?.status !== 'assigned') throw new Error('Contested wagon should be assigned');
    if (!reloadedReqA?.assignedWagons?.some(id => id.toString() === contestedWagon._id.toString())) {
      throw new Error('ReqA was not assigned wagon');
    }
    if (reloadedReqB?.assignedWagons && reloadedReqB.assignedWagons.length > 0) {
      throw new Error('ReqB was incorrectly assigned wagon despite conflict');
    }
    if (reloadedRunB?.status !== 'pending') {
      throw new Error(`Run B should remain pending, found: ${reloadedRunB?.status}`);
    }

    console.log('  PASS: Run A successfully reserved wagon; competing Run B aborted with 409. Zero double-allocation.');
    passedTests++;
  }

  // ── TEST 6: Unavailable wagon causes abort with zero partial writes ─────────
  console.log('\n[TEST 6] Unavailable wagon causes abort with zero partial writes');
  {
    const busyWagon = await Wagon.create({
      wagonNumber: 'WAG-REAL-006-MAINT',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'maintenance', // NOT available
    });

    const request = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-hash-6',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: busyWagon._id, assignedRequestId: request._id }],
    });

    const res = createMockRes();
    await applyAllocationRun(
      { params: { runId: run._id.toString() }, user: { _id: new mongoose.Types.ObjectId(), role: 'operator' }, headers: {} } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 409) throw new Error(`Expected 409, got ${res.statusCode}`);

    // Direct Database State Assertions:
    const reloadedWagon = await Wagon.findById(busyWagon._id);
    const reloadedReq = await FreightRequest.findById(request._id);
    const reloadedRun = await OptimizationRun.findById(run._id);

    if (reloadedWagon?.status !== 'maintenance') throw new Error('Wagon status mutated!');
    if (reloadedReq?.assignedWagons && reloadedReq.assignedWagons.length > 0) throw new Error('Request was mutated!');
    if (reloadedRun?.status !== 'pending') throw new Error('Run was mutated!');

    console.log('  PASS: Unavailable wagon rejected with 409. All documents unchanged.');
    passedTests++;
  }

  // ── TEST 7: Ineligible freight request causes abort with zero partial writes
  console.log('\n[TEST 7] Ineligible freight request causes abort with zero partial writes');
  {
    const wagon = await Wagon.create({
      wagonNumber: 'WAG-REAL-007',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const deliveredRequest = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Grain',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'delivered', // INELIGIBLE (not pending)
    });

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-hash-7',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: wagon._id, assignedRequestId: deliveredRequest._id }],
    });

    const res = createMockRes();
    await applyAllocationRun(
      { params: { runId: run._id.toString() }, user: { _id: new mongoose.Types.ObjectId(), role: 'operator' }, headers: {} } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 409) throw new Error(`Expected 409, got ${res.statusCode}`);

    // Direct Database State Assertions:
    const reloadedWagon = await Wagon.findById(wagon._id);
    const reloadedReq = await FreightRequest.findById(deliveredRequest._id);
    const reloadedRun = await OptimizationRun.findById(run._id);

    if (reloadedWagon?.status !== 'available') throw new Error('Wagon status mutated!');
    if (reloadedReq?.status !== 'delivered') throw new Error('Request status mutated!');
    if (reloadedRun?.status !== 'pending') throw new Error('Run was mutated!');

    console.log('  PASS: Ineligible request rejected with 409. All documents unchanged.');
    passedTests++;
  }

  // ── TEST 8: Multi-wagon allocation to a single freight request succeeds atomically ──
  console.log('\n[TEST 8] Multi-wagon allocation to a single freight request succeeds atomically');
  {
    const wagonA = await Wagon.create({
      wagonNumber: 'WAG-MULTI-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const wagonB = await Wagon.create({
      wagonNumber: 'WAG-MULTI-002',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const multiReq = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 116,
      status: 'pending',
    });

    const run = await OptimizationRun.create({
      inputsHash: 'real-tx-multi-wagon-hash',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 30,
      moves: [
        {
          wagonId: wagonA._id,
          wagonNumber: wagonA.wagonNumber,
          fromStation: 'NDLS',
          toStation: 'CNB',
          assignedRequestId: multiReq._id,
          commodity: 'Coal',
        },
        {
          wagonId: wagonB._id,
          wagonNumber: wagonB.wagonNumber,
          fromStation: 'NDLS',
          toStation: 'CNB',
          assignedRequestId: multiReq._id,
          commodity: 'Coal',
        },
      ],
    });

    const res = createMockRes();
    await applyAllocationRun(
      {
        params: { runId: run._id.toString() },
        user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
        headers: { 'x-correlation-id': 'real-tx-multi-corr' },
        originalUrl: `/api/optimization/apply/${run._id}`,
        method: 'POST',
      } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 8 Failed: Expected HTTP 200, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    }

    const reloadedWagonA = await Wagon.findById(wagonA._id);
    const reloadedWagonB = await Wagon.findById(wagonB._id);
    const reloadedMultiReq = await FreightRequest.findById(multiReq._id);

    if (reloadedWagonA?.status !== 'assigned') throw new Error('Wagon A was not marked assigned');
    if (reloadedWagonB?.status !== 'assigned') throw new Error('Wagon B was not marked assigned');
    if (reloadedMultiReq?.status !== 'approved') throw new Error('Multi-wagon request was not approved');
    if (reloadedMultiReq?.assignedWagons?.length !== 2) {
      throw new Error(`Expected 2 assigned wagons, got ${reloadedMultiReq?.assignedWagons?.length}`);
    }

    console.log('  PASS: Multi-wagon allocation successfully assigned both wagons and approved the request.');
    passedTests++;
  }

  // ── TEST 9: Rejection of request with eligible assigned wagon releases wagon to available atomically ──
  console.log('\n[TEST 9] Rejection of request with eligible assigned wagon releases wagon to available atomically');
  {
    const wagon9 = await Wagon.create({
      wagonNumber: 'WAG-REJ-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'assigned',
    });

    const request9 = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
      assignedWagons: [wagon9._id],
    });

    const res = createMockRes();
    await rejectFreight(
      {
        params: { id: request9._id.toString() },
        user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator', email: 'op@railways.gov.in' },
        body: { operatorNotes: 'Rejected due to route congestion' },
        headers: { 'x-correlation-id': 'rej-test-corr-9' },
        originalUrl: `/api/freight/${request9._id}/reject`,
        method: 'PUT',
      } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 9 Failed: Expected HTTP 200, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    }

    const reloadedWagon = await Wagon.findById(wagon9._id);
    const reloadedRequest = await FreightRequest.findById(request9._id);
    const auditRecord = await AuditLog.findOne({ resourceId: request9._id.toString(), action: 'REJECT' });

    if (reloadedWagon?.status !== 'available') throw new Error(`Wagon status was not released: ${reloadedWagon?.status}`);
    if (reloadedRequest?.status !== 'rejected') throw new Error(`Request was not rejected: ${reloadedRequest?.status}`);
    if (reloadedRequest?.assignedWagons && reloadedRequest.assignedWagons.length > 0) {
      throw new Error('Assigned wagons were not cleared on rejected request');
    }
    if (!auditRecord) throw new Error('Audit log for rejection was not committed');

    console.log('  PASS: Rejection released eligible wagon to available and committed REJECT audit record.');
    passedTests++;
  }

  // ── TEST 10: Rejection does NOT release a wagon in maintenance ─────────────
  console.log('\n[TEST 10] Rejection does NOT release a wagon in maintenance');
  {
    const wagon10 = await Wagon.create({
      wagonNumber: 'WAG-REJ-MAINT-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'maintenance',
    });

    const request10 = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
      assignedWagons: [wagon10._id],
    });

    const res = createMockRes();
    await rejectFreight(
      {
        params: { id: request10._id.toString() },
        user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator' },
        body: {},
        headers: {},
        originalUrl: `/api/freight/${request10._id}/reject`,
        method: 'PUT',
      } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 10 Failed: Expected HTTP 200, got ${res.statusCode}`);
    }

    const reloadedWagon = await Wagon.findById(wagon10._id);
    const reloadedRequest = await FreightRequest.findById(request10._id);

    if (reloadedWagon?.status !== 'maintenance') {
      throw new Error(`CRITICAL: Maintenance wagon was incorrectly set to ${reloadedWagon?.status}`);
    }
    if (reloadedRequest?.status !== 'rejected') throw new Error('Request was not marked rejected');

    console.log('  PASS: Wagon in maintenance was preserved as maintenance (never flipped to available).');
    passedTests++;
  }

  // ── TEST 11: Rejection does NOT release a wagon in transit ──────────────────
  console.log('\n[TEST 11] Rejection does NOT release a wagon in transit');
  {
    const wagon11 = await Wagon.create({
      wagonNumber: 'WAG-REJ-TRANSIT-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'in-transit',
    });

    const request11 = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
      assignedWagons: [wagon11._id],
    });

    const res = createMockRes();
    await rejectFreight(
      {
        params: { id: request11._id.toString() },
        user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator' },
        body: {},
        headers: {},
        originalUrl: `/api/freight/${request11._id}/reject`,
        method: 'PUT',
      } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 11 Failed: Expected HTTP 200, got ${res.statusCode}`);
    }

    const reloadedWagon = await Wagon.findById(wagon11._id);
    const reloadedRequest = await FreightRequest.findById(request11._id);

    if (reloadedWagon?.status !== 'in-transit') {
      throw new Error(`CRITICAL: In-transit wagon was incorrectly set to ${reloadedWagon?.status}`);
    }
    if (reloadedRequest?.status !== 'rejected') throw new Error('Request was not marked rejected');

    console.log('  PASS: Wagon in transit was preserved as in-transit (never flipped to available).');
    passedTests++;
  }

  // ── TEST 12: Rejection does NOT release a wagon referenced by another active request ──
  console.log('\n[TEST 12] Rejection does NOT release a wagon referenced by another active request');
  {
    const wagon12 = await Wagon.create({
      wagonNumber: 'WAG-REJ-SHARED-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'assigned',
    });

    const activeReq = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Steel',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'approved',
      assignedWagons: [wagon12._id],
    });

    const pendingReq = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
      assignedWagons: [wagon12._id],
    });

    const res = createMockRes();
    await rejectFreight(
      {
        params: { id: pendingReq._id.toString() },
        user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator' },
        body: {},
        headers: {},
        originalUrl: `/api/freight/${pendingReq._id}/reject`,
        method: 'PUT',
      } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 12 Failed: Expected HTTP 200, got ${res.statusCode}`);
    }

    const reloadedWagon = await Wagon.findById(wagon12._id);
    const reloadedPending = await FreightRequest.findById(pendingReq._id);
    const reloadedActive = await FreightRequest.findById(activeReq._id);

    if (reloadedWagon?.status !== 'assigned') {
      throw new Error(`CRITICAL: Shared wagon was released while another request is active! Status: ${reloadedWagon?.status}`);
    }
    if (reloadedPending?.status !== 'rejected') throw new Error('Pending request was not rejected');
    if (reloadedActive?.status !== 'approved') throw new Error('Active request was mutated');

    console.log('  PASS: Shared wagon was safely preserved as assigned for the active request.');
    passedTests++;
  }

  // ── TEST 13: Failure during rejection (AuditLog storage error) rolls back all participating writes ──
  console.log('\n[TEST 13] Failure during rejection (AuditLog failure) rolls back all participating writes');
  {
    const wagon13 = await Wagon.create({
      wagonNumber: 'WAG-REJ-RB-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'assigned',
    });

    const request13 = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
      assignedWagons: [wagon13._id],
    });

    const origCreate = AuditLog.create;
    AuditLog.create = (async () => {
      throw new Error('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_ON_REJECT');
    }) as any;

    const res = createMockRes();
    try {
      await rejectFreight(
        {
          params: { id: request13._id.toString() },
          user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator' },
          body: {},
          headers: {},
          originalUrl: `/api/freight/${request13._id}/reject`,
          method: 'PUT',
        } as any,
        res as any,
        () => {}
      );
    } finally {
      AuditLog.create = origCreate;
    }

    const reloadedWagon = await Wagon.findById(wagon13._id);
    const reloadedRequest = await FreightRequest.findById(request13._id);

    if (reloadedWagon?.status !== 'assigned') {
      throw new Error(`ROLLBACK FAILED on reject audit error: Wagon status is ${reloadedWagon?.status}`);
    }
    if (reloadedRequest?.status !== 'pending') {
      throw new Error(`ROLLBACK FAILED on reject audit error: Request status is ${reloadedRequest?.status}`);
    }
    if (!reloadedRequest?.assignedWagons?.some(id => id.toString() === wagon13._id.toString())) {
      throw new Error('ROLLBACK FAILED on reject audit error: Assigned wagons were cleared');
    }

    console.log('  PASS: Failure during rejection aborted transaction. All document updates completely rolled back.');
    passedTests++;
  }

  // ── TEST 14: Post-commit WebSocket emission error in applyAllocationRun does NOT roll back or fail transaction ──
  console.log('\n[TEST 14] Post-commit WebSocket emission error in applyAllocationRun does NOT roll back or report failure');
  {
    const wagon14 = await Wagon.create({
      wagonNumber: 'WAG-WS-FAIL-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const request14 = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const run14 = await OptimizationRun.create({
      inputsHash: 'real-tx-ws-fail-hash',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [
        {
          wagonId: wagon14._id,
          wagonNumber: wagon14.wagonNumber,
          fromStation: 'NDLS',
          toStation: 'CNB',
          assignedRequestId: request14._id,
          commodity: 'Coal',
        },
      ],
    });

    const origEmit = socketServer.emitFreightStatusChange;
    (socketServer as any).emitFreightStatusChange = () => {
      throw new Error('SIMULATED_POST_COMMIT_WEBSOCKET_BROADCAST_FAILURE');
    };

    const res = createMockRes();
    try {
      await applyAllocationRun(
        {
          params: { runId: run14._id.toString() },
          user: { _id: new mongoose.Types.ObjectId(), role: 'operator' },
          headers: {},
          originalUrl: `/api/optimization/apply/${run14._id}`,
          method: 'POST',
        } as any,
        res as any,
        () => {}
      );
    } finally {
      (socketServer as any).emitFreightStatusChange = origEmit;
    }

    if (res.statusCode !== 200 || !res.body?.success) {
      throw new Error(`Test 14 Failed: Expected HTTP 200 despite post-commit WS error, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    }

    const reloadedWagon = await Wagon.findById(wagon14._id);
    const reloadedRequest = await FreightRequest.findById(request14._id);
    const reloadedRun = await OptimizationRun.findById(run14._id);

    if (reloadedWagon?.status !== 'assigned') throw new Error('Wagon was not committed as assigned');
    if (reloadedRequest?.status !== 'approved') throw new Error('Request was not committed as approved');
    if (reloadedRun?.status !== 'applied') throw new Error('Run was not committed as applied');

    console.log('  PASS: Post-commit WebSocket failure was safely isolated. Transaction remained committed with HTTP 200.');
    passedTests++;
  }

  // ── TEST 15: bookFreight AuditLog failure aborts transaction ─────────────────
  console.log('\n[TEST 15] bookFreight: AuditLog creation failure aborts transaction with zero freight requests');
  {
    const origAuditCreate = AuditLog.create;
    (AuditLog as any).create = async () => {
      throw new Error('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_BOOK_FREIGHT');
    };

    const res = createMockRes();
    let caughtErr: any = null;

    try {
      await bookFreight(
        {
          body: {
            commodityType: 'Coal',
            sourceStation: 'NDLS',
            destinationStation: 'CNB',
            quantity: 500,
            preferredDate: new Date(Date.now() + 86400000).toISOString().split('T')[0],
          },
          user: { id: new mongoose.Types.ObjectId().toString(), role: 'industry', email: 'shipper@example.com' },
          headers: { 'x-correlation-id': 'corr-tx-book' },
          ip: '127.0.0.1',
          originalUrl: '/api/freight/book',
          method: 'POST',
        } as any,
        res as any,
        (err: any) => { caughtErr = err; }
      );
    } finally {
      AuditLog.create = origAuditCreate;
    }

    if (!caughtErr || !caughtErr.message.includes('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_BOOK_FREIGHT')) {
      throw new Error(`Test 15 Failed: Expected simulated audit error, got: ${caughtErr?.message}`);
    }

    const requests = await FreightRequest.find({ sourceStation: 'NDLS', destinationStation: 'CNB', quantity: 500 });
    if (requests.length > 0) {
      throw new Error(`Test 15 Failed: FreightRequest was persisted despite AuditLog failure`);
    }

    console.log('  PASS: AuditLog failure aborted transaction. FreightRequest creation completely rolled back.');
    passedTests++;
  }

  // ── TEST 16: createWagon AuditLog failure aborts transaction ──────────────────
  console.log('\n[TEST 16] createWagon: AuditLog creation failure aborts transaction with zero wagons');
  {
    const origAuditCreate = AuditLog.create;
    (AuditLog as any).create = async () => {
      throw new Error('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_CREATE_WAGON');
    };

    const res = createMockRes();
    let caughtErr: any = null;

    try {
      await createWagon(
        {
          body: {
            wagonNumber: 'WAG-TX-ROLLBACK-001',
            wagonType: 'BOXN',
            capacity: 60,
            currentLocation: 'HWH',
          },
          user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator', email: 'op@railways.gov.in' },
          headers: { 'x-correlation-id': 'corr-tx-wagon' },
          ip: '127.0.0.1',
          originalUrl: '/api/wagons',
          method: 'POST',
        } as any,
        res as any,
        (err: any) => { caughtErr = err; }
      );
    } finally {
      AuditLog.create = origAuditCreate;
    }

    if (!caughtErr || !caughtErr.message.includes('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_CREATE_WAGON')) {
      throw new Error(`Test 16 Failed: Expected simulated audit error, got: ${caughtErr?.message}`);
    }

    const wagon = await Wagon.findOne({ wagonNumber: 'WAG-TX-ROLLBACK-001' });
    if (wagon) {
      throw new Error('Test 16 Failed: Wagon was persisted despite AuditLog failure');
    }

    console.log('  PASS: AuditLog failure aborted transaction. Wagon creation completely rolled back.');
    passedTests++;
  }

  // ── TEST 17: updateWagonLocation AuditLog failure aborts transaction ───────────
  console.log('\n[TEST 17] updateWagonLocation: AuditLog creation failure aborts transaction, wagon location unchanged');
  {
    const testWagon = await Wagon.create({
      wagonNumber: 'WAG-TX-LOC-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'MGS',
      currentStation: 'MGS',
      status: 'available',
      locationHistory: [],
    });

    const origAuditCreate = AuditLog.create;
    (AuditLog as any).create = async () => {
      throw new Error('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_UPDATE_LOCATION');
    };

    const res = createMockRes();
    let caughtErr: any = null;

    try {
      await updateWagonLocation(
        {
          params: { id: testWagon._id.toString() },
          body: { location: 'DDU', status: 'in-transit' },
          user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator', email: 'op@railways.gov.in' },
          headers: { 'x-correlation-id': 'corr-tx-loc' },
          ip: '127.0.0.1',
          originalUrl: `/api/wagons/${testWagon._id}/location`,
          method: 'PUT',
        } as any,
        res as any,
        (err: any) => { caughtErr = err; }
      );
    } finally {
      AuditLog.create = origAuditCreate;
    }

    if (!caughtErr || !caughtErr.message.includes('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_UPDATE_LOCATION')) {
      throw new Error(`Test 17 Failed: Expected simulated audit error, got: ${caughtErr?.message}`);
    }

    const reloaded = await Wagon.findById(testWagon._id);
    if (reloaded?.currentLocation !== 'MGS' || reloaded?.status !== 'available') {
      throw new Error(`Test 17 Failed: Wagon was mutated despite AuditLog failure: location=${reloaded?.currentLocation}, status=${reloaded?.status}`);
    }
    if (reloaded.locationHistory && reloaded.locationHistory.length > 0) {
      throw new Error(`Test 17 Failed: Wagon locationHistory was modified despite AuditLog failure`);
    }

    console.log('  PASS: AuditLog failure aborted transaction. Wagon location and history completely rolled back.');
    passedTests++;
  }

  // ── TEST 18: createRake AuditLog failure aborts transaction ────────────────────
  console.log('\n[TEST 18] createRake: AuditLog creation failure aborts transaction with zero rakes');
  {
    const origAuditCreate = AuditLog.create;
    (AuditLog as any).create = async () => {
      throw new Error('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_CREATE_RAKE');
    };

    const res = createMockRes();
    let caughtErr: any = null;

    try {
      await createRake(
        {
          body: {
            rakeNumber: 'RAKE-TX-ROLLBACK-001',
            status: 'active',
          },
          user: { id: new mongoose.Types.ObjectId().toString(), role: 'operator', email: 'op@railways.gov.in' },
          headers: { 'x-correlation-id': 'corr-tx-rake' },
          ip: '127.0.0.1',
          originalUrl: '/api/rakes',
          method: 'POST',
        } as any,
        res as any,
        (err: any) => { caughtErr = err; }
      );
    } finally {
      AuditLog.create = origAuditCreate;
    }

    if (!caughtErr || !caughtErr.message.includes('SIMULATED_AUDIT_LOG_STORAGE_FAILURE_IN_CREATE_RAKE')) {
      throw new Error(`Test 18 Failed: Expected simulated audit error, got: ${caughtErr?.message}`);
    }

    const rake = await Rake.findOne({ rakeNumber: 'RAKE-TX-ROLLBACK-001' });
    if (rake) {
      throw new Error('Test 18 Failed: Rake was persisted despite AuditLog failure');
    }

    console.log('  PASS: AuditLog failure aborted transaction. Rake creation completely rolled back.');
    passedTests++;
  }

  // ── TEST 20: validateTransactionTopology succeeds on live MongoDB Replica Set ─────
  console.log('\n[TEST 20] validateTransactionTopology capability probe succeeds on live MongoDB Replica Set');
  {
    await validateTransactionTopology();
    console.log('  PASS: validateTransactionTopology resolved cleanly on genuine Replica Set.');
    passedTests++;
  }

  // Disconnect from Replica Set
  await mongoose.disconnect();
  await replSet.stop();

  // ── TEST 19: Unsupported transaction topology fails safely with HTTP 500 ─────
  console.log('\n[TEST 19] Unsupported transaction topology fails safely with HTTP 500 and no partial writes');
  {
    const standaloneServer = await MongoMemoryServer.create();
    const standaloneUri = standaloneServer.getUri();
    await mongoose.connect(standaloneUri);

    const wagon = await Wagon.create({
      wagonNumber: 'WAG-STANDALONE-001',
      wagonType: 'BOXN',
      capacity: 58,
      currentLocation: 'NDLS',
      status: 'available',
    });

    const request = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      preferredDate: new Date(),
      quantity: 58,
      status: 'pending',
    });

    const run = await OptimizationRun.create({
      inputsHash: 'standalone-topology-hash',
      status: 'pending',
      solverStatus: 'OPTIMAL',
      durationMs: 20,
      moves: [{ wagonId: wagon._id, assignedRequestId: request._id }],
    });

    const res = createMockRes();
    await applyAllocationRun(
      { params: { runId: run._id.toString() }, user: { _id: new mongoose.Types.ObjectId(), role: 'operator' }, headers: {} } as any,
      res as any,
      () => {}
    );

    if (res.statusCode !== 500) {
      throw new Error(`Expected HTTP 500 on standalone MongoDB, got ${res.statusCode}`);
    }
    if (!res.body?.message?.includes('Database configuration does not support multi-document transactions')) {
      throw new Error(`Unexpected message: ${res.body?.message}`);
    }

    // Direct Database State Assertions: Zero partial writes!
    const reloadedWagon = await Wagon.findById(wagon._id);
    const reloadedRequest = await FreightRequest.findById(request._id);
    const reloadedRun = await OptimizationRun.findById(run._id);

    if (reloadedWagon?.status !== 'available') throw new Error('Wagon was mutated on standalone topology failure');
    if (reloadedRequest?.assignedWagons && reloadedRequest.assignedWagons.length > 0) {
      throw new Error('Request was mutated on standalone topology failure');
    }
    if (reloadedRun?.status !== 'pending') throw new Error('Run was mutated on standalone topology failure');

    console.log('  PASS: Standalone topology failed fast with HTTP 500. Zero database mutations occurred.');
    passedTests++;

    // ── TEST 21: validateTransactionTopology fails fast with UnsupportedTopologyError on standalone ─────
    console.log('\n[TEST 21] validateTransactionTopology capability probe fails fast with UnsupportedTopologyError on standalone');
    {
      let caughtErr: any = null;
      try {
        await validateTransactionTopology();
      } catch (err: any) {
        caughtErr = err;
      }
      if (!caughtErr || !(caughtErr instanceof UnsupportedTopologyError)) {
        throw new Error(`Expected UnsupportedTopologyError on standalone, got: ${caughtErr}`);
      }
      if (!caughtErr.message.includes('FATAL: MongoDB deployment topology does not support multi-document ACID transactions')) {
        throw new Error(`Unexpected error message: ${caughtErr.message}`);
      }
      console.log('  PASS: validateTransactionTopology rejected cleanly with UnsupportedTopologyError on standalone.');
      passedTests++;
    }

    await mongoose.disconnect();
    await standaloneServer.stop();
  }

  console.log('\n===============================================================');
  console.log(`REAL TRANSACTION AUDIT RESULT: ${passedTests}/${totalTests} TESTS PASSED`);
  console.log('GENUINE MONGODB REPLICA SET MULTI-DOCUMENT TRANSACTIONS VERIFIED');
  console.log('===============================================================');
}

runRealTransactionAudit()
  .then(() => {
    process.exit(0);
  })
  .catch(err => {
    console.error('\n*** AUDIT FAILED ***\n', err);
    process.exit(1);
  });
