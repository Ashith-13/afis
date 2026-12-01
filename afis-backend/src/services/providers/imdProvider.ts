/**
 * India Meteorological Department API adapter (https://api.imd.gov.in). Disabled.
 *
 * Checked on 26 Oct 2026: the API reference documents the endpoints below under /api/v1/, but not
 * how requests are authenticated; GET /api/v1/current_wx?id=42182 without credentials answered
 * 401 Unauthorized; registration (register.php) needs a verified account, with an official email
 * domain for government users. AFIS has no IMD account, so nothing here makes a request. When
 * access is granted, implement the documented authentication here, validate each endpoint's
 * response against IMD's documentation, and only then enable it.
 */
import { ProviderStatus, ProviderUnavailableError } from './providerStatus';

export const IMD_BASE_URL = 'https://api.imd.gov.in/api/v1/';

/** Endpoints listed in https://api.imd.gov.in/public/api_reference.html (names only). */
export const IMD_DOCUMENTED_ENDPOINTS = [
  'cityforecast', 'cityforecastloc', 'current_wx', 'districtnowcast', 'districtrainfall', 'districtwarning',
  'stationnowcast', 'staterainfall', 'aws_data', 'basinqpf', 'portwarning', 'seabulletin', 'coastalbulletin',
  'subdivisionwarning', 'sunmoon', 'subdivision_rainfall_forecast', 'state_district_rainfall_forecast',
  'cyclone_track', 'cyclone_wind', 'cyclone_cou',
] as const;
export type ImdEndpoint = (typeof IMD_DOCUMENTED_ENDPOINTS)[number];

export function imdStatus(): ProviderStatus {
  return {
    id: 'imd-api',
    name: 'India Meteorological Department API',
    state: 'awaiting-access',
    supplies: 'Official current weather, nowcasts, district warnings and forecasts (when enabled).',
    requirement: 'A registered, verified account at api.imd.gov.in and IMD’s instructions for authenticating requests.',
    evidence: '26 Oct 2026: GET /api/v1/current_wx?id=42182 without credentials answered 401 Unauthorized.',
    lastSuccessAt: null,
    notes: [
      `${IMD_DOCUMENTED_ENDPOINTS.length} endpoints are documented; none is called.`,
      'Open-Meteo model data is used meanwhile and labelled as model data, not IMD observations.',
    ],
  };
}

/** Every IMD call fails until access exists; callers must handle the unavailable provider. */
export async function imdRequest(endpoint: ImdEndpoint, _params: Record<string, string> = {}): Promise<never> {
  throw new ProviderUnavailableError('imd-api', `IMD API is not enabled in AFIS (endpoint "${endpoint}"): ${imdStatus().requirement}`);
}
