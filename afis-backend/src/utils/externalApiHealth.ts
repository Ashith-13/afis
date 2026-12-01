// Using native fetch (Node.js 18+)
import env from '../config/env';
import { findDataset } from '../services/datasets/registry';

// Probe a registered railway resource (verified on data.gov.in), not the Mandi price dataset the
// probe used before.
const PROBE_RESOURCE = findDataset('rs270-q3332-national-freight-loading')?.source.apiResourceId || '';

export interface ExternalAPIHealth {
  datagov: { healthy: boolean; latency?: number; error?: string };
  mlService?: { healthy: boolean; latency?: number; error?: string };
}

interface CircuitBreakerState {
  failures: number;
  lastFailure: number;
  state: 'closed' | 'open' | 'half-open';
}

const circuitBreakers: Record<string, CircuitBreakerState> = {
  datagov: { failures: 0, lastFailure: 0, state: 'closed' },
};

const FAILURE_THRESHOLD = 5;
const RECOVERY_TIMEOUT = 60000; // 1 minute

function recordSuccess(api: string) {
  circuitBreakers[api] = { failures: 0, lastFailure: 0, state: 'closed' };
}

function recordFailure(api: string) {
  const cb = circuitBreakers[api];
  cb.failures++;
  cb.lastFailure = Date.now();
  if (cb.failures >= FAILURE_THRESHOLD) {
    cb.state = 'open';
  }
}

function checkCircuitBreaker(api: string): boolean {
  const cb = circuitBreakers[api];
  if (cb.state === 'open') {
    if (Date.now() - cb.lastFailure > RECOVERY_TIMEOUT) {
      cb.state = 'half-open';
      return true; // Allow one request to test
    }
    return false; // Block request
  }
  return true;
}

export const checkExternalAPIsHealth = async (): Promise<ExternalAPIHealth> => {
  const results: ExternalAPIHealth = {
    datagov: { healthy: false },
  };

  const apiKey = env.DATA_GOV_IN_API_KEY || env.DATA_GOV_KEY;

  // Check data.gov.in
  if (apiKey && checkCircuitBreaker('datagov')) {
    try {
      const start = Date.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(
        `https://api.data.gov.in/resource/${PROBE_RESOURCE}?api-key=${encodeURIComponent(apiKey)}&format=json&limit=1`,
        {
          method: 'GET',
          signal: controller.signal,
        }
      );

      clearTimeout(timeout);
      const latency = Date.now() - start;

      if (response.ok) {
        results.datagov = { healthy: true, latency };
        recordSuccess('datagov');
      } else {
        results.datagov = { healthy: false, latency, error: `HTTP ${response.status}` };
        recordFailure('datagov');
      }
    } catch (error: any) {
      results.datagov = { healthy: false, error: error.message };
      recordFailure('datagov');
    }
  } else {
    results.datagov = { healthy: false, error: 'Circuit breaker open or no API key' };
  }

  // Check ML Service health (FastAPI / OR-Tools service)
  const mlServiceUrl = env.ML_SERVICE_URL;
  if (mlServiceUrl && env.NODE_ENV !== 'test') {
    try {
      const start = Date.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);

      const response = await fetch(`${mlServiceUrl}/health/live`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeout);
      const latency = Date.now() - start;

      if (response.ok) {
        results.mlService = { healthy: true, latency };
      } else {
        results.mlService = { healthy: false, latency, error: `HTTP ${response.status}` };
      }
    } catch (error: any) {
      results.mlService = { healthy: false, error: error.message };
    }
  }

  return results;
};

export default { checkExternalAPIsHealth };