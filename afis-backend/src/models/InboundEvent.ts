import mongoose, { Document, Schema } from 'mongoose';

export type InboundEventType = 'WAGON_LOCATION_UPDATE' | 'WAGON_STATUS_UPDATE' | 'FREIGHT_MILESTONE_UPDATE';
export type InboundEntityType = 'Wagon' | 'FreightRequest';
export type InboundEventStatus = 'PROCESSED' | 'REJECTED';

export interface IInboundEvent extends Document {
  eventId: string;
  source: string;
  eventType: InboundEventType;
  entityType: InboundEntityType;
  entityId: string;
  occurredAt: Date;
  payload: Record<string, any>;
  payloadHash: string;
  status: InboundEventStatus;
  idempotencyKey: string;
  processedAt: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const InboundEventSchema = new Schema<IInboundEvent>(
  {
    eventId: { type: String, required: true, index: true },
    source: { type: String, required: true, index: true },
    eventType: {
      type: String,
      required: true,
      enum: ['WAGON_LOCATION_UPDATE', 'WAGON_STATUS_UPDATE', 'FREIGHT_MILESTONE_UPDATE'],
    },
    entityType: {
      type: String,
      required: true,
      enum: ['Wagon', 'FreightRequest'],
    },
    entityId: { type: String, required: true, index: true },
    occurredAt: { type: Date, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    payloadHash: { type: String, required: true },
    status: { type: String, enum: ['PROCESSED', 'REJECTED'], default: 'PROCESSED' },
    idempotencyKey: { type: String, required: true, unique: true },
    processedAt: { type: Date, default: Date.now },
    error: { type: String },
  },
  { timestamps: true }
);

// Database-enforced uniqueness rule: an eventId from a given source can only exist once
InboundEventSchema.index({ eventId: 1, source: 1 }, { unique: true });
InboundEventSchema.index({ occurredAt: -1 });
InboundEventSchema.index({ entityType: 1, entityId: 1 });

export const InboundEvent = mongoose.model<IInboundEvent>('InboundEvent', InboundEventSchema);
export default InboundEvent;
