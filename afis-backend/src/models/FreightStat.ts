import mongoose, { Document, Schema } from 'mongoose';

export interface IFreightStat extends Document {
  period: string; // e.g. "2026-03" or "2025-2026"
  commodity: string;
  zone?: string;
  tonnes: number;
  resourceId?: string; // data.gov.in resource ID
  fetchedAt: Date;
  asOf?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const FreightStatSchema = new Schema<IFreightStat>(
  {
    period: { type: String, required: true, trim: true },
    commodity: { type: String, required: true, trim: true },
    zone: { type: String, trim: true },
    tonnes: { type: Number, required: true },
    resourceId: { type: String, trim: true },
    fetchedAt: { type: Date, default: Date.now, required: true },
    asOf: { type: Date },
  },
  {
    timestamps: true,
    collection: 'freight_stats',
  }
);

FreightStatSchema.index({ commodity: 1, period: 1 });
FreightStatSchema.index({ zone: 1, period: 1 });
FreightStatSchema.index({ fetchedAt: -1 });

export const FreightStat = mongoose.model<IFreightStat>('FreightStat', FreightStatSchema);
export default FreightStat;
