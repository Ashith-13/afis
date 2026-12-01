import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sensitiveLimiter } from '../middleware/sensitiveLimiter';
import {
  requireCompanyMember,
  getMyCompany,
  updateMyCompany,
  getMembers,
  createInvitation,
  getInvitations,
  cancelInvitation,
  getInvitationPreview,
  updateMemberRole,
  deleteMember,
  listPendingCompanies,
  decideCompany,
} from '../controllers/companyController';

const router = Router();

/**
 * @openapi
 * /api/company:
 *   get:
 *     tags: [Company]
 *     summary: The signed-in customer's company and their permissions
 *     security: [{ bearerAuth: [] }]
 *   put:
 *     tags: [Company]
 *     summary: Update company name / registration number / tax id (owner, admin). Returns verification to pending.
 *     security: [{ bearerAuth: [] }]
 * /api/company/members:
 *   get:
 *     tags: [Company]
 *     summary: Active members of the company
 *     security: [{ bearerAuth: [] }]
 * /api/company/members/{userId}/role:
 *   put:
 *     tags: [Company]
 *     summary: Change a member's role between admin and member (owner only)
 *     security: [{ bearerAuth: [] }]
 * /api/company/members/{userId}/remove:
 *   post:
 *     tags: [Company]
 *     summary: Remove a member (deactivates the account and revokes sessions). Owner removes admins; owner/admin remove members.
 *     security: [{ bearerAuth: [] }]
 * /api/company/invitations:
 *   get:
 *     tags: [Company]
 *     summary: Pending invitations (owner, admin)
 *     security: [{ bearerAuth: [] }]
 *   post:
 *     tags: [Company]
 *     summary: Invite a person by email as admin (owner only) or member (owner, admin)
 *     description: Response reports whether an email was actually delivered (the stub provider never delivers).
 *     security: [{ bearerAuth: [] }]
 * /api/company/invitations/{id}/revoke:
 *   post:
 *     tags: [Company]
 *     summary: Revoke a pending invitation (owner, admin)
 *     security: [{ bearerAuth: [] }]
 * /api/company/invitations/preview:
 *   get:
 *     tags: [Company]
 *     summary: Public, rate-limited lookup of an invitation token for the registration page
 * /api/company/admin/pending:
 *   get:
 *     tags: [Operations]
 *     summary: Companies awaiting verification (operators)
 *     security: [{ bearerAuth: [] }]
 * /api/company/admin/{id}/verify:
 *   post:
 *     tags: [Operations]
 *     summary: Verify a pending company (operators)
 *     security: [{ bearerAuth: [] }]
 * /api/company/admin/{id}/reject:
 *   post:
 *     tags: [Operations]
 *     summary: Reject a pending company with a reason (operators)
 *     security: [{ bearerAuth: [] }]
 */
router.get('/invitations/preview', sensitiveLimiter, getInvitationPreview);

router.get('/admin/pending', authenticate, requireOperator, listPendingCompanies);
router.post('/admin/:id/verify', authenticate, requireOperator, decideCompany('verified'));
router.post('/admin/:id/reject', authenticate, requireOperator, decideCompany('rejected'));

router.get('/', authenticate, requireCompanyMember, getMyCompany);
router.put('/', authenticate, requireCompanyMember, updateMyCompany);
router.get('/members', authenticate, requireCompanyMember, getMembers);
router.put('/members/:userId/role', authenticate, requireCompanyMember, updateMemberRole);
router.post('/members/:userId/remove', authenticate, requireCompanyMember, deleteMember);
router.get('/invitations', authenticate, requireCompanyMember, getInvitations);
router.post('/invitations', authenticate, requireCompanyMember, createInvitation);
router.post('/invitations/:id/revoke', authenticate, requireCompanyMember, cancelInvitation);

export default router;
