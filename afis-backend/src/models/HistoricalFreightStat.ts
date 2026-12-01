import mongoose, { Document, Schema } from 'mongoose';

/**
 * One published figure from a historical statistics dataset (national or zone level), exactly as
 * the source gives it. Kept apart from operational records (bookings, wagons, demands) and from
 * the API-sync collection `freight_stats`. Rows are imported as `staged`; the portals read
 * `published` rows only. Unique per (datasetId, rowKey), so re-importing never duplicates.
 */
export const HISTORICAL_METRICS = ['freight_loading', 'freight_revenue', 'average_speed'] as const;
export const HISTORICAL_UNITS = ['million_tonnes', 'inr_crore', 'km_per_hour'] as const;
export const VALUE_STATUSES = ['reported', 'provisional', 'partial-period', 'not-available'] as const;

export type HistoricalMetric = (typeof HISTORICAL_METRICS)[number];
export type HistoricalUnit = (typeof HISTORICAL_UNITS)[number];
export type ValueStatus = (typeof VALUE_STATUSES)[number];

export interface IHistoricalFreightStat extends Document {
  datasetId: string;
  rowKey: string;
  stage: 'staged' | 'published';
  metric: HistoricalMetric;
  unit: HistoricalUnit;
  scope: 'national' | 'zone';
  zoneCode?: string;
  zoneName?: string;
  trainType?: string;
  periodKind: 'financial-year' | 'month';
  periodKey: string;
  periodLabel: string;
  periodStart: Date;
  periodEnd: Date;
  value: number | null;
  valueStatus: ValueStatus;
  isPublishedTotal: boolean;
  note?: string;
  sourceLine: number;
  importRunId: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const HistoricalFreightStatSchema = new Schema<IHistoricalFreightStat>(
  {
    datasetId: { type: String, required: true, trim: true },
    rowKey: { type: String, required: true },
    stage: { type: String, enum: ['staged', 'published'], default: 'staged', required: true },
    metric: { type: String, enum: HISTORICAL_METRICS, required: true },
    unit: { type: String, enum: HISTORICAL_UNITS, required: true },
    scope: { type: String, enum: ['national', 'zone'], required: true },
    zoneCode: String,
    zoneName: String,
    trainType: String,
    periodKind: { type: String, enum: ['financial-year', 'month'], required: true },
    periodKey: { type: String, required: true },
    periodLabel: { type: String, required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    value: { type: Number, default: null },
    valueStatus: { type: String, enum: VALUE_STATUSES, required: true },
    isPublishedTotal: { type: Boolean, default: false },
    note: String,
    sourceLine: { type: Number, required: true },
    importRunId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true, collection: 'historical_freight_stats' }
);

HistoricalFreightStatSchema.index({ datasetId: 1, rowKey: 1 }, { unique: true });
HistoricalFreightStatSchema.index({ stage: 1, metric: 1, scope: 1, periodStart: 1 });

export const HistoricalFreightStat = mongoose.model<IHistoricalFreightStat>('HistoricalFreightStat', HistoricalFreightStatSchema);
export default HistoricalFreightStat;
