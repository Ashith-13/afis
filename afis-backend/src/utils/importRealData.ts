/**
 * importRealData.ts
 *
 * Imports available data.gov.in freight records.
 *
 * IMPORTANT:
 * This script does NOT generate fake historical months from a single
 * government record.
 *
 * It only stores records that were actually returned by the API.
 *
 * Static IR baseline data is intentionally kept in the application code
 * and is used by the prediction service as a clearly labelled fallback.
 */

import env from '../config/env';
import mongoose from 'mongoose';
import axios from 'axios';

const MONGODB_URI = env.MONGODB_URI;

const DATA_GOV_KEY =
  env.DATA_GOV_IN_API_KEY ||
  env.DATA_GOV_KEY ||
  '';

const DATA_GOV_BASE_URL =
  env.DATA_GOV_IN_BASE_URL;

const GOV_FREIGHT_RESOURCE =
  env.DATA_GOV_FREIGHT_RESOURCE;

/**
 * Minimal schemas.
 */
const DemandSchema =
  new mongoose.Schema(
    {
      station: String,
      commodity: String,
      month: String,
      actualDemand: Number,
      predictedDemand: Number,
      year: Number,
      monthIndex: Number,
      dataSource: String,
      source: String,
      createdAt: {
        type: Date,
        default: Date.now,
      },
    },
    {
      strict: false,
    }
  );

const AlertSchema =
  new mongoose.Schema(
    {
      message: String,
      severity: String,
      category: String,
      isResolved: {
        type: Boolean,
        default: false,
      },
      timestamp: {
        type: Date,
        default: Date.now,
      },
      relatedEntity: String,
      dataSource: String,
    },
    {
      strict: false,
    }
  );

const Demand =
  mongoose.models.Demand ||
  mongoose.model(
    'Demand',
    DemandSchema
  );

const Alert =
  mongoose.models.Alert ||
  mongoose.model(
    'Alert',
    AlertSchema
  );

const STATION_ALIASES: Record<
  string,
  string
> = {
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

const COMMODITY_MAP: Record<
  string,
  string
> = {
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
  'IRON ORE': 'Iron Ore',
  IRONORE: 'Iron Ore',
  CONTAINER: 'Containers',
  CONTAINERS: 'Containers',
  LIMESTONE: 'Limestone',
};

const KNOWN_STATIONS = [
  'Mumbai',
  'Delhi',
  'Chennai',
  'Kolkata',
  'Bengaluru',
  'Hyderabad',
  'Ahmedabad',
  'Pune',
  'Jaipur',
  'Surat',
  'Nagpur',
  'Lucknow',
  'Patna',
  'Varanasi',
  'Raipur',
  'Bhopal',
  'Vizag',
  'Howrah',
  'Coimbatore',
  'Mysuru',
  'Vijayawada',
];

const MONTH_INDEX: Record<
  string,
  number
> = {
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

function normalizeStation(
  raw: unknown
): string {
  const value =
    String(raw || '')
      .toUpperCase()
      .trim();

  const keys =
    Object.keys(
      STATION_ALIASES
    ).sort(
      (a, b) =>
        b.length - a.length
    );

  for (const key of keys) {
    if (
      value.includes(key)
    ) {
      return STATION_ALIASES[key];
    }
  }

  return String(raw || '').trim();
}

function normalizeCommodity(
  raw: unknown
): string {
  const value =
    String(raw || '')
      .toUpperCase()
      .trim();

  const keys =
    Object.keys(
      COMMODITY_MAP
    ).sort(
      (a, b) =>
        b.length - a.length
    );

  for (const key of keys) {
    if (
      value.includes(key)
    ) {
      return COMMODITY_MAP[key];
    }
  }

  return String(raw || '').trim();
}

function parseNumber(
  value: unknown
): number {
  const parsed =
    Number.parseFloat(
      String(
        value ?? ''
      ).replace(/,/g, '')
    );

  return Number.isFinite(
    parsed
  )
    ? parsed
    : 0;
}

function getValue(
  record: any,
  keys: string[]
): unknown {
  for (const key of keys) {
    if (
      record?.[key] !==
        undefined &&
      record?.[key] !== null &&
      String(
        record[key]
      ).trim() !== ''
    ) {
      return record[key];
    }
  }

  return '';
}

function getMonthIndex(
  month: string
): number {
  const value =
    month
      .toLowerCase()
      .trim();

  for (const [
    name,
    index,
  ] of Object.entries(
    MONTH_INDEX
  )) {
    if (
      value.includes(name)
    ) {
      return index;
    }
  }

  const numeric =
    Number.parseInt(
      value,
      10
    );

  if (
    numeric >= 1 &&
    numeric <= 12
  ) {
    return numeric;
  }

  return 0;
}

async function fetchGovData(
  resourceId: string,
  limit = 1000
): Promise<any[]> {
  if (!DATA_GOV_KEY) {
    console.error(
      '❌ DATA_GOV_IN_API_KEY or DATA_GOV_KEY is not configured.'
    );

    return [];
  }

  try {
    const response =
      await axios.get(
        `${DATA_GOV_BASE_URL}/${resourceId}`,
        {
          params: {
            'api-key':
              DATA_GOV_KEY,
            format: 'json',
            limit,
          },

          timeout: 30000,
        }
      );

    const records =
      response.data?.records ||
      response.data?.data ||
      [];

    console.log(
      `📡 data.gov.in returned ${records.length} records`
    );

    if (
      records.length > 0
    ) {
      console.log(
        '📋 Sample fields:',
        Object.keys(
          records[0]
        ).join(', ')
      );
    }

    return records;
  } catch (error: any) {
    console.error(
      `❌ data.gov.in request failed: ${
        error?.response?.status ||
        error?.message ||
        'unknown error'
      }`
    );

    return [];
  }
}

function buildDemandRecords(
  records: any[]
): Array<Record<string, unknown>> {
  const results: Array<
    Record<string, unknown>
  > = [];

  for (const record of records) {
    const rawStation =
      getValue(
        record,
        [
          'station_name',
          'station',
          'origin',
          'origin_station',
          'source',
        ]
      );

    const rawCommodity =
      getValue(
        record,
        [
          'commodity',
          'commodity_name',
          'goods_type',
          'item',
          'goods',
        ]
      );

    const rawQuantity =
      getValue(
        record,
        [
          'quantity',
          'loading_mt',
          'loading',
          'tonnes',
          'tonnage',
          'actual_loading',
        ]
      );

    const rawMonth =
      getValue(
        record,
        [
          'month',
          'month_name',
        ]
      );

    const rawYear =
      getValue(
        record,
        [
          'year',
          'financial_year',
        ]
      );

    const station =
      normalizeStation(
        rawStation
      );

    const commodity =
      normalizeCommodity(
        rawCommodity
      );

    const quantity =
      parseNumber(
        rawQuantity
      );

    const month =
      String(
        rawMonth || ''
      ).trim();

    const parsedYear =
      Number.parseInt(
        String(
          rawYear || ''
        ),
        10
      );

    if (
      !KNOWN_STATIONS.includes(
        station
      )
    ) {
      continue;
    }

    if (!commodity) {
      continue;
    }

    if (
      quantity <= 0
    ) {
      continue;
    }

    // A record without a year cannot be dated; it is skipped, never dated "now".
    if (!Number.isFinite(parsedYear)) {
      continue;
    }

    const monthIndex =
      getMonthIndex(
        month
      );

    const year = parsedYear;

    results.push({
      station,
      commodity,
      month:
        month ||
        `Month ${monthIndex || ''}`,
      monthIndex,
      year,
      actualDemand:
        Math.round(quantity),
      predictedDemand:
        Math.round(quantity),
      dataSource:
        'data.gov.in',
      source:
        'data.gov.in',
      createdAt:
        new Date(),
    });
  }

  return results;
}

/**
 * These are actual external-source alert references only when supplied
 * by a verified feed. We deliberately do not invent live operational alerts.
 */
async function clearImportedData(): Promise<void> {
  await Demand.deleteMany({
    dataSource:
      'data.gov.in',
  });

  await Alert.deleteMany({
    dataSource:
      'data.gov.in',
  });
}

async function importRealData() {
  console.log(
    '🚀 AFIS data.gov.in import'
  );

  console.log(
    '━'.repeat(60)
  );

  await mongoose.connect(
    MONGODB_URI
  );

  console.log(
    '✅ MongoDB connected'
  );

  // No default resource: the former default was the Mandi commodity-price dataset, not railway
  // freight. Historical railway statistics are imported with `dev-local.js --datasets import`.
  if (!GOV_FREIGHT_RESOURCE) {
    console.log('⚠️ DATA_GOV_FREIGHT_RESOURCE is not configured; nothing was imported or deleted.');
    await mongoose.disconnect();
    return;
  }

  const records =
    await fetchGovData(
      GOV_FREIGHT_RESOURCE
    );

  if (
    records.length === 0
  ) {
    console.log(
      '⚠️ No government records available.'
    );

    console.log(
      'Nothing was generated or fabricated.'
    );

    await mongoose.disconnect();

    return;
  }

  const demandRecords =
    buildDemandRecords(
      records
    );

  console.log(
    `📊 Parsed ${demandRecords.length} usable government records`
  );

  if (
    demandRecords.length === 0
  ) {
    console.log(
      '⚠️ API responded, but none of the returned fields matched the application schema.'
    );

    console.log(
      'Check the sample field names printed above.'
    );

    await mongoose.disconnect();

    return;
  }

  console.log(
    '🗑️ Removing previous data.gov.in imports...'
  );

  await clearImportedData();

  await Demand.insertMany(
    demandRecords,
    {
      ordered: false,
    }
  );

  console.log(
    `✅ Inserted ${demandRecords.length} data.gov.in demand records`
  );

  console.log(
    '\n' +
      '━'.repeat(60)
  );

  console.log(
    '✅ Import complete'
  );

  console.log(
    `   Government records received: ${records.length}`
  );

  console.log(
    `   Records imported:            ${demandRecords.length}`
  );

  console.log(
    '   Generated fake records:       0'
  );

  await mongoose.disconnect();

  console.log(
    '🔌 MongoDB disconnected'
  );
}

importRealData().catch(
  async error => {
    console.error(
      '❌ Import failed:',
      error?.message ||
        error
    );

    try {
      await mongoose.disconnect();
    } catch {
      // Ignore disconnect errors.
    }

    process.exit(1);
  }
);
