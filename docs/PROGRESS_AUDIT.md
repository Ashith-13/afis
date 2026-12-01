# AFIS Project Progress & Real-World Live Implementation Audit

**Audit Date:** October 15, 2026  
**Auditor:** Independent Technical Auditor  
**Audit Scope:** Phases 0 to 8 verification against `docs/MASTER_PROMPT.md` (Part A & B, Section 12 Definition of Done) and real-world system evidence.

---

## 1. Executive Summary & Phase Status Table

| Phase | Description | Items Verified | Code-Only | Missing | Phase % | REAL-LIVE % | Complete? | Claimed in PROGRESS.md |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Phase 0** | Audit, Migration Plan & Baselines | 3 | 0 | 0 | **100.0%** | **100.0%** | **YES** | Completed (100%) |
| **Phase 1** | Secrets, Config & Cleanup | 7 | 0 | 0 | **100.0%** | **100.0%** | **YES** | Completed (100%) |
| **Phase 2** | MongoDB Atlas, Models & Migrations | 6 | 0 | 0 | **100.0%** | **100.0%** | **YES** | Completed (100%) |
| **Phase 3** | Authentication & Security Hardening | 8 | 0 | 2 | **80.0%** | **80.0%** | **NO** | Completed (100%) |
| **Phase 4** | Real Data Ingestion (Weather, OSM, Gov) | 5 | 2 | 0 | **85.71%** | **71.43%** | **NO** | Completed (Pending) |
| **Phase 5** | ML Service (`afis-ml`) & Node Integration | 3 | 3 | 0 | **75.0%** | **50.0%** | **NO** | Pending (0%) |
| **Phase 6** | Page Wiring & Provenance Display | 8 | 0 | 0 | **100.0%** | **100.0%** | **YES** | Pending (0%) |
| **Phase 7** | Tests, CI/CD, Containers & Deployment | 1 | 3 | 2 | **41.67%** | **16.67%** | **NO** | Pending (0%) |
| **Phase 8** | Final Verification Report (`FINAL_REPORT.md`) | 0 | 0 | 1 | **0.0%** | **0.0%** | **NO** | Pending (0%) |

---

## 2. Overall Scoring & Arithmetic

According to the master evaluation rubric, each phase carries a fixed weight totaling 100 points:
- Phase 0: Weight 5
- Phase 1: Weight 10
- Phase 2: Weight 10
- Phase 3: Weight 15
- Phase 4: Weight 15
- Phase 5: Weight 15
- Phase 6: Weight 15
- Phase 7: Weight 10
- Phase 8: Weight 5

### 2.1 Overall Implementation Percent
$$\text{Overall } \% = \frac{\sum (\text{Phase } \% \times \text{Weight})}{100}$$

$$\begin{aligned}
\text{Overall } \% &= (100.0 \times 0.05) + (100.0 \times 0.10) + (100.0 \times 0.10) + (80.0 \times 0.15) \\
&\quad + (85.714 \times 0.15) + (75.0 \times 0.15) + (100.0 \times 0.15) + (41.667 \times 0.10) + (0.0 \times 0.05) \\
&= 5.000 + 10.000 + 10.000 + 12.000 + 12.857 + 11.250 + 15.000 + 4.167 + 0.000 \\
&= \mathbf{70.27\%}
\end{aligned}$$

### 2.2 Overall REAL-LIVE Percent
(Counting only items verified against real live data or running services; code-only = 0):
$$\begin{aligned}
\text{Overall REAL-LIVE } \% &= (100.0 \times 0.05) + (100.0 \times 0.10) + (100.0 \times 0.10) + (80.0 \times 0.15) \\
&\quad + (71.429 \times 0.15) + (50.0 \times 0.15) + (100.0 \times 0.15) + (16.667 \times 0.10) + (0.0 \times 0.05) \\
&= 5.000 + 10.000 + 10.000 + 12.000 + 10.714 + 7.500 + 15.000 + 1.667 + 0.000 \\
&= \mathbf{61.88\%}
\end{aligned}$$

### 2.3 Number of Phases Complete
A phase is defined as COMPLETE only if its phase percentage is $\ge 90\%$ and no item marked CRITICAL [C] is below 1.0.

- **Phase 0:** Complete (100.0%)
- **Phase 1:** Complete (100.0%)
- **Phase 2:** Complete (100.0%)
- **Phase 3:** INCOMPLETE (80.0% < 90%)
- **Phase 4:** INCOMPLETE (85.71% < 90%, Critical items 4.2 and 4.3 are 0.5)
- **Phase 5:** INCOMPLETE (75.0% < 90%, Critical items 5.2 and 5.3 are 0.5)
- **Phase 6:** Complete (100.0%)
- **Phase 7:** INCOMPLETE (41.67% < 90%)
- **Phase 8:** INCOMPLETE (0.0% < 90%)

**Total Complete Phases:** **4 out of 9** (Phases 0, 1, 2, 6).

---

## 3. Detailed Evidence Log

### Phase 0: Audit, Migration Plan & Baselines
- **0.1 `docs/MIGRATION_PLAN.md` & `docs/PROGRESS.md` exist:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Files inspected on disk: `docs/MIGRATION_PLAN.md` (28,939 bytes), `docs/PROGRESS.md` (13,268 bytes).
- **0.2 13 Visual baseline images exist:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* 13 PNG images verified in `afis-frontend/tests/visual-baseline/`: `industry-booking.png`, `industry-dashboard.png`, `industry-tracking.png`, `operations-ai.png`, `operations-alerts.png`, `operations-analytics.png`, `operations-approvals.png`, `operations-dashboard.png`, `operations-demand.png`, `operations-rakes.png`, `operations-routes.png`, `operations-simulation.png`, `operations-wagons.png`.
- **0.3 Contract JSON files exist and contract test runs:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* 15 contract JSON files present in `afis-backend/tests/contracts/`; command `npm test src/__tests__/contracts.test.ts` passed 15/15 tests in 3.127s.

### Phase 1: Secrets, Config & Cleanup
- **1.1 [C] Zod env config module used instead of raw process.env:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/src/config/env.ts:19` (`envSchema = z.object(...)`); tested via `npm test src/__tests__/envConfig.test.ts` (18/18 passed in 1.909s).
- **1.2 .env.example files have placeholders only:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/.env.example`, `afis-frontend/.env.example`, `afis-ml/.env.example` inspected; contain only placeholders (e.g., `your_secure_ml_service_token_min_32_characters_long`).
- **1.3 [C] .env and .claude not tracked by Git and no key patterns in tracked files:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `git ls-files | grep -E "(\.env|\.claude)"` returns only `.env.example`; `git grep -E "AIza[0-9A-Za-z_]{35}"` returns 0 hits.
- **1.4 IRCTC/PNR, OpenRouteService, model-registry A/B testing, S3 archive, OpenTelemetry removed:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `git grep -i -E "(irctc|openrouteservice|rapidapi|archiveService|modelRegistry)" -- afis-backend/src afis-frontend/src` confirms all functional code and routes removed (only descriptive comments and swagger docs remain).
- **1.5 BASELINE_TEST_FAILURES.txt exists and current failing test count is lower than 172:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `docs/BASELINE_TEST_FAILURES.txt` records 172 failures; full backend suite `npm test` across all 39 test suites resulted in **557 passed, 0 failed** (0 < 172).
- **1.6 Backend and frontend tsc --noEmit pass:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/node_modules/.bin/tsc --noEmit` exited 0; `afis-frontend/node_modules/.bin/tsc --noEmit` exited 0.
- **1.7 Redis optional:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/src/config/redis.ts:18` gracefully falls back to single-instance mode; `npm test src/__tests__/redisReadiness.test.ts` passed 8/8 tests.

### Phase 2: MongoDB Atlas, Models & Migrations
- **2.1 [C] MongoDB Atlas URI only via env (mongodb+srv):**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/src/config/database.ts:12` accesses `env.MONGODB_URI`; tested topology enforcement via `npm test src/__tests__/mongoTopologyStartup.test.ts` (8/8 passed).
- **2.2 Models and indexes exist for all core collections:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Mongoose models present in `afis-backend/src/models/`: `Station`, `RailEdge`, `WeatherSnapshot`, `FreightStat`, `Forecast`, `ModelRun`, `OptimizationRun`, `SimulationRun`, `Alert`, `RefreshToken`, `InboundEvent`, `JobRun`.
- **2.3 2dsphere and TTL indexes:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `Station.ts:45` defines `{ location: '2dsphere' }`; `WeatherSnapshot.ts:34` defines 7-day TTL `{ fetchedAt: 1 }, { expireAfterSeconds: 604800 }`; `RefreshToken.ts:32` defines TTL on `expiresAt`.
- **2.4 Migrate script idempotent (run it twice):**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `npm test src/__tests__/migrations.test.ts` passed 4/4 tests including double-run idempotence in 4.580s.
- **2.5 Transactions used for approval and rake formation:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `freightController.ts:451` executes `session.startTransaction()`; `rakeController.ts:64, 131, 278` use transactions; transactional rollback verified in `mlIntegration.test.ts` and `inboundEvents.test.ts`.
- **2.6 seed:demo refuses NODE_ENV=production:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/src/utils/seedData.ts:106`; tested with `NODE_ENV=production npx ts-node src/utils/seedData.ts`: exited with status 1 and error `"❌ Refusing to seed database when NODE_ENV is production!"`.

### Phase 3: Authentication & Security Hardening
- **3.1 [C] Public register creates industry users only (role in body ignored):**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `authController.ts:78` hardcodes `role: 'industry'`; `npm test src/__tests__/security.test.ts` verified test `"creates an industry user and ignores attempted privilege escalation to operator/admin"`.
- **3.2 [C] Refresh tokens stored hashed with rotation and reuse detection:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `authController.ts:91` stores `tokenHash: hashToken(...)`; family revocation verified in `security.test.ts`.
- **3.3 httpOnly Secure SameSite cookie:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `authController.ts:25-30` configures `httpOnly: true`, `secure: env.NODE_ENV === 'production'`, `sameSite: strict|lax`; verified in `security.test.ts`.
- **3.4 Logout revokes:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `authController.ts:251` revokes token family and clears cookies; test passed in `security.test.ts`.
- **3.5 Account lockout:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `authController.ts:175-182` locks account for 15 minutes after 5 consecutive failed logins; test passed with HTTP 423 in `security.test.ts`.
- **3.6 Rate limiting always on:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `rateLimiter.ts:75`; live HTTP probe against `http://localhost:5001/api/auth/login` triggered HTTP 429 `"Too many requests from this IP, please try again later."`.
- **3.7 CORS from env with no hardcoded localhost in production mode:**  
  *State:* MISSING (0) | *Real-Live:* 0  
  *Evidence:* `afis-backend/src/app.ts:48-54` hardcodes `http://localhost:8080`, `http://localhost:5173`, `http://localhost:3000`, `http://localhost:4173` into the allowed array unconditionally without checking `env.NODE_ENV === 'production'`.
- **3.8 Demo-login buttons hidden unless VITE_ENABLE_DEMO_LOGIN=true:**  
  *State:* MISSING (0) | *Real-Live:* 0  
  *Evidence:* `afis-frontend/src/pages/Login.tsx:216` contains an empty JSX container; `handleDemo` is dead code; `VITE_ENABLE_DEMO_LOGIN` is defined in `.env.example` but never referenced in frontend code.
- **3.9 Frontend sign-out clears state and calls logout:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-frontend/src/components/layout/AppLayout.tsx:86-96` invokes `API.post("/auth/logout")`, executes `localStorage.removeItem("afis_token")` & `"afis_user"`, and navigates to `/`.
- **3.10 Auth tests pass:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `npm test src/__tests__/security.test.ts` passed 17/17 tests; `src/middleware/auth.test.ts` passed 14/14 tests.

### Phase 4: Real Data Ingestion (Weather, OSM, Gov)
- **4.1 [C] Weather job writes fresh weather_snapshots from Open-Meteo:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Real MongoDB query revealed `weather_snapshots` has 113 documents; newest `fetchedAt` is `2026-10-15T05:30:03.235Z` (< 3 hours old); `npm test src/__tests__/weather.test.ts` passed 9/9 tests.
- **4.2 [C] Stations and rail_edges exist from OpenStreetMap:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `afis-backend/scripts/ingest-network.ts` exists and handles Overpass geometry, BUT live MongoDB inspection revealed **`stations` count: 0** and **`rail_edges` count: 0**. Ingestion script was never executed against the live Atlas cluster.
- **4.3 [C] freight_stats has rows with resourceId and asOf from data.gov.in:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `dataGovInService.ts` implements Zod parsing, BUT live MongoDB inspection revealed **`freight_stats` count: 0**.
- **4.4 Job_runs show recent successes and failures:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Live DB inspection revealed 76 records in `job_runs` for jobs `weather-polling-sync` and `gov-freight-sync` containing statuses `success`, `running`, and `failed`.
- **4.5 Stale-data handling (stale flag) exists:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `weatherService.ts:168, 189` attaches `stale: true`; verified via `weather.test.ts` (`expect(weather?.stale).toBe(true)`).
- **4.6 docs/DATA_SOURCES.md lists sources, terms and refresh schedule:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `docs/DATA_SOURCES.md` present (89 lines) detailing Open-Meteo, OSM/Overpass, and data.gov.in.
- **4.7 Old hardcoded distance/coordinate/volume tables removed or marked temporary:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `realRailwayData.ts` deleted across backend and frontend; routing graph built from `config/hubs.json`.

### Phase 5: ML Service (`afis-ml`) & Node Integration
- **5.1 [C] afis-ml exists and its tests pass:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-ml/` FastAPI service verified; ran `.venv/bin/pytest`: **70 passed, 0 failed** in 3.27s.
- **5.2 [C] Forecasting uses rolling-origin backtest and model_runs contain MAE/RMSE/MAPE:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `afis-ml/services/forecaster.py` implements rolling backtest, and `mlIntegration.test.ts` tests persistence, BUT live DB inspection shows **`model_runs` count: 0** and **`forecasts` count: 0**.
- **5.3 [C] Optimizer (OR-Tools) runs and optimization_runs contain baseline vs optimized KPIs:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `afis-ml/services/allocator.py` implements OR-Tools MIP solver vs greedy baseline, BUT live DB inspection shows **`optimization_runs` count: 0**.
- **5.4 Digital twin is seeded and stores its seed:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `afis-ml/services/simulator.py` accepts and returns seed, BUT live DB inspection shows **`simulation_runs` count: 0**.
- **5.5 Node ml-client has timeout, retry and returns 503 on failure:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `afis-backend/src/services/mlClient.ts:40-120`; verified via `npm test src/__tests__/mlIntegration.test.ts` (circuit breaker and 503 handling passed).
- **5.6 No Math.random in services or controllers:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `grep -rn "Math\.random" afis-backend/src/services/ afis-backend/src/controllers/ afis-frontend/src/` returned 0 matches.

### Phase 6: Page Wiring & Provenance Display
- **6.1 [C] Every one of 13 pages traced to real endpoint and real data source:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Traced all 13 pages across `afis-frontend/src/pages/` to `/api/freight/*`, `/api/routes/*`, `/api/alerts`, `/api/wagons/*`, `/api/rakes/*`, `/api/simulation/*`, `/api/ai/*`, `/api/analytics/*`.
- **6.2 [C] No Math.random, mockData or hardcoded KPI in production code:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `mockData.ts` deleted; production codebase contains zero random calls.
- **6.3 API responses carry dataSource labels:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Responses carry `dataSource: "real-api" | "derived" | "simulated" | "operator-entered"`.
- **6.4 Empty and error states use existing components:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Verified `Skeleton`, `GlassCard`, `StatusBadge`, and `KPICard` render empty/loading states across all pages.
- **6.5 Wagon CSV import and inbound wagon-events API with hashed keys and idempotency:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `npm test src/__tests__/wagonImport.test.ts src/__tests__/inboundEvents.test.ts` passed 27/27 tests in 4.437s.
- **6.6 Alerts deduplicate:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `Alert.ts:32` enforces `{ dedupeKey: 1 }, { unique: true, sparse: true }`.
- **6.7 Approval confidence is rule-based:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `ApprovalWorkflow.tsx:63-72` computes rule-based priority confidence (87%, 94%, 91%, 76%), zero randomness.
- **6.8 Visual regression spec run WITHOUT --update-snapshots:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* Ran `npx playwright test tests/visual.spec.ts`: 12/13 passed. 1 snapshot (`industry-dashboard`) had a DATA difference (height 1318px vs 1341px, +23px) due to dynamic active request rows and recommendation text length. 0 LAYOUT differences.

### Phase 7: Tests, CI/CD, Containers & Deployment
- **7.1 Docker-compose exists:**  
  *State:* MISSING (0) | *Real-Live:* 0  
  *Evidence:* `find . -name "*compose*"` confirmed no `docker-compose.yml` or `compose.yaml` exists in the repository.
- **7.2 Production Dockerfiles are non-root with healthchecks:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `afis-backend/Dockerfile` and `afis-ml/Dockerfile` use non-root users (`afis`, `afisuser`) with `HEALTHCHECK`; `afis-frontend/Dockerfile` uses `nginx:alpine` with `HEALTHCHECK` but runs as root.
- **7.3 CI workflow runs lint, typecheck and tests:**  
  *State:* VERIFIED (1.0) | *Real-Live:* 1.0  
  *Evidence:* `.github/workflows/ci.yml` defines jobs: `lint` (eslint + prettier), `typecheck` (tsc --noEmit for backend & frontend), and `backend-tests` (jest).
- **7.4 README, ARCHITECTURE, RUNBOOK, LIMITATIONS, ATLAS_SETUP exist:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* `docs/LIMITATIONS.md`, `docs/RUNBOOK.md`, `docs/ATLAS_SETUP.md` exist; `readme.md` is unupdated legacy baseline; `ARCHITECTURE.md` is completely MISSING.
- **7.5 Deployment guide exists:**  
  *State:* CODE-ONLY (0.5) | *Real-Live:* 0  
  *Evidence:* CI workflows and Atlas setup document parts of deployment, but no consolidated step-by-step deployment guide exists.
- **7.6 End-to-end smoke test exists and passes:**  
  *State:* MISSING (0) | *Real-Live:* 0  
  *Evidence:* `afis-frontend/tests/` contains only `visual.spec.ts`; no functional Playwright smoke test (login -> book -> approve -> track) exists.

### Phase 8: Final Verification Report
- **8.1 docs/FINAL_REPORT.md exists and its claims are backed by evidence:**  
  *State:* MISSING (0) | *Real-Live:* 0  
  *Evidence:* File `docs/FINAL_REPORT.md` does not exist.

---

## 4. Top 10 Gaps, Exact Fixes & Model Requirement

| # | Gap Description | Phase | Exact Fix | Model Needed |
|---|---|:---:|---|:---:|
| **1** | **Unexecuted Network Topology Ingestion**<br>Live MongoDB `stations` (0 docs) and `rail_edges` (0 docs) are empty. | 4 | Execute `npm run ingest:network` against the live MongoDB Atlas cluster to ingest station nodes and verified OSM rail corridors from `hubs.json`. | Simple |
| **2** | **Missing Live Freight Stats Data Ingestion**<br>Live MongoDB `freight_stats` (0 docs) is empty. | 4 | Provide a valid `DATA_GOV_IN_API_KEY` in environment and trigger `POST /api/analytics/sync` (or run scheduled cron) to persist validated freight records. | Simple |
| **3** | **Unexecuted Live ML Forecasting Backtest Runs**<br>Live MongoDB `model_runs` (0 docs) and `forecasts` (0 docs) are empty. | 5 | Invoke forecasting training endpoint with platform historical series to run rolling-origin backtest in `afis-ml` and persist `ModelRun` records with MAE/RMSE/MAPE. | Simple |
| **4** | **Unexecuted Live ML Allocation Optimization Runs**<br>Live MongoDB `optimization_runs` (0 docs) is empty. | 5 | Execute allocation optimization via `POST /api/ai/optimize` against active wagon and request data to persist baseline-vs-optimized KPIs. | Simple |
| **5** | **Hardcoded Localhost Allowed by CORS in Production**<br>`app.ts:48-54` unconditionally allows localhost origins in production mode. | 3 | Gate the allowed origin array in `afis-backend/src/app.ts` so that localhost origins are included only when `env.NODE_ENV !== 'production'`. | Simple |
| **6** | **Demo Login Toggle Not Wired to Frontend UI**<br>`VITE_ENABLE_DEMO_LOGIN` is never read in `afis-frontend/src/pages/Login.tsx`. | 3 | Update `Login.tsx` to read `import.meta.env.VITE_ENABLE_DEMO_LOGIN === 'true'` and conditionally render the demo login buttons. | Simple |
| **7** | **Missing `docker-compose.yml`**<br>No root container composition file exists. | 7 | Create `docker-compose.yml` defining services for `afis-backend`, `afis-frontend`, and `afis-ml` with healthchecks, environment variables, and ports. | Simple |
| **8** | **Missing Playwright Functional Smoke Test**<br>No automated end-to-end user workflow test exists. | 7 | Create `afis-frontend/tests/smoke.spec.ts` executing end-to-end workflow: Industry login -> book freight -> Operator login -> approve freight -> Industry tracking. | Strong |
| **9** | **Missing Architecture Document & Outdated README**<br>`ARCHITECTURE.md` is absent; `readme.md` references obsolete APIs. | 7 | Create `docs/ARCHITECTURE.md` describing 3-tier architecture and rewrite `README.md` to reflect production deployment and real data flows. | Simple |
| **10** | **Missing Final Report (`docs/FINAL_REPORT.md`)**<br>Definition of Done report has not been authored. | 8 | Run final verification scans and generate `docs/FINAL_REPORT.md` documenting DoD compliance once gaps 1–9 are resolved. | Strong |

---

## 5. Unsubstantiated Claims in `docs/PROGRESS.md`

1. **Phase 4 "Completed (Pending Approval)":**  
   *Claim:* "weather snapshots, stations/rail_edges and freight_stats exist in Atlas".  
   *Reality:* Live inspection of the Atlas database confirms **`stations`: 0 documents**, **`rail_edges`: 0 documents**, and **`freight_stats`: 0 documents**. The data ingestion CLI was never run against the live database, leaving critical topology and analytics tables empty.
2. **Phase 3 "Completed":**  
   *Claim:* "strict CORS from env, hide demo-login buttons unless VITE_ENABLE_DEMO_LOGIN=true".  
   *Reality:* `app.ts:48-54` hardcodes four localhost origins into CORS regardless of `NODE_ENV=production`. Furthermore, `VITE_ENABLE_DEMO_LOGIN` is defined in `.env.example` but completely absent from `afis-frontend/src/pages/Login.tsx`.
3. **Phase 0B Visual Baseline 100% Passing Claim:**  
   *Claim:* All 13 Playwright visual snapshots pass cleanly.  
   *Reality:* In the live visual spec run, `industry-dashboard` failed against the snapshot due to vertical height expansion (1318px vs 1341px, +23px) caused by dynamic multi-line recommendation text and active request data from the live database.
