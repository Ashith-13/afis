import mongoose, { Document, Schema } from 'mongoose';
import { CompanyVerificationStatus } from '../utils/companyPolicy';

/**
 * A customer organisation. Company records are authoritative for name, statutory
 * identifiers and verification; users join a company through a membership
 * (User.companyId + User.companyRole). Booking access is granted per company.
 */
export interface ICompany extends Document {
  name: string;
  normalizedName: string;
  businessRegistrationNumber?: string;
  taxIdentifier?: string;
  /** Company-level AFIS customer account number. */
  customerId: string;
  verificationStatus: CompanyVerificationStatus;
  verifiedAt?: Date;
  verifiedBy?: mongoose.Types.ObjectId;
  rejectionReason?: string;
  verificationNotes?: string;
  ownerUserId?: mongoose.Types.ObjectId;
  /** 'individual' marks a migrated account that had no company name on record. */
  kind: 'organisation' | 'individual';
  source: 'registration' | 'migration';
  createdAt: Date;
  updatedAt: Date;
}

const CompanySchema = new Schema<ICompany>({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 200 },
  normalizedName: { type: String, required: true, trim: true },
  businessRegistrationNumber: { type: String, trim: true, uppercase: true },
  taxIdentifier: { type: String, trim: true, uppercase: true },
  customerId: { type: String, required: true, trim: true, uppercase: true },
  verificationStatus: {
    type: String,
    enum: ['unverified', 'pending', 'verified', 'rejected'],
    default: 'pending',
  },
  verifiedAt: Date,
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  rejectionReason: { type: String, trim: true },
  verificationNotes: { type: String, trim: true },
  ownerUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  kind: { type: String, enum: ['organisation', 'individual'], default: 'organisation' },
  source: { type: String, enum: ['registration', 'migration'], default: 'registration' },
}, { timestamps: true });

CompanySchema.index({ normalizedName: 1 }, { unique: true });
CompanySchema.index({ customerId: 1 }, { unique: true });
CompanySchema.index(
  { businessRegistrationNumber: 1 },
  { unique: true, partialFilterExpression: { businessRegistrationNumber: { $type: 'string' } } }
);
CompanySchema.index(
  { taxIdentifier: 1 },
  { unique: true, partialFilterExpression: { taxIdentifier: { $type: 'string' } } }
);
CompanySchema.index({ verificationStatus: 1, updatedAt: -1 });

export const Company = mongoose.model<ICompany>('Company', CompanySchema);
export default Company;
