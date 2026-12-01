import { Request, Response, NextFunction } from 'express';
import {
  predictDemand,
  getHistoricalDemand,
  getTopDemandStations,
} from '../services/demandPredictionService';
import { mlClient } from '../services/mlClient';
import Forecast from '../models/Forecast';
import ModelRun from '../models/ModelRun';
import { sendSuccess, sendError } from '../utils/apiResponse';
import logger from '../utils/logger';

export const getDemandPrediction = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const station = (req.query.station as string) || 'Mumbai';
    const commodity = (req.query.commodity as string) || 'Coal';
    const monthsAhead = parseInt(req.query.monthsAhead as string) || 3;

    if (monthsAhead > 12) {
      sendError(res, 'monthsAhead cannot exceed 12', 400);
      return;
    }

    const [baselinePredictions, historical, topStations] = await Promise.all([
      predictDemand(station, commodity, monthsAhead),
      getHistoricalDemand(station, commodity),
      getTopDemandStations(),
    ]);

    const seriesKey = `${station}:${commodity}`;
    const realHistoryPoints = (historical || [])
      .filter(
        (h) =>
          (h.dataSource === 'MongoDB bookings' || h.dataSource === 'data.gov.in') &&
          Number(h.actualDemand || 0) > 0
      )
      .map((h, i) => ({
        date: (h as any).month || (h as any).date || `2024-${String(i + 1).padStart(2, '0')}-01`,
        value: Number(h.actualDemand || 0),
      }));

    let predictions = baselinePredictions;
    let mlMeta: Record<string, any> = {
      model: 'Linear Regression Baseline',
      confidenceScore: 50.0,
      lowConfidence: true,
      status: 'insufficient_data',
      dataSource: 'baseline-estimate',
      message: `Fewer than 6 operational observations available (${realHistoryPoints.length} found). Using conservative baseline.`,
    };

    if (realHistoryPoints.length >= 6) {
      try {
        const mlResult = await mlClient.forecast({
          seriesKey,
          history: realHistoryPoints,
          horizon: monthsAhead,
        });

        if (mlResult.status === 'insufficient_data') {
          mlMeta = {
            model: mlResult.model || 'Linear Regression Baseline',
            confidenceScore: mlResult.confidenceScore || 50.0,
            lowConfidence: true,
            status: 'insufficient_data',
            dataSource: 'baseline-estimate',
            message: mlResult.message || 'Insufficient operational observations for ML forecast.',
          };
        } else {
          // Persist forecast to MongoDB
          await Forecast.findOneAndUpdate(
            { seriesKey, model: mlResult.model, horizon: mlResult.horizon },
            {
              seriesKey,
              model: mlResult.model,
              horizon: mlResult.horizon,
              points: mlResult.points,
              intervals: { confidence80: true, confidence95: true },
              dataSource: 'real-operational',
              historyObservationsCount: realHistoryPoints.length,
            },
            { upsert: true, new: true }
          );

          predictions = mlResult.points.map((p) => ({
            month: p.date,
            station,
            commodity,
            predictedDemand: p.predicted,
            actualDemand: p.actual || 0,
            confidence: (mlResult.confidenceScore || 80.0) / 100.0,
            lowerBound: p.lower80 ?? Math.max(0, p.predicted * 0.85),
            upperBound: p.upper80 ?? p.predicted * 1.15,
            dataSource: 'real-operational',
          }));

          mlMeta = {
            model: mlResult.model,
            confidenceScore: mlResult.confidenceScore,
            lowConfidence: mlResult.lowConfidence,
            status: mlResult.status,
            dataSource: 'real-operational',
            backtestMetrics: mlResult.backtestMetrics,
          };
        }
      } catch (mlErr: any) {
        logger.warn(`ML forecast service call failed, falling back to baseline: ${mlErr.message}`);
        mlMeta = {
          model: 'Linear Regression Baseline',
          confidenceScore: 50.0,
          lowConfidence: true,
          status: 'fallback_heuristic',
          dataSource: 'heuristic-baseline',
          message: 'ML service unavailable; using verifiable heuristic baseline.',
        };
      }
    }

    sendSuccess(res, {
      predictions,
      historical,
      topStations,
      meta: {
        station,
        commodity,
        monthsAhead,
        ...mlMeta,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const trainDemandModel = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { station, commodity } = req.body;

    if (!station || !commodity) {
      sendError(res, 'station and commodity are required', 400);
      return;
    }

    const seriesKey = `${station}:${commodity}`;
    const historical = await getHistoricalDemand(station, commodity);
    const realHistoryPoints = (historical || [])
      .filter(
        (h) =>
          (h.dataSource === 'MongoDB bookings' || h.dataSource === 'data.gov.in') &&
          Number(h.actualDemand || 0) > 0
      )
      .map((h, i) => ({
        date: (h as any).month || (h as any).date || `2024-${String(i + 1).padStart(2, '0')}-01`,
        value: Number(h.actualDemand || 0),
      }));

    const dataPoints = realHistoryPoints.length;

    if (dataPoints < 6) {
      sendSuccess(
        res,
        {
          model: {
            station,
            commodity,
            trainedAt: new Date().toISOString(),
            accuracy: null,
            trainingDataPoints: dataPoints,
            algorithm: 'None',
            status: 'insufficient_data',
            dataSource: 'baseline-estimate',
            note: `Insufficient historical observations (${dataPoints} available, minimum 6 required).`,
          },
        },
        'Insufficient real data for advanced ML training'
      );
      return;
    }

    try {
      const trainRes = await mlClient.train({
        seriesKey,
        history: realHistoryPoints,
      });

      // Persist model run to MongoDB
      await ModelRun.create({
        task: 'demand_forecast',
        algorithm: trainRes.selectedModel,
        trainedAt: new Date(trainRes.trainedAt),
        trainWindow: {
          start: realHistoryPoints[0]?.date || new Date().toISOString(),
          end: realHistoryPoints[realHistoryPoints.length - 1]?.date || new Date().toISOString(),
          sampleCount: dataPoints,
        },
        MAE: trainRes.metrics.MAE,
        RMSE: trainRes.metrics.RMSE,
        MAPE: trainRes.metrics.MAPE,
        backtestFolds: trainRes.metrics.folds,
        dataSource: 'real-operational',
        status: 'success',
      });

      const accuracy = Math.max(10.0, 100.0 - trainRes.metrics.MAPE);

      sendSuccess(
        res,
        {
          model: {
            station,
            commodity,
            trainedAt: trainRes.trainedAt,
            accuracy: accuracy.toFixed(2),
            trainingDataPoints: dataPoints,
            algorithm: trainRes.selectedModel,
            metrics: trainRes.metrics,
            dataSource: 'real-operational',
            status: 'trained',
            note: `Trained and rolling-origin evaluated on ${dataPoints} months of operational observations.`,
          },
        },
        'Demand model updated from real booking data'
      );
    } catch (mlErr: any) {
      logger.error(`ML training failed: ${mlErr.message}`);
      sendError(res, `Model training failed: ${mlErr.message}`, 503);
    }
  } catch (error) {
    next(error);
  }
};