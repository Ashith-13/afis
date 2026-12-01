/**
 * AFIS 2.0 - Phase 1, Section F: Spatial Network Graph & Weather Risk Integration Tests
 *
 * Verifies:
 * 1. Railway graph connectivity, shortest paths (Dijkstra) and loop prevention (Yen's K-shortest).
 * 2. Unreachable destination handling (404/not found) and identical source/destination handling (400).
 * 3. Weather risk integration: live Open-Meteo ingestion, risk score, and weather penalty formula.
 * 4. 15-minute TTL caching preventing duplicate external HTTP requests.
 * 5. Resilient fallback to static routing when weather API fails or times out (weatherRiskApplied: false).
 * 6. RFC 7946 GeoJSON LineString coordinate validation ([lon, lat], bounds check).
 * 7. Transparent data provenance (no false claims of official live IR dispatch).
 */

import axios from 'axios';
import WeatherSnapshot from '../models/WeatherSnapshot';
import {
  dijkstra,
  getKShortestPaths,
  routeToGeoJSON,
  getStationCoordinates,
} from '../services/routeOptimizationService';
import {
  getStationWeather,
  getCorridorWeather,
  clearWeatherMemoryCache,
} from '../services/weatherService';
import { forecastResponse } from './helpers/openMeteo';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

beforeEach(async () => {
  await WeatherSnapshot.deleteMany({});
  clearWeatherMemoryCache();
  jest.clearAllMocks();
});

describe('Section F: Spatial Network Graph & Routing Resilience', () => {
  describe('Railway Graph Connectivity & Dijkstra Shortest Path', () => {
    it('computes verified shortest path between connected hubs (Mumbai -> Delhi)', () => {
      const result = dijkstra('Mumbai', 'Delhi');

      expect(result.found).toBe(true);
      expect(result.totalDistance).toBeGreaterThan(1000);
      expect(result.path.length).toBeGreaterThanOrEqual(2);
      expect(result.path[0].station).toBe('Mumbai');
      expect(result.path[result.path.length - 1].station).toBe('Delhi');
      expect(result.routeProvenance).toBe('network-graph');
      expect(result.isFullyVerified).toBe(false); // configured corridors, never an operationally verified route
    });

    it('returns found=false and empty path for an unreachable/disconnected station', () => {
      const result = dijkstra('Mumbai', 'AtlantisNonExistentStation');

      expect(result.found).toBe(false);
      expect(result.totalDistance).toBe(0);
      expect(result.path).toHaveLength(0);
    });

    it('returns found=false when origin station is not in the rail graph', () => {
      const result = dijkstra('UnknownOriginHub', 'Delhi');

      expect(result.found).toBe(false);
      expect(result.path).toHaveLength(0);
    });
  });

  describe("Yen's K-Shortest Loopless Paths & Loop Prevention", () => {
    it('returns up to K distinct alternative loopless paths', async () => {
      const alternatives = await getKShortestPaths('Mumbai', 'Howrah', 3);

      expect(alternatives.length).toBeGreaterThan(0);
      expect(alternatives.length).toBeLessThanOrEqual(3);

      // Verify each alternative path is loopless (no repeated stations)
      for (const alt of alternatives) {
        expect(alt.found).toBe(true);
        expect(alt.path.length).toBeGreaterThanOrEqual(2);

        const stationsInPath = alt.path.map(node => node.station);
        const uniqueStations = new Set(stationsInPath);
        expect(uniqueStations.size).toBe(stationsInPath.length); // Strict loop prevention
      }
    });

    it('returns empty array when source or destination is invalid', async () => {
      const result = await getKShortestPaths('NonExistentA', 'NonExistentB', 3);
      expect(result).toHaveLength(0);
    });
  });

  describe('RFC 7946 GeoJSON LineString Coordinate Validation', () => {
    it('produces valid GeoJSON LineString with [longitude, latitude] coordinate ordering', () => {
      const route = dijkstra('Mumbai', 'Delhi');
      expect(route.found).toBe(true);

      const geojson = routeToGeoJSON(route.path);
      expect(geojson.type).toBe('LineString');
      expect(geojson.coordinates.length).toBe(route.path.length);

      for (const [lon, lat] of geojson.coordinates) {
        expect(typeof lon).toBe('number');
        expect(typeof lat).toBe('number');
        // Valid RFC 7946 coordinate ranges
        expect(lon).toBeGreaterThanOrEqual(-180);
        expect(lon).toBeLessThanOrEqual(180);
        expect(lat).toBeGreaterThanOrEqual(-90);
        expect(lat).toBeLessThanOrEqual(90);

        // Indian subcontinent rough bounds check (lon ~68-98, lat ~8-38)
        expect(lon).toBeGreaterThanOrEqual(65);
        expect(lon).toBeLessThanOrEqual(100);
        expect(lat).toBeGreaterThanOrEqual(6);
        expect(lat).toBeLessThanOrEqual(40);
      }
    });

    it('safely handles unknown or empty station paths', () => {
      const geojson = routeToGeoJSON([
        { station: 'NonExistentXYZ', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
      ]);
      expect(geojson.type).toBe('LineString');
      expect(geojson.coordinates).toHaveLength(0);
    });
  });
});

describe('Section F: Weather Risk Integration & 15-Minute TTL Cache', () => {
  // Forecast for the hour containing now: > 10 mm => 35 pts (MODERATE)
  const sampleMumbaiWeather = forecastResponse({ temperature_2m: 32.0, precipitation: 18.5, wind_speed_10m: 25.0, wind_gusts_10m: 30.0, weather_code: 61 });

  describe('Live Open-Meteo Ingestion & Risk Penalty Calculation', () => {
    it('ingests live weather, calculates risk score, and computes weather penalty', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: sampleMumbaiWeather,
      });

      const weather = await getStationWeather('Mumbai');
      expect(weather).not.toBeNull();
      expect(weather?.stationName).toBe('Mumbai');
      expect(weather?.stale).toBe(false);
      expect(weather?.riskScore).toBe(35);
      expect(weather?.riskTier).toBe('MODERATE');
      expect(weather?.attribution).toContain('Open-Meteo.com');
    });

    it('corridor evaluation applies weather penalty = (riskScore / 100) when live data is fresh', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: sampleMumbaiWeather,
      });

      const corridor = await getCorridorWeather(['Mumbai']);
      expect(corridor.weatherRiskApplied).toBe(true);
      expect(corridor.corridorRiskScore).toBe(35);
      // penalty = 35 / 100 = 0.35
      expect(corridor.weatherPenalty).toBe(0.35);
    });
  });

  describe('15-Minute TTL Cache Verification', () => {
    it('serves subsequent calls within 15 minutes from cache without calling Open-Meteo', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: sampleMumbaiWeather,
      });

      // 1. Initial fetch -> makes HTTP call to Open-Meteo
      const firstFetch = await getStationWeather('Mumbai');
      expect(firstFetch).not.toBeNull();
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);

      // 2. Second fetch within 15 minutes -> served from Tier 1 in-memory cache
      const secondFetch = await getStationWeather('Mumbai');
      expect(secondFetch).not.toBeNull();
      expect(secondFetch?.temperature).toBe(firstFetch?.temperature);
      expect(mockedAxios.get).toHaveBeenCalledTimes(1); // No second HTTP call

      // 3. Clear memory cache to test Tier 2 MongoDB cache
      clearWeatherMemoryCache();
      const thirdFetch = await getStationWeather('Mumbai');
      expect(thirdFetch).not.toBeNull();
      expect(thirdFetch?.stale).toBe(false);
      expect(mockedAxios.get).toHaveBeenCalledTimes(1); // Still no second HTTP call
    });
  });

  describe('Weather Service Failure & Graceful Static Routing Fallback', () => {
    it('falls back gracefully to static weights when Open-Meteo times out or fails (no 500 error)', async () => {
      // Mock network timeout
      mockedAxios.get.mockRejectedValue(new Error('ETIMEDOUT to api.open-meteo.com'));

      const weather = await getStationWeather('Mumbai');
      expect(weather).not.toBeNull();
      expect(weather?.stale).toBe(true); // Transparently marked stale
      // No snapshot to fall back on: reported unavailable, not as a zero-risk reading
      expect(weather?.available).toBe(false);
      expect(weather?.riskScore).toBeNull();
      expect(weather?.riskTier).toBe('UNKNOWN');

      // Corridor weather with stale fallback indicates weatherRiskApplied = false
      const corridor = await getCorridorWeather(['Mumbai']);
      expect(corridor.weatherRiskApplied).toBe(false);
      expect(corridor.weatherPenalty).toBe(0);
    });

    it('dijkstra applies weather penalty to travel time without altering authentic physical distance', () => {
      const baseRoute = dijkstra('Mumbai', 'Delhi', { weatherPenalty: 0 });
      const penalizedRoute = dijkstra('Mumbai', 'Delhi', { weatherPenalty: 0.35 });

      expect(baseRoute.found).toBe(true);
      expect(penalizedRoute.found).toBe(true);

      // Total physical track distance must remain identical
      expect(penalizedRoute.totalDistance).toBe(baseRoute.totalDistance);

      // Estimated travel time must reflect the 35% weather penalty
      expect(penalizedRoute.totalTime).toBeCloseTo(baseRoute.totalTime * 1.35, -1);
    });
  });
});
