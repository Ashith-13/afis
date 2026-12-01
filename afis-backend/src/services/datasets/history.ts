/**
 * Published historical freight statistics for the portals, grouped into series, each with the
 * source it came from. Only `published` rows are returned; datasets that are not published are
 * listed with the reason, so a page can say what is missing instead of showing an empty chart.
 */
import DatasetRegistryEntry from '../../models/DatasetRegistryEntry';
import HistoricalFreightStat from '../../models/HistoricalFreightStat';
import { ZONES } from './periods';
import { DATASETS, findDataset } from './registry';

export interface HistoryPoint {
  periodKey: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  value: number | null;
  valueStatus: string;
  note?: string;
}

export interface HistorySeries {
  datasetId: string;
  metric: string;
  unit: string;
  scope: 'national' | 'zone';
  periodKind: 'financial-year' | 'month';
  /** "IN" (India), a zone code, or a train type. */
  key: string;
  label: string;
  isPublishedTotal: boolean;
  points: HistoryPoint[];
}

export interface DatasetProvenance {
  id: string;
  title: string;
  reference?: string;
  answeredOn?: string;
  publishedOn?: string;
  updatedOn?: string;
  sourceUrl?: string;
  apiResourceId?: string;
  licence: string;
  licenceUrl?: string;
  attribution: string;
  coverage: { geography: string; temporal: string; granularity: string };
  importedAt: string | null;
  publishedAt: string | null;
  validation: string;
  warnings: string[];
  crossChecks: Array<{ with: string; check: string; result: string; detail: string }>;
  caveats: string[];
}

const zoneLabel = (code: string) => {
  const z = Object.values(ZONES).find((x) => x.code === code);
  return z ? `${z.name} (${code})` : code;
};
const day = (d: Date) => new Date(d).toISOString().slice(0, 10);

export async function freightHistory() {
  const [rows, entries] = await Promise.all([
    HistoricalFreightStat.find({ stage: 'published' }).sort({ periodStart: 1 }).lean(),
    DatasetRegistryEntry.find().lean(),
  ]);
  const byId = new Map(entries.map((e) => [e.datasetId, e]));
  const groups = new Map<string, HistorySeries>();
  for (const r of rows) {
    const key = r.zoneCode || r.trainType || 'IN';
    const gid = [r.datasetId, r.metric, r.scope, key, r.isPublishedTotal].join('|');
    let s = groups.get(gid);
    if (!s) {
      s = {
        datasetId: r.datasetId, metric: r.metric, unit: r.unit, scope: r.scope, periodKind: r.periodKind, key,
        label: r.zoneCode ? zoneLabel(r.zoneCode) : r.trainType || (r.isPublishedTotal ? 'India (published total)' : 'India'),
        isPublishedTotal: r.isPublishedTotal, points: [],
      };
      groups.set(gid, s);
    }
    s.points.push({
      periodKey: r.periodKey, periodLabel: r.periodLabel, periodStart: day(r.periodStart), periodEnd: day(r.periodEnd),
      value: r.value, valueStatus: r.valueStatus, ...(r.note ? { note: r.note } : {}),
    });
  }

  const publishedIds = [...new Set(rows.map((r) => r.datasetId))];
  const datasets: Record<string, DatasetProvenance> = {};
  for (const id of publishedIds) {
    const d = findDataset(id);
    const e = byId.get(id);
    if (!d || !e) continue;
    datasets[id] = {
      id,
      title: d.title,
      reference: d.source.reference,
      answeredOn: d.source.answeredOn,
      publishedOn: d.source.publishedOn,
      updatedOn: d.source.updatedOn,
      sourceUrl: d.source.url,
      apiResourceId: d.source.apiResourceId,
      licence: d.licence.name,
      licenceUrl: d.licence.url,
      attribution: d.licence.attribution,
      coverage: d.coverage,
      importedAt: e.lastImport?.at ? new Date(e.lastImport.at).toISOString() : null,
      publishedAt: e.publishedAt ? new Date(e.publishedAt).toISOString() : null,
      validation: e.validation?.status || 'not-validated',
      warnings: (e.validation?.warnings || []).filter((w) => !/Byte-identical copies/.test(w)),
      crossChecks: (e.validation?.crossChecks || []).map((c) => ({ with: c.with, check: c.check, result: c.result, detail: c.detail })),
      caveats: d.caveats,
    };
  }

  const notPublished = DATASETS
    .filter((d) => d.kind === 'file' && !publishedIds.includes(d.id))
    .map((d) => {
      const e = byId.get(d.id);
      const status = e?.status || 'not imported';
      const reason = !e || status === 'registered' ? 'Not imported in this database.'
        : status === 'missing-file' ? `File not supplied: ${d.access.requirement}`
          : status === 'staged' ? (d.publishNeedsReview ? `Awaiting review before publishing: ${d.publishNeedsReview}` : 'Imported, not yet published.')
            : status === 'unusable' ? `Failed validation: ${(e.validation?.errors || []).slice(0, 2).join(' ')}`
              : status === 'rolled-back' ? 'Rolled back.' : status;
      return { id: d.id, title: d.title, status, reason };
    });

  return { series: [...groups.values()], datasets, notPublished, generatedAt: new Date().toISOString() };
}
