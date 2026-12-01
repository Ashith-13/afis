import { Request, Response, NextFunction } from 'express';
import Route from '../models/Route';
import Wagon from '../models/Wagon';
import SimulationRun from '../models/SimulationRun';
import { mlClient } from '../services/mlClient';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { emitSimulationProgress } from '../websocket/socketServer';
import logger from '../utils/logger';

const store = new Map<string, { status: string; result: unknown; startedAt: Date }>();

/**
 * @openapi
 * /api/simulation/run:
 *   post:
 *     tags:
 *       - Simulation
 *     summary: Run digital twin simulation
 *     description: Execute a predictive simulation for a route with real wagon/route data
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SimulationRequest'
 *     responses:
 *       200:
 *         description: Simulation completed
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         simulation:
 *                           $ref: '#/components/schemas/SimulationResult'
 *                         usedRealRoute:
 *                           type: boolean
 *                         usedRealWagons:
 *                           type: boolean
 *                         routeFromDB:
 *                           type: object
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
export const runSimulationController = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { source, destination, wagonCount, speedMultiplier, scenario, seed } = req.body;
    if (!source || !destination) {
      sendError(res, 'Source and destination required', 400);
      return;
    }
    if (typeof source !== 'string' || typeof destination !== 'string') {
      sendError(res, 'Source and destination must be strings', 400);
      return;
    }
    if (source.trim().toUpperCase() === destination.trim().toUpperCase()) {
      sendError(res, 'Source and destination cannot be identical', 400);
      return;
    }
    if (wagonCount !== undefined) {
      if (typeof wagonCount !== 'number' || !Number.isInteger(wagonCount) || wagonCount <= 0 || wagonCount > 100) {
        sendError(res, 'wagonCount must be a positive integer between 1 and 100', 400);
        return;
      }
    }
    if (speedMultiplier !== undefined) {
      if (typeof speedMultiplier !== 'number' || isNaN(speedMultiplier) || speedMultiplier <= 0 || speedMultiplier > 10) {
        sendError(res, 'speedMultiplier must be a positive number up to 10', 400);
        return;
      }
    }
    const validScenarios = ['normal', 'weather_delay', 'congestion', 'maintenance', 'loco_failure'];
    if (scenario !== undefined && !validScenarios.includes(scenario)) {
      sendError(res, `Invalid scenario '${scenario}'. Must be one of: ${validScenarios.join(', ')}`, 400);
      return;
    }
    if (seed !== undefined) {
      if (typeof seed !== 'number' || !Number.isInteger(seed)) {
        sendError(res, 'seed must be an integer', 400);
        return;
      }
    }

    // ── Gap 3 fix: Pull real route from MongoDB ──────────────────────────────
    const savedRoute = await Route.findOne({ source, destination });
    const realDistance = savedRoute?.totalDistance || null;
    const realPath = savedRoute?.optimizedPath || null;

    // ── Pull real wagons from MongoDB (available/assigned ones) ──────────────
    const dbWagons = await Wagon.find({ status: { $in: ['available', 'assigned', 'in-transit'] } })
      .limit(wagonCount || 3)
      .select('_id wagonNumber');

    const realWagons = dbWagons.map(w => ({
      id: (w._id as any).toString(),
      number: w.wagonNumber,
    }));

    // Run simulation via SimPy ML client
    let result: any;
    try {
      result = await mlClient.simulate({
        source,
        destination,
        scenario: scenario || 'normal',
        seed: seed ?? 42,
        speedMultiplier: speedMultiplier || 1.0,
        wagonCount: wagonCount || 3,
        routePath: realPath?.map((p: any) => p.station || p),
        totalDistance: realDistance || undefined,
        wagons: realWagons.length > 0 ? realWagons : undefined,
      });
    } catch (mlErr: any) {
      logger.error(`Python SimPy simulation service call failed: ${mlErr.message}`);
      sendError(res, 'SimPy simulation engine unavailable', 503);
      return;
    }

    // Explicitly handle disconnected or infeasible route simulations
    if (result.status === 'route_disconnected' || result.found === false) {
      sendError(
        res,
        `Infeasible simulation: Route between ${source} and ${destination} is disconnected in network graph.`,
        400,
        { simulation: result, infeasible: true }
      );
      return;
    }

    // Persist simulation run to MongoDB
    await SimulationRun.create({
      simulationId: result.simulationId,
      scenario: req.body.scenario || 'normal',
      seed: req.body.seed ?? 42,
      inputs: { source, destination, wagonCount, speedMultiplier },
      steps: result.steps,
      KPIs: result.summary,
      dataSource: 'simulated',
    });

    store.set(result.simulationId, {
      status: 'completed',
      result,
      startedAt: new Date(),
    });

    // Emit simulation start event
    emitSimulationProgress({
      simulationId: result.simulationId,
      step: 0,
      totalSteps: result.summary.stopsCount,
      status: 'running',
      progress: 0,
      message: 'Simulation started',
    });

    // Simulate progress updates
    for (let i = 1; i <= result.summary.stopsCount; i++) {
      setTimeout(() => {
        emitSimulationProgress({
          simulationId: result.simulationId,
          step: i,
          totalSteps: result.summary.stopsCount,
          currentStation: result.routePath[i] || result.routePath[result.routePath.length - 1],
          status: i === result.summary.stopsCount ? 'completed' : 'running',
          progress: Math.round((i / result.summary.stopsCount) * 100),
          message: `Step ${i} of ${result.summary.stopsCount}: ${result.routePath[i] || 'Destination'}`,
        });
      }, i * 2000);
    }

    sendSuccess(res, {
      simulation: result,
      usedRealRoute: !!savedRoute,
      usedRealWagons: realWagons.length > 0,
      routeFromDB: savedRoute
        ? { id: savedRoute._id, totalDistance: savedRoute.totalDistance, stops: savedRoute.optimizedPath?.length }
        : null,
    }, 'Simulation completed');

  } catch (e) { next(e); }
};

/**
 * @openapi
 * /api/simulation/status:
 *   get:
 *     tags:
 *       - Simulation
 *     summary: Get simulation status
 *     description: Retrieve status of recent simulations or specific simulation by ID
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: query
 *         schema:
 *           type: string
 *         description: Simulation ID (optional)
 *     responses:
 *       200:
 *         description: Simulation status retrieved
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         simulations:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               simulationId:
 *                                 type: string
 *                               status:
 *                                 type: string
 *                               result:
 *                                 type: object
 *                               startedAt:
 *                                 type: string
 *                               format: date-time
 *                         totalRun:
 *                           type: integer
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
export const getSimulationStatus = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { id } = req.query;
    if (id && store.has(id as string)) {
      sendSuccess(res, store.get(id as string)!);
      return;
    }
    sendSuccess(res, {
      simulations: Array.from(store.entries())
        .map(([k, v]) => ({ simulationId: k, ...v }))
        .slice(-10),
      totalRun: store.size,
    });
  } catch (e) { next(e); }
};