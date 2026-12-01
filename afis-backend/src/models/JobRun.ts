import mongoose, { Document, Schema } from 'mongoose';

export interface IJobRun extends Document {
  jobName: string;
  startedAt: Date;
  finishedAt?: Date;
  status: 'running' | 'success' | 'failed';
  error?: string;
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

const JobRunSchema = new Schema<IJobRun>(
  {
    jobName: { type: String, required: true, trim: true, index: true },
    startedAt: { type: Date, default: Date.now, required: true },
    finishedAt: Date,
    status: {
      type: String,
      enum: ['running', 'success', 'failed'],
      default: 'running',
    },
    error: String,
    metadata: Schema.Types.Mixed,
  },
  {
    timestamps: true,
    collection: 'job_runs',
  }
);

JobRunSchema.index({ jobName: 1, startedAt: -1 });

export const JobRun = mongoose.model<IJobRun>('JobRun', JobRunSchema);
export default JobRun;
