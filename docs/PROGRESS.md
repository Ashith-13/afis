# AFIS Project Progress & Status Tracker

This document tracks progress across all implementation phases for the AFIS project. In accordance with Rule R9, this file is updated with every commit and read at the start of every session.

---

## 1. Phase Status Table

| Phase | Description | Status | Completed Date | Commit / Notes |
| :--- | :--- | :--- | :--- | :--- |
| **0A** | **Audit and Plan** | **Completed** | 2026-10-10 | Created `docs/MIGRATION_PLAN.md` & `docs/PROGRESS.md` |
| **0B** | **Baselines** | **Completed** | 2026-10-11 | 15/15 contract tests passing; 13 visual baseline snapshots captured and passing |
| **1** | Secrets, Config, and Cleanup | **Completed** | 2026-10-11 | Zod config, untrack `.env`, delete IRCTC/ORS/archive/OTel/modelRegistry, Redis optional, 13/13 visual & 15/15 contract pass |
| **2** | MongoDB Atlas, Models & Migrations | **Completed** | 2026-10-11 | Commit `e69554e`: Models, 2dsphere & TTL indexes, idempotent migrations, demo seeding safeguards, ACID transactions |
| **3** | Authentication & Security Hardening | **Completed** | 2026-10-11 | Commit `9a978dc`: Privilege escalation prevention, refresh token rotation, cookie/lockout, rate limits, create-admin CLI, 13/13 visual & 15/15 contract pass |
| **4** | Real Data Ingestion (Weather, OSM, data.gov.in) | **Completed (Pending Approval)** | 2026-10-12 | Open-Meteo polling/TTL, verified railway topology CLI, data.gov.in Zod hardening, deleted `realRailwayData.ts`, `docs/DATA_SOURCES.md` |
| **5** | ML Service (`afis-ml`) & Node Integration | Pending | — | FastAPI service (ETS/SARIMAX, OR-Tools, SimPy), Node `mlClient` integration |
| **6** | Wire Every Page to Real Data (UI Frozen) | Pending | — | End-to-end page integration, remove `Math.random` fallbacks, CSV wagon import |
| **7** | Tests, CI/CD, Containers & Deployment | Pending | — | Playwright smoke tests, Dockerfiles, docker-compose, GitHub Actions CI/CD |
| **8** | Final Verification Report | Pending | — | DoD checklist verification, grep scans, produce `docs/FINAL_REPORT.md` |

---

## 2. Completed Items

### Phase 0A (Completed: 2026-10-10)
- Read and analyzed the entire repository and `docs/MASTER_PROMPT.md`.
- Completed comprehensive audits of:
  - All 15 frontend pages and shared components (`NetworkMap`, `AIRecommendationsPanel`, `AIInsightBanner`).
  - Backend controllers, services, models, middlewares, jobs, routes, and utilities.
  - All occurrences of `Math.random()` and hardcoded/fabricated data in frontend and backend.
  - Security gaps: privilege escalation via `POST /api/auth/register`, missing logout revocation, hardcoded demo login credentials.
- Created `docs/MIGRATION_PLAN.md` containing:
  - Full matrix of pages, components, endpoints, and data provenance.
  - Complete list of files to delete (23 files), modify (24 files), and create (27 files).
  - List of all `Math.random()` locations and hardcoded values.
  - Expected JSON response shapes for all frontend endpoints.
  - Identified risks, constraints, and mitigations.
- Created `docs/PROGRESS.md` to track project phases.

### Phase 0B (Completed: 2026-10-11)
- Captured full-page visual baseline screenshots of all 15 pages in `afis-frontend/tests/visual-baseline/`.
- Recorded JSON contract snapshots for all frontend-called endpoints in `afis-backend/tests/contracts/`.
- Implemented and verified `afis-backend/src/__tests__/contracts.test.ts` (15 of 15 passing tests against `mongodb-memory-server`).
- Fixed Mongoose model registration in test environment (`afis-backend/src/__tests__/setup.ts`) ensuring `populate()` references resolve cleanly without changing production code.

### Phase 1 (Completed: 2026-10-11)
- **Secrets & Configuration:**
  - Created single Zod-validated configuration module in `afis-backend/src/config/env.ts` with fail-fast validation, $\ge 32$-character JWT secret requirements, and test environment fallbacks.
  - Migrated every application module in `afis-backend/src` to import `env` from `src/config/env.ts` instead of directly accessing `process.env`.
  - Configured `afis-backend/.env.example` and created `afis-frontend/.env.example` with placeholders only (no secrets committed, `FRONTEND_URL=http://localhost:8080`, `PORT=5001`).
  - Added `.env*` exclusion to `afis-backend/.gitignore` and `afis-frontend/.gitignore` while preserving `.env.example`.
- **Feature Deletions (Dead code & mock systems):**
  - Completely removed IRCTC/PNR tracking (`irctcService`, `irctcController`, `irctcRoutes`, `irctcPolling`, tests, and `RAPIDAPI_*` references).
  - Removed OpenRouteService usage for railway routing (`ORS_API_KEY`, API calls, elevation enrichment; preserved hardcoded railway distances to maintain exact responses).
  - Removed Model Registry and pseudo A/B testing (`modelRegistry.ts`, `modelRegistryService.ts`, tests, and API routes).
  - Removed AWS S3 archival (`archiveService.ts`, tests, and `ARCHIVE_*` / `AWS_*` variables).
  - Removed OpenTelemetry tracing (`afis-backend/src/tracing/`).
  - Removed database backup/restore shell scripts and GitHub Actions workflows (`backup.yml`, `restore-test.yml`).
  - Removed obsolete Grafana dashboards (`afis-ai-ml.json`, `afis-business-kpis.json`, `afis-security.json`; retained `afis-system-health.json`).
  - Removed unused frontend mock data (`afis-frontend/src/data/mockData.ts`, `afis-frontend/src/services/realRailwayData.ts`).
- **Redis Optionality:**
  - Redis made fully optional; application functions seamlessly in single-instance mode without Redis running. Documented single-instance limit in `env.ts`, `redis.ts`, `socketServer.ts`, `rateLimiter.ts`, and `cacheService.ts`.
- **Temporary Stubs:**
  - `afis-backend/src/services/realRailwayData.ts` kept as a temporary stub with `// TODO: removed in Phase 4` because `routeOptimizationService.ts` and `demandPredictionService.ts` still import `REAL_STATION_DISTANCES`. Target removal: **Phase 4**.
- **Verification:**
  - TypeScript compilation: `tsc --noEmit` passed cleanly for both backend and frontend (0 errors).
  - API Contracts: All 15 contract tests in `afis-backend/src/__tests__/contracts.test.ts` passed (15/15).
  - Full Test Suite: Backend test failures reduced from 172 failures (in 23 suites) down to 119 failures (in 20 suites) with ZERO new test failures compared to baseline.
  - Visual Baselines: All 13 Playwright visual regression snapshots passed (13/13) without `--update-snapshots`.

### Phase 2 (Completed: 2026-10-11)
- **Database Models & Schemas:**
  - Created 10 new Mongoose models: `Station` (with 2dsphere index on `location`, code unique), `RailEdge` (compound `{ from: 1, to: 1 }` index), `WeatherSnapshot` (7-day TTL index on `fetchedAt`), `RefreshToken` (TTL index on `expiresAt`), `FreightStat`, `Forecast`, `ModelRun`, `OptimizationRun`, `SimulationRun` (`dataSource: "simulated"`), `JobRun`.
  - Updated existing models: `User` (`failedLogins`, `lockedUntil`), `Wagon` (aligned enum with official IR types: `BOXN`, `BCNA`, `BFNSM`, etc., added `currentStation` with pre-save sync), `Alert` (unique sparse `dedupeKey`), `FreightRequest` (`assignedWagons`, `optimizationRunId`, `trackingEvents`).
  - Created `afis-backend/src/models/index.ts` barrel file exporting all models and types.
- **Idempotent Migrations & Seeding:**
  - Implemented `afis-backend/src/migrations/migrate.ts` (`npm run migrate`) to synchronize indexes idempotently across all 18 collections without data loss or duplicate errors.
  - Hardened `afis-backend/src/utils/seedData.ts` (`npm run seed:demo`) with strict guards refusing execution if `NODE_ENV=production`. Verified production startup path does not invoke seed logic.
- **Application ACID Transactions:**
  - Wrapped `approveFreight` in `freightController.ts` in Mongoose transaction session for atomic approval, route assignment, and wagon/rake allocation.
  - Wrapped `createRake` and `assignWagonsToRake` in `rakeController.ts` in Mongoose transaction sessions for atomic wagon status updates and rake formation.
  - Explicit error handling without silent non-transactional fallback.
- **Documentation & Verification:**
  - Created `docs/ATLAS_SETUP.md` covering cluster tiering, least-privilege DB users, IP allowlists, connection strings, and backups.
  - Created `afis-backend/src/__tests__/migrations.test.ts` testing double migration execution and index creation idempotence.
  - Verified `MongoMemoryReplSet` commit/rollback in `afis-backend/src/__tests__/verifyReplSet.ts`.
  - TypeScript checks: `tsc --noEmit` passed cleanly for backend and frontend.
  - API Contracts: All 15 contract tests in `afis-backend/src/__tests__/contracts.test.ts` passed (15/15).

### Phase 3 (Completed: 2026-10-11)
- **Authentication & Security Hardening:**
  - Enforced public registration restriction exclusively to `role: 'industry'` (ignores or prevents attempted privilege escalation to operator/admin).
  - Implemented account lockout defense: 5 consecutive failed login attempts locks the account for 15 minutes (HTTP 423), reset on successful login.
  - Implemented family-based rotating refresh tokens with SHA-256 hashed storage in MongoDB `refresh_tokens` and token reuse detection (revokes entire token family upon reuse attempt).
  - Set HTTP-only secure cookie for `refreshToken` with SameSite protection while preserving response JSON body contract shapes.
  - Hardened logout endpoint to accept authenticated or unauthenticated sessions, revoking refresh tokens and clearing HTTP-only cookies.
  - Implemented recursive `mongoSanitize` middleware stripping `$` and `.` operators from request bodies, queries, and parameters across all routes.
  - Created controlled administrator/operator creation CLI (`afis-backend/scripts/create-admin.ts`, `npm run create-admin`) with bcrypt cost 12 hashing and interactive/CLI inputs without hardcoded credentials.
- **Frontend Authentication Hardening:**
  - Updated `afis-frontend/src/api/axiosConfig.ts` with `withCredentials: true`, fallback to port 5001, and automatic refresh-and-retry 401 response queue.
  - Hooked Sign Out in `afis-frontend/src/components/layout/AppLayout.tsx` to call `/api/auth/logout`, clear local storage tokens, and redirect without modifying frozen visual UI.
- **Verification:**
  - TypeScript compilation: `tsc --noEmit` passed with 0 errors across backend and frontend.
  - API Contracts: All 15 contract tests passed (15/15).
  - Security Integration Tests: All 8 tests in `afis-backend/src/__tests__/security.test.ts` passed (8/8).
  - Visual Baselines: All 13 Playwright visual snapshots passed (13/13) without `--update-snapshots`.

---

## 3. Files Changed in Current Phase (Phase 3)

- **Created (3):**
  - CLI: `afis-backend/scripts/create-admin.ts`
  - Middleware: `afis-backend/src/middleware/mongoSanitize.ts`
  - Tests: `afis-backend/src/__tests__/security.test.ts`
- **Modified (8):**
  - Backend App & Config: `afis-backend/package.json`, `afis-backend/src/app.ts`, `afis-backend/src/utils/jwt.ts`
  - Backend Auth: `afis-backend/src/controllers/authController.ts`, `afis-backend/src/routes/authRoutes.ts`
  - Frontend Auth: `afis-frontend/src/api/axiosConfig.ts`, `afis-frontend/src/components/layout/AppLayout.tsx`
  - Progress: `docs/PROGRESS.md`
- **Deleted (0):** None.

---

## 4. Key Architectural & Technical Decisions

1. **Strict UI Freeze (R1):** No changes to component structure, styling, or routing. Visual components will only reflect real data states using existing `Skeleton` and `Alert` components.
2. **Deterministic Data Only (R3/R4):** Zero tolerance for `Math.random()` in application paths. Digital twin simulations will use explicit, stored seeds (`dataSource: "simulated"`).
3. **Decoupled Python ML Microservice (`afis-ml`):** Complex optimization (OR-Tools) and time-series forecasting (ETS/SARIMAX/XGBoost) are offloaded to a dedicated FastAPI service with circuit-breaker protection in Node.js.
4. **Atlas Database & Transactions (R5):** Critical state transitions (approval + rake assignment, wagon movement) will execute within MongoDB ACID transactions.
5. **No Secrets in Source Control (R6):** All configuration strictly validated via `afis-backend/src/config/env.ts` (Zod), halting startup if variables are missing or secrets are weak.
6. **Optional Redis & Single-Instance Mode:** Cache and pub/sub gracefully fall back to in-memory mode when Redis is unconfigured or unavailable.
7. **Idempotent Migrations:** Migrations sync schemas and collection indexes via `Model.syncIndexes()`, ensuring zero data loss and safe multiple runs.

---

## 5. Open Issues & Blockers

- 20 test suites (119 individual tests) remain failing due to pre-existing application bugs/unmocked dependencies (documented with causes in `docs/MIGRATION_PLAN.md`).
- Real railway network graph integration and removal of `realRailwayData.ts` scheduled for Phase 4.

---

## 6. Exact Next Step

**Phase 2 -> Phase 3 Hand-off:**
- Phase 2 complete and verified. Awaiting user approval to commit: `"phase 2: mongodb atlas, models, migrations, and transactions"`.
- Next Phase: **Phase 3 (Authentication & Security Hardening)**:
  - Fix registration privilege escalation, implement refresh token rotation with family revocation, account lockout, rate limiting.
