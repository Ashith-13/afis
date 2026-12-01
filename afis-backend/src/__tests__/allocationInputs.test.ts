/**
 * What the OR-Tools allocation run is fed, and what it may claim:
 * shortest-path distances (not only adjacent pairs), one station naming scheme, the booking's
 * own priority, unsupported wagon types excluded and reported, no invented yard capacity,
 * no mislabelled objective value, and only OPTIMAL/FEASIBLE runs can ever be applied.
 */
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import OptimizationRun from '../models/OptimizationRun';
import optimizationRoutes from '../routes/optimizationRoutes';
import { mlClient } from '../services/mlClient';
import { shortestDistances, stationKey } from '../services/railGraph';
import { testUtils } from './setup';

jest.mock('../services/mlClient');
const mocked = mlClient as jest.Mocked<typeof mlClient>;

const app = express();
app.use(express.json());
app.use('/api/optimization', optimizationRoutes);
const auth = `Bearer ${testUtils.generateAccessToken({ id: '507f1f77bcf86cd799439011', email: 'ops@afis.test', role: 'operator' })}`;

const solverResult = (solverStatus: string, moves: any[] = []) => ({
  solverStatus,
  optimizedKPIs: { emptyKm: 0, loadedKm: 0, utilizationRate: 0, fulfilledTonnes: 0, unmetTonnes: 100, durationMs: 5 },
  baselineKPIs: { emptyKm: 0, loadedKm: 0, utilizationRate: 0, fulfilledTonnes: 0, unmetTonnes: 100, durationMs: 1 },
  improvementVsBaselinePct: 0,
  moves,
  unassignedRequests: [],
  distanceProvenanceSummary: 'estimated',
  constraintChecks: {},
});

async function seedNetwork() {
  await RailEdge.create([
    { from: 'BCT', to: 'ST', distanceKm: 263, distanceSource: 'osm-derived' },
    { from: 'ST', to: 'ADI', distanceKm: 265, distanceSource: 'estimated' },
  ]);
  await Station.create([
    { code: 'BCT', name: 'Mumbai', yardCapacity: 120, location: { type: 'Point', coordinates: [72.87, 19.07] } },
    { code: 'ADI', name: 'Ahmedabad', location: { type: 'Point', coordinates: [72.57, 23.02] } }, // capacity not recorded
  ]);
}

describe('railGraph', () => {
  it('names stations one way and finds multi-hop shortest paths with honest provenance', () => {
    expect(stationKey('BCT')).toBe('Mumbai');
    expect(stationKey('BOMBAY')).toBe('Mumbai');
    expect(stationKey('Mumbai')).toBe('Mumbai');
    expect(stationKey('cnb')).toBe('CNB'); // off-hub stations keep the RailEdge (upper-case) form

    const { distance, provenance } = shortestDistances(
      [
        { from: 'BCT', to: 'ST', distanceKm: 263, distanceSource: 'osm-derived' },
        { from: 'ST', to: 'ADI', distanceKm: 265, distanceSource: 'estimated' },
        { from: 'BCT', to: 'ADI', distanceKm: 900, distanceSource: 'osm-derived' }, // longer direct edge
      ],
      ['Mumbai']
    );
    expect(distance.Mumbai.Ahmedabad).toBe(528);
    expect(provenance.Mumbai.Ahmedabad).toBe('estimated');
    expect(provenance.Mumbai.Surat).toBe('osm-derived');
  });
});

describe('POST /api/optimization/allocate inputs', () => {
  beforeEach(async () => {
    await Promise.all([Wagon.deleteMany({}), FreightRequest.deleteMany({}), Station.deleteMany({}), RailEdge.deleteMany({}), OptimizationRun.deleteMany({})]);
    jest.clearAllMocks();
  });

  it('sends connected distances, consistent station names, real priorities and recorded yard limits only', async () => {
    await seedNetwork();
    await Wagon.create([
      { wagonNumber: 'BOXN-A1', wagonType: 'BOXN', capacity: 58, status: 'available', currentLocation: 'Mumbai' },
      { wagonNumber: 'BOXN-A2', wagonType: 'BOXN', capacity: 58, status: 'available', currentLocation: 'ADI' },
      { wagonNumber: 'BCN-A3', wagonType: 'BCN', capacity: 58, status: 'available', currentLocation: 'Mumbai' }, // not in the model
      { wagonNumber: 'BOXN-A4', wagonType: 'BOXN', capacity: 58, status: 'in-transit', currentLocation: 'Mumbai' }, // occupies the yard
    ]);
    await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(), commodityType: 'Coal', sourceStation: 'Ahmedabad', destinationStation: 'BCT',
      quantity: 100, preferredDate: new Date(), status: 'pending', priority: 'High',
    });
    // Containers need BFKN/flatcar under AFIS rules; the model has neither, so this request is left out
    // (the solver's own table would have put it on BFNSM, which the apply step then rejects).
    await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(), commodityType: 'Containers', sourceStation: 'Mumbai', destinationStation: 'ADI',
      quantity: 40, preferredDate: new Date(), status: 'pending',
    });
    mocked.allocate.mockResolvedValueOnce(solverResult('OPTIMAL') as any);

    const res = await request(app).post('/api/optimization/allocate').set('Authorization', auth).expect(200);
    const payload = mocked.allocate.mock.calls[0][0] as any;

    expect(payload.wagons.map((w: any) => [w.wagon_number, w.current_station]).sort()).toEqual([['BOXN-A1', 'Mumbai'], ['BOXN-A2', 'Ahmedabad']]);
    expect(payload.demands).toHaveLength(1);
    expect(payload.demands[0]).toEqual(expect.objectContaining({
      source_station: 'Ahmedabad', destination_station: 'Mumbai', priority: 'high', allowed_wagon_types: ['BOXN', 'BOBR'],
    }));
    // Mumbai and Ahmedabad are not adjacent: the old adjacency-only matrix left them unconnected.
    expect(payload.distanceMatrix.Mumbai.Ahmedabad).toBe(528);
    expect(payload.distanceMatrix.Ahmedabad.Mumbai).toBe(528);
    expect(payload.distanceProvenance.Mumbai.Ahmedabad).toBe('estimated');
    // Only the recorded capacity is sent (no default of 50 for Ahmedabad); inventory counts every wagon there.
    expect(payload.stationCapacities).toEqual([{ station: 'Mumbai', yard_capacity: 120, current_inventory: 3 }]);

    expect(res.body.data.inputs).toEqual(expect.objectContaining({
      wagonsConsidered: 2, wagonsExcludedUnsupportedType: { BCN: 1 }, demandsConsidered: 1,
      demandsExcludedNoModelledWagonType: { Containers: 1 },
      wagonsTruncated: false, demandsTruncated: false, stationsWithoutRailEdges: [], stationsWithoutYardCapacity: ['Ahmedabad'],
    }));
    expect(res.body.data.objectiveValue).toBeNull();
  });

  it('reports a solver stop without a solution as NOT_SOLVED, proposes nothing and cannot be applied', async () => {
    await seedNetwork();
    const wagon = await Wagon.create({ wagonNumber: 'BOXN-B1', wagonType: 'BOXN', capacity: 58, status: 'available', currentLocation: 'Mumbai' });
    const demand = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(), commodityType: 'Coal', sourceStation: 'Mumbai', destinationStation: 'ADI',
      quantity: 58, preferredDate: new Date(), status: 'pending',
    });
    mocked.allocate.mockResolvedValueOnce(solverResult('NOT_SOLVED') as any);

    const res = await request(app).post('/api/optimization/allocate').set('Authorization', auth).expect(200);
    expect(res.body.data.solverStatus).toBe('NOT_SOLVED');
    expect(res.body.data.requiresOperatorApproval).toBe(false);
    expect(res.body.data.optimalityStatement).toMatch(/stopped without a solution/);
    expect(res.body.message).toMatch(/stopped without a solution/);

    // Even a NOT_SOLVED run that somehow carries moves is refused.
    const run = await OptimizationRun.create({
      inputsHash: 'not-solved', status: 'pending', solverStatus: 'NOT_SOLVED',
      moves: [{ wagonId: wagon._id, assignedRequestId: demand._id }],
    });
    const apply = await request(app).post(`/api/optimization/apply/${run._id}`).set('Authorization', auth);
    expect(apply.status).toBe(400);
    expect((await Wagon.findById(wagon._id))!.status).toBe('available');
  });

  it('does not run the solver, or claim anything, when no rail network is recorded', async () => {
    await Wagon.create({ wagonNumber: 'BOXN-C1', wagonType: 'BOXN', capacity: 58, status: 'available', currentLocation: 'Mumbai' });
    await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(), commodityType: 'Coal', sourceStation: 'Mumbai', destinationStation: 'Delhi',
      quantity: 58, preferredDate: new Date(), status: 'pending',
    });
    const res = await request(app).post('/api/optimization/allocate').set('Authorization', auth).expect(200);
    expect(res.body.data.solverStatus).toBe('NO_NETWORK');
    expect(res.body.data.requiresOperatorApproval).toBe(false);
    expect(res.body.message).toMatch(/ingest:network/);
    expect(mocked.allocate).not.toHaveBeenCalled();
  });

  it('never treats a run without a recorded solver status as optimal', async () => {
    const run = await OptimizationRun.create({
      inputsHash: 'legacy', status: 'pending',
      moves: [{ wagonId: new mongoose.Types.ObjectId(), assignedRequestId: new mongoose.Types.ObjectId() }],
    });
    expect(run.solverStatus).toBe('UNKNOWN');
    const apply = await request(app).post(`/api/optimization/apply/${run._id}`).set('Authorization', auth);
    expect(apply.status).toBe(400);
    expect(apply.body.message).toMatch(/solver status "UNKNOWN"/);
  });
});
