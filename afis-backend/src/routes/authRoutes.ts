import { Router } from 'express';
import { body } from 'express-validator';
import {
  register,
  login,
  refreshToken,
  logout,
  logoutAll,
  getMe,
  verifyEmail,
  resendVerification,
  getCompanyProfile,
  updateCompanyProfile,
  getPendingCompanyVerifications,
  verifyCompany,
  rejectCompany,
  forgotPassword,
  resetPassword,
} from '../controllers/authController';
import { authenticate, optionalAuth } from '../middleware/auth';
import { requireOperator } from '../middleware/roleCheck';
import { sensitiveLimiter } from '../middleware/sensitiveLimiter';

const router = Router();

/**
 * @openapi
 * /api/auth/register:
 *   post:
 *     tags:
 *       - Authentication
 *     summary: Register a new user
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RegisterRequest'
 *     responses:
 *       201:
 *         description: Registration successful
 *       400:
 *         description: Validation failed
 *       500:
 *         description: Internal server error
 */
router.post(
  '/register',
  [
    body('email').isEmail().withMessage('Valid business email is required').normalizeEmail(),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body().custom((value) => {
      const nameVal = value.contactName || value.name;
      if (!nameVal || typeof nameVal !== 'string' || nameVal.trim().length < 2) {
        throw new Error('Contact person name must be at least 2 characters');
      }
      return true;
    }),
  ],
  register
);

/**
 * @openapi
 * /api/auth/login:
 *   post:
 *     tags:
 *       - Authentication
 *     summary: User login
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LoginRequest'
 *     responses:
 *       200:
 *         description: Login successful
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Invalid credentials
 *       500:
 *         description: Internal server error
 */
router.post(
  '/login',
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  login
);

/**
 * @openapi
 * /api/auth/refresh:
 *   post:
 *     tags:
 *       - Authentication
 *     summary: Refresh access token
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RefreshTokenRequest'
 *     responses:
 *       200:
 *         description: Token refreshed
 *       401:
 *         description: Invalid refresh token
 *       500:
 *         description: Internal server error
 */
router.post(
  '/refresh',
  [body('refreshToken').optional().isString()],
  refreshToken
);

/**
 * @openapi
 * /api/auth/logout:
 *   post:
 *     tags:
 *       - Authentication
 *     summary: User logout
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Logout successful
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.post('/logout', optionalAuth, logout);
router.post('/logout-all', authenticate, logoutAll);

/**
 * @openapi
 * /api/auth/me:
 *   get:
 *     tags:
 *       - Authentication
 *     summary: Get current user profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: User profile retrieved
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: User not found
 *       500:
 *         description: Internal server error
 */
router.get('/me', authenticate, getMe);

/**
 * @openapi
 * /api/auth/verify-email:
 *   get:
 *     tags:
 *       - Authentication
 *     summary: Verify email address with cryptographic token
 *     parameters:
 *       - in: query
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       302:
 *         description: Redirect to login with verified status
 *       400:
 *         description: Invalid or expired token
 *   post:
 *     tags:
 *       - Authentication
 *     summary: Verify email address with cryptographic token via JSON body
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token:
 *                 type: string
 *     responses:
 *       200:
 *         description: Email verified successfully
 *       400:
 *         description: Invalid or expired token
 */
router.get('/verify-email', verifyEmail);
router.post('/verify-email', verifyEmail);

/**
 * @openapi
 * /api/auth/resend-verification:
 *   post:
 *     tags:
 *       - Authentication
 *     summary: Resend verification email
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       200:
 *         description: Verification link dispatched if eligible
 */
router.post(
  '/resend-verification',
  [body('email').isEmail().withMessage('Valid email is required').normalizeEmail()],
  resendVerification
);

/**
 * @openapi
 * /api/auth/forgot-password:
 *   post:
 *     tags: [Authentication]
 *     summary: Request a password reset link
 *     description: Same response whether or not the account exists. Reports whether email delivery is configured (it is not, with the stub provider). Rate-limited per IP and throttled per account (1/min).
 * /api/auth/reset-password:
 *   post:
 *     tags: [Authentication]
 *     summary: Set a new password with a single-use, 30-minute reset token
 *     description: Body `{ token, password }` (8-128 chars, must differ from the current one). Revokes every existing session.
 */
router.post(
  '/forgot-password',
  sensitiveLimiter,
  [body('email').isEmail().normalizeEmail()],
  forgotPassword
);
router.post('/reset-password', sensitiveLimiter, resetPassword);

/**
 * @openapi
 * /api/auth/company/profile:
 *   get:
 *     tags:
 *       - Authentication
 *     summary: Get company verification profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Company profile retrieved
 *       401:
 *         description: Unauthorized
 *   put:
 *     tags:
 *       - Authentication
 *     summary: Update company profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Company profile updated and submitted for review
 *       400:
 *         description: Validation failed
 *       409:
 *         description: Duplicate company name or registration number
 */
router.get('/company/profile', authenticate, getCompanyProfile);
router.put(
  '/company/profile',
  authenticate,
  [
    body('companyName').optional().isString().trim().isLength({ min: 2 }),
    body('company').optional().isString().trim().isLength({ min: 2 }),
    body('businessRegistrationNumber').optional().isString().trim(),
    body('cin').optional().isString().trim(),
    body('taxIdentifier').optional().isString().trim(),
    body('gstin').optional().isString().trim(),
    body('pan').optional().isString().trim(),
  ],
  updateCompanyProfile
);

/**
 * @openapi
 * /api/auth/company/pending:
 *   get:
 *     tags:
 *       - Operations
 *     summary: List pending company verifications
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Pending verifications retrieved
 *       403:
 *         description: Forbidden - Operator access required
 */
router.get('/company/pending', authenticate, requireOperator, getPendingCompanyVerifications);

/**
 * @openapi
 * /api/auth/company/{id}/verify:
 *   post:
 *     tags:
 *       - Operations
 *     summary: Approve company verification
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Company verified
 *       400:
 *         description: Invalid state transition
 *       403:
 *         description: Forbidden
 *       404:
 *         description: User not found
 */
router.post('/company/:id/verify', authenticate, requireOperator, verifyCompany);

/**
 * @openapi
 * /api/auth/company/{id}/reject:
 *   post:
 *     tags:
 *       - Operations
 *     summary: Reject company verification with mandatory reason
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Company verification rejected
 *       400:
 *         description: Missing or invalid rejection reason
 *       403:
 *         description: Forbidden
 *       404:
 *         description: User not found
 */
router.post(
  '/company/:id/reject',
  authenticate,
  requireOperator,
  [
    body('rejectionReason')
      .optional()
      .isString()
      .trim()
      .isLength({ min: 5 })
      .withMessage('Rejection reason must be at least 5 characters'),
  ],
  rejectCompany
);

export default router;