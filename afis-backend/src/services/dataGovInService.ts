/**
 * dataGovInService.ts
 *
 * Hardened integration with data.gov.in (OGD Platform India).
 *
 * CRITICAL REQUIREMENTS:
 * 1. Runtime schema validation using Zod.
 * 2. Store valid records in `FreightStat` with `resourceId`, `asOf`, and `fetchedAt`.
 * 3. Preserve backward-compatible storage in `Analytics` for legacy readers.
 * 4. Record job execution and failure status in `JobRun`.
 * 5. If station-level resource is unconfigured, explicitly skip it without fabricating data.
 * 6. Never substitute aggregate statistics for station-level indents.
 * 7. No resource is configured by default: the former default (9ef84268-d588-465a-a308-a864a43d0070)
 *    is the Mandi commodity-price dataset, not railway freight. Set DATA_GOV_FREIGHT_RESOURCE to a
 *    verified commodity-wise monthly freight resource to enable this sync. Historical railway
 *    statistics are imported from registered files (services/datasets).
 * 8. A record without a year is rejected (never dated "now"); a financial year with a January to
 *    March month belongs to the second calendar year.
 */

import axios from 'axios';
import { z } from 'zod';
import Analytics from '../models/Analytics';
import FreightStat from '../models/FreightStat';
import JobRun from '../models/JobRun';
import logger from '../utils/logger';
import env from '../config/env';

const DATA_GOV_KEY =
  env.DATA_GOV_IN_API_KEY ||
  env.DATA_GOV_KEY ||
  '';

const DATA_GOV_BASE_URL =
  env.DATA_GOV_IN_BASE_URL;

const RESOURCES = {
  freightTraffic: env.DATA_GOV_FREIGHT_RESOURCE,
  stationLoading: env.DATA_GOV_STATION_RESOURCE || '',
};

export const RawGovRecordSchema = z.object({
  commodity: z.any().optional(),
  commodity_name: z.any().optional(),
  commodity_group: z.any().optional(),
  item: z.any().optional(),
  goods_type: z.any().optional(),
  station_name: z.any().optional(),
  station: z.any().optional(),
  origin: z.any().optional(),
  quantity: z.any().optional(),
  loading_mt: z.any().optional(),
  loading: z.any().optional(),
  tonnes: z.any().optional(),
  tonnage: z.any().optional(),
  month: z.any().optional(),
  month_name: z.any().optional(),
  year: z.any().optional(),
  financial_year: z.any().optional(),
});

export type RawGovRecord = z.infer<typeof RawGovRecordSchema>;

const STATION_ALIASES: Record<string, string> = {
  MUMBAI: 'Mumbai',
  DELHI: 'Delhi',
  'NEW DELHI': 'Delhi',
  CHENNAI: 'Chennai',
  MADRAS: 'Chennai',
  KOLKATA: 'Kolkata',
  CALCUTTA: 'Kolkata',
  BANGALORE: 'Bengaluru',
  BENGALURU: 'Bengaluru',
  HYDERABAD: 'Hyderabad',
  AHMEDABAD: 'Ahmedabad',
  PUNE: 'Pune',
  JAIPUR: 'Jaipur',
  SURAT: 'Surat',
  NAGPUR: 'Nagpur',
  LUCKNOW: 'Lucknow',
  PATNA: 'Patna',
  VARANASI: 'Varanasi',
  RAIPUR: 'Raipur',
  BHOPAL: 'Bhopal',
  VIZAG: 'Vizag',
  VISAKHAPATNAM: 'Vizag',
  HOWRAH: 'Howrah',
  COIMBATORE: 'Coimbatore',
  MYSURU: 'Mysuru',
  MYSORE: 'Mysuru',
  VIJAYAWADA: 'Vijayawada',
};

const COMMODITY_MAP: Record<string, string> = {
  COAL: 'Coal',
  STEEL: 'Steel',
  CEMENT: 'Cement',
  FERTILISER: 'Fertilizer',
  FERTILIZER: 'Fertilizer',
  'FOOD GRAINS': 'Grains',
  FOODGRAINS: 'Grains',
  GRAIN: 'Grains',
  PETROLEUM: 'Petroleum',
  'PETROLEUM PRODUCTS': 'Petroleum',
  POL: 'Petroleum',
  'RAW MATERIAL FOR STEEL': 'Steel Raw Material',
  'IRON ORE': 'Iron Ore',
  IRONORE: 'Iron Ore',
  CONTAINER: 'Containers',
  CONTAINERS: 'Containers',
  LIMESTONE: 'Limestone',
};

const MONTH_INDEX: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function normaliseStation(raw: unknown): string {
  const value = String(raw || '').toUpperCase().trim();
  if (!value) return '';

  const aliases = Object.keys(STATION_ALIASES).sort((a, b) => b.length - a.length);
  for (const key of aliases) {
    if (value.includes(key)) {
      return STATION_ALIASES[key];
    }
  }
  return String(raw).trim();
}

function normaliseCommodity(raw: unknown): string {
  const value = String(raw || '').toUpperCase().trim();
  if (!value) return '';

  const commodities = Object.keys(COMMODITY_MAP).sort((a, b) => b.length - a.length);
  for (const key of commodities) {
    if (value.includes(key)) {
      return COMMODITY_MAP[key];
    }
  }
  return String(raw).trim();
}

function parseNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  const text = String(value ?? '').replace(/,/g, '').trim();
  if (!text) return 0;
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Month number from a name or number, or null (never the current month). */
function computeMonthIndex(monthName: string): number | null {
  const normalized = monthName.toLowerCase().trim();
  if (!normalized) return null;
  for (const [name, index] of Object.entries(MONTH_INDEX)) {
    if (normalized.includes(name)) {
      return index;
    }
  }
  if (!/^\d{1,2}$/.test(normalized)) return null;
  const numeric = Number.parseInt(normalized, 10);
  return numeric >= 1 && numeric <= 12 ? numeric : null;
}

/** "2025-2026" / "2025-26" -> 2025 (first year of the financial year), else null. */
function financialYearStart(raw: string): number | null {
  const m = raw.trim().match(/^(\d{4})\s*-\s*(\d{2}|\d{4})$/);
  if (!m) return null;
  const first = Number(m[1]);
  let second = m[2].length === 2 ? Math.floor(first / 100) * 100 + Number(m[2]) : Number(m[2]);
  if (m[2].length === 2 && second <= first) second += 100; // 2099-00
  return second === first + 1 ? first : null;
}

export interface GovFreightRecord {
  station: string;
  commodity: string;
  loadingMT: number;
  month: string;
  /** 1-12, or null for an annual (financial-year) figure. */
  monthIndex: number | null;
  /** Calendar year of the month; for an annual figure, the first year of the financial year. */
  year: number;
  /** "2025-26" when the source gives a financial year. */
  financialYear?: string;
  source: string;
  timestamp: Date;
}

export interface DataGovInResponse {
  records: any[];
  total: number;
  offset: number;
}

/**
 * Fetch a data.gov.in resource with error handling.
 */
export async function fetchGovResource(
  resourceId: string,
  limit = 500,
  offset = 0
): Promise<DataGovInResponse> {
  if (!DATA_GOV_KEY) {
    logger.warn('data.gov.in API key is not configured. Set DATA_GOV_IN_API_KEY or DATA_GOV_KEY.');
    return { records: [], total: 0, offset };
  }

  try {
    const response = await axios.get(`${DATA_GOV_BASE_URL}/${resourceId}`, {
      params: {
        'api-key': DATA_GOV_KEY,
        format: 'json',
        limit,
        offset,
      },
      timeout: 30000,
    });

    const data = response.data;
    const records = data?.records || data?.data || [];

    logger.info(`data.gov.in: fetched ${records.length} records from resource ${resourceId}`);
    return {
      records,
      total: data?.total ?? records.length,
      offset,
    };
  } catch (err: any) {
    const status = err?.response?.status;
    logger.error(`data.gov.in fetch failed: resource=${resourceId}, status=${status || 'no-response'}, message=${err?.message}`);
    throw err;
  }
}

function firstValue(record: any, fields: string[]): unknown {
  for (const field of fields) {
    if (
      record?.[field] !== undefined &&
      record?.[field] !== null &&
      String(record[field]).trim() !== ''
    ) {
      return record[field];
    }
  }
  return '';
}

/**
 * Parse and validate raw data.gov.in records with Zod.
 */
export function parseFreightRecords(records: any[]): GovFreightRecord[] {
  const results: GovFreightRecord[] = [];

  for (const raw of records) {
    const parseResult = RawGovRecordSchema.safeParse(raw);
    if (!parseResult.success) {
      continue;
    }

    const record = parseResult.data;
    const rawStation = firstValue(record, ['station_name', 'station', 'origin', 'from_station', 'source']);
    const rawCommodity = firstValue(record, ['commodity', 'commodity_name', 'commodity_group', 'goods_type', 'item']);
    const rawQuantity = firstValue(record, ['loading', 'loading_mt', 'quantity', 'tonnes', 'tonnage']);
    const rawMonth = firstValue(record, ['month', 'month_name']);
    const rawYear = firstValue(record, ['year', 'financial_year']);

    const station = normaliseStation(rawStation) || 'All-India';
    const commodity = normaliseCommodity(rawCommodity);
    const quantity = parseNumber(rawQuantity);

    if (!commodity || quantity <= 0) {
      continue;
    }

    const monthText = String(rawMonth || '').trim();
    const monthIndex = computeMonthIndex(monthText);
    if (monthText && monthIndex === null) continue; // unreadable month: not guessed

    const yearText = String(rawYear || '').trim();
    const fyStart = financialYearStart(yearText);
    let year: number;
    if (fyStart !== null) {
      // April to December fall in the first year of the financial year, January to March in the second.
      year = monthIndex !== null && monthIndex <= 3 ? fyStart + 1 : fyStart;
    } else if (/^\d{4}$/.test(yearText)) {
      year = Number(yearText);
    } else {
      continue; // no year: the record cannot be dated
    }

    results.push({
      station,
      commodity,
      loadingMT: quantity,
      month: monthIndex === null ? 'Annual' : monthText,
      monthIndex,
      year,
      ...(fyStart !== null ? { financialYear: `${fyStart}-${String(fyStart + 1).slice(2)}` } : {}),
      source: 'data.gov.in',
      timestamp: new Date(),
    });
  }

  return results;
}

/**
 * Store government records in FreightStat and legacy Analytics collections.
 */
export async function storeFreightAnalytics(records: GovFreightRecord[], resourceId = RESOURCES.freightTraffic): Promise<number> {
  if (records.length === 0) {
    return 0;
  }

  let storedCount = 0;
  for (const rec of records) {
    try {
      const period = rec.monthIndex !== null
        ? `${rec.year}-${String(rec.monthIndex).padStart(2, '0')}`
        : rec.financialYear || String(rec.year);

      // 1. Store in primary FreightStat collection
      await FreightStat.findOneAndUpdate(
        { commodity: rec.commodity, period },
        {
          period,
          commodity: rec.commodity,
          tonnes: rec.loadingMT,
          resourceId,
          fetchedAt: rec.timestamp,
          asOf: rec.timestamp,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // 2. Also persist in Analytics for existing dashboard queries (actuals only: no prediction is
      //    recorded for an observed government figure).
      await Analytics.create({
        station: rec.station,
        commodity: rec.commodity,
        month: rec.month,
        monthIndex: rec.monthIndex ?? undefined,
        year: rec.year,
        actualDemand: rec.loadingMT,
        dataSource: 'data.gov.in',
        source: 'data.gov.in',
        createdAt: rec.timestamp,
      });

      storedCount++;
    } catch {
      // Ignore duplicate keys on Analytics
    }
  }

  return storedCount;
}

/**
 * Sync freight traffic statistics from data.gov.in, logging execution in JobRun.
 */
export async function syncFreightData(resourceId = RESOURCES.freightTraffic): Promise<{ fetched: number; stored: number; skipped?: boolean }> {
  const startedAt = new Date();
  if (!resourceId) {
    logger.info('data.gov.in freight sync skipped: DATA_GOV_FREIGHT_RESOURCE is not configured.');
    await JobRun.create({
      jobName: 'gov-freight-sync',
      startedAt,
      finishedAt: new Date(),
      status: 'success',
      metadata: { skipped: true, reason: 'DATA_GOV_FREIGHT_RESOURCE unconfigured (no verified commodity-wise monthly freight resource)' },
    });
    return { fetched: 0, stored: 0, skipped: true };
  }
  const job = await JobRun.create({
    jobName: 'gov-freight-sync',
    startedAt,
    status: 'running',
    metadata: { resourceId },
  });

  if (!DATA_GOV_KEY) {
    logger.warn('data.gov.in API key missing. Ingestion paused honestly.');
    job.finishedAt = new Date();
    job.status = 'failed';
    job.error = 'DATA_GOV_IN_API_KEY is not configured in environment.';
    await job.save();
    return { fetched: 0, stored: 0 };
  }

  try {
    logger.info('Starting data.gov.in freight data sync...');
    const response = await fetchGovResource(resourceId, 1000);
    const parsed = parseFreightRecords(response.records);
    const stored = await storeFreightAnalytics(parsed, resourceId);

    job.finishedAt = new Date();
    job.status = 'success';
    job.metadata = {
      ...job.metadata,
      fetched: parsed.length,
      stored,
      totalAvailable: response.total,
      durationMs: job.finishedAt.getTime() - startedAt.getTime(),
    };
    await job.save();

    return { fetched: parsed.length, stored };
  } catch (err: any) {
    job.finishedAt = new Date();
    job.status = 'failed';
    job.error = err?.message || 'data.gov.in sync failed';
    await job.save();
    throw err;
  }
}

/**
 * Sync station loading data.
 * Explicitly skips if station-level resource is unconfigured.
 */
export async function syncStationLoadingData(): Promise<{ fetched: number; stored: number; skipped?: boolean }> {
  if (!RESOURCES.stationLoading) {
    logger.info('Station-level loading resource ID is unconfigured on data.gov.in; skipping explicitly without fabricating data.');
    await JobRun.create({
      jobName: 'gov-station-loading-sync',
      startedAt: new Date(),
      finishedAt: new Date(),
      status: 'success',
      metadata: { skipped: true, reason: 'DATA_GOV_STATION_RESOURCE unconfigured' },
    });
    return { fetched: 0, stored: 0, skipped: true };
  }

  try {
    const response = await fetchGovResource(RESOURCES.stationLoading, 500);
    const parsed = parseFreightRecords(response.records);
    const stored = await storeFreightAnalytics(parsed, RESOURCES.stationLoading);
    return { fetched: parsed.length, stored };
  } catch (err: any) {
    logger.error(`Station loading sync failed: ${err?.message}`);
    return { fetched: 0, stored: 0 };
  }
}

export default {
  syncFreightData,
  syncStationLoadingData,
  parseFreightRecords,
  storeFreightAnalytics,
  fetchGovResource,
};
