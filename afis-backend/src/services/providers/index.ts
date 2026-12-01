/**
 * Availability of every external data provider AFIS knows about, for the data-source panels.
 * Computed from local state only (no calls to the providers); never includes secret values.
 */
import JobRun from '../../models/JobRun';
import WeatherSnapshot from '../../models/WeatherSnapshot';
import DatasetRegistryEntry from '../../models/DatasetRegistryEntry';
import { loadGeoNetwork } from '../geoService';
import { loadPlanningNetwork } from '../planningNetwork';
import { dataGovKey } from '../datasets/dataGovApi';
import { imdStatus } from './imdProvider';
import { getOperationalFeedProvider } from './operationalFeed';
import fs from 'fs';
import path from 'path';
import { ProviderStatus } from './providerStatus';
import env from '../../config/env';

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);

export const COVERAGE_FILE = process.env.NETWORK_COVERAGE_FILE || path.resolve(__dirname, '..', '..', '..', 'data', 'network', 'osm-india-coverage.json');

export interface NationalCoverage {
  dataTimestamp: string | null;
  generatedAt: string;
  mappedTrackKm: number;
  broadOrUntaggedRunningLineKm: number;
  measure: string;
  components: number;
  largestComponentShare: number | null;
  openStations: number;
  stationsWithCode: number;
  stationsFartherThan2KmFromTrack: number;
  afisHubs: number | null;
  afisHubsLocated: number | null;
  afisCorridors: number | null;
  afisShareOfOsmStations: number | null;
  caveats: string[];
}

let coverageCache: { file: string; mtimeMs: number; value: NationalCoverage | null } | null = null;

/** The measured national coverage report (afis-ml/tools/osm_rail_coverage.py), or null if absent or unreadable. */
export function nationalCoverage(file = COVERAGE_FILE): NationalCoverage | null {
  try {
    const { mtimeMs } = fs.statSync(file);
    if (coverageCache?.file === file && coverageCache.mtimeMs === mtimeMs) return coverageCache.value;
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (r?.kind !== 'coverage-report' || !r.track || !r.stations || !r.connectivity) throw new Error('not a coverage report');
    const value: NationalCoverage = {
      dataTimestamp: r.source?.dataTimestamp ?? null,
      generatedAt: r.generatedAt,
      mappedTrackKm: r.track.mappedTrackKm,
      broadOrUntaggedRunningLineKm: r.track.broadOrUntaggedRunningLineKm,
      measure: r.track.measure,
      components: r.connectivity.components,
      largestComponentShare: r.connectivity.largestComponentShare,
      openStations: r.stations.openStations,
      stationsWithCode: r.stations.withStationCode,
      stationsFartherThan2KmFromTrack: r.stations.fartherThan2KmFromBroadGaugeTrack,
      afisHubs: r.afisPlanningNetwork?.hubs ?? null,
      afisHubsLocated: r.afisPlanningNetwork?.hubsLocated ?? null,
      afisCorridors: r.afisPlanningNetwork?.corridors ?? null,
      afisShareOfOsmStations: r.afisPlanningNetwork?.shareOfOsmStations ?? null,
      caveats: r.caveats || [],
    };
    coverageCache = { file, mtimeMs, value };
    return value;
  } catch {
    return null;
  }
}

export async function providerStatuses(): Promise<ProviderStatus[]> {
  const [lastSnapshot, lastPoll, published, staged, verification] = await Promise.all([
    WeatherSnapshot.findOne().sort({ fetchedAt: -1 }).lean(),
    JobRun.findOne({ jobName: 'weather-polling-sync' }).sort({ startedAt: -1 }).lean(),
    DatasetRegistryEntry.countDocuments({ status: 'published' }),
    DatasetRegistryEntry.countDocuments({ status: 'staged' }),
    DatasetRegistryEntry.findOne({ 'apiVerification.at': { $exists: true } }).sort({ 'apiVerification.at': -1 }).lean(),
  ]);

  const openMeteo: ProviderStatus = {
    id: 'open-meteo',
    name: 'Open-Meteo (forecast and historical weather)',
    state: lastPoll?.status === 'failed' ? 'degraded' : 'available',
    supplies: 'Model forecast for the current hour (route weather risk, alerts); daily historical reanalysis.',
    requirement: '',
    lastSuccessAt: iso(lastSnapshot?.fetchedAt),
    notes: [
      env.OPEN_METEO_API_KEY ? 'Commercial plan key configured.' : 'Free API: non-commercial use only, under 10,000 calls a day.',
      'Model data, not observations; not track or train status.',
      ...(lastPoll?.status === 'failed' && lastPoll.error ? [`Last polling run: ${lastPoll.error}.`] : []),
    ],
  };

  const keySet = Boolean(dataGovKey());
  const dataGov: ProviderStatus = {
    id: 'data-gov-in',
    name: 'data.gov.in (Open Government Data Platform India)',
    state: 'available',
    supplies: 'Historical Indian Railways statistics (Rajya Sabha answers), imported from the downloaded files.',
    requirement: keySet ? '' : 'Only for API verification: DATA_GOV_IN_API_KEY on the backend.',
    lastSuccessAt: null,
    notes: [
      `${published} dataset(s) published, ${staged} staged in this database.`,
      keySet ? 'API key configured on the backend.' : 'No API key configured: file imports only.',
      ...(verification?.apiVerification ? [`Last API check (${verification.datasetId}): ${verification.apiVerification.result}.`] : []),
      'The registered resources have no upstream web service: the API serves the same uploaded tables.',
    ],
  };

  let osm: ProviderStatus;
  try {
    const [geo, planning] = await Promise.all([loadGeoNetwork(), loadPlanningNetwork()]);
    const located = geo.stations.filter((s) => s.coordinates).length;
    const national = nationalCoverage();
    osm = {
      id: 'openstreetmap-network',
      name: 'OpenStreetMap railway extract',
      state: 'available',
      supplies: 'Station positions and mapped track for the maps; planning-network distances.',
      requirement: '',
      lastSuccessAt: geo.sources.dataTimestamp,
      notes: [
        `${located} of ${geo.stations.length} AFIS hubs located; ${geo.corridors.length} hub corridors drawn.`,
        `Planning network: ${planning.summary.label}.`,
        national
          ? `Measured national extract: ${national.openStations.toLocaleString('en-IN')} open stations and ${Math.round(national.mappedTrackKm).toLocaleString('en-IN')} km of mapped track; AFIS plans on ${national.afisHubs} hubs (${national.afisShareOfOsmStations}% of those stations).`
          : 'National coverage not measured (run afis-ml/tools/osm_rail_coverage.py).',
        'Hub corridors only, not the whole national network; mapped infrastructure, not verified operational routes.',
      ],
    };
  } catch (e: any) {
    osm = {
      id: 'openstreetmap-network', name: 'OpenStreetMap railway extract', state: 'degraded',
      supplies: 'Station positions and mapped track.', requirement: 'The network snapshot could not be read.', notes: [String(e?.message || e)],
    };
  }

  return [openMeteo, dataGov, imdStatus(), getOperationalFeedProvider().status(), osm];
}
