/**
 * Imports registered dataset files into the staging collection `historical_freight_stats`,
 * validates them, and publishes them on request.
 *
 * Safety rules:
 * - Only the three dataset collections are written (dataset_registry, dataset_import_runs,
 *   historical_freight_stats). No existing AFIS collection is read for writing.
 * - Re-importing upserts by (datasetId, rowKey): no duplicates, unchanged rows stay as they are.
 * - A file that fails validation stages nothing and leaves earlier rows untouched.
 * - A changed value returns its row to `staged`, so it must be published again.
 * - Rows are only deleted by rollbackDataset(), on request, and only for that dataset.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import DatasetImportRun from '../../models/DatasetImportRun';
import DatasetRegistryEntry, { ICrossCheck, IDatasetRegistryEntry, ValidationStatus } from '../../models/DatasetRegistryEntry';
import HistoricalFreightStat from '../../models/HistoricalFreightStat';
import { DatasetFileError, readCsv } from './csv';
import { ParsedRecord } from './parsers';
import { DATASETS, DatasetMeta, datasetsDir, findDataset } from './registry';

export interface DataFile {
  name: string;
  sha256: string;
  bytes: number;
}

export interface DataDirScan {
  dir: string;
  files: DataFile[];
  /** Registered file name -> other files with the same SHA-256. */
  duplicates: Record<string, string[]>;
  /** Files in the folder that no registered dataset names. */
  unregistered: string[];
}

export interface ImportResult {
  datasetId: string;
  status: 'imported' | 'unchanged' | 'missing-file' | 'unusable' | 'not-importable';
  validation?: ValidationStatus;
  counts?: { rowsRead: number; recordsParsed: number; inserted: number; updated: number; unchanged: number; duplicateKeys: number };
  errors: string[];
  warnings: string[];
  runId?: string;
}

const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

/** Hashes every file in the data folder; finds byte-identical copies and unregistered files. */
export function scanDataDir(dir = datasetsDir()): DataDirScan {
  const files: DataFile[] = fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => {
        const buf = fs.readFileSync(path.join(dir, e.name));
        return { name: e.name, sha256: sha256(buf), bytes: buf.length };
      })
    : [];
  const registered = new Set(DATASETS.map((d) => d.file?.name).filter(Boolean) as string[]);
  const duplicates: Record<string, string[]> = {};
  for (const f of files.filter((x) => registered.has(x.name))) {
    const copies = files.filter((x) => x.name !== f.name && x.sha256 === f.sha256).map((x) => x.name);
    if (copies.length) duplicates[f.name] = copies;
  }
  const copyNames = new Set(Object.values(duplicates).flat());
  const unregistered = files.map((f) => f.name).filter((n) => !registered.has(n) && !copyNames.has(n));
  return { dir, files, duplicates, unregistered };
}

/** Creates a registry document for every registered dataset that has none (never overwrites). */
export async function ensureRegistry(dir = datasetsDir()): Promise<void> {
  const present = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  await DatasetRegistryEntry.bulkWrite(DATASETS.map((d) => ({
    updateOne: {
      filter: { datasetId: d.id },
      update: { $setOnInsert: { datasetId: d.id, status: d.kind === 'file' && d.file && !present.has(d.file.name) ? 'missing-file' : 'registered' } },
      upsert: true,
    },
  })));
}

const sameRecord = (a: Record<string, any>, r: ParsedRecord) =>
  a.value === r.value && a.valueStatus === r.valueStatus && a.unit === r.unit && (a.note || undefined) === (r.note || undefined)
  && a.periodLabel === r.period.label && (a.zoneName || undefined) === (r.zoneName || undefined) && a.sourceLine === r.sourceLine;

function validationStatus(errors: string[], warnings: string[]): ValidationStatus {
  if (errors.length) return 'unusable';
  return warnings.length ? 'valid-with-warnings' : 'valid';
}

/** Reads, validates and stages one registered dataset file. */
export async function importDataset(id: string, opts: { trigger?: string; dir?: string } = {}): Promise<ImportResult> {
  const def = findDataset(id);
  if (!def) throw new Error(`Unknown dataset "${id}".`);
  if (def.kind !== 'file' || !def.file || !def.parse) {
    return { datasetId: id, status: 'not-importable', errors: [`${def.title} has no file parser in AFIS.`], warnings: [] };
  }
  const dir = opts.dir || datasetsDir();
  await ensureRegistry(dir);
  const filePath = path.join(dir, def.file.name);
  if (!fs.existsSync(filePath)) {
    await DatasetRegistryEntry.updateOne(
      { datasetId: id, status: { $in: ['registered', 'missing-file'] } },
      { $set: { status: 'missing-file' } },
    );
    return { datasetId: id, status: 'missing-file', errors: [`${def.file.name} is not in ${dir}.`], warnings: [] };
  }

  const raw = fs.readFileSync(filePath);
  const fileInfo = { name: def.file.name, sha256: sha256(raw), bytes: raw.length };
  const run = await DatasetImportRun.create({ datasetId: id, kind: 'file-import', trigger: opts.trigger || 'cli', startedAt: new Date(), file: fileInfo });
  const errors: string[] = [];
  const warnings: string[] = [];
  const counts = { rowsRead: 0, recordsParsed: 0, inserted: 0, updated: 0, unchanged: 0, duplicateKeys: 0 };
  const scan = scanDataDir(dir);
  const duplicates = scan.duplicates[def.file.name] || [];

  const finish = async (status: 'success' | 'failed') => {
    run.set({ status, finishedAt: new Date(), counts, errorMessages: errors, warnings });
    await run.save();
  };
  const markUnusable = async () => {
    await DatasetRegistryEntry.updateOne({ datasetId: id }, {
      $set: {
        // Rows from an earlier valid import stay; only a dataset with none becomes "unusable".
        ...((await HistoricalFreightStat.exists({ datasetId: id })) ? {} : { status: 'unusable' }),
        validation: { status: 'unusable', checkedAt: new Date(), errors, warnings, crossChecks: [] },
        file: { ...fileInfo, duplicates },
      },
    });
  };

  try {
    let table;
    try {
      table = readCsv(raw);
    } catch (e) {
      if (!(e instanceof DatasetFileError)) throw e;
      errors.push(e.message);
      await finish('failed');
      await markUnusable();
      return { datasetId: id, status: 'unusable', validation: 'unusable', counts, errors, warnings, runId: String(run._id) };
    }
    counts.rowsRead = table.rows.length;
    warnings.push(...table.warnings);
    if (duplicates.length) warnings.push(`Byte-identical copies in the folder were not imported: ${duplicates.join(', ')}.`);
    const outcome = def.parse(table);
    errors.push(...outcome.errors);
    warnings.push(...outcome.warnings);
    counts.recordsParsed = outcome.records.length;
    const keys = new Set<string>();
    for (const r of outcome.records) {
      if (keys.has(r.rowKey)) counts.duplicateKeys += 1;
      keys.add(r.rowKey);
    }
    if (counts.duplicateKeys) errors.push(`${counts.duplicateKeys} records share a key with another record in the same file.`);
    if (errors.length) {
      await finish('failed');
      await markUnusable();
      return { datasetId: id, status: 'unusable', validation: 'unusable', counts, errors, warnings, runId: String(run._id) };
    }

    const existing = new Map((await HistoricalFreightStat.find({ datasetId: id }).lean()).map((d) => [d.rowKey, d]));
    const ops = [];
    for (const r of outcome.records) {
      const doc = existing.get(r.rowKey);
      if (doc && sameRecord(doc, r)) { counts.unchanged += 1; continue; }
      const fields = {
        metric: r.metric, unit: r.unit, scope: r.scope, zoneCode: r.zoneCode, zoneName: r.zoneName, trainType: r.trainType,
        periodKind: r.period.kind, periodKey: r.period.key, periodLabel: r.period.label, periodStart: r.period.start, periodEnd: r.period.end,
        value: r.value, valueStatus: r.valueStatus, isPublishedTotal: r.isPublishedTotal, note: r.note, sourceLine: r.sourceLine,
        importRunId: run._id, stage: 'staged' as const,
      };
      if (doc) counts.updated += 1; else counts.inserted += 1;
      ops.push({ updateOne: { filter: { datasetId: id, rowKey: r.rowKey }, update: { $set: fields }, upsert: true } });
    }
    if (ops.length) await HistoricalFreightStat.bulkWrite(ops, { ordered: true });
    const stale = [...existing.keys()].filter((k) => !keys.has(k));
    if (stale.length) warnings.push(`${stale.length} rows from an earlier import are not in this file; they were kept (roll back the dataset to remove them).`);

    const validation = validationStatus(errors, warnings);
    const entry = await DatasetRegistryEntry.findOne({ datasetId: id });
    const nothingChanged = counts.inserted === 0 && counts.updated === 0;
    const periods = outcome.records.map((r) => r.period);
    await DatasetRegistryEntry.updateOne({ datasetId: id }, {
      $set: {
        status: entry?.status === 'published' && nothingChanged ? 'published' : 'staged',
        validation: { status: validation, checkedAt: new Date(), errors, warnings, crossChecks: entry?.validation?.crossChecks || [] },
        file: { ...fileInfo, duplicates },
        lastImport: {
          runId: run._id, at: new Date(), rows: outcome.records.length,
          periodStart: new Date(Math.min(...periods.map((p) => p.start.getTime()))),
          periodEnd: new Date(Math.max(...periods.map((p) => p.end.getTime()))),
        },
      },
    });
    await finish('success');
    return { datasetId: id, status: nothingChanged ? 'unchanged' : 'imported', validation, counts, errors, warnings, runId: String(run._id) };
  } catch (e: any) {
    errors.push(`Import failed: ${e?.message || e}`);
    await finish('failed');
    throw e;
  }
}

/** Imports every registered file dataset whose file is present. */
export async function importAll(opts: { trigger?: string; dir?: string } = {}): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (const d of DATASETS.filter((x) => x.kind === 'file')) results.push(await importDataset(d.id, opts));
  await runCrossChecks();
  return results;
}

type Series = Map<string, number | null>;
async function series(datasetId: string, metric: string, filter: Record<string, unknown> = {}): Promise<Series> {
  const rows = await HistoricalFreightStat.find({ datasetId, metric, scope: 'national', ...filter }).lean();
  return new Map(rows.map((r) => [r.periodKey, r.value]));
}

function compare(a: Series, b: Series, tolerance: number, round = false): { overlap: string[]; diffs: string[] } {
  const overlap = [...a.keys()].filter((k) => b.has(k) && a.get(k) !== null && b.get(k) !== null).sort();
  const diffs = overlap
    .map((k) => {
      const x = round ? Math.round(a.get(k) as number) : (a.get(k) as number);
      const y = b.get(k) as number;
      return Math.abs(x - y) > tolerance ? `${k.replace('FY', '')}: ${a.get(k)} vs ${y} (${Number((y - (a.get(k) as number)).toFixed(2))})` : null;
    })
    .filter(Boolean) as string[];
  return { overlap, diffs };
}

/**
 * Compares datasets that report the same national quantity for the same years. Differences are
 * recorded on both datasets; nothing is merged or corrected.
 */
export async function runCrossChecks(): Promise<Record<string, ICrossCheck[]>> {
  const A = 'rs263-q937-national-freight-key-stats';
  const Z = 'rs260-q1879-zone-freight-revenue';
  const C267 = 'rs267-q3956-national-freight-carried';
  const L270 = 'rs270-q3332-national-freight-loading';
  const checks: Array<{ a: string; b: string; check: string; tolerance: number; round?: boolean; metric: string; bFilter?: Record<string, unknown> }> = [
    { a: A, b: Z, check: 'National freight revenue vs the published Total of the zone table', metric: 'freight_revenue', tolerance: 0.01, bFilter: { isPublishedTotal: true } },
    { a: A, b: C267, check: 'National freight revenue (267 is rounded to whole crore)', metric: 'freight_revenue', tolerance: 0.5, round: true },
    { a: A, b: C267, check: 'National freight loading (267 is rounded to whole million tonnes)', metric: 'freight_loading', tolerance: 0.5, round: true },
    { a: C267, b: L270, check: 'National freight loading', metric: 'freight_loading', tolerance: 0.01 },
  ];
  const byDataset: Record<string, ICrossCheck[]> = {};
  const add = (id: string, c: ICrossCheck) => { (byDataset[id] ||= []).push(c); };
  for (const c of checks) {
    const [sa, sb] = await Promise.all([series(c.a, c.metric), series(c.b, c.metric, c.bFilter)]);
    const { overlap, diffs } = compare(sa, sb, c.tolerance, c.round);
    const result: ICrossCheck['result'] = !overlap.length ? 'not-run' : diffs.length ? 'differs' : 'pass';
    const detail = !overlap.length
      ? 'Not compared: one of the datasets is not imported.'
      : diffs.length
        ? `Differs in ${diffs.length} of ${overlap.length} years: ${diffs.join('; ')}. Shown as separate series.`
        : `Agrees for ${overlap.map((k) => k.replace('FY', '')).join(', ')}.`;
    add(c.a, { with: c.b, check: c.check, result, detail });
    add(c.b, { with: c.a, check: c.check, result, detail });
  }
  for (const [id, list] of Object.entries(byDataset)) {
    await DatasetRegistryEntry.updateOne({ datasetId: id }, { $set: { 'validation.crossChecks': list } });
  }
  return byDataset;
}

export class PublishRefused extends Error {}

/**
 * Makes a staged dataset visible in the portals. Refused for a dataset that failed validation,
 * and, for one marked as needing review, unless `reviewed` is set.
 */
export async function publishDataset(id: string, opts: { by: string; reviewed?: boolean }): Promise<{ published: number }> {
  const def = findDataset(id);
  if (!def) throw new Error(`Unknown dataset "${id}".`);
  const entry = await DatasetRegistryEntry.findOne({ datasetId: id });
  if (!entry || !['staged', 'published'].includes(entry.status)) {
    throw new PublishRefused(`${id} has nothing staged (status: ${entry?.status || 'not registered'}). Import it first.`);
  }
  const v = entry.validation.status;
  if (!['valid', 'valid-with-warnings'].includes(v)) throw new PublishRefused(`${id} failed validation (${v}).`);
  if (def.publishNeedsReview && !opts.reviewed) {
    throw new PublishRefused(`${id} needs review before publishing: ${def.publishNeedsReview} Re-run with --reviewed after checking it.`);
  }
  const res = await HistoricalFreightStat.updateMany({ datasetId: id, stage: 'staged' }, { $set: { stage: 'published' } });
  await DatasetRegistryEntry.updateOne({ datasetId: id }, { $set: { status: 'published', publishedAt: new Date(), publishedBy: opts.by } });
  return { published: res.modifiedCount };
}

/** Publishes every staged dataset that passed validation and needs no review. */
export async function publishAllValid(by: string): Promise<{ published: string[]; skipped: Array<{ id: string; reason: string }> }> {
  const published: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const entry of await DatasetRegistryEntry.find({ status: 'staged' })) {
    try {
      await publishDataset(entry.datasetId, { by });
      published.push(entry.datasetId);
    } catch (e: any) {
      if (!(e instanceof PublishRefused)) throw e;
      skipped.push({ id: entry.datasetId, reason: e.message });
    }
  }
  return { published, skipped };
}

/** Rollback: removes this dataset's rows from historical_freight_stats only. */
export async function rollbackDataset(id: string): Promise<{ removed: number }> {
  if (!findDataset(id)) throw new Error(`Unknown dataset "${id}".`);
  const res = await HistoricalFreightStat.deleteMany({ datasetId: id });
  await DatasetRegistryEntry.updateOne(
    { datasetId: id },
    { $set: { status: 'rolled-back' }, $unset: { lastImport: '', publishedAt: '', publishedBy: '' } },
  );
  return { removed: res.deletedCount };
}

export interface DatasetView {
  meta: Omit<DatasetMeta, 'parse'> & { importable: boolean };
  state: Pick<IDatasetRegistryEntry, 'status' | 'validation' | 'file' | 'lastImport' | 'publishedAt' | 'apiVerification'> | null;
}

/** Registry metadata merged with this database's state. */
export async function listDatasets(): Promise<DatasetView[]> {
  const entries = new Map((await DatasetRegistryEntry.find().lean()).map((e) => [e.datasetId, e]));
  return DATASETS.map(({ parse, ...meta }) => {
    const e = entries.get(meta.id);
    return {
      meta: { ...meta, importable: Boolean(parse) },
      state: e ? { status: e.status, validation: e.validation, file: e.file, lastImport: e.lastImport, publishedAt: e.publishedAt, apiVerification: e.apiVerification } : null,
    };
  });
}
