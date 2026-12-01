import API from "@/api/axiosConfig";

/** Shapes of GET /api/datasets/history/freight and /api/datasets/providers (afis-backend/src/services/datasets/history.ts). */

export interface HistoryPoint {
  periodKey: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  value: number | null;
  valueStatus: "reported" | "provisional" | "partial-period" | "not-available";
  note?: string;
}

export interface HistorySeries {
  datasetId: string;
  metric: "freight_loading" | "freight_revenue" | "average_speed";
  unit: "million_tonnes" | "inr_crore" | "km_per_hour";
  scope: "national" | "zone";
  periodKind: "financial-year" | "month";
  key: string;
  label: string;
  isPublishedTotal: boolean;
  points: HistoryPoint[];
}

export interface CrossCheck { with: string; check: string; result: "pass" | "differs" | "not-run"; detail: string }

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
  crossChecks: CrossCheck[];
  caveats: string[];
}

export interface FreightHistory {
  series: HistorySeries[];
  datasets: Record<string, DatasetProvenance>;
  notPublished: Array<{ id: string; title: string; status: string; reason: string }>;
  generatedAt: string;
}

export interface ProviderStatus {
  id: string;
  name: string;
  state: "available" | "degraded" | "key-required" | "awaiting-access" | "not-authorised" | "disabled";
  supplies: string;
  requirement: string;
  evidence?: string;
  lastSuccessAt?: string | null;
  notes: string[];
}

export async function fetchFreightHistory(): Promise<FreightHistory> {
  const res = await API.get("/datasets/history/freight");
  return res.data.data;
}

export interface NationalCoverage {
  dataTimestamp: string | null;
  generatedAt: string;
  mappedTrackKm: number;
  broadOrUntaggedRunningLineKm: number;
  measure: string;
  components: number;
  largestComponentShare: number | null;
  openStations: number;
  stationsWithCode: number;
  stationsFartherThan2KmFromTrack: number;
  afisHubs: number | null;
  afisHubsLocated: number | null;
  afisCorridors: number | null;
  afisShareOfOsmStations: number | null;
  caveats: string[];
}

export async function fetchProviders(): Promise<{ providers: ProviderStatus[]; nationalCoverage: NationalCoverage | null; checkedAt: string }> {
  const res = await API.get("/datasets/providers");
  return res.data.data;
}

export const UNIT_LABEL: Record<HistorySeries["unit"], string> = {
  million_tonnes: "million tonnes",
  inr_crore: "₹ crore",
  km_per_hour: "km/h",
};

export function formatValue(value: number | null, unit: HistorySeries["unit"]): string {
  if (value === null) return "not available";
  const digits = Number.isInteger(value) ? 0 : 2;
  return `${value.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${UNIT_LABEL[unit]}`;
}

export const STATUS_NOTE: Record<HistoryPoint["valueStatus"], string> = {
  reported: "",
  provisional: "provisional",
  "partial-period": "part of the year",
  "not-available": "not available",
};

/** The tooltip item recharts passes to a formatter (only the fields used here). */
export interface TooltipItem { dataKey?: unknown; payload?: Record<string, unknown> }

/** Status note for a tooltip: "provisional", "part of the year", "not available", or "". */
export function statusNote(status: unknown): string {
  return typeof status === "string" && status in STATUS_NOTE ? STATUS_NOTE[status as HistoryPoint["valueStatus"]] : "";
}

export function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "RS 270 / Q 3332" from "Rajya Sabha Session 270, Unstarred Question No. 3332". */
export function shortReference(p?: DatasetProvenance): string {
  const m = p?.reference?.match(/Session (\d+), Unstarred Question No\. (\d+)/);
  return m ? `Rajya Sabha ${m[1]}/Q${m[2]}` : p?.title || "";
}

export type ChartRow = Record<string, string | number | null> & { periodKey: string; label: string; start: string };

/** Rows for a chart keyed by period, with one column per series. */
export function toChartRows(series: HistorySeries[], keyOf: (s: HistorySeries) => string): ChartRow[] {
  const rows = new Map<string, ChartRow>();
  for (const s of series) {
    for (const p of s.points) {
      // One label per period whichever answer wrote it ("2020-21" and "2020-2021" are the same year).
      const label = p.periodKey.startsWith("FY") ? p.periodKey.slice(2) : p.periodLabel;
      const row = rows.get(p.periodKey) || { periodKey: p.periodKey, label, start: p.periodStart };
      row[keyOf(s)] = p.value;
      row[`${keyOf(s)}__status`] = p.valueStatus;
      rows.set(p.periodKey, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.start.localeCompare(b.start));
}
