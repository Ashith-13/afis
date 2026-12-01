import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import crypto from 'crypto';
import Company from '../models/Company';
import AuditLog from '../models/AuditLog';
import { sendSuccess, sendError } from '../utils/apiResponse';
import { hasCompanyPermission } from '../utils/companyAccess';
import {
  normalizeCompanyName,
  normalizeRegistrationNumber,
  normalizeTaxIdentifier,
  canTransitionCompanyStatus,
  validateCompanyRejectionNotes,
} from '../utils/companyPolicy';
import {
  CompanyError,
  companyView,
  inviteMember,
  listInvitations,
  revokeInvitation,
  previewInvitation,
  listMembers,
  changeMemberRole,
  removeMember,
} from '../services/companyService';

function actorOf(req: Request) {
  return {
    id: String(req.user?.id),
    email: req.user?.email,
    role: req.user?.role,
    companyRole: req.user?.companyRole,
    companyId: String(req.user?.companyId),
    ip: req.ip,
  };
}

function handle(res: Response, next: NextFunction, err: any) {
  if (err instanceof CompanyError) {
    sendError(res, err.message, err.statusCode);
    return;
  }
  next(err);
}

/** Customer must belong to a company; company and role come from the auth middleware (database). */
export function requireCompanyMember(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'industry' || !req.user?.companyId) {
    sendError(res, 'This action requires membership of a customer company.', 403);
    return;
  }
  next();
}

/** GET /api/company */
export const getMyCompany = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const company = await Company.findById(req.user!.companyId);
    if (!company) { sendError(res, 'Company not found', 404); return; }
    const role = req.user!.companyRole;
    sendSuccess(res, {
      company: companyView(company),
      membership: {
        role,
        canEditCompany: hasCompanyPermission(role, 'company:edit'),
        canInviteMembers: hasCompanyPermission(role, 'members:invite-member'),
        canInviteAdmins: hasCompanyPermission(role, 'members:invite-admin'),
        canChangeRoles: hasCompanyPermission(role, 'members:change-role'),
        canCommitAnyBooking: hasCompanyPermission(role, 'bookings:commit-any'),
      },
    });
  } catch (e) { next(e); }
};

/**
 * PUT /api/company — owners and admins update name / identifiers. Any material change
 * returns the company to 'pending' verification.
 */
export const updateMyCompany = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!hasCompanyPermission(req.user!.companyRole, 'company:edit')) {
      sendError(res, 'Only owners and administrators can edit the company profile.', 403);
      return;
    }
    const company = await Company.findById(req.user!.companyId);
    if (!company) { sendError(res, 'Company not found', 404); return; }
    const before = companyView(company);
    const { name, businessRegistrationNumber, taxIdentifier } = req.body || {};

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length < 2) { sendError(res, 'Company name must be at least 2 characters.', 400); return; }
      const normalized = normalizeCompanyName(name);
      if (await Company.exists({ _id: { $ne: company._id }, normalizedName: normalized })) {
        sendError(res, `Company "${name.trim()}" is already registered by another organisation.`, 409);
        return;
      }
      company.name = name.trim();
      company.normalizedName = normalized;
      company.kind = 'organisation';
    }
    if (businessRegistrationNumber !== undefined) {
      const brn = businessRegistrationNumber ? normalizeRegistrationNumber(String(businessRegistrationNumber)) : undefined;
      if (brn && await Company.exists({ _id: { $ne: company._id }, businessRegistrationNumber: brn })) {
        sendError(res, 'Business registration number is already registered.', 409);
        return;
      }
      company.businessRegistrationNumber = brn;
    }
    if (taxIdentifier !== undefined) {
      const tax = taxIdentifier ? normalizeTaxIdentifier(String(taxIdentifier)) : undefined;
      if (tax && await Company.exists({ _id: { $ne: company._id }, taxIdentifier: tax })) {
        sendError(res, 'Tax identifier is already registered.', 409);
        return;
      }
      company.taxIdentifier = tax;
    }

    const changed =
      before.name !== company.name ||
      before.businessRegistrationNumber !== company.businessRegistrationNumber ||
      before.taxIdentifier !== company.taxIdentifier;
    if (!changed) {
      sendSuccess(res, { company: before }, 'No changes to save.');
      return;
    }

    company.verificationStatus = 'pending';
    company.verifiedAt = undefined;
    company.verifiedBy = undefined;
    company.rejectionReason = undefined;
    try {
      await company.save();
    } catch (err: any) {
      if (err?.code === 11000) { sendError(res, 'Company name or identifier is already registered.', 409); return; }
      throw err;
    }
    await AuditLog.create({
      correlationId: crypto.randomUUID(),
      action: 'UPDATE',
      resource: 'Company',
      resourceId: String(company._id),
      userId: req.user!.id,
      userEmail: req.user!.email,
      userRole: req.user!.role,
      ipAddress: req.ip,
      before,
      after: companyView(company),
      retentionCategory: 'standard',
    });
    sendSuccess(res, { company: companyView(company) }, 'Company profile updated and submitted for verification.');
  } catch (e) { next(e); }
};

export const getMembers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, { members: await listMembers(req.user!.companyId!) });
  } catch (e) { next(e); }
};

export const createInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'member' ? 'member' : null;
    if (!role) { sendError(res, "role must be 'admin' or 'member'.", 400); return; }
    const result = await inviteMember(actorOf(req), req.body?.email, role);
    sendSuccess(res, result, result.emailDelivery.delivered ? 'Invitation sent.' : 'Invitation created, but no email was delivered.', 201);
  } catch (e) { handle(res, next, e); }
};

export const getInvitations = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!hasCompanyPermission(req.user!.companyRole, 'members:invite-member')) {
      sendError(res, 'Only owners and administrators can view invitations.', 403);
      return;
    }
    sendSuccess(res, { invitations: await listInvitations(req.user!.companyId!) });
  } catch (e) { next(e); }
};

export const cancelInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await revokeInvitation(actorOf(req), req.params.id);
    sendSuccess(res, { revoked: true }, 'Invitation revoked.');
  } catch (e) { handle(res, next, e); }
};

/** GET /api/company/invitations/preview?token= — public; reveals only what the invitee needs. */
export const getInvitationPreview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const found = await previewInvitation(String(req.query.token || ''));
    if (!found) { sendError(res, 'This invitation is invalid, expired or already used.', 404); return; }
    sendSuccess(res, {
      companyName: found.company.name,
      email: found.invitation.email,
      role: found.invitation.role,
      expiresAt: found.invitation.expiresAt,
    });
  } catch (e) { next(e); }
};

export const updateMemberRole = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, await changeMemberRole(actorOf(req), req.params.userId, req.body?.role), 'Role updated.');
  } catch (e) { handle(res, next, e); }
};

export const deleteMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, await removeMember(actorOf(req), req.params.userId), 'Member removed and signed out.');
  } catch (e) { handle(res, next, e); }
};

// ─── Operator verification of company records ──────────────────────────────

export const listPendingCompanies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const companies = await Company.find({ verificationStatus: 'pending' }).sort({ updatedAt: -1 }).limit(100).lean();
    sendSuccess(res, { companies });
  } catch (e) { next(e); }
};

export const decideCompany = (decision: 'verified' | 'rejected') =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) { sendError(res, 'Company not found', 404); return; }
      let reason: string | undefined;
      if (decision === 'rejected') {
        const check = validateCompanyRejectionNotes(req.body?.rejectionReason || req.body?.reason);
        if (!check.valid) { sendError(res, check.error || 'A detailed rejection reason is required.', 400); return; }
        reason = check.reason;
      }
      const company = await Company.findById(req.params.id);
      if (!company) { sendError(res, 'Company not found', 404); return; }
      if (!canTransitionCompanyStatus(company.verificationStatus, decision)) {
        sendError(res, `Cannot change a company from "${company.verificationStatus}" to "${decision}".`, 400);
        return;
      }
      const before = company.verificationStatus;
      company.verificationStatus = decision;
      company.verifiedBy = new mongoose.Types.ObjectId(req.user!.id);
      company.verifiedAt = decision === 'verified' ? new Date() : undefined;
      company.rejectionReason = reason;
      if (req.body?.notes) company.verificationNotes = String(req.body.notes).trim().slice(0, 2000);
      await company.save();
      await AuditLog.create({
        correlationId: crypto.randomUUID(),
        action: decision === 'verified' ? 'APPROVE' : 'REJECT',
        resource: 'Company',
        resourceId: String(company._id),
        userId: req.user!.id,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        ipAddress: req.ip,
        before: { verificationStatus: before },
        after: { verificationStatus: decision, rejectionReason: reason },
        retentionCategory: 'standard',
      });
      sendSuccess(res, { company: companyView(company) }, `Company ${decision}.`);
    } catch (e) { next(e); }
  };
