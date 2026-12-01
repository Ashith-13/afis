/**
 * data.gov.in OGD API client for the registered resources:
 *   GET https://api.data.gov.in/resource/<id>?api-key=<key>&format=json&offset=<n>&limit=<n>
 * (documented in each resource's OpenAPI specification). Used to verify an imported file against
 * the portal's copy; the registered resources have no upstream web service, so the API is not a
 * live feed. The key is read from DATA_GOV_IN_API_KEY on the backend and never logged or returned.
 */
import axios from 'axios';
import env from '../../config/env';
import DatasetImportRun from '../../models/DatasetImportRun';
import DatasetRegistryEntry from '../../models/DatasetRegistryEntry';
import HistoricalFreightStat from '../../models/HistoricalFreightStat';
import { CsvTable } from './csv';
import { findDataset } from './registry';

export const DATA_GOV_API_BASE = 'https://api.data.gov.in/resource';
const PAGE_SIZE = 100;
const MAX_RECORDS = 5000;
const TIMEOUT_MS = 20_000;

export class DataGovApiError extends Error {
  constructor(public readonly code: 'no-key' | 'auth' | 'rate-limit' | 'timeout' | 'unavailable' | 'malformed' | 'not-found' | 'portal-error', message: string) {
    super(message);
    this.name = 'DataGovApiError';
  }
}

export interface OgdResource {
  title: string;
  updated?: string;
  total: number;
  fields: Array<{ id: string; name: string; type?: string }>;
  records: Array<Record<string, unknown>>;
}

export const dataGovKey = () => env.DATA_GOV_IN_API_KEY || env.DATA_GOV_KEY || '';

/** Turns an HTTP or network failure into a message without the request URL (it holds the key). */
function describeFailure(e: any): DataGovApiError {
  const status = e?.response?.status;
  if (status === 401 || status === 403) return new DataGovApiError('auth', `data.gov.in refused the API key (HTTP ${status}).`);
  if (status === 404) return new DataGovApiError('not-found', 'data.gov.in has no such resource (HTTP 404).');
  if (status === 429) return new DataGovApiError('rate-limit', 'data.gov.in rate limit reached (HTTP 429); try again later.');
  if (status && status >= 500) return new DataGovApiError('unavailable', `data.gov.in is unavailable (HTTP ${status}).`);
  if (e?.code === 'ECONNABORTED' || e?.code === 'ETIMEDOUT' || /timeout/i.test(String(e?.message))) {
    return new DataGovApiError('timeout', `data.gov.in did not answer within ${TIMEOUT_MS / 1000} s.`);
  }
  return new DataGovApiError('unavailable', `data.gov.in request failed (${e?.code || (status ? `HTTP ${status}` : 'network error')}).`);
}

function validatePage(data: unknown): OgdResource {
  if (typeof data === 'string') {
    throw new DataGovApiError('malformed', /<html|<!doctype/i.test(data) ? 'data.gov.in returned an HTML page instead of JSON.' : 'data.gov.in returned text instead of JSON.');
  }
  const d = data as Record<string, any>;
  if (!d || typeof d !== 'object') throw new DataGovApiError('malformed', 'data.gov.in returned an empty response.');
  if (d.status && String(d.status).toLowerCase() === 'error') {
    throw new DataGovApiError('portal-error', `data.gov.in reported an error: ${String(d.message || 'no message').slice(0, 200)}`);
  }
  if (!Array.isArray(d.records)) throw new DataGovApiError('malformed', 'The response has no records list.');
  if (!Array.isArray(d.field) || d.field.some((f: any) => typeof f?.id !== 'string' || typeof f?.name !== 'string')) {
    throw new DataGovApiError('malformed', 'The response has no valid field list.');
  }
  const total = Number(d.total);
  if (!Number.isInteger(total) || total < 0) throw new DataGovApiError('malformed', 'The response has no valid total.');
  return { title: String(d.title || ''), updated: d.updated_date || undefined, total, fields: d.field, records: d.records };
}

/**
 * Fetches every record of a resource, page by page (offset/limit), up to MAX_RECORDS. The offset
 * advances by the records actually returned, since a key may return fewer than the limit.
 */
export async function fetchOgdResource(resourceId: string, apiKey = dataGovKey()): Promise<OgdResource> {
  if (!apiKey) throw new DataGovApiError('no-key', 'DATA_GOV_IN_API_KEY is not set on the backend.');
  if (!/^[0-9a-f-]{36}$/.test(resourceId)) throw new DataGovApiError('not-found', 'Not a data.gov.in resource ID.');
  let first: OgdResource | null = null;
  const records: Array<Record<string, unknown>> = [];
  for (let offset = 0; offset < MAX_RECORDS;) {
    let data: unknown;
    try {
      ({ data } = await axios.get(`${DATA_GOV_API_BASE}/${resourceId}`, {
        params: { 'api-key': apiKey, format: 'json', offset, limit: PAGE_SIZE },
        timeout: TIMEOUT_MS,
        responseType: 'json',
      }));
    } catch (e) {
      throw describeFailure(e);
    }
    const page = validatePage(data);
    first ||= page;
    records.push(...page.records);
    if (!page.records.length || records.length >= page.total) break;
    offset += page.records.length;
  }
  if (!first) throw new DataGovApiError('malformed', 'No response pages.');
  if (records.length < first.total) {
    throw new DataGovApiError('malformed', `Got ${records.length} of ${first.total} records (the key may be limited, e.g. the sample key returns 10).`);
  }
  return { ...first, records };
}

/** The API rows as a CSV table with the published field names, so the file parser can read them. */
export function ogdAsTable(resource: OgdResource): CsvTable {
  return {
    header: resource.fields.map((f) => f.name.trim()),
    rows: resource.records.map((r, i) => ({ line: i + 2, cells: resource.fields.map((f) => String(r[f.id] ?? '').trim()) })),
    encoding: 'utf-8',
    warnings: [],
    physicalLines: resource.records.length + 1,
  };
}

/**
 * Compares the API's copy of a registered resource with the rows imported from the file. Read-only
 * on the statistics; records the outcome on the registry entry and as an import run.
 */
export async function verifyDatasetAgainstApi(id: string): Promise<{ result: 'match' | 'differs' | 'failed'; detail: string }> {
  const def = findDataset(id);
  if (!def?.source.apiResourceId || !def.parse) {
    return { result: 'failed', detail: `${id} has no data.gov.in resource ID and parser to verify.` };
  }
  const run = await DatasetImportRun.create({ datasetId: id, kind: 'api-verification', trigger: 'cli', startedAt: new Date() });
  let outcome: { result: 'match' | 'differs' | 'failed'; detail: string };
  try {
    const resource = await fetchOgdResource(def.source.apiResourceId);
    const parsed = def.parse(ogdAsTable(resource));
    if (parsed.errors.length) {
      outcome = { result: 'differs', detail: `The API table does not match the expected layout: ${parsed.errors.slice(0, 3).join(' ')}` };
    } else {
      const stored = new Map((await HistoricalFreightStat.find({ datasetId: id }).lean()).map((r) => [r.rowKey, r.value]));
      if (!stored.size) {
        outcome = { result: 'failed', detail: 'Nothing imported from the file yet; import it first.' };
      } else {
        const diffs = parsed.records.filter((r) => !stored.has(r.rowKey) || stored.get(r.rowKey) !== r.value).map((r) => `${r.rowKey}: API ${r.value}, file ${stored.get(r.rowKey) ?? 'missing'}`);
        const missing = [...stored.keys()].filter((k) => !parsed.records.some((r) => r.rowKey === k));
        outcome = diffs.length || missing.length
          ? { result: 'differs', detail: `${diffs.length} values differ, ${missing.length} file rows absent from the API. ${diffs.slice(0, 3).join('; ')}` }
          : { result: 'match', detail: `All ${parsed.records.length} records match the API copy (${resource.total} API rows; title "${resource.title}").` };
      }
    }
  } catch (e: any) {
    outcome = { result: 'failed', detail: e instanceof DataGovApiError ? e.message : `Verification failed: ${e?.message || e}` };
  }
  run.set({ status: outcome.result === 'failed' ? 'failed' : 'success', finishedAt: new Date(), [outcome.result === 'failed' ? 'errorMessages' : 'warnings']: outcome.result === 'match' ? [] : [outcome.detail] });
  await run.save();
  await DatasetRegistryEntry.updateOne({ datasetId: id }, { $set: { apiVerification: { at: new Date(), ...outcome } } });
  return outcome;
}
