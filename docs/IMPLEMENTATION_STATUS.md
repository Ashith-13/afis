# AFIS — Implementation Status Checklist

Last updated: 2026-10-26 afternoon, after the railway network integration (one distance source for planning and OR-Tools, provenance corrections; see "Railway network from OpenStreetMap"). Earlier the same day: the Wagon Allocation page (Image 1 functionality, Image 2 dark style). Before that (24 Oct): the visual decision workspace and the fix for unknown durations treated as zero. Before that: the two-screen railway operator workflow (approve / await with consent / reject). The earlier entries cover the baseline/SMTP verification round and the first Phase 4 (planning) increments.
Tracks the "Full Real-World End-to-End Implementation" instruction (8 phases). The later
industrial-portal instruction is tracked in its own section below.

Status vocabulary:

- **Implemented & tested** — code exists and automated tests exercise it (named).
- **Partial** — part of the requirement exists; the gap is stated.
- **Not started**
- **Simulated / manual** — works only on operator-entered or seeded data, labelled as such.
- **Blocked (external)** — needs an outside party's authorisation, data or credentials.

Nothing here is **live-integrated** with Indian Railways systems.

---

## Current verified results (Windows, local stack)

| Suite | Result |
|---|---|
| Backend (Jest, full run after the network integration, 26 Oct 12:37–12:45) | **1079 passed, 0 failed, 6 skipped** of 1085; 75 suites passed, 1 skipped (real-Redis suite; `redis-server` not installed here). Earlier the same day: 1071 passed, 0 failed of 1077 |
| ML service (`pytest`, after the network integration) | **77/77** |
| Frontend unit and component (vitest, after the network integration) | **26/26** |
| Browser end-to-end after the network integration (`playwright.e2e.config.ts`, API :5012 / UI :8082) | **7/7** in 2.9 min (26 Oct 12:45–12:48). The 18 "Failed to fetch route … 404" console lines come from the industry Tracking page and also appear in the 24 Oct runs |
| Visual regression after the network integration (`playwright.win32.config.ts`, `afis_local`) | **12/13**. All industry screens and 9 of 10 operations screens pass, including the three pages with corrected help text. **`operations-dashboard` fails** (2,217 → 2,236 px tall, 4% of pixels): its "High Activity at Varanasi" card counts bookings created in the last 30 days of *real time*, and one booking left that window between 11:05 (when it passed) and 12:40 (6 → 5 bookings, priority High → Medium). Not caused by code or data changes (`afis_local` counts unchanged). **Baseline kept**; refreshing it, or making that card deterministic, is a decision for the owner |
| Backend typecheck (`tsc --noEmit`) | clean (re-run after the network integration) |
| Real-transaction workflow suite (`bookingWorkflow.test.ts`, replica set) | 18/18 |
| Operator queue / decision context (`operationsQueue.test.ts` real DB + unit) | 17/17 (with migration suite) |
| ML service (`pytest`, Python 3.14, `afis-ml/.venv-win`) | **75/75**, re-run after the operator workflow (no ML code changed in that round) |
| Real OR-Tools run, throwaway copy of local data (`afis_verify`, dropped afterwards) | OPTIMAL, 81 moves, 72,242 empty km vs 97,746 greedy; the run was then **applied** by the backend (81 wagons assigned, 8 bookings approved). See Phase 4 |
| Frontend unit and component (vitest + Testing Library) | **25/25** (9 allocation + 15 analysis visuals + 1 existing) |
| Frontend typecheck (`tsc -p tsconfig.app.json`) | 0 errors in app code. The 17 reported errors are all in stray backend copies under `afis-frontend/src/{config,models,utils}` and `useWebSocket.ts`, unchanged from before |
| Frontend lint (changed files) | no new findings: `any` counts per changed page are equal to or lower than the pre-implementation checkpoint |
| Browser end-to-end, **isolated stack** (`playwright.e2e.config.ts`: `afis_e2e` DB, here on API :5012 / UI :8082 because :5002 is taken) | **7/7** in 3.3 min (26 Oct 11:15–11:19): `wagon-allocation.spec.ts` (1, full allocation workflow with a real OR-Tools run) + `operator-workflow.spec.ts` (3) + `booking-workflow.spec.ts` (2) + `company-portal.spec.ts` (1) |
| Visual regression vs Windows baseline (`afis_local`, :5001/:8080 with `ENABLE_SCHEDULED_JOBS=false`; screenshot spec only) | **13/13**, each screen run on its own (26 Oct 11:01–11:05). No baseline changed: the new sidebar item and two days of rolling-window data drift are within tolerance (pixel analysis in "Wagon Allocation page") |

Baseline before any change, same machine: 874 passed / 42 failed.

---

## Phase 1 — Verify existing implementation: **complete**

| Item | Result |
|---|---|
| Working tree vs slice-1 checkpoint | identical (0 files changed) |
| Workflow spec document | `Downloads/AFIS- An AI-Driven Framework…_IEEE_Format.docx` is the team's MILP stress-testing paper. It defines the allocation model, not a portal workflow, so the instruction text is the workflow spec |
| 42 pre-existing failing tests | **All root-caused and fixed or properly gated** (below) |

Root causes of the 42 failures:

1. **26 — expired grace date.** Test users had no `isEmailVerified`, so the auth policy treats them as "legacy". The legacy grace window ended on 2026-05-19 (`LEGACY_VERIFICATION_CUTOFF_TIMESTAMP`). Fixed the fixtures (`isEmailVerified: true` where a verified user is intended). The security policy is unchanged.
2. **2 — stale expectations (auditSecurity).** Registration no longer issues sessions before email verification, so there is no cookie to clear. Login fixture user was unverified.
3. **2 — mlIntegration.** Tests targeted the old manual-transaction API. The controller now uses `withTransaction()`. The tests were updated, and the behaviour they protect is unchanged.
4. **12 — real-Redis suite.** Needs a `redis-server` binary. It is now **skipped with the reason in its title** when absent. CI installs Redis and sets `REQUIRE_REAL_REDIS=1`, so it cannot be silently skipped there (CI change not yet run).

---

## Phase 2 — Industrial user workflow: **implemented** (live payments, official documents and live tracking blocked externally)

| Requirement | Status | Evidence |
|---|---|---|
| Registration, login, email verification, lockout, refresh rotation | Implemented & tested (pre-existing) | security / auth suites |
| Company profiles | Implemented & tested | `Company` model is authoritative (name, CIN, tax id, verification). See "Industrial portal gaps" below |
| **Authorised users within a company** | Implemented & tested | owner/admin/member, invitations, role changes, removal. See below |
| Freight request: commodity, quantity (t), origin, destination, dispatch date, urgency | Implemented & tested | pre-existing + `bookingWorkflow.test.ts` |
| **Required delivery date** (mandatory for new bookings, after dispatch, ≤120 days) | Implemented & tested | `utils/bookingRequirements.ts` + tests; API, form, e2e |
| **Handling requirements and special instructions** | Implemented & tested | fixed vocabulary of 8; ≤500-char instructions |
| **Wagon requirement computed for the customer** | Implemented & tested | `services/wagonRequirementService.ts`. Payload from median recorded fleet capacity, falling back to a *labelled* reference table. "Available now" is a record count, not a forecast. Snapshot stored on booking; `GET /api/freight/wagon-requirement` |
| Booking ID creation and history | Implemented & tested | `AFIS-YYMMDD-XXXXXXC`; history table now shows it |
| **Action-required notifications** | Implemented & tested | `models/Notification.ts`, `services/bookingNotificationService.ts`, `GET/PUT /api/notifications…`. Written in the decision's transaction; unique dedupe key (retries never duplicate). Answering clears the other side's open items. Audience-isolated. Sidebar badge |
| Offers, partial offers, info requests, accept/decline, cancel | Implemented & tested | slice 1 |
| Shipment tracking | Partial | status / events / route map. **No live movement data** (blocked, Phase 6) |
| **Delivery records** | Implemented & tested | `deliveryRecord` on delivery (time, place, delivered tonnes, notes), marked *operator-entered* |
| **Discrepancy reporting and resolution** | Implemented & tested | shortage/damage/documentation/other after delivery; delay in transit; ≤5 open; idempotent; operator resolves or rejects with reason; both sides notified |
| Payment records, receipts | Implemented & tested in **sandbox code paths**; not yet run against Razorpay | see Priority 5 below. Needs Razorpay **test** key id, key secret and webhook secret |
| Documents | Implemented & tested (AFIS documents only) | booking summary, delivery record, sandbox payment receipt; access-checked server-side. **Railway Receipt (RR) and GST invoices: blocked** (official documentation process) |

Fabricated values removed from the booking page: "Via Nagpur Jn. / ₹4,82,000 / 36h 20m / 92 %" placeholder, cost = distance × ₹320, and fixed confidence 92 %/65 %. The cost now comes from the tariff engine, labelled *indicative (AFIS rate table 2026.1-demo), not an official tariff*.

---

## Phase 3 — Railway operator workflow: **implemented** (dashboard consolidation partial)

| Requirement | Status | Evidence |
|---|---|---|
| Operator-only access, booking permissions | Implemented & tested | role and ownership checks. `/api/operations/*` operator-only (403 tests) |
| **Leak closed:** customers received system-wide operator data | Fixed & tested | `GET /api/ai/recommendations` (pending totals, other customers' station volumes, fleet and maintenance details) is now operator-only. Contextual recommendations no longer give customers wagon maintenance data. Industry dashboard uses the scoped `/api/ai/recommendations/contextual`. Tests in `aiController.test.ts` use the real router. Verified live: customer gets 403 |
| **Fabricated "Priority 94 % / 87 % / 78 %" removed** | Fixed | Industry dashboard, operations dashboard and AI Control derived these from the priority tier. `AIRecommendationsPanel` now shows the priority label, and a percentage only if a model supplies one. "Apply" is hidden for customers (they could never run it). Unsourced "reduces downtime by 60 %" claim removed |
| Approve / partial offer / info request / defer / resume / reject with required reasons | Implemented & tested | slice 1 |
| Audited decisions, concurrency protection, safe retries | Implemented & tested | real replica set: rollback, 6-way race, Idempotency-Key replay |
| **Searchable queues with urgency prioritisation** | Implemented & tested | `services/operatorQueueService.ts`, `GET /api/operations/queue`. Queues: review, awaiting-customer, deferred, in-progress, to-close (added with closure), exceptions, all, with counts. Search by reference prefix, customer company/name/email, commodity or station (regex-escaped). Ranked by an **itemised rule-based urgency score**: customer priority, days to required delivery, waiting time since the last decision, open discrepancies, answered info request, due deferral. No probabilities. Ranking capped at 1000 matches (`truncated` flag). Tests: `operatorQueueService.test.ts`, `operationsQueue.test.ts` |
| **Exception queue** | Implemented & tested | open discrepancies; deferred review due; past required delivery date; customer silent > 3 days after an info request or offer. The count query and row labels agree (tested) |
| **Per-booking decision context** | Implemented & tested | `GET /api/operations/bookings/:id/context`, "Details" dialog. Checks, each with a status, source and as-of time:<br>• wagons available now vs needed (fleet records)<br>• covered/moisture handling vs recommended wagon family<br>• hazardous-goods flag<br>• station daily capacity<br>• delivery window (network km at a *stated* 25 km/h planning assumption)<br>• customer company verification<br>Also: missing-data list (FOIS/CRIS, siding/yard/train-path), a rule-based recommendation (approve / review / offer-or-defer) with reasons, customer profile and booking history, data timestamps |
| Priority badge | Fixed | the operator card showed a priority *inferred from quantity*. It now shows the customer's stated priority |
| Industry profile and booking details | Implemented | customer company, verification status, CIN/tax id, booking counts by status in the Details dialog |
| Consolidated decision dashboard | Implemented & tested | Replaced by the two-screen workflow: the inbox has count and percentage tiles, and each request has its own analysis workspace (see "Railway operator portal"). The Operations Dashboard page is unchanged, as instructed |

Defect found and fixed while building this: urgency measured "waiting time" from `updatedAt`, which the booking-reference backfill had bumped. Waiting time and customer staleness now use the last decision time. The backfill no longer touches `updatedAt` (migration test asserts it). A count/label mismatch for offers without decision history was also fixed.

## Industrial portal gaps (Phase 4 instruction, 2026-10-24)

The customer-portal audit recorded before Phase 3 found: no password reset; a single login per company (the company name had a unique index); no company entity to isolate by; KPIs computed in the browser from the first 100 bookings; a mislabelled "On-Time Delivery"; system-wide alerts shown to customers; no payments or documents. Status of each:

### Priority 1 — Company records and memberships: **implemented & tested**

| Item | Evidence |
|---|---|
| Company record | `models/Company.ts` (name, normalised name, CIN, tax id, customer id, verification, owner, `kind`, `source`). Registration creates the company and its **owner** (`services/companyService.ts`). A second registration for an existing company gets 409 "Ask your company administrator to invite you" |
| Memberships and roles | `User.companyId / companyRole (owner, admin, member) / membershipStatus`. Permission matrix in `utils/companyAccess.ts`: owner and admin edit the profile and invite members; only the owner invites admins and changes roles; admins remove members; only the owner removes admins. Members view and act on bookings they created; owners and admins commit on any company booking |
| Invitations | `models/CompanyInvitation.ts`. Token stored as SHA-256 only, 7-day expiry, claimed atomically once and only by the invited email, revocable. Re-inviting revokes older pending invitations. Invited users still verify their email |
| Removal | removed members are deactivated and every session revoked. Their old access token gets 401, a newly minted one gets 403 `MEMBERSHIP_REMOVED` |
| **Company id never trusted from the client** | the auth middleware reloads company claims from the database on every request. Bookings take `companyId` from the session; a planted `companyId` in the body is ignored (tested) |
| Company scoping on endpoints | booking list / track / reference lookup / summary; customer decisions (view vs commit); discrepancies; notifications; WebSocket rooms (company room joined from the DB); alerts (route alerts plus alerts about the company's own bookings); contextual recommendations; payments; documents. `/api/demand/predict` and `/api/ai/recommendations` are operator-only |
| Company page | `/industry/company`: profile with edit (returns to *pending* verification), members with role change and removal, invitations with revoke. When no mail service is configured, says the invitation was **not delivered** |
| Safe migration | `migrateCompanies()` in `migrations/migrate.ts`: idempotent, creates one company per existing user (or reuses the one it made), never deletes. Local DB run: **12 companies created, 12 users linked, 87 bookings linked**; a second run changed nothing. Tests: `migrations.test.ts` (2 company cases) |
| Tests | `companyAccounts.test.ts` **12/12** (real DB): registration and duplicates; invitation single use, wrong email, expiry, revocation; role permissions; removal; cross-company isolation; view vs commit; company notifications |

### Priority 2 — Password reset: **implemented & tested**

`POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, pages `/forgot-password` and `/reset-password`.

- **Token:** 32 random bytes, stored only as SHA-256. Expires after 30 minutes and is consumed atomically (single use).
- **No account enumeration:** identical response for known and unknown emails, with a 200 ms floor.
- **Limits:** one link per account per 60 s, plus 10 requests per IP per 15 min.
- **On reset:** every session is revoked, the lockout is cleared, the change is audited, and tokens issued before the change are rejected (`PASSWORD_CHANGED`).
- **Email:** the stub provider **never delivers** and the UI does not claim it did. The local mail catcher `GET /api/dev/outbox` runs only with `ENABLE_DEV_OUTBOX=true`, the stub provider, non-production and loopback requests; enabling it in production is a configuration error.
- **Tests:** in `companyAccounts.test.ts`: same responses, single use, session revocation, 30-minute expiry, throttle, and no link for removed members.

### Priority 3 — Server-side dashboard metrics: **implemented & tested**

`GET /api/freight/summary` (industry only) runs one `$facet` aggregation over **all** of the company's bookings. It returns counts by status, active, awaiting operator / customer, delayed, open discrepancies, bookings in the last 30 days vs the previous 30, tonnage by commodity for the last 4 months, and definitions.

On-time delivery is computed only over deliveries that can be measured. When there are none it is shown as "—", never as a guessed number. The old KPI (share of non-rejected bookings) is gone. The dashboard list now shows the 10 most recent bookings, and its "Demand Trends" chart shows the company's own tonnage (it previously showed every customer's Mumbai data). Statuses are shown as stored: approved and rejected were previously relabelled "on-time" and "delayed".

Tests: `dashboardSummary.test.ts` **5/5** (161 bookings: totals beyond 100, other companies excluded, monthly tonnage, demand prediction 403 for customers, alert filtering).

### Priority 4 — Workflow audit and notifications: **implemented & tested**

| Item | Evidence |
|---|---|
| States | pending, info-requested, offered, deferred, approved, in-transit, delivered, **closed**, rejected, cancelled (`utils/bookingStatePolicy.ts`; actor rules; terminal: closed, rejected, cancelled) |
| Gap fixed: revised offer | customers could only accept or decline. New **"Request changes"** (`PUT /api/freight/:id/offer/request-revision`, offered → pending, reason required). The operator sees "Customer requested changes to the offer: …" in Review |
| Gap fixed: closure | delivered bookings never closed. New `PUT /api/freight/:id/close` (operator): refused while a discrepancy is open; stores a reconciliation (requested / booked / delivered tonnes, shortfall, discrepancies resolved / not upheld). New operator queue **"To close"** with a Close dialog; the customer sees "Closed · Reconciled …" |
| Notifications | persisted. Customer-side items go to the **company** audience with per-person read state; action items are cleared (`resolvedAt`) when the other side acts. Unique dedupe key written inside the decision transaction, so retries never duplicate. New events: closed, payment confirmed, payment failed, revision requested |
| Tests | `bookingStatePolicy.test.ts` + queue suites 63/63, `paymentsDocumentsClosure.test.ts` (closure cases), e2e `company-portal.spec.ts` |

### Priority 5 — Payments (sandbox) and documents: **implemented in code and tested with mocked provider calls; not yet run against Razorpay**

| Item | Evidence |
|---|---|
| Provider | Razorpay REST via `services/payments/razorpayAdapter.ts`. Only `rzp_test_` keys are used. Live keys are refused unless `ALLOW_LIVE_PAYMENTS=true` (default false). Retries on network errors, 429 and 5xx |
| Order | `POST /api/payments/bookings/:id/orders`: requires commit permission and an allowed status (approved, in-transit, delivered). Idempotent; refuses a second payment once one is captured (also a unique index). Amount = the booking's **indicative** tariff estimate, labelled as such |
| Server-side verification | the checkout callback only moves a payment to *authorized* after its HMAC signature checks out, and then the provider API is asked. **A payment becomes *captured* only from a signed webhook or the provider API, never from the client callback** |
| Webhooks | `POST /api/payments/webhooks/razorpay`: HMAC over the raw body (timing-safe), idempotent by event id (`PaymentEvent`), order / amount / currency must match, failures recorded and notified. Excluded from the global rate limiter |
| Reconciliation | `POST /api/payments/reconcile` (operator) re-checks open payments with the provider |
| Labels | receipts and tracking events say "Sandbox payment … (test mode, no real money)". Receipt numbers start `TEST-` |
| Documents | `GET /api/documents/bookings/:id/booking-summary`, `/delivery-record`, `/api/documents/payments/:id/receipt`. Access checked on the server (company scope), downloads audited, no-store, strict CSP. Each says what it is **not** (not an RR, not a signed proof of delivery, not a valid receipt in sandbox). HTML printable documents; no PDF library added |
| Without credentials (this machine) | `GET /api/payments/config` reports *unavailable*. The Tracking page shows "No payment provider credentials are configured; payments are unavailable." and no Pay button. Orders and webhooks return 503 and nothing is recorded |
| Tests | `paymentsDocumentsClosure.test.ts` 10/10 and `paymentsUnconfigured.test.ts` 1/1, with throwaway test-format keys and mocked HTTP: signature rejection, webhook replay, amount mismatch, failure, reconciliation, one capture per booking, cross-company denial, document access |

### Visual comparison (screenshot DB `afis_local`, untouched by e2e)

**Correction.** The previous round reported "11 of 13 identical". That was wrong. Both groups in `visual.spec.ts` are `describe.serial`, so when each group's first screen (a dashboard) failed, the remaining 11 screens were **skipped, not compared**. Comparing every screen on its own showed 8 identical and 5 more differing.

Each differing screen was inspected (diff and actual image, page code compared with the pre-implementation checkpoint) and re-baselined only where the difference is justified. The owner authorised updating justified baselines on 2026-10-24.

| Screen | Difference | Justification |
|---|---|---|
| industry-dashboard | Company nav item; on-time note; company-scoped recommendations without invented "94 %" and without other customers' data; real statuses instead of "on-time"/"delayed"; company tonnage chart; corrected "How it works" text | Intended code changes (Phase 3–4). Layout unchanged |
| operations-dashboard | Priority labels instead of invented percentages; pending and alert counts | Intended code change plus data |
| industry-booking | Required delivery date, handling requirements, special instructions; "—" instead of the invented "Via Nagpur / ₹4,82,000 / 92 %"; booking references | Intended code changes (Phase 2) |
| industry-tracking | Booking references, real statuses, payment & documents, delivery record, discrepancies | Intended code changes (Phase 2–4). The clipped event list is the existing scroll area |
| operations-approvals | Queue tabs (including "To close"), search, urgency, Details | Intended code changes (Phase 3–4) |
| operations-demand | Booking rows shifted | Data only: page code byte-identical to the original. The rows are bookings that e2e runs wrote before the stacks were separated |
| operations-alerts | Different and one more alert | Data only: page code byte-identical. Alerts are generated every 10 minutes from time-based rules and by the 30-minute weather poll |

To keep the reference stable, scheduled jobs (alert checks, weather polling, gov-data sync) can now be switched off with `ENABLE_SCHEDULED_JOBS=false` (default on). The screenshot backend runs with it off. Re-check: **13/13** at 15:06 and again at 15:41, after the 30-minute weather-poll window had passed. The previous baselines are kept in `Downloads/afis_checkpoint_2026-10-24_phase4-portal-gaps`.

Remaining limit: some screens use rolling windows ("last 30 days"), so the reference will drift over days whatever the jobs do.

**Operator-workflow round (19:00–19:17).** Each screen was compared on its own: 10 identical, 3 differing. Each difference was inspected (diff, actual image, page code changed since the 15:04 baselines, and the data in `afis_local`):

| Screen | Difference | Justification |
|---|---|---|
| industry-booking | One more history row (`AFIS-261024-A76QMEA`, Demo Corp, cement, Bengaluru → Ahmedabad) | Data only: the booking page code is unchanged. The audit log shows the booking was created at 18:33 IST by the industry demo account in a browser session |
| industry-tracking | That booking is listed first and selected. The timeline now reads "Not dispatched / Pending / TBD" | Data, plus an intended fix: the old code showed "Departed {creation time}" for a pending booking |
| operations-approvals | The new inbox (Tab 1) | Intended redesign from the hand-drawn design |

The 3 baselines were replaced with the inspected captures. The previous files are kept in `docs/evidence/visual-baseline-previous-2026-10-24/`. Re-check: **13/13**, per screen.

Other `afis_local` data changes since the 15:04 baselines (no screenshot affected): `AFIS-260830-6MR8JB0` was approved at 18:06 IST from an operator API session in PowerShell, while checking the fix for the legacy "preferredDate is required" error. The industry dashboard and operations dashboard still match.

## Email delivery (SMTP) verification — 2026-10-24

**Result: actual delivery could not be verified, because no working SMTP transport exists in the code.** The configured parts are:

- **Config:** `EMAIL_MODE`, `EMAIL_SMTP_HOST/PORT/USER/PASS/SECURE` in `config/env.ts`, with production checks that the SMTP fields are present.
- **Provider:** `EmailSmtpProvider` (`services/emailService.ts`) is a placeholder. With credentials present, `sendEmail` still always throws "External SMTP transport requires approved nodemailer dependency". nodemailer is not in `package.json` or `node_modules`, and no other mail client (SES, SendGrid) exists.
- **Tests:** the only SMTP test (`emailService.test.ts`) checks that it refuses to send without credentials.

Consequences:

- **`EMAIL_MODE=smtp` breaks every email.** Registration and invitations then report that delivery failed, honestly.
- **No test send was possible.** No authorised test mailbox or SMTP credentials were supplied, and `afis-backend/.env` was not read. Nothing was rebuilt, as instructed.
- **What it needs:** owner approval to add nodemailer to the existing provider class (a small change; the class, configuration and checks already exist), plus test-mailbox SMTP credentials supplied through environment variables.

## Phase 4 — Planning and optimisation: **partial — two increments implemented & tested**

This is the next incomplete phase in this document. Requirement (8-phase instruction): compatible wagons and capacity; confirmed vs predicted empty-wagon availability; commitments, maintenance and restrictions where data supports them; empty-wagon positioning candidates; rake formation and route alternatives; loading, siding, yard and train-path constraints where reliable inputs exist; waiting-time, shortage and delivery estimates; explainable recommendations with assumptions and uncertainty; no optimality claim unless the solver's objective, constraints and status support it; no invented inputs.

### Increment 1 — per-booking planning assessment: **implemented & tested**

`GET /api/operations/bookings/:id/plan` (operator only; 409 once dispatched), `services/bookingPlanService.ts`. Shown as "Planning assessment" in the Approvals → Details dialog (`components/operations/BookingPlanSection.tsx`).

| Requirement | What it does |
|---|---|
| Compatible wagons, capacity | every compatible type from the existing wagon-requirement service, each assessed; the best-covered type is primary |
| Confirmed vs predicted availability | **confirmed** = records marked available. **Predicted** = wagons attached to another booking with an estimated delivery, or to a rake with an arrival time, released at that destination at that time (overdue ETAs are flagged). Wagons in maintenance or in transit without a recorded release are counted as "release not recorded", never guessed |
| Commitments, maintenance | approved bookings from the same origin, dispatching earlier, without wagons, are served first. Wagons whose maintenance falls due before the trip ends are excluded. Undated approved bookings are listed as missing data |
| Empty-wagon positioning | each candidate's empty km and arrival time at the origin over the AFIS network graph |
| Rake formation | candidate rake: own wagons first, then earliest to reach the origin, then shortest positioning distance; one type per rake; recorded capacity total |
| Route alternatives | Yen's k-shortest paths (3) with extra km over the shortest |
| Yard / loading / train paths | yard check against the **configured** capacity (hubs.json) and wagon records, labelled as not live data. Sidings, loading windows, train paths, locos and crew are listed as not modelled |
| Shortage, waiting, delivery | shortage on the dispatch date, earliest complete rake and waiting days. ETA at the stated 25 km/h with the margin to the required date. When at least 5 plausible past transits exist, an observed earliest/latest ETA range; otherwise it says the ETA rests on the assumption alone |
| Explainability | rule-based recommendation (plan ready / depends on predictions / later dispatch or partial offer with tonnes / cannot cover), plus assumptions, missing data and unmodelled constraints. `optimalityClaimed: false` |

Tests: `bookingPlan.test.ts` **6/6** (real DB): exclusions, positioning order, earlier commitments, predicted releases, shortage and wait, late delivery, observed ETA spread, bookings without a dispatch date, 409 and operator-only.

Checked on real local data: 80 of 87 local bookings have no dispatch date (they predate the field). That crashed the first version; it now assesses them from "now" and says so. A containers booking is reported as not plannable because no compatible wagon type has payload data.

### Increment 2 — OR-Tools allocation run inputs and claims: **fixed & tested**

The existing `POST /api/optimization/allocate` (reusing the afis-ml SCIP model) had these defects:

| Defect | Fix |
|---|---|
| Distance matrix held only directly connected stations, and wagon/booking/edge station names did not match ("Mumbai" vs "MUMBAI" vs "BCT"). On a copy of the local data with the network loaded, it connected **0 of 1,600** wagon/booking pairs | shortest paths over all active rail edges with one station-naming scheme (`services/railGraph.ts`): **1,600 of 1,600** |
| Every booking sent as priority "medium" | the booking's own priority |
| Any wagon type outside the model's 5 made the whole run fail | such wagons are excluded and counted |
| The solver's commodity table differed from the backend's, which re-checks on apply. For example containers went on BFNSM, which the backend forbids, so runs failed at apply | each request carries the backend's allowed types, and the solver uses them (`allowed_wagon_types`). Requests no modelled type can carry are excluded and counted |
| Yard capacity defaulted to an invented 50 | only recorded capacities are sent; stations without one are listed |
| `objectiveValue` stored empty km, which is a KPI, not the solver objective | not reported (the solver does not return it) |
| Any non-optimal stop (time limit, abnormal, solver unavailable) was reported as INFEASIBLE | `NOT_SOLVED`; INFEASIBLE only on proof |
| Runs without a status defaulted to "OPTIMAL" | default `UNKNOWN`; only OPTIMAL/FEASIBLE runs can be applied |
| With no rail network recorded the solver still "succeeded" | `NO_NETWORK` without calling the solver |

Every response now carries an optimality statement scoped to the model's objective and constraints, plus an input summary (considered, excluded, truncated, missing yard capacities, stations without rail edges).

**`afis_local` has no stations or rail edges loaded**, so the allocation run returns `NO_NETWORK` there. `node afis-backend/scripts/dev-local.js --ingest-network` loads them from hubs.json, and the e2e stack now does this on every run. It was not run on `afis_local`, because that would change the screenshot reference data.

Evidence:
- `allocationInputs.test.ts` **5/5**
- `optimizationApproval` and `mlIntegration` suites updated: 2 tests pinned the old mislabelled objective value, and 3 relied on the "OPTIMAL" default
- pytest **75/75**
- the real-solver run on the throwaway copy in the results table

### Still open in Phase 4
- Network-wide allocation still has no time dimension; per-booking timing comes from increment 1.
- Live wagon positions, train paths and siding data remain unavailable (Phase 6).
- Demand-forecast-driven pre-positioning is not wired.

## Railway operator portal — two-screen workflow (final specification + hand-drawn design): **implemented & tested**

**Why the screen looked unchanged (root cause, diagnosed first):** no frontend for the new workflow had been written, and the API on :5001 was still running pre-change code (ts-node has no hot reload). Both were fixed: the screens below were built and the API restarted. Operators now **land on the inbox after login** (`OPERATOR_HOME` in `Login.tsx`). The Operations Dashboard is unchanged and still reachable from the sidebar (its screenshot matches the baseline).

### Screen 1 — Incoming freight requests (`/operations/approvals`)
- Count tiles from the database: awaiting review (now), total requests, approved %, rejected % (last 30 days), exceptions (now). The caption shows the formula: *total = approved + awaiting a decision + rejected, by current status; cancelled excluded; historical shares, not a probability for any request.*
- Queues: review, awaiting customer, awaiting wagons, deferred, in progress, to close, exceptions, all. Search (company, request ID, commodity, station), priority filter, sort (urgency, dispatch, required delivery, created, quantity) and pagination all run on the server.
- One concise row per request: company, request ID, priority, commodity and tonnes, route, preferred dispatch, requested delivery, status pill, the next action, the latest customer response, missing inputs and exceptions. **Open company request →** opens that booking's workspace. The URL carries the booking id, so a refresh keeps it open.
- The queue tabs have their own row; on phone widths the sidebar starts collapsed (`AppLayout.tsx`). Checked at 375 px: no horizontal scroll.

### Screen 2 — "{Company} — Freight Request Analysis" (`/operations/approvals/:bookingId`)
- **Decision overview:** recommendation, review status, missing inputs.
- **AI analysis — selected request**, in five groups: commodity & wagon compatibility, wagon availability, origin & destination feasibility, delivery feasibility, company & documentation. Each check shows *passed / failed / review / not evaluated* with evidence, source (recorded / estimated / configured assumption / manual / missing) and timestamp. Wagon list, positioning and route alternatives come from the existing planning assessment.
- **AI decision explanation:** recommendation, check tally, reasons, proposal, alternatives, next action, missing inputs and data basis. It states that nothing comes from FOIS/CRIS or live tracking.
- **Authorized operator actions:** Approve, Reject, Await (propose a delayed option). Also defer review, request information, revised or partial offer, withdraw open offer, resume review, close booking, and resolve discrepancy.
- Also on this screen: customer request details, decision history with actor names and offer versions, the customer's consent to wait, and notifications sent.

### Decision engine (`services/decisionRecommendationService.ts`, `GET /api/operations/bookings/:id/workspace`)
- **Recommendations:** approve, await, reject, review or none, each with reasons. **No probabilities or confidence figures.**
- **Await timeline:**
  - **Last wagon arrival:** from recorded positions (stale after `WAGON_DATA_MAX_AGE_HOURS`, default 24).
  - **Rake formation:** `PLANNING_RAKE_FORMATION_HOURS`.
  - **Loading:** `PLANNING_LOADING_HOURS`.
  - **Journey:** at a stated 25 km/h planning speed, plus the observed range when at least 5 plausible past transits exist.
  - Formation and loading are **not configured here**, so they are listed as "not modelled" and never invented.

### Await = delayed option with explicit customer consent
- **Proposal:** `PUT /api/freight/:id/propose-delay` (operator). It freezes an offer snapshot: original and revised dispatch, the delay in days, the revised delivery window, the estimate basis, reasons, assumptions, unavailable data and conditions. The snapshot carries an offer version and an optional response deadline (`DELAY_OFFER_RESPONSE_HOURS`).
- **Notification:** the customer gets an in-app notification plus an email (sent through the existing email service after commit; delivery limits below).
- **Customer response:** `/:id/delay/accept` or `/:id/delay/decline`. Both must quote the offer version. The accept moves the booking to **awaiting-resources (awaiting wagons)**, records the consent (who, when, which version) and moves the dispatch slot. The original requested date is preserved. A decline returns the booking to operator review.
- **Withdrawal:** `/:id/offer/withdraw` (operator).
- **Silence is never consent:** an offer past its deadline expires; it is not accepted. "Awaiting customer", "awaiting wagons" and "deferred" are separate states.
- **Follow-up job** (`services/offerFollowUpService.ts`, every `REEVALUATION_INTERVAL_MINUTES` when `ENABLE_SCHEDULED_JOBS` is on; manual run via `POST /api/operations/follow-ups/run`):
  - expires overdue offers;
  - sends reminders (only if `OFFER_REMINDER_HOURS` is set);
  - re-evaluates waiting bookings: an open offer whose estimate changed is marked stale; a stale agreement is flagged; the operator is told when wagons are ready;
  - uses guarded updates, so it is safe to run twice.
- **Safeguards (tested):** server-side role checks, the company scope from the token, idempotency keys, offer-version checks, and transactions. On a real replica set, consent racing a withdrawal and approval racing a delay proposal each produce exactly one winner and one matching audit entry.

### Dashboard percentages (`GET /api/operations/decision-summary?days=30|all`)
- approved = approved + in-transit + delivered + closed
- awaiting = pending + info-requested + offered + deferred + awaiting-resources
- rejected = rejected
- The denominator is the sum of the three. Cancelled bookings are excluded and shown separately. The percentage is null when there are no bookings.

### Fixed while building this
- Approve failed with a 400 "preferredDate is required" error on 80 legacy local bookings that lacked the field. It is no longer required at schema level; the booking API still requires it. Offer, delay and slot code refuse cleanly (409) when the date is missing.
- **Customer tracking timeline (pre-existing defect):** a pending booking showed "Departed {creation time}", and an approved booking showed "In Transit: Current". Milestones now come from the booking status and the recorded dispatch and delivery events; anything unrecorded says "Not dispatched", "Time not recorded" or "TBD".
- Awaiting-wagons bookings showed 0 % progress; they now show 10 %, like other undispatched bookings.

### Tests
| Suite | Result |
|---|---|
| `delayedOption.test.ts` | 7/7 |
| `decisionRecommendation.test.ts` | 9/9 |
| `operatorWorkspace.test.ts` | 5/5 |
| `offerFollowUp.test.ts` | 6/6 |
| `delayRace.test.ts` (real replica set) | 2/2 |
| `bookingStatePolicy.test.ts` | updated for the new transitions |
| `operatorQueueService.test.ts` | Updated: the exceptions queue now has 7 conditions; the 3 new ones are asserted by name |
| e2e `operator-workflow.spec.ts` | 2 tests: (1) inbox → open → analysis → reload → Await → customer accepts → operator approves; (2) customer declines → operator rejects with a reason |
| e2e `booking-workflow.spec.ts`, `company-portal.spec.ts` | rewritten to go through the inbox and workspace |

Evidence screenshots: `docs/evidence/operator-workflow/` (list, workspace, customer delayed option, after approval).

### Files
- **Backend, new:**
  - `services/decisionRecommendationService.ts`, `operatorWorkspaceService.ts`, `offerFollowUpService.ts`
  - tests `delayedOption`, `decisionRecommendation`, `operatorWorkspace`, `offerFollowUp`, `delayRace`
- **Backend, changed:**
  - `models/FreightRequest.ts`
  - `utils/bookingStatePolicy.ts` (+ test)
  - `services/bookingNotificationService.ts`, `operatorQueueService.ts` (+ test)
  - `controllers/bookingDecisionController.ts`, `operationsController.ts`
  - `routes/freightRoutes.ts`, `operationsRoutes.ts`
  - `config/env.ts`, `app.ts`
- **Frontend, new:**
  - `pages/operations/RequestWorkspace.tsx`
  - `components/operations/statusPill.ts`
  - `tests/operator-workflow.spec.ts`
- **Frontend, changed:**
  - `pages/operations/ApprovalWorkflow.tsx` (rewritten as the inbox)
  - `pages/Login.tsx`, `pages/industry/Tracking.tsx`
  - `components/layout/AppLayout.tsx`, `components/shared/StatusBadge.tsx`, `components/operations/BookingPlanSection.tsx`
  - `App.tsx`, `playwright.e2e.config.ts`
  - `tests/booking-workflow.spec.ts`, `company-portal.spec.ts`, `visual.spec.ts`
  - 3 Windows baselines

### Visual decision workspace (UI refinement, 2026-10-24 evening): **implemented & tested**

The Freight Request Analysis screen was text-heavy. It is now a visual-first workspace with the same dark theme, sidebar, typography and actions. Everything is drawn from the existing workspace payload: the planning assessment (wagon records, network graph, Yen k-shortest-path route service) and the decision engine. No business logic was duplicated in the browser.

| Section | Visual | Data and labelling |
|---|---|---|
| Overview | 4 tiles: recommendation, wagons ready by dispatch (e.g. 2 / 9, 7 short), delivery estimate, missing inputs | The delivery tile says "Not before …" plus "Incomplete" whenever a duration is unknown |
| 1. Wagon availability | Segmented bar (one segment per wagon): confirmed ready, predicted release, arrives after dispatch, not in the recorded fleet; plus a shortage line | Source: AFIS wagon records (not FOIS-verified). The bar has a text equivalent for screen readers |
| 2. Wagon positioning | Distance bars per source station; the shared `NetworkMap` highlights the origin and the sources | Chips: "Recorded positions · not live tracking" and the record age ("Record age unknown" when wagon records carry no timestamp). Per-wagon evidence sits in an expander |
| 3. Rake formation | One tile per wagon slot (at origin, positioning, late, predicted, missing). Stage cards: assembly, formation/shunting/inspection, loading | A stage with no recorded or configured duration shows "Duration unknown, not counted as zero" |
| 4. Route feasibility | Shared `NetworkMap` drawing the selected alternative (new `routeStations` prop, no animation), with selectable alternative cards | "Path found in AFIS network graph", plus the statement that a graph path is not train-path, locomotive or crew availability |
| 5. Delivery timeline | Axis with requested dispatch, wagons at origin, dispatch, delivery and required delivery; points on the same date share one dot | Each point is labelled Recorded, Estimate or Lower bound. An incomplete estimate gets an open-ended bar, never a window |
| 6. Operational checks | 4 counters plus compact cards in the five design groups | Evidence, source, basis and timestamp for each check sit behind an expander |
| Decision panel | One card with the recommendation, top 3 reasons (rest behind an expander), proposal, next action and check tally; actions below | Sticky beside the visuals on desktop. On phones it comes right after the visuals |
| Company and booking details | Aligned label/value fields: company profile, booking details, handling chips, instructions, information requests, documents | Warnings (exceptions, missing information, open discrepancies) appear in a "Needs attention" banner at the top |
| Evidence and planning details | Expanders for the full planning assessment (`BookingPlanSection`, now taking the already-loaded plan) and the timeline steps with their basis | Analysis time, wagon-record time, delivery basis |

**Contradiction fixed: unknown durations were treated as zero.**

With no rake formation/shunting/inspection or loading duration configured (the case on every local stack), three places treated them as zero hours, which produced a precise dispatch date, delivery window and margin:
- the decision engine's dispatch and delivery estimate;
- the planning service's ETA and its "on-time" status;
- the default dates of a delayed-option offer.

Now:

- **Decision engine** (`decisionRecommendationService.ts`):
  - The timeline has `estimateComplete`, `earliestDispatch` (a lower bound) and `bestCaseMarginDays`.
  - `estimatedDispatch`, `estimatedDeliveryLatest` and `deliveryMarginDays` are set only when every duration is known.
  - The delivery check is *fail* when even the best case is late, otherwise *review* ("Cannot be confirmed … not before … no upper bound"). It never passes on an incomplete estimate.
  - The Await headline reads "dispatch not before X (at least N day(s) later …)". Approval of the wagon plan says the delivery date cannot be confirmed.
- **Planning service** (`bookingPlanService.ts`): planned dispatch adds the configured formation and loading hours. `delivery.etaIsLowerBound` and `excludedSteps` are reported. The status is *late* (provable) or *unknown*, never *on-time*, while a duration is unknown.
- **Delayed option** (`proposeDelay`):
  - If the operator keeps the default date while durations are unknown, the offer snapshot gets `lowerBound: true` and no upper delivery bound.
  - The customer's in-app message and email read "Proposed dispatch: not before … (at least N day(s) later …)" and "Revised delivery: not before …; no latest date can be given yet".
  - A date the operator enters is their commitment and is not marked as a bound. The dialog never pre-fills a lower-bound date.
  - The customer's consent (`waitAgreement.lowerBound`) keeps the distinction. The customer and operator screens say "not before" instead of "around".
- **Follow-up job:** compares the earliest possible dispatch (the lower bound) against the agreed date. The "resources ready" message says "not before" when durations are unknown.

**Responsiveness, accessibility and states:**
- **Widths:** checked with full-page captures of a real `afis_local` booking at 1440, 768 and 375 px; none has horizontal overflow or page errors. On phones the overview is one column, the label/value fields stack, and the order is visuals → decision → details.
- **Edge cases:** an in-transit booking shows "Unavailable: planning applies to bookings that are not yet dispatched" in each visual. A legacy booking without dates or payload data shows the specific reason, never an empty chart.
- **Error and loading:** an unknown booking id shows an alert with a Retry button (its text colour was invisible on the dark theme; fixed). Loading shows a skeleton of the layout.
- **Accessibility:** every visual has a text equivalent (`role="img"` labels, ordered lists, legends). Route alternatives use `aria-pressed`. The short "Await" button keeps the full accessible name "Await (propose a delayed option)". Fail colours were lightened for contrast on the dark theme.

**Tests for this refinement:**

| Suite | Result |
|---|---|
| Component tests (`src/components/operations/analysis/analysis.test.tsx`, vitest + Testing Library + jsdom) | **15/15** (+1 existing) = 16/16: derivations, each visual, and incomplete vs complete vs late delivery |
| Backend: `decisionRecommendation` (lower bound, best-case margin, review not pass, complete estimate), `bookingPlan` (ETA lower bound, configured durations), `delayedOption` (lower-bound offer, message text, consent keeps the flag, operator date is not a bound) | **25/25** with `delayRace` |
| Browser, isolated `afis_e2e` (:5012 / :8082) | **6/6** in 2.6 min (19:58–20:01). `operator-workflow.spec.ts` now checks every visual section, the "never a precise delivery promise" invariant, the Await dialog and the no-prefill rule. A new test opens a second request and checks that every visual changes, plus the error state |
| Screenshot regression vs Windows baselines (`afis_local`, per screen) | **13/13** at 20:01–20:04. No baseline changed: the Analysis screen is not in the screenshot spec, and the changed shared code (`NetworkMap`, Tracking) renders identically on the 13 screens |

`@testing-library/dom` 10.4.2 (the peer dependency `@testing-library/react` needs) was already pinned in `package-lock.json` but missing from `node_modules`. It was installed at exactly that version; `package.json` and the lockfile are unchanged.

**Files:**
- **New:** `src/components/operations/analysis/` (`types.ts`, `derive.ts`, `WagonAvailability.tsx`, `WagonPositioning.tsx`, `RakeFormation.tsx`, `RouteFeasibility.tsx`, `DeliveryTimeline.tsx`, `OperationalChecks.tsx`, `DecisionSummary.tsx`, `analysis.test.tsx`).
- **Changed:**
  - Frontend: `RequestWorkspace.tsx` (rewritten layout), `BookingPlanSection.tsx` (shared types, `plan` prop, lower-bound ETA wording), `NetworkMap.tsx` (`routeStations`), `Tracking.tsx` ("not before" wording), `tests/operator-workflow.spec.ts`.
  - Backend: `decisionRecommendationService.ts`, `bookingPlanService.ts`, `offerFollowUpService.ts`, `bookingDecisionController.ts`, `bookingNotificationService.ts`, `models/FreightRequest.ts` (`delay.lowerBound`, `waitAgreement.lowerBound`) and their tests.

### Limits
- No FOIS/CRIS, train-path, siding or yard data. Those checks report *not evaluated*.
- The network map draws the whole AFIS hub graph at a fixed India projection, as on Wagon Tracking and Route Optimization. It is a schematic, not a geographic route trace.
- Route and journey checks use the AFIS network graph (`hubs.json`, 22 hubs) at a stated 25 km/h planning speed. That is an assumption, not a timetable. A station outside that graph makes positioning, route and delivery checks *not evaluated* ("… is not a station on the AFIS network graph"). Two graph stations with no connecting path fail the route check. Neither case produces an estimate.
- Email for delay offers uses the existing email service, which has no working SMTP transport (see "Email delivery").

## Wagon Allocation page (Image 1 functionality in the Image 2 dark Operations Portal style): **implemented & tested**

Route `/operations/allocation`; sidebar item "Wagon Allocation" after Dashboard. Existing items were not renamed or removed. It is a working feature on the existing stack: every figure comes from the backend, and every action is persisted and audited.

| Image 1 section | What it does here | Source / honesty |
|---|---|---|
| A. Summary | Six dark tiles: total empty, eligible, under inspection, committed/unavailable, open demands, tonnes awaiting allocation (`GET /api/operations/allocation/overview`) | Counted from wagon and booking records. Each tile carries its definition. AFIS has no separate inspection status, so "under inspection" = status *maintenance* (stated). Non-tonne demands are excluded from tonnes and counted |
| B. Availability and positioning | The selected option's segmented bar, the shortage on the dispatch date, at origin, held for earlier bookings, to position, not usable; positioning by source station | Reuses the analysis visuals. Labelled "Recorded positions · not live tracking", with the record age ("Record age unknown" when records carry no time) |
| C. Map and filters | Shared `NetworkMap` highlights stations with matching records, with a per-station table (eligible, inspection, committed). Filters: wagon type, commodity compatibility, zone (hubs.json railway zones), location, status (incl. *eligible*), fitness (`GET /allocation/wagons`) | Filtered on the server. Fitness comes from the recorded maintenance due date (fit, due ≤ 7 days, overdue, unknown); no date = unknown, never "fit". Every record says it is not FOIS/RMS-verified |
| D. Insights and alerts | Computed insights: compatible stock at the origin, short at the origin with the nearest recorded surplus (network km), maintenance without a release date, overdue fitness, idle eligible wagons (only when records carry times), data constraints (no rail network, unconfigured durations, undated records) | Each links to its records (applies a wagon filter or opens the demand) and offers **Create task** (idempotent). The only quantified saving shown is the last OR-Tools run's solver-reported empty km vs its greedy baseline, and only when such a run exists |
| E. Open freight demands | The existing operator queue with a new `allocation` queue (pending, deferred, awaiting wagons, approved without wagons): server-side search, priority, sort, paging. **Analyse** loads that exact demand (kept in the URL, survives reload) | — |
| F. Recommendation | Required tonnes, wagon type and count, candidates found, shortage, not in the fleet, the decision engine's recommendation, candidate wagons (ID, type, recorded location, distance to origin, arrival, eligibility), exclusions, binding constraints and missing inputs. **Run AI Allocation** calls the existing `POST /api/optimization/allocate` (Python FastAPI / OR-Tools SCIP), now optionally scoped by `requestIds` | Shows the solver status and its optimality statement. If the run proposes moves for this demand, they become a selectable option. Nothing is simulated on the client |
| G. Alternatives | One option per compatible wagon type (from the planning assessment, now returning each type's wagons) plus the OR-Tools option. Compares wagons, origins, empty km, readiness, unmet wagons/tonnes and trade-offs. Selecting one updates availability, rake, positioning, readiness and what the decision acts on | No confidence or AI score. The route does not depend on the wagon choice (stated) |
| H. Rake formation | Reused rake visual: wagon sequence (at origin / positioning / late / predicted / missing), capacity, compatibility, assembly estimate, formation/inspection and loading durations (unknown unless configured) | Labelled as a proposed rake from records, "not a physically formed or confirmed rake" |
| I. Route | Reused route visual on the shared map: path, intermediate stations, distance, alternatives with extra km, transit at the stated planning speed | "A path on the network graph does not establish train-path, locomotive or crew availability" |
| J. Readiness | Rows for wagon readiness, formation & shunting, inspection, loading, route transit, delivery estimate, plus missing inputs | Delivery shows **"Not yet estimable"**, with the missing inputs and the earliest possible date as a lower bound, whenever a duration is unknown (`buildTimeline`, shared with the decision engine) |
| K. Decision workflow | Stepper (AI recommendation → operator review → approve & reserve → rake preparation → dispatch → tracking). **Approve Allocation, Modify Allocation, Reject (reason required), Save as Draft**, with remarks | See below |
| L. Tasks and follow-ups | Task list (this demand, or all open), with Start / Mark done / Cancel (note required), overdue flag and history | New `OperationalTask` model. Completing a task records the operator's statement, not an external confirmation |

**Persistence and safety (backend):**
- **Proposals:** per-demand proposals are `OptimizationRun` records with `scope: 'demand'`, status draft → applied or rejected, `revision`, and history (action, operator, time, reason, details). No new allocation model.
  - A partial unique index allows one open proposal per request.
  - Every write must quote `revision`; a stale revision gets 409.
- **Approve:**
  - Refused (409) unless the wagons cover the demand: at least the required count for the type, and recorded capacity ≥ booked tonnes when the quantity is in tonnes.
  - Refused (409) unless every wagon is recorded as available.
  - Then, in **one transaction**, the existing booking approval core (`approveBookingInSession`, extracted from `approveFreight` and used by both) reserves the wagons (available → assigned, conditional updates). The same transaction records the booking decision with the proposal id, notifies the customer, marks the proposal applied, creates follow-up tasks (rake preparation, yard coordination, positioning per source station, fitness verification for wagons whose fitness is not "fit") and writes the audit entry.
  - Nothing is recorded as positioned, formed, loaded or dispatched.
- **Modify:** one wagon type, commodity-compatible, not in maintenance; added/removed wagons recorded.
- **Reject:** applies to the proposal only (reason ≥ 5 characters); the request stays open.
- **Tasks:** status changes follow allowed transitions, with revision checks and audit entries.
- **Permissions and isolation:** every endpoint is operator-only (customers get 403). The page shows operators all companies' demands, as the existing inbox does; customers have no access.

**Fixed while building this:** the OR-Tools run took the first 100 available wagons of *any* type. A run scoped to one demand could therefore miss every wagon that can carry its commodity. Scoped runs now load only compatible types.

**Tests:**

| Suite | Result |
|---|---|
| `allocation.test.ts` (new, 12) | Covers: eligibility and fitness rules; overview counts against inserted records; every filter, including invalid values → 400; operator-only (403/401); insights (no-network constraint, maintenance task, positioning with network km, no invented saving); alternatives per type with their own wagons and lower-bound timelines; draft → stale revision 409 → modify → coverage refused (4 of 5) → stale approve 409 → approve (booking approved with the wagons, decision with proposal id, wagons assigned, tasks incl. a fitness task for the undated wagon, no dispatch/loading events, audit); not-available wagon refused; reject requires a reason and keeps the request open; tasks (validation, dedupe, transitions, final states, audit); OR-Tools `requestIds` validation and scoping |
| `allocationRace.test.ts` (new, 2, real replica set) | Two proposals approved at once for the same wagons: exactly one wins and the loser changes nothing. Four concurrent first drafts: one created, the rest 409 |
| Component tests (`allocation.test.tsx`, 9 new) | KPI tiles; readiness never shows a date when durations are unknown; coverage and not-available flags; filter query; alternatives (no score, select); "Not yet estimable" panel; workflow and disabled actions; insight links and task creation. Frontend total **25/25** |
| Browser, isolated `afis_e2e`: `wagon-allocation.spec.ts` (new) | Summary = API and wagon records; filters change the data; Analyse loads the exact demand (URL); real OR-Tools run shows its solver status (OPTIMAL on that run, with its moves listed as an option); draft; modify down → approval refused for coverage; modify back → approve → wagons reserved, booking approved with the operator's remark, tasks created, no dispatch/loading events; task Start; second demand's proposal rejected with a reason (request stays pending); reload keeps the selection. All browser tests: **7/7** in 3.3 min (11:15–11:19) |
| Backend full Jest (75 suites) | 1066 passed, **1 failed**, 6 skipped. The failure was a time-of-day-dependent assertion I wrote in the delayed-option round: it compared "now + 2 days" with a rake-ready time 2.3 days away, which can fall on the same calendar day. The test now positions the far wagons from Howrah (more than 3 days away) and passes **8/8** at 11:1x. The full suite was not re-run after this test-only change |
| Screenshot regression (`afis_local`, per screen) | **13/13** (11:01–11:05). The new sidebar item is within the 2% tolerance on the 10 operations screens. A pixel comparison against fresh captures shows Alerts and Simulation differ only in the sidebar. The other 8 also differ by data drift since the 24 Oct baselines (e.g. Dashboard "last 30 days": Varanasi 6 → 5 bookings, corridors 0/2 → 0/3). Baselines were **not** updated, so that drift is not absorbed silently |

On `afis_local`, the page was checked read-only (no approve, reject or draft writes): no horizontal overflow at 1280, 1440 or 375 px, and no page errors. Because `afis_local` has no rail edges, Run AI Allocation there honestly returns NO_NETWORK. Running `dev-local.js --ingest-network` would enable it but changes the screenshot reference data, so it was not run.

**Files:**
- **Backend new:** `models/OperationalTask.ts`, `services/allocationService.ts`, `controllers/allocationController.ts`, `__tests__/allocation.test.ts`, `__tests__/allocationRace.test.ts`.
- **Backend changed:**
  - `models/OptimizationRun.ts` (demand scope, draft, revision, history, RULE_BASED)
  - `controllers/freightController.ts` (`approveBookingInSession` extracted)
  - `controllers/optimizationController.ts` (`requestIds`, compatible-type wagons)
  - `services/decisionRecommendationService.ts` (`buildTimeline` exported)
  - `services/bookingPlanService.ts` (wagons per option; `canonicalStation`, `STATION_ZONE`, `distanceFinder` exported)
  - `services/operatorQueueService.ts` (`allocation` queue)
  - `routes/operationsRoutes.ts`
  - `__tests__/delayedOption.test.ts` (deterministic override case)
- **Frontend new:**
  - `pages/operations/WagonAllocation.tsx`
  - `components/operations/allocation/` (types, derive, AllocationKpis, WagonLocations, InsightsPanel, DemandQueue, RecommendationPanel, AlternativesTable, ReadinessPanel, DecisionPanel, TasksPanel, allocation.test.tsx)
  - `tests/wagon-allocation.spec.ts`
  - `playwright.capture.config.ts` (writes fresh captures outside the baselines for comparison)
- **Frontend changed:** `App.tsx`, `AppLayout.tsx` (nav item), `analysis/types.ts` and `derive.ts`, `WagonPositioning.tsx` ("no longer available" basis), `playwright.e2e.config.ts`.

**Limits:**
- There is no FOIS/RMS position or release data, and recorded locations are not live.
- The OR-Tools model has no time dimension, so its option shows no readiness.
- A network run considers at most 100 available wagons and 50 pending requests (`truncated` flags are reported).
- Tasks are not shown on the existing Alerts page. Alerts feed the dashboard and analytics counts, so tasks were kept separate, deliberately.
- The page loads all wagon records for the overview; this is fine for the local 300 and was not load-tested.

## Railway network from OpenStreetMap and network-aware allocation (26 Oct 2026): **implemented & validated on an isolated database**

The instruction named `~/Downloads/afis 4`, which does not exist on this machine. The work was done in `C:\Users\Admin\Downloads\afis`, the repository that contains the Wagon Allocation page.

**Before the change:**
- Ingestion (`dev-local.js --ingest-network` → `scripts/ingest-network.ts`) loaded `hubs.json`: 23 hubs and 33 corridors (not 31, as this document said before). Upserts by station code and (from, to); nothing deleted.
- Every corridor in `hubs.json` says `distanceSource: "osm-derived"`, but the file carries no geometry, OSM identifiers, timestamp or attribution. Ingestion still labelled every station `dataSource: "osm-verified"`. That claim could not be checked, so it is now labelled `hubs-json` with `provenance.verifiable: false`.
- `afis_local` had 0 stations and 0 rail edges, which is why the OR-Tools run returned `NO_NETWORK`.
- A nationwide extract was already on disk: `C:\Users\Admin\Downloads\india-261025.osm.pbf`. It is 1.6 GB, from Geofabrik, with data timestamp **2026-10-25T21:21:21Z**, replication sequence 4947, written by osmium 1.16.0. Nothing was downloaded except the parser library.

**Data protection:**
- **Backup of `afis_local`:** `C:\Users\Admin\Downloads\afis_backups\afis_local_2026-10-26_before-network`. One canonical Extended-JSON file per collection, plus index definitions and a manifest. Each file's count was checked against the live collection. Tool: `afis-backend/scripts/backup-local-db.js`, which is read-only on the source. The backup contains password hashes and refresh tokens, so keep it private.
- **Isolated database `afis_network_dev`:** a clone of `afis_local` (88 bookings, 300 wagons, all collections and indexes). The same tool's `--clone` refuses a target that already has collections. The network was loaded **only** into this copy.
- **`afis_local`** (the screenshot data) still has 0 stations and 0 edges. Nothing was reset, reseeded or dropped, and screenshot baselines are unchanged.

**Extraction** (`afis-ml/tools/osm_rail_network.py`, pyosmium 4.3.2 from `afis-ml/requirements-network.txt`; three streaming passes, 99 s):

| Item | Result |
|---|---|
| Track ways `railway=rail` | 99,712 kept. 106 excluded as explicit non-1676 mm gauge, 8 heritage/tourism. Abandoned, disused, construction and proposed lines are never `railway=rail` |
| Track nodes | 865,516 (990,189 references). 0 missing from the extract, 0 outside the valid area, 0 duplicate way or node ids |
| Graph | Contracted to 139,449 junction/endpoint nodes and 160,917 edges. 3,494 parallel duplicates merged (shortest kept). 585 components, and **all 23 hubs are in the same one** |
| Stations (final run) | Open main-line stations only: 9,321 station points and 208 station areas (`railway=station/halt`, or `public_transport=station` + `train=yes`). Excluded: stations under construction, proposed or disused, and metro/monorail/tram stations. Also 2,514 train stop positions, used only when no station element matches. All 23 hubs matched: 20 by station code, 1 by **former** code (Mumbai: BCT is now MMCT; Mumbai Central carries `old_ref=BCT`), 1 by name (Coimbatore → Coimbatore North, CBF), 1 by name on a stop position (Mysuru → Mysore Junction, mapped only as platform stop positions). Varanasi now matches Varanasi Junction (BSB, mapped as an area). Every match is snapped within 0.08 km of mapped broad-gauge track |
| Corridors | **33 of 33** have a mapped path, with distance, simplified geometry (about 200 m tolerance), ways used and gauge composition (untagged-gauge track 0–18.8 km per corridor). 0 unreachable |
| Differences from `hubs.json` | Five corridors differ by more than 15% and are flagged: Nagpur–Pune 645 → 885.2 km, Nagpur–Hyderabad 489 → 584.7, Hyderabad–Vijayawada 275 → 322.5, Bhopal–Lucknow 500 → 584.6, Bhopal–Nagpur 338 → 389.0. Also Pune–Hyderabad 519 → 596.6 (+15.0%) and Surat–Ahmedabad 265 → 229.8 (−13.3%). The mapped paths follow the main lines through the expected junctions (list below); they are not detours or snapping artefacts. The `hubs.json` values were **not** changed |

**Why the flagged corridors differ (junctions on the mapped path, from OSM station codes):**

| Corridor | Mapped path |
|---|---|
| Nagpur–Pune 885.2 km | Nagpur, Wardha, Pulgaon, Badnera, Akola, Jalamb, Bhusaval, Jalgaon, Pachora, Chalisgaon, Manmad, Puntamba, Daund chord, Pune |
| Nagpur–Hyderabad 584.7 km | Nagpur, Majri, Tadali, Manikgarh, Peddapalli, Kazipet, Secunderabad, Hyderabad |
| Hyderabad–Vijayawada 322.5 km | Hyderabad, Secunderabad, Nadikudi, New Piduguralla, Guntur, Vijayawada |
| Bhopal–Lucknow 584.6 km | Bhopal, Bina, Lalitpur, Jhansi, Ait, Kanpur (Bhimsen), Unnao, Lucknow |
| Bhopal–Nagpur 389.0 km | Bhopal, Itarsi, Nagpur |
| Pune–Hyderabad 596.6 km | Pune, Daund, Kurduvadi, Hotgi, Kalaburagi, Wadi, Vikarabad, Hyderabad |
| Surat–Ahmedabad 229.8 km | Surat, Kosamba, Ankleshwar, Bharuch, Vadodara, Anand, Nadiad, Ahmedabad |

**Snapping caveats:** hub coordinates in `hubs.json` are city points, not stations, so the matched station can lie away from them: Mumbai Central 13.3 km, Visakhapatnam 8.6 km, Bilaspur 4.0 km, Surat 4.0 km. Distances run between the matched stations, never from the city point. Coimbatore uses Coimbatore North (CBF): OSM has no station element for Coimbatore Junction (CBE), only stop positions, and the name match finds CBF first. Map lines are simplified to about 200 m; distances are measured on the full track (the drawn line is 1–5 km shorter).

The output is `afis-backend/data/network/osm-india-rail-network.json` (186 KB). It records the source file, provider, data timestamp, replication sequence, generator, **ODbL attribution**, the filters used, the per-hub match evidence, the hub-to-hub distance matrix and the validation counts. It also carries the caveat that this is **mapped railway infrastructure, not a verified operational route** (no capacity, electrification, signalling, train paths, possessions or permissions).

**Loading** (`dev-local.js --ingest-network --network-file <snapshot>` → `ingestOsmSnapshot`):
- **Validation first:** schema version, timestamp, OpenStreetMap attribution and ODbL licence, hub names and codes, OSM node ids, coordinates inside the valid area, distances, LineString geometry, duplicate corridors in either direction. Any problem rejects the whole file and nothing is written.
- **Stations:** take the OSM station location (`dataSource: openstreetmap`, plus an `osm` block: node id, name, codes, match method, distances, timestamp, attribution). Unmatched hubs keep their `hubs.json` values and say so.
- **Edges:** written in both directions with geometry and `provenance` (`source: openstreetmap`, data timestamp, attribution, licence, snapshot file, method, declared distance, deviation, gauge km, ways). `verifiable: true`, and **`operationalRouteVerified: false` always**.
- **Never created:** edges for unreachable corridors (they are reported in the job record).
- **Safe to repeat:** idempotent upserts; unrelated edges are untouched.
- **Result on `afis_network_dev`:** 23 stations (23 from OSM), 66 rail edges, 0 unreachable.

**Allocation validated on `afis_network_dev`** (API on :5021 against that database; runs stored as *pending*, nothing applied):

| Check | Result |
|---|---|
| Network-wide OR-Tools run (final snapshot) | **OPTIMAL** (was NO_NETWORK). 81 moves, 0 stations without rail edges. Empty movement 78,203.6 km vs 99,074.6 km greedy baseline. 28,951 t unmet among the modelled pending requests: the model's 100-wagon cap was reached and 7 container requests have no modelled wagon type. All reported, none hidden |
| Run scoped to AFIS-261024-A76QMEA (500 t cement, Bengaluru → Ahmedabad) | **OPTIMAL**: 9 moves, 0 t unmet. All 9 wagons are recorded as *available* BCNA: 2 at Bengaluru (0 km), 4 from Mysuru (138.3 km), 3 from Chennai (358.8 km). Loaded path 1,911.4 km, Bengaluru–Hyderabad–Pune–Mumbai–Surat–Ahmedabad |
| Planning vs solver distances | **Equal for all 9 moves.** The run and the plan carry the same network fingerprint |
| Allocation page for the same demand | Planning option 9 × BCNA, 1,850.1 km (3 Mysuru + 4 Chennai). OR-Tools option 9 × BCNA, 1,629.6 km (4 Mysuru + 3 Chennai). The difference is the wagon choice, not the distances: the solver picked WGN-0220, whose maintenance falls due on 29 Oct, before the trip ends. The planning assessment excludes it, and the OR-Tools row now says so |

**Distance consistency (resolved 26 Oct 2026, afternoon).** Planning, allocation insights, proposals, the request analysis's delivery check and the OR-Tools run now use **one network**, `services/planningNetwork.ts`:
- **Source:** the active `RailEdge` records when any are stored (the solver's input), otherwise the `hubs.json` corridors.
- **Station names:** normalised with the solver's `stationKey`.
- **Rounding:** totals rounded to 0.1 km like the solver's matrix.
- **Plan label:** every plan carries `network` (source, label, data date, attribution, fingerprint).
  - The first assumption line names it.
  - With mapped OSM track, the UI shows "Distances: mapped OpenStreetMap railway track (data as of …)", the caveat that it is not an authorised route, and the ODbL attribution.
  - With `hubs.json` the wording is unchanged.
- **OR-Tools runs:** each run records its network. An OR-Tools option built on a different network (or an unrecorded one) is labelled on the allocation page.
- **Still on `hubs.json`, labelled:** the Route Optimization page, tariffs, the digital twin and the AI re-route, so existing tariffs and screens do not change.

**Provenance corrections (no "verified" claim for mapped or configured data):**
- **Route results:** `routeOptimizationService` returned `routeProvenance: 'verified-rail', isFullyVerified: true` for every `hubs.json` route. It now returns `'network-graph'` with `isFullyVerified: false`.
- **Tariffs:** the distance source `'verified-rail'` is now `'network-graph'`. Records already stored keep their old value.
- **`hubs.json` edges:** ingested as `distanceSource: 'estimated'`. The file's own "osm-derived" claim cannot be checked, and 5 corridors are over 15% off mapped track. That claim is kept as `provenance.declaredDistanceSource`.
- **`Station` default:** the `dataSource` default is now `'unrecorded'` (was `'osm-derived'`).
- **Help texts:** "real track distances", "authentic railway graph topology" and the 22/31 counts are corrected to 23 hubs and 33 configured corridors.
- **Solver labels:** the solver's `verified-local` (0 km, same station) is shown as "already recorded at the origin (0 km)".

**Tests:**
- `afis-ml/tests/test_osm_rail_network.py`, **2/2** on a synthetic extract: gauge and heritage exclusions, abandoned track ignored, code and name matching, a station with only metre-gauge track reported instead of snapped to distant track, path distance, geometry, unreachable corridor, attribution. ML suite **77/77**.
- `networkIngest.test.ts`, **8/8** (4 existing + 4 new): `hubs.json` labelled as configuration; snapshot loaded with provenance and geometry in both directions; unmatched hub keeps its configured values; idempotent and leaves unrelated edges alone; an invalid snapshot is rejected as a whole with every problem listed and nothing written.

- Afternoon follow-up:
  - `test_osm_rail_network.py` now also covers: a closer station under construction and a monorail station with the hub's code are never matched; a former code (`old_ref`); and a name-matched stop position whose platform `ref` is not taken as a station code.
  - `networkIngest.test.ts` **10/10**: a hub no longer matched drops the earlier OSM station; former code kept; an unknown match method rejects the file.
  - New `planningNetwork.test.ts` **6/6**:
    - plan distances equal the solver matrix on stored edges;
    - `hubs.json` fallback, with unchanged wording;
    - edges ingested from `hubs.json` have the same fingerprint as the fallback;
    - mixed and unrecorded sources are labelled;
    - OR-Tools rows on another network, or an unrecorded one, are labelled;
    - a solver-picked wagon due for maintenance is flagged.
  - Frontend: a RouteFeasibility test for the OSM label, caveat and attribution.

**Files:**
- **New:**
  - `afis-ml/tools/osm_rail_network.py`, `afis-ml/tools/__init__.py`, `afis-ml/requirements-network.txt`, `afis-ml/tests/test_osm_rail_network.py`
  - `afis-backend/scripts/backup-local-db.js`, `afis-backend/data/network/osm-india-rail-network.json`
  - `afis-backend/src/services/planningNetwork.ts`, `afis-backend/src/__tests__/planningNetwork.test.ts`
  - `afis-frontend/src/components/operations/analysis/NetworkSourceNote.tsx`
  - `docs/SETUP_WINDOWS.md`
- **Changed (backend):**
  - `scripts/ingest-network.ts`, `scripts/dev-local.js` (`--network-file`)
  - models `RailEdge.ts` (`provenance`), `Station.ts` (`osm`, match methods, default), `OptimizationRun.ts` (`network`)
  - `controllers/optimizationController.ts`
  - services `bookingPlanService.ts`, `allocationService.ts`, `decisionRecommendationService.ts`, `operatorQueueService.ts`, `routeOptimizationService.ts`, `tariffService.ts`
  - tests `networkIngest`, `spatialWeatherRouting`, `tariffService`
- **Changed (frontend):**
  - `RouteFeasibility.tsx`, `WagonPositioning.tsx`, `AlternativesTable.tsx`, analysis/allocation `types.ts`, `derive.ts`
  - pages `WagonAllocation.tsx`, `RequestWorkspace.tsx`
  - help texts in `RouteOptimization.tsx`, industry `Booking.tsx` and `Dashboard.tsx`
  - `analysis.test.tsx`
- **Repository:** `.gitignore` (`*.osm.pbf`).

## Wagon Allocation geographic map (26 Oct 2026): **implemented & tested**

The schematic canvas plot on the Wagon Allocation page is replaced by a geographic Leaflet map (`WagonGeoMap.tsx`). The shared schematic `NetworkMap` used on other pages is unchanged.

**Layers:**
- **Basemap:** OpenStreetMap standard tiles. Shown dark by a client-side filter, or standard, or none.
- **Railway track:** the mapped track of the 33 hub corridors from AFIS's OpenStreetMap extract (stored rail edges, else the repository snapshot), in violet.
- **Station dots and labels:** every located AFIS station.
- **Wagon markers:** one per station.
  - Each shows the number of records and a ring split by status (eligible, under inspection, committed, available-not-eligible).
  - Markers that would overlap merge into clusters; selecting a cluster zooms in.

**Controls:** basemap, railway track, OpenRailwayMap overlay (off), station labels, status filters, zoom to India, zoom to station (opens its popup), zoom to corridor. Selecting a corridor line also zooms to it. The popup shows station, counts by status, total, last recorded time, source (AFIS records, not FOIS), "not live tracking", and the OSM element with how it was matched (linked to openstreetmap.org).

**Positions (`GET /api/operations/allocation/map-layers`, `stationGeographyService.ts`):**
- **Order:** an OSM-located station record in this database first, then the validated repository snapshot. Otherwise the hub is reported as **unmapped** with the reason. The `hubs.json` city point is never used.
- **Off-network locations:** recorded locations that are not network stations (the 19 "En route …" locations, 49 records) are listed under the map as "Not on the map … without a verified position".
- **Coverage today:** all 23 hubs are located on both `afis_local` (snapshot) and `afis_network_dev` (database records). No hub is unmapped.

**Tile terms checked (26 Oct 2026):**
- **OSMF tile policy:** interactive viewing only, visible attribution, valid Referer (set to `strict-origin-when-cross-origin`). No bulk or offline prefetch. The URL is configurable for a self-hosted or contracted server.
- **OpenRailwayMap:** free only for public, free-of-charge apps; non-public apps such as this portal only for development with few requests. So it is off unless `VITE_ENABLE_OPENRAILWAYMAP=true`, and the track layer uses AFIS's own extract.
- **CARTO dark tiles:** now need an API key, so they are not used.
- **Automated runs:** e2e runs start with `VITE_MAP_TILES=off`, so they fetch no OSM tiles.

**Verification:**
- **Pixel placement:** in the browser, at zoom 6 with no clusters, all 21 wagon markers sit within 0.67 px of the Web-Mercator projection of their stored coordinates (whole-pixel rounding).
- **Served coordinates:** equal to the database records on `afis_network_dev` (23/23) and to the snapshot on `afis_local` (23/23).
- **Tiles:** load from `tile.openstreetmap.org` (6 tiles at India zoom); 33 track lines plus 23 station dots are drawn; the attribution is visible; no console errors.
- **Database:** `afis_local` still has 0 station records.

**Tests:**
- **Backend:** `stationGeography.test.ts` **4/4** (snapshot placement, never the city point, database records preferred, one track line per corridor, unmapped with the reason, invalid or missing snapshot). `allocation.test.ts` extended (status groups, last recorded time, operator-only map layers).
- **Frontend:** `geoMap.test.tsx` **7/7** (join and unmapped reasons, pixel clustering, status ring, markers, track, attribution, status filters, tile-failure notice, failed layer request). Vitest **33/33**.
- **Browser workflow:** e2e **7/7**; the Wagon Allocation workflow now also checks the map, markers, track and caveat.
- **Screenshots:** 12/13. Unchanged, `operations-dashboard` still fails from the 30-day window drift.

**Files:**
- **New:** `afis-backend/src/services/stationGeographyService.ts`, `afis-backend/src/__tests__/stationGeography.test.ts`, `afis-frontend/src/components/operations/allocation/{WagonGeoMap.tsx, geo.ts, geoMap.test.tsx}`.
- **Changed:**
  - backend: `allocationService.ts` (per-station `other`, `onNetwork`, `lastRecordedAt`), `allocationController.ts`, `operationsRoutes.ts`, `config/env.ts` (`NETWORK_SNAPSHOT_FILE`), `allocation.test.ts`
  - frontend: `WagonLocations.tsx`, allocation `types.ts`, `index.css` (scoped `.afis-geo-map` styles), `package.json` (`leaflet` 1.9.4, `@types/leaflet`), `.env.example`, `playwright.e2e.config.ts`, `tests/wagon-allocation.spec.ts`
  - docs: `docs/SETUP_WINDOWS.md`

**Not changed in that step:** the schematic maps in the positioning and route panels. They were converted in the project-wide step below.

## Project-wide geographic maps, both portals (26 Oct 2026, afternoon): **implemented & tested**

**Pages reviewed and outcome:**

| Portal | Page | Map | Data (API) | When data is missing |
|---|---|---|---|---|
| Industry | Dashboard `/industry` | **Added.** The company's bookings by origin and destination; planned path of up to 6 approved or in-transit bookings | `/geo/activity/mine` (company scope), `/geo/path?from&to` | "No booking records yet"; unmapped places listed |
| Industry | Booking `/industry/booking` | **Added.** Click a station to set origin, then destination; candidate path with planning distance and mapped length | `/geo/stations`, `/geo/path?from&to` | Stations without a located position (e.g. Solapur) are flagged and cannot be routed |
| Industry | Tracking `/industry/tracking` | **Replaced** (was an animated "train"). Planned path plus recorded tracking events at their stations, numbered by time; subtitle now "not live tracking" | `/geo/path`, booking `trackingEvents` | Events at unknown places listed, not placed |
| Industry | Company | None | No geographic data (no geocoding of addresses) | — |
| Operator | Dashboard `/operations` | **Replaced.** Layers: recorded wagons by status, open demands by origin, rake records | `/geo/activity/operations` | Unmapped (en route) locations listed |
| Operator | Demand Management | **Added.** Open demand by origin station (all open requests, records not forecasts); the region bar chart is kept | `/geo/activity/operations` | Empty state |
| Operator | Wagons | **Replaced.** Station-level stock with status / type / zone / fitness filters; a selected wagon's recorded location history, numbered | `/operations/allocation/wagons`, `/wagons` | Unmapped list; "no recorded location history" |
| Operator | Rake Formation | **Added.** Available wagons and rake records; a selected proposed group's assembly origin and positioning paths | `/wagons`, `/rakes`, `/geo/path` | Groups without a rake record have no assembly origin (stated) |
| Operator | Routes | **Replaced.** All alternatives on mapped track, the selected one highlighted; planning distance and mapped length both stated when they differ | `/routes/alternatives` (planning network), `/geo/path` | Unmapped legs not drawn, listed |
| Operator | Simulation | **Replaced.** Scenario corridor and a labelled SIMULATED position at the playback progress | `/simulation/run`, `/geo/path` | "Run the simulation to place the simulated position" |
| Operator | Request analysis, Wagon Allocation | **Replaced** the positioning and route panels | plan, `/geo/path` | Unmapped origin or source flagged |
| Operator | Alerts | None | Alerts carry no station (0 of 11 records) | — |
| Operator | Analytics, AI Control | None | Charts and recommendations; forecasts cover one station | — |
| Operator | Approvals inbox | None | A list; each request opens the mapped analysis | — |
| Public | Login, Register | Unchanged decorative schematic | No data; a real basemap would fetch tiles for every anonymous visitor | — |

**Shared foundation (`afis-frontend/src/components/map`):**
- `GeoMap`: the OSM basemap (configurable; dark display by default, standard on the light industry pages).
- Track: the mapped OSM track, fetched for the viewport and simplified for the zoom.
- Stations: located OSM stations (popup gives the OSM element and how it was matched).
- Controls and states: station search, zoom to India and to a corridor, labels, legend, wheel zoom only after a click, notices for missing data, tile or API failures and unmapped stations. A clear fallback replaces the map if Leaflet cannot start (never a schematic).
- Layers: `CountLayer` (clustered counts with category rings), `PathLayer` (mapped legs only; unmapped legs reported), `PointsLayer`.
- Loading: views are code-split (`LazyMaps.tsx`); Leaflet is a separate 162 KB chunk.

**Backend:**
- `geoService.ts`: stations, track, viewport and zoom simplification, path geometry, alias resolution through hubs.json codes and aliases only.
- `geoActivityService.ts`, `geoController.ts`, `routes/geoRoutes.ts` (mounted at `/api/geo`): bbox and zoom validated; at most 40 path stations; private cache headers.
- `stationGeographyService.ts` now uses `geoService`.
- `routeController` `/routes/optimize` and `/routes/alternatives` now compute on the planning network, the same as the planning assessment and OR-Tools. Their `dataSource` names that network instead of "Indian Railways distance graph", and they return `network` and `pathStations`.

**Also corrected while integrating (invented or overclaimed figures):**
- Digital twin: hard-coded "predicted" delays, congestion and outcomes are replaced by the simulation's own values, labelled simulated.
- Rake formation: the hard-coded "92% load optimization" is replaced by recorded capacity, and the toast now says groups are proposed, not confirmed.
- Industry: "Live Shipment Map" / "Real-time freight monitoring" now say "recorded data, not live tracking".
- Tracking and digital twin no longer post to `/routes/optimize` (which saves a Route record) just to draw a line.

**Tests:**
- **Backend:** new `geo.test.ts` **8/8** (auth by role, bbox and zoom validation, viewport filtering and simplification, unmapped legs never drawn, from/to on the planning network, route endpoints on stored OSM edges, operator activity, company-scoped industry activity). Full Jest **1091 passed, 0 failed, 6 skipped** (77 suites passed, 1 skipped).
- **Frontend:** new `map.test.tsx` **9/9** plus the allocation map tests on the new endpoints; Vitest **42/42**.
- **Browser workflow:** e2e **7/7**, now also checking the industry dashboard, booking and tracking maps, the operator dashboard map (customers get 403), and the request-analysis route and positioning maps. No unhandled errors.
- **Screenshots:** **13/13**, twice.
  - Tiles are answered with a blank tile inside the spec (no requests to OSM tile servers).
  - The operator recommendations (30-day and 7-day windows) come from a recorded fixture.
  - The 9 screens that gained a map were reviewed side by side and their baselines updated; the 4 other baselines were not touched.
- **ML:** **77/77**.

## Datasets and external data sources (26 Oct 2026, evening): **implemented & tested; IMD and FOIS/CRIS await access**

Details, findings and row counts: [DATASET_INTEGRATION.md](DATASET_INTEGRATION.md); sources and
licences: [DATA_SOURCES.md](DATA_SOURCES.md).

- **Registry and imports:** `services/datasets/` (registry, CSV reader, parsers, importer,
  data.gov.in API client, history service), CLI `dev-local.js --datasets …`, collections
  `dataset_registry`, `dataset_import_runs`, `historical_freight_stats` (additive). Idempotent,
  validated, staged then published, roll-back per dataset.
- **API:** `GET /api/datasets`, `/api/datasets/history/freight`, `/api/datasets/providers` (any
  signed-in user), `/api/datasets/:id/runs` (operators); `GET /api/weather/history/:station`.
- **Portals:** operator Analytics (historical statistics with sources, data-source status, honest
  booking and demand charts; the invented velocity curve removed); industry dashboard (national
  loading trend with its source).
- **Fixes:** Mandi resource no longer used as freight data; no current-date fill-ins in the
  data.gov.in parser; weather uses the current hour (GMT handled) and reports "unavailable" instead
  of made-up values; credentials masked in `runGovSyncNow.ts`.
- **Adapters:** IMD (disabled, 401 without an account), FOIS/CRIS (disabled; fixture provider for
  tests only, every record marked mock).
- **Coverage:** `afis-ml/tools/osm_rail_coverage.py` measured the national OSM extract (9,529
  stations, 133,826 km of mapped track); AFIS plans on 23 hubs (0.24%).

**Tests:**
- Backend Jest, full run: 1,117 passed, 32 failed, 6 skipped. All 32 failures were in 5 suites
  where the in-memory MongoDB crashed under memory pressure (`fassert() failure`, exit code 14,
  ECONNRESET; the machine has 7.9 GB RAM and was also running two API and two UI servers). Those 5
  suites re-run on their own: 42/42 passed. New: `datasets.test.ts`, updated `dataGovIn`,
  `weather`, `spatialWeatherRouting`, `analyticsController` tests.
- Frontend Vitest: 51/51 (new `datasets.test.tsx`, 9 tests). Types and lint clean for the changed files.
- ML pytest: 79/79 (new `test_osm_rail_coverage.py`).
- Browser check on `afis_network_dev`: both portals show the published statistics with their
  sources; live Open-Meteo forecast and archive calls verified.
- **Not run after these changes:** the browser workflow suite (a new test was added to
  `operator-workflow.spec.ts`) and the screenshot suite. The operations-analytics and
  industry-dashboard screens changed on purpose; their baselines need review before updating
  (the analytics screen now uses recorded fixtures, `tests/fixtures/analytics-dashboard-operations.json`
  and `demand-predict-mumbai.json`, because its charts depend on the current date).

## Phase 5 — Commercial and operational execution: **partial**

- Offers and acceptance are done.
- Dispatch and delivery work. **Fixed a pre-existing defect:** both always failed on a real database because the audit actions `DISPATCH`/`DELIVER` were missing from the AuditLog enum.
- **Verified tariff data:** Blocked (external). The engine uses an AFIS demo rate table; verified figures need the official Railway Board rate circulars.
- **Payments (Razorpay test mode):** implemented and tested with mocked provider calls (see Priority 5). Blocked from a real sandbox run until Razorpay test keys and a webhook secret are supplied.
- **Closure and reconciliation:** implemented & tested (delivered → closed).
- Loading, weighing, official documentation (RR, GST invoices): Not started / blocked on the official process.

## Phase 6 — Real railway data: **blocked (external)**

| Dependency | What unblocks it |
|---|---|
| FOIS / CRIS wagon inventory, movement, rake and train events | Authorised CRIS API access and network connectivity |
| Live GPS / RFID | Authorised telemetry feed |
| Official tariff tables | Railway Board rate circulars or an authorised tariff service |

Current mode: operator-entered, CSV-imported, and seeded demo data, labelled `operator-entered` / `simulated`.

## Phase 7 — Automation and exception management: **partial**

Done:
- Notification dedupe
- Idempotent decisions and discrepancies
- Invalid-transition and conflicting-decision protection

- Follow-up job for delayed options (`offerFollowUpService.ts`): expires offers past their deadline, sends reminders, and re-evaluates waiting bookings. It runs in-process on an interval. It scans the stored state each time, so a missed run is caught up on the next one. Tested in `offerFollowUp.test.ts`.

Not yet started:
- Durable job processing on a queue (survives restarts across several API instances), ETA recalculation and escalation

## Phase 8 — Testing and production readiness: **partial**

- **Windows:** dependency installation verified.
- **Migrations:** verified on a real replica set. Fixed a pre-existing index defect (`sparse` + `partialFilterExpression` on three User indexes).
- **Isolated browser tests:** `playwright.e2e.config.ts` starts its own API (:5002) and UI (:8081) against `afis_e2e`, which `scripts/e2e-backend.js` drops, seeds and migrates on every run. `playwright.win32.config.ts` now runs only the screenshot spec against `afis_local`, so workflow tests can no longer change what is screenshotted.
- **CI:** gains a Redis install step. Not run, since there is no remote and no Git.
- Backups/restore, monitoring and rollback not yet verified on this machine (no Docker).

---

## Local stack (never touches Atlas or the keys in `.env`)

```bash
node afis-backend/scripts/local-mongo.js              # replica set on 127.0.0.1:27018, data in .local-data/
node afis-backend/scripts/dev-local.js --seed         # demo data (random; seed once)
node afis-backend/scripts/dev-local.js --migrate      # indexes, booking references, company records
node afis-backend/scripts/dev-local.js                # API on :5001
npm --prefix afis-frontend run dev                    # UI on :8080

# Browser workflow tests on their own stack (needs only local-mongo.js running).
# Ports default to API :5002 / UI :8081; override when those are taken (E2E_EVIDENCE=1 saves screenshots):
cd afis-frontend && npx playwright test -c playwright.e2e.config.ts
# e.g. PowerShell: $env:E2E_API_PORT='5012'; $env:E2E_UI_PORT='8082'; npx playwright test -c playwright.e2e.config.ts
# Screenshot comparison on the local stack above:
cd afis-frontend && npx playwright test -c playwright.win32.config.ts
```

`dev-local.js` also accepts `LOCAL_DB_NAME` (must match `afis_*`), `LOCAL_BACKEND_PORT`, `LOCAL_FRONTEND_URL`, `ENABLE_DEV_OUTBOX` and `ENABLE_SCHEDULED_JOBS` (set `false` for the screenshot backend). `--ingest-network` loads stations and rail edges from hubs.json; the ML service runs with `afis-ml\.venv-win\Scripts\python.exe -m uvicorn main:app --port 8000` (from `afis-ml`).

## Known defects and concerns (open)

- `afis-backend/.env` in the distributed zip contains live credentials (Atlas, AWS, API keys). **Rotate them.**
- The global Jest setup fakes transactions on a standalone server. Only `bookingWorkflow.test.ts` proves atomicity.
- The freightController unit tests use `preferredDate: '2026-12-31'`. They will start failing once that date is in the past or outside the 90-day window: another calendar-dependent test.
- `afis_local` contains bookings that e2e runs wrote before isolation existed. They are now part of the screenshot reference. Run the screenshot backend with `ENABLE_SCHEDULED_JOBS=false`, otherwise alerts change the reference.
- **No working email transport** (see "Email delivery (SMTP) verification"). Emails are recorded by the stub, not delivered, and `EMAIL_MODE=smtp` currently fails every send.
- `afis_local` has no stations or rail edges loaded (`--ingest-network` not run there), so the network allocation run returns `NO_NETWORK` on the local stack.
- Payments have not been exercised against Razorpay's real sandbox (no test keys). The webhook URL must be registered in the Razorpay dashboard with the webhook secret.
- The tracking map's route lookup returns 404 locally (no routing service configured), so the map draws the station network without a route line.
- Companies created by migration carry over each user's company text and existing verification status. Users with no company name get an `individual` company record and are asked on the Company page to add one.
- `GET /api/wagons` passes the `status` query value straight into the filter (mongoSanitize strips `$` operators, but values are not validated).
- Git is not installed. Checkpoints are folder copies in `Downloads/afis_checkpoint_*`.
- Port 5002 (the e2e default) is held on this machine by an unrelated `node server.js` process, which was left alone. The e2e runs here used `E2E_API_PORT=5012` / `E2E_UI_PORT=8082`.
- Phones: the app-wide sidebar now starts collapsed below 768 px. The other pages were not individually reviewed at phone width.
