import mongoose, { Document, Schema } from 'mongoose';
import type { NetworkSummary } from '../services/planningNetwork';

export interface IOptimizationRun extends Document {
  inputsHash: string;
  baselineKPIs?: {
    emptyKm?: number;
    utilizationRate?: number;
    congestionIndex?: number;
    [key: string]: any;
  };
  optimizedKPIs?: {
    emptyKm?: number;
    utilizationRate?: number;
    congestionIndex?: number;
    [key: string]: any;
  };
  moves: Array<{
    wagonId?: mongoose.Types.ObjectId;
    wagonNumber?: string;
    fromStation: string;
    toStation: string;
    commodity?: string;
    assignedRequestId?: mongoose.Types.ObjectId;
    emptyKm?: number;
    loadedKm?: number;
    [key: string]: any;
  }>;
  /** 'draft' only for per-demand proposals the operator saved without deciding. */
  status: 'draft' | 'pending' | 'applied' | 'rejected';
  /** 'network' = an OR-Tools run over all pending requests; 'demand' = a proposal for one request. */
  scope?: 'network' | 'demand';
  freightRequestId?: mongoose.Types.ObjectId;
  bookingRef?: string;
  /** Where a demand proposal came from: the planning assessment, or the moves of an OR-Tools run. */
  source?: 'planning-assessment' | 'or-tools';
  sourceRunId?: mongoose.Types.ObjectId;
  wagonType?: string;
  /** Incremented on every change; writes must quote it (optimistic concurrency). */
  revision?: number;
  note?: string;
  history?: Array<{ action: string; by?: mongoose.Types.ObjectId; byName?: string; at: Date; reason?: string; details?: Record<string, unknown> }>;
  appliedAt?: Date;
  appliedBy?: mongoose.Types.ObjectId;
  rejectedAt?: Date;
  rejectedBy?: mongoose.Types.ObjectId;
  rejectionReason?: string;
  /** RULE_BASED = a demand proposal built from the planning assessment (no solver). */
  solverEngine?: 'OR_TOOLS_MIP' | 'GREEDY_FALLBACK' | 'UNAVAILABLE' | 'RULE_BASED';
  solverStatus: string; // e.g. "OPTIMAL", "FEASIBLE", "INFEASIBLE", "FAILED", "NO_WAGONS", "NO_DEMAND"
  objectiveValue?: number;
  fallbackReason?: string;
  constraintChecks?: Record<string, boolean>;
  /** The rail network the distance matrix was built from (planningNetwork summary). */
  network?: NetworkSummary;
  durationMs: number;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const OptimizationRunSchema = new Schema<IOptimizationRun>(
  {
    inputsHash: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ['draft', 'pending', 'applied', 'rejected'],
      index: true,
    },
    scope: { type: String, enum: ['network', 'demand'], default: 'network' },
    freightRequestId: { type: Schema.Types.ObjectId, ref: 'FreightRequest' },
    bookingRef: { type: String },
    source: { type: String, enum: ['planning-assessment', 'or-tools'] },
    sourceRunId: { type: Schema.Types.ObjectId, ref: 'OptimizationRun' },
    wagonType: { type: String },
    revision: { type: Number, default: 0 },
    note: { type: String, trim: true, maxlength: 1000 },
    history: [{
      _id: false,
      action: { type: String, required: true },
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      byName: String,
      at: { type: Date, required: true },
      reason: { type: String, trim: true, maxlength: 1000 },
      details: Schema.Types.Mixed,
    }],
    appliedAt: { type: Date },
    appliedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: { type: Date },
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectionReason: { type: String },
    solverEngine: {
      type: String,
      enum: ['OR_TOOLS_MIP', 'GREEDY_FALLBACK', 'UNAVAILABLE', 'RULE_BASED'],
      default: 'OR_TOOLS_MIP',
    },
    // Never default to an optimality claim: a run without a recorded status is unknown.
    solverStatus: { type: String, default: 'UNKNOWN' },
    objectiveValue: { type: Number },
    fallbackReason: { type: String },
    constraintChecks: { type: Schema.Types.Mixed },
    network: {
      type: new Schema({
        source: String, storedEdges: Boolean, label: String, phrase: String, sourceText: String, caveat: String,
        corridors: Number, dataTimestamp: String, attribution: String, fingerprint: String,
      }, { _id: false }),
      default: undefined,
    },
    baselineKPIs: Schema.Types.Mixed,
    optimizedKPIs: Schema.Types.Mixed,
    moves: [Schema.Types.Mixed],
    durationMs: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
    collection: 'optimization_runs',
  }
);

OptimizationRunSchema.index({ createdAt: -1 });
// At most one open (draft or pending) proposal per request: concurrent "save draft" calls cannot fork it.
OptimizationRunSchema.index(
  { freightRequestId: 1 },
  { unique: true, partialFilterExpression: { scope: 'demand', status: { $in: ['draft', 'pending'] } }, name: 'one_open_proposal_per_request' }
);

export const OptimizationRun = mongoose.model<IOptimizationRun>('OptimizationRun', OptimizationRunSchema);
export default OptimizationRun;
