/**
 * ingest-network.ts
 *
 * Populates the Station and RailEdge collections from one of two sources:
 *
 *  1. hubs.json (default): AFIS's configured hubs and corridors. The corridor distances are declared
 *     as "osm-derived" in the file, but it carries no geometry, OSM identifiers, source timestamp or
 *     attribution, so the records are labelled as configuration (provenance.verifiable = false,
 *     distanceSource "estimated", the file's claim kept as provenance.declaredDistanceSource).
 *  2. An OpenStreetMap snapshot produced by afis-ml/tools/osm_rail_network.py: hubs matched to OSM
 *     stations, corridor distances measured along mapped broad-gauge (or untagged-gauge) track, with
 *     geometry, the extract's data timestamp and ODbL attribution.
 *
 * Both are idempotent upserts keyed by station code and by (from, to). Nothing is deleted. Edges are
 * mapped infrastructure or configuration, never an operationally verified route.
 *
 * Usage:
 *   npx ts-node scripts/ingest-network.ts
 *   node scripts/dev-local.js --ingest-network [--network-file <snapshot.json>]   (local DB only)
 */

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import env from '../src/config/env';
import logger from '../src/utils/logger';
import Station, { STATION_MATCH_METHODS } from '../src/models/Station';
import RailEdge from '../src/models/RailEdge';
import JobRun from '../src/models/JobRun';
import hubsData from '../src/config/hubs.json';

const HUBS_PROVENANCE = {
  source: 'hubs-json' as const,
  method: 'configured corridor (hubs.json); declared distance, no geometry or source timestamp',
  verifiable: false,
  operationalRouteVerified: false as const,
};

export async function ingestNetworkTopology(): Promise<{ stationsIngested: number; edgesIngested: number }> {
  const startedAt = new Date();
  const job = await JobRun.create({
    jobName: 'network-topology-ingest',
    startedAt,
    status: 'running',
    metadata: { source: 'hubs.json (AFIS configuration; corridor distances declared, not verifiable from the file)' },
  });

  try {
    logger.info('=== Starting Railway Network Ingestion (hubs.json) ===');

    let stationsIngested = 0;
    for (const hub of hubsData.stations) {
      await Station.findOneAndUpdate(
        { code: hub.code },
        {
          name: hub.name,
          code: hub.code,
          aliases: hub.aliases,
          location: {
            type: 'Point',
            coordinates: hub.coordinates as [number, number],
          },
          zone: hub.zone,
          yardCapacity: hub.yardCapacity,
          dataSource: 'hubs-json',
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      stationsIngested++;
    }
    logger.info(`Ingested/updated ${stationsIngested} railway station hubs.`);

    let edgesIngested = 0;
    for (const corridor of hubsData.verifiedCorridors) {
      for (const [from, to] of [[corridor.from, corridor.to], [corridor.to, corridor.from]]) {
        await RailEdge.findOneAndUpdate(
          { from, to },
          {
            from,
            to,
            distanceKm: corridor.distanceKm,
            // The file's "osm-derived" claim cannot be checked (no geometry, ids or date) and several
            // corridors differ from mapped OSM track by over 15%, so the distance counts as estimated.
            distanceSource: 'estimated',
            provenance: { ...HUBS_PROVENANCE, declaredDistanceKm: corridor.distanceKm, declaredDistanceSource: corridor.distanceSource },
            active: true,
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        edgesIngested++;
      }
    }
    logger.info(`Ingested/updated ${edgesIngested} configured rail edges (bidirectional).`);

    job.finishedAt = new Date();
    job.status = 'success';
    job.metadata = {
      ...job.metadata,
      stationsIngested,
      edgesIngested,
      durationMs: job.finishedAt.getTime() - startedAt.getTime(),
    };
    await job.save();

    logger.info('=== Railway Network Ingestion Completed Successfully ===');
    return { stationsIngested, edgesIngested };
  } catch (err: any) {
    job.finishedAt = new Date();
    job.status = 'failed';
    job.error = err?.message || 'Unknown network ingestion failure';
    await job.save();
    logger.error('Railway network ingestion failed:', err);
    throw err;
  }
}

// ─── OpenStreetMap snapshot ──────────────────────────────────────────────────

/** India and its neighbourhood; the extractor uses the same box. */
const VALID_BBOX = { minLon: 66, minLat: 5, maxLon: 99, maxLat: 38 };

const inBox = (c: unknown): c is [number, number] =>
  Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'number' && Number.isFinite(x))
  && c[0] >= VALID_BBOX.minLon && c[0] <= VALID_BBOX.maxLon && c[1] >= VALID_BBOX.minLat && c[1] <= VALID_BBOX.maxLat;

/**
 * Checks a snapshot before anything is written. Returns every problem found (empty = valid):
 * schema version, source timestamp and attribution, hub names and codes, coordinates, distances,
 * geometry, and duplicate edges (in either direction).
 */
export function validateNetworkSnapshot(doc: any): string[] {
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object') return ['Snapshot is not a JSON object.'];
  if (doc.schemaVersion !== 1) errors.push(`Unsupported schemaVersion ${doc.schemaVersion}; expected 1.`);
  const src = doc.source || {};
  if (!src.dataTimestamp || Number.isNaN(Date.parse(src.dataTimestamp))) errors.push('source.dataTimestamp is missing or not a date.');
  if (!/OpenStreetMap contributors/.test(src.attribution || '')) errors.push('source.attribution must credit OpenStreetMap contributors.');
  if (src.license !== 'ODbL-1.0') errors.push('source.license must be ODbL-1.0.');

  const hubNames = new Set<string>(hubsData.stations.map((s) => s.name));
  const hubCodes = new Set<string>(hubsData.stations.map((s) => s.code));
  const codes = new Set<string>();
  for (const s of Array.isArray(doc.stations) ? doc.stations : []) {
    if (!hubCodes.has(s.code) || !hubNames.has(s.name)) errors.push(`Station ${s.code}/${s.name} is not an AFIS hub.`);
    if (codes.has(s.code)) errors.push(`Duplicate station code ${s.code}.`);
    codes.add(s.code);
    if (s.osmStation && !inBox(s.osmStation.coordinates)) errors.push(`Station ${s.code}: OSM coordinates outside the valid area.`);
    if (s.osmStation && !(['node', 'way'].includes(s.osmStation.osmType) && Number.isSafeInteger(s.osmStation.osmId) && s.osmStation.osmId > 0)) {
      errors.push(`Station ${s.code}: invalid OSM element (osmType node|way and a positive osmId).`);
    }
    if (s.osmStation && !(STATION_MATCH_METHODS as readonly string[]).includes(s.osmStation.matchedBy)) {
      errors.push(`Station ${s.code}: unknown match method ${s.osmStation.matchedBy}.`);
    }
  }
  if (!Array.isArray(doc.stations) || doc.stations.length === 0) errors.push('No stations in the snapshot.');

  const pairs = new Set<string>();
  for (const e of Array.isArray(doc.edges) ? doc.edges : []) {
    const label = `${e.from} → ${e.to}`;
    if (!hubNames.has(e.from) || !hubNames.has(e.to)) errors.push(`Edge ${label}: unknown hub.`);
    if (e.from === e.to) errors.push(`Edge ${label}: from and to are the same.`);
    if (!(typeof e.distanceKm === 'number' && e.distanceKm > 0 && e.distanceKm < 5000)) errors.push(`Edge ${label}: invalid distance ${e.distanceKm}.`);
    const coords = e.geometry?.coordinates;
    if (e.geometry?.type !== 'LineString' || !Array.isArray(coords) || coords.length < 2 || !coords.every(inBox)) {
      errors.push(`Edge ${label}: geometry must be a LineString of at least 2 valid coordinates.`);
    }
    const key = [e.from, e.to].sort().join('|');
    if (pairs.has(key)) errors.push(`Edge ${label}: duplicate corridor.`);
    pairs.add(key);
  }
  if (!Array.isArray(doc.edges)) errors.push('Snapshot has no edges array.');
  return errors;
}

export interface SnapshotIngestResult {
  stationsIngested: number;
  stationsFromOsm: number;
  edgesIngested: number;
  unreachableCorridors: number;
  dataTimestamp: string;
}

/**
 * Loads an OSM snapshot. Refuses the whole file (nothing written) if validation finds any problem.
 * Hubs matched to an OSM station take that station's location; unmatched hubs keep hubs.json values.
 * Corridors without a mapped track path are reported and not created.
 */
export async function ingestOsmSnapshot(file: string): Promise<SnapshotIngestResult> {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = validateNetworkSnapshot(doc);
  if (errors.length) {
    const err: any = new Error(`Network snapshot rejected (${errors.length} problem(s)): ${errors.slice(0, 10).join(' ')}`);
    err.validationErrors = errors;
    throw err;
  }
  const startedAt = new Date();
  const dataTimestamp = new Date(doc.source.dataTimestamp);
  const attribution: string = doc.source.attribution;
  const snapshotFile = path.basename(file);
  const job = await JobRun.create({
    jobName: 'network-topology-ingest',
    startedAt,
    status: 'running',
    metadata: { source: 'openstreetmap', snapshotFile, dataTimestamp, attribution, caveat: doc.caveat },
  });
  try {
    let stationsIngested = 0;
    let stationsFromOsm = 0;
    const hubByCode = new Map(hubsData.stations.map((s) => [s.code, s]));
    for (const s of doc.stations) {
      const hub = hubByCode.get(s.code)!;
      const mapped = s.osmStation && !s.error;
      const fields = {
        name: hub.name,
        code: hub.code,
        aliases: hub.aliases,
        location: { type: 'Point', coordinates: (mapped ? s.osmStation.coordinates : hub.coordinates) as [number, number] },
        zone: hub.zone,
        yardCapacity: hub.yardCapacity,
        dataSource: mapped ? 'openstreetmap' : 'hubs-json',
      };
      await Station.findOneAndUpdate(
        { code: hub.code },
        mapped
          ? {
              $set: {
                ...fields,
                osm: {
                  osmType: s.osmStation.osmType,
                  osmId: s.osmStation.osmId,
                  name: s.osmStation.name || s.osmStation.nameEn,
                  codes: s.osmStation.codes,
                  formerCodes: s.osmStation.formerCodes?.length ? s.osmStation.formerCodes : undefined,
                  matchedBy: s.osmStation.matchedBy,
                  distanceFromHubKm: s.osmStation.distanceFromHubKm,
                  snapDistanceKm: s.snap?.distanceKm,
                  dataTimestamp,
                  attribution,
                },
              },
            }
          // A hub no longer matched must not keep an earlier snapshot's OSM station.
          : { $set: fields, $unset: { osm: 1 } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      stationsIngested++;
      if (mapped) stationsFromOsm++;
    }

    let edgesIngested = 0;
    for (const e of doc.edges) {
      const provenance = {
        source: 'openstreetmap' as const,
        dataTimestamp,
        attribution,
        license: 'ODbL-1.0',
        snapshotFile,
        method: 'shortest path along mapped railway=rail track (1676 mm or untagged gauge) between matched hub stations',
        declaredDistanceKm: e.hubsJsonDistanceKm,
        deviationPct: e.deviationPct,
        gaugeKm: e.gaugeKm,
        osmWays: e.osmWays,
        verifiable: true,
        operationalRouteVerified: false as const,
      };
      const coords: [number, number][] = e.geometry.coordinates;
      for (const [from, to, geometry] of [[e.from, e.to, coords], [e.to, e.from, [...coords].reverse()]] as const) {
        await RailEdge.findOneAndUpdate(
          { from, to },
          { from, to, distanceKm: e.distanceKm, distanceSource: 'osm-derived', geometry: { type: 'LineString', coordinates: geometry }, provenance, active: true },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        edgesIngested++;
      }
    }

    job.finishedAt = new Date();
    job.status = 'success';
    job.metadata = {
      ...job.metadata,
      stationsIngested,
      stationsFromOsm,
      edgesIngested,
      unreachableCorridors: doc.unreachable?.length || 0,
      unreachable: doc.unreachable || [],
      validation: doc.validation,
      durationMs: job.finishedAt.getTime() - startedAt.getTime(),
    };
    await job.save();
    return { stationsIngested, stationsFromOsm, edgesIngested, unreachableCorridors: doc.unreachable?.length || 0, dataTimestamp: dataTimestamp.toISOString() };
  } catch (err: any) {
    job.finishedAt = new Date();
    job.status = 'failed';
    job.error = err?.message || 'Unknown network snapshot ingestion failure';
    await job.save();
    throw err;
  }
}

async function main() {
  try {
    await mongoose.connect(env.MONGODB_URI);
    logger.info('Connected to MongoDB');
    await ingestNetworkTopology();
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
    process.exit(0);
  } catch (err) {
    logger.error('Fatal network ingestion error:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}
