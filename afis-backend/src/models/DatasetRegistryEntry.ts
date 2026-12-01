import mongoose, { Document, Schema } from 'mongoose';

/**
 * State of one registered dataset or data source in this database. The descriptive metadata
 * (title, source, licence, units, coverage) lives in code (services/datasets/registry.ts) so it
 * is reviewed with the code; this document records what happened here: validation, imports,
 * publication. Additive collection: nothing else reads or writes it.
 */
export const DATASET_STATUSES = [
  'registered', // known, nothing imported yet
  'missing-file', // metadata verified, file not supplied
  'staged', // imported into staging, not visible in the portals
  'published', // validated rows visible in the portals
  'unusable', // the file failed validation; nothing staged
  'rolled-back', // rows removed on request
] as const;
export type DatasetStatus = (typeof DATASET_STATUSES)[number];

export const VALIDATION_STATUSES = ['not-validated', 'valid', 'valid-with-warnings', 'unusable'] as const;
export type ValidationStatus = (typeof VALIDATION_STATUSES)[number];

export interface ICrossCheck {
  with: string;
  check: string;
  result: 'pass' | 'differs' | 'not-run';
  detail: string;
}

export interface IDatasetRegistryEntry extends Document {
  datasetId: string;
  status: DatasetStatus;
  validation: {
    status: ValidationStatus;
    checkedAt?: Date;
    errors: string[];
    warnings: string[];
    crossChecks: ICrossCheck[];
  };
  file?: { name: string; sha256: string; bytes: number; duplicates: string[] };
  lastImport?: { runId: mongoose.Types.ObjectId; at: Date; rows: number; periodStart?: Date; periodEnd?: Date };
  publishedAt?: Date;
  publishedBy?: string;
  apiVerification?: { at: Date; result: 'match' | 'differs' | 'failed'; detail: string };
  createdAt: Date;
  updatedAt: Date;
}

const CrossCheckSchema = new Schema<ICrossCheck>(
  {
    with: { type: String, required: true },
    check: { type: String, required: true },
    result: { type: String, enum: ['pass', 'differs', 'not-run'], required: true },
    detail: { type: String, required: true },
  },
  { _id: false }
);

const DatasetRegistryEntrySchema = new Schema<IDatasetRegistryEntry>(
  {
    datasetId: { type: String, required: true, unique: true, trim: true },
    status: { type: String, enum: DATASET_STATUSES, default: 'registered', required: true },
    validation: {
      status: { type: String, enum: VALIDATION_STATUSES, default: 'not-validated' },
      checkedAt: Date,
      errors: { type: [String], default: [] },
      warnings: { type: [String], default: [] },
      crossChecks: { type: [CrossCheckSchema], default: [] },
    },
    file: {
      name: String,
      sha256: String,
      bytes: Number,
      duplicates: { type: [String], default: undefined },
    },
    lastImport: {
      runId: Schema.Types.ObjectId,
      at: Date,
      rows: Number,
      periodStart: Date,
      periodEnd: Date,
    },
    publishedAt: Date,
    publishedBy: String,
    apiVerification: {
      at: Date,
      result: { type: String, enum: ['match', 'differs', 'failed'] },
      detail: String,
    },
  },
  { timestamps: true, collection: 'dataset_registry' }
);

export const DatasetRegistryEntry = mongoose.model<IDatasetRegistryEntry>('DatasetRegistryEntry', DatasetRegistryEntrySchema);
export default DatasetRegistryEntry;
