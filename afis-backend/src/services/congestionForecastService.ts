/**
 * congestionForecastService.ts
 * Congestion Forecasting for Stations
 * Time-series forecasting of station throughput and congestion
 */

import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import Station from '../models/Station';
import Alert from '../models/Alert';
import CacheService from './cacheService';
import logger from '../utils/logger';

export interface CongestionForecastInput {
  station: string;
  hoursAhead?: number; // Default 24
  granularity?: 'hourly' | 'daily'; // Default hourly
}

export interface CongestionDataPoint {
  timestamp: Date;
  predictedCongestion: number; // 0-100 scale
  confidenceInterval: {
    lower: number;
    upper: number;
  };
  predictedThroughput: number; // Wagons/hour
  bottleneckRisk: 'low' | 'medium' | 'high' | 'critical';
  recommendation: string;
}

export interface CongestionForecastResult {
  station: string;
  forecastHorizon: number; // Hours
  granularity: 'hourly' | 'daily';
  generatedAt: Date;
  currentCongestion: number;
  occupancyRate?: number;
  yardCapacity?: number;
  currentThroughput: number;
  forecast: CongestionDataPoint[];
  summary: {
    peakCongestionTime: Date | null;
    maxCongestion: number;
    avgCongestion: number;
    criticalPeriods: number;
    recommendation: string;
  };
  dataSource: string;
}

export class CongestionForecastService {
  /**
   * Forecast station congestion
   */
  static async forecastCongestion(input: CongestionForecastInput): Promise<CongestionForecastResult> {
    const station = input.station;
    if (!station || typeof station !== 'string' || !station.trim()) {
      throw new Error('Station parameter must be a non-empty string');
    }

    const hoursAhead = Math.max(1, Math.min(168, Number(input.hoursAhead) || 24));
    const granularity = input.granularity || 'hourly';

    try {
      const cacheKey = `congestion:forecast:${station.trim().toUpperCase()}:${hoursAhead}:${granularity}`;
      const cached = await CacheService.get<CongestionForecastResult>(cacheKey);
      if (cached) return cached;

      // 1. Get historical throughput
      const historical = await this.getHistoricalThroughput(station, granularity);

      // 2. Get current state with verified yard capacity and track occupancy
      const currentState = await this.getCurrentState(station);

      // 3. Get scheduled arrivals (in-transit rakes heading to station)
      const scheduledArrivals = await this.getScheduledArrivals(station, hoursAhead);

      // 4. Generate forecast
      const forecast = this.generateForecast(
        historical,
        currentState,
        scheduledArrivals,
        hoursAhead,
        granularity,
        station
      );

      // 5. Compute summary
      const summary = this.computeSummary(forecast);

      const result: CongestionForecastResult = {
        station,
        forecastHorizon: hoursAhead,
        granularity,
        generatedAt: new Date(),
        currentCongestion: currentState.congestion,
        occupancyRate: currentState.occupancyRate,
        yardCapacity: currentState.yardCapacity,
        currentThroughput: currentState.throughput,
        forecast,
        summary,
        dataSource: historical.sampleSize > 0 ? 'MongoDB historical + scheduled' : 'Heuristic baseline',
      };

      await CacheService.set(cacheKey, result, 900); // 15 min cache
      return result;
    } catch (error) {
      logger.error('Error forecasting congestion:', error);
      throw error;
    }
  }

  /**
   * Get historical throughput from MongoDB
   */
  private static async getHistoricalThroughput(
    station: string,
    granularity: 'hourly' | 'daily'
  ): Promise<{
    hourlyPattern: number[]; // 24 values for hourly, 7 for daily
    avgThroughput: number;
    peakHours: number[];
    sampleSize: number;
  }> {
    const days = 30;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const field = granularity === 'hourly' ? { $hour: '$createdAt' } : { $dayOfWeek: '$createdAt' };

    const pipeline: any[] = [
      {
        $match: {
          $or: [
            { sourceStation: { $regex: station, $options: 'i' } },
            { destinationStation: { $regex: station, $options: 'i' } },
          ],
          createdAt: { $gte: cutoff },
        },
      },
      {
        $group: {
          _id: field,
          count: { $sum: 1 },
        },
      },
      {
        $sort: { _id: 1 },
      },
    ];

    const agg = await FreightRequest.aggregate(pipeline);
    const size = granularity === 'hourly' ? 24 : 7;
    const pattern = new Array(size).fill(0);
    let total = 0;

    for (const record of agg) {
      const idx = record._id;
      if (idx >= 0 && idx < size) {
        pattern[idx] = record.count;
        total += record.count;
      }
    }

    const avgThroughput = total / size;
    const peakCount = Math.max(...pattern);
    const peakHours = pattern
      .map((v, i) => ({ v, i }))
      .filter(x => x.v >= peakCount * 0.8)
      .map(x => x.i);

    return {
      hourlyPattern: pattern,
      avgThroughput,
      peakHours,
      sampleSize: total,
    };
  }

  /**
   * Get current state of station yard occupancy and congestion
   *
   * Infrastructure occupancy formula:
   *   Occupancy (%) = ((Current On-Station Inventory + In-Transit Arrivals) / Documented Yard Capacity) * 100
   *
   * Yard Capacity is pulled from Station.yardCapacity (wagons). If unknown or unrecorded,
   * falls back to the standard Indian Railways divisional yard baseline of 100 wagons.
   */
  private static async getCurrentState(station: string): Promise<{
    congestion: number;
    occupancyRate: number;
    yardCapacity: number;
    throughput: number;
    availableWagons: number;
    inTransitToStation: number;
    currentInventory: number;
    alertCreated: boolean;
  }> {
    const now = new Date();
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const escapedStation = station.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 1. Look up Station document for physical yard capacity
    let stationDoc = null;
    try {
      stationDoc = await Station.findOne({
        $or: [
          { code: { $regex: `^${escapedStation}$`, $options: 'i' } },
          { name: { $regex: `^${escapedStation}$`, $options: 'i' } },
        ],
      });
    } catch (err: any) {
      logger.warn(`Could not query Station model for yard capacity: ${err.message}`);
    }

    const yardCapacity =
      stationDoc?.yardCapacity && stationDoc.yardCapacity > 0
        ? stationDoc.yardCapacity
        : 100; // Standard IR divisional yard baseline (wagons)

    // 2. Count wagons currently physically residing at the station
    let currentInventory = 0;
    try {
      currentInventory = await Wagon.countDocuments({
        $or: [
          { currentStation: { $regex: `^${escapedStation}$`, $options: 'i' } },
          { currentLocation: { $regex: `^${escapedStation}$`, $options: 'i' } },
        ],
        status: { $in: ['available', 'assigned', 'maintenance'] },
      });
    } catch {
      currentInventory = 0;
    }

    // 3. Count in-transit freight requests arriving at this station
    let inTransit = 0;
    try {
      inTransit = await FreightRequest.countDocuments({
        destinationStation: { $regex: `^${escapedStation}$`, $options: 'i' },
        status: 'in-transit',
      });
    } catch {
      inTransit = 0;
    }

    // 4. Requests in last hour (throughput)
    let recentRequests = 0;
    try {
      recentRequests = await FreightRequest.countDocuments({
        $or: [
          { sourceStation: { $regex: `^${escapedStation}$`, $options: 'i' } },
          { destinationStation: { $regex: `^${escapedStation}$`, $options: 'i' } },
        ],
        createdAt: { $gte: hourAgo },
      });
    } catch {
      recentRequests = 0;
    }

    // 5. Total available wagons in network (for backward compatibility)
    let availableWagons = 0;
    try {
      availableWagons = await Wagon.countDocuments({ status: 'available' });
    } catch {
      availableWagons = 0;
    }

    // 6. Calculate verified track and yard occupancy
    const occupiedUnits = currentInventory + inTransit;
    const occupancyRate = Math.round((occupiedUnits / yardCapacity) * 100);
    const congestion = Math.min(100, Math.max(0, occupancyRate));

    // 7. Trigger congestion alert when occupancy >= 85%, avoiding duplicate alerts
    let alertCreated = false;
    if (occupancyRate >= 85) {
      const hourBucket = now.toISOString().slice(0, 13); // e.g. "2026-10-19T00"
      const dedupeKey = `CONGESTION_${station.trim().toUpperCase()}_${hourBucket}`;
      try {
        const existingAlert = await Alert.findOne({ dedupeKey, isResolved: false });
        if (!existingAlert) {
          await Alert.create({
            message: `High occupancy warning: Station ${station.trim().toUpperCase()} track and yard occupancy at ${occupancyRate}% (exceeds 85% threshold).`,
            severity: occupancyRate >= 95 ? 'critical' : 'warning',
            category: 'route',
            relatedEntity: 'Station',
            relatedEntityId: stationDoc?._id,
            dedupeKey,
            timestamp: now,
          });
          alertCreated = true;
        }
      } catch (alertErr: any) {
        // Ignore duplicate key collision (Mongo error 11000) from concurrent runs
        if (alertErr.code !== 11000) {
          logger.warn(`Failed to create congestion alert: ${alertErr.message}`);
        }
      }
    }

    return {
      congestion,
      occupancyRate,
      yardCapacity,
      throughput: recentRequests,
      availableWagons,
      inTransitToStation: inTransit,
      currentInventory,
      alertCreated,
    };
  }

  /**
   * Get scheduled arrivals (in-transit rakes heading to station)
   */
  private static async getScheduledArrivals(station: string, hoursAhead: number): Promise<Array<{
    arrivalHour: number;
    count: number;
  }>> {
    const now = new Date();
    const future = new Date(now.getTime() + hoursAhead * 60 * 60 * 1000);

    // In-transit requests to this station
    const inTransit = await FreightRequest.find({
      destinationStation: { $regex: station, $options: 'i' },
      status: 'in-transit',
    }).select('estimatedDelivery createdAt');

    const arrivals: Record<number, number> = {};
    const inTransitList = Array.isArray(inTransit) ? inTransit : [];

    for (const req of inTransitList) {
      const eta = req.estimatedDelivery || (req.createdAt ? new Date(req.createdAt.getTime() + 24 * 60 * 60 * 1000) : new Date(now.getTime() + 12 * 60 * 60 * 1000));
      if (eta >= now && eta <= future) {
        const hourIndex = Math.floor((eta.getTime() - now.getTime()) / (60 * 60 * 1000));
        arrivals[hourIndex] = (arrivals[hourIndex] || 0) + 1;
      }
    }

    return Object.entries(arrivals).map(([hour, count]) => ({
      arrivalHour: parseInt(hour),
      count,
    }));
  }

  /**
   * Generate forecast
   */
  private static generateForecast(
    historical: { hourlyPattern: number[]; avgThroughput: number; peakHours: number[]; sampleSize: number },
    currentState: { congestion: number; throughput: number; availableWagons: number; inTransitToStation: number },
    scheduledArrivals: Array<{ arrivalHour: number; count: number }>,
    hoursAhead: number,
    granularity: 'hourly' | 'daily',
    station: string
  ): CongestionDataPoint[] {
    const forecast: CongestionDataPoint[] = [];
    const now = new Date();
    const pattern = historical.hourlyPattern;
    const avgThroughput = historical.avgThroughput;

    for (let i = 0; i < hoursAhead; i++) {
      const timestamp = new Date(now.getTime() + i * 60 * 60 * 1000);
      const hourOfDay = timestamp.getHours();

      // Base congestion from historical pattern
      const historicalValue = pattern[hourOfDay] || avgThroughput;
      let baseCongestion = historical.sampleSize > 0
        ? Math.min(100, (historicalValue / (avgThroughput * 2 + 1)) * 100)
        : currentState.congestion;

      // Add scheduled arrivals impact
      const arrivalImpact = scheduledArrivals
        .filter(a => Math.abs(a.arrivalHour - i) <= 1)
        .reduce((sum, a) => sum + a.count, 0);

      const scheduledCongestion = Math.min(40, arrivalImpact * 10);

      // Time-of-day multiplier
      const timeMultiplier = this.getTimeMultiplier(hourOfDay);

      let predictedCongestion = Math.round((baseCongestion + scheduledCongestion) * timeMultiplier);

      // Clamp to 0-100
      predictedCongestion = Math.max(0, Math.min(100, predictedCongestion));

      // Confidence interval (wider further out)
      const uncertainty = 5 + i * 1.5;
      const confidenceInterval = {
        lower: Math.max(0, predictedCongestion - uncertainty),
        upper: Math.min(100, predictedCongestion + uncertainty),
      };

      const predictedThroughput = Math.round((avgThroughput / 24) * timeMultiplier * 10) / 10;

      const bottleneckRisk = this.getBottleneckRisk(predictedCongestion);

      const recommendation = this.getRecommendation(predictedCongestion, hourOfDay, bottleneckRisk);

      forecast.push({
        timestamp,
        predictedCongestion,
        confidenceInterval,
        predictedThroughput,
        bottleneckRisk,
        recommendation,
      });
    }

    return forecast;
  }

  /**
   * Get time multiplier based on hour of day
   */
  private static getTimeMultiplier(hour: number): number {
    // Peak hours: 6-10 AM, 4-8 PM
    if (hour >= 6 && hour <= 10) return 1.3;
    if (hour >= 16 && hour <= 20) return 1.25;
    if (hour >= 22 || hour <= 4) return 0.7;
    return 1.0;
  }

  /**
   * Get bottleneck risk level
   */
  private static getBottleneckRisk(congestion: number): 'low' | 'medium' | 'high' | 'critical' {
    if (congestion <= 30) return 'low';
    if (congestion <= 55) return 'medium';
    if (congestion <= 80) return 'high';
    return 'critical';
  }

  /**
   * Get recommendation based on congestion
   */
  private static getRecommendation(congestion: number, hour: number, risk: string): string {
    if (risk === 'critical') {
      return 'Reroute incoming rakes or delay dispatch to avoid bottleneck';
    }
    if (risk === 'high') {
      return 'Increase yard capacity or prioritize high-value freight';
    }
    if (risk === 'medium') {
      if (hour >= 6 && hour <= 10) {
        return 'Schedule non-critical movements outside peak window';
      }
      return 'Monitor capacity; prepare contingency if trend continues';
    }
    return 'Normal operations; no action required';
  }

  /**
   * Compute summary
   */
  private static computeSummary(forecast: CongestionDataPoint[]): CongestionForecastResult['summary'] {
    if (forecast.length === 0) {
      return {
        peakCongestionTime: null,
        maxCongestion: 0,
        avgCongestion: 0,
        criticalPeriods: 0,
        recommendation: 'No forecast data available',
      };
    }

    let maxCongestion = 0;
    let peakTime: Date | null = null;
    let sum = 0;
    let criticalCount = 0;

    for (const point of forecast) {
      sum += point.predictedCongestion;
      if (point.predictedCongestion > maxCongestion) {
        maxCongestion = point.predictedCongestion;
        peakTime = point.timestamp;
      }
      if (point.bottleneckRisk === 'critical') criticalCount++;
    }

    const avgCongestion = Math.round(sum / forecast.length);

    let recommendation = 'Operations normal';
    if (criticalCount > 0) {
      recommendation = `${criticalCount} critical congestion period(s) predicted - activate contingency plan`;
    } else if (maxCongestion > 80) {
      recommendation = 'High congestion expected - monitor and prepare capacity';
    } else if (avgCongestion > 50) {
      recommendation = 'Moderate congestion - optimize yard operations';
    }

    return {
      peakCongestionTime: peakTime,
      maxCongestion,
      avgCongestion,
      criticalPeriods: criticalCount,
      recommendation,
    };
  }
}

export default CongestionForecastService;