import crypto from 'crypto';
import mongoose from 'mongoose';
import Company, { ICompany } from '../models/Company';
import CompanyInvitation, { ICompanyInvitation } from '../models/CompanyInvitation';
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import AuditLog from '../models/AuditLog';
import { normalizeCompanyName } from '../utils/companyPolicy';
import { generateCustomerId } from '../utils/customerId';
import { hasCompanyPermission, CompanyRole } from '../utils/companyAccess';
import { revokeAllUserTokens } from './tokenRevocationService';
import emailService, { EmailDispatchResult } from './emailService';
import logger from '../utils/logger';
import env from '../config/env';

export class CompanyError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
  }
}

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Public projection of a company for its members. */
export function companyView(company: ICompany) {
  return {
    id: company._id,
    name: company.name,
    customerId: company.customerId,
    businessRegistrationNumber: company.businessRegistrationNumber,
    taxIdentifier: company.taxIdentifier,
    verificationStatus: company.verificationStatus,
    verifiedAt: company.verifiedAt,
    rejectionReason: company.rejectionReason,
    kind: company.kind,
  };
}

interface Actor {
  id: string;
  email?: string;
  role?: string;
  companyRole?: string;
  ip?: string;
}

async function audit(actor: Actor, action: string, resourceId: string, after: Record<string, unknown>, before?: Record<string, unknown>) {
  await AuditLog.create({
    correlationId: crypto.randomUUID(),
    action: action as any,
    resource: 'Company',
    resourceId,
    userId: actor.id,
    userEmail: actor.email,
    userRole: actor.role,
    ipAddress: actor.ip,
    before,
    after,
    retentionCategory: 'standard',
  });
}

/**
 * Creates the company for a new self-registration. Uniqueness is enforced by the
 * Company indexes (name, registration number, tax id), so concurrent registrations of
 * the same company cannot both succeed.
 */
export async function createRegistrationCompany(input: {
  name: string;
  businessRegistrationNumber?: string;
  taxIdentifier?: string;
}): Promise<ICompany> {
  const normalizedName = normalizeCompanyName(input.name);
  if (!normalizedName) throw new CompanyError('Company name is required.', 400);
  if (await Company.exists({ normalizedName })) {
    throw new CompanyError(
      `Company "${input.name.trim()}" is already registered in the AFIS network. Ask your company administrator to invite you.`,
      409
    );
  }
  if (input.businessRegistrationNumber && await Company.exists({ businessRegistrationNumber: input.businessRegistrationNumber })) {
    throw new CompanyError(`Business registration number "${input.businessRegistrationNumber}" is already registered.`, 409);
  }
  if (input.taxIdentifier && await Company.exists({ taxIdentifier: input.taxIdentifier })) {
    throw new CompanyError(`Tax identifier "${input.taxIdentifier}" is already registered.`, 409);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await Company.create({
        name: input.name.trim(),
        normalizedName,
        businessRegistrationNumber: input.businessRegistrationNumber,
        taxIdentifier: input.taxIdentifier,
        customerId: generateCustomerId(),
        verificationStatus: 'pending',
        kind: 'organisation',
        source: 'registration',
      });
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
      if (err?.keyPattern?.customerId && attempt < 2) continue;
      if (err?.keyPattern?.normalizedName) {
        throw new CompanyError(`Company "${input.name.trim()}" is already registered in the AFIS network. Ask your company administrator to invite you.`, 409);
      }
      if (err?.keyPattern?.businessRegistrationNumber) throw new CompanyError('Business registration number is already registered.', 409);
      if (err?.keyPattern?.taxIdentifier) throw new CompanyError('Tax identifier is already registered.', 409);
      throw err;
    }
  }
  throw new CompanyError('Could not allocate a customer account number. Please retry.', 503);
}

// ─── Invitations ────────────────────────────────────────────────────────────

export interface InvitationResult {
  invitation: { id: unknown; email: string; role: string; expiresAt: Date };
  emailDelivery: { provider: string; delivered: boolean; note: string };
}

/**
 * Invites someone to the actor's company. Owners may invite admins or members; admins
 * may invite members. A newer invitation for the same address replaces older pending ones.
 */
export async function inviteMember(actor: Actor & { companyId: string }, email: string, role: 'admin' | 'member'): Promise<InvitationResult> {
  if (!hasCompanyPermission(actor.companyRole, role === 'admin' ? 'members:invite-admin' : 'members:invite-member')) {
    throw new CompanyError(role === 'admin' ? 'Only the company owner can invite administrators.' : 'Only owners and administrators can invite members.', 403);
  }
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new CompanyError('A valid email address is required.', 400);

  const existingUser = await User.findOne({ email: normalizedEmail }).select('_id companyId');
  if (existingUser) {
    throw new CompanyError(
      String(existingUser.companyId) === actor.companyId
        ? 'This person is already a member of your company.'
        : 'This email address already has an AFIS account and cannot be invited.',
      409
    );
  }

  const company = await Company.findById(actor.companyId);
  if (!company) throw new CompanyError('Company not found.', 404);

  const now = new Date();
  await CompanyInvitation.updateMany(
    { companyId: company._id, email: normalizedEmail, acceptedAt: { $exists: false }, revokedAt: { $exists: false } },
    { $set: { revokedAt: now, revokedBy: new mongoose.Types.ObjectId(actor.id) } }
  );

  const rawToken = crypto.randomBytes(32).toString('hex');
  const invitation = await CompanyInvitation.create({
    companyId: company._id,
    email: normalizedEmail,
    role,
    tokenHash: hashOpaqueToken(rawToken),
    expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
    invitedBy: new mongoose.Types.ObjectId(actor.id),
  });

  await audit(actor, 'CREATE', String(company._id), { invitation: String(invitation._id), email: normalizedEmail, role });

  let delivery: EmailDispatchResult | null = null;
  let deliveryError: string | undefined;
  try {
    const link = `${env.FRONTEND_URL.replace(/\/$/, '')}/register?invite=${encodeURIComponent(rawToken)}`;
    delivery = await emailService.sendEmail({
      to: normalizedEmail,
      subject: `You are invited to join ${company.name} on AFIS`,
      text: `${company.name} has invited you to the AFIS Industry Portal as ${role}.\n\nCreate your account: ${link}\n\nThis invitation expires in 7 days.`,
      html: `<p>${company.name} has invited you to the AFIS Industry Portal as <strong>${role}</strong>.</p><p><a href="${link}">Create your account</a></p><p>This invitation expires in 7 days.</p>`,
      metadata: { kind: 'company-invitation', link },
    });
  } catch (err: any) {
    deliveryError = err?.message;
    logger.error('Company invitation email could not be dispatched', { invitationId: String(invitation._id), error: err?.message });
  }

  return {
    invitation: { id: invitation._id, email: normalizedEmail, role, expiresAt: invitation.expiresAt },
    emailDelivery: describeDelivery(delivery, deliveryError),
  };
}

/** Honest description of what happened to an email: the stub provider delivers nothing. */
export function describeDelivery(result: EmailDispatchResult | null, error?: string) {
  if (!result) return { provider: emailService.providerName(), delivered: false, note: `Email could not be sent: ${error || 'unknown error'}.` };
  if (result.provider === 'stub') {
    return { provider: 'stub', delivered: false, note: 'No email service is configured; the message was recorded in the development outbox only and was NOT delivered.' };
  }
  return { provider: result.provider, delivered: true, note: 'Email accepted by the mail provider.' };
}

export async function listInvitations(companyId: string) {
  return CompanyInvitation.find({
    companyId,
    acceptedAt: { $exists: false },
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: -1 }).lean();
}

export async function revokeInvitation(actor: Actor & { companyId: string }, invitationId: string) {
  if (!hasCompanyPermission(actor.companyRole, 'members:invite-member')) throw new CompanyError('Only owners and administrators can revoke invitations.', 403);
  if (!mongoose.Types.ObjectId.isValid(invitationId)) throw new CompanyError('Invitation not found.', 404);
  const updated = await CompanyInvitation.findOneAndUpdate(
    { _id: invitationId, companyId: actor.companyId, acceptedAt: { $exists: false }, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date(), revokedBy: new mongoose.Types.ObjectId(actor.id) } },
    { new: true }
  );
  if (!updated) throw new CompanyError('Invitation not found or no longer pending.', 404);
  await audit(actor, 'UPDATE', actor.companyId, { invitation: invitationId, revoked: true });
  return updated;
}

/** Validates a raw invitation token without consuming it (for the registration page). */
export async function previewInvitation(rawToken: string): Promise<{ invitation: ICompanyInvitation; company: ICompany } | null> {
  if (!/^[a-f0-9]{64}$/i.test(rawToken || '')) return null;
  const invitation = await CompanyInvitation.findOne({
    tokenHash: hashOpaqueToken(rawToken),
    acceptedAt: { $exists: false },
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  });
  if (!invitation) return null;
  const company = await Company.findById(invitation.companyId);
  return company ? { invitation, company } : null;
}

/**
 * Atomically consumes an invitation for the given email. Returns null when the token is
 * unknown, expired, revoked, already used, or addressed to someone else.
 */
export async function claimInvitation(rawToken: string, email: string): Promise<ICompanyInvitation | null> {
  if (!/^[a-f0-9]{64}$/i.test(rawToken || '')) return null;
  return CompanyInvitation.findOneAndUpdate(
    {
      tokenHash: hashOpaqueToken(rawToken),
      email: email.toLowerCase().trim(),
      acceptedAt: { $exists: false },
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    },
    { $set: { acceptedAt: new Date() } },
    { new: true }
  );
}

/** Undo a claim when account creation fails after the invitation was consumed. */
export async function releaseInvitation(invitationId: unknown): Promise<void> {
  await CompanyInvitation.updateOne({ _id: invitationId }, { $unset: { acceptedAt: 1, acceptedUserId: 1 } });
}

// ─── Members ────────────────────────────────────────────────────────────────

export async function listMembers(companyId: string) {
  return User.find({ companyId, membershipStatus: { $ne: 'removed' } })
    .select('name email companyRole isEmailVerified lastLoginAt createdAt')
    .sort({ createdAt: 1 })
    .lean();
}

async function loadMember(companyId: string, userId: string) {
  if (!mongoose.Types.ObjectId.isValid(userId)) throw new CompanyError('Member not found.', 404);
  const member = await User.findOne({ _id: userId, companyId, membershipStatus: { $ne: 'removed' } });
  if (!member) throw new CompanyError('Member not found.', 404);
  return member;
}

export async function changeMemberRole(actor: Actor & { companyId: string }, userId: string, role: 'admin' | 'member') {
  if (!hasCompanyPermission(actor.companyRole, 'members:change-role')) throw new CompanyError('Only the company owner can change roles.', 403);
  if (role !== 'admin' && role !== 'member') throw new CompanyError("role must be 'admin' or 'member'.", 400);
  if (userId === actor.id) throw new CompanyError('You cannot change your own role.', 400);
  const member = await loadMember(actor.companyId, userId);
  if (member.companyRole === 'owner') throw new CompanyError('The owner role cannot be changed here.', 400);
  const before = member.companyRole;
  await User.updateOne({ _id: member._id }, { $set: { companyRole: role } });
  await audit(actor, 'UPDATE', actor.companyId, { member: userId, companyRole: role }, { companyRole: before });
  return { id: member._id, companyRole: role };
}

/**
 * Removes a member: the account is deactivated and every session revoked. Bookings the
 * member created stay with the company. Admins may remove members; only the owner may
 * remove admins; nobody removes the owner or themselves here.
 */
export async function removeMember(actor: Actor & { companyId: string }, userId: string) {
  if (userId === actor.id) throw new CompanyError('You cannot remove yourself.', 400);
  const member = await loadMember(actor.companyId, userId);
  if (member.companyRole === 'owner') throw new CompanyError('The company owner cannot be removed.', 400);
  const permission = member.companyRole === 'admin' ? 'members:remove-admin' : 'members:remove-member';
  if (!hasCompanyPermission(actor.companyRole, permission)) {
    throw new CompanyError(member.companyRole === 'admin' ? 'Only the company owner can remove administrators.' : 'Only owners and administrators can remove members.', 403);
  }
  await User.updateOne({ _id: member._id }, { $set: { membershipStatus: 'removed', isActive: false } });
  await RefreshToken.updateMany({ userId: member._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await revokeAllUserTokens(String(member._id)).catch((err) => logger.warn('Access-token revocation after member removal failed', err));
  await audit(actor, 'UPDATE', actor.companyId, { member: userId, membershipStatus: 'removed' }, { companyRole: member.companyRole });
  return { id: member._id, membershipStatus: 'removed' as const };
}

export function roleOf(value: unknown): CompanyRole | undefined {
  return value === 'owner' || value === 'admin' || value === 'member' ? value : undefined;
}
