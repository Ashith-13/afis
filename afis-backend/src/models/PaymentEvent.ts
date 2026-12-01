import mongoose, { Document, Schema } from 'mongoose';

/**
 * Every verified provider webhook, recorded once. The unique eventId makes webhook
 * processing idempotent: a retried delivery of the same event is acknowledged without
 * being applied twice.
 */
export interface IPaymentEvent extends Document {
  provider: 'razorpay';
  eventId: string;
  type: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  payloadSha256: string;
  outcome: string;
  receivedAt: Date;
}

const PaymentEventSchema = new Schema<IPaymentEvent>({
  provider: { type: String, enum: ['razorpay'], default: 'razorpay' },
  eventId: { type: String, required: true },
  type: { type: String, required: true },
  providerOrderId: String,
  providerPaymentId: String,
  payloadSha256: { type: String, required: true },
  outcome: { type: String, required: true },
  receivedAt: { type: Date, default: Date.now },
});

PaymentEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });

export const PaymentEvent = mongoose.model<IPaymentEvent>('PaymentEvent', PaymentEventSchema);
export default PaymentEvent;
