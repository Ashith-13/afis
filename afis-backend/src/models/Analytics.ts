import mongoose, { Document, Schema } from 'mongoose';

export interface IAnalytics extends Document {
  // Legacy aggregate structure (for dashboard analytics)
  date?: Date;
  demandData?: Array<{ station: string; commodity: string; predictedDemand: number; actualDemand?: number; date: Date }>;
  wagonUtilization?: { total: number; available: number; assigned: number; maintenance: number; utilizationRate: number };
  routeEfficiency?: Array<{ routeId: mongoose.Types.ObjectId; source: string; destination: string; onTimeRate: number; avgDelayMinutes: number }>;
  totalFreightBookings?: number;
  approvedBookings?: number;
  rejectedBookings?: number;

  // Flat structure for government data (data.gov.in)
  station?: string;
  commodity?: string;
  actualDemand?: number;
  predictedDemand?: number;
  month?: string;
  year?: number;
  monthIndex?: number; // 1-12 for sorting
  source?: string;
  dataSource?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

const AnalyticsSchema = new Schema<IAnalytics>({
  // Legacy fields
  date: { type: Date, index: true },
  demandData: [{
    station: String,
    commodity: String,
    predictedDemand: Number,
    actualDemand: Number,
    date: Date,
  }],
  wagonUtilization: {
    total: { type: Number, default: 0 },
    available: { type: Number, default: 0 },
    assigned: { type: Number, default: 0 },
    maintenance: { type: Number, default: 0 },
    utilizationRate: { type: Number, default: 0 },
  },
  routeEfficiency: [{
    routeId: Schema.Types.ObjectId,
    source: String,
    destination: String,
    onTimeRate: Number,
    avgDelayMinutes: Number,
  }],
  totalFreightBookings: { type: Number, default: 0 },
  approvedBookings: { type: Number, default: 0 },
  rejectedBookings: { type: Number, default: 0 },

  // Flat fields for gov data
  station: { type: String, index: true },
  commodity: { type: String, index: true },
  actualDemand: Number,
  predictedDemand: Number,
  month: String,
  year: Number,
  monthIndex: Number,
  source: { type: String, index: true },
  dataSource: String,
}, { timestamps: true });

// Compound indexes for common query patterns
AnalyticsSchema.index({ station: 1, commodity: 1, year: -1, monthIndex: -1 });
AnalyticsSchema.index({ source: 1, year: -1, monthIndex: -1 });
AnalyticsSchema.index({ date: -1 });

export const Analytics = mongoose.model<IAnalytics>('Analytics', AnalyticsSchema);
export default Analytics;
