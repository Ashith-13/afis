import { Request, Response, NextFunction } from 'express';
import { validationResult } from 'express-validator';

import Route from '../models/Route';

import {
  dijkstra,
  routeToGeoJSON,
  getAllStationCoordinates,
  getStationCoordinates as getStationCoords,
  getElevationProfile as getElevation,
  getKShortestPaths,
} from '../services/routeOptimizationService';

import { getCorridorWeather } from '../services/weatherService';
import { loadPlanningNetwork } from '../services/planningNetwork';
import { resolveStationName } from '../services/geoService';

import {
  sendSuccess,
  sendError,
} from '../utils/apiResponse';

import logger from '../utils/logger';

/**
 * POST /api/routes/optimize
 *
 * Railway-first optimization.
 *
 * IMPORTANT:
 * Railway distance comes from the railway graph.
 * OpenRouteService driving-car is road routing and is not used
 * to overwrite railway distance.
 */
export const optimizeRoute = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      sendError(
        res,
        'Validation failed',
        400,
        errors.array()
      );
      return;
    }

    const {
      source,
      destination,
      trafficFactor = 1.0,
      applyWeatherRisk = true,
    } = req.body;

    if (!source || !destination) {
      sendError(
        res,
        'Source and destination are required',
        400
      );
      return;
    }

    if (source === destination) {
      sendError(
        res,
        'Source and destination cannot be the same',
        400
      );
      return;
    }

    const normalizedTrafficFactor =
      Number(trafficFactor);

    if (
      !Number.isFinite(
        normalizedTrafficFactor
      ) ||
      normalizedTrafficFactor <= 0
    ) {
      sendError(
        res,
        'trafficFactor must be a positive number',
        400
      );
      return;
    }

    /**
     * Safely evaluate corridor weather with graceful fallback.
     */
    let weatherSummary: any = null;
    let weatherRiskApplied = false;
    let weatherPenalty = 0;

    if (applyWeatherRisk !== false) {
      try {
        const summary = await getCorridorWeather([source, destination]);
        if (summary && summary.weatherRiskApplied) {
          weatherSummary = summary;
          weatherRiskApplied = true;
          weatherPenalty = summary.weatherPenalty;
        } else if (summary) {
          weatherSummary = summary;
          weatherRiskApplied = false;
          weatherPenalty = 0;
        }
      } catch (err: any) {
        logger.warn(
          `Corridor weather retrieval failed for ${source}->${destination}: ${err?.message}. Falling back to static routing.`
        );
        weatherRiskApplied = false;
        weatherPenalty = 0;
      }
    }

    /**
     * Primary railway route (incorporates weather penalty if applied), on the planning network:
     * the same graph and distances as the planning assessment and the OR-Tools allocation run.
     */
    const { graph, summary: network } = await loadPlanningNetwork();
    const result = dijkstra(
      resolveStationName(source) || source,
      resolveStationName(destination) || destination,
      { weatherPenalty: weatherRiskApplied ? weatherPenalty : 0, graph }
    );

    if (!result.found) {
      sendError(
        res,
        `No route found between ${source} and ${destination}`,
        404
      );
      return;
    }

    /**
     * Railway distance from the actual route graph.
     *
     * DO NOT replace this with ORS driving distance.
     */
    const totalDistance =
      result.totalDistance;

    const avgSpeedKmph = 25;
    const weatherMultiplier = 1 + (weatherRiskApplied ? weatherPenalty : 0);

    const adjustedTime = Math.round(
      (totalDistance / avgSpeedKmph) *
        60 *
        normalizedTrafficFactor *
        weatherMultiplier
    );

    const optimizedPath =
      result.path.map(
        node => ({
          station: node.station,
          distanceFromPrevious:
            node.distanceFromPrevious,
          estimatedTimeMinutes:
            Math.round(
              node.distanceFromPrevious /
                avgSpeedKmph *
                60 *
                normalizedTrafficFactor *
                weatherMultiplier
            ),
        })
      );

    const geojson =
      routeToGeoJSON(
        optimizedPath
      );

    /**
     * Save/update route.
     */
    let route =
      await Route.findOne({
        source,
        destination,
      });

    if (!route) {
      route =
        await Route.create({
          source,
          destination,
          optimizedPath,
          totalDistance,
          estimatedTime:
            adjustedTime,
          trafficFactor:
            normalizedTrafficFactor,
          status: 'active',
          delayMinutes: 0,
        });
    } else {
      route.optimizedPath =
        optimizedPath;

      route.totalDistance =
        totalDistance;

      route.estimatedTime =
        adjustedTime;

      route.trafficFactor =
        normalizedTrafficFactor;

      route.status =
        route.status === 'delayed'
          ? 'delayed'
          : 'active';

      await route.save();
    }

    logger.info(
      `Route optimized: ${source} -> ${destination} | ` +
      `${totalDistance} km | ${adjustedTime} min | weatherRiskApplied=${weatherRiskApplied}`
    );

    sendSuccess(
      res,
      {
        route,
        // Station points joined in order (schematic); /api/geo/path gives the mapped track geometry.
        geojson,
        pathStations: optimizedPath.map((n) => n.station),
        network,
        optimization: {
          pathFound: true,
          stops:
            optimizedPath.length,
          totalDistance,
          estimatedTimeMinutes:
            adjustedTime,
          estimatedTimeHours:
            Number(
              adjustedTime / 60
            ).toFixed(1),
          dataSource:
            `Dijkstra on ${network.label}`,
          avgSpeedKmph,
          trafficFactor:
            normalizedTrafficFactor,
          weatherRiskApplied,
          corridorRiskScore: weatherSummary ? weatherSummary.corridorRiskScore : 0,
          corridorRiskTier: weatherSummary ? weatherSummary.corridorRiskTier : 'LOW',
          weatherPenalty,
          weatherDisclaimer: weatherSummary?.disclaimer || 'Open-Meteo live weather integration with 15m TTL cache',
          attribution: weatherSummary?.attribution || 'Weather data from Open-Meteo under CC-BY 4.0',
        },
      },
      'Route optimized'
    );
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/routes
 */
export const getAllRoutes = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const page = Math.max(
      1,
      parseInt(
        req.query.page as string,
        10
      ) || 1
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        parseInt(
          req.query.limit as string,
          10
        ) || 50
      )
    );

    const skip =
      (page - 1) * limit;

    const [routes, total] =
      await Promise.all([
        Route.find()
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),

        Route.countDocuments(),
      ]);

    sendSuccess(res, {
      routes,
      total,
      page,
      limit,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/routes/stations/coordinates
 */
export const getStationCoordinates = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const coordinates =
      getAllStationCoordinates();

    sendSuccess(res, {
      coordinates,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/routes/stations/:station/coordinate
 */
export const getStationCoordinate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const station =
      req.params.station;

    const coords =
      getStationCoords(station);

    if (!coords) {
      sendError(
        res,
        `Station ${station} not found`,
        404
      );
      return;
    }

    sendSuccess(res, {
      station,
      coordinates: coords,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/routes/elevation/:source/:destination
 */
export const getElevationProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const {
      source,
      destination,
    } = req.params;

    if (!source || !destination) {
      sendError(
        res,
        'Source and destination are required',
        400
      );
      return;
    }

    const profile =
      await getElevation(
        source,
        destination
      );

    if (!profile) {
      sendError(
        res,
        'Elevation data not available for this route',
        404
      );
      return;
    }

    sendSuccess(
      res,
      {
        source,
        destination,
        elevationProfile: profile,
        dataSource:
          'Derived elevation profile',
      },
      'Elevation profile retrieved'
    );
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/routes/alternatives
 */
export const getAlternativeRoutes = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const errors =
      validationResult(req);

    if (!errors.isEmpty()) {
      sendError(
        res,
        'Validation failed',
        400,
        errors.array()
      );
      return;
    }

    const {
      source,
      destination,
      k = 3,
      trafficFactor = 1.0,
      applyWeatherRisk = true,
    } = req.body;

    if (!source || !destination) {
      sendError(
        res,
        'Source and destination are required',
        400
      );
      return;
    }

    if (source === destination) {
      sendError(
        res,
        'Source and destination cannot be the same',
        400
      );
      return;
    }

    const normalizedK = Math.min(
      10,
      Math.max(
        1,
        Math.floor(
          Number(k) || 3
        )
      )
    );

    const normalizedTrafficFactor =
      Number(trafficFactor);

    if (
      !Number.isFinite(
        normalizedTrafficFactor
      ) ||
      normalizedTrafficFactor <= 0
    ) {
      sendError(
        res,
        'trafficFactor must be a positive number',
        400
      );
      return;
    }

    /**
     * Safely evaluate corridor weather with graceful fallback.
     */
    let weatherSummary: any = null;
    let weatherRiskApplied = false;
    let weatherPenalty = 0;

    if (applyWeatherRisk !== false) {
      try {
        const summary = await getCorridorWeather([source, destination]);
        if (summary && summary.weatherRiskApplied) {
          weatherSummary = summary;
          weatherRiskApplied = true;
          weatherPenalty = summary.weatherPenalty;
        } else if (summary) {
          weatherSummary = summary;
          weatherRiskApplied = false;
          weatherPenalty = 0;
        }
      } catch (err: any) {
        logger.warn(
          `Corridor weather retrieval failed for alternatives ${source}->${destination}: ${err?.message}. Falling back to static routing.`
        );
        weatherRiskApplied = false;
        weatherPenalty = 0;
      }
    }

    // Same planning network as the planning assessment and the OR-Tools run.
    const { graph, summary: network } = await loadPlanningNetwork();
    const alternatives =
      await getKShortestPaths(
        resolveStationName(source) || source,
        resolveStationName(destination) || destination,
        normalizedK,
        { weatherPenalty: weatherRiskApplied ? weatherPenalty : 0, graph }
      );

    if (alternatives.length === 0) {
      sendError(
        res,
        `No routes found between ${source} and ${destination}`,
        404
      );
      return;
    }

    const avgSpeedKmph = 25;
    const weatherMultiplier = 1 + (weatherRiskApplied ? weatherPenalty : 0);

    const enrichedAlternatives =
      alternatives.map(
        (alt, idx) => {
          const totalDistance =
            alt.totalDistance;

          const adjustedTime =
            Math.round(
              (totalDistance /
                avgSpeedKmph) *
                60 *
                normalizedTrafficFactor *
                weatherMultiplier
            );

          return {
            route: {
              ...alt,
              path:
                alt.path.map(
                  node => ({
                    station:
                      node.station,
                    distanceFromPrevious:
                      node.distanceFromPrevious,
                    estimatedTimeMinutes:
                      Math.round(
                        node.distanceFromPrevious /
                          avgSpeedKmph *
                          60 *
                          normalizedTrafficFactor *
                          weatherMultiplier
                      ),
                  })
                ),
            },

            geojson:
              routeToGeoJSON(
                alt.path
              ),

            optimization: {
              pathFound: true,
              rank: idx + 1,
              stops:
                alt.path.length,
              totalDistance,
              estimatedTimeMinutes:
                adjustedTime,
              estimatedTimeHours:
                Number(
                  adjustedTime / 60
                ).toFixed(1),
              dataSource:
                `Yen k-shortest paths on ${network.label}`,
              avgSpeedKmph,
              trafficFactor:
                normalizedTrafficFactor,
              weatherRiskApplied,
              corridorRiskScore: weatherSummary ? weatherSummary.corridorRiskScore : 0,
              corridorRiskTier: weatherSummary ? weatherSummary.corridorRiskTier : 'LOW',
              weatherPenalty,
              weatherDisclaimer: weatherSummary?.disclaimer || 'Open-Meteo live weather integration with 15m TTL cache',
              attribution: weatherSummary?.attribution || 'Weather data from Open-Meteo under CC-BY 4.0',
              isPrimary:
                idx === 0,
            },
          };
        }
      );

    sendSuccess(
      res,
      {
        source,
        destination,
        requestedAlternatives:
          normalizedK,
        network,
        alternatives:
          enrichedAlternatives,
      },
      'Alternative routes retrieved'
    );
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/routes/distance-matrix
 *
 * Returns railway distance matrix.
 *
 * This endpoint previously used ORS road distances.
 * It now uses the same railway graph as route optimization.
 */
export const getDistanceMatrix = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const {
      sources,
      destinations,
    } = req.query;

    if (
      typeof sources !== 'string' ||
      typeof destinations !== 'string'
    ) {
      sendError(
        res,
        'Sources and destinations query parameters required',
        400
      );
      return;
    }

    const sourceList =
      sources
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    const destinationList =
      destinations
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    if (
      sourceList.length === 0 ||
      destinationList.length === 0
    ) {
      sendError(
        res,
        'At least one source and destination are required',
        400
      );
      return;
    }

    if (
      sourceList.length > 20 ||
      destinationList.length > 20
    ) {
      sendError(
        res,
        'Maximum 20 sources and 20 destinations allowed',
        400
      );
      return;
    }

    const matrix: Record<
      string,
      Record<
        string,
        {
          distance: number;
          duration: number;
        }
      >
    > = {};

    for (const source of sourceList) {
      matrix[source] = {};

      for (const destination of destinationList) {
        if (source === destination) {
          continue;
        }

        const result =
          dijkstra(
            source,
            destination
          );

        if (result.found) {
          matrix[source][destination] =
            {
              distance:
                result.totalDistance,
              duration:
                result.totalTime,
            };
        }
      }
    }

    sendSuccess(
      res,
      {
        matrix,
        dataSource:
          'Indian Railways distance graph',
        avgSpeedKmph: 25,
      },
      'Distance matrix retrieved'
    );
  } catch (error) {
    next(error);
  }
};

export default {
  optimizeRoute,
  getAllRoutes,
  getStationCoordinates,
  getStationCoordinate,
  getElevationProfile,
  getAlternativeRoutes,
  getDistanceMatrix,
};
