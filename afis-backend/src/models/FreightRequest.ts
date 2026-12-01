import mongoose, { Document, Schema } from 'mongoose';
export type FreightStatus =
  | 'pending'
  | 'info-requested'
  | 'offered'
  | 'deferred'
  /** Customer explicitly agreed to wait for wagons/resources; operational approval still pending. */
  | 'awaiting-resources'
  | 'approved'
  | 'rejected'
  | 'in-transit'
  | 'delivered'
  | 'closed'
  | 'cancelled';
export const FREIGHT_STATUSES: readonly FreightStatus[] = [
  'pending',
  'info-requested',
  'offered',
  'deferred',
  'awaiting-resources',
  'approved',
  'rejected',
  'in-transit',
  'delivered',
  'closed',
  'cancelled',
] as const;
/** Statuses that represent a completed delivery (delivered, and delivered-then-closed). */
export const COMPLETED_DELIVERY_STATUSES: readonly FreightStatus[] = ['delivered', 'closed'] as const;
export type FreightPriority = 'Critical' | 'High' | 'Medium' | 'Low';
/**
 * Event kinds keep plans, predictions and facts apart:
 *   planned   - a schedule or intention (e.g. offered dispatch date)
 *   predicted - a model or rule-based estimate, never authoritative
 *   confirmed - an authorised decision recorded by an operator or customer
 *   actual    - an observed fact reported by an authoritative source
 */
export type TrackingEventKind = 'planned' | 'predicted' | 'confirmed' | 'actual';
export type BookingDecisionAction =
  | 'approve'
  | 'reject'
  | 'request-info'
  | 'respond-info'
  | 'offer'
  | 'accept-offer'
  | 'decline-offer'
  | 'defer'
  | 'resume'
  | 'cancel'
  | 'dispatch'
  | 'deliver'
  | 'request-revision'
  | 'close'
  | 'propose-delay'
  | 'accept-delay'
  | 'decline-delay'
  | 'withdraw-offer';
export interface IBookingDecision {
  action: BookingDecisionAction;
  fromStatus: FreightStatus;
  toStatus: FreightStatus;
  reason?: string;
  actorId?: mongoose.Types.ObjectId;
  actorRole?: string;
  at: Date;
  details?: Record<string, any>;
}
/** Evidence behind a delayed-fulfilment proposal, frozen when the operator sends it. */
export interface IDelayProposal {
  originalDispatchDate: Date;
  originalRequiredDeliveryDate?: Date;
  /** Calendar days between the originally requested dispatch and the proposed dispatch. */
  delayDays: number;
  revisedDeliveryEarliest?: Date;
  revisedDeliveryLatest?: Date;
  /** Where the revised window came from: the planning assessment, the operator, or nowhere. */
  estimateBasis: 'planning-assessment' | 'operator-entered' | 'not-calculable';
  /** True when the proposed dispatch and delivery are "not before" dates (a duration was unknown). */
  lowerBound?: boolean;
  estimateComputedAt?: Date;
  /** Earliest complete rake according to the planning assessment at proposal time. */
  planEarliestCompleteRake?: Date;
  operatorOverride?: boolean;
  reasons: string[];
  assumptions: string[];
  unavailableData: string[];
  conditions?: string;
}
export interface IFreightOffer {
  /** 'revision' = revised/partial terms (acceptance approves); 'delay' = wait for resources (acceptance is consent only). */
  kind?: 'revision' | 'delay';
  /** Increments with every offer on the booking; customer responses must name the version they answer. */
  version?: number;
  offeredQuantity: number;
  offeredDispatchDate: Date;
  offeredEstimatedDelivery?: Date;
  estimatedCost?: number;
  reason: string;
  offeredBy?: mongoose.Types.ObjectId;
  offeredAt: Date;
  responseDeadline?: Date;
  delay?: IDelayProposal;
  emailDelivery?: { attempted: number; delivered: number; provider: string; note: string; at: Date };
  remindersSent?: number;
  lastReminderAt?: Date;
  /** Set when the configured response deadline passed without a response (silence is never consent). */
  expiredAt?: Date;
  /** Set when re-evaluation found the estimate behind this offer materially changed. */
  staleAt?: Date;
  staleReason?: string;
  response?: 'accepted' | 'declined' | 'revision-requested' | 'withdrawn';
  respondedAt?: Date;
  respondedBy?: mongoose.Types.ObjectId;
  responseNote?: string;
}
/** Explicit customer consent to wait, recorded when a delayed option is accepted. */
export interface IWaitAgreement {
  offerVersion: number;
  consentedBy?: mongoose.Types.ObjectId;
  consentedAt: Date;
  proposedDispatchDate: Date;
  /** True when the customer agreed to "not before" dates (copied from the offer). */
  lowerBound?: boolean;
  revisedDeliveryEarliest?: Date;
  revisedDeliveryLatest?: Date;
  conditions?: string;
  /** Set by re-evaluation when the agreed plan no longer holds; renewed consent is then needed. */
  staleAt?: Date;
  staleReason?: string;
}
/** Last planning estimate recorded for a waiting booking, used to detect material changes. */
export interface IPlanEstimate {
  computedAt: Date;
  status?: string;
  primaryWagonType?: string;
  shortageAtDispatch?: number;
  earliestCompleteRake?: Date;
  eta?: Date;
  /** status|earliest-dispatch-day; history is recorded only when this changes. */
  fingerprint?: string;
  source: string;
}
export interface IInfoRequest {
  question: string;
  requestedBy?: mongoose.Types.ObjectId;
  requestedAt: Date;
  response?: string;
  respondedAt?: Date;
}
export type DiscrepancyType = 'shortage' | 'damage' | 'delay' | 'documentation' | 'other';
export type DiscrepancyStatus = 'open' | 'resolved' | 'rejected';
export interface IDiscrepancy {
  _id: mongoose.Types.ObjectId;
  type: DiscrepancyType;
  description: string;
  claimedQuantityTonnes?: number;
  reportedBy?: mongoose.Types.ObjectId;
  reportedAt: Date;
  status: DiscrepancyStatus;
  resolution?: string;
  resolvedBy?: mongoose.Types.ObjectId;
  resolvedAt?: Date;
  idempotencyKey?: string;
}
export interface IDeliveryRecord {
  deliveredAt: Date;
  location?: string;
  deliveredQuantityTonnes?: number;
  notes?: string;
  recordedBy?: mongoose.Types.ObjectId;
  source: 'operator-entered';
}
export interface IFreightRequest extends Document {
  userId: mongoose.Types.ObjectId;
  /** Owning customer company, set server-side from the creator's membership. */
  companyId?: mongoose.Types.ObjectId;
  bookingRef?: string;
  commodityType: string;
  sourceStation: string;
  destinationStation: string;
  preferredDate: Date;
  /** The customer's originally requested dispatch date, kept when an accepted offer moves preferredDate. */
  requestedDispatchDate?: Date;
  requiredDeliveryDate?: Date;
  handlingRequirements: string[];
  specialInstructions?: string;
  wagonRequirement?: Record<string, any>;
  deliveryRecord?: IDeliveryRecord;
  discrepancies: mongoose.Types.DocumentArray<IDiscrepancy & mongoose.Types.Subdocument>;
  /** Reconciliation recorded when an operator closes a delivered booking. */
  closure?: {
    closedAt: Date;
    closedBy?: mongoose.Types.ObjectId;
    note?: string;
    reconciliation: Record<string, unknown>;
  };
  quantity: number;
  requestedQuantity?: number;
  unit: string;
  priority: FreightPriority;
  status: FreightStatus;
  assignedRake?: mongoose.Types.ObjectId;
  assignedRoute?: mongoose.Types.ObjectId;
  assignedWagons?: mongoose.Types.ObjectId[];
  optimizationRunId?: mongoose.Types.ObjectId;
  estimatedDelivery?: Date;
  operatorNotes?: string;
  idempotencyKey?: string;
  trackingEvents: Array<{
    event: string;
    timestamp: Date;
    location?: string;
    kind?: TrackingEventKind;
    source?: string;
  }>;
  decisions: IBookingDecision[];
  currentOffer?: IFreightOffer;
  /** Highest offer version issued on this booking. */
  offerVersion?: number;
  waitAgreement?: IWaitAgreement;
  planEstimate?: IPlanEstimate;
  infoRequests: IInfoRequest[];
  deferredUntil?: Date;
  /** Condition the operator is waiting for when deferring review (free text, required with defer). */
  deferCondition?: string;
  customerId?: string;
  estimatedCost?: number;
  tariffBreakdown?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}
const BookingDecisionSchema = new Schema<IBookingDecision>({
  action: { type: String, required: true },
  fromStatus: { type: String, enum: FREIGHT_STATUSES, required: true },
  toStatus: { type: String, enum: FREIGHT_STATUSES, required: true },
  reason: { type: String, trim: true, maxlength: 1000 },
  actorId: { type: Schema.Types.ObjectId, ref: 'User' },
  actorRole: String,
  at: { type: Date, default: Date.now },
  details: { type: Schema.Types.Mixed },
}, { _id: false });
const DelayProposalSchema = new Schema<IDelayProposal>({
  originalDispatchDate: { type: Date, required: true },
  originalRequiredDeliveryDate: Date,
  delayDays: { type: Number, required: true, min: 0 },
  revisedDeliveryEarliest: Date,
  revisedDeliveryLatest: Date,
  estimateBasis: { type: String, enum: ['planning-assessment', 'operator-entered', 'not-calculable'], required: true },
  lowerBound: Boolean,
  estimateComputedAt: Date,
  planEarliestCompleteRake: Date,
  operatorOverride: Boolean,
  reasons: { type: [String], default: [] },
  assumptions: { type: [String], default: [] },
  unavailableData: { type: [String], default: [] },
  conditions: { type: String, trim: true, maxlength: 1000 },
}, { _id: false });
const FreightOfferSchema = new Schema<IFreightOffer>({
  kind: { type: String, enum: ['revision', 'delay'], default: 'revision' },
  version: { type: Number, min: 1 },
  offeredQuantity: { type: Number, required: true, min: 1 },
  offeredDispatchDate: { type: Date, required: true },
  offeredEstimatedDelivery: Date,
  estimatedCost: { type: Number, min: 0 },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  offeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
  offeredAt: { type: Date, default: Date.now },
  responseDeadline: Date,
  delay: { type: DelayProposalSchema },
  emailDelivery: { attempted: Number, delivered: Number, provider: String, note: String, at: Date },
  remindersSent: { type: Number, default: 0 },
  lastReminderAt: Date,
  expiredAt: Date,
  staleAt: Date,
  staleReason: { type: String, trim: true, maxlength: 1000 },
  response: { type: String, enum: ['accepted', 'declined', 'revision-requested', 'withdrawn'] },
  respondedAt: Date,
  respondedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  responseNote: { type: String, trim: true, maxlength: 1000 },
}, { _id: false });
const WaitAgreementSchema = new Schema<IWaitAgreement>({
  offerVersion: { type: Number, required: true },
  consentedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  consentedAt: { type: Date, required: true },
  proposedDispatchDate: { type: Date, required: true },
  lowerBound: Boolean,
  revisedDeliveryEarliest: Date,
  revisedDeliveryLatest: Date,
  conditions: { type: String, trim: true, maxlength: 1000 },
  staleAt: Date,
  staleReason: { type: String, trim: true, maxlength: 1000 },
}, { _id: false });
const PlanEstimateSchema = new Schema<IPlanEstimate>({
  computedAt: { type: Date, required: true },
  status: String,
  primaryWagonType: String,
  shortageAtDispatch: Number,
  earliestCompleteRake: Date,
  eta: Date,
  fingerprint: String,
  source: { type: String, required: true },
}, { _id: false });
const InfoRequestSchema = new Schema<IInfoRequest>({
  question: { type: String, required: true, trim: true, maxlength: 1000 },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  requestedAt: { type: Date, default: Date.now },
  response: { type: String, trim: true, maxlength: 2000 },
  respondedAt: Date,
}, { _id: false });
const DiscrepancySchema = new Schema<IDiscrepancy>({
  type: { type: String, enum: ['shortage', 'damage', 'delay', 'documentation', 'other'], required: true },
  description: { type: String, required: true, trim: true, maxlength: 2000 },
  claimedQuantityTonnes: { type: Number, min: 0 },
  reportedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reportedAt: { type: Date, default: Date.now },
  status: { type: String, enum: ['open', 'resolved', 'rejected'], default: 'open' },
  resolution: { type: String, trim: true, maxlength: 2000 },
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  resolvedAt: Date,
  idempotencyKey: { type: String, maxlength: 128 },
});
const DeliveryRecordSchema = new Schema<IDeliveryRecord>({
  deliveredAt: { type: Date, required: true },
  location: { type: String, trim: true },
  deliveredQuantityTonnes: { type: Number, min: 0 },
  notes: { type: String, trim: true, maxlength: 2000 },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  source: { type: String, enum: ['operator-entered'], default: 'operator-entered' },
}, { _id: false });
const FreightRequestSchema = new Schema<IFreightRequest>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
  bookingRef: { type: String, trim: true, uppercase: true },
  commodityType: { type: String, required: true, trim: true },
  sourceStation: { type: String, required: true, trim: true },
  destinationStation: { type: String, required: true, trim: true },
  // Required by the booking API for every new booking (bookingValidators). Not required at schema
  // level because records created before that rule have none, and a schema error would otherwise
  // block every later decision on them (approve, reject, offer). Code paths guard for its absence.
  preferredDate: { type: Date },
  requestedDispatchDate: Date,
  // Optional at schema level so bookings created before this field existed stay valid;
  // the booking API requires it for every new booking.
  requiredDeliveryDate: Date,
  handlingRequirements: { type: [String], default: [] },
  specialInstructions: { type: String, trim: true, maxlength: 500 },
  wagonRequirement: { type: Schema.Types.Mixed },
  deliveryRecord: { type: DeliveryRecordSchema },
  discrepancies: { type: [DiscrepancySchema], default: [] },
  closure: {
    closedAt: Date,
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    note: { type: String, trim: true, maxlength: 2000 },
    reconciliation: { type: Schema.Types.Mixed },
  },
  quantity: {
    type: Number,
    required: true,
    min: 1,
    max: 100000,
    validate: {
      validator: Number.isSafeInteger,
      message: 'Quantity must be a safe whole number.',
    },
  },
  requestedQuantity: { type: Number, min: 1, max: 100000 },
  unit: { type: String, default: 'tonnes', enum: ['tonnes','kg','containers'] },
  priority: {
    type: String,
    enum: ['Critical', 'High', 'Medium', 'Low'],
    default: 'Medium',
  },
  status: { type: String, enum: FREIGHT_STATUSES, default: 'pending' },
  assignedRake: { type: Schema.Types.ObjectId, ref: 'Rake' },
  assignedRoute: { type: Schema.Types.ObjectId, ref: 'Route' },
  assignedWagons: [{ type: Schema.Types.ObjectId, ref: 'Wagon' }],
  optimizationRunId: { type: Schema.Types.ObjectId, ref: 'OptimizationRun' },
  estimatedDelivery: Date,
  operatorNotes: String,
  idempotencyKey: { type: String, sparse: true, trim: true },
  customerId: { type: String, trim: true, uppercase: true },
  estimatedCost: { type: Number, min: 0 },
  tariffBreakdown: { type: Schema.Types.Mixed },
  trackingEvents: [{
    event: { type: String, required: true },
    timestamp: { type: Date, default: Date.now },
    location: String,
    kind: { type: String, enum: ['planned', 'predicted', 'confirmed', 'actual'] },
    source: String,
  }],
  decisions: { type: [BookingDecisionSchema], default: [] },
  currentOffer: { type: FreightOfferSchema },
  offerVersion: { type: Number, default: 0 },
  waitAgreement: { type: WaitAgreementSchema },
  planEstimate: { type: PlanEstimateSchema },
  infoRequests: { type: [InfoRequestSchema], default: [] },
  deferredUntil: Date,
  deferCondition: { type: String, trim: true, maxlength: 1000 },
}, { timestamps: true });
FreightRequestSchema.index({ userId: 1, createdAt: -1 });
FreightRequestSchema.index({ userId: 1, status: 1, createdAt: -1 });
FreightRequestSchema.index({ userId: 1, status: 1 });
FreightRequestSchema.index({ customerId: 1, createdAt: -1 });
FreightRequestSchema.index({ companyId: 1, createdAt: -1 });
FreightRequestSchema.index({ companyId: 1, status: 1 });
FreightRequestSchema.index({ createdAt: -1 });
FreightRequestSchema.index({ status: 1, createdAt: -1 });
FreightRequestSchema.index(
  { bookingRef: 1 },
  { unique: true, partialFilterExpression: { bookingRef: { $type: 'string' } } }
);
FreightRequestSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
export const FreightRequest = mongoose.model<IFreightRequest>('FreightRequest', FreightRequestSchema);
export default FreightRequest;
