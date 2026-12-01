/**
 * Wagon map geography: stations are placed only at located OpenStreetMap stations (this database's
 * records, else the repository snapshot); a configured city point is never used; anything else is
 * reported as unmapped. Track comes from stored OSM edges, else the snapshot.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import { getStationGeography, readNetworkSnapshot, SNAPSHOT_FILE } from '../services/stationGeographyService';

const repoSnapshot = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
const snapStation = (code: string) => repoSnapshot.stations.find((s: any) => s.code === code);
const write = (doc: unknown) => {
  const file = path.join(os.tmpdir(), `afis-geo-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify(doc));
  return file;
};
const missing = path.join(os.tmpdir(), 'afis-no-such-snapshot.json');

describe('station geography for the wagon map', () => {
  it('places every hub at its located OSM station from the repository snapshot when this database has none', async () => {
    const geo = await getStationGeography();
    expect(geo.stations).toHaveLength(23);
    expect(geo.stations.every((s) => s.source === 'osm-snapshot' && s.coordinates)).toBe(true);
    const mumbai = geo.stations.find((s) => s.code === 'BCT')!;
    expect(mumbai.coordinates).toEqual(snapStation('BCT').osmStation.coordinates);
    expect(mumbai.coordinates).not.toEqual([72.8777, 19.076]); // never the configured city point
    expect(mumbai.osm).toEqual(expect.objectContaining({ type: 'node', id: snapStation('BCT').osmStation.osmId, matchedBy: 'former-station-code' }));
    expect(geo.corridors).toHaveLength(33);
    expect(geo.corridors[0].coordinates.length).toBeGreaterThan(1);
    expect(geo.sources.stations).toMatch(/repository network snapshot \(not loaded into this database\)/);
    expect(geo.sources.track).toMatch(/display only/);
    expect(geo.sources.attribution).toMatch(/OpenStreetMap contributors/);
    expect(geo.sources.trackCaveat).toMatch(/not a verified operational route/);
    expect(geo.sources.planningNetwork).toBe('the AFIS network graph (hubs.json corridors)');
  });

  it("prefers this database's OSM station records and stored track", async () => {
    await Station.create({
      name: 'Mumbai', code: 'BCT', location: { type: 'Point', coordinates: [72.82, 18.97] }, dataSource: 'openstreetmap',
      osm: { osmType: 'node', osmId: 42, name: 'Mumbai Central', matchedBy: 'former-station-code', distanceFromHubKm: 13.3, snapDistanceKm: 0.03, dataTimestamp: new Date('2026-10-25T21:21:21Z') },
    });
    const line = [[72.82, 18.97], [72.84, 21.2]];
    await RailEdge.insertMany([
      { from: 'MUMBAI', to: 'SURAT', distanceKm: 263.4, distanceSource: 'osm-derived', geometry: { type: 'LineString', coordinates: line }, provenance: { source: 'openstreetmap', verifiable: true } },
      { from: 'SURAT', to: 'MUMBAI', distanceKm: 263.4, distanceSource: 'osm-derived', geometry: { type: 'LineString', coordinates: [...line].reverse() }, provenance: { source: 'openstreetmap', verifiable: true } },
    ]);
    const geo = await getStationGeography();
    const mumbai = geo.stations.find((s) => s.code === 'BCT')!;
    expect(mumbai).toEqual(expect.objectContaining({ source: 'osm-station-db', coordinates: [72.82, 18.97], dataTimestamp: '2026-10-25T21:21:21.000Z' }));
    expect(geo.stations.find((s) => s.code === 'ST')!.source).toBe('osm-snapshot');
    expect(geo.sources.stations).toMatch(/1 from this database, 22 from the repository network snapshot/);
    expect(geo.corridors).toEqual([{ from: 'Mumbai', to: 'Surat', distanceKm: 263.4, coordinates: line }]); // one per corridor
    expect(geo.sources.track).toMatch(/stored as rail edges in this database/);
  });

  it('never uses a configured city point: without a located station the hub is unmapped', async () => {
    await Station.create({ name: 'Mumbai', code: 'BCT', location: { type: 'Point', coordinates: [72.8777, 19.076] }, dataSource: 'hubs-json' });
    const geo = await getStationGeography(new Date(), missing);
    expect(geo.stations.every((s) => s.coordinates === null && s.source === null)).toBe(true);
    expect(geo.stations[0].unmappedReason).toMatch(/No OpenStreetMap network snapshot/);
    expect(geo.corridors).toEqual([]);
    expect(geo.sources.stations).toBe('No located stations');

    const doc = JSON.parse(JSON.stringify(repoSnapshot));
    doc.stations.find((s: any) => s.code === 'CBE').error = 'nearest broad-gauge track is 9.0 km from the station';
    doc.stations.find((s: any) => s.code === 'MYS').osmStation.coordinates = [10, 10]; // outside India: rejected
    const partial = await getStationGeography(new Date(), write(doc));
    expect(partial.stations.find((s) => s.code === 'CBE')).toEqual(expect.objectContaining({ coordinates: null, unmappedReason: 'No located OpenStreetMap station: nearest broad-gauge track is 9.0 km from the station.' }));
    expect(partial.stations.find((s) => s.code === 'MYS')!.coordinates).toBeNull();
    expect(partial.stations.filter((s) => s.coordinates)).toHaveLength(21);
  });

  it('rejects a snapshot without attribution or of another schema', () => {
    expect(readNetworkSnapshot(write({ ...repoSnapshot, source: { ...repoSnapshot.source, attribution: 'x' } })).problem).toMatch(/no OpenStreetMap attribution/);
    expect(readNetworkSnapshot(write({ ...repoSnapshot, schemaVersion: 2 })).problem).toMatch(/schemaVersion 2/);
    expect(readNetworkSnapshot(missing)).toEqual({ doc: null, problem: expect.stringMatching(/No OpenStreetMap network snapshot/) });
  });
});
