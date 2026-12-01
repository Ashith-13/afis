import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';
import { generateCustomerId } from '../utils/customerId';
import {
  CompanyVerificationStatus,
  normalizeCompanyName,
  normalizeTaxIdentifier,
  normalizeRegistrationNumber,
} from '../utils/companyPolicy';

export type UserRole = 'industry' | 'operator' | 'admin';

export interface IUser extends Document {
  customerId?: string;
  name: string;
  email: string;
  password: string;
  role: UserRole;
  company?: string;
  normalizedCompanyName?: string;
  businessRegistrationNumber?: string;
  taxIdentifier?: string;
  companyVerificationStatus: CompanyVerificationStatus;
  companyVerifiedAt?: Date;
  companyVerifiedBy?: mongoose.Types.ObjectId;
  companyRejectionReason?: string;
  companyVerificationNotes?: string;
  phone?: string;
  isActive: boolean;
  isEmailVerified: boolean;
  emailVerificationTokenHash?: string;
  emailVerificationExpires?: Date;
  emailVerifiedAt?: Date;
  lastLoginAt?: Date;
  failedLogins?: number;
  lockedUntil?: Date;
  /** Company membership (industry users). Authoritative company data lives on Company. */
  companyId?: mongoose.Types.ObjectId;
  companyRole?: 'owner' | 'admin' | 'member';
  membershipStatus?: 'active' | 'removed';
  passwordResetTokenHash?: string;
  passwordResetExpires?: Date;
  passwordResetRequestedAt?: Date;
  passwordChangedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  comparePassword(p: string): Promise<boolean>;
}

const UserSchema = new Schema<IUser>({
  customerId: {
    type: String,
    unique: true,
    sparse: true,
    trim: true,
    uppercase: true,
    validate: {
      validator: function (v: string) {
        if (!v) return true;
        return /^AFIS-CUST-[0-9A-F]{10}$/.test(v);
      },
      message: 'Invalid AFIS Customer ID format.',
    },
  },
  name:        { type: String, required: true, trim: true, minlength: 2 },
  email:       { type: String, required: true, unique: true, lowercase: true, trim: true },
  password:    { type: String, required: true, minlength: 6, select: false },
  role:        { type: String, enum: ['industry', 'operator', 'admin'], default: 'industry' },
  company:                    { type: String, trim: true },
  normalizedCompanyName:      { type: String, trim: true },
  businessRegistrationNumber: { type: String, trim: true, uppercase: true },
  taxIdentifier:              { type: String, trim: true, uppercase: true },
  companyVerificationStatus:  {
    type: String,
    enum: ['unverified', 'pending', 'verified', 'rejected'],
    default: 'unverified',
    index: true,
  },
  companyVerifiedAt:          { type: Date },
  companyVerifiedBy:          { type: Schema.Types.ObjectId, ref: 'User' },
  companyRejectionReason:     { type: String, trim: true },
  companyVerificationNotes:   { type: String, trim: true },
  phone:       { type: String, trim: true },
  isActive:    { type: Boolean, default: true, index: true },
  isEmailVerified:            { type: Boolean, default: false, index: true },
  emailVerificationTokenHash: { type: String, select: false },
  emailVerificationExpires:   { type: Date, select: false },
  emailVerifiedAt:            { type: Date },
  lastLoginAt: { type: Date },
  failedLogins: { type: Number, default: 0 },
  lockedUntil: { type: Date },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company', index: true },
  companyRole: { type: String, enum: ['owner', 'admin', 'member'] },
  membershipStatus: { type: String, enum: ['active', 'removed'] },
  passwordResetTokenHash: { type: String, select: false },
  passwordResetExpires: { type: Date, select: false },
  passwordResetRequestedAt: { type: Date, select: false },
  passwordChangedAt: { type: Date },
}, { timestamps: true });

UserSchema.index(
  { passwordResetTokenHash: 1 },
  { partialFilterExpression: { passwordResetTokenHash: { $type: 'string' } } }
);

UserSchema.index(
  { normalizedCompanyName: 1 },
  {
    unique: true,
    // partialFilterExpression already skips documents without the field; MongoDB forbids combining it with sparse.
    partialFilterExpression: {
      role: 'industry',
      normalizedCompanyName: { $type: 'string' },
    },
  }
);

UserSchema.index(
  { businessRegistrationNumber: 1 },
  {
    unique: true,
    // partialFilterExpression already skips documents without the field; MongoDB forbids combining it with sparse.
    partialFilterExpression: {
      businessRegistrationNumber: { $type: 'string' },
    },
  }
);

UserSchema.index(
  { taxIdentifier: 1 },
  {
    unique: true,
    // partialFilterExpression already skips documents without the field; MongoDB forbids combining it with sparse.
    partialFilterExpression: {
      taxIdentifier: { $type: 'string' },
    },
  }
);

UserSchema.pre('save', async function (next) {
  if (this.role === 'industry' && !this.customerId) {
    this.customerId = generateCustomerId();
  }

  // IP-01: Company normalization and verification lifecycle
  if (this.role === 'industry') {
    if (this.company) {
      if (!this.normalizedCompanyName || this.isModified('company')) {
        this.normalizedCompanyName = normalizeCompanyName(this.company);
      }
      if (this.businessRegistrationNumber) {
        this.businessRegistrationNumber = normalizeRegistrationNumber(this.businessRegistrationNumber);
      }
      if (this.taxIdentifier) {
        this.taxIdentifier = normalizeTaxIdentifier(this.taxIdentifier);
      }
      if (!this.companyVerificationStatus || this.companyVerificationStatus === 'unverified') {
        this.companyVerificationStatus = 'pending';
      }
    } else {
      this.normalizedCompanyName = undefined;
      if (!this.companyVerificationStatus) {
        this.companyVerificationStatus = 'unverified';
      }
    }
  } else {
    if (!this.companyVerificationStatus) {
      this.companyVerificationStatus = 'verified';
    }
  }

  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

UserSchema.methods.comparePassword = async function (p: string) {
  return bcrypt.compare(p, this.password);
};

export const User = mongoose.model<IUser>('User', UserSchema);
export default User;
