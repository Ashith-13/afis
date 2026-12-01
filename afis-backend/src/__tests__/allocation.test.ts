/**
 * Wagon allocation workspace: overview metrics against persisted records, wagon filters and
 * eligibility, operator-only access, alternatives per compatible wagon type, the proposal
 * lifecycle (draft, modify, reject with reason, approve with coverage and revision checks),
 * follow-up tasks, and the OR-Tools run scoped to one demand.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import OptimizationRun from '../models/OptimizationRun';
import OperationalTask from '../models/OperationalTask';
import AuditLog from '../models/AuditLog';
import operationsRoutes from '../routes/operationsRoutes';
import optimizationRoutes from '../routes/optimizationRoutes';
import { fitnessOf, eligibilityOf } from '../services/allocationService';
import { testUtils } from './setup';

const app = express();
app.use(express.json());
app.use('/api/operations', operationsRoutes);
app.use('/api/optimization', optimizationRoutes);

const DAY = 86_400_000;
let seq = 0;

async function person(role: 'industry' | 'operator') {
  seq += 1;
  const user = await User.create({ name: `User ${seq}`, email: `alloc${seq}@test.test`, password: 'Password123!', role, isActive: true, isEmailVerified: true });
  return `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email: user.email, role })}`;
}
const wagon = (fields: Record<string, unknown> = {}) => ({
  wagonNumber: `ALC${String(++seq).padStart(6, '0')}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: 'Mumbai',
  nextMaintenanceDue: new Date(Date.now() + 60 * DAY), ...fields,
});
const booking = (fields: Record<string, unknown> = {}) => FreightRequest.create({
  userId: new mongoose.Types.ObjectId(), bookingRef: `AFIS-261101-ALC${String(++seq).padStart(4, '0')}`,
  commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 300,
  preferredDate: new Date(Date.now() + 2 * DAY), requiredDeliveryDate: new Date(Date.now() + 10 * DAY), priority: 'High', status: 'pending', ...fields,
});

describe('eligibility rules', () => {
  const now = new Date('2026-11-01T00:00:00Z');
  it('derives fitness from the recorded maintenance date and never assumes fit', () => {
    expect(fitnessOf(undefined, now)).toBe('unknown');
    expect(fitnessOf(new Date('2026-10-30'), now)).toBe('overdue');
    expect(fitnessOf(new Date('2026-11-04'), now)).toBe('due-soon');
    expect(fitnessOf(new Date('2026-12-30'), now)).toBe('fit');
  });
  it('lists every reason a wagon cannot be allocated', () => {
    expect(eligibilityOf({ status: 'available', currentLocation: 'Mumbai', capacity: 60 }, now)).toEqual({ eligible: true, reasons: [] });
    expect(eligibilityOf({ status: 'assigned', currentLocation: 'Atlantis', capacity: 0, nextMaintenanceDue: new Date('2026-10-01'), assignedRake: 'r1' }, now).reasons)
      .toEqual(['status assigned', 'marshalled in a rake', 'location not on the AFIS network graph', 'maintenance overdue', 'no valid capacity recorded']);
  });
});

describe('allocation overview, wagons and insights', () => {
  it('counts exactly what is recorded', async () => {
    const op = await person('operator');
    await Wagon.insertMany([
      wagon(), wagon(), wagon({ currentLocation: 'Pune' }),                       // 3 eligible
      wagon({ nextMaintenanceDue: new Date(Date.now() - DAY) }),                   // available, overdue: not eligible
      wagon({ currentLocation: 'Atlantis' }),                                      // available, off network: not eligible
      wagon({ status: 'maintenance' }), wagon({ status: 'maintenance' }),          // 2 under inspection
      wagon({ status: 'assigned' }), wagon({ status: 'in-transit' }),              // 2 committed
    ]);
    await booking();                                                               // 300 t open
    await booking({ status: 'awaiting-resources', quantity: 120 });                // 120 t open
    await booking({ status: 'approved', quantity: 80 });                           // approved without wagons: open
    await booking({ status: 'approved', quantity: 999, assignedWagons: [new mongoose.Types.ObjectId()] }); // has wagons: not open
    await booking({ status: 'rejected', quantity: 999 });                          // closed
    await booking({ commodityType: 'Container', quantity: 10, unit: 'containers' }); // open, not in tonnes

    const res = await request(app).get('/api/operations/allocation/overview').set('Authorization', op).expect(200);
    const m = res.body.data.metrics;
    expect(m.totalEmptyWagons.value).toBe(5);
    expect(m.eligibleForAllocation.value).toBe(3);
    expect(m.underInspection.value).toBe(2);
    expect(m.committedOrUnavailable.value).toBe(2);
    expect(m.openDemands.value).toBe(4);
    expect(m.tonnesAwaitingAllocation).toEqual(expect.objectContaining({ value: 500, excludedNonTonneDemands: 1 }));
  });

  it('filters wagons by type, commodity, zone, station, status and fitness', async () => {
    const op = await person('operator');
    await Wagon.insertMany([
      wagon(), wagon({ wagonType: 'BCNA' }), wagon({ currentLocation: 'Delhi' }), wagon({ status: 'maintenance' }),
      wagon({ nextMaintenanceDue: undefined }), wagon({ nextMaintenanceDue: new Date(Date.now() - DAY) }),
    ]);
    const get = async (q: string) => (await request(app).get(`/api/operations/allocation/wagons?${q}`).set('Authorization', op).expect(200)).body.data;

    expect((await get('type=BCNA')).total).toBe(1);
    const cement = await get('commodity=Cement');
    expect(cement.compatibleTypes).toEqual(['BCNA', 'BCN', 'boxcar']);
    expect(cement.wagons.map((w: any) => w.wagonType)).toEqual(['BCNA']);
    expect((await get('zone=NR')).wagons.map((w: any) => w.station)).toEqual(['Delhi']);
    expect((await get('station=Mumbai')).total).toBe(5);
    const eligible = await get('status=eligible');
    expect(eligible.wagons.every((w: any) => w.eligible)).toBe(true);
    expect(eligible.total).toBe(4); // excludes maintenance and overdue
    expect((await get('fitness=unknown')).total).toBe(1);
    const overdue = (await get('fitness=overdue')).wagons[0];
    expect(overdue).toEqual(expect.objectContaining({ eligible: false, ineligibleReasons: ['maintenance overdue'], zone: 'WR' }));
    const all = await get('');
    // Every wagon in exactly one status group (the map colours); "other" = recorded available but not eligible.
    expect(all.byStation.find((s: any) => s.station === 'Mumbai')).toEqual(expect.objectContaining({
      total: 5, eligible: 3, maintenance: 1, committed: 0, other: 1, onNetwork: true, lastRecordedAt: expect.any(String),
    }));
    expect(all.recordedPositionsNote).toMatch(/not live tracking/);

    await request(app).get('/api/operations/allocation/wagons?status=parked').set('Authorization', op).expect(400);
    await request(app).get('/api/operations/allocation/wagons?fitness=great').set('Authorization', op).expect(400);
    await request(app).get('/api/operations/allocation/wagons?type=XYZ').set('Authorization', op).expect(400);
  });

  it('is for operators only', async () => {
    const customer = await person('industry');
    const b = await booking();
    for (const path of ['/api/operations/allocation/overview', '/api/operations/allocation/wagons', '/api/operations/allocation/map-layers', '/api/operations/allocation/insights', `/api/operations/allocation/demands/${b._id}`, '/api/operations/tasks']) {
      await request(app).get(path).set('Authorization', customer).expect(403);
    }
    await request(app).post(`/api/operations/allocation/demands/${b._id}/proposal`).set('Authorization', customer).send({ alternativeId: 'type:BOXN' }).expect(403);
    await request(app).post('/api/operations/tasks').set('Authorization', customer).send({ type: 'missing-data', title: 'Not allowed' }).expect(403);
    await request(app).get('/api/operations/allocation/overview').expect(401);
  });

  it('turns records into actionable insights without inventing savings', async () => {
    const op = await person('operator');
    await Wagon.insertMany([
      wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }),
      wagon({ status: 'maintenance' }),
    ]);
    const short = await booking();
    const res = await request(app).get('/api/operations/allocation/insights').set('Authorization', op).expect(200);
    const byKind = (k: string) => res.body.data.insights.filter((i: any) => i.kind === k);
    expect(byKind('constraint').map((i: any) => i.id)).toEqual(expect.arrayContaining(['constraint:no-network', 'constraint:durations']));
    expect(byKind('inspection')[0]).toEqual(expect.objectContaining({ title: '1 wagons in maintenance or inspection', task: expect.objectContaining({ type: 'fitness-verification' }) }));
    const positioning = byKind('positioning')[0];
    expect(positioning.title).toBe(`${short.bookingRef} is 5 BOXN short at Mumbai`);
    expect(positioning.detail).toMatch(/5 at Pune, \d+ km away on the AFIS network graph/);
    expect(positioning.links).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'demand', bookingId: String(short._id) })]));
    // No OR-Tools run exists, so no empty-movement saving is claimed.
    expect(byKind('empty-movement')).toHaveLength(0);
  });
});

describe('demand allocation and proposals', () => {
  async function world() {
    const op = await person('operator');
    // BOXN: 2 at Mumbai + 3 at Pune; BOBR: 5 far away at Delhi.
    await Wagon.insertMany([
      wagon(), wagon(), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }), wagon({ currentLocation: 'Pune' }),
      ...Array.from({ length: 5 }, () => wagon({ wagonType: 'BOBR', currentLocation: 'Delhi' })),
    ]);
    const b = await booking();
    return { op, b };
  }

  it('offers one alternative per compatible wagon type with its own wagons, empty km and readiness', async () => {
    const { op, b } = await world();
    const res = await request(app).get(`/api/operations/allocation/demands/${b._id}`).set('Authorization', op).expect(200);
    const d = res.body.data;
    expect(d.booking).toEqual(expect.objectContaining({ bookingRef: b.bookingRef, allocatable: true }));
    const boxn = d.alternatives.find((a: any) => a.id === 'type:BOXN');
    const bobr = d.alternatives.find((a: any) => a.id === 'type:BOBR');
    expect(boxn).toEqual(expect.objectContaining({ recommended: true, wagonsRequired: 5, wagonsFound: 5, unmetWagons: 0 }));
    expect(boxn.positioningOrigins.map((o: any) => [o.station, o.wagons])).toEqual([['Mumbai', 2], ['Pune', 3]]);
    expect(bobr.emptyKm).toBeGreaterThan(boxn.emptyKm);
    // No formation/loading durations configured: dates are lower bounds, never a precise promise.
    expect(boxn.timeline.estimateComplete).toBe(false);
    expect(boxn.timeline.estimatedDispatch).toBeNull();
    expect(d.workflow.map((s: any) => s.step)).toEqual(['AI recommendation', 'Operator review', 'Approve & reserve', 'Rake preparation', 'Dispatch', 'Tracking & updates']);
    expect(JSON.stringify(d)).not.toMatch(/confidence|probability"/i);
  });

  it('runs draft → modify → approve with revision and coverage checks, and records everything', async () => {
    const { op, b } = await world();
    const base = `/api/operations/allocation`;
    const draft = await request(app).post(`${base}/demands/${b._id}/proposal`).set('Authorization', op).send({ alternativeId: 'type:BOXN', note: 'BOXN from Mumbai and Pune' }).expect(200);
    const p = draft.body.data.proposal;
    expect(p).toEqual(expect.objectContaining({ scope: 'demand', status: 'draft', revision: 1, wagonType: 'BOXN', solverEngine: 'RULE_BASED' }));
    expect(p.moves).toHaveLength(5);
    // A second save must quote the revision it is replacing.
    await request(app).post(`${base}/demands/${b._id}/proposal`).set('Authorization', op).send({ alternativeId: 'type:BOXN' }).expect(409);

    const ids = p.moves.map((m: any) => String(m.wagonId));
    const fewer = await request(app).put(`${base}/proposals/${p._id}`).set('Authorization', op).send({ wagonIds: ids.slice(0, 4), revision: 1, reason: 'One Pune wagon held back' }).expect(200);
    expect(fewer.body.data.proposal.revision).toBe(2);
    expect(fewer.body.data.proposal.history.at(-1)).toEqual(expect.objectContaining({ action: 'modify', reason: 'One Pune wagon held back', details: expect.objectContaining({ removed: [p.moves[4].wagonNumber] }) }));
    // Mixing types or incompatible stock is refused.
    const bobrId = String((await Wagon.findOne({ wagonType: 'BOBR' }))!._id);
    await request(app).put(`${base}/proposals/${p._id}`).set('Authorization', op).send({ wagonIds: [...ids.slice(0, 4), bobrId], revision: 2 }).expect(400);

    // 4 of 5 wagons do not cover the demand.
    const short = await request(app).post(`${base}/proposals/${p._id}/approve`).set('Authorization', op).send({ revision: 2 }).expect(409);
    expect(short.body.message).toMatch(/4 of the 5 BOXN wagons needed/);
    await request(app).put(`${base}/proposals/${p._id}`).set('Authorization', op).send({ wagonIds: ids, revision: 2 }).expect(200);
    await request(app).post(`${base}/proposals/${p._id}/approve`).set('Authorization', op).send({ revision: 2 }).expect(409); // stale revision
    // One wagon has no recorded maintenance date: its fitness is unknown, so it gets a verification task.
    await Wagon.updateOne({ _id: ids[0] }, { $unset: { nextMaintenanceDue: 1 } });

    const ok = await request(app).post(`${base}/proposals/${p._id}/approve`).set('Authorization', op).send({ revision: 3, note: 'Rake confirmed with yard' }).expect(200);
    expect(ok.body.message).toMatch(/reserved in AFIS records\. Positioning, rake formation, loading and dispatch are not confirmed/);
    const freight = (await FreightRequest.findById(b._id).lean())!;
    expect(freight.status).toBe('approved');
    expect(freight.assignedWagons.map(String).sort()).toEqual([...ids].sort());
    expect(freight.decisions.at(-1)).toEqual(expect.objectContaining({ action: 'approve', details: expect.objectContaining({ allocationProposalId: String(p._id) }) }));
    expect(await Wagon.countDocuments({ _id: { $in: ids }, status: 'assigned' })).toBe(5);
    const run = (await OptimizationRun.findById(p._id).lean())!;
    expect(run.status).toBe('applied');
    expect(run.history!.map((h) => h.action)).toEqual(['create-draft', 'modify', 'modify', 'approve']);
    const tasks = await OperationalTask.find({ freightRequestId: b._id }).lean();
    expect(tasks.map((t) => t.type).sort()).toEqual(['fitness-verification', 'positioning-follow-up', 'rake-preparation', 'yard-coordination']);
    expect(tasks.find((t) => t.type === 'positioning-follow-up')).toEqual(expect.objectContaining({ station: 'Pune', status: 'open' }));
    expect(tasks.find((t) => t.type === 'fitness-verification')!.wagonNumbers).toEqual([p.moves[0].wagonNumber]);
    // Nothing is recorded as positioned, formed, loaded or dispatched.
    expect(freight.trackingEvents.map((e: any) => e.event)).not.toEqual(expect.arrayContaining([expect.stringMatching(/dispatched|loaded|formed|positioned/i)]));
    expect(await AuditLog.countDocuments({ resource: 'AllocationProposal', resourceId: String(p._id), action: 'APPROVE' })).toBe(1);

    await request(app).post(`${base}/proposals/${p._id}/approve`).set('Authorization', op).send({ revision: 4 }).expect(409); // already applied
    await request(app).post(`${base}/demands/${b._id}/proposal`).set('Authorization', op).send({ alternativeId: 'type:BOXN' }).expect(409); // no longer allocatable
  });

  it('refuses to reserve wagons that are not recorded as available', async () => {
    const { op, b } = await world();
    const draft = await request(app).post(`/api/operations/allocation/demands/${b._id}/proposal`).set('Authorization', op).send({ alternativeId: 'type:BOXN' }).expect(200);
    const p = draft.body.data.proposal;
    await Wagon.updateOne({ _id: p.moves[0].wagonId }, { $set: { status: 'assigned' } });
    // Modify re-reads the records, so the proposal now shows the wagon as not available.
    const ids = p.moves.map((m: any) => String(m.wagonId));
    await request(app).put(`/api/operations/allocation/proposals/${p._id}`).set('Authorization', op).send({ wagonIds: ids, revision: 1 }).expect(200);
    const res = await request(app).post(`/api/operations/allocation/proposals/${p._id}/approve`).set('Authorization', op).send({ revision: 2 }).expect(409);
    expect(res.body.message).toMatch(new RegExp(`not recorded as available and cannot be reserved: ${p.moves[0].wagonNumber}`));
    expect((await FreightRequest.findById(b._id).lean())!.status).toBe('pending');
  });

  it('rejects a proposal only with a reason and keeps the request open', async () => {
    const { op, b } = await world();
    const draft = await request(app).post(`/api/operations/allocation/demands/${b._id}/proposal`).set('Authorization', op).send({ alternativeId: 'type:BOBR' }).expect(200);
    const p = draft.body.data.proposal;
    await request(app).post(`/api/operations/allocation/proposals/${p._id}/reject`).set('Authorization', op).send({ reason: 'no', revision: 1 }).expect(400);
    const rej = await request(app).post(`/api/operations/allocation/proposals/${p._id}/reject`).set('Authorization', op).send({ reason: 'BOBR from Delhi is too far', revision: 1 }).expect(200);
    expect(rej.body.data.proposal).toEqual(expect.objectContaining({ status: 'rejected', rejectionReason: 'BOBR from Delhi is too far' }));
    expect((await FreightRequest.findById(b._id).lean())!.status).toBe('pending');
    // A new proposal can follow the rejected one.
    await request(app).post(`/api/operations/allocation/demands/${b._id}/proposal`).set('Authorization', op).send({ alternativeId: 'type:BOXN' }).expect(200);
    expect(await AuditLog.countDocuments({ resource: 'AllocationProposal', action: 'REJECT' })).toBe(1);
  });
});

describe('operational tasks', () => {
  it('creates, de-duplicates and moves tasks through their states with a history', async () => {
    const op = await person('operator');
    await request(app).post('/api/operations/tasks').set('Authorization', op).send({ type: 'yard-work', title: 'Something' }).expect(400);
    await request(app).post('/api/operations/tasks').set('Authorization', op).send({ type: 'missing-data', title: 'x' }).expect(400);
    const body = { type: 'missing-data', title: 'Record wagon update times', dueAt: new Date(Date.now() - DAY).toISOString(), dedupeKey: 'insight:wagon-timestamps' };
    const first = await request(app).post('/api/operations/tasks').set('Authorization', op).send(body).expect(201);
    const again = await request(app).post('/api/operations/tasks').set('Authorization', op).send(body).expect(200);
    expect(again.body.data).toEqual(expect.objectContaining({ created: false }));
    const id = first.body.data.task._id;

    const overdue = await request(app).get('/api/operations/tasks?overdue=true').set('Authorization', op).expect(200);
    expect(overdue.body.data.tasks).toEqual([expect.objectContaining({ _id: id, overdue: true })]);

    await request(app).put(`/api/operations/tasks/${id}/status`).set('Authorization', op).send({ status: 'in-progress', revision: 5 }).expect(409);
    await request(app).put(`/api/operations/tasks/${id}/status`).set('Authorization', op).send({ status: 'in-progress', revision: 0 }).expect(200);
    await request(app).put(`/api/operations/tasks/${id}/status`).set('Authorization', op).send({ status: 'cancelled', revision: 1 }).expect(400); // note required
    const done = await request(app).put(`/api/operations/tasks/${id}/status`).set('Authorization', op).send({ status: 'done', revision: 1, note: 'Re-imported with timestamps' }).expect(200);
    expect(done.body.data.task.history.map((h: any) => [h.action, h.toStatus])).toEqual([['create', 'open'], ['status', 'in-progress'], ['status', 'done']]);
    await request(app).put(`/api/operations/tasks/${id}/status`).set('Authorization', op).send({ status: 'open', revision: 2 }).expect(409); // final
    expect(await AuditLog.countDocuments({ resource: 'OperationalTask', resourceId: id })).toBe(3);
  });
});

describe('OR-Tools run scoped to one demand', () => {
  it('validates requestIds and only considers the named requests', async () => {
    const op = await person('operator');
    await Wagon.insertMany([wagon(), wagon()]);
    const a = await booking();
    await booking();
    await request(app).post('/api/optimization/allocate').set('Authorization', op).send({ requestIds: ['nope'] }).expect(400);
    await request(app).post('/api/optimization/allocate').set('Authorization', op).send({ requestIds: [] }).expect(400);
    // No rail edges recorded: the run stops with NO_NETWORK for exactly the named request.
    const res = await request(app).post('/api/optimization/allocate').set('Authorization', op).send({ requestIds: [String(a._id)] }).expect(200);
    expect(res.body.data.solverStatus).toBe('NO_NETWORK');
    expect(res.body.data.unassignedRequests).toEqual([String(a._id)]);
  });
});
