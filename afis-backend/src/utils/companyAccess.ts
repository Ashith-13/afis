import { Request } from 'express';
import mongoose from 'mongoose';

/**
 * Company-level access rules for the Industry portal.
 *
 * The company and role always come from the authenticated user's database record
 * (set by the auth middleware), never from request bodies, query strings or tokens.
 *
 *   owner  - everything, including granting admin rights and removing admins
 *   admin  - company profile, invite/remove members, commit any company booking
 *   member - view company bookings, create bookings, answer information requests,
 *            report discrepancies; commit (accept/decline/cancel/pay) only bookings
 *            they created
 */
export type CompanyRole = 'owner' | 'admin' | 'member';

const ALL: CompanyRole[] = ['owner', 'admin', 'member'];
const MANAGERS: CompanyRole[] = ['owner', 'admin'];

export const COMPANY_PERMISSIONS = {
  'company:view': ALL,
  'company:edit': MANAGERS,
  'members:view': ALL,
  'members:invite-member': MANAGERS,
  'members:invite-admin': ['owner'] as CompanyRole[],
  'members:change-role': ['owner'] as CompanyRole[],
  'members:remove-member': MANAGERS,
  'members:remove-admin': ['owner'] as CompanyRole[],
  'bookings:commit-any': MANAGERS,
} as const;
export type CompanyPermission = keyof typeof COMPANY_PERMISSIONS;

export function hasCompanyPermission(role: string | undefined, permission: CompanyPermission): boolean {
  return Boolean(role && (COMPANY_PERMISSIONS[permission] as readonly string[]).includes(role));
}

export function isStaff(req: Request): boolean {
  return req.user?.role === 'operator' || req.user?.role === 'admin';
}

interface BookingOwnership {
  userId?: unknown;
  companyId?: unknown;
  customerId?: string;
}

function idOf(value: unknown): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'object' && value !== null && '_id' in (value as any)) return String((value as any)._id);
  return String(value);
}

/**
 * Mongo filter limiting a customer to their company's bookings. Users without a company
 * (accounts not yet migrated) see only their own bookings. Staff are unrestricted.
 */
export function bookingScopeFilter(req: Request): Record<string, unknown> {
  if (isStaff(req)) return {};
  const companyId = req.user?.companyId;
  if (companyId && mongoose.Types.ObjectId.isValid(companyId)) {
    return { companyId: new mongoose.Types.ObjectId(companyId) };
  }
  return { userId: req.user?.id ?? null };
}

/** Same scope for aggregation pipelines, where ids are not cast automatically. */
export function bookingScopeMatch(req: Request): Record<string, unknown> {
  const filter = bookingScopeFilter(req);
  if (typeof filter.userId === 'string') {
    return mongoose.Types.ObjectId.isValid(filter.userId)
      ? { userId: new mongoose.Types.ObjectId(filter.userId) }
      : { userId: null };
  }
  return filter;
}

/** May this user see the booking? */
export function canViewBooking(req: Request, booking: BookingOwnership): boolean {
  if (isStaff(req)) return true;
  if (req.user?.role !== 'industry') return false;
  const bookingCompany = idOf(booking.companyId);
  if (bookingCompany) {
    return Boolean(req.user?.companyId) && bookingCompany === String(req.user?.companyId);
  }
  // Legacy bookings without a company: the creating user (or same customer account).
  return idOf(booking.userId) === req.user?.id ||
    Boolean(booking.customerId && req.user?.customerId && booking.customerId === req.user.customerId);
}

/**
 * May this user make a commercial commitment on the booking (accept/decline an offer,
 * cancel, pay)? Owners and admins may for any company booking; members only for
 * bookings they created.
 */
export function canCommitBooking(req: Request, booking: BookingOwnership): boolean {
  if (!canViewBooking(req, booking)) return false;
  if (!req.user?.companyRole) return true; // legacy single-user account
  if (hasCompanyPermission(req.user.companyRole, 'bookings:commit-any')) return true;
  return idOf(booking.userId) === req.user?.id;
}
