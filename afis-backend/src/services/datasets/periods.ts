/**
 * Period and zone labels as Rajya Sabha / data.gov.in tables write them, parsed strictly:
 * a label that does not match is reported, never guessed.
 */

export interface ParsedPeriod {
  kind: 'financial-year' | 'month';
  /** Stable key: "FY2020-21" or "2020-03". */
  key: string;
  label: string;
  /** First day, 00:00 UTC. */
  start: Date;
  /** Last day, 00:00 UTC (inclusive). */
  end: Date;
  provisional: boolean;
}

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

/**
 * Indian financial year (1 April to 31 March): "2020-21", "2020-2021", "2022-23 (Provisional)".
 * The second year must follow the first.
 */
export function parseFinancialYear(label: string): ParsedPeriod | null {
  const m = label.trim().match(/^(\d{4})\s*-\s*(\d{2}|\d{4})\s*(\(\s*provisional\s*\))?$/i);
  if (!m) return null;
  const first = Number(m[1]);
  let second = m[2].length === 2 ? Math.floor(first / 100) * 100 + Number(m[2]) : Number(m[2]);
  if (m[2].length === 2 && second <= first) second += 100; // 2099-00
  if (second !== first + 1) return null;
  return {
    kind: 'financial-year',
    key: `FY${first}-${String(second).slice(2)}`,
    label: label.trim(),
    start: utc(first, 4, 1),
    end: utc(second, 3, 31),
    provisional: Boolean(m[3]),
  };
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Calendar month as in the tables: "Mar-20", "Apr.-20", "Sept.-20", "Jan.-21" (20xx). */
export function parseMonth(label: string): ParsedPeriod | null {
  const m = label.trim().match(/^([A-Za-z]{3,4})\.?\s*-\s*(\d{2})$/);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const year = 2000 + Number(m[2]);
  const end = utc(year, month + 1, 0);
  return {
    kind: 'month',
    key: `${year}-${String(month).padStart(2, '0')}`,
    label: label.trim(),
    start: utc(year, month, 1),
    end,
    provisional: false,
  };
}

/** True when each period starts the day after the previous one ends (no gap, no repeat). */
export function consecutive(periods: ParsedPeriod[]): boolean {
  for (let i = 1; i < periods.length; i += 1) {
    const next = new Date(periods[i - 1].end.getTime() + 86_400_000);
    if (next.getTime() !== periods[i].start.getTime()) return false;
  }
  return true;
}

/**
 * The 16 zonal railways as these tables name them, with their official codes. The tables predate
 * South Coast Railway, which is not listed in them.
 */
export const ZONES: Record<string, { code: string; name: string }> = {
  central: { code: 'CR', name: 'Central Railway' },
  eastern: { code: 'ER', name: 'Eastern Railway' },
  'east central': { code: 'ECR', name: 'East Central Railway' },
  'east coast': { code: 'ECoR', name: 'East Coast Railway' },
  northern: { code: 'NR', name: 'Northern Railway' },
  'north central': { code: 'NCR', name: 'North Central Railway' },
  'north eastern': { code: 'NER', name: 'North Eastern Railway' },
  'northeast frontier': { code: 'NFR', name: 'Northeast Frontier Railway' },
  'north east frontier': { code: 'NFR', name: 'Northeast Frontier Railway' },
  'north western': { code: 'NWR', name: 'North Western Railway' },
  southern: { code: 'SR', name: 'Southern Railway' },
  'south central': { code: 'SCR', name: 'South Central Railway' },
  'south eastern': { code: 'SER', name: 'South Eastern Railway' },
  'south east central': { code: 'SECR', name: 'South East Central Railway' },
  'south western': { code: 'SWR', name: 'South Western Railway' },
  western: { code: 'WR', name: 'Western Railway' },
  'west central': { code: 'WCR', name: 'West Central Railway' },
};

export function zoneFor(label: string): { code: string; name: string } | null {
  const k = label.trim().toLowerCase().replace(/\s+railways?$/, '').replace(/\s+/g, ' ');
  return ZONES[k] || null;
}

export const isTotalLabel = (label: string) => /^(grand\s+)?total$/i.test(label.trim());
