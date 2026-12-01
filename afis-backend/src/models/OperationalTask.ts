import mongoose, { Document, Schema } from 'mongoose';

/**
 * Operational follow-up task for railway operators (wagon fitness verification, yard
 * coordination, positioning follow-up, rake preparation, missing-data resolution).
 *
 * Tasks record work to be done and who did it; completing a task records the operator's
 * statement, it is not a confirmation from an external system (FOIS/RMS).
 */
export type TaskType = 'fitness-verification' | 'yard-coordination' | 'positioning-follow-up' | 'rake-preparation' | 'missing-data';
export type TaskStatus = 'open' | 'in-progress' | 'done' | 'cancelled';
export const TASK_TYPES: readonly TaskType[] = ['fitness-verification', 'yard-coordination', 'positioning-follow-up', 'rake-preparation', 'missing-data'];
export const TASK_STATUSES: readonly TaskStatus[] = ['open', 'in-progress', 'done', 'cancelled'];
/** Allowed status changes; done and cancelled are final. */
export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  open: ['in-progress', 'done', 'cancelled'],
  'in-progress': ['open', 'done', 'cancelled'],
  done: [],
  cancelled: [],
};

export interface ITaskHistory {
  action: string;
  by?: mongoose.Types.ObjectId;
  byName?: string;
  at: Date;
  note?: string;
  fromStatus?: TaskStatus;
  toStatus?: TaskStatus;
}

export interface IOperationalTask extends Document {
  type: TaskType;
  title: string;
  detail?: string;
  status: TaskStatus;
  dueAt?: Date;
  freightRequestId?: mongoose.Types.ObjectId;
  bookingRef?: string;
  allocationRunId?: mongoose.Types.ObjectId;
  station?: string;
  wagonNumbers: string[];
  /** Idempotency for automatically created tasks (e.g. one rake-preparation task per approved proposal). */
  dedupeKey?: string;
  createdBy?: mongoose.Types.ObjectId;
  revision: number;
  history: ITaskHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const TaskHistorySchema = new Schema<ITaskHistory>({
  action: { type: String, required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  byName: String,
  at: { type: Date, required: true },
  note: { type: String, trim: true, maxlength: 1000 },
  fromStatus: String,
  toStatus: String,
}, { _id: false });

const OperationalTaskSchema = new Schema<IOperationalTask>({
  type: { type: String, enum: TASK_TYPES as unknown as string[], required: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  detail: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: TASK_STATUSES as unknown as string[], default: 'open', index: true },
  dueAt: Date,
  freightRequestId: { type: Schema.Types.ObjectId, ref: 'FreightRequest', index: true },
  bookingRef: String,
  allocationRunId: { type: Schema.Types.ObjectId, ref: 'OptimizationRun' },
  station: String,
  wagonNumbers: { type: [String], default: [] },
  dedupeKey: { type: String, trim: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  revision: { type: Number, default: 0 },
  history: { type: [TaskHistorySchema], default: [] },
}, { timestamps: true, collection: 'operational_tasks' });

OperationalTaskSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
OperationalTaskSchema.index({ status: 1, dueAt: 1 });

export const OperationalTask = mongoose.model<IOperationalTask>('OperationalTask', OperationalTaskSchema);
export default OperationalTask;
