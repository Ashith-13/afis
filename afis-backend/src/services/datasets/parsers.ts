/**
 * Parsers for the table layouts the registered datasets use. Each returns the records exactly as
 * published plus the problems found; nothing is filled in, interpolated or rescaled. Validation
 * that needs the whole table (coverage, totals, duplicates) happens here too.
 */
import type { HistoricalMetric, HistoricalUnit, ValueStatus } from '../../models/HistoricalFreightStat';
import { CsvTable, parsePublishedNumber } from './csv';
import { consecutive, isTotalLabel, ParsedPeriod, parseFinancialYear, parseMonth, zoneFor, ZONES } from './periods';

export interface ParsedRecord {
  rowKey: string;
  metric: HistoricalMetric;
  unit: HistoricalUnit;
  scope: 'national' | 'zone';
  zoneCode?: string;
  zoneName?: string;
  trainType?: string;
  period: ParsedPeriod;
  value: number | null;
  valueStatus: ValueStatus;
  isPublishedTotal: boolean;
  note?: string;
  sourceLine: number;
}

export interface ParseOutcome {
  records: ParsedRecord[];
  errors: string[];
  warnings: string[];
}

export interface ExpectedCoverage {
  first: string;
  last: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALL_ZONE_CODES = [...new Set(Object.values(ZONES).map((z) => z.code))];

const keyOf = (r: Pick<ParsedRecord, 'metric' | 'scope' | 'zoneCode' | 'trainType' | 'period'>) =>
  [r.metric, r.scope, r.zoneCode || r.trainType || 'IN', r.period.key].join('|');

function checkCoverage(periods: ParsedPeriod[], expected: ExpectedCoverage, errors: string[]) {
  if (!periods.length) { errors.push('No period columns or rows were found.'); return; }
  if (!consecutive(periods)) errors.push(`The periods are not consecutive: ${periods.map((p) => p.label).join(', ')}.`);
  const first = periods[0].key;
  const last = periods[periods.length - 1].key;
  if (first !== expected.first || last !== expected.last) {
    errors.push(`The table covers ${first} to ${last}; the dataset title covers ${expected.first} to ${expected.last}.`);
  }
}

/**
 * "Zone × period" table: an optional serial-number column, a zone column, then one column per
 * period; an optional "Total" row (stored as the published national total and checked against the
 * sum of the zones, never replaced by it).
 */
export function parseZonePeriodTable(table: CsvTable, opts: {
  zoneColumn: RegExp;
  serialColumn?: RegExp;
  periodKind: 'financial-year' | 'month';
  metric: HistoricalMetric;
  unit: HistoricalUnit;
  coverage: ExpectedCoverage;
  decimals: number;
}): ParseOutcome {
  const errors: string[] = [];
  const warnings: string[] = [];
  const records: ParsedRecord[] = [];
  const h = table.header;
  let col = 0;
  if (opts.serialColumn) {
    if (!opts.serialColumn.test(h[0] || '')) errors.push(`Expected a serial-number column first, found "${h[0]}".`);
    col = 1;
  }
  if (!opts.zoneColumn.test(h[col] || '')) errors.push(`Expected the zone column "${opts.zoneColumn.source}", found "${h[col]}".`);
  const zoneCol = col;
  const parse = opts.periodKind === 'month' ? parseMonth : parseFinancialYear;
  const periods: ParsedPeriod[] = [];
  h.slice(zoneCol + 1).forEach((label) => {
    const p = parse(label);
    if (!p) errors.push(`Column "${label}" is not a ${opts.periodKind === 'month' ? 'month (e.g. Mar-20)' : 'financial year (e.g. 2020-21)'}.`);
    else periods.push(p);
  });
  checkCoverage(periods, opts.coverage, errors);
  if (errors.length) return { records, errors, warnings };

  const seenZones = new Set<string>();
  let totalRow: { line: number; values: (number | null)[] } | null = null;
  const zoneValues: (number | null)[][] = [];
  for (const row of table.rows) {
    if (row.cells.length !== h.length) {
      errors.push(`Line ${row.line} has ${row.cells.length} columns; the header has ${h.length}.`);
      continue;
    }
    const label = row.cells[zoneCol];
    const values = row.cells.slice(zoneCol + 1).map((c) => (/^(NA|N\.A\.|-)$/i.test(c) ? null : parsePublishedNumber(c)));
    row.cells.slice(zoneCol + 1).forEach((c, i) => {
      if (values[i] === null && !/^(NA|N\.A\.|-)$/i.test(c)) errors.push(`Line ${row.line}, ${periods[i].label}: "${c}" is not a number.`);
    });
    const isTotal = isTotalLabel(label) || (opts.serialColumn && isTotalLabel(row.cells[0]));
    if (isTotal) {
      if (totalRow) errors.push(`Line ${row.line} repeats the Total row.`);
      totalRow = { line: row.line, values };
      values.forEach((v, i) => records.push({
        rowKey: '', metric: opts.metric, unit: opts.unit, scope: 'national', period: periods[i], value: v,
        valueStatus: v === null ? 'not-available' : periods[i].provisional ? 'provisional' : 'reported',
        isPublishedTotal: true, note: 'Published Total row of the zone table', sourceLine: row.line,
      }));
      continue;
    }
    const zone = zoneFor(label);
    if (!zone) { errors.push(`Line ${row.line}: "${label}" is not a known zonal railway.`); continue; }
    if (seenZones.has(zone.code)) { errors.push(`Line ${row.line} repeats the zone ${label} (${zone.code}).`); continue; }
    seenZones.add(zone.code);
    zoneValues.push(values);
    values.forEach((v, i) => records.push({
      rowKey: '', metric: opts.metric, unit: opts.unit, scope: 'zone', zoneCode: zone.code, zoneName: label,
      period: periods[i], value: v, valueStatus: v === null ? 'not-available' : periods[i].provisional ? 'provisional' : 'reported',
      isPublishedTotal: false, sourceLine: row.line,
    }));
  }
  const missing = ALL_ZONE_CODES.filter((c) => !seenZones.has(c));
  if (missing.length) warnings.push(`Zones not in the table: ${missing.join(', ')}.`);
  if (!totalRow) warnings.push('The table has no Total row.');
  else {
    const t = totalRow as { line: number; values: (number | null)[] };
    const tolerance = 0.5 * 10 ** -opts.decimals * (zoneValues.length + 1) + 1e-9;
    periods.forEach((p, i) => {
      const total = t.values[i];
      if (total === null || zoneValues.some((z) => z[i] === null)) return;
      const sum = zoneValues.reduce((s, z) => s + (z[i] as number), 0);
      if (Math.abs(sum - total) > tolerance) {
        warnings.push(`${p.label}: the published Total (${total}) differs from the sum of the zones (${Number(sum.toFixed(opts.decimals + 2))}).`);
      }
    });
  }
  if (periods.some((p) => p.provisional)) warnings.push(`Provisional figures: ${periods.filter((p) => p.provisional).map((p) => p.label).join(', ')}.`);
  for (const r of records) r.rowKey = keyOf(r);
  return { records, errors, warnings };
}

/** National table: a financial-year column and one column per measure. */
export function parseNationalYearTable(table: CsvTable, opts: {
  yearColumn: RegExp;
  measures: Array<{ column: RegExp; metric: HistoricalMetric; unit: HistoricalUnit }>;
  coverage: ExpectedCoverage;
}): ParseOutcome {
  const errors: string[] = [];
  const warnings: string[] = [];
  const records: ParsedRecord[] = [];
  const h = table.header;
  if (h.length !== opts.measures.length + 1) errors.push(`Expected ${opts.measures.length + 1} columns, found ${h.length}: ${h.join(', ')}.`);
  if (!opts.yearColumn.test(h[0] || '')) errors.push(`Expected the year column first, found "${h[0]}".`);
  opts.measures.forEach((m, i) => {
    if (!m.column.test(h[i + 1] || '')) errors.push(`Column ${i + 2} should match "${m.column.source}", found "${h[i + 1]}".`);
  });
  if (errors.length) return { records, errors, warnings };
  const periods: ParsedPeriod[] = [];
  const seen = new Set<string>();
  for (const row of table.rows) {
    if (row.cells.length !== h.length) { errors.push(`Line ${row.line} has ${row.cells.length} columns; the header has ${h.length}.`); continue; }
    const p = parseFinancialYear(row.cells[0]);
    if (!p) { errors.push(`Line ${row.line}: "${row.cells[0]}" is not a financial year.`); continue; }
    if (seen.has(p.key)) { errors.push(`Line ${row.line} repeats ${p.key}.`); continue; }
    seen.add(p.key);
    periods.push(p);
    opts.measures.forEach((m, i) => {
      const raw = row.cells[i + 1];
      const v = parsePublishedNumber(raw);
      if (v === null) { errors.push(`Line ${row.line}, ${h[i + 1]}: "${raw}" is not a number.`); return; }
      records.push({
        rowKey: '', metric: m.metric, unit: m.unit, scope: 'national', period: p, value: v,
        valueStatus: p.provisional ? 'provisional' : 'reported', isPublishedTotal: false, sourceLine: row.line,
      });
    });
  }
  checkCoverage(periods, opts.coverage, errors);
  if (periods.some((p) => p.provisional)) warnings.push(`Provisional figures: ${periods.filter((p) => p.provisional).map((p) => p.label).join(', ')}.`);
  for (const r of records) r.rowKey = keyOf(r);
  return { records, errors, warnings };
}

/**
 * Average-speed table (RS Session 262, Q 784): a financial-year column (headed "Type of Train"),
 * then Mail Express, Ordinary and Goods. "NA" years are kept as not available, with the source's
 * reason; the last year covers part of the year only.
 */
export function parseSpeedTable(table: CsvTable, opts: {
  coverage: ExpectedCoverage;
  notAvailableNote: string;
  partialPeriods: Record<string, string>;
}): ParseOutcome {
  const errors: string[] = [];
  const warnings: string[] = [];
  const records: ParsedRecord[] = [];
  const expected = ['type of train', 'mail express', 'ordinary', 'goods'];
  if (table.header.map(norm).join('|') !== expected.join('|')) {
    errors.push(`Expected the columns Type of Train, Mail Express, Ordinary, Goods; found ${table.header.join(', ')}.`);
    return { records, errors, warnings };
  }
  const trains = table.header.slice(1);
  const periods: ParsedPeriod[] = [];
  for (const row of table.rows) {
    if (row.cells.length !== 4) { errors.push(`Line ${row.line} has ${row.cells.length} columns; expected 4.`); continue; }
    const p = parseFinancialYear(row.cells[0]);
    if (!p) { errors.push(`Line ${row.line}: "${row.cells[0]}" is not a financial year.`); continue; }
    if (periods.some((q) => q.key === p.key)) { errors.push(`Line ${row.line} repeats ${p.key}.`); continue; }
    periods.push(p);
    trains.forEach((train, i) => {
      const raw = row.cells[i + 1];
      const na = /^NA$/i.test(raw);
      const v = na ? null : parsePublishedNumber(raw);
      if (!na && v === null) { errors.push(`Line ${row.line}, ${train}: "${raw}" is not a number.`); return; }
      const partial = opts.partialPeriods[p.key];
      records.push({
        rowKey: '', metric: 'average_speed', unit: 'km_per_hour', scope: 'national', trainType: train, period: p, value: v,
        valueStatus: na ? 'not-available' : partial ? 'partial-period' : 'reported',
        note: na ? opts.notAvailableNote : partial, isPublishedTotal: false, sourceLine: row.line,
      });
    });
  }
  checkCoverage(periods, opts.coverage, errors);
  const na = [...new Set(records.filter((r) => r.valueStatus === 'not-available').map((r) => r.period.label))];
  if (na.length) warnings.push(`Not available in the source: ${na.join(', ')} (${opts.notAvailableNote}).`);
  for (const r of records) r.rowKey = keyOf(r);
  return { records, errors, warnings };
}
