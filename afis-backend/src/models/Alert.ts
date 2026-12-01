import mongoose, { Document, Schema } from 'mongoose';
export type AlertSeverity = 'info' | 'warning' | 'critical';
export type AlertCategory = 'wagon' | 'route' | 'demand' | 'system' | 'maintenance';
export interface IAlert extends Document {
  message: string;
  severity: AlertSeverity;
  category: AlertCategory;
  isResolved: boolean;
  resolvedAt?: Date;
  resolvedBy?: mongoose.Types.ObjectId;
  relatedEntity?: string;
  relatedEntityId?: mongoose.Types.ObjectId;
  dedupeKey?: string;
  timestamp: Date;
  createdAt: Date;
}
const AlertSchema = new Schema<IAlert>({
  message: { type: String, required: true, trim: true },
  severity: { type: String, enum: ['info','warning','critical'], default: 'info' },
  category: { type: String, enum: ['wagon','route','demand','system','maintenance'], default: 'system' },
  isResolved: { type: Boolean, default: false },
  resolvedAt: Date,
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  relatedEntity: String,
  relatedEntityId: Schema.Types.ObjectId,
  dedupeKey: { type: String, trim: true },
  timestamp: { type: Date, default: Date.now },
}, { timestamps: true });

AlertSchema.index({ severity: 1, isResolved: 1 });
AlertSchema.index({ timestamp: -1 });
AlertSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
export const Alert = mongoose.model<IAlert>('Alert', AlertSchema);
export default Alert;
