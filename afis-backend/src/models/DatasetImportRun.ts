import mongoose, { Document, Schema } from 'mongoose';

/** One import (or API verification) of a registered dataset: what was read and what changed. */
export interface IDatasetImportRun extends Document {
  datasetId: string;
  kind: 'file-import' | 'api-verification';
  trigger: string;
  startedAt: Date;
  finishedAt?: Date;
  status: 'running' | 'success' | 'failed';
  file?: { name: string; sha256: string; bytes: number };
  counts: {
    rowsRead: number;
    recordsParsed: number;
    inserted: number;
    updated: number;
    unchanged: number;
    duplicateKeys: number;
  };
  errorMessages: string[];
  warnings: string[];
  createdAt: Date;
  updatedAt: Date;
}

const DatasetImportRunSchema = new Schema<IDatasetImportRun>(
  {
    datasetId: { type: String, required: true, trim: true },
    kind: { type: String, enum: ['file-import', 'api-verification'], required: true },
    trigger: { type: String, required: true },
    startedAt: { type: Date, required: true, default: Date.now },
    finishedAt: Date,
    status: { type: String, enum: ['running', 'success', 'failed'], default: 'running' },
    file: { name: String, sha256: String, bytes: Number },
    counts: {
      rowsRead: { type: Number, default: 0 },
      recordsParsed: { type: Number, default: 0 },
      inserted: { type: Number, default: 0 },
      updated: { type: Number, default: 0 },
      unchanged: { type: Number, default: 0 },
      duplicateKeys: { type: Number, default: 0 },
    },
    errorMessages: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'dataset_import_runs' }
);

DatasetImportRunSchema.index({ datasetId: 1, startedAt: -1 });

export const DatasetImportRun = mongoose.model<IDatasetImportRun>('DatasetImportRun', DatasetImportRunSchema);
export default DatasetImportRun;
