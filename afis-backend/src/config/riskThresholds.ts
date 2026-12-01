/**
 * riskThresholds.ts
 *
 * Weather risk thresholds and formulas for railway freight operations.
 *
 * NOTE ON OPERATIONAL SCOPE:
 * Meteorological risk scores represent ambient environmental context along
 * railway corridors. They DO NOT represent an official railway track safety
 * assessment, railway track fitness certificate, or live dispatch clearance.
 */

export interface WeatherRiskFactors {
  precipMm: number;
  windGustsKph: number;
  visibilityMeters?: number;
  tempC?: number;
}

export interface RiskEvaluationResult {
  riskScore: number; // 0 to 100
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE';
  factors: {
    precipitationScore: number;
    windScore: number;
    visibilityScore: number;
    temperatureScore: number;
  };
  disclaimer: string;
}

export const WEATHER_DISCLAIMER =
  'Meteorological context only. Does not represent official railway track safety certificates, fitness for run, or live dispatch authority.';

/**
 * Evaluates railway corridor meteorological risk (0-100) based on documented
 * Indian Railways operational guidelines:
 *
 * 1. Precipitation (Ballast waterlogging, embankment softening):
 *    - < 1 mm/h: 0 pts (normal)
 *    - 1 - 10 mm/h: 15 pts (light/moderate rain)
 *    - 10 - 30 mm/h: 35 pts (heavy rain, potential waterlogging in low-lying sections)
 *    - > 30 mm/h: 50 pts (torrential downpour / cloudburst, flash flood washout danger)
 *
 * 2. Wind Gusts (Overhead electric wire [OHE] sway and tree falls):
 *    - < 40 km/h: 0 pts (normal)
 *    - 40 - 60 km/h: 15 pts (moderate breeze)
 *    - 60 - 90 km/h: 30 pts (high wind, OHE wire oscillation danger)
 *    - > 90 km/h: 40 pts (severe gale / cyclonic gusts, OHE tear down / derailment hazard)
 *
 * 3. Visibility (Fog Pass Device [FSD] speed restrictions):
 *    - > 5000 m: 0 pts (clear)
 *    - 1000 - 5000 m: 5 pts (moderate haze)
 *    - < 1000 m: 10 pts (dense fog, mandatory speed restriction to 60 km/h)
 *
 * 4. Temperature Extremes (Thermal rail stress and expansion buckling):
 *    - > 46°C: 10 pts (extreme summer heat, rail expansion buckling risk)
 *    - < 2°C: 10 pts (winter freezing, rail tensile contraction fracture risk)
 *    - 2°C - 46°C: 0 pts (safe operating band)
 */
export function calculateWeatherRiskScore(factors: WeatherRiskFactors): RiskEvaluationResult {
  const { precipMm = 0, windGustsKph = 0, visibilityMeters = 10000, tempC = 25 } = factors;

  // 1. Precipitation score (max 50)
  let precipitationScore = 0;
  if (precipMm > 30) {
    precipitationScore = 50;
  } else if (precipMm >= 10) {
    precipitationScore = 35;
  } else if (precipMm >= 1) {
    precipitationScore = 15;
  }

  // 2. Wind gust score (max 40)
  let windScore = 0;
  if (windGustsKph > 90) {
    windScore = 40;
  } else if (windGustsKph >= 60) {
    windScore = 30;
  } else if (windGustsKph >= 40) {
    windScore = 15;
  }

  // 3. Visibility score (max 10)
  let visibilityScore = 0;
  if (visibilityMeters < 1000) {
    visibilityScore = 10;
  } else if (visibilityMeters <= 5000) {
    visibilityScore = 5;
  }

  // 4. Temperature extreme score (max 10)
  let temperatureScore = 0;
  if (tempC > 46 || tempC < 2) {
    temperatureScore = 10;
  }

  const rawScore = precipitationScore + windScore + visibilityScore + temperatureScore;
  const riskScore = Math.min(100, Math.max(0, rawScore));

  let riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE' = 'LOW';
  if (riskScore >= 80) {
    riskTier = 'SEVERE';
  } else if (riskScore >= 60) {
    riskTier = 'HIGH';
  } else if (riskScore >= 30) {
    riskTier = 'MODERATE';
  }

  return {
    riskScore,
    riskTier,
    factors: {
      precipitationScore,
      windScore,
      visibilityScore,
      temperatureScore,
    },
    disclaimer: WEATHER_DISCLAIMER,
  };
}
