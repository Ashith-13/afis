import mongoose, { Document, Schema } from 'mongoose';

/**
 * In-app notifications for booking events.
 *   audience 'company'   -> every member of the customer company that owns the booking
 *   audience 'user'      -> one customer (legacy records, and accounts without a company)
 *   audience 'operators' -> the shared operator queue
 * dedupeKey is unique, so a retried or concurrent write of the same event never creates a
 * duplicate. Read state is per person (readBy); action items are cleared for everyone
 * (resolvedAt) once the other party acts on the booking.
 */
export type NotificationAudience = 'company' | 'user' | 'operators';

export interface INotification extends Document {
  audience: NotificationAudience;
  companyId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  freightRequestId: mongoose.Types.ObjectId;
  bookingRef?: string;
  type: string;
  title: string;
  message: string;
  actionRequired: boolean;
  dedupeKey: string;
  readBy: mongoose.Types.ObjectId[];
  /** First time anyone read it (kept for older clients). */
  readAt?: Date;
  resolvedAt?: Date;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>({
  audience: { type: String, enum: ['company', 'user', 'operators'], required: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  freightRequestId: { type: Schema.Types.ObjectId, ref: 'FreightRequest', required: true },
  bookingRef: String,
  type: { type: String, required: true },
  title: { type: String, required: true, maxlength: 200 },
  message: { type: String, required: true, maxlength: 2000 },
  actionRequired: { type: Boolean, default: false },
  dedupeKey: { type: String, required: true },
  readBy: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
  readAt: Date,
  resolvedAt: Date,
}, { timestamps: { createdAt: true, updatedAt: false } });

NotificationSchema.index({ dedupeKey: 1 }, { unique: true });
NotificationSchema.index({ audience: 1, userId: 1, createdAt: -1 });
NotificationSchema.index({ audience: 1, companyId: 1, createdAt: -1 });
NotificationSchema.index({ freightRequestId: 1, audience: 1, actionRequired: 1 });

export const Notification = mongoose.model<INotification>('Notification', NotificationSchema);
export default Notification;
