import axios from 'axios';
import WeatherSnapshot from '../models/WeatherSnapshot';
import { calculateWeatherRiskScore, WEATHER_DISCLAIMER } from '../config/riskThresholds';
import {
  getStationWeather, getCorridorWeather, clearWeatherMemoryCache, selectCurrentHour,
  getHistoricalWeather, validateHistoryRange, WeatherUnavailableError, MAX_HISTORY_DAYS,
} from '../services/weatherService';
import isoTimeResponse from '../../tests/fixtures/open_meteo_sample.json';
import { forecastResponse, hourStart } from './helpers/openMeteo';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const calm = { temperature_2m: 28.4, precipitation: 0, wind_speed_10m: 12.2, wind_gusts_10m: 22.4, weather_code: 0 };

beforeEach(async () => {
  await WeatherSnapshot.deleteMany({});
  clearWeatherMemoryCache();
  jest.clearAllMocks();
  mockedAxios.get.mockReset();
});

describe('Weather Intelligence & Risk Engine', () => {
  describe('calculateWeatherRiskScore', () => {
    test('normal conditions yield low risk score (0)', () => {
      const result = calculateWeatherRiskScore({
        precipMm: 0,
        windGustsKph: 15,
        visibilityMeters: 10000,
        tempC: 28,
      });

      expect(result.riskScore).toBe(0);
      expect(result.riskTier).toBe('LOW');
      expect(result.disclaimer).toBe(WEATHER_DISCLAIMER);
    });

    test('moderate rainfall (15 mm/h) assigns 35 points and MODERATE tier', () => {
      const result = calculateWeatherRiskScore({
        precipMm: 15,
        windGustsKph: 20,
        visibilityMeters: 8000,
        tempC: 25,
      });

      expect(result.riskScore).toBe(35);
      expect(result.riskTier).toBe('MODERATE');
    });

    test('severe weather (torrential rain + gale wind gusts) triggers SEVERE tier', () => {
      const result = calculateWeatherRiskScore({
        precipMm: 35, // 50 pts
        windGustsKph: 95, // 40 pts
        visibilityMeters: 800, // 10 pts
        tempC: 30,
      });

      expect(result.riskScore).toBe(100);
      expect(result.riskTier).toBe('SEVERE');
    });

    test('extreme temperature (>46°C) adds 10 thermal rail expansion risk points', () => {
      const result = calculateWeatherRiskScore({
        precipMm: 0,
        windGustsKph: 10,
        tempC: 48,
      });

      expect(result.riskScore).toBe(10);
      expect(result.factors.temperatureScore).toBe(10);
    });
  });

  describe('getStationWeather with Open-Meteo Ingestion', () => {
    test('requests Unix times in GMT and uses the forecast hour that contains now, not hour 0', async () => {
      const storm = { temperature_2m: 31, precipitation: 18.5, wind_speed_10m: 25, wind_gusts_10m: 30, weather_code: 61 };
      const response = forecastResponse(storm, calm);
      mockedAxios.get.mockResolvedValueOnce({ status: 200, data: response });

      const weather = await getStationWeather('Mumbai');
      expect(weather).toEqual(expect.objectContaining({
        available: true, stale: false, ageMinutes: 0, precipitationMm: 18.5, temperature: 31, windGustsKph: 30, weatherCode: 61,
        riskScore: 35, riskTier: 'MODERATE', dataType: 'forecast', observationType: 'model-forecast',
        attribution: expect.stringContaining('Open-Meteo.com'), attributionUrl: 'https://open-meteo.com/', disclaimer: WEATHER_DISCLAIMER,
      }));
      expect(weather?.forecastFor?.getTime()).toBe(response.currentHourEnd * 1000);
      expect(weather?.forecastFor!.getTime()).toBeGreaterThanOrEqual(Date.now() - 1000);

      const params = mockedAxios.get.mock.calls[0][1]?.params;
      expect(params).toEqual(expect.objectContaining({ timeformat: 'unixtime', timezone: 'GMT', forecast_days: 2 }));
      // The located OpenStreetMap station (Mumbai Central), not the hubs.json city point.
      expect(weather?.location?.source).toBe('osm-station');
      expect([params.longitude, params.latitude]).not.toEqual([72.8777, 19.076]);

      const saved = await WeatherSnapshot.findOne({ stationCode: 'BCT' }).lean();
      expect(saved).toEqual(expect.objectContaining({ tempC: 31, precipMm: 18.5, windGustsKph: 30, weatherCode: 61, locationSource: 'osm-station' }));
      expect(saved?.forecastFor.getTime()).toBe(response.currentHourEnd * 1000);
    });

    test('treats ISO-string times (no timeformat=unixtime) as a malformed response, never as local time', () => {
      expect(() => selectCurrentHour(isoTimeResponse.hourly, Math.floor(Date.now() / 1000))).toThrow(/Malformed/);
    });

    test('rejects a response without a forecast hour covering now, or with a missing value for it', () => {
      const old = forecastResponse(calm, calm, Date.now() - 6 * 3_600_000);
      expect(() => selectCurrentHour(old.hourly, Math.floor(Date.now() / 1000))).toThrow(/no forecast hour covering/);
      const gap = forecastResponse(calm);
      const i = gap.hourly.time.indexOf(gap.currentHourEnd);
      (gap.hourly.wind_gusts_10m as Array<number | null>)[i] = null;
      expect(() => selectCurrentHour(gap.hourly, Math.floor(Date.now() / 1000))).toThrow(/wind_gusts_10m missing/);
    });

    test('falls back to the latest snapshot, marked stale, when Open-Meteo answers 429', async () => {
      const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);
      await WeatherSnapshot.create({
        stationCode: 'BCT',
        forecastFor: fifteenMinutesAgo,
        precipMm: 12,
        windKph: 25,
        tempC: 31,
        riskScore: 35,
        fetchedAt: fifteenMinutesAgo,
      });
      mockedAxios.get.mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 429'), { response: { status: 429 } }));

      const weather = await getStationWeather('Mumbai');
      expect(weather?.stale).toBe(true);
      expect(weather?.available).toBe(true);
      expect(weather?.ageMinutes).toBeGreaterThanOrEqual(14);
      expect(weather?.precipitationMm).toBe(12);
      expect(weather?.riskTier).toBe('MODERATE');
    });

    test('with no snapshot, a failure gives "unavailable" with no values (never 25 °C / LOW)', async () => {
      mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { hourly: { time: [] } } });
      const weather = await getStationWeather('Mumbai');
      expect(weather).toEqual(expect.objectContaining({
        available: false, stale: true, temperature: null, precipitationMm: null, windGustsKph: null,
        riskScore: null, riskTier: 'UNKNOWN', fetchedAt: null, ageMinutes: null,
      }));
      expect(weather?.unavailableReason).toMatch(/no earlier snapshot/);
      expect(await WeatherSnapshot.countDocuments()).toBe(0);
    });

    test('returns null for unknown station', async () => {
      const weather = await getStationWeather('UnknownFictionalStation');
      expect(weather).toBeNull();
    });
  });

  describe('getCorridorWeather', () => {
    test('correctly identifies bottleneck / highest risk station on corridor', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({ status: 200, data: forecastResponse({ temperature_2m: 25, precipitation: 0, wind_speed_10m: 10, wind_gusts_10m: 15, weather_code: 0 }) })
        .mockResolvedValueOnce({ status: 200, data: forecastResponse({ temperature_2m: 32, precipitation: 35, wind_speed_10m: 65, wind_gusts_10m: 70, weather_code: 95 }) });

      const corridor = await getCorridorWeather(['Mumbai', 'Surat']);
      expect(corridor.stations).toHaveLength(2);
      expect(corridor.highestRiskStation).toBe('Surat');
      expect(corridor.corridorRiskScore).toBe(80);
      expect(corridor.corridorRiskTier).toBe('SEVERE');
      expect(corridor.weatherRiskApplied).toBe(true);
      expect(corridor.disclaimer).toBe(WEATHER_DISCLAIMER);
    });

    test('a station without weather is not counted as low risk, and stops the penalty being applied', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({ status: 200, data: forecastResponse({ temperature_2m: 30, precipitation: 20, wind_speed_10m: 20, wind_gusts_10m: 25, weather_code: 63 }) })
        .mockRejectedValueOnce(new Error('ETIMEDOUT'));
      const corridor = await getCorridorWeather(['Mumbai', 'Surat']);
      expect(corridor.stations.map((s) => s.available)).toEqual([true, false]);
      expect(corridor.corridorRiskScore).toBe(35);
      expect(corridor.hasStaleData).toBe(true);
      expect(corridor.weatherRiskApplied).toBe(false);
      expect(corridor.weatherPenalty).toBe(0);
    });
  });

  describe('Historical weather (Open-Meteo archive)', () => {
    const now = new Date('2026-10-26T10:00:00Z');
    test('validates the requested range', () => {
      expect(validateHistoryRange('2026-10-01', '2026-10-20', now)).toBeNull();
      expect(validateHistoryRange('2026-10-1', '2026-10-20', now)).toMatch(/YYYY-MM-DD/);
      expect(validateHistoryRange('2026-02-30', '2026-03-02', now)).toMatch(/YYYY-MM-DD/);
      expect(validateHistoryRange('2026-10-20', '2026-10-01', now)).toMatch(/after end/);
      expect(validateHistoryRange('2026-10-01', '2026-10-26', now)).toMatch(/yesterday or earlier/);
      expect(validateHistoryRange('1939-12-31', '1940-01-02', now)).toMatch(/1940-01-01/);
      expect(validateHistoryRange('2024-01-01', '2025-12-31', now)).toMatch(`${MAX_HISTORY_DAYS} days`);
    });

    test('returns daily reanalysis with a summary, labelled as reanalysis, and caches it', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: {
          daily: {
            time: ['2026-10-01', '2026-10-02', '2026-10-03'],
            precipitation_sum: [0, 12.4, null],
            temperature_2m_max: [32.1, 29.5, null],
            temperature_2m_min: [25.2, 24.8, null],
            wind_speed_10m_max: [14.2, 22.1, null],
            wind_gusts_10m_max: [30.2, 48.6, null],
            weather_code: [1, 63, null],
          },
        },
      });
      const h = await getHistoricalWeather('Mumbai', '2026-10-01', '2026-10-03');
      expect(h).toEqual(expect.objectContaining({ stationCode: 'BCT', dataType: 'reanalysis', timezone: 'Asia/Kolkata', start: '2026-10-01', end: '2026-10-03' }));
      expect(h?.summary).toEqual({ days: 3, daysWithData: 2, totalPrecipitationMm: 12.4, daysWithAtLeast2_5mm: 1, wettestDay: { date: '2026-10-02', precipitationSumMm: 12.4 }, maxGustKph: 48.6 });
      expect(h?.days[2]).toEqual(expect.objectContaining({ date: '2026-10-03', precipitationSumMm: null }));
      expect(h?.note).toMatch(/not weather-station observations/);
      const params = mockedAxios.get.mock.calls[0][1]?.params;
      expect(mockedAxios.get.mock.calls[0][0]).toBe('https://archive-api.open-meteo.com/v1/archive');
      expect(params).toEqual(expect.objectContaining({ start_date: '2026-10-01', end_date: '2026-10-03', timezone: 'Asia/Kolkata' }));
      await getHistoricalWeather('BCT', '2026-10-01', '2026-10-03');
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    test('reports invalid ranges (400), rate limits and malformed answers (503) without inventing days', async () => {
      await expect(getHistoricalWeather('Mumbai', '2026-10-05', '2026-10-01')).rejects.toMatchObject({ status: 400 });
      expect(await getHistoricalWeather('Atlantis', '2026-10-01', '2026-10-02')).toBeNull();
      mockedAxios.get.mockRejectedValueOnce(Object.assign(new Error('429'), { response: { status: 429 } }));
      await expect(getHistoricalWeather('Mumbai', '2026-09-01', '2026-09-02')).rejects.toThrow(/rate limit/);
      mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { daily: { time: ['2026-09-03'] } } });
      const err = await getHistoricalWeather('Mumbai', '2026-09-03', '2026-09-04').catch((e) => e);
      expect(err).toBeInstanceOf(WeatherUnavailableError);
      expect(err.message).toMatch(/Malformed/);
    });
  });

  test('hour helper sanity: the selected hour ends within the next hour', () => {
    const r = forecastResponse(calm);
    expect(r.currentHourEnd - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(3600);
    expect(r.currentHourEnd).toBeGreaterThanOrEqual(hourStart());
  });

  describe('Weather Polling Scheduler Lifecycle', () => {
    test('initWeatherPollingJob registers scheduler idempotently', () => {
      const { initWeatherPollingJob } = require('../services/weatherService');
      expect(() => initWeatherPollingJob()).not.toThrow();
      // Calling second time should not throw and should safely skip duplicate registration
      expect(() => initWeatherPollingJob()).not.toThrow();
    });
  });
});
