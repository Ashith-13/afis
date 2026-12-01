import mongoose, { Document, Schema } from 'mongoose';

export interface IAuditLog extends Document {
  // Request context
  correlationId: string;
  timestamp: Date;

  // User context
  userId?: string;
  userRole?: string;
  userEmail?: string;
  ipAddress?: string;
  userAgent?: string;
  deviceFingerprint?: string;

  // Action details
  action: 'CREATE' | 'READ' | 'UPDATE' | 'DELETE' | 'LOGIN' | 'LOGOUT' | 'APPROVE' | 'REJECT' | 'DISPATCH' | 'DELIVER' | 'EXPORT' | 'IMPORT' | 'SYNC' | 'OTHER';
  resource: string; // e.g., 'FreightRequest', 'Wagon', 'Route', 'User'
  resourceId?: string;

  // State changes
  before?: Record<string, any>; // State before change
  after?: Record<string, any>;  // State after change
  changedFields?: string[];     // List of fields that changed

  // Request metadata
  method?: string;
  endpoint?: string;
  queryParams?: Record<string, any>;
  requestBody?: Record<string, any>;
  responseStatus?: number;

  // Business context
  businessContext?: {
    freightRequestId?: string;
    wagonId?: string;
    routeId?: string;
    station?: string;
    commodity?: string;
  };

  // Compliance
  complianceFlags?: string[]; // e.g., 'PII', 'FINANCIAL', 'SENSITIVE'
  retentionCategory: 'standard' | 'extended' | 'permanent'; // 7 years, 10 years, permanent

  // Verification
  hash?: string; // SHA-256 hash of the log entry for tamper detection
  previousHash?: string; // Chain hash for immutability
  sealedBlockIndex?: number; // Ledger block index if sealed
  sealedBlockHash?: string; // Ledger block hash if sealed
}

const AuditLogSchema = new Schema<IAuditLog>({
  correlationId: { type: String, required: true, index: true },
  timestamp: { type: Date, default: Date.now },

  userId: { type: String, index: true },
  userRole: { type: String },
  userEmail: { type: String },
  ipAddress: { type: String },
  userAgent: { type: String },
  deviceFingerprint: { type: String },

  action: {
    type: String,
    enum: ['CREATE', 'READ', 'UPDATE', 'DELETE', 'LOGIN', 'LOGOUT', 'APPROVE', 'REJECT', 'DISPATCH', 'DELIVER', 'EXPORT', 'IMPORT', 'SYNC', 'OTHER'],
    required: true,
    index: true,
  },
  resource: { type: String, required: true, index: true },
  resourceId: { type: String, index: true },

  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed,
  changedFields: [String],

  method: String,
  endpoint: String,
  queryParams: Schema.Types.Mixed,
  requestBody: Schema.Types.Mixed,
  responseStatus: Number,

  businessContext: {
    freightRequestId: String,
    wagonId: String,
    routeId: String,
    station: String,
    commodity: String,
  },

  complianceFlags: [String],
  retentionCategory: {
    type: String,
    enum: ['standard', 'extended', 'permanent'],
    default: 'standard',
    index: true,
  },

  hash: String,
  previousHash: String,
  sealedBlockIndex: { type: Number, index: true },
  sealedBlockHash: String,
}, {
  timestamps: false, // We use timestamp field
});

// Indexes for common query patterns
AuditLogSchema.index({ timestamp: -1 });
AuditLogSchema.index({ userId: 1, timestamp: -1 });
AuditLogSchema.index({ resource: 1, resourceId: 1, timestamp: -1 });
AuditLogSchema.index({ action: 1, timestamp: -1 });
AuditLogSchema.index({ 'businessContext.freightRequestId': 1, timestamp: -1 });
AuditLogSchema.index({ retentionCategory: 1, timestamp: 1 });
AuditLogSchema.index({ sealedBlockIndex: 1, _id: 1 });

// TTL indexes based on retention category
// Standard: 7 years (2555 days)
AuditLogSchema.index(
  { timestamp: 1 },
  { expireAfterSeconds: 7 * 365 * 24 * 60 * 60, partialFilterExpression: { retentionCategory: 'standard' }, name: 'idx_audit_ttl_standard' }
);
// Extended: 10 years (3650 days)
AuditLogSchema.index(
  { timestamp: 1 },
  { expireAfterSeconds: 10 * 365 * 24 * 60 * 60, partialFilterExpression: { retentionCategory: 'extended' }, name: 'idx_audit_ttl_extended' }
);
// Permanent: no TTL

export const AuditLog = mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);

export default AuditLog;