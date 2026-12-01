import { Router } from 'express';
import { body } from 'express-validator';
import {
  bookFreight,
  getMyRequests,
  trackFreight,
  getAllFreightRequests,
  approveFreight,
  rejectFreight,
  dispatchFreight,
  deliverFreight,
  deleteFreight,
  updateFreightStatusDirect,
  estimateFreightCost,
  lookupBookingRef,
  getWagonRequirement,
  getBookingSummary,
} from '../controllers/freightController';
import {
  requestInfo,
  respondInfo,
  makeOffer,
  acceptOffer,
  declineOffer,
  deferBooking,
  resumeBooking,
  cancelBooking,
  reportDiscrepancy,
  resolveDiscrepancy,
  requestOfferRevision,
  closeBooking,
  proposeDelay,
  acceptDelay,
  declineDelay,
  withdrawOffer,
} from '../controllers/bookingDecisionController';
import { authenticate } from '../middleware/auth';
import { requireOperator, requireAny, requireIndustry } from '../middleware/roleCheck';

const router = Router();

/**
 * @openapi
 * /api/freight:
 *   post:
 *     tags:
 *       - Freight Requests
 *     summary: Book a new freight request
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateFreightRequest'
 *     responses:
 *       201:
 *         description: Freight booking submitted
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
const bookingValidators = [
  body('commodityType').notEmpty().withMessage('commodityType is required'),
  body('sourceStation').notEmpty().withMessage('sourceStation is required'),
  body('destinationStation').notEmpty().withMessage('destinationStation is required'),
  body('quantity')
    .isInt({ min: 1, max: 100000 })
    .withMessage('Quantity must be a whole number between 1 and 100000 MT.'),
  body('preferredDate')
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('Preferred date must be in YYYY-MM-DD format.'),
  body('priority')
    .optional()
    .isIn(['Critical', 'High', 'Medium', 'Low'])
    .withMessage('Priority must be one of: Critical, High, Medium, Low'),
];

const estimateCostValidators = [
  body('commodityType').optional().isString().trim(),
  body('sourceStation').optional().isString().trim(),
  body('destinationStation').optional().isString().trim(),
  body('quantity')
    .notEmpty()
    .withMessage('quantity is required')
    .isFloat({ min: 0.001 })
    .withMessage('Quantity must be a positive number.'),
  body('unit')
    .optional()
    .isIn(['tonnes', 'kg', 'containers'])
    .withMessage('Unit must be one of: tonnes, kg, containers'),
  body('distanceKm')
    .optional()
    .isFloat({ min: 1, max: 10000 })
    .withMessage('distanceKm must be a positive number up to 10,000 km.'),
  body('allowDemoFallback')
    .optional()
    .isBoolean()
    .withMessage('allowDemoFallback must be a boolean value.'),
];

/**
 * @openapi
 * /api/freight/estimate-cost:
 *   post:
 *     tags:
 *       - Freight Requests
 *     summary: Estimate freight tariff and transport cost
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - quantity
 *             properties:
 *               commodityType:
 *                 type: string
 *               sourceStation:
 *                 type: string
 *               destinationStation:
 *                 type: string
 *               quantity:
 *                 type: number
 *               unit:
 *                 type: string
 *                 enum: [tonnes, kg, containers]
 *               distanceKm:
 *                 type: number
 *     responses:
 *       200:
 *         description: Tariff estimate calculated
 *       400:
 *         description: Validation failed
 *       401:
 *         description: Unauthorized
 */
router.post('/estimate-cost', authenticate, requireAny, estimateCostValidators, estimateFreightCost);

router.post('/book', authenticate, requireAny, bookingValidators, bookFreight);
router.post('/', authenticate, requireAny, bookingValidators, bookFreight);

/**
 * @openapi
 * /api/freight/my-requests:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Get current user's freight requests
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Freight requests retrieved
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
router.get('/my-requests', authenticate, requireAny, getMyRequests);

/**
 * @openapi
 * /api/freight/track/{id}:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Track a specific freight request
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Freight request details
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Not found
 *       500:
 *         description: Internal server error
 */
router.get('/track/:id', authenticate, requireAny, trackFreight);

/**
 * @openapi
 * /api/freight/all:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Get all freight requests (Operator/Admin)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *       - $ref: '#/components/parameters/status'
 *     responses:
 *       200:
 *         description: All freight requests
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       500:
 *         description: Internal server error
 */
router.get('/all', authenticate, requireOperator, getAllFreightRequests);

/**
 * @openapi
 * /api/freight/approve/{id}:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Approve a freight request
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ApproveFreightRequest'
 *     responses:
 *       200:
 *         description: Approved
 *       400:
 *         description: Invalid status
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Not found
 *       500:
 *         description: Internal server error
 */
router.put('/approve/:id', authenticate, requireOperator, approveFreight);

/**
 * @openapi
 * /api/freight/reject/{id}:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Reject a freight request
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RejectFreightRequest'
 *     responses:
 *       200:
 *         description: Rejected
 *       400:
 *         description: Invalid status
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Not found
 *       500:
 *         description: Internal server error
 */
router.put('/reject/:id', authenticate, requireOperator, rejectFreight);

/**
 * @openapi
 * /api/freight/dispatch/{id}:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Dispatch an approved freight request
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Dispatched
 *       400:
 *         description: Invalid status transition or missing rolling stock
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Not found
 *       500:
 *         description: Internal server error
 */
router.put('/dispatch/:id', authenticate, requireOperator, dispatchFreight);
router.put('/:id/dispatch', authenticate, requireOperator, dispatchFreight);

/**
 * @openapi
 * /api/freight/deliver/{id}:
 *   put:
 *     tags:
 *       - Freight Requests
 *     summary: Deliver a freight request
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Delivered
 *       400:
 *         description: Invalid status transition
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Not found
 *       500:
 *         description: Internal server error
 */
router.put('/deliver/:id', authenticate, requireOperator, deliverFreight);
router.put('/:id/deliver', authenticate, requireOperator, deliverFreight);

/**
 * @openapi
 * /api/freight/ref/{bookingRef}:
 *   get:
 *     tags:
 *       - Freight Requests
 *     summary: Look up a booking by its customer-facing reference (AFIS-YYMMDD-XXXXXXC)
 *     description: The reference check character is validated before any lookup. Industry users only see their own bookings.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: Booking found }
 *       400: { description: Malformed reference or failed check character }
 *       403: { description: Not the owner }
 *       404: { description: Not found }
 */
router.get('/ref/:bookingRef', authenticate, requireAny, lookupBookingRef);

/**
 * @openapi
 * /api/freight/wagon-requirement:
 *   get:
 *     tags: [Freight Requests]
 *     summary: Estimate wagons needed for a commodity and quantity
 *     description: Payload per wagon comes from fleet records (median recorded capacity), falling back to a labelled reference table. "availableNow" is a count of wagons recorded as available, not a forecast.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: commodity, in: query, required: true, schema: { type: string } }
 *       - { name: quantity, in: query, required: true, schema: { type: number } }
 *       - { name: unit, in: query, schema: { type: string, enum: [tonnes, kg, containers] } }
 */
router.get('/wagon-requirement', authenticate, requireAny, getWagonRequirement);

/**
 * @openapi
 * /api/freight/summary:
 *   get:
 *     tags: [Freight Requests]
 *     summary: Dashboard figures for the caller's company, aggregated over all its bookings
 *     description: Includes a definition for each figure. On-time delivery counts only deliveries with both a required date and a recorded delivery time; `rate` is null when none exist.
 *     security: [{ bearerAuth: [] }]
 */
router.get('/summary', authenticate, requireIndustry, getBookingSummary);

/**
 * @openapi
 * /api/freight/{id}/request-info:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator requests more information from the customer (pending -> info-requested)
 *     description: Body `{ reason }` (required, 5-1000 chars). Supports `Idempotency-Key` header replay.
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/offer:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator issues a revised or partial offer (pending -> offered)
 *     description: Body `{ reason, offeredQuantity?, offeredDispatchDate? (YYYY-MM-DD), offeredEstimatedDelivery? }`. Must change quantity and/or date; quantity cannot exceed the request.
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/defer:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator defers review to a later date (pending -> deferred)
 *     description: Body `{ reason, deferUntil (YYYY-MM-DD) }`.
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/resume:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator returns a deferred booking to review (deferred -> pending)
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/respond-info:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer answers an information request (info-requested -> pending)
 *     description: Body `{ response }` (required).
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/offer/accept:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer accepts the offer (offered -> approved on the offered terms)
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/offer/decline:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer declines the offer (offered -> cancelled)
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/cancel:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer cancels a booking that is not yet approved (-> cancelled)
 *     description: Body `{ reason }` (required).
 *     security: [{ bearerAuth: [] }]
 */
router.put('/:id/request-info', authenticate, requireOperator, requestInfo);
router.put('/:id/offer', authenticate, requireOperator, makeOffer);
router.put('/:id/defer', authenticate, requireOperator, deferBooking);
router.put('/:id/resume', authenticate, requireOperator, resumeBooking);
router.put('/:id/respond-info', authenticate, requireIndustry, respondInfo);
router.put('/:id/offer/accept', authenticate, requireIndustry, acceptOffer);
router.put('/:id/offer/decline', authenticate, requireIndustry, declineOffer);
router.put('/:id/cancel', authenticate, requireIndustry, cancelBooking);

/**
 * @openapi
 * /api/freight/{id}/offer/request-revision:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer asks for a revised offer (offered -> pending); body `{ reason }`
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/close:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator reconciles and closes a delivered booking (delivered -> closed); refused while discrepancies are open
 *     security: [{ bearerAuth: [] }]
 */
router.put('/:id/offer/request-revision', authenticate, requireIndustry, requestOfferRevision);
router.put('/:id/close', authenticate, requireOperator, closeBooking);

/**
 * @openapi
 * /api/freight/{id}/propose-delay:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator proposes delayed fulfilment needing customer consent (pending|deferred|awaiting-resources -> offered)
 *     description: "Body `{ reason, proposedDispatchDate? (YYYY-MM-DD; default = planning assessment's earliest complete rake), revisedDeliveryEarliest?, revisedDeliveryLatest?, conditions? }`. Freezes the planning evidence into a versioned offer; notifies the company and emails it after commit, recording the provider's real result."
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/delay/accept:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer explicitly agrees to wait (offered -> awaiting-resources); body `{ offerVersion }`
 *     description: Consent only; the operator still approves once resources are ready. Stale, expired or superseded offers are refused (409).
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/delay/decline:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Customer declines waiting (offered -> pending, back to operator review); body `{ offerVersion, reason? }`
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/offer/withdraw:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator withdraws an open offer (offered -> pending); body `{ reason }`
 *     security: [{ bearerAuth: [] }]
 */
router.put('/:id/propose-delay', authenticate, requireOperator, proposeDelay);
router.put('/:id/delay/accept', authenticate, requireIndustry, acceptDelay);
router.put('/:id/delay/decline', authenticate, requireIndustry, declineDelay);
router.put('/:id/offer/withdraw', authenticate, requireOperator, withdrawOffer);

/**
 * @openapi
 * /api/freight/{id}/discrepancies:
 *   post:
 *     tags: [Booking Decisions]
 *     summary: Customer reports a delivery discrepancy
 *     description: "Body `{ type (shortage|damage|delay|documentation|other), description, claimedQuantityTonnes? }`. Delay may be reported in transit; other types need a recorded delivery. Supports `Idempotency-Key`."
 *     security: [{ bearerAuth: [] }]
 * /api/freight/{id}/discrepancies/{discrepancyId}/resolve:
 *   put:
 *     tags: [Booking Decisions]
 *     summary: Operator closes a discrepancy report
 *     description: "Body `{ outcome (resolved|rejected), resolution }`."
 *     security: [{ bearerAuth: [] }]
 */
router.post('/:id/discrepancies', authenticate, requireIndustry, reportDiscrepancy);
router.put('/:id/discrepancies/:discrepancyId/resolve', authenticate, requireOperator, resolveDiscrepancy);

/**
 * Guard: Direct status mutations via generic PUT/PATCH are prohibited.
 * State changes must follow lifecycle endpoints (/approve, /reject, /dispatch, /deliver).
 */
router.put('/:id', authenticate, requireOperator, updateFreightStatusDirect);
router.patch('/:id', authenticate, requireOperator, updateFreightStatusDirect);

/**
 * Guard: Deletion of freight consignment bookings is prohibited to preserve regulatory audit trails.
 */
router.delete('/:id', authenticate, deleteFreight);
router.delete('/', authenticate, deleteFreight);

export default router;