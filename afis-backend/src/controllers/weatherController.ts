import { Request, Response, NextFunction } from 'express';
import { getStationWeather, getCorridorWeather, getHistoricalWeather, WeatherUnavailableError } from '../services/weatherService';
import { sendSuccess, sendError } from '../utils/apiResponse';

/**
 * GET /api/weather/history/:station?start=YYYY-MM-DD&end=YYYY-MM-DD
 * Daily historical weather (Open-Meteo archive, reanalysis) for a station hub, at most 366 days,
 * ending yesterday or earlier.
 */
export async function getHistoricalWeatherController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { start, end } = req.query;
    const history = await getHistoricalWeather(req.params.station, String(start ?? ''), String(end ?? ''));
    if (!history) {
      sendError(res, `Station ${req.params.station} not found in monitored railway hubs`, 404);
      return;
    }
    res.set('Cache-Control', 'private, max-age=3600');
    sendSuccess(res, history, 'Historical weather retrieved');
  } catch (err) {
    if (err instanceof WeatherUnavailableError) {
      sendError(res, err.message, err.status);
      return;
    }
    next(err);
  }
}

/**
 * GET /api/weather/station/:station
 * Retrieve weather and operational risk assessment for a specific station hub.
 */
export async function getStationWeatherController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { station } = req.params;
    if (!station) {
      sendError(res, 'Station code or name is required', 400);
      return;
    }

    const weather = await getStationWeather(station);
    if (!weather) {
      sendError(res, `Station ${station} not found in monitored railway hubs`, 404);
      return;
    }

    sendSuccess(res, weather, 'Station weather retrieved successfully');
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/weather/corridor
 * Retrieve weather conditions and risk bottleneck score along an entire transit corridor.
 * Query parameter: ?stations=Mumbai,Surat,Ahmedabad
 */
export async function getCorridorWeatherController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const stationsQuery = req.query.stations as string;
    if (!stationsQuery) {
      sendError(res, 'Query parameter "stations" is required (comma-separated)', 400);
      return;
    }

    const stationList = stationsQuery
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (stationList.length === 0) {
      sendError(res, 'At least one valid station must be specified', 400);
      return;
    }

    const corridor = await getCorridorWeather(stationList);
    sendSuccess(res, corridor, 'Corridor weather evaluated successfully');
  } catch (err) {
    next(err);
  }
}
