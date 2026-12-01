/**
 * Unit tests for DigitalTwinService
 * Target: 80% coverage
 */

import { runSimulation, SimulationResult, SimulationStep } from './digitalTwinService';
import { dijkstra } from './routeOptimizationService';

// Mock dependencies
jest.mock('./routeOptimizationService');

const mockDijkstra = dijkstra as jest.MockedFunction<typeof dijkstra>;

describe('DigitalTwinService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-06-15T10:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('runSimulation', () => {
    it('should run simulation with default parameters', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi');

      expect(result).toHaveProperty('simulationId');
      expect(result.simulationId).toMatch(/^SIM-\d+$/);
      expect(result.source).toBe('Mumbai');
      expect(result.destination).toBe('Delhi');
      expect(result.totalDistance).toBe(1384);
      expect(result.steps).toBeInstanceOf(Array);
      expect(result.steps.length).toBeGreaterThan(0);
      expect(result.routePath).toEqual(['Mumbai', 'Delhi']);
      expect(result.dataSource).toContain('Dijkstra');
    });

    it('should use custom wagon count', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 5);

      expect(result.steps.length).toBeGreaterThan(0);
      // With 5 wagons and 11 steps (0-10), we should have 5 * 11 = 55 steps
      const uniqueWagons = new Set(result.steps.map(s => s.wagonId));
      expect(uniqueWagons.size).toBeLessThanOrEqual(5);
    });

    it('should use custom speed multiplier', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 3, 2.0); // 2x speed

      // Time should be halved with 2x speed
      expect(result.totalTimeMinutes).toBeLessThan(3322);
    });

    it('should use real wagons when provided', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const realWagons = [
        { id: 'W001', number: 'WGN-001' },
        { id: 'W002', number: 'WGN-002' },
        { id: 'W003', number: 'WGN-003' },
        { id: 'W004', number: 'WGN-004' },
      ];

      const result = runSimulation('Mumbai', 'Delhi', 2, 1.0, realWagons);

      const usedWagonIds = new Set(result.steps.map(s => s.wagonId));
      expect(usedWagonIds.size).toBe(2);
      expect(usedWagonIds.has('W001')).toBe(true);
      expect(usedWagonIds.has('W002')).toBe(true);
    });

    it('should use real distance when provided', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 3, 1.0, undefined, 1500);

      expect(result.totalDistance).toBe(1500);
      expect(result.dataSource).toContain('MongoDB saved route');
    });

    it('should use real path when provided', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const realPath = [
        { station: 'Mumbai', distanceFromPrevious: 0 },
        { station: 'Surat', distanceFromPrevious: 284 },
        { station: 'Vadodara', distanceFromPrevious: 131 },
        { station: 'Ahmedabad', distanceFromPrevious: 100 },
        { station: 'Delhi', distanceFromPrevious: 950 },
      ];

      const result = runSimulation('Mumbai', 'Delhi', 3, 1.0, undefined, 1500, realPath);

      expect(result.routePath).toEqual(['Mumbai', 'Surat', 'Vadodara', 'Ahmedabad', 'Delhi']);
      expect(result.dataSource).toContain('MongoDB saved route');
    });

    it('should handle route not found', () => {
      mockDijkstra.mockReturnValue({
        found: false,
        path: [],
        totalDistance: 0,
        totalTime: 0,
      });

      const result = runSimulation('Mumbai', 'NonExistent');

      expect(result.found === false || result.totalDistance === 0).toBeTruthy();
    });

    it('should include all required step properties', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi');

      for (const step of result.steps) {
        expect(step).toHaveProperty('step');
        expect(step).toHaveProperty('timestamp');
        expect(step).toHaveProperty('wagonId');
        expect(step).toHaveProperty('wagonNumber');
        expect(step).toHaveProperty('location');
        expect(step).toHaveProperty('progressPercent');
        expect(step).toHaveProperty('speedKmh');
        expect(step).toHaveProperty('distanceCovered');
        expect(step).toHaveProperty('remainingDistance');
        expect(step).toHaveProperty('status');
        expect(['moving', 'stopped', 'arrived']).toContain(step.status);
      }
    });

    it('should have correct progression of steps', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi');

      // Check first and last steps
      const firstStep = result.steps[0];
      const lastStep = result.steps[result.steps.length - 1];

      expect(firstStep.step).toBe(0);
      expect(firstStep.progressPercent).toBe(0);
      expect(firstStep.location).toBe('Mumbai');
      expect(firstStep.distanceCovered).toBe(0);
      expect(firstStep.remainingDistance).toBe(1384);

      expect(lastStep.progressPercent).toBe(100);
      expect(lastStep.location).toBe('Delhi');
      expect(lastStep.status).toBe('arrived');
      expect(lastStep.distanceCovered).toBe(1384);
      expect(lastStep.remainingDistance).toBe(0);
    });

    it('should have 11 steps (0-10 inclusive)', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 1);

      const stepsPerWagon = result.steps.filter(s => s.wagonId === result.steps[0].wagonId);
      expect(stepsPerWagon.length).toBe(11);
    });

    it('should include summary with correct properties', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi');

      expect(result.summary).toHaveProperty('avgSpeedKmh');
      expect(result.summary).toHaveProperty('stopsCount');
      expect(result.summary).toHaveProperty('onTime');
      expect(result.summary).toHaveProperty('predictedDelay');
      expect(result.summary).toHaveProperty('routeStops');
      expect(result.summary.avgSpeedKmh).toBeGreaterThan(0);
      expect(result.summary.routeStops).toBe(2);
    });

    it('should limit wagons to available real wagons', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const realWagons = [
        { id: 'W001', number: 'WGN-001' },
      ];

      const result = runSimulation('Mumbai', 'Delhi', 5, 1.0, realWagons);

      const uniqueWagons = new Set(result.steps.map(s => s.wagonId));
      expect(uniqueWagons.size).toBe(1);
    });

    it('should calculate timestamps correctly', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 1);

      const timestamps = result.steps.map(s => new Date(s.timestamp).getTime());
      for (let i = 1; i < timestamps.length; i++) {
        expect(timestamps[i]).toBeGreaterThanOrEqual(timestamps[i - 1]);
      }
    });

    it('should handle stops and delays', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 1);

      const stoppedSteps = result.steps.filter(s => s.status === 'stopped');
      if (stoppedSteps.length > 0) {
        expect(result.summary.stopsCount).toBeGreaterThan(0);
        expect(result.summary.predictedDelay).toBeGreaterThan(0);
        expect(result.totalTimeMinutes).toBeGreaterThan(3322);
      }
    });

    it('should set onTime based on stops and delay', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 1);

      if (result.summary.stopsCount <= 1 && result.summary.predictedDelay <= 15) {
        expect(result.summary.onTime).toBe(true);
      } else {
        expect(result.summary.onTime).toBe(false);
      }
    });

    it('should use default wagons when realWagons is empty', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 3, 1.0, []);

      const wagonNumbers = new Set(result.steps.map(s => s.wagonNumber));
      expect(wagonNumbers.has('WGN-001')).toBe(true);
      expect(wagonNumbers.has('WGN-002')).toBe(true);
      expect(wagonNumbers.has('WGN-003')).toBe(true);
    });

    it('should limit default wagons to wagonCount', () => {
      mockDijkstra.mockReturnValue({
        found: true,
        path: [
          { station: 'Mumbai', distanceFromPrevious: 0, estimatedTimeMinutes: 0 },
          { station: 'Delhi', distanceFromPrevious: 1384, estimatedTimeMinutes: 3322 },
        ],
        totalDistance: 1384,
        totalTime: 3322,
      });

      const result = runSimulation('Mumbai', 'Delhi', 2);

      const wagonNumbers = new Set(result.steps.map(s => s.wagonNumber));
      expect(wagonNumbers.size).toBe(2);
    });
  });
});