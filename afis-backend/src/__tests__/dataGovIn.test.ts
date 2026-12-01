import axios from 'axios';
import FreightStat from '../models/FreightStat';
import JobRun from '../models/JobRun';
import Analytics from '../models/Analytics';
import { parseFreightRecords, storeFreightAnalytics, syncFreightData, syncStationLoadingData } from '../services/dataGovInService';
import { parseEnv } from '../config/env';
import sampleDataGov from '../../tests/fixtures/data_gov_sample.json';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

// The fixture is a made-up resource with the shape of a data.gov.in API response (see its title).
const FIXTURE_RESOURCE = sampleDataGov.index_name;

beforeEach(async () => {
  await FreightStat.deleteMany({});
  await JobRun.deleteMany({});
  jest.clearAllMocks();
});

describe('Government Freight Data (data.gov.in) Hardening', () => {
  test('parses and validates official dataset schema using Zod', () => {
    const parsed = parseFreightRecords(sampleDataGov.records);
    expect(parsed.length).toBe(6);

    const coal = parsed.find((r) => r.commodity === 'Coal');
    expect(coal).toBeDefined();
    expect(coal?.loadingMT).toBe(55.4);
    expect(coal?.source).toBe('data.gov.in');

    const ironOre = parsed.find((r) => r.commodity === 'Iron Ore');
    expect(ironOre).toBeDefined();
    expect(ironOre?.loadingMT).toBe(16.2);
  });

  test('dates a January-March month in the second calendar year of the financial year', () => {
    const [march] = parseFreightRecords([{ financial_year: '2025-2026', month: 'March', commodity: 'Coal', loading: 1 }]);
    expect(march).toEqual(expect.objectContaining({ year: 2026, monthIndex: 3, financialYear: '2025-26' }));
    const [april] = parseFreightRecords([{ financial_year: '2025-26', month: 'April', commodity: 'Coal', loading: 1 }]);
    expect(april).toEqual(expect.objectContaining({ year: 2025, monthIndex: 4 }));
    const [annual] = parseFreightRecords([{ financial_year: '2024-25', commodity: 'Coal', loading: 1 }]);
    expect(annual).toEqual(expect.objectContaining({ year: 2024, monthIndex: null, month: 'Annual', financialYear: '2024-25' }));
  });

  test('never dates a record "now": records without a year or with an unreadable month are skipped', () => {
    expect(parseFreightRecords([{ month: 'March', commodity: 'Coal', loading: 5 }])).toEqual([]);
    expect(parseFreightRecords([{ year: 'unknown', commodity: 'Coal', loading: 5 }])).toEqual([]);
    expect(parseFreightRecords([{ year: '2024', month: 'Q3', commodity: 'Coal', loading: 5 }])).toEqual([]);
    expect(parseFreightRecords([{ financial_year: '2024-26', month: 'May', commodity: 'Coal', loading: 5 }])).toEqual([]);
  });

  test('stores valid records in FreightStat with the resource they came from, and no invented prediction', async () => {
    const parsed = parseFreightRecords(sampleDataGov.records);
    const storedCount = await storeFreightAnalytics(parsed, FIXTURE_RESOURCE);
    expect(storedCount).toBe(6);

    const stats = await FreightStat.find({});
    expect(stats.length).toBe(6);

    const coalStat = await FreightStat.findOne({ commodity: 'Coal' });
    expect(coalStat).not.toBeNull();
    expect(coalStat?.tonnes).toBe(55.4);
    expect(coalStat?.period).toBe('2026-03');
    expect(coalStat?.resourceId).toBe(FIXTURE_RESOURCE);
    expect(coalStat?.fetchedAt).toBeInstanceOf(Date);

    const legacy = await Analytics.findOne({ commodity: 'Coal', source: 'data.gov.in' }).lean();
    expect(legacy?.actualDemand).toBe(55.4);
    expect(legacy?.predictedDemand).toBeUndefined();
  });

  test('syncFreightData executes for a configured resource and logs success in JobRun', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      status: 200,
      data: sampleDataGov,
    });

    const result = await syncFreightData(FIXTURE_RESOURCE);
    expect(result.fetched).toBe(6);
    expect(result.stored).toBe(6);
    expect(mockedAxios.get).toHaveBeenCalledWith(expect.stringContaining(`/${FIXTURE_RESOURCE}`), expect.anything());

    const job = await JobRun.findOne({ jobName: 'gov-freight-sync' });
    expect(job).not.toBeNull();
    expect(job?.status).toBe('success');
    expect(job?.metadata?.fetched).toBe(6);
  });

  test('no freight resource is configured by default (the former default was the Mandi price dataset)', () => {
    const parsed = parseEnv({ JWT_SECRET: 'j'.repeat(32), JWT_REFRESH_SECRET: 'r'.repeat(32) });
    expect(parsed.DATA_GOV_FREIGHT_RESOURCE).toBe('');
  });

  test('syncFreightData skips without calling data.gov.in when no resource is configured', async () => {
    const result = await syncFreightData('');
    expect(result).toEqual({ fetched: 0, stored: 0, skipped: true });
    expect(mockedAxios.get).not.toHaveBeenCalled();
    const job = await JobRun.findOne({ jobName: 'gov-freight-sync' });
    expect(job?.metadata).toEqual(expect.objectContaining({ skipped: true, reason: expect.stringMatching(/unconfigured/) }));
  });

  test('syncStationLoadingData explicitly skips when resource is unconfigured without fabricating data', async () => {
    const result = await syncStationLoadingData();
    expect(result.skipped).toBe(true);
    expect(result.fetched).toBe(0);
    expect(result.stored).toBe(0);

    const job = await JobRun.findOne({ jobName: 'gov-station-loading-sync' });
    expect(job).not.toBeNull();
    expect(job?.metadata?.skipped).toBe(true);
  });
});
