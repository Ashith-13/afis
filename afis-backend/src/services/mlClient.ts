/**
 * mlClient.ts
 * Node.js client for AFIS Python Machine Learning Service.
 * Spec: AFIS MASTER PROMPTS (v2) - Phase 5B-4 Integration.
 *
 * Implements:
 * - Authenticated communication via X-Service-Token header
 * - Bounded timeouts and transient retries for idempotent calls
 * - Bounded, testable Circuit Breaker
 * - Complete redaction of secret tokens from logs and errors
 * - Explicit translation from Python snake_case to TypeScript/Mongoose contracts
 * - Safe mapping of service unavailability to HTTP 503
 */

import axios, { AxiosError, AxiosInstance } from 'axios';
import { env } from '../config/env';
import logger from '../utils/logger';

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  resetTimeoutMs?: number;
}

export class CircuitBreaker {
  private state: CircuitBreakerState = 'CLOSED';
  private failureCount = 0;
  private lastFailureTime = 0;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.resetTimeoutMs = options.resetTimeoutMs ?? 30000;
  }

  public getState(): CircuitBreakerState {
    if (this.state === 'OPEN') {
      const now = Date.now();
      if (now - this.lastFailureTime >= this.resetTimeoutMs) {
        this.state = 'HALF_OPEN';
      }
    }
    return this.state;
  }

  public canExecute(): boolean {
    const currentState = this.getState();
    return currentState === 'CLOSED' || currentState === 'HALF_OPEN';
  }

  public recordSuccess(): void {
    this.failureCount = 0;
    this.state = 'CLOSED';
  }

  public recordFailure(): void {
    this.failureCount += 1;
    this.lastFailureTime = Date.now();
    if (this.state === 'HALF_OPEN' || this.failureCount >= this.failureThreshold) {
      this.state = 'OPEN';
    }
  }

  public reset(): void {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.lastFailureTime = 0;
  }

  public forceOpen(): void {
    this.state = 'OPEN';
    this.lastFailureTime = Date.now();
  }
}

export class MLServiceError extends Error {
  public readonly statusCode: number;
  public readonly isCircuitOpen: boolean;

  constructor(message: string, statusCode = 503, isCircuitOpen = false) {
    super(message);
    this.name = 'MLServiceError';
    this.statusCode = statusCode;
    this.isCircuitOpen = isCircuitOpen;
    Object.setPrototypeOf(this, MLServiceError.prototype);
  }
}

// ── Contract Interfaces ───────────────────────────────────────────────────────
export interface ForecastPoint {
  date: string;
  predicted: number;
  actual?: number;
  lower80?: number;
  upper80?: number;
  lower95?: number;
  upper95?: number;
}

export interface BacktestMetrics {
  MAE: number;
  RMSE: number;
  MAPE: number;
  folds: number;
}

export interface ForecastResult {
  seriesKey: string;
  model: string;
  horizon: number;
  points: ForecastPoint[];
  backtestMetrics?: BacktestMetrics;
  confidenceScore?: number;
  lowConfidence: boolean;
  status: string;
  message: string;
}

export interface TrainResult {
  seriesKey: string;
  selectedModel: string;
  metrics: BacktestMetrics;
  trainedAt: string;
  status: string;
  message: string;
}

export interface AllocationMove {
  wagonId: string;
  wagonNumber: string;
  fromStation: string;
  toStation: string;
  assignedRequestId?: string;
  commodity?: string;
  emptyKm: number;
  loadedKm: number;
  provenance: string;
}

export interface AllocationKPIs {
  emptyKm: number;
  loadedKm: number;
  utilizationRate: number;
  fulfilledTonnes: number;
  unmetTonnes: number;
  durationMs: number;
}

export interface AllocationResult {
  solverStatus: string;
  optimizedKPIs: AllocationKPIs;
  baselineKPIs: AllocationKPIs;
  improvementVsBaselinePct: number;
  moves: AllocationMove[];
  unassignedRequests: string[];
  distanceProvenanceSummary: string;
  constraintChecks: Record<string, boolean>;
  timestamp: string;
  message: string;
}

export interface CongestionResult {
  station: string;
  observedInventory: number | null;
  reportedYardCapacity: number | null;
  availableCapacity: number | null;
  scheduledArrivalsCount: number;
  forecastArrivalsCount: number;
  unverifiedArrivalsCount?: number;
  scheduledDeparturesCount: number;
  congestionIndex: number | null;
  congestionLevel: 'low' | 'medium' | 'high' | 'critical' | 'unknown';
  status: 'reliable' | 'insufficient_data' | 'stale_data' | 'invalid_input';
  reasons: string[];
  dataSource: string;
}

export interface SimulationStepResult {
  step: number;
  timestamp: string;
  wagonId: string;
  wagonNumber: string;
  location: string;
  progressPercent: number;
  speedKmh: number;
  distanceCovered: number;
  remainingDistance: number;
  status: 'moving' | 'stopped' | 'arrived';
}

export interface SimulationResult {
  simulationId: string;
  source: string;
  destination: string;
  totalDistance: number;
  totalTimeMinutes: number;
  steps: SimulationStepResult[];
  completedAt: string;
  routePath: string[];
  dataSource: string;
  summary: {
    avgSpeedKmh: number;
    stopsCount: number;
    onTime: boolean;
    predictedDelay: number;
    routeStops: number;
    queueWaitMinutes?: number;
  };
  seed: number;
  status?: string;
  limitationsAndAssumptions?: string[];
}

function isFiniteNumber(val: any): boolean {
  return typeof val === 'number' && Number.isFinite(val);
}

export class MLClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly totalBudgetMs: number;
  private readonly maxRetries: number;
  public readonly circuitBreaker: CircuitBreaker;
  private axiosInstance: AxiosInstance;

  constructor(options?: {
    baseUrl?: string;
    token?: string;
    timeoutMs?: number;
    totalBudgetMs?: number;
    maxRetries?: number;
    circuitBreakerOptions?: CircuitBreakerOptions;
    axiosInstance?: AxiosInstance;
  }) {
    this.baseUrl = (options?.baseUrl || env.ML_SERVICE_URL || 'http://localhost:8000').replace(/\/+$/, '');
    this.token = options?.token || env.ML_SERVICE_TOKEN || '';
    this.timeoutMs = options?.timeoutMs ?? 3000;
    this.totalBudgetMs = options?.totalBudgetMs ?? 5000;
    this.maxRetries = options?.maxRetries ?? 2;
    this.circuitBreaker = new CircuitBreaker(options?.circuitBreakerOptions);
    this.axiosInstance = options?.axiosInstance || axios.create();
  }

  public sanitize(text: string): string {
    if (!text || typeof text !== 'string') return '';
    let sanitized = text;
    if (this.token && this.token.length > 0) {
      sanitized = sanitized.split(this.token).join('[REDACTED]');
    }
    sanitized = sanitized.replace(/(Bearer\s+|X-Service-Token\s*[:=]\s*)[a-zA-Z0-9_\-\.]{8,}/gi, '$1[REDACTED]');
    return sanitized;
  }

  /**
   * Safe HTTP request execution with authentication, retries, and circuit breaker.
   */
  public async executeRequest<T>(
    endpoint: string,
    method: 'GET' | 'POST',
    data?: any,
    isIdempotent = true
  ): Promise<T> {
    if (!this.circuitBreaker.canExecute()) {
      logger.warn(`ML Service Circuit Breaker is OPEN for ${method} ${endpoint}`);
      throw new MLServiceError('ML Service circuit breaker is OPEN. Service temporarily unavailable.', 503, true);
    }

    const url = `${this.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
    const retriesAllowed = isIdempotent ? this.maxRetries : 0;
    const startTime = Date.now();
    let attempt = 0;

    while (attempt <= retriesAllowed) {
      const elapsed = Date.now() - startTime;
      const remainingBudget = this.totalBudgetMs - elapsed;
      if (remainingBudget <= 0) {
        this.circuitBreaker.recordFailure();
        throw new MLServiceError('ML service request exceeded overall time budget', 504);
      }

      const attemptTimeout = Math.min(this.timeoutMs, remainingBudget);

      try {
        const response = await this.axiosInstance.request({
          url,
          method,
          data,
          timeout: attemptTimeout,
          headers: {
            'X-Service-Token': this.token,
            'Content-Type': 'application/json',
          },
        });

        this.circuitBreaker.recordSuccess();
        return response.data;
      } catch (err: any) {
        attempt += 1;
        const isAxios = axios.isAxiosError(err);
        const status = isAxios && err.response ? err.response.status : undefined;
        const isTimeout = err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT' || /timeout/i.test(err.message || '');
        const isTransient =
          !status ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          err.code === 'ECONNREFUSED' ||
          err.code === 'ECONNRESET' ||
          isTimeout;

        const safeErrMsg = this.sanitize(isAxios ? err.message : (err?.message || 'Unknown error'));

        // Do not log token or full request payload
        logger.warn(
          `ML Client request failed (attempt ${attempt}/${retriesAllowed + 1}): ` +
          `${method} ${endpoint} - ${safeErrMsg}`
        );

        if (attempt <= retriesAllowed && isTransient) {
          const remaining = this.totalBudgetMs - (Date.now() - startTime);
          if (remaining > 0) {
            const backoffMs = attempt * 150;
            const waitMs = Math.min(backoffMs, remaining);
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            continue;
          }
        }

        this.circuitBreaker.recordFailure();

        if (status === 401 || status === 403) {
          throw new MLServiceError('ML service authentication failed', 500);
        }

        if (status && status < 500) {
          const detail = isAxios && err.response?.data?.detail ? this.sanitize(String(err.response.data.detail)) : safeErrMsg;
          throw new MLServiceError(`ML service validation error: ${detail}`, status);
        }

        if (Date.now() - startTime >= this.totalBudgetMs) {
          throw new MLServiceError(
            'ML service request exceeded overall time budget',
            504,
            this.circuitBreaker.getState() === 'OPEN'
          );
        }

        throw new MLServiceError(
          'ML service is currently unavailable. Please try again later.',
          503,
          this.circuitBreaker.getState() === 'OPEN'
        );
      }
    }

    throw new MLServiceError('ML service request failed after retries', 503);
  }

  // ── 1. Health Probe ─────────────────────────────────────────────────────────
  public async getHealth(): Promise<{ status: string; environment: string }> {
    return this.executeRequest('/health', 'GET', undefined, true);
  }

  // ── 2. Feature F4: Demand Forecasting & Training ────────────────────────────
  public async forecast(params: {
    seriesKey: string;
    history: Array<{ date: string; value: number }>;
    horizon?: number;
    candidateModels?: string[];
  }): Promise<ForecastResult> {
    const raw = await this.executeRequest<any>(
      '/forecast',
      'POST',
      {
        series_key: params.seriesKey,
        history: params.history,
        horizon: params.horizon ?? 3,
        candidate_models: params.candidateModels ?? ['seasonal_naive', 'ets', 'sarimax'],
      },
      true
    );

    if (!raw || typeof raw !== 'object') {
      throw new MLServiceError('ML forecast response validation failed: response is not an object', 502);
    }
    if (!Array.isArray(raw.points)) {
      throw new MLServiceError('ML forecast response validation failed: points is not an array', 502);
    }
    for (const p of raw.points) {
      if (!p || typeof p.date !== 'string' || !isFiniteNumber(p.predicted)) {
        throw new MLServiceError('ML forecast response validation failed: point missing date or predicted is non-finite', 502);
      }
      if (p.actual !== undefined && p.actual !== null && !isFiniteNumber(p.actual)) {
        throw new MLServiceError('ML forecast response validation failed: point actual is non-finite', 502);
      }
      if (p.lower80 !== undefined && p.lower80 !== null && !isFiniteNumber(p.lower80)) {
        throw new MLServiceError('ML forecast response validation failed: point lower80 is non-finite', 502);
      }
      if (p.upper80 !== undefined && p.upper80 !== null && !isFiniteNumber(p.upper80)) {
        throw new MLServiceError('ML forecast response validation failed: point upper80 is non-finite', 502);
      }
      if (p.lower95 !== undefined && p.lower95 !== null && !isFiniteNumber(p.lower95)) {
        throw new MLServiceError('ML forecast response validation failed: point lower95 is non-finite', 502);
      }
      if (p.upper95 !== undefined && p.upper95 !== null && !isFiniteNumber(p.upper95)) {
        throw new MLServiceError('ML forecast response validation failed: point upper95 is non-finite', 502);
      }
    }
    if (raw.confidence_score !== undefined && raw.confidence_score !== null && !isFiniteNumber(raw.confidence_score)) {
      throw new MLServiceError('ML forecast response validation failed: confidence_score is non-finite', 502);
    }
    if (raw.backtest_metrics) {
      const m = raw.backtest_metrics;
      if (!isFiniteNumber(m.mae) || !isFiniteNumber(m.rmse) || !isFiniteNumber(m.mape) || !isFiniteNumber(m.folds)) {
        throw new MLServiceError('ML forecast response validation failed: backtest_metrics contains non-finite numbers', 502);
      }
    }

    return {
      seriesKey: raw.series_key,
      model: raw.chosen_model,
      horizon: raw.horizon,
      points: (raw.points || []).map((p: any) => ({
        date: p.date,
        predicted: p.predicted,
        actual: p.actual,
        lower80: p.lower80,
        upper80: p.upper80,
        lower95: p.lower95,
        upper95: p.upper95,
      })),
      backtestMetrics: raw.backtest_metrics
        ? {
            MAE: raw.backtest_metrics.mae,
            RMSE: raw.backtest_metrics.rmse,
            MAPE: raw.backtest_metrics.mape,
            folds: raw.backtest_metrics.folds,
          }
        : undefined,
      confidenceScore: raw.confidence_score,
      lowConfidence: !!raw.low_confidence,
      status: raw.status,
      message: raw.message,
    };
  }

  public async train(params: {
    seriesKey: string;
    history: Array<{ date: string; value: number }>;
  }): Promise<TrainResult> {
    const raw = await this.executeRequest<any>(
      '/train',
      'POST',
      {
        series_key: params.seriesKey,
        history: params.history,
      },
      true
    );

    if (!raw || typeof raw !== 'object' || !raw.metrics) {
      throw new MLServiceError('ML train response validation failed: missing metrics object', 502);
    }
    const m = raw.metrics;
    if (!isFiniteNumber(m.mae) || !isFiniteNumber(m.rmse) || !isFiniteNumber(m.mape) || !isFiniteNumber(m.folds)) {
      throw new MLServiceError('ML train response validation failed: metrics contains non-finite numbers', 502);
    }

    return {
      seriesKey: raw.series_key,
      selectedModel: raw.selected_model,
      metrics: {
        MAE: raw.metrics.mae,
        RMSE: raw.metrics.rmse,
        MAPE: raw.metrics.mape,
        folds: raw.metrics.folds,
      },
      trainedAt: raw.trained_at,
      status: raw.status,
      message: raw.message,
    };
  }

  // ── 3. Feature F8: Wagon Allocation Optimization ────────────────────────────
  public async allocate(params: {
    wagons: Array<{
      id: string;
      wagon_number: string;
      wagon_type: string;
      capacity: number;
      current_station: string;
      status?: string;
    }>;
    demands: Array<{
      request_id: string;
      source_station: string;
      destination_station: string;
      commodity: string;
      quantity_tonnes: number;
      priority?: string;
      /** The backend's authoritative compatible wagon types; the solver uses these instead of its own table. */
      allowed_wagon_types?: string[];
    }>;
    stationCapacities: Array<{
      station: string;
      yard_capacity: number;
      current_inventory?: number;
    }>;
    distanceMatrix: Record<string, Record<string, number>>;
    distanceProvenance?: Record<string, Record<string, string>>;
    weatherRiskByStation?: Record<string, number>;
  }): Promise<AllocationResult> {
    const raw = await this.executeRequest<any>(
      '/allocate',
      'POST',
      {
        wagons: params.wagons,
        demands: params.demands,
        station_capacities: params.stationCapacities,
        distance_matrix: params.distanceMatrix,
        distance_provenance: params.distanceProvenance || {},
        weather_risk_by_station: params.weatherRiskByStation || {},
      },
      true
    );

    if (!raw || typeof raw !== 'object' || typeof raw.solver_status !== 'string') {
      throw new MLServiceError('ML allocate response validation failed: invalid solver status', 502);
    }
    if (!Array.isArray(raw.moves)) {
      throw new MLServiceError('ML allocate response validation failed: moves is not an array', 502);
    }
    for (const m of raw.moves) {
      if (m.empty_km !== undefined && !isFiniteNumber(m.empty_km)) {
        throw new MLServiceError('ML allocate response validation failed: move empty_km is non-finite', 502);
      }
      if (m.loaded_km !== undefined && !isFiniteNumber(m.loaded_km)) {
        throw new MLServiceError('ML allocate response validation failed: move loaded_km is non-finite', 502);
      }
    }

    return {
      solverStatus: raw.solver_status,
      optimizedKPIs: {
        emptyKm: raw.optimized_kpis?.total_empty_wagon_km ?? 0,
        loadedKm: raw.optimized_kpis?.total_loaded_wagon_km ?? 0,
        utilizationRate: raw.optimized_kpis?.wagon_utilization_pct ?? 0,
        fulfilledTonnes: raw.optimized_kpis?.fulfilled_tonnes ?? 0,
        unmetTonnes: raw.optimized_kpis?.unmet_demand_tonnes ?? 0,
        durationMs: raw.optimized_kpis?.solver_duration_ms ?? 0,
      },
      baselineKPIs: {
        emptyKm: raw.baseline_kpis?.total_empty_wagon_km ?? 0,
        loadedKm: raw.baseline_kpis?.total_loaded_wagon_km ?? 0,
        utilizationRate: raw.baseline_kpis?.wagon_utilization_pct ?? 0,
        fulfilledTonnes: raw.baseline_kpis?.fulfilled_tonnes ?? 0,
        unmetTonnes: raw.baseline_kpis?.unmet_demand_tonnes ?? 0,
        durationMs: raw.baseline_kpis?.solver_duration_ms ?? 0,
      },
      improvementVsBaselinePct: raw.improvement_vs_baseline_pct ?? 0,
      moves: (raw.moves || []).map((m: any) => ({
        wagonId: m.wagon_id,
        wagonNumber: m.wagon_number,
        fromStation: m.from_station,
        toStation: m.to_station,
        assignedRequestId: m.assigned_request_id,
        commodity: m.commodity,
        emptyKm: m.empty_km,
        loadedKm: m.loaded_km,
        provenance: m.provenance,
      })),
      unassignedRequests: raw.unassigned_requests || [],
      distanceProvenanceSummary: raw.distance_provenance_summary || 'osm-derived',
      constraintChecks: raw.constraint_checks || {},
      timestamp: raw.timestamp,
      message: raw.message,
    };
  }

  // ── 4. Feature F9: Station Congestion Calculation ───────────────────────────
  public async calculateCongestion(params: {
    station: string;
    yardCapacity?: number;
    currentInventory?: number;
    scheduledArrivals?: Array<{
      id: string;
      wagon_count: number;
      origin_station: string;
      is_forecast?: boolean;
      classification?: 'scheduled' | 'forecast' | 'unverified';
      estimated_arrival?: string;
    }>;
    scheduledDepartures?: Array<{ id: string; wagon_count: number; destination_station: string }>;
    observationTimestamp?: string;
    isStale?: boolean;
  }): Promise<CongestionResult> {
    const raw = await this.executeRequest<any>(
      '/congestion',
      'POST',
      {
        station: params.station,
        yard_capacity: params.yardCapacity,
        current_inventory: params.currentInventory,
        scheduled_arrivals: params.scheduledArrivals || [],
        scheduled_departures: params.scheduledDepartures || [],
        observation_timestamp: params.observationTimestamp,
        is_stale: !!params.isStale,
      },
      true
    );

    if (!raw || typeof raw !== 'object' || typeof raw.station !== 'string') {
      throw new MLServiceError('ML congestion response validation failed: missing station', 502);
    }
    if (raw.congestion_index !== undefined && raw.congestion_index !== null && !isFiniteNumber(raw.congestion_index)) {
      throw new MLServiceError('ML congestion response validation failed: congestion_index is non-finite', 502);
    }
    if (raw.available_capacity !== undefined && raw.available_capacity !== null && !isFiniteNumber(raw.available_capacity)) {
      throw new MLServiceError('ML congestion response validation failed: available_capacity is non-finite', 502);
    }

    return {
      station: raw.station,
      observedInventory: raw.observed_inventory,
      reportedYardCapacity: raw.reported_yard_capacity,
      availableCapacity: raw.available_capacity,
      scheduledArrivalsCount: raw.scheduled_arrivals_count,
      forecastArrivalsCount: raw.forecast_arrivals_count,
      unverifiedArrivalsCount: raw.unverified_arrivals_count,
      scheduledDeparturesCount: raw.scheduled_departures_count,
      congestionIndex: raw.congestion_index,
      congestionLevel: raw.congestion_level,
      status: raw.status,
      reasons: raw.reasons || [],
      dataSource: raw.dataSource || 'derived',
    };
  }

  // ── 5. Feature F10: Seeded SimPy Digital Twin Simulation ───────────────────
  public async simulate(params: {
    source: string;
    destination: string;
    scenario?: string;
    seed?: number;
    speedMultiplier?: number;
    wagonCount?: number;
    routePath?: string[];
    totalDistance?: number;
    wagons?: Array<{ id: string; number: string }>;
    weatherRiskByStation?: Record<string, number>;
    yardCapacities?: Record<string, number>;
    distanceMatrix?: Record<string, Record<string, number>>;
  }): Promise<SimulationResult> {
    const raw = await this.executeRequest<any>(
      '/simulate',
      'POST',
      {
        source: params.source,
        destination: params.destination,
        scenario: params.scenario || 'normal',
        seed: params.seed ?? 42,
        speedMultiplier: params.speedMultiplier ?? 1.0,
        wagonCount: params.wagonCount ?? 3,
        routePath: params.routePath,
        totalDistance: params.totalDistance,
        wagons: params.wagons,
        weather_risk_by_station: params.weatherRiskByStation || {},
        yard_capacities: params.yardCapacities || {},
        distance_matrix: params.distanceMatrix || {},
      },
      true
    );

    if (!raw || typeof raw !== 'object') {
      throw new MLServiceError('ML simulate response validation failed: response is not an object', 502);
    }
    if (!Array.isArray(raw.steps)) {
      throw new MLServiceError('ML simulate response validation failed: steps is not an array', 502);
    }
    for (const s of raw.steps) {
      if (!isFiniteNumber(s.step) || !isFiniteNumber(s.progressPercent) || !isFiniteNumber(s.speedKmh) || !isFiniteNumber(s.distanceCovered) || !isFiniteNumber(s.remainingDistance)) {
        throw new MLServiceError('ML simulate response validation failed: step contains non-finite numbers', 502);
      }
    }

    return {
      simulationId: raw.simulationId,
      source: raw.source,
      destination: raw.destination,
      totalDistance: raw.totalDistance,
      totalTimeMinutes: raw.totalTimeMinutes,
      steps: (raw.steps || []).map((s: any) => ({
        step: s.step,
        timestamp: s.timestamp,
        wagonId: s.wagonId,
        wagonNumber: s.wagonNumber,
        location: s.location,
        progressPercent: s.progressPercent,
        speedKmh: s.speedKmh,
        distanceCovered: s.distanceCovered,
        remainingDistance: s.remainingDistance,
        status: s.status,
      })),
      completedAt: raw.completedAt,
      routePath: raw.routePath || [],
      dataSource: raw.dataSource || 'simulated',
      summary: {
        avgSpeedKmh: raw.summary?.avgSpeedKmh ?? 0,
        stopsCount: raw.summary?.stopsCount ?? 0,
        onTime: !!raw.summary?.onTime,
        predictedDelay: raw.summary?.predictedDelay ?? 0,
        routeStops: raw.summary?.routeStops ?? 1,
        queueWaitMinutes: raw.summary?.queueWaitMinutes ?? 0,
      },
      seed: raw.seed,
      status: raw.status,
      limitationsAndAssumptions: raw.limitations_and_assumptions || [],
    };
  }
}

export const mlClient = new MLClient();
export default mlClient;
