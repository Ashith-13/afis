/**
 * delayPredictionService.ts
 * Delay Prediction Model for AFIS
 * Predicts freight delays using historical delays, weather, congestion, maintenance
 */

import mongoose from 'mongoose';
import FreightRequest from '../models/FreightRequest';
import Route from '../models/Route';
import Alert from '../models/Alert';
import Wagon from '../models/Wagon';
import CacheService from './cacheService';
import logger from '../utils/logger';

export interface DelayPredictionInput {
  sourceStation: string;
  destinationStation: string;
  commodityType: string;
  departureDate: Date;
  wagonType?: string;
  priority?: 'low' | 'medium' | 'high' | 'critical';
  estimatedDistance?: number;
}

export interface DelayPredictionResult {
  predictedDelayMinutes: number;
  confidence: number;
  onTimeProbability: number;
  delayRiskLevel: 'low' | 'medium' | 'high' | 'critical';
  contributingFactors: {
    factor: string;
    impact: number; // Minutes contribution
    description: string;
  }[];
  recommendedActions: string[];
  historicalBaseline: {
    avgDelay: number;
    p95Delay: number;
    sampleSize: number;
    periodDays: number;
  };
  dataSource: string;
}

interface HistoricalDelayRecord {
  delayMinutes: number;
  routeId?: string;
  commodityType: string;
  departureHour: number;
  departureDayOfWeek: number;
  season: number;
  weatherCondition?: string;
  createdAt: Date;
}

export class DelayPredictionService {
  /**
   * Main prediction method
   */
  static async predictDelay(input: DelayPredictionInput): Promise<DelayPredictionResult> {
    try {
      const cacheKey = `delay:${input.sourceStation}:${input.destinationStation}:${input.commodityType}:${input.departureDate.getTime()}`;
      try {
        const cached = await CacheService.get<DelayPredictionResult>(cacheKey);
        if (cached) return cached;
      } catch (cacheErr) {
        logger.warn('Cache lookup failed in predictDelay:', cacheErr);
      }

      // 1. Get historical delays
      const historical = await this.getHistoricalDelays(
        input.sourceStation,
        input.destinationStation,
        input.commodityType
      );

      // 2. Get route congestion factor
      const routeCongestion = await this.getRouteCongestionFactor(
        input.sourceStation,
        input.destinationStation
      );

      // 3. Get weather forecast impact
      const weatherImpact = await this.getWeatherImpact(input.departureDate);

      // 4. Get maintenance impact
      const maintenanceImpact = await this.getMaintenanceImpact(
        input.sourceStation,
        input.destinationStation
      );

      // 5. Get seasonal factor
      const seasonalFactor = this.getSeasonalFactor(input.departureDate);

      // 6. Get time-of-day factor
      const timeOfDayFactor = this.getTimeOfDayFactor(input.departureDate);

      // 7. Compute base delay from historical
      const baseDelay = historical.avgDelay;
      const contributingFactors: DelayPredictionResult['contributingFactors'] = [];

      // Apply factors
      let predictedDelay = baseDelay;

      const congestionContribution = Math.round(baseDelay * (routeCongestion - 1));
      predictedDelay += congestionContribution;
      contributingFactors.push({
        factor: 'Route Congestion',
        impact: congestionContribution,
        description: `Current congestion on this route is ${Math.round((routeCongestion - 1) * 100)}% above baseline`,
      });

      const weatherContribution = weatherImpact.delayMinutes;
      predictedDelay += weatherContribution;
      contributingFactors.push({
        factor: 'Weather',
        impact: weatherContribution,
        description: weatherImpact.description,
      });

      const maintenanceContribution = maintenanceImpact.delayMinutes;
      predictedDelay += maintenanceContribution;
      contributingFactors.push({
        factor: 'Maintenance Activity',
        impact: maintenanceContribution,
        description: maintenanceImpact.description,
      });

      const seasonalContribution = Math.round(baseDelay * (seasonalFactor - 1));
      predictedDelay += seasonalContribution;
      contributingFactors.push({
        factor: 'Seasonal',
        impact: seasonalContribution,
        description: `Seasonal demand ${seasonalFactor > 1 ? 'increase' : 'decrease'} affecting this route`,
      });

      const timeOfDayContribution = Math.round(baseDelay * (timeOfDayFactor - 1));
      predictedDelay += timeOfDayContribution;
      contributingFactors.push({
        factor: 'Time of Day',
        impact: timeOfDayContribution,
        description: `Departure at ${input.departureDate.getHours()}:00 has ${timeOfDayFactor > 1 ? 'higher' : 'lower'} than average congestion`,
      });

      predictedDelay = Math.max(0, predictedDelay);

      // Compute confidence and risk level
      const confidence = this.computeConfidence(historical.sampleSize, contributingFactors.length);
      const onTimeProbability = this.computeOnTimeProbability(predictedDelay, historical);
      const riskLevel = this.getRiskLevel(predictedDelay, historical.p95Delay);

      // Recommended actions
      const recommendedActions = this.generateRecommendations(
        predictedDelay,
        riskLevel,
        routeCongestion,
        contributingFactors
      );

      const result: DelayPredictionResult = {
        predictedDelayMinutes: predictedDelay,
        confidence,
        onTimeProbability,
        delayRiskLevel: riskLevel,
        contributingFactors,
        recommendedActions,
        historicalBaseline: {
          avgDelay: historical.avgDelay,
          p95Delay: historical.p95Delay,
          sampleSize: historical.sampleSize,
          periodDays: historical.periodDays,
        },
        dataSource: historical.sampleSize > 0 ? 'MongoDB historical' : 'IR baseline + heuristics',
      };

      try {
        await CacheService.set(cacheKey, result, 1800); // 30 min cache
      } catch (cacheErr) {
        logger.warn('Cache write failed in predictDelay:', cacheErr);
      }
      return result;
    } catch (error) {
      logger.error('Error in delay prediction:', error);
      throw error;
    }
  }

  /**
   * Get historical delays from MongoDB
   */
  private static async getHistoricalDelays(
    source: string,
    destination: string,
    commodity: string
  ): Promise<{
    avgDelay: number;
    p95Delay: number;
    sampleSize: number;
    periodDays: number;
  }> {
    const periodDays = 90;
    const cutoff = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);

    // Find actual delays from delivered freight requests
    const records = await FreightRequest.aggregate([
      {
        $match: {
          sourceStation: { $regex: source, $options: 'i' },
          destinationStation: { $regex: destination, $options: 'i' },
          commodityType: { $regex: commodity, $options: 'i' },
          status: { $in: ['delivered', 'closed'] },
          createdAt: { $gte: cutoff },
        },
      },
      {
        $addFields: {
          delayMinutes: {
            $subtract: [
              { $arrayElemAt: ['$trackingEvents.timestamp', -1] },
              '$estimatedDelivery',
            ],
          },
        },
      },
      {
        $match: { delayMinutes: { $gte: 0 } },
      },
      {
        $project: {
          delayMinutes: { $divide: ['$delayMinutes', 60000] }, // Convert to minutes
          departureHour: { $hour: '$createdAt' },
          departureDayOfWeek: { $dayOfWeek: '$createdAt' },
          season: { $month: '$createdAt' },
        },
      },
    ]);

    if (records.length === 0) {
      // Fallback: use route data if available
      const route = await Route.findOne({
        source: { $regex: source, $options: 'i' },
        destination: { $regex: destination, $options: 'i' },
      });

      const fallbackDelay = route?.delayMinutes || 0;
      return {
        avgDelay: fallbackDelay,
        p95Delay: Math.round(fallbackDelay * 1.5),
        sampleSize: 0,
        periodDays,
      };
    }

    const delays = records.map(r => r.delayMinutes);
    const avgDelay = delays.reduce((a, b) => a + b, 0) / delays.length;
    const sorted = [...delays].sort((a, b) => a - b);
    const p95Index = Math.floor(sorted.length * 0.95);
    const p95Delay = sorted[p95Index] || sorted[sorted.length - 1];

    return {
      avgDelay: Math.round(avgDelay),
      p95Delay: Math.round(p95Delay),
      sampleSize: records.length,
      periodDays,
    };
  }

  /**
   * Get route congestion factor (1.0 = baseline, >1.0 = congested)
   */
  private static async getRouteCongestionFactor(source: string, destination: string): Promise<number> {
    try {
      const cacheKey = `congestion:${source}:${destination}`;
      const cached = await CacheService.get<number>(cacheKey);
      if (cached) return cached;

      // Compute congestion from recent in-transit requests
      const now = new Date();
      const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      const inTransit = await FreightRequest.countDocuments({
        sourceStation: { $regex: source, $options: 'i' },
        destinationStation: { $regex: destination, $options: 'i' },
        status: 'in-transit',
        createdAt: { $gte: cutoff },
      });

      const total = await FreightRequest.countDocuments({
        sourceStation: { $regex: source, $options: 'i' },
        destinationStation: { $regex: destination, $options: 'i' },
        createdAt: { $gte: cutoff },
      });

      const congestionRate = total > 0 ? inTransit / total : 0;

      // Map congestion rate to factor: 0% = 1.0, 50%+ = 2.0
      const factor = 1.0 + Math.min(congestionRate * 2, 1.0);

      await CacheService.set(cacheKey, factor, 3600); // 1 hour cache
      return factor;
    } catch (error) {
      logger.warn('Error computing congestion factor:', error);
      return 1.0;
    }
  }

  /**
   * Get weather impact (heuristic based on season and region)
   */
  private static async getWeatherImpact(date: Date): Promise<{ delayMinutes: number; description: string }> {
    const month = date.getMonth() + 1;

    // Monsoon season (Jun-Sep): higher delay risk in India
    if (month >= 6 && month <= 9) {
      return {
        delayMinutes: 45,
        description: 'Monsoon season: increased risk of weather-related delays (flooding, reduced visibility)',
      };
    }

    // Winter (Dec-Feb): fog in North India
    if (month === 12 || month <= 2) {
      const hour = date.getHours();
      if (hour >= 5 && hour <= 10) {
        return {
          delayMinutes: 30,
          description: 'Winter fog in North India: morning departures at higher risk',
        };
      }
    }

    // Summer (Mar-May): heat-related maintenance
    if (month >= 3 && month <= 5) {
      return {
        delayMinutes: 15,
        description: 'Summer heat: increased track maintenance and heat-related speed restrictions',
      };
    }

    return {
      delayMinutes: 0,
      description: 'No significant weather risk expected',
    };
  }

  /**
   * Get maintenance impact
   */
  private static async getMaintenanceImpact(source: string, destination: string): Promise<{ delayMinutes: number; description: string }> {
    try {
      const now = new Date();
      const sevenDays = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      const maintenanceAlerts = await Alert.countDocuments({
        category: 'maintenance',
        isResolved: false,
        timestamp: { $gte: now, $lte: sevenDays },
        $or: [
          { message: { $regex: source, $options: 'i' } },
          { message: { $regex: destination, $options: 'i' } },
        ],
      });

      if (maintenanceAlerts > 0) {
        return {
          delayMinutes: maintenanceAlerts * 20,
          description: `${maintenanceAlerts} active maintenance alert(s) affecting this route`,
        };
      }

      return { delayMinutes: 0, description: 'No active maintenance affecting route' };
    } catch (error) {
      logger.warn('Error computing maintenance impact:', error);
      return { delayMinutes: 0, description: 'Unable to compute maintenance impact' };
    }
  }

  /**
   * Get seasonal factor
   */
  private static getSeasonalFactor(date: Date): number {
    const month = date.getMonth() + 1;
    // Festival seasons and peak freight periods
    const seasonalMap: Record<number, number> = {
      1: 1.1,  // Post-harvest, coal demand
      2: 1.05,
      3: 1.0,
      4: 1.0,
      5: 1.05, // Summer pre-monsoon stocking
      6: 1.15, // Monsoon: coal for power
      7: 1.2,  // Peak monsoon
      8: 1.2,
      9: 1.1,
      10: 1.15, // Festive season, coal demand
      11: 1.1,
      12: 1.1,  // Winter coal demand
    };
    return seasonalMap[month] || 1.0;
  }

  /**
   * Get time-of-day factor
   */
  private static getTimeOfDayFactor(date: Date): number {
    const hour = date.getHours();
    // Peak departure hours typically have more congestion
    if (hour >= 6 && hour <= 10) return 1.2;  // Morning peak
    if (hour >= 16 && hour <= 20) return 1.15; // Evening peak
    if (hour >= 22 || hour <= 4) return 0.85;  // Night: less congestion
    return 1.0;
  }

  /**
   * Compute confidence based on sample size
   */
  private static computeConfidence(sampleSize: number, numFactors: number): number {
    // More data = higher confidence, capped at 95%
    const base = Math.min(95, 40 + sampleSize * 2);
    // More factors = slightly lower confidence (more uncertainty)
    const factorPenalty = Math.min(20, numFactors * 2);
    return Math.max(40, Math.round(base - factorPenalty));
  }

  /**
   * Compute on-time probability
   */
  private static computeOnTimeProbability(predictedDelay: number, historical: { avgDelay: number; p95Delay: number }): number {
    if (predictedDelay <= 0) return 0.98;
    if (predictedDelay <= 15) return 0.90;
    if (predictedDelay <= 30) return 0.75;
    if (predictedDelay <= 60) return 0.55;
    if (predictedDelay <= 120) return 0.35;
    return 0.15;
  }

  /**
   * Get risk level
   */
  private static getRiskLevel(predictedDelay: number, p95Delay: number): 'low' | 'medium' | 'high' | 'critical' {
    if (predictedDelay <= 15) return 'low';
    if (predictedDelay <= 45) return 'medium';
    if (predictedDelay <= p95Delay) return 'high';
    return 'critical';
  }

  /**
   * Generate recommendations
   */
  private static generateRecommendations(
    predictedDelay: number,
    riskLevel: string,
    congestionFactor: number,
    factors: DelayPredictionResult['contributingFactors']
  ): string[] {
    const recommendations: string[] = [];

    if (riskLevel === 'critical' || riskLevel === 'high') {
      recommendations.push('Consider alternative route to avoid delay');
    }

    if (congestionFactor > 1.3) {
      recommendations.push('Schedule departure during off-peak hours (22:00-04:00)');
    }

    const weatherFactor = factors.find(f => f.factor === 'Weather');
    if (weatherFactor && weatherFactor.impact > 0) {
      recommendations.push('Build weather buffer into delivery estimates');
    }

    const maintenanceFactor = factors.find(f => f.factor === 'Maintenance Activity');
    if (maintenanceFactor && maintenanceFactor.impact > 0) {
      recommendations.push('Coordinate with maintenance schedule to minimize conflict');
    }

    if (predictedDelay > 60) {
      recommendations.push('Pre-notify consignee of potential delay');
      recommendations.push('Consider premium/superfast freight slot if available');
    }

    if (recommendations.length === 0) {
      recommendations.push('No action recommended - journey expected on time');
    }

    return recommendations;
  }
}

export default DelayPredictionService;