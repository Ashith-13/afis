/**
 * /api/geo: located stations, viewport track, path geometry, activity per station, and the route
 * endpoints on the planning network. Public infrastructure for any signed-in user; record-based
 * activity keeps the existing operator / company scopes.
 */
jest.unmock('../models/User');

import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import Wagon from '../models/Wagon';
import FreightRequest from '../models/FreightRequest';
import RailEdge from '../models/RailEdge';
import geoRoutes from '../routes/geoRoutes';
import routeRoutes from '../routes/routeRoutes';
import { simplifyLine, toleranceForZoom } from '../services/geoService';
import { testUtils } from './setup';

jest.mock('../services/weatherService', () => ({ getCorridorWeather: jest.fn().mockResolvedValue(null) }));

const app = express();
app.use(express.json());
app.use('/api/geo', geoRoutes);
app.use('/api/routes', routeRoutes);

let seq = 0;
async function person(role: 'industry' | 'operator') {
  seq += 1;
  const user = await User.create({ name: `Geo ${seq}`, email: `geo${seq}@test.test`, password: 'Password123!', role, isActive: true, isEmailVerified: true });
  return { id: String(user._id), auth: `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email: user.email, role })}` };
}
const booking = (userId: string, fields: Record<string, unknown> = {}) => FreightRequest.create({
  userId, bookingRef: `AFIS-261101-GEO${String(++seq).padStart(4, '0')}`, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS',
  quantity: 300, preferredDate: new Date(Date.now() + 3 * 86_400_000), priority: 'Medium', status: 'pending', ...fields,
});

describe('GET /api/geo/stations and /track', () => {
  it('serves located stations with their aliases to any signed-in user, never to anonymous callers', async () => {
    const { auth } = await person('industry');
    const res = await request(app).get('/api/geo/stations').set('Authorization', auth).expect(200);
    const mumbai = res.body.data.stations.find((s: any) => s.code === 'BCT');
    expect(mumbai).toEqual(expect.objectContaining({ station: 'Mumbai', source: 'osm-snapshot', aliases: expect.arrayContaining(['BCT', 'BOMBAY']) }));
    expect(mumbai.coordinates).not.toEqual([72.8777, 19.076]);
    expect(res.headers['cache-control']).toMatch(/private/);
    await request(app).get('/api/geo/stations').expect(401);
  });

  it('returns only the track in the viewport, simplified for the zoom, and validates the box', async () => {
    const { auth } = await person('operator');
    const all = (await request(app).get('/api/geo/track?zoom=4').set('Authorization', auth).expect(200)).body.data;
    expect(all.corridors).toHaveLength(33);
    expect(all.sources.trackCaveat).toMatch(/not a verified operational route/);
    const mumbai = (await request(app).get('/api/geo/track?bbox=72.7,18.8,73.2,19.3&zoom=12').set('Authorization', auth).expect(200)).body.data;
    expect(mumbai.corridors.length).toBeGreaterThan(0);
    expect(mumbai.corridors.length).toBeLessThan(33);
    expect(mumbai.corridors.every((c: any) => [c.from, c.to].includes('Mumbai'))).toBe(true);
    const detailed = (await request(app).get('/api/geo/track?zoom=12').set('Authorization', auth).expect(200)).body.data;
    expect(all.points).toBeLessThan(detailed.points); // fewer vertices at country zoom

    for (const q of ['bbox=1,2,3', 'bbox=a,b,c,d', 'bbox=80,10,70,20', 'bbox=-200,0,10,10', 'zoom=1.5', 'zoom=40']) {
      await request(app).get(`/api/geo/track?${q}`).set('Authorization', auth).expect(400);
    }
  });

  it('simplifies a line within the tolerance and keeps its end points', () => {
    const line: [number, number][] = [[77, 20], [77.0001, 20.25], [77, 20.5], [77.4, 20.6]];
    expect(simplifyLine(line, 0.001)).toEqual([[77, 20], [77, 20.5], [77.4, 20.6]]);
    expect(toleranceForZoom(12)).toBe(0);
  });
});

describe('GET /api/geo/path', () => {
  it('returns mapped track along a station sequence and never draws an unmapped leg', async () => {
    const { auth } = await person('industry');
    const along = (await request(app).get('/api/geo/path?stations=BCT,Surat,ahmedabad').set('Authorization', auth).expect(200)).body.data;
    expect(along.stations).toEqual(['Mumbai', 'Surat', 'Ahmedabad']);
    expect(along.legs.map((l: any) => [l.from, l.to, l.mapped])).toEqual([['Mumbai', 'Surat', true], ['Surat', 'Ahmedabad', true]]);
    expect(along.legs[0].coordinates.length).toBeGreaterThan(1);
    expect(along.mappedKm).toBeCloseTo(along.legs[0].mappedKm + along.legs[1].mappedKm, 1);

    const gap = (await request(app).get('/api/geo/path?stations=Mumbai,Delhi,Atlantis').set('Authorization', auth).expect(200)).body.data;
    expect(gap.legs).toEqual([{ from: 'Mumbai', to: 'Delhi', mapped: false, mappedKm: null, coordinates: [] }]); // no corridor: nothing invented
    expect(gap.unmappedLegs).toEqual(['Mumbai – Delhi']);
    expect(gap.unresolved).toEqual(['Atlantis']);
    expect(gap.mappedKm).toBeNull();

    await request(app).get('/api/geo/path?stations=Mumbai').set('Authorization', auth).expect(400);
    await request(app).get(`/api/geo/path?stations=${Array(41).fill('Mumbai').join(',')}`).set('Authorization', auth).expect(400);
  });

  it('computes from/to on the planning network, with its distance and label', async () => {
    const { auth } = await person('industry');
    const hubs = (await request(app).get('/api/geo/path?from=Mumbai&to=Ahmedabad').set('Authorization', auth).expect(200)).body.data;
    expect(hubs).toEqual(expect.objectContaining({ found: true, distanceKm: 263 + 265, stations: ['Mumbai', 'Surat', 'Ahmedabad'] }));
    expect(hubs.network.label).toBe('the AFIS network graph (hubs.json corridors)');
    await request(app).get('/api/geo/path?from=Mumbai&to=Atlantis').set('Authorization', auth).expect(400);
  });
});

describe('route endpoints use the planning network', () => {
  it('reports stored OpenStreetMap distances when rail edges are loaded, and names the network', async () => {
    const { auth } = await person('operator');
    const osm = { source: 'openstreetmap', dataTimestamp: new Date('2026-10-25T21:21:21Z'), verifiable: true, operationalRouteVerified: false };
    await RailEdge.insertMany([['MUMBAI', 'SURAT', 263.4], ['SURAT', 'AHMEDABAD', 229.8]].flatMap(([a, b, km]) => [
      { from: a, to: b, distanceKm: km, distanceSource: 'osm-derived', provenance: osm },
      { from: b, to: a, distanceKm: km, distanceSource: 'osm-derived', provenance: osm },
    ]));
    const res = (await request(app).post('/api/routes/optimize').set('Authorization', auth).send({ source: 'BCT', destination: 'Ahmedabad' }).expect(200)).body.data;
    expect(res.optimization.totalDistance).toBeCloseTo(493.2, 1);
    expect(res.pathStations).toEqual(['Mumbai', 'Surat', 'Ahmedabad']);
    expect(res.optimization.dataSource).toMatch(/mapped OpenStreetMap railway track/);
    const geo = (await request(app).get('/api/geo/path?from=Mumbai&to=Ahmedabad').set('Authorization', auth).expect(200)).body.data;
    expect(geo.distanceKm).toBeCloseTo(res.optimization.totalDistance, 1); // one distance source
    const alt = (await request(app).post('/api/routes/alternatives').set('Authorization', auth).send({ source: 'Mumbai', destination: 'Ahmedabad', k: 2 }).expect(200)).body.data;
    expect(alt.network.source).toBe('openstreetmap');
    expect(alt.alternatives[0].optimization.totalDistance).toBeCloseTo(493.2, 1);
  });
});

describe('GET /api/geo/activity/*', () => {
  it('gives operators wagons, open demands and rakes per located station, with unmapped locations listed', async () => {
    const op = await person('operator');
    const customer = await person('industry');
    await Wagon.insertMany([
      { wagonNumber: 'GEO0001', wagonType: 'BOXN', capacity: 60, status: 'available', currentLocation: 'Mumbai', nextMaintenanceDue: new Date(Date.now() + 60 * 86_400_000) },
      { wagonNumber: 'GEO0002', wagonType: 'BOXN', capacity: 60, status: 'maintenance', currentLocation: 'BCT' },
      { wagonNumber: 'GEO0003', wagonType: 'BOXN', capacity: 60, status: 'in-transit', currentLocation: 'En route Mysuru' },
    ]);
    await booking(customer.id);
    const res = (await request(app).get('/api/geo/activity/operations').set('Authorization', op.auth).expect(200)).body.data;
    const mumbai = res.stations.find((s: any) => s.station === 'Mumbai');
    expect(mumbai.wagons).toEqual(expect.objectContaining({ eligible: 1, maintenance: 1, total: 2 }));
    expect(mumbai.openDemands).toEqual(expect.objectContaining({ count: 1, tonnes: 300 }));
    expect(mumbai.coordinates).toHaveLength(2);
    expect(res.unmapped).toEqual([expect.objectContaining({ location: 'En route Mysuru', counts: { wagons: 1 } })]);
    await request(app).get('/api/geo/activity/operations').set('Authorization', customer.auth).expect(403);
  });

  it("gives an industry user only their own bookings' origins and destinations", async () => {
    const me = await person('industry');
    const other = await person('industry');
    await booking(me.id, { status: 'in-transit' });
    await booking(me.id, { sourceStation: 'Kolkata', destinationStation: 'Atlantis' });
    await booking(other.id, { sourceStation: 'Chennai', destinationStation: 'Pune' });
    const res = (await request(app).get('/api/geo/activity/mine').set('Authorization', me.auth).expect(200)).body.data;
    expect(res.bookings).toBe(2);
    expect(res.stations.map((s: any) => s.station).sort()).toEqual(['Delhi', 'Howrah', 'Mumbai']); // Kolkata is a Howrah alias
    expect(res.stations.find((s: any) => s.station === 'Mumbai')).toEqual(expect.objectContaining({ origins: 1, activeOrigins: 1, destinations: 0 }));
    expect(res.activeShipments).toEqual([expect.objectContaining({ origin: 'Mumbai', destination: 'Delhi', status: 'in-transit' })]);
    expect(res.unmapped).toEqual([expect.objectContaining({ location: 'Atlantis', counts: { destinations: 1 } })]);
    const op = await person('operator');
    await request(app).get('/api/geo/activity/mine').set('Authorization', op.auth).expect(403);
  });
});
