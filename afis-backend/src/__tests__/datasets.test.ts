/**
 * Dataset registry: CSV reading, table parsers on the real data.gov.in files, staging imports
 * (idempotent, validated, publish-gated, roll-back-able), cross-dataset checks, the read API and
 * its access control, the data.gov.in API client, and the IMD / FOIS-CRIS adapters.
 */
jest.unmock('../models/User');

import fs from 'fs';
import os from 'os';
import path from 'path';
import axios from 'axios';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import User from '../models/User';
import HistoricalFreightStat from '../models/HistoricalFreightStat';
import DatasetRegistryEntry from '../models/DatasetRegistryEntry';
import DatasetImportRun from '../models/DatasetImportRun';
import datasetRoutes from '../routes/datasetRoutes';
import { DatasetFileError, parsePublishedNumber, readCsv, sniffContent } from '../services/datasets/csv';
import { consecutive, parseFinancialYear, parseMonth, zoneFor } from '../services/datasets/periods';
import { DATASETS, findDataset } from '../services/datasets/registry';
import { importAll, importDataset, publishAllValid, publishDataset, PublishRefused, rollbackDataset, scanDataDir } from '../services/datasets/importer';
import { freightHistory } from '../services/datasets/history';
import { DataGovApiError, fetchOgdResource, ogdAsTable, verifyDatasetAgainstApi } from '../services/datasets/dataGovApi';
import { imdRequest, imdStatus } from '../services/providers/imdProvider';
import { DisabledOperationalFeed, FixtureOperationalFeed, getOperationalFeedProvider, MOCK_LABEL } from '../services/providers/operationalFeed';
import { ProviderUnavailableError } from '../services/providers/providerStatus';
import { nationalCoverage } from '../services/providers';
import { testUtils } from './setup';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const REPO_DATA = path.resolve(__dirname, '..', '..', '..', 'data');
const A = 'rs263-q937-national-freight-key-stats';
const B = 'rs253-q1417-zone-monthly-freight-loading';
const C = 'rs253-q1417-zone-monthly-freight-revenue';
const Z = 'rs260-q1879-zone-freight-revenue';
const F267 = 'rs267-q3956-national-freight-carried';
const L270 = 'rs270-q3332-national-freight-loading';
const SPEED = 'rs262-q784-average-train-speed';

const csv = (s: string) => Buffer.from(s, 'utf8');
const parseFile = (id: string, dir = REPO_DATA) => {
  const d = findDataset(id)!;
  return d.parse!(readCsv(fs.readFileSync(path.join(dir, d.file!.name))));
};

let workDir: string;
beforeAll(async () => {
  await HistoricalFreightStat.init();
  await DatasetRegistryEntry.init();
});
beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afis-datasets-'));
  for (const f of fs.readdirSync(REPO_DATA)) fs.copyFileSync(path.join(REPO_DATA, f), path.join(workDir, f));
  process.env.DATASETS_DIR = workDir;
  mockedAxios.get.mockReset();
});
afterEach(() => {
  delete process.env.DATASETS_DIR;
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe('CSV reader', () => {
  it('reads BOM, CRLF, LF and CR-only files and quoted fields', () => {
    expect(readCsv(csv('﻿a,b\r\n1,2\r\n')).header).toEqual(['a', 'b']);
    const quoted = readCsv(csv('name,note\n"Zone, East","said ""hi""\nnext line"\n'));
    expect(quoted.rows[0].cells).toEqual(['Zone, East', 'said "hi"\nnext line']);
    const mac = readCsv(csv('y,v\r2020-21,1\r2021-22,2\r\n'));
    expect(mac.rows.map((r) => r.cells[0])).toEqual(['2020-21', '2021-22']);
    expect(mac.warnings.join(' ')).toMatch(/CR-only/);
    expect(mac.physicalLines).toBe(3);
  });

  it('decodes UTF-16 and falls back to Windows-1252 with a warning', () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a,b\r\n1,2\r\n', 'utf16le')]);
    expect(readCsv(utf16).rows[0].cells).toEqual(['1', '2']);
    const latin = Buffer.from([0x5a, 0x6f, 0x6e, 0x65, 0x0a, 0x43, 0xe9, 0x0a]); // "Zone\nCé\n" in Windows-1252
    const t = readCsv(latin);
    expect(t.rows[0].cells[0]).toBe('Cé');
    expect(t.encoding).toBe('windows-1252');
    expect(t.warnings.join(' ')).toMatch(/not valid UTF-8/);
  });

  it.each([
    ['empty', Buffer.alloc(0), 'empty-file'],
    ['whitespace', csv('  \r\n \n'), 'empty-file'],
    ['header only', csv('Year,Freight Loading (in Million Tonnes)\r\n'), 'header-only'],
    ['HTML error page', csv('<!DOCTYPE html><html><head><title>403</title></head></html>'), 'html-not-data'],
    ['XML', csv('<?xml version="1.0"?><root/>'), 'unsupported-format'],
    ['JSON', csv('{"records": []}'), 'unsupported-format'],
    ['XLSX (zip)', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 'unsupported-format'],
    ['XLS (OLE2)', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]), 'unsupported-format'],
    ['PDF', csv('%PDF-1.7 ...'), 'unsupported-format'],
    ['binary', Buffer.from([0x41, 0x00, 0x42, 0x00, 0x43]), 'unsupported-format'],
    ['unterminated quote', csv('a,b\n"open,2\n'), 'malformed-csv'],
  ])('rejects %s', (_label, buf, code) => {
    expect(() => readCsv(buf)).toThrow(DatasetFileError);
    try { readCsv(buf); } catch (e) { expect((e as DatasetFileError).code).toBe(code); }
  });

  it('warns about repeated or empty header names', () => {
    expect(readCsv(csv('a,a,\n1,2,3\n')).warnings.join(' ')).toMatch(/repeats the column "a".*empty column|empty column.*repeats/s);
    expect(sniffContent(csv('Year,Value\n2020-21,1\n'))).toBe('text');
  });

  it('parses published numbers strictly (blank and text are null, never 0)', () => {
    expect(parsePublishedNumber('1,233.50')).toBe(1233.5);
    expect(parsePublishedNumber('-2')).toBe(-2);
    for (const raw of ['', 'NA', '12a', '1.2.3', '—']) expect(parsePublishedNumber(raw)).toBeNull();
  });
});

describe('Periods and zones', () => {
  it('parses financial years strictly', () => {
    expect(parseFinancialYear('2020-21')).toEqual(expect.objectContaining({ key: 'FY2020-21', provisional: false }));
    expect(parseFinancialYear('2020-2021')?.key).toBe('FY2020-21');
    expect(parseFinancialYear('2022-23 (Provisional)')).toEqual(expect.objectContaining({ key: 'FY2022-23', provisional: true }));
    expect(parseFinancialYear('2099-00')?.key).toBe('FY2099-00');
    expect(parseFinancialYear('2020-21')?.start.toISOString()).toBe('2020-04-01T00:00:00.000Z');
    expect(parseFinancialYear('2020-21')?.end.toISOString()).toBe('2021-03-31T00:00:00.000Z');
    for (const bad of ['2020-22', '2020', 'FY21', '2020-2022', 'Total']) expect(parseFinancialYear(bad)).toBeNull();
  });

  it('parses the months as the tables write them', () => {
    expect(['Mar-20', 'Apr.-20', 'Sept.-20', 'Jan.-21'].map((m) => parseMonth(m)?.key)).toEqual(['2020-03', '2020-04', '2020-09', '2021-01']);
    expect(parseMonth('Feb-24')?.end.toISOString()).toBe('2024-02-29T00:00:00.000Z');
    for (const bad of ['March 2020', 'Mar-2020', 'Foo-20', '']) expect(parseMonth(bad)).toBeNull();
    expect(consecutive(['Mar-20', 'Apr.-20', 'May-20'].map((m) => parseMonth(m)!))).toBe(true);
    expect(consecutive(['Mar-20', 'May-20'].map((m) => parseMonth(m)!))).toBe(false);
  });

  it('maps the published zone names to official codes and refuses unknown names', () => {
    expect(zoneFor('Northeast Frontier')?.code).toBe('NFR');
    expect(zoneFor('East Coast')?.code).toBe('ECoR');
    expect(zoneFor('South East Central Railway')?.code).toBe('SECR');
    expect(zoneFor('Konkan')).toBeNull();
  });
});

describe('Parsers on the real data.gov.in files', () => {
  it('key statistics 2020-21 to 2022-23 (263/937): 3 years, loading and revenue', () => {
    const r = parseFile(A);
    expect(r.errors).toEqual([]);
    expect(r.records).toHaveLength(6);
    const v = (metric: string, fy: string) => r.records.find((x) => x.metric === metric && x.period.key === fy)?.value;
    expect(v('freight_loading', 'FY2020-21')).toBe(1230.94);
    expect(v('freight_revenue', 'FY2022-23')).toBe(162262.9);
  });

  it('zone monthly loading (253/1417): 16 zones x 11 months + published totals, totals equal the sums', () => {
    const r = parseFile(B);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.records).toHaveLength(16 * 11 + 11);
    expect(r.records.find((x) => x.zoneCode === 'ECoR' && x.period.key === '2021-01')?.value).toBe(20.42);
    expect(r.records.find((x) => x.isPublishedTotal && x.period.key === '2020-04')?.value).toBe(65.3);
    expect(new Set(r.records.map((x) => x.rowKey)).size).toBe(r.records.length);
  });

  it('zone revenue (260/1879): provisional 2022-23 kept as provisional', () => {
    const r = parseFile(Z);
    expect(r.errors).toEqual([]);
    expect(r.records).toHaveLength(16 * 3 + 3);
    const nfr = r.records.find((x) => x.zoneCode === 'NFR' && x.period.key === 'FY2021-22');
    expect(nfr?.value).toBe(2606.52);
    expect(r.records.filter((x) => x.period.key === 'FY2022-23').every((x) => x.valueStatus === 'provisional')).toBe(true);
  });

  it('freight carried (267) and loading 2014-15 to 2024-25 (270)', () => {
    const c = parseFile(F267);
    expect(c.errors).toEqual([]);
    expect(c.records).toHaveLength(10);
    expect(c.records.find((x) => x.period.key === 'FY2024-25')?.valueStatus).toBe('provisional');
    const l = parseFile(L270);
    expect(l.errors).toEqual([]);
    expect(l.records.map((x) => x.value)).toEqual([1098, 1104, 1109, 1162, 1223, 1210, 1233, 1418, 1512, 1591, 1617]);
  });

  it('average speeds (262/784): CR-only rows read, NA kept as not available, 2023-24 partial', () => {
    const r = parseFile(SPEED);
    expect(r.errors).toEqual([]);
    expect(r.records).toHaveLength(21);
    const goods = r.records.filter((x) => x.trainType === 'Goods');
    expect(goods.map((x) => x.value)).toEqual([23.3, 23.2, 23.6, null, null, null, 23.6]);
    expect(goods[3]).toEqual(expect.objectContaining({ valueStatus: 'not-available', note: expect.stringMatching(/Covid/) }));
    expect(goods[6]).toEqual(expect.objectContaining({ valueStatus: 'partial-period', note: expect.stringMatching(/November 2023/) }));
  });
});

describe('Parsers reject changed or broken tables', () => {
  const zoneTable = (body: string) => findDataset(B)!.parse!(readCsv(csv(body)));
  const header = 'Zonal Railways,Mar-20,Apr.-20,May-20,Jun-20,Jul-20,Aug.-20,Sept.-20,Oct.-20,Nov-20,Dec-20,Jan.-21';
  const row = (name: string, v = '1') => `${name},${Array(11).fill(v).join(',')}`;

  it('unexpected columns, unknown zones, text values, duplicate zones and wrong coverage are errors', () => {
    expect(zoneTable(`Zone,${header.split(',').slice(1).join(',')}\n${row('Central')}\n`).errors.join(' ')).toMatch(/zone column/);
    expect(zoneTable(`${header}\n${row('Konkan')}\n`).errors.join(' ')).toMatch(/not a known zonal railway/);
    expect(zoneTable(`${header}\n${row('Central', 'x')}\n`).errors.join(' ')).toMatch(/"x" is not a number/);
    expect(zoneTable(`${header}\n${row('Central')}\n${row('Central')}\n`).errors.join(' ')).toMatch(/repeats the zone/);
    expect(zoneTable(`${header.replace(',Jan.-21', '')}\n${row('Central').replace(/,1$/, '')}\n`).errors.join(' ')).toMatch(/dataset title covers/);
    expect(zoneTable(`${header.replace('May-20', 'Jul-20')}\n${row('Central')}\n`).errors.join(' ')).toMatch(/not consecutive/);
    expect(zoneTable(`${header}\nCentral,1,2\n`).errors.join(' ')).toMatch(/has 3 columns/);
  });

  it('a published Total that differs from the sum is a warning (kept as published), a missing zone is listed', () => {
    const r = zoneTable(`${header}\n${row('Central', '2')}\n${row('Eastern', '3')}\n${row('Total', '9')}\n`);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join(' ')).toMatch(/published Total \(9\) differs from the sum of the zones \(5\)/);
    expect(r.warnings.join(' ')).toMatch(/Zones not in the table: .*ECR/);
    expect(r.records.find((x) => x.isPublishedTotal)?.value).toBe(9);
  });

  it('national tables check their headers and years', () => {
    const parse = (body: string) => findDataset(L270)!.parse!(readCsv(csv(body)));
    expect(parse('Year,Loading\n2014-15,1\n').errors.join(' ')).toMatch(/Column 2 should match/);
    expect(parse('Year,Freight Loading (in Million Tonnes)\n2014-15,1\n2014-15,2\n').errors.join(' ')).toMatch(/repeats FY2014-15/);
    expect(parse('Year,Freight Loading (in Million Tonnes)\n2014-16,1\n').errors.join(' ')).toMatch(/not a financial year/);
  });
});

describe('Importer: staging, idempotency, publication, rollback', () => {
  it('stages every present file, reports the duplicate copy, the missing file and the unparsed dataset', async () => {
    const results = await importAll({ trigger: 'test' });
    const by = Object.fromEntries(results.map((r) => [r.datasetId, r]));
    expect(by[A]).toEqual(expect.objectContaining({ status: 'imported', validation: 'valid' }));
    expect(by[B].counts).toEqual(expect.objectContaining({ inserted: 187, duplicateKeys: 0 }));
    expect(by[Z].warnings.join(' ')).toMatch(/Byte-identical copies .*\(1\)\.csv/);
    expect(by[C].status).toBe('missing-file');
    expect(by['ogd-freight-ntkm-commodity-upto-2013-14'].status).toBe('not-importable');
    expect(await HistoricalFreightStat.countDocuments()).toBe(6 + 187 + 51 + 10 + 11 + 21);
    expect(await HistoricalFreightStat.countDocuments({ stage: 'published' })).toBe(0);
    expect((await DatasetRegistryEntry.findOne({ datasetId: C }))?.status).toBe('missing-file');
    expect(scanDataDir(workDir).duplicates['RS_Session_260_AU_1879_A.csv']).toEqual(['RS_Session_260_AU_1879_A (1).csv']);
  });

  it('re-importing changes nothing and adds no rows; a changed value goes back to staging', async () => {
    await importAll({ trigger: 'test' });
    await publishDataset(L270, { by: 'test' });
    const before = await HistoricalFreightStat.countDocuments();
    const again = await importDataset(L270, { trigger: 'test' });
    expect(again).toEqual(expect.objectContaining({ status: 'unchanged' }));
    expect(again.counts).toEqual(expect.objectContaining({ inserted: 0, updated: 0, unchanged: 11 }));
    expect(await HistoricalFreightStat.countDocuments()).toBe(before);
    expect((await DatasetRegistryEntry.findOne({ datasetId: L270 }))?.status).toBe('published');
    expect(await DatasetImportRun.countDocuments({ datasetId: L270 })).toBe(2);

    const file = path.join(workDir, findDataset(L270)!.file!.name);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('2016-17,1109', '2016-17,1110'));
    const revised = await importDataset(L270, { trigger: 'test' });
    expect(revised.counts).toEqual(expect.objectContaining({ updated: 1, unchanged: 10 }));
    expect((await HistoricalFreightStat.findOne({ datasetId: L270, periodKey: 'FY2016-17' }))?.stage).toBe('staged');
    expect((await DatasetRegistryEntry.findOne({ datasetId: L270 }))?.status).toBe('staged');
  });

  it('a file that fails validation stages nothing and keeps earlier rows', async () => {
    const name = findDataset(A)!.file!.name;
    fs.writeFileSync(path.join(workDir, name), '<html><head><title>Error</title></head><body>Session expired</body></html>');
    const bad = await importDataset(A, { trigger: 'test' });
    expect(bad).toEqual(expect.objectContaining({ status: 'unusable', validation: 'unusable' }));
    expect(bad.errors.join(' ')).toMatch(/HTML page/);
    expect(await HistoricalFreightStat.countDocuments({ datasetId: A })).toBe(0);
    expect((await DatasetRegistryEntry.findOne({ datasetId: A }))?.status).toBe('unusable');
    expect((await DatasetImportRun.findOne({ datasetId: A }))?.status).toBe('failed');
    await expect(publishDataset(A, { by: 'test' })).rejects.toBeInstanceOf(PublishRefused);

    fs.copyFileSync(path.join(REPO_DATA, name), path.join(workDir, name));
    await importDataset(A, { trigger: 'test' });
    fs.writeFileSync(path.join(workDir, name), 'Year,Freight Loading (In Million Tonnes)\r\n');
    const headerOnly = await importDataset(A, { trigger: 'test' });
    expect(headerOnly.errors.join(' ')).toMatch(/header but no data rows/);
    expect(await HistoricalFreightStat.countDocuments({ datasetId: A })).toBe(6);
    expect((await DatasetRegistryEntry.findOne({ datasetId: A }))?.status).toBe('staged');
  });

  it('publishes validated datasets only; the speeds dataset waits for review', async () => {
    await importAll({ trigger: 'test' });
    const r = await publishAllValid('test');
    expect(r.published.sort()).toEqual([A, B, Z, F267, L270].sort());
    expect(r.skipped).toEqual([expect.objectContaining({ id: SPEED, reason: expect.stringMatching(/needs review.*unit/) })]);
    expect(await HistoricalFreightStat.countDocuments({ datasetId: SPEED, stage: 'published' })).toBe(0);
    await publishDataset(SPEED, { by: 'test', reviewed: true });
    expect(await HistoricalFreightStat.countDocuments({ datasetId: SPEED, stage: 'published' })).toBe(21);
  });

  it('records cross-dataset checks without merging the series', async () => {
    await importAll({ trigger: 'test' });
    const checks = (id: string) => DatasetRegistryEntry.findOne({ datasetId: id }).lean().then((e) => e!.validation.crossChecks);
    const a = await checks(A);
    expect(a.find((c) => c.with === Z)).toEqual(expect.objectContaining({ result: 'pass' }));
    const loading = a.find((c) => c.with === F267 && /loading/.test(c.check));
    expect(loading).toEqual(expect.objectContaining({ result: 'differs', detail: expect.stringMatching(/2020-21: 1230\.94 vs 1233 \(2\.06\)/) }));
    expect((await checks(L270)).find((c) => c.with === F267)?.result).toBe('pass');
  });

  it('rollback removes only that dataset’s rows', async () => {
    await importAll({ trigger: 'test' });
    await mongoose.connection.collection('demands').insertOne({ station: 'Sentinel', commodity: 'Coal' });
    const total = await HistoricalFreightStat.countDocuments();
    expect(await rollbackDataset(B)).toEqual({ removed: 187 });
    expect(await HistoricalFreightStat.countDocuments()).toBe(total - 187);
    expect(await HistoricalFreightStat.countDocuments({ datasetId: L270 })).toBe(11);
    expect(await mongoose.connection.collection('demands').countDocuments({ station: 'Sentinel' })).toBe(1);
    expect((await DatasetRegistryEntry.findOne({ datasetId: B }))?.status).toBe('rolled-back');
  });
});

describe('History service and /api/datasets', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/datasets', datasetRoutes);
  let seq = 0;
  const person = async (role: 'industry' | 'operator') => {
    seq += 1;
    const user = await User.create({ name: `Data ${seq}`, email: `data${seq}@test.test`, password: 'Password123!', role, isActive: true, isEmailVerified: true });
    return `Bearer ${testUtils.generateAccessToken({ id: String(user._id), email: user.email, role })}`;
  };

  it('serves only published series, each with its source, and says why others are missing', async () => {
    await importAll({ trigger: 'test' });
    await publishDataset(L270, { by: 'test' });
    await publishDataset(B, { by: 'test' });
    const h = await freightHistory();
    expect(new Set(h.series.map((s) => s.datasetId))).toEqual(new Set([L270, B]));
    const national = h.series.find((s) => s.datasetId === L270)!;
    expect(national).toEqual(expect.objectContaining({ metric: 'freight_loading', unit: 'million_tonnes', scope: 'national', label: 'India' }));
    expect(national.points[0]).toEqual(expect.objectContaining({ periodKey: 'FY2014-15', value: 1098, periodStart: '2014-04-01' }));
    expect(h.series.find((s) => s.key === 'ECoR')?.label).toBe('East Coast Railway (ECoR)');
    expect(h.datasets[L270]).toEqual(expect.objectContaining({
      reference: 'Rajya Sabha Session 270, Unstarred Question No. 3332', apiResourceId: '5fb06c06-5c1e-4a55-86a8-507b089fc748',
      licence: 'Government Open Data License - India', validation: 'valid',
    }));
    const reasons = Object.fromEntries(h.notPublished.map((n) => [n.id, n.reason]));
    expect(reasons[A]).toMatch(/not yet published/);
    expect(reasons[SPEED]).toMatch(/Awaiting review/);
    expect(reasons[C]).toMatch(/File not supplied/);
  });

  it('lets any signed-in user read the registry, history and providers; import history is for operators', async () => {
    await importAll({ trigger: 'test' });
    const industry = await person('industry');
    const operator = await person('operator');
    await request(app).get('/api/datasets').expect(401);
    const list = (await request(app).get('/api/datasets').set('Authorization', industry).expect(200)).body.data.datasets;
    expect(list).toHaveLength(DATASETS.length);
    const fois = list.find((d: any) => d.meta.id === 'fois-cris-operational-feed');
    expect(fois.meta).toEqual(expect.objectContaining({ classification: 'operational', access: expect.objectContaining({ status: 'not-authorised' }) }));
    expect(list.find((d: any) => d.meta.id === 'afis-seed-demo-demand').meta.classification).toBe('simulated');
    await request(app).get('/api/datasets/history/freight').set('Authorization', industry).expect(200);

    const providers = await request(app).get('/api/datasets/providers').set('Authorization', industry).expect(200);
    const states = Object.fromEntries(providers.body.data.providers.map((p: any) => [p.id, p.state]));
    expect(states).toEqual(expect.objectContaining({ 'imd-api': 'awaiting-access', 'fois-cris-operational-feed': 'not-authorised', 'data-gov-in': 'available' }));
    expect(JSON.stringify(providers.body)).not.toContain(process.env.DATA_GOV_KEY as string);
    // The measured national coverage shipped with AFIS: the planning network is a small part of it.
    const national = providers.body.data.nationalCoverage;
    expect(national).toEqual(expect.objectContaining({ afisHubs: 23, afisHubsLocated: 23, measure: expect.stringMatching(/not route length/) }));
    expect(national.openStations).toBeGreaterThan(1000);
    expect(national.afisShareOfOsmStations).toBeLessThan(1);

    await request(app).get(`/api/datasets/${A}/runs`).set('Authorization', industry).expect(403);
    const runs = (await request(app).get(`/api/datasets/${A}/runs`).set('Authorization', operator).expect(200)).body.data.runs;
    expect(runs[0]).toEqual(expect.objectContaining({ kind: 'file-import', status: 'success', counts: expect.objectContaining({ inserted: 6 }) }));
    await request(app).get('/api/datasets/nope/runs').set('Authorization', operator).expect(404);
  });
});

describe('data.gov.in API client', () => {
  const page = (records: any[], total: number, extra: Record<string, unknown> = {}) => ({
    data: {
      title: 'Year-wise Details of Freight Loading and Revenue by Indian Railway Several Measures from 2014-15 to 2024-25',
      field: [{ id: 'year', name: 'Year', type: 'keyword' }, { id: 'freight_loading__in_million_tonnes_', name: 'Freight Loading (in Million Tonnes)', type: 'double' }],
      records, total, count: records.length, status: 'ok', ...extra,
    },
  });
  const rows = parseFile(L270).records.map((r) => ({ year: r.period.label, freight_loading__in_million_tonnes_: String(r.value) }));
  const RID = '5fb06c06-5c1e-4a55-86a8-507b089fc748';

  it('needs a key and a resource ID; never sends a request otherwise', async () => {
    await expect(fetchOgdResource(RID, '')).rejects.toMatchObject({ code: 'no-key' });
    await expect(fetchOgdResource('not-an-id', 'k')).rejects.toMatchObject({ code: 'not-found' });
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('pages through records with offset/limit and maps the table for the file parser', async () => {
    mockedAxios.get.mockResolvedValueOnce(page(rows.slice(0, 6), 11)).mockResolvedValueOnce(page(rows.slice(6), 11));
    const res = await fetchOgdResource(RID, 'secret-key');
    expect(res.records).toHaveLength(11);
    expect(mockedAxios.get.mock.calls.map((c) => c[1]?.params.offset)).toEqual([0, 6]);
    const parsed = findDataset(L270)!.parse!(ogdAsTable(res));
    expect(parsed.errors).toEqual([]);
    expect(parsed.records.map((r) => r.value)).toEqual(rows.map((r) => Number(r.freight_loading__in_million_tonnes_)));
  });

  it.each([
    [{ response: { status: 403 } }, 'auth', /refused the API key/],
    [{ response: { status: 429 } }, 'rate-limit', /rate limit/],
    [{ code: 'ECONNABORTED', message: 'timeout of 20000ms exceeded' }, 'timeout', /did not answer/],
    [{ response: { status: 502 } }, 'unavailable', /unavailable \(HTTP 502\)/],
  ])('maps failures without leaking the key (%#)', async (failure, code, message) => {
    mockedAxios.get.mockRejectedValueOnce(Object.assign(new Error('request to https://api.data.gov.in/resource/x?api-key=secret-key failed'), failure));
    const err = await fetchOgdResource(RID, 'secret-key').catch((e) => e);
    expect(err).toBeInstanceOf(DataGovApiError);
    expect(err.code).toBe(code);
    expect(err.message).toMatch(message);
    expect(err.message).not.toContain('secret-key');
  });

  it('rejects HTML, error payloads, malformed bodies and incomplete pages (e.g. the 10-record sample key)', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: '<html><body>Invalid key</body></html>' });
    await expect(fetchOgdResource(RID, 'k')).rejects.toThrow(/HTML page/);
    mockedAxios.get.mockResolvedValueOnce({ data: { status: 'error', message: 'Invalid API key' } });
    await expect(fetchOgdResource(RID, 'k')).rejects.toMatchObject({ code: 'portal-error' });
    mockedAxios.get.mockResolvedValueOnce({ data: { records: [], total: 'x', field: [] } });
    await expect(fetchOgdResource(RID, 'k')).rejects.toThrow(/valid total/);
    mockedAxios.get.mockResolvedValueOnce(page(rows.slice(0, 10), 11)).mockResolvedValueOnce(page([], 11));
    await expect(fetchOgdResource(RID, 'k')).rejects.toThrow(/Got 10 of 11 records/);
  });

  it('verifies an imported dataset against the API copy and records the result', async () => {
    await importDataset(L270, { trigger: 'test' });
    mockedAxios.get.mockResolvedValueOnce(page(rows, 11));
    expect(await verifyDatasetAgainstApi(L270)).toEqual(expect.objectContaining({ result: 'match' }));
    mockedAxios.get.mockResolvedValueOnce(page(rows.map((r, i) => (i === 0 ? { ...r, freight_loading__in_million_tonnes_: '1099' } : r)), 11));
    const differs = await verifyDatasetAgainstApi(L270);
    expect(differs.result).toBe('differs');
    expect(differs.detail).toMatch(/1 values differ.*API 1099, file 1098/);
    expect((await DatasetRegistryEntry.findOne({ datasetId: L270 }))?.apiVerification?.result).toBe('differs');
    expect(await DatasetImportRun.countDocuments({ datasetId: L270, kind: 'api-verification' })).toBe(2);
  });
});

describe('National coverage report', () => {
  it('reads a coverage report and refuses anything else', () => {
    const good = path.join(workDir, 'coverage.json');
    fs.writeFileSync(good, JSON.stringify({
      kind: 'coverage-report', generatedAt: '2026-10-26T13:44:20+00:00', source: { dataTimestamp: '2026-10-25T21:21:21Z' },
      track: { mappedTrackKm: 10, broadOrUntaggedRunningLineKm: 8, measure: 'Track length' },
      connectivity: { components: 2, largestComponentShare: 90 },
      stations: { openStations: 5, withStationCode: 4, fartherThan2KmFromBroadGaugeTrack: 1 },
      afisPlanningNetwork: { hubs: 2, hubsLocated: 2, corridors: 1, shareOfOsmStations: 40 },
    }));
    expect(nationalCoverage(good)).toEqual(expect.objectContaining({ mappedTrackKm: 10, openStations: 5, afisHubs: 2, dataTimestamp: '2026-10-25T21:21:21Z' }));
    const bad = path.join(workDir, 'bad.json');
    fs.writeFileSync(bad, '{"kind":"something-else"}');
    expect(nationalCoverage(bad)).toBeNull();
    expect(nationalCoverage(path.join(workDir, 'missing.json'))).toBeNull();
  });
});

describe('IMD and FOIS/CRIS adapters', () => {
  it('IMD stays disabled and says what access is missing', async () => {
    expect(imdStatus()).toEqual(expect.objectContaining({ state: 'awaiting-access', evidence: expect.stringMatching(/401 Unauthorized/) }));
    await expect(imdRequest('current_wx', { id: '42182' })).rejects.toBeInstanceOf(ProviderUnavailableError);
    expect(mockedAxios.get).not.toHaveBeenCalled();
  });

  it('the operational feed in use is the disabled one, and its data calls fail', async () => {
    const feed = getOperationalFeedProvider();
    expect(feed).toBeInstanceOf(DisabledOperationalFeed);
    expect(feed.mode).toBe('disabled');
    expect(feed.status().state).toBe('not-authorised');
    await expect(feed.wagonPositions()).rejects.toBeInstanceOf(ProviderUnavailableError);
    await expect(feed.restrictions()).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it('the fixture feed only accepts fixtures labelled as mock, validates records and marks every record unverified mock data', async () => {
    expect(() => new FixtureOperationalFeed({ label: 'sample data' })).toThrow(/labelled as a mock/);
    const now = () => new Date('2026-10-26T08:00:00Z');
    const feed = new FixtureOperationalFeed({
      label: 'MOCK fixture for tests',
      wagonPositions: [
        { wagonNumber: 'TEST0001', stationCode: 'BCT', status: 'empty', observedAt: '2026-10-26T07:00:00Z' },
        { wagonNumber: 'TEST0002', stationCode: 'NDLS', status: 'loaded', observedAt: '2026-10-26T06:30:00Z' },
      ],
    }, now);
    const bct = await feed.wagonPositions(['BCT']);
    expect(bct).toHaveLength(1);
    expect(bct[0].provenance).toEqual({ provider: 'fois-cris-operational-feed', mode: 'mock-fixture', observedAt: '2026-10-26T07:00:00Z', retrievedAt: '2026-10-26T08:00:00.000Z', verified: false, label: MOCK_LABEL });
    const broken = new FixtureOperationalFeed({ label: 'mock', rakeSupply: [{ stationCode: 'BCT', wagonType: 'BOXN', rakesExpected: -1, expectedBy: 'soon', observedAt: 'x' }] });
    await expect(broken.rakeSupply()).rejects.toThrow(/rakesExpected.*expectedBy|expectedBy.*rakesExpected/);
  });
});
