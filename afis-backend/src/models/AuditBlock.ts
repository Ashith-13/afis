import mongoose, { Document, Schema } from 'mongoose';

export interface IAuditBlock extends Document {
  blockIndex: number;
  blockHash: string;
  previousBlockHash: string;
  merkleRoot: string;
  recordCount: number;
  firstRecordId: mongoose.Types.ObjectId;
  lastRecordId: mongoose.Types.ObjectId;
  firstRecordTimestamp: Date;
  lastRecordTimestamp: Date;
  sealedAt: Date;
  sealedBy: string;
  checkpointSignature?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AuditBlockSchema = new Schema<IAuditBlock>(
  {
    blockIndex: {
      type: Number,
      required: true,
      unique: true,
      index: true,
    },
    blockHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    previousBlockHash: {
      type: String,
      required: true,
      index: true,
    },
    merkleRoot: {
      type: String,
      required: true,
    },
    recordCount: {
      type: Number,
      required: true,
      min: 1,
    },
    firstRecordId: {
      type: Schema.Types.ObjectId,
      ref: 'AuditLog',
      required: true,
    },
    lastRecordId: {
      type: Schema.Types.ObjectId,
      ref: 'AuditLog',
      required: true,
    },
    firstRecordTimestamp: {
      type: Date,
      required: true,
    },
    lastRecordTimestamp: {
      type: Date,
      required: true,
    },
    sealedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    sealedBy: {
      type: String,
      default: 'system-ledger-sealer',
    },
    checkpointSignature: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

AuditBlockSchema.index({ sealedAt: -1 });

export const AuditBlock = mongoose.model<IAuditBlock>('AuditBlock', AuditBlockSchema);
export default AuditBlock;
