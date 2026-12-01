/**
 * wagonDemandForecastService.ts
 * Wagon Demand Forecasting Service
 * Predicts empty wagon requirements per station using historical patterns and freight bookings
 */

import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import Analytics from '../models/Analytics';
import CacheService from './cacheService';
import logger from '../utils/logger';

export interface WagonDemandForecastInput {
  station: string;
  daysAhead?: number; // Default 7
  wagonType?: string; // Optional filter by wagon type
}

export interface WagonDemandDataPoint {
  date: Date;
  predictedDemand: number; // Number of wagons needed
  confidenceInterval: {
    lower: number;
    upper: number;
  };
  breakdown: {
    byCommodity: Record<string, number>;
    byDestination: Record<string, number>;
    byWagonType: Record<string, number>;
  };
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  recommendation: string;
}

export interface WagonDemandForecastResult {
  station: string;
  forecastHorizonDays: number;
  generatedAt: Date;
  currentAvailability: {
    total: number;
    available: number;
    assigned: number;
    maintenance: number;
    utilizationRate: number;
  };
  forecast: WagonDemandDataPoint[];
  summary: {
    totalWagonsNeeded: number;
    peakDay: Date | null;
    peakDemand: number;
    averageDemand: number;
    shortfallDays: number;
    overallRisk: 'low' | 'medium' | 'high' | 'critical';
    recommendation: string;
  };
  dataSource: string;
}

export class WagonDemandForecastService {
  /**
   * Forecast wagon demand for a station
   */
  static async forecastWagonDemand(input: WagonDemandForecastInput): Promise<WagonDemandForecastResult> {
    const daysAhead = input.daysAhead || 7;
    const station = input.station;
    const wagonType = input.wagonType;

    try {
      const cacheKey = `wagon-demand:${station}:${daysAhead}:${wagonType || 'all'}`;
      const cached = await CacheService.get<WagonDemandForecastResult>(cacheKey);
      if (cached) return cached;

      // 1. Get current wagon availability
      const currentAvailability = await this.getCurrentAvailability(station, wagonType);

      // 2. Get historical booking patterns
      const historicalPatterns = await this.getHistoricalBookingPatterns(station, daysAhead, wagonType);

      // 3. Get pending/approved but not yet in-transit requests
      const pendingDemand = await this.getPendingDemand(station, daysAhead, wagonType);

      // 4. Get seasonal factors
      const seasonalFactors = this.getSeasonalFactors(daysAhead);

      // 5. Get scheduled maintenance impact
      const maintenanceImpact = await this.getMaintenanceImpact(station, wagonType, daysAhead);

      // 6. Generate forecast
      const forecast = this.generateForecast(
        historicalPatterns,
        pendingDemand,
        seasonalFactors,
        maintenanceImpact,
        daysAhead,
        station,
        wagonType
      );

      // 7. Compute summary
      const summary = this.computeSummary(forecast, currentAvailability);

      const result: WagonDemandForecastResult = {
        station,
        forecastHorizonDays: daysAhead,
        generatedAt: new Date(),
        currentAvailability,
        forecast,
        summary,
        dataSource: historicalPatterns.sampleSize > 0 ? 'MongoDB historical + pending bookings' : 'Heuristic baseline',
      };

      await CacheService.set(cacheKey, result, 1800); // 30 min cache
      return result;
    } catch (error) {
      logger.error('Error forecasting wagon demand:', error);
      throw error;
    }
  }

  /**
   * Get current wagon availability
   */
  private static async getCurrentAvailability(station: string, wagonType?: string): Promise<WagonDemandForecastResult['currentAvailability']> {
    const typeFilter = wagonType ? { wagonType } : {};

    const total = await Wagon.countDocuments({ ...typeFilter });
    const available = await Wagon.countDocuments({ ...typeFilter, status: 'available' });
    const assigned = await Wagon.countDocuments({ ...typeFilter, status: 'assigned' });
    const maintenance = await Wagon.countDocuments({ ...typeFilter, status: 'maintenance' });

    const utilizationRate = total > 0 ? Math.round((assigned / total) * 100) : 0;

    return { total, available, assigned, maintenance, utilizationRate };
  }

  /**
   * Get historical booking patterns
   */
  private static async getHistoricalBookingPatterns(
    station: string,
    daysAhead: number,
    wagonType?: string
  ): Promise<{
    dailyAverage: number;
    dailyPattern: number[]; // 7 days (Mon-Sun)
    commodityBreakdown: Record<string, number>;
    destinationBreakdown: Record<string, number>;
    wagonTypeBreakdown: Record<string, number>;
    sampleSize: number;
  }> {
    const days = 60;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const match: any = {
      sourceStation: { $regex: station, $options: 'i' },
      createdAt: { $gte: cutoff },
    };

    if (wagonType) {
      // If wagon type specified, we'd need to join with freight request
      // For now, filter by commodity that typically uses this wagon type
    }

    const pipeline: any[] = [
      { $match: match },
      {
        $group: {
          _id: { dayOfWeek: { $dayOfWeek: '$createdAt' }, commodity: '$commodityType', destination: '$destinationStation' },
          count: { $sum: 1 },
          avgQuantity: { $avg: '$quantity' },
        },
      },
      { $sort: { '_id.dayOfWeek': 1 } },
    ];

    const agg = await FreightRequest.aggregate(pipeline);

    const dailyPattern = new Array(7).fill(0);
    const commodityBreakdown: Record<string, number> = {};
    const destinationBreakdown: Record<string, number> = {};
    const wagonTypeBreakdown: Record<string, number> = {};

    let totalBookings = 0;

    for (const record of agg) {
      const dayOfWeek = record._id.dayOfWeek - 1; // 0-6 (Mon-Sun)
      const estimatedWagons = Math.ceil(record.avgQuantity / this.getWagonCapacity(record._id.commodity, wagonType));

      dailyPattern[dayOfWeek] += estimatedWagons;
      commodityBreakdown[record._id.commodity] = (commodityBreakdown[record._id.commodity] || 0) + estimatedWagons;
      destinationBreakdown[record._id.destination] = (destinationBreakdown[record._id.destination] || 0) + estimatedWagons;
      totalBookings += estimatedWagons;
    }

    // Wagon type breakdown from actual wagon data
    if (!wagonType) {
      const wagonAgg = await Wagon.aggregate([
        { $match: { status: { $in: ['available', 'assigned'] } } },
        { $group: { _id: '$wagonType', count: { $sum: 1 } } },
      ]);
      for (const w of wagonAgg) {
        wagonTypeBreakdown[w._id] = w.count;
      }
    } else {
      wagonTypeBreakdown[wagonType] = await Wagon.countDocuments({ wagonType, status: { $in: ['available', 'assigned'] } });
    }

    const dailyAverage = dailyPattern.reduce((a, b) => a + b, 0) / 7;

    return {
      dailyAverage: Math.round(dailyAverage),
      dailyPattern: dailyPattern.map(Math.round),
      commodityBreakdown,
      destinationBreakdown,
      wagonTypeBreakdown,
      sampleSize: totalBookings,
    };
  }

  /**
   * Get pending demand (approved but not yet in-transit)
   */
  private static async getPendingDemand(
    station: string,
    daysAhead: number,
    wagonType?: string
  ): Promise<Record<number, number>> { // Day index -> wagon count
    const now = new Date();
    const future = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);

    const match: any = {
      sourceStation: { $regex: station, $options: 'i' },
      status: { $in: ['pending', 'approved'] },
      createdAt: { $lte: future },
    };

    const requests = await FreightRequest.find(match).select('quantity commodityType estimatedDelivery preferredDate createdAt');

    const demandByDay: Record<number, number> = {};

    for (const req of requests) {
      // Estimate departure date: if estimatedDelivery exists, work backwards
      // Otherwise use preferredDate, or standard 24h dispatch lead time from creation
      let departureDate: Date;
      if (req.estimatedDelivery) {
        departureDate = new Date(req.estimatedDelivery.getTime() - this.getTransitDays(req.commodityType) * 24 * 60 * 60 * 1000);
      } else if (req.preferredDate) {
        departureDate = new Date(req.preferredDate);
      } else {
        const baseTime = req.createdAt ? new Date(req.createdAt).getTime() : now.getTime();
        departureDate = new Date(Math.max(baseTime + 24 * 60 * 60 * 1000, now.getTime()));
      }

      if (departureDate >= now && departureDate <= future) {
        const dayIndex = Math.floor((departureDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
        const capacity = this.getWagonCapacity(req.commodityType, wagonType);
        const wagonsNeeded = Math.ceil(req.quantity / capacity);
        demandByDay[dayIndex] = (demandByDay[dayIndex] || 0) + wagonsNeeded;
      }
    }

    return demandByDay;
  }

  /**
   * Get seasonal factors for next N days
   */
  private static getSeasonalFactors(daysAhead: number): number[] {
    const now = new Date();
    const factors: number[] = [];

    for (let i = 0; i < daysAhead; i++) {
      const date = new Date(now.getTime() + i * 24 * 60 * 60 * 1000);
      const month = date.getMonth() + 1;
      const dayOfWeek = date.getDay(); // 0=Sun, 6=Sat

      // Base seasonal factor
      let factor = 1.0;
      if (month >= 6 && month <= 9) factor = 1.2;      // Monsoon: coal for power
      else if (month >= 10 && month <= 11) factor = 1.15; // Festive: coal, cement
      else if (month === 12 || month <= 2) factor = 1.1;  // Winter: coal
      else if (month >= 3 && month <= 5) factor = 1.05;   // Summer: stocking

      // Weekend factor (lower industrial activity)
      if (dayOfWeek === 0 || dayOfWeek === 6) factor *= 0.85;

      factors.push(factor);
    }

    return factors;
  }

  /**
   * Get maintenance impact on availability
   */
  private static async getMaintenanceImpact(
    station: string,
    wagonType: string | undefined,
    daysAhead: number
  ): Promise<Record<number, number>> { // Day index -> wagons unavailable
    const now = new Date();
    const future = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);

    const match: any = {
      status: 'maintenance',
      nextMaintenanceDue: { $lte: future },
    };

    if (wagonType) match.wagonType = wagonType;

    const maintenanceWagons = await Wagon.find(match).select('wagonType nextMaintenanceDue estimatedMaintenanceDuration');

    const impactByDay: Record<number, number> = {};

    for (const wagon of maintenanceWagons) {
      const dueDate = wagon.nextMaintenanceDue ? new Date(wagon.nextMaintenanceDue) : new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const startDay = Math.max(0, Math.floor((dueDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
      const duration = wagon.estimatedMaintenanceDuration || 2; // days

      for (let d = startDay; d < startDay + duration && d < daysAhead; d++) {
        impactByDay[d] = (impactByDay[d] || 0) + 1;
      }
    }

    return impactByDay;
  }

  /**
   * Generate forecast
   */
  private static generateForecast(
    historical: {
      dailyAverage: number;
      dailyPattern: number[];
      commodityBreakdown: Record<string, number>;
      destinationBreakdown: Record<string, number>;
      wagonTypeBreakdown: Record<string, number>;
      sampleSize: number;
    },
    pendingDemand: Record<number, number>,
    seasonalFactors: number[],
    maintenanceImpact: Record<number, number>,
    daysAhead: number,
    station: string,
    wagonType?: string
  ): WagonDemandDataPoint[] {
    const forecast: WagonDemandDataPoint[] = [];
    const now = new Date();

    for (let i = 0; i < daysAhead; i++) {
      const date = new Date(now.getTime() + i * 24 * 60 * 60 * 1000);
      const dayOfWeek = date.getDay() === 0 ? 6 : date.getDay() - 1; // Convert to 0=Mon

      // Base demand from historical pattern
      let baseDemand = historical.sampleSize > 0
        ? historical.dailyPattern[dayOfWeek]
        : historical.dailyAverage;

      // Apply seasonal factor
      baseDemand = Math.round(baseDemand * seasonalFactors[i]);

      // Add pending demand
      const pending = pendingDemand[i] || 0;
      baseDemand += pending;

      // Subtract maintenance impact (wagons unavailable)
      const maintenance = maintenanceImpact[i] || 0;
      // Actually, maintenance reduces available wagons, not demand
      // So we track it separately in risk assessment

      // Commodity breakdown for this day
      const commodityBreakdown: Record<string, number> = {};
      for (const [commodity, total] of Object.entries(historical.commodityBreakdown)) {
        const dailyAvg = total / historical.sampleSize * 7;
        commodityBreakdown[commodity] = Math.round(dailyAvg * seasonalFactors[i]);
      }

      // Destination breakdown
      const destinationBreakdown: Record<string, number> = {};
      for (const [dest, total] of Object.entries(historical.destinationBreakdown)) {
        const dailyAvg = total / historical.sampleSize * 7;
        destinationBreakdown[dest] = Math.round(dailyAvg * seasonalFactors[i]);
      }

      // Wagon type breakdown
      const wagonTypeBreakdown: Record<string, number> = {};
      const totalWagons = Object.values(historical.wagonTypeBreakdown).reduce((a, b) => a + b, 0);
      for (const [type, count] of Object.entries(historical.wagonTypeBreakdown)) {
        wagonTypeBreakdown[type] = Math.round((count / totalWagons) * baseDemand);
      }

      // Confidence interval
      const uncertainty = Math.max(2, Math.round(baseDemand * 0.2));
      const confidenceInterval = {
        lower: Math.max(0, baseDemand - uncertainty),
        upper: baseDemand + uncertainty,
      };

      const riskLevel = this.getRiskLevel(baseDemand, maintenance);
      const recommendation = this.getRecommendation(baseDemand, riskLevel, maintenance, dayOfWeek);

      forecast.push({
        date,
        predictedDemand: baseDemand,
        confidenceInterval,
        breakdown: {
          byCommodity: commodityBreakdown,
          byDestination: destinationBreakdown,
          byWagonType: wagonTypeBreakdown,
        },
        riskLevel,
        recommendation,
      });
    }

    return forecast;
  }

  /**
   * Get risk level
   */
  private static getRiskLevel(demand: number, maintenanceImpact: number): 'low' | 'medium' | 'high' | 'critical' {
    if (demand <= 5) return 'low';
    if (demand <= 15) return 'medium';
    if (demand <= 30) return 'high';
    return 'critical';
  }

  /**
   * Get recommendation
   */
  private static getRecommendation(demand: number, risk: string, maintenanceImpact: number, dayOfWeek: number): string {
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const dayName = dayNames[dayOfWeek];

    if (risk === 'critical') {
      return `Critical demand on ${dayName}: Pre-position rakes, request additional wagons from nearby depots`;
    }
    if (risk === 'high') {
      return `High demand on ${dayName}: Schedule additional rake formations, monitor yard capacity`;
    }
    if (risk === 'medium') {
      if (maintenanceImpact > 0) {
        return `Moderate demand on ${dayName} with ${maintenanceImpact} wagon(s) in maintenance - plan around availability`;
      }
      return `Moderate demand on ${dayName}: Standard operations with proactive monitoring`;
    }
    return `Low demand on ${dayName}: Normal operations`;
  }

  /**
   * Compute summary
   */
  private static computeSummary(
    forecast: WagonDemandDataPoint[],
    currentAvailability: WagonDemandForecastResult['currentAvailability']
  ): WagonDemandForecastResult['summary'] {
    if (forecast.length === 0) {
      return {
        totalWagonsNeeded: 0,
        peakDay: null,
        peakDemand: 0,
        averageDemand: 0,
        shortfallDays: 0,
        overallRisk: 'low',
        recommendation: 'No forecast data available',
      };
    }

    let totalDemand = 0;
    let maxDemand = 0;
    let peakDay: Date | null = null;
    let shortfallDays = 0;
    let criticalDays = 0;
    let highDays = 0;

    for (const point of forecast) {
      totalDemand += point.predictedDemand;
      if (point.predictedDemand > maxDemand) {
        maxDemand = point.predictedDemand;
        peakDay = point.date;
      }
      // Check against available wagons
      if (point.predictedDemand > currentAvailability.available) {
        shortfallDays++;
      }
      if (point.riskLevel === 'critical') criticalDays++;
      if (point.riskLevel === 'high') highDays++;
    }

    const averageDemand = Math.round(totalDemand / forecast.length);

    let overallRisk: 'low' | 'medium' | 'high' | 'critical' = 'low';
    if (criticalDays > 0) overallRisk = 'critical';
    else if (highDays > 1) overallRisk = 'high';
    else if (shortfallDays > 0) overallRisk = 'medium';

    let recommendation = 'Operations normal';
    if (overallRisk === 'critical') {
      recommendation = 'CRITICAL: Immediate action required - request emergency wagon allocation';
    } else if (overallRisk === 'high') {
      recommendation = 'HIGH: Pre-position rakes, coordinate with neighboring depots for wagon sharing';
    } else if (overallRisk === 'medium') {
      recommendation = 'MEDIUM: Schedule additional formations, monitor maintenance completions';
    }

    return {
      totalWagonsNeeded: totalDemand,
      peakDay,
      peakDemand: maxDemand,
      averageDemand,
      shortfallDays,
      overallRisk,
      recommendation,
    };
  }

  /**
   * Get wagon capacity by commodity
   */
  private static getWagonCapacity(commodity: string, wagonType?: string): number {
    // Standard capacities in tonnes
    const capacities: Record<string, number> = {
      'Coal': 68,      // BOXN
      'Iron Ore': 60,  // BOST
      'Cement': 58,    // BCNA
      'Steel': 62,     // BRS
      'Foodgrains': 50, // BCN
      'Fertilizer': 55, // BCN
      'POL': 52,       // BTPN
      'Container': 30,  // BLC
      'Automobiles': 20, // BCA
      'Other': 50,
    };

    return capacities[commodity] || 50;
  }

  /**
   * Get transit days by commodity
   */
  private static getTransitDays(commodity: string): number {
    const transitDays: Record<string, number> = {
      'Coal': 3,
      'Iron Ore': 2,
      'Cement': 4,
      'Steel': 5,
      'Foodgrains': 3,
      'Fertilizer': 3,
      'POL': 2,
      'Container': 4,
      'Automobiles': 5,
      'Other': 3,
    };
    return transitDays[commodity] || 3;
  }
}

export default WagonDemandForecastService;