import mongoose, { Document, Schema } from 'mongoose';

export type CompanyMemberRole = 'owner' | 'admin' | 'member';

/**
 * Invitation for a person to join a company. Only the SHA-256 hash of the token is
 * stored; the raw token exists only in the invitation link. Single use: acceptedAt is
 * set atomically when the invitee registers.
 */
export interface ICompanyInvitation extends Document {
  companyId: mongoose.Types.ObjectId;
  email: string;
  role: Exclude<CompanyMemberRole, 'owner'>;
  tokenHash: string;
  expiresAt: Date;
  invitedBy: mongoose.Types.ObjectId;
  acceptedAt?: Date;
  acceptedUserId?: mongoose.Types.ObjectId;
  revokedAt?: Date;
  revokedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
}

const CompanyInvitationSchema = new Schema<ICompanyInvitation>({
  companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ['admin', 'member'], required: true },
  tokenHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  acceptedAt: Date,
  acceptedUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  revokedAt: Date,
  revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: { createdAt: true, updatedAt: false } });

CompanyInvitationSchema.index({ tokenHash: 1 }, { unique: true });
CompanyInvitationSchema.index({ companyId: 1, email: 1, createdAt: -1 });

export const CompanyInvitation = mongoose.model<ICompanyInvitation>('CompanyInvitation', CompanyInvitationSchema);
export default CompanyInvitation;
