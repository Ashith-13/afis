import fs from 'fs';
import os from 'os';
import path from 'path';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import JobRun from '../models/JobRun';
import { ingestNetworkTopology, ingestOsmSnapshot, validateNetworkSnapshot } from '../../scripts/ingest-network';

beforeEach(async () => {
  await Station.deleteMany({});
  await RailEdge.deleteMany({});
  await JobRun.deleteMany({});
});

describe('Railway Network Ingestion & Graph Safety', () => {
  test('ingests verified stations with GeoJSON coordinates', async () => {
    const { stationsIngested } = await ingestNetworkTopology();
    expect(stationsIngested).toBeGreaterThanOrEqual(20);

    const mumbai = await Station.findOne({ code: 'BCT' });
    expect(mumbai).not.toBeNull();
    expect(mumbai?.name).toBe('Mumbai');
    expect(mumbai?.location.type).toBe('Point');
    expect(mumbai?.location.coordinates).toEqual([72.8777, 19.076]);

    const delhi = await Station.findOne({ code: 'NDLS' });
    expect(delhi).not.toBeNull();
    expect(delhi?.location.coordinates).toEqual([77.209, 28.6139]);
  });

  test('creates bidirectional edges strictly along verified railway corridors', async () => {
    const { edgesIngested } = await ingestNetworkTopology();
    expect(edgesIngested).toBeGreaterThan(0);

    // Mumbai <-> Surat configured corridor. hubs.json declares its distances "osm-derived" but the
    // claim cannot be checked from the file, so the stored distance is "estimated".
    const mumbaiToSurat = await RailEdge.findOne({ from: 'Mumbai', to: 'Surat' });
    expect(mumbaiToSurat).not.toBeNull();
    expect(mumbaiToSurat?.distanceKm).toBe(263);
    expect(mumbaiToSurat?.distanceSource).toBe('estimated');

    const suratToMumbai = await RailEdge.findOne({ from: 'Surat', to: 'Mumbai' });
    expect(suratToMumbai).not.toBeNull();
    expect(suratToMumbai?.distanceKm).toBe(263);
    expect(suratToMumbai?.distanceSource).toBe('estimated');
  });

  test('does NOT invent arbitrary edges between non-adjacent stations', async () => {
    await ingestNetworkTopology();

    // Mumbai and Howrah (Kolkata) are ~1968 km apart across multiple intermediate junctions
    // They must NOT have a direct single edge in the railway track graph
    const mumbaiToHowrah = await RailEdge.findOne({ from: 'Mumbai', to: 'Howrah' });
    expect(mumbaiToHowrah).toBeNull();

    const delhiToChennai = await RailEdge.findOne({ from: 'Delhi', to: 'Chennai' });
    expect(delhiToChennai).toBeNull();
  });

  test('records job completion accurately in JobRun collection', async () => {
    await ingestNetworkTopology();

    const job = await JobRun.findOne({ jobName: 'network-topology-ingest' });
    expect(job).not.toBeNull();
    expect(job?.status).toBe('success');
    expect(job?.metadata?.stationsIngested).toBeGreaterThanOrEqual(20);
    expect(job?.metadata?.edgesIngested).toBeGreaterThan(0);
  });

  test('labels hubs.json records as configuration, not verified OSM data', async () => {
    await ingestNetworkTopology();
    expect((await Station.findOne({ code: 'BCT' }))?.dataSource).toBe('hubs-json');
    const edge = await RailEdge.findOne({ from: 'Mumbai', to: 'Surat' }).lean();
    expect(edge?.provenance).toEqual(expect.objectContaining({
      source: 'hubs-json', verifiable: false, operationalRouteVerified: false, declaredDistanceKm: 263, declaredDistanceSource: 'osm-derived',
    }));
  });
});

describe('OpenStreetMap network snapshot ingestion', () => {
  const ATTRIBUTION = '© OpenStreetMap contributors. Data available under the Open Database Licence (ODbL 1.0): https://www.openstreetmap.org/copyright';
  const snapshot = () => ({
    schemaVersion: 1,
    source: { file: 'india-261025.osm.pbf', dataTimestamp: '2026-10-25T21:21:21Z', attribution: ATTRIBUTION, license: 'ODbL-1.0' },
    caveat: 'Mapped railway infrastructure from OpenStreetMap, not a verified operational route.',
    stations: [
      { code: 'BCT', name: 'Mumbai', osmStation: { osmType: 'node', osmId: 245_000_001, name: 'Mumbai Central', codes: ['MMCT'], coordinates: [72.8195, 18.9690], matchedBy: 'name', distanceFromHubKm: 12.4 }, snap: { trackNodeId: 1, distanceKm: 0.05 } },
      { code: 'ST', name: 'Surat', osmStation: { osmType: 'way', osmId: 26_753_079, name: 'Surat', codes: ['ST'], coordinates: [72.8406, 21.2050], matchedBy: 'station-code', distanceFromHubKm: 2.1 }, snap: { trackNodeId: 2, distanceKm: 0.02 } },
      { code: 'NDLS', name: 'Delhi', error: 'no OSM railway station within range' },
    ],
    edges: [{
      from: 'Mumbai', to: 'Surat', distanceKm: 262.8, hubsJsonDistanceKm: 263, deviationPct: -0.1, flagged: false,
      gaugeKm: { broad: 262.8, unknown: 0 }, osmWays: 41,
      geometry: { type: 'LineString', coordinates: [[72.8195, 18.969], [72.83, 20.1], [72.8406, 21.205]] },
    }],
    unreachable: [{ from: 'Delhi', to: 'Agra', reason: 'hub not mapped to the OSM track network' }],
    validation: { railWays: 2 },
  });
  const write = (doc: unknown) => {
    const file = path.join(os.tmpdir(), `afis-snapshot-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify(doc));
    return file;
  };

  test('loads mapped stations and edges in both directions with geometry, timestamp and attribution', async () => {
    const r = await ingestOsmSnapshot(write(snapshot()));
    expect(r).toEqual(expect.objectContaining({ stationsIngested: 3, stationsFromOsm: 2, edgesIngested: 2, unreachableCorridors: 1, dataTimestamp: '2026-10-25T21:21:21.000Z' }));

    const mumbai = (await Station.findOne({ code: 'BCT' }).lean())!;
    expect(mumbai.dataSource).toBe('openstreetmap');
    expect(mumbai.location.coordinates).toEqual([72.8195, 18.969]);
    expect(mumbai.osm).toEqual(expect.objectContaining({ osmType: 'node', osmId: 245_000_001, matchedBy: 'name', attribution: ATTRIBUTION }));
    expect((await Station.findOne({ code: 'ST' }).lean())!.osm).toEqual(expect.objectContaining({ osmType: 'way', osmId: 26_753_079 }));
    // An unmatched hub keeps its configured location and says so.
    const delhi = (await Station.findOne({ code: 'NDLS' }).lean())!;
    expect(delhi.dataSource).toBe('hubs-json');
    expect(delhi.osm).toBeUndefined();

    const forward = (await RailEdge.findOne({ from: 'Mumbai', to: 'Surat' }).lean())!;
    const reverse = (await RailEdge.findOne({ from: 'Surat', to: 'Mumbai' }).lean())!;
    expect(forward).toEqual(expect.objectContaining({ distanceKm: 262.8, distanceSource: 'osm-derived' }));
    expect(forward.provenance).toEqual(expect.objectContaining({
      source: 'openstreetmap', attribution: ATTRIBUTION, license: 'ODbL-1.0', verifiable: true, operationalRouteVerified: false, declaredDistanceKm: 263,
    }));
    expect(forward.geometry!.coordinates[0]).toEqual([72.8195, 18.969]);
    expect(reverse.geometry!.coordinates[0]).toEqual([72.8406, 21.205]);
    // Unreachable corridors are reported, never created.
    expect(await RailEdge.findOne({ from: 'Delhi', to: 'Agra' })).toBeNull();
    const job = (await JobRun.findOne({ 'metadata.source': 'openstreetmap' }).lean())!;
    expect(job.status).toBe('success');
    expect(job.metadata!.unreachable).toEqual([expect.objectContaining({ from: 'Delhi', to: 'Agra' })]);
  });

  test('is idempotent and never deletes or overwrites unrelated edges', async () => {
    await RailEdge.create({ from: 'Pune', to: 'Nagpur', distanceKm: 900, distanceSource: 'estimated' });
    const file = write(snapshot());
    await ingestOsmSnapshot(file);
    await ingestOsmSnapshot(file);
    expect(await RailEdge.countDocuments({ from: 'MUMBAI', to: 'SURAT' })).toBe(1);
    expect(await Station.countDocuments({ code: 'BCT' })).toBe(1);
    expect((await RailEdge.findOne({ from: 'Pune', to: 'Nagpur' }).lean())!.distanceKm).toBe(900);
  });

  test('a hub no longer matched in a newer snapshot drops the earlier OSM station', async () => {
    await ingestOsmSnapshot(write(snapshot()));
    const newer = snapshot() as any;
    newer.stations[0] = { code: 'BCT', name: 'Mumbai', error: 'no OSM railway station within range' };
    await ingestOsmSnapshot(write(newer));
    const mumbai = (await Station.findOne({ code: 'BCT' }).lean())!;
    expect(mumbai.dataSource).toBe('hubs-json');
    expect(mumbai.osm).toBeUndefined();
    expect(mumbai.location.coordinates).toEqual([72.8777, 19.076]);
  });

  test('keeps a former station code and the match method, and rejects an unknown method', async () => {
    const doc = snapshot() as any;
    Object.assign(doc.stations[0].osmStation, { matchedBy: 'former-station-code', codes: ['MMCT'], formerCodes: ['BCT'] });
    await ingestOsmSnapshot(write(doc));
    expect((await Station.findOne({ code: 'BCT' }).lean())!.osm).toEqual(expect.objectContaining({ matchedBy: 'former-station-code', formerCodes: ['BCT'] }));
    doc.stations[0].osmStation.matchedBy = 'guess';
    expect(validateNetworkSnapshot(doc)).toContain('Station BCT: unknown match method guess.');
  });

  test('rejects an invalid snapshot as a whole and writes nothing', async () => {
    const bad = snapshot() as any;
    bad.source.attribution = 'unknown';
    bad.stations[0].osmStation.coordinates = [10, 10];
    bad.edges.push({ ...bad.edges[0], from: 'Surat', to: 'Mumbai' }); // same corridor reversed
    bad.edges.push({ from: 'Mumbai', to: 'Atlantis', distanceKm: -5, geometry: { type: 'LineString', coordinates: [[72.8, 19]] } });
    const errors = validateNetworkSnapshot(bad);
    expect(errors).toEqual(expect.arrayContaining([
      'source.attribution must credit OpenStreetMap contributors.',
      'Station BCT: OSM coordinates outside the valid area.',
      'Edge Surat → Mumbai: duplicate corridor.',
      'Edge Mumbai → Atlantis: unknown hub.',
      'Edge Mumbai → Atlantis: invalid distance -5.',
      'Edge Mumbai → Atlantis: geometry must be a LineString of at least 2 valid coordinates.',
    ]));
    await expect(ingestOsmSnapshot(write(bad))).rejects.toThrow(/Network snapshot rejected/);
    expect(await Station.countDocuments()).toBe(0);
    expect(await RailEdge.countDocuments()).toBe(0);
    expect(await JobRun.countDocuments()).toBe(0);
    expect(validateNetworkSnapshot({ ...snapshot(), schemaVersion: 2 })).toContain('Unsupported schemaVersion 2; expected 1.');
  });
});
