/**
 * One network for planning and OR-Tools: with rail edges stored, the planning assessment uses the
 * same distances as the solver's matrix (railGraph.shortestDistances); without, it uses the
 * hubs.json corridors and says so. OR-Tools rows built on another network are labelled.
 */
jest.unmock('../models/User');

import mongoose from 'mongoose';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import RailEdge from '../models/RailEdge';
import OptimizationRun from '../models/OptimizationRun';
import { getBookingPlan } from '../services/bookingPlanService';
import { getDemandAllocation } from '../services/allocationService';
import { buildNetwork, hubsNetwork, loadPlanningNetwork } from '../services/planningNetwork';
import { shortestDistances } from '../services/railGraph';
import { PLANNING_SPEED_KMPH } from '../services/operatorQueueService';
import { ingestNetworkTopology } from '../../scripts/ingest-network';

const NOW = new Date('2026-11-02T06:00:00.000Z');
const DAY = 86_400_000;
const ATTRIBUTION = '© OpenStreetMap contributors. Data available under the Open Database Licence (ODbL 1.0): https://www.openstreetmap.org/copyright';
const OSM = { source: 'openstreetmap', dataTimestamp: new Date('2026-10-25T21:21:21Z'), attribution: ATTRIBUTION, license: 'ODbL-1.0', verifiable: true, operationalRouteVerified: false };
// Mapped distances that differ from hubs.json (Mumbai–Pune 192, Mumbai–Surat 263 there).
const MAPPED: [string, string, number][] = [['MUMBAI', 'PUNE', 181.3], ['MUMBAI', 'SURAT', 262.8], ['PUNE', 'SURAT', 400]];
let seq = 0;

async function storeMapped() {
  await RailEdge.insertMany(MAPPED.flatMap(([a, b, km]) => [
    { from: a, to: b, distanceKm: km, distanceSource: 'osm-derived', provenance: OSM },
    { from: b, to: a, distanceKm: km, distanceSource: 'osm-derived', provenance: OSM },
  ]));
}

async function mumbaiToSurat() {
  const wagon = (currentLocation: string) => ({ wagonNumber: `TNET${String(++seq).padStart(5, '0')}`, wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation });
  await Wagon.insertMany([wagon('Mumbai'), wagon('Mumbai'), wagon('Mumbai'), wagon('Pune'), wagon('Pune')]);
  return FreightRequest.create({
    userId: new mongoose.Types.ObjectId(), commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'ST',
    quantity: 300, preferredDate: new Date(NOW.getTime() + 3 * DAY), priority: 'Medium', status: 'pending',
  });
}

describe('planning network', () => {
  it('plans on the stored rail edges with the same distances as the OR-Tools matrix, and names the source', async () => {
    await storeMapped();
    const b = await mumbaiToSurat();
    const plan: any = await getBookingPlan(String(b._id), NOW);

    const stored = (await RailEdge.find().lean()).map((e) => ({ from: e.from, to: e.to, distanceKm: e.distanceKm, distanceSource: e.distanceSource }));
    const solver = shortestDistances(stored, ['Pune', 'Mumbai']).distance;
    expect(solver.Pune.Mumbai).toBe(181.3);

    const boxn = plan.options.find((o: any) => o.wagonType === 'BOXN');
    const fromPune = boxn.wagons.filter((w: any) => w.emptyAt === 'Pune');
    expect(fromPune.map((w: any) => w.positioningKm)).toEqual([solver.Pune.Mumbai, solver.Pune.Mumbai]);
    expect(boxn.positioningKm).toBe(362.6);
    expect(plan.delivery.distanceKm).toBe(solver.Mumbai.Surat);
    expect(plan.routes.map((r: any) => [r.distanceKm, r.extraKmVsShortest])).toEqual([[262.8, 0], [581.3, 318.5]]);

    expect(plan.network).toEqual(expect.objectContaining({
      source: 'openstreetmap', storedEdges: true, corridors: 3, attribution: ATTRIBUTION, dataTimestamp: '2026-10-25T21:21:21.000Z',
    }));
    expect(plan.assumptions[0]).toBe(`Movement times use a planning speed of ${PLANNING_SPEED_KMPH} km/h on mapped OpenStreetMap railway track (data as of 2026-10-25); this is an assumption, not a timetable.`);
    expect(plan.assumptions[1]).toMatch(/not a verified operational route/);
    expect(plan.assumptions.join(' ')).not.toMatch(/hubs\.json corridors/);
  });

  it('falls back to the hubs.json corridors when no rail edges are stored, and says so', async () => {
    const b = await mumbaiToSurat();
    const plan: any = await getBookingPlan(String(b._id), NOW);
    expect(plan.network).toEqual(expect.objectContaining({ source: 'hubs-json', storedEdges: false, corridors: 33, attribution: null }));
    expect(plan.assumptions[0]).toBe(`Movement times use a planning speed of ${PLANNING_SPEED_KMPH} km/h on the AFIS network graph (hubs.json corridors); this is an assumption, not a timetable.`);
    expect(plan.delivery.distanceKm).toBe(263);
    expect(plan.options.find((o: any) => o.wagonType === 'BOXN').positioningKm).toBe(2 * 192);
  });

  it('recognises edges ingested from hubs.json as the same distances as the hubs.json fallback', async () => {
    await ingestNetworkTopology();
    const { summary } = await loadPlanningNetwork();
    expect(summary).toEqual(expect.objectContaining({ source: 'hubs-json', storedEdges: true, corridors: 33 }));
    expect(summary.fingerprint).toBe(hubsNetwork().summary.fingerprint);
  });

  it('labels a network of mixed or unrecorded sources as such', () => {
    const mixed = buildNetwork([
      { from: 'MUMBAI', to: 'PUNE', distanceKm: 181.3, provenance: OSM },
      { from: 'PUNE', to: 'SURAT', distanceKm: 400, provenance: null },
    ], true).summary;
    expect(mixed.source).toBe('mixed');
    expect(mixed.label).toMatch(/mixed sources: 1 OpenStreetMap, 1 source not recorded/);
    expect(buildNetwork([{ from: 'MUMBAI', to: 'PUNE', distanceKm: 190 }], true).summary.source).toBe('unrecorded');
  });

  it('flags an OR-Tools row whose distances came from another network, or from an unrecorded one', async () => {
    await storeMapped();
    const b = await mumbaiToSurat();
    const wagons = await Wagon.find({ currentLocation: 'Pune' }).lean();
    const moves = wagons.map((w) => ({ wagonId: String(w._id), wagonNumber: w.wagonNumber, fromStation: 'Pune', toStation: 'Mumbai', assignedRequestId: String(b._id), emptyKm: 192, provenance: 'estimated' }));
    const run = (network?: unknown) => OptimizationRun.create({ inputsHash: `h${++seq}`, status: 'pending', solverStatus: 'OPTIMAL', moves, network });
    const orTools = async () => (await getDemandAllocation(String(b._id), NOW))!.alternatives.find((a: any) => a.source === 'or-tools');

    await run();
    expect((await orTools()).tradeOffs).toContain('Network used by this run was not recorded; its empty km may differ from the planning assessment');

    await OptimizationRun.deleteMany({});
    await run(hubsNetwork().summary);
    const differs = await orTools();
    expect(differs.tradeOffs.join(' ')).toMatch(/network stored at run time \(the AFIS network graph \(hubs\.json corridors\)\); planning now uses mapped OpenStreetMap railway track/);
    expect(differs.network).toEqual(expect.objectContaining({ source: 'hubs-json' }));

    await OptimizationRun.deleteMany({});
    await run((await loadPlanningNetwork()).summary);
    expect((await orTools()).tradeOffs.join(' ')).not.toMatch(/network/i);
  });

  it('says when the solver picked a wagon the planning assessment excludes for maintenance', async () => {
    await storeMapped();
    const b = await mumbaiToSurat();
    const [due] = await Wagon.find({ currentLocation: 'Pune' }).lean();
    await Wagon.updateOne({ _id: due._id }, { nextMaintenanceDue: new Date(NOW.getTime() + DAY) }); // before the trip ends
    const move = { wagonId: String(due._id), wagonNumber: due.wagonNumber, fromStation: 'Pune', toStation: 'Mumbai', assignedRequestId: String(b._id), emptyKm: 181.3, provenance: 'osm-derived' };
    await OptimizationRun.create({ inputsHash: `h${++seq}`, status: 'pending', solverStatus: 'OPTIMAL', moves: [move], network: (await loadPlanningNetwork()).summary });
    const a = (await getDemandAllocation(String(b._id), NOW))!;
    const planned = a.alternatives.find((x: any) => x.id === 'type:BOXN');
    expect(planned.wagons.map((w: any) => w.wagonId)).not.toContain(String(due._id));
    const orTools = a.alternatives.find((x: any) => x.source === 'or-tools');
    expect(orTools.tradeOffs).toContain('1 wagon(s) due for maintenance before the estimated arrival; the solver does not check maintenance dates (the planning assessment excludes them)');
    expect(orTools.wagons[0].evidence).toMatch(/distance from OSM-derived rail edges; maintenance due before the trip ends$/);
    expect(orTools.emptyKm).toBe(181.3);
  });
});
