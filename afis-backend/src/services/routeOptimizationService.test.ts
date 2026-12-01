/**
 * Unit tests for RouteOptimizationService
 * Target: 80% coverage
 */

import {
  dijkstra,
  getKShortestPaths,
  routeToGeoJSON,
  getStationCoordinates,
  getAllStationCoordinates,
  RouteResult
} from './routeOptimizationService';
jest.mock('../config/hubs.json', () => ({
  stations: [
    { name: 'Mumbai', coordinates: [72.8777, 19.0760] },
    { name: 'Delhi', coordinates: [77.2090, 28.6139] },
    { name: 'Chennai', coordinates: [80.2707, 13.0827] },
    { name: 'Kolkata', coordinates: [88.3639, 22.5726] },
    { name: 'Bengaluru', coordinates: [77.5946, 12.9716] },
    { name: 'Jaipur', coordinates: [75.7873, 26.9124] },
    { name: 'Howrah', coordinates: [88.3426, 22.5958] },
    { name: 'Ahmedabad', coordinates: [72.5714, 23.0225] },
  ],
  verifiedCorridors: [
    { from: 'Mumbai', to: 'Delhi', distanceKm: 1384, distanceSource: 'osm-derived' },
    { from: 'Mumbai', to: 'Chennai', distanceKm: 1335, distanceSource: 'osm-derived' },
    { from: 'Mumbai', to: 'Nagpur', distanceKm: 837, distanceSource: 'osm-derived' },
    { from: 'Nagpur', to: 'Kolkata', distanceKm: 1085, distanceSource: 'osm-derived' },
    { from: 'Delhi', to: 'Kolkata', distanceKm: 1450, distanceSource: 'osm-derived' },
    { from: 'Delhi', to: 'Jaipur', distanceKm: 268, distanceSource: 'osm-derived' },
    { from: 'Chennai', to: 'Bengaluru', distanceKm: 347, distanceSource: 'osm-derived' },
    { from: 'Kolkata', to: 'Howrah', distanceKm: 10, distanceSource: 'osm-derived' },
    { from: 'Jaipur', to: 'Ahmedabad', distanceKm: 677, distanceSource: 'osm-derived' },
    { from: 'Ahmedabad', to: 'Mumbai', distanceKm: 525, distanceSource: 'osm-derived' },
  ],
}));

describe('RouteOptimizationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('dijkstra', () => {
    it('should find shortest path between connected stations', () => {
      const result = dijkstra('Mumbai', 'Delhi');

      expect(result.found).toBe(true);
      expect(result.totalDistance).toBe(1384);
      expect(result.path.length).toBeGreaterThan(0);
      expect(result.path[0].station).toBe('Mumbai');
      expect(result.path[result.path.length - 1].station).toBe('Delhi');
    });

    it('should find path through intermediate stations', () => {
      const result = dijkstra('Mumbai', 'Kolkata');

      expect(result.found).toBe(true);
      expect(result.totalDistance).toBeGreaterThan(0);
      expect(result.path.length).toBeGreaterThan(2);
    });

    it('should return not found for disconnected stations', () => {
      const result = dijkstra('Mumbai', 'NonExistent');

      expect(result.found).toBe(false);
      expect(result.totalDistance).toBe(0);
      expect(result.path).toHaveLength(0);
    });

    it('should return not found when source not in graph', () => {
      const result = dijkstra('NonExistent', 'Delhi');

      expect(result.found).toBe(false);
    });

    it('should calculate correct time estimates', () => {
      const result = dijkstra('Mumbai', 'Delhi');

      expect(result.totalTime).toBeGreaterThan(0);
      // At 25 km/h average: 1384 km / 25 = 55.36 hours = 3322 minutes
      expect(result.totalTime).toBeCloseTo(3322, -2);
    });

    it('should include distanceFromPrevious for each node', () => {
      const result = dijkstra('Mumbai', 'Delhi');

      for (let i = 1; i < result.path.length; i++) {
        expect(result.path[i].distanceFromPrevious).toBeGreaterThan(0);
        expect(result.path[i].estimatedTimeMinutes).toBeGreaterThan(0);
      }
    });
  });

  describe('getKShortestPaths', () => {
    it('should return k alternative paths', async () => {
      const results = await getKShortestPaths('Mumbai', 'Kolkata', 3);

      expect(results.length).toBeGreaterThan(0);
      expect(results.length).toBeLessThanOrEqual(3);

      for (const result of results) {
        expect(result.found).toBe(true);
        expect(result.path.length).toBeGreaterThan(0);
        expect(result.geojson).toBeDefined();
        expect(result.geojson!.type).toBe('LineString');
      }
    });

    it('should return empty array for disconnected stations', async () => {
      const results = await getKShortestPaths('Mumbai', 'NonExistent', 3);
      expect(results).toHaveLength(0);
    });

    it('should return at least 1 path when k > available paths', async () => {
      const results = await getKShortestPaths('Mumbai', 'Delhi', 5);
      // There's only 1 direct path in our test graph
      expect(results.length).toBeGreaterThanOrEqual(1);
    });

  });

  describe('routeToGeoJSON', () => {
    it('should convert route path to GeoJSON LineString', () => {
      const path = [
        { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
        { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
      ];

      const geojson = routeToGeoJSON(path);

      expect(geojson.type).toBe('LineString');
      expect(geojson.coordinates).toHaveLength(2);
      expect(geojson.coordinates[0]).toEqual([72.8777, 19.0760]);
      expect(geojson.coordinates[1]).toEqual([77.2090, 28.6139]);
    });

    it('should skip stations without coordinates', () => {
      const path = [
        { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
        { station: 'UnknownStation', distanceFromPrevious: 100, estimatedTimeMinutes: 240 },
        { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
      ];

      const geojson = routeToGeoJSON(path);

      expect(geojson.coordinates).toHaveLength(2);
      expect(geojson.coordinates[0]).toEqual([72.8777, 19.0760]);
      expect(geojson.coordinates[1]).toEqual([77.2090, 28.6139]);
    });

    it('should return empty coordinates for unknown stations', () => {
      const path = [
        { station: 'Unknown1', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
        { station: 'Unknown2', distanceFromPrevious: 100, estimatedTimeMinutes: 240 },
      ];

      const geojson = routeToGeoJSON(path);

      expect(geojson.coordinates).toHaveLength(0);
    });
  });

  describe('getStationCoordinates', () => {
    it('should return coordinates for known stations', () => {
      const coords = getStationCoordinates('Mumbai');
      expect(coords).toEqual([72.8777, 19.0760]);
    });

    it('should return null for unknown stations', () => {
      const coords = getStationCoordinates('NonExistent');
      expect(coords).toBeNull();
    });
  });

  describe('getAllStationCoordinates', () => {
    it('should return all station coordinates', () => {
      const coords = getAllStationCoordinates();

      expect(coords).toHaveProperty('Mumbai');
      expect(coords).toHaveProperty('Delhi');
      expect(coords).toHaveProperty('Chennai');
      expect(coords.Mumbai).toEqual([72.8777, 19.0760]);
    });
  });
});