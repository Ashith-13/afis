import mongoose, { Document, Schema } from 'mongoose';

/**
 * A payment attempt for a booking through an external provider (Razorpay).
 *
 *   created     order created at the provider; customer has not paid
 *   authorized  checkout signature verified server-side; NOT yet confirmed by the provider
 *   captured    provider confirmed capture (signed webhook or provider API) - the only paid state
 *   failed      provider reported failure
 *
 * A client callback alone never makes a payment 'captured'. `mode: 'test'` payments are
 * sandbox payments and must never be presented as real money received.
 */
export type PaymentStatus = 'created' | 'authorized' | 'captured' | 'failed';

export interface IPayment extends Document {
  bookingId: mongoose.Types.ObjectId;
  companyId?: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  provider: 'razorpay';
  mode: 'test' | 'live';
  amountPaise: number;
  currency: 'INR';
  amountBasis: string;
  status: PaymentStatus;
  providerOrderId: string;
  providerPaymentId?: string;
  signatureVerifiedAt?: Date;
  capturedAt?: Date;
  confirmedBy?: 'webhook' | 'provider-api';
  failureReason?: string;
  receiptNumber?: string;
  idempotencyKey?: string;
  lastReconciledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPayment>({
  bookingId: { type: Schema.Types.ObjectId, ref: 'FreightRequest', required: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  provider: { type: String, enum: ['razorpay'], default: 'razorpay' },
  mode: { type: String, enum: ['test', 'live'], required: true },
  amountPaise: { type: Number, required: true, min: 100 },
  currency: { type: String, enum: ['INR'], default: 'INR' },
  amountBasis: { type: String, required: true },
  status: { type: String, enum: ['created', 'authorized', 'captured', 'failed'], default: 'created' },
  providerOrderId: { type: String, required: true },
  providerPaymentId: String,
  signatureVerifiedAt: Date,
  capturedAt: Date,
  confirmedBy: { type: String, enum: ['webhook', 'provider-api'] },
  failureReason: { type: String, maxlength: 500 },
  receiptNumber: String,
  idempotencyKey: { type: String, maxlength: 128 },
  lastReconciledAt: Date,
}, { timestamps: true });

PaymentSchema.index({ providerOrderId: 1 }, { unique: true });
PaymentSchema.index({ bookingId: 1, createdAt: -1 });
PaymentSchema.index({ receiptNumber: 1 }, { unique: true, partialFilterExpression: { receiptNumber: { $type: 'string' } } });
// At most one captured payment per booking.
PaymentSchema.index({ bookingId: 1 }, { unique: true, partialFilterExpression: { status: 'captured' }, name: 'one_captured_per_booking' });
PaymentSchema.index({ status: 1, updatedAt: 1 });

export const Payment = mongoose.model<IPayment>('Payment', PaymentSchema);
export default Payment;
