/**
 * weatherService.ts
 *
 * Open-Meteo weather for AFIS stations: the model forecast for the current hour (route weather
 * risk, alerts) and historical daily reanalysis (archive API).
 *
 * Rules:
 * 1. Attribution "Weather data by Open-Meteo.com" with a link wherever the data is shown (CC BY 4.0).
 *    The free API is for non-commercial use (under 10,000 calls/day, 5,000/hour, 600/minute);
 *    OPEN_METEO_API_KEY switches to the commercial host.
 * 2. Forecasts are model output, not observations; the archive is reanalysis. Neither says anything
 *    about track condition, train running or dispatch fitness (WEATHER_DISCLAIMER).
 * 3. Times are requested as Unix seconds (GMT), so no local-time parsing is involved. The value used
 *    is the forecast hour that contains "now" (hourly precipitation is the sum over the preceding
 *    hour), not the first hour of the day.
 * 4. Location: the located OpenStreetMap station when AFIS has one, else the hub's city point from
 *    hubs.json; every result says which.
 * 5. 15-minute cache (memory, then `weather_snapshots`, 7-day TTL). On timeout, rate limit (429),
 *    outage or a malformed response the latest snapshot is served marked stale; with no snapshot
 *    the result is "unavailable" (null values, risk UNKNOWN), never made-up values.
 */

import axios from 'axios';
import cron from 'node-cron';
import WeatherSnapshot from '../models/WeatherSnapshot';
import JobRun from '../models/JobRun';
import logger from '../utils/logger';
import env from '../config/env';
import { calculateWeatherRiskScore, WEATHER_DISCLAIMER } from '../config/riskThresholds';
import hubsData from '../config/hubs.json';
import { loadGeoNetwork } from './geoService';

const REQUEST_TIMEOUT_MS = 4000; // 4s timeout prevents blocking spatial route planning
const ARCHIVE_TIMEOUT_MS = 15000;

export const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute TTL mandate
export const OPEN_METEO_ATTRIBUTION = 'Weather data by Open-Meteo.com';
export const OPEN_METEO_LINK = 'https://open-meteo.com/';
const HOURLY_VARIABLES = 'temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code';

const forecastUrl = () => (env.OPEN_METEO_API_KEY ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast');
const archiveUrl = () => (env.OPEN_METEO_API_KEY ? 'https://customer-archive-api.open-meteo.com/v1/archive' : 'https://archive-api.open-meteo.com/v1/archive');
const keyParam = () => (env.OPEN_METEO_API_KEY ? { apikey: env.OPEN_METEO_API_KEY } : {});

export type RiskTier = 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE' | 'UNKNOWN';

export interface WeatherLocation {
  latitude: number;
  longitude: number;
  source: 'osm-station' | 'hub-city-point';
}

export interface WeatherDataPoint {
  stationCode: string;
  stationName: string;
  /** False when neither a live answer nor a snapshot exists; all values are then null. */
  available: boolean;
  temperature: number | null;
  precipitationMm: number | null;
  windSpeedKph: number | null;
  windGustsKph: number | null;
  weatherCode: number | null;
  riskScore: number | null;
  riskTier: RiskTier;
  fetchedAt: Date | null;
  /** End of the forecast hour the values describe (precipitation = sum over the hour before). */
  forecastFor: Date | null;
  dataType: 'forecast';
  /** Model output, not a weather-station observation. */
  observationType: 'model-forecast';
  stale: boolean;
  ageMinutes: number | null;
  location: WeatherLocation | null;
  unavailableReason?: string;
  disclaimer: string;
  attribution: string;
  attributionUrl: string;
}

export interface CorridorWeatherSummary {
  corridorRiskScore: number | null;
  corridorRiskTier: RiskTier;
  highestRiskStation: string;
  stations: WeatherDataPoint[];
  hasStaleData: boolean;
  weatherRiskApplied: boolean;
  weatherPenalty: number;
  disclaimer: string;
  attribution: string;
}

type Hub = (typeof hubsData.stations)[number];

// Fast in-memory Tier 1 cache with 15-minute TTL
const weatherMemoryCache = new Map<string, { data: WeatherDataPoint; expiresAt: number }>();

/**
 * Clear in-memory weather cache (primarily for unit tests and deterministic resets).
 */
export function clearWeatherMemoryCache(): void {
  weatherMemoryCache.clear();
  archiveCache.clear();
}

function findHub(stationCodeOrName: string): Hub | null {
  const normalized = stationCodeOrName.trim().toUpperCase();
  return hubsData.stations.find(
    (s) => s.code.toUpperCase() === normalized || s.name.toUpperCase() === normalized || s.aliases.includes(normalized)
  ) || null;
}

/** Located OSM station for the hub if AFIS has one, else the hubs.json city point. */
async function locationFor(hub: Hub): Promise<WeatherLocation> {
  try {
    const st = (await loadGeoNetwork()).stations.find((s) => s.code === hub.code);
    if (st?.coordinates) return { longitude: st.coordinates[0], latitude: st.coordinates[1], source: 'osm-station' };
  } catch (e: any) {
    logger.warn(`Weather: station coordinates unavailable for ${hub.code} (${e?.message}); using the hub city point.`);
  }
  const [longitude, latitude] = hub.coordinates;
  return { longitude, latitude, source: 'hub-city-point' };
}

const base = (hub: Hub) => ({
  stationCode: hub.code,
  stationName: hub.name,
  dataType: 'forecast' as const,
  observationType: 'model-forecast' as const,
  disclaimer: WEATHER_DISCLAIMER,
  attribution: OPEN_METEO_ATTRIBUTION,
  attributionUrl: OPEN_METEO_LINK,
});

function fromSnapshot(hub: Hub, snap: any, stale: boolean, nowMs: number): WeatherDataPoint {
  const gusts = typeof snap.windGustsKph === 'number' ? snap.windGustsKph : snap.windKph;
  const risk = calculateWeatherRiskScore({ precipMm: snap.precipMm, windGustsKph: gusts, tempC: snap.tempC });
  return {
    ...base(hub),
    available: true,
    temperature: snap.tempC,
    precipitationMm: snap.precipMm,
    windSpeedKph: snap.windKph,
    windGustsKph: gusts,
    weatherCode: typeof snap.weatherCode === 'number' ? snap.weatherCode : null,
    riskScore: risk.riskScore,
    riskTier: risk.riskTier,
    fetchedAt: snap.fetchedAt,
    forecastFor: snap.forecastFor,
    stale,
    ageMinutes: Math.max(0, Math.round((nowMs - new Date(snap.fetchedAt).getTime()) / 60000)),
    location: typeof snap.latitude === 'number' && typeof snap.longitude === 'number'
      ? { latitude: snap.latitude, longitude: snap.longitude, source: snap.locationSource || 'hub-city-point' }
      : null,
  };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Picks the forecast hour containing `nowSec` from an Open-Meteo hourly block requested with
 * timeformat=unixtime. Throws on a malformed block or when no hour covers now.
 */
export function selectCurrentHour(hourly: any, nowSec: number) {
  const time = hourly?.time;
  if (!Array.isArray(time) || !time.length || !time.every(finite)) throw new Error('Malformed Open-Meteo response: hourly.time is not a list of Unix times');
  const i = time.findIndex((t: number) => t >= nowSec);
  if (i < 0 || time[i] - nowSec > 3600) throw new Error('Open-Meteo response has no forecast hour covering the current time');
  const pick = (name: string) => {
    const v = hourly?.[name]?.[i];
    if (!finite(v)) throw new Error(`Malformed Open-Meteo response: ${name} missing for the current hour`);
    return v;
  };
  return {
    forecastFor: new Date(time[i] * 1000),
    temperature: pick('temperature_2m'),
    precipitationMm: pick('precipitation'),
    windSpeedKph: pick('wind_speed_10m'),
    windGustsKph: pick('wind_gusts_10m'),
    weatherCode: pick('weather_code'),
  };
}

/**
 * Fetch and process weather for a specific station, backed by a 15-minute TTL cache
 * and MongoDB persistent snapshots.
 */
export async function getStationWeather(stationCodeOrName: string): Promise<WeatherDataPoint | null> {
  const hub = findHub(stationCodeOrName);
  if (!hub) {
    logger.warn(`Station ${stationCodeOrName} not found in hub dictionary`);
    return null;
  }

  const nowMs = Date.now();

  // 1. Check in-memory Tier 1 cache (15-min TTL)
  const memCached = weatherMemoryCache.get(hub.code);
  if (memCached && nowMs < memCached.expiresAt) {
    return memCached.data;
  }

  // 2. Check MongoDB Tier 2 cache for a fresh snapshot (< 15 min old) that still covers now
  try {
    const freshSnapshot = await WeatherSnapshot.findOne({
      stationCode: hub.code,
      fetchedAt: { $gte: new Date(nowMs - WEATHER_CACHE_TTL_MS) },
      forecastFor: { $gte: new Date(nowMs) },
    }).sort({ fetchedAt: -1 });

    if (freshSnapshot) {
      const freshData = fromSnapshot(hub, freshSnapshot, false, nowMs);
      const remainingTtl = Math.max(1000, WEATHER_CACHE_TTL_MS - (nowMs - freshSnapshot.fetchedAt.getTime()));
      weatherMemoryCache.set(hub.code, { data: freshData, expiresAt: nowMs + remainingTtl });
      return freshData;
    }
  } catch (dbErr: any) {
    logger.warn(`Failed to inspect WeatherSnapshot cache for ${hub.code}: ${dbErr?.message}`);
  }

  // 3. No fresh cache: request the forecast for the current hour
  const location = await locationFor(hub);
  try {
    const response = await axios.get(forecastUrl(), {
      params: {
        latitude: location.latitude,
        longitude: location.longitude,
        hourly: HOURLY_VARIABLES,
        timeformat: 'unixtime',
        timezone: 'GMT',
        forecast_days: 2,
        ...keyParam(),
      },
      timeout: REQUEST_TIMEOUT_MS,
    });

    const hour = selectCurrentHour(response.data?.hourly, Math.floor(nowMs / 1000));
    const risk = calculateWeatherRiskScore({ precipMm: hour.precipitationMm, windGustsKph: hour.windGustsKph, tempC: hour.temperature });
    const fetchedDate = new Date();

    try {
      await WeatherSnapshot.findOneAndUpdate(
        { stationCode: hub.code, forecastFor: hour.forecastFor },
        {
          stationCode: hub.code,
          forecastFor: hour.forecastFor,
          precipMm: hour.precipitationMm,
          windKph: hour.windSpeedKph,
          windGustsKph: hour.windGustsKph,
          weatherCode: hour.weatherCode,
          tempC: hour.temperature,
          riskScore: risk.riskScore,
          latitude: location.latitude,
          longitude: location.longitude,
          locationSource: location.source,
          fetchedAt: fetchedDate,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (saveErr: any) {
      logger.warn(`Could not persist WeatherSnapshot for ${hub.code}: ${saveErr?.message}`);
    }

    const freshResult: WeatherDataPoint = {
      ...base(hub),
      available: true,
      ...hour,
      riskScore: risk.riskScore,
      riskTier: risk.riskTier,
      fetchedAt: fetchedDate,
      stale: false,
      ageMinutes: 0,
      location,
    };
    weatherMemoryCache.set(hub.code, { data: freshResult, expiresAt: nowMs + WEATHER_CACHE_TTL_MS });
    return freshResult;
  } catch (err: any) {
    const status = err?.response?.status;
    const reason = status === 429 ? 'Open-Meteo rate limit (HTTP 429)' : status ? `Open-Meteo HTTP ${status}` : err?.message || 'request failed';
    logger.warn(`Open-Meteo request failed for ${hub.name} (${reason}). Attempting cached snapshot fallback.`);

    // 4. Fallback to the most recent snapshot in MongoDB (marked stale)
    try {
      const cached = await WeatherSnapshot.findOne({ stationCode: hub.code }).sort({ fetchedAt: -1 });
      if (cached) {
        const staleData = fromSnapshot(hub, cached, true, nowMs);
        // Cache stale result briefly (3 minutes) to prevent immediate thrashing on Open-Meteo downtime
        weatherMemoryCache.set(hub.code, { data: staleData, expiresAt: nowMs + 3 * 60 * 1000 });
        return staleData;
      }
    } catch {
      // Ignore Mongo read error on fallback
    }

    // 5. No snapshot: say so, with no values
    const unavailable: WeatherDataPoint = {
      ...base(hub),
      available: false,
      temperature: null,
      precipitationMm: null,
      windSpeedKph: null,
      windGustsKph: null,
      weatherCode: null,
      riskScore: null,
      riskTier: 'UNKNOWN',
      fetchedAt: null,
      forecastFor: null,
      stale: true,
      ageMinutes: null,
      location,
      unavailableReason: `Weather unavailable: ${reason}, and no earlier snapshot exists.`,
    };
    weatherMemoryCache.set(hub.code, { data: unavailable, expiresAt: nowMs + 60 * 1000 });
    return unavailable;
  }
}

/**
 * Evaluate weather risk across an entire transit corridor (multiple stations). Stations without
 * weather are listed but do not count as low risk; any stale or missing station stops the risk
 * from being applied to routing.
 */
export async function getCorridorWeather(stationNamesOrCodes: string[]): Promise<CorridorWeatherSummary> {
  const stationResults: WeatherDataPoint[] = [];

  for (const st of stationNamesOrCodes) {
    const weather = await getStationWeather(st);
    if (weather) {
      stationResults.push(weather);
    }
  }

  const empty = (stations: WeatherDataPoint[], hasStale: boolean): CorridorWeatherSummary => ({
    corridorRiskScore: null,
    corridorRiskTier: 'UNKNOWN',
    highestRiskStation: 'None',
    stations,
    hasStaleData: hasStale,
    weatherRiskApplied: false,
    weatherPenalty: 0,
    disclaimer: WEATHER_DISCLAIMER,
    attribution: OPEN_METEO_ATTRIBUTION,
  });

  const withData = stationResults.filter((s) => s.available && s.riskScore !== null);
  if (!withData.length) return empty(stationResults, stationResults.length > 0);

  // Corridor risk is driven by the bottleneck / highest risk section
  let maxRisk = 0;
  let highestStation = withData[0].stationName;
  for (const item of withData) {
    if ((item.riskScore as number) > maxRisk) {
      maxRisk = item.riskScore as number;
      highestStation = item.stationName;
    }
  }
  const hasStale = stationResults.some((s) => s.stale || !s.available);

  let corridorTier: RiskTier = 'LOW';
  if (maxRisk >= 80) corridorTier = 'SEVERE';
  else if (maxRisk >= 60) corridorTier = 'HIGH';
  else if (maxRisk >= 30) corridorTier = 'MODERATE';

  // Weather penalty: (riskScore / 100), e.g. 0.35 at risk 35; only on fresh data for every station
  const weatherRiskApplied = !hasStale && maxRisk > 0;
  const weatherPenalty = weatherRiskApplied ? Number((maxRisk / 100).toFixed(3)) : 0;

  return {
    corridorRiskScore: maxRisk,
    corridorRiskTier: corridorTier,
    highestRiskStation: highestStation,
    stations: stationResults,
    hasStaleData: hasStale,
    weatherRiskApplied,
    weatherPenalty,
    disclaimer: WEATHER_DISCLAIMER,
    attribution: OPEN_METEO_ATTRIBUTION,
  };
}

// ─── Historical weather (Open-Meteo archive, reanalysis) ────────────────────────

export class WeatherUnavailableError extends Error {
  constructor(message: string, public readonly status = 503) {
    super(message);
    this.name = 'WeatherUnavailableError';
  }
}

export interface HistoricalWeatherDay {
  date: string;
  precipitationSumMm: number | null;
  temperatureMaxC: number | null;
  temperatureMinC: number | null;
  windSpeedMaxKph: number | null;
  windGustsMaxKph: number | null;
  weatherCode: number | null;
}

export interface HistoricalWeather {
  stationCode: string;
  stationName: string;
  location: WeatherLocation;
  start: string;
  end: string;
  timezone: 'Asia/Kolkata';
  days: HistoricalWeatherDay[];
  summary: {
    days: number;
    daysWithData: number;
    totalPrecipitationMm: number | null;
    daysWithAtLeast2_5mm: number;
    wettestDay: { date: string; precipitationSumMm: number } | null;
    maxGustKph: number | null;
  };
  units: Record<string, string>;
  dataType: 'reanalysis';
  note: string;
  retrievedAt: string;
  disclaimer: string;
  attribution: string;
  attributionUrl: string;
}

export const MAX_HISTORY_DAYS = 366;
const DAILY_VARIABLES = ['precipitation_sum', 'temperature_2m_max', 'temperature_2m_min', 'wind_speed_10m_max', 'wind_gusts_10m_max', 'weather_code'];
const ARCHIVE_TTL_MS = 24 * 60 * 60 * 1000;
const archiveCache = new Map<string, { data: HistoricalWeather; expiresAt: number }>();

const isoDay = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Checks a requested date range; returns an error message or null. */
export function validateHistoryRange(start: unknown, end: unknown, now = new Date()): string | null {
  if (!isoDay(start) || !isoDay(end)) return 'start and end must be dates as YYYY-MM-DD.';
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (s > e) return 'start must not be after end.';
  if (s < Date.parse('1940-01-01T00:00:00Z')) return 'The archive starts on 1940-01-01.';
  const yesterday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 86_400_000;
  if (e > yesterday) return 'end must be yesterday or earlier: the archive holds past days only (use the forecast for today).';
  if ((e - s) / 86_400_000 + 1 > MAX_HISTORY_DAYS) return `At most ${MAX_HISTORY_DAYS} days per request.`;
  return null;
}

/**
 * Daily historical weather for a station from the Open-Meteo archive (ERA5 / ERA5-Land
 * reanalysis; the most recent days come from the IFS model and may be missing). Cached 24 h.
 */
export async function getHistoricalWeather(stationCodeOrName: string, start: string, end: string): Promise<HistoricalWeather | null> {
  const hub = findHub(stationCodeOrName);
  if (!hub) return null;
  const problem = validateHistoryRange(start, end);
  if (problem) throw new WeatherUnavailableError(problem, 400);
  const key = `${hub.code}|${start}|${end}`;
  const hit = archiveCache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.data;

  const location = await locationFor(hub);
  let data: any;
  try {
    ({ data } = await axios.get(archiveUrl(), {
      params: {
        latitude: location.latitude,
        longitude: location.longitude,
        start_date: start,
        end_date: end,
        daily: DAILY_VARIABLES.join(','),
        timezone: 'Asia/Kolkata',
        ...keyParam(),
      },
      timeout: ARCHIVE_TIMEOUT_MS,
    }));
  } catch (err: any) {
    const status = err?.response?.status;
    throw new WeatherUnavailableError(status === 429
      ? 'Open-Meteo rate limit reached (HTTP 429); try again later.'
      : status === 400
        ? `Open-Meteo rejected the request: ${String(err?.response?.data?.reason || 'bad request').slice(0, 200)}`
        : `Historical weather unavailable (${status ? `HTTP ${status}` : err?.code || err?.message || 'network error'}).`);
  }

  const daily = data?.daily;
  const time = daily?.time;
  const expectedDays = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
  if (!Array.isArray(time) || time.length !== expectedDays || DAILY_VARIABLES.some((v) => !Array.isArray(daily[v]) || daily[v].length !== time.length)) {
    throw new WeatherUnavailableError('Malformed Open-Meteo archive response.');
  }
  const num = (v: unknown) => (finite(v) ? v : null);
  const days: HistoricalWeatherDay[] = time.map((date: string, i: number) => ({
    date,
    precipitationSumMm: num(daily.precipitation_sum[i]),
    temperatureMaxC: num(daily.temperature_2m_max[i]),
    temperatureMinC: num(daily.temperature_2m_min[i]),
    windSpeedMaxKph: num(daily.wind_speed_10m_max[i]),
    windGustsMaxKph: num(daily.wind_gusts_10m_max[i]),
    weatherCode: num(daily.weather_code[i]),
  }));
  const rain = days.filter((d) => d.precipitationSumMm !== null);
  const gusts = days.map((d) => d.windGustsMaxKph).filter((v): v is number => v !== null);
  const wettest = rain.reduce<HistoricalWeatherDay | null>((m, d) => (!m || (d.precipitationSumMm as number) > (m.precipitationSumMm as number) ? d : m), null);
  const result: HistoricalWeather = {
    stationCode: hub.code,
    stationName: hub.name,
    location,
    start,
    end,
    timezone: 'Asia/Kolkata',
    days,
    summary: {
      days: days.length,
      daysWithData: rain.length,
      totalPrecipitationMm: rain.length ? Number(rain.reduce((s, d) => s + (d.precipitationSumMm as number), 0).toFixed(1)) : null,
      daysWithAtLeast2_5mm: rain.filter((d) => (d.precipitationSumMm as number) >= 2.5).length,
      wettestDay: wettest ? { date: wettest.date, precipitationSumMm: wettest.precipitationSumMm as number } : null,
      maxGustKph: gusts.length ? Math.max(...gusts) : null,
    },
    units: {
      precipitationSumMm: 'mm per day', temperatureMaxC: '°C', temperatureMinC: '°C',
      windSpeedMaxKph: 'km/h', windGustsMaxKph: 'km/h', weatherCode: 'WMO code (most severe of the day)',
    },
    dataType: 'reanalysis',
    note: 'Reanalysis (a model reconstruction on a 9 to 25 km grid), not weather-station observations. Days without data are null.',
    retrievedAt: new Date().toISOString(),
    disclaimer: WEATHER_DISCLAIMER,
    attribution: `${OPEN_METEO_ATTRIBUTION}; contains modified Copernicus Climate Change Service information`,
    attributionUrl: OPEN_METEO_LINK,
  };
  if (archiveCache.size > 200) archiveCache.delete(archiveCache.keys().next().value as string);
  archiveCache.set(key, { data: result, expiresAt: Date.now() + ARCHIVE_TTL_MS });
  return result;
}

// ─── Polling job ────────────────────────────────────────────────────────────────

let weatherPollInProgress = false;
let weatherJobScheduled = false;

/**
 * Scheduled polling job: fetches weather for all hubs and stores snapshots.
 * Prevents overlapping executions.
 */
export async function pollAllHubsWeather(): Promise<{ polled: number; errors: number }> {
  if (weatherPollInProgress) {
    logger.warn('Weather polling job already in progress, skipping overlapping execution');
    return { polled: 0, errors: 0 };
  }

  weatherPollInProgress = true;
  const startedAt = new Date();
  const job = await JobRun.create({
    jobName: 'weather-polling-sync',
    startedAt,
    status: 'running',
  });

  let polled = 0;
  let errors = 0;

  try {
    for (const hub of hubsData.stations) {
      try {
        const result = await getStationWeather(hub.code);
        if (result && !result.stale) {
          polled++;
        } else {
          errors++;
        }
      } catch {
        errors++;
      }
    }

    job.finishedAt = new Date();
    job.status = errors === 0 ? 'success' : 'failed';
    job.metadata = {
      polled,
      errors,
      totalHubs: hubsData.stations.length,
      durationMs: job.finishedAt.getTime() - startedAt.getTime(),
    };
    if (errors) job.error = `${errors} of ${hubsData.stations.length} hubs had no fresh weather`;
    await job.save();

    logger.info(`Weather polling job completed: ${polled} refreshed, ${errors} fallback/stale`);
    return { polled, errors };
  } catch (err: any) {
    job.finishedAt = new Date();
    job.status = 'failed';
    job.error = err?.message || 'Weather polling failed';
    await job.save();
    throw err;
  } finally {
    weatherPollInProgress = false;
  }
}

/**
 * Initialize 30-minute weather polling scheduler (Asia/Kolkata).
 * Ensures registration occurs exactly once per process.
 */
export function initWeatherPollingJob(): void {
  if (weatherJobScheduled) {
    logger.warn('Weather polling job already scheduled, skipping duplicate registration');
    return;
  }
  weatherJobScheduled = true;

  // Poll every 30 minutes
  cron.schedule(
    '*/30 * * * *',
    async () => {
      try {
        await pollAllHubsWeather();
      } catch (err: any) {
        logger.error('Scheduled weather polling failed:', { message: err?.message });
      }
    },
    {
      scheduled: true,
      timezone: 'Asia/Kolkata',
    }
  );

  logger.info('Weather polling job scheduled: */30 * * * * (Asia/Kolkata)');
}
