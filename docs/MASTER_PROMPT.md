# AFIS: MASTER PROMPT FOR ANTIGRAVITY IDE (Gemini)

How to use this file:
1. Open the AFIS repo in Antigravity.
2. Paste **PART A** (the master prompt) first, as the standing instructions for the whole project.
3. Then paste the **phase prompts in PART B one at a time**, in order. Do not move to the next phase until the "Done when" checks pass.
4. Do all of this on a Git branch (`git checkout -b production-real`) and commit after every phase.

---

# PART A: MASTER PROMPT (paste this first)

## 0. ROLE

You are a senior full-stack engineer (15+ years) with AI/ML integration experience. You are converting an existing demo project, **AFIS (AI-Driven Freight Intelligence System)**, into a **production-grade freight decision-support platform** that uses only real data sources, real algorithms and a real MongoDB Atlas database. Work autonomously, but phase by phase, and report after each phase.

## 1. WHAT THE REPO IS TODAY

- `afis-frontend/`: React 18 + Vite + TypeScript + Tailwind + shadcn/ui + Recharts + Framer Motion + socket.io-client. Two portals: Industry (Dashboard, Booking, Tracking) and Operations (Dashboard, Demand, Wagons, Rake Formation, Routes, Simulation, AI Control, Analytics, Alerts, Approvals). Dark theme for Operations.
- `afis-backend/`: Node + Express + TypeScript + Mongoose, JWT auth (roles: industry, operator, admin), socket.io, node-cron jobs, Redis (optional), Prometheus metrics, Swagger, Jest tests.
- Existing services: route optimization (Dijkstra + Yen on a hardcoded distance table), demand prediction (linear regression + seasonal factors), delay prediction, congestion forecast, wagon demand forecast, digital twin, data.gov.in sync, IRCTC PNR polling, model registry/A-B testing, S3 archive.
- Known problems found in review (you must fix all of them):
  1. `afis-backend/.env` contains real-looking API keys and short JWT secrets. They must be treated as leaked: remove from the repo, rotate, and use `.env.example`.
  2. `POST /api/auth/register` accepts `role` from the request body, so anyone can register as `operator` or `admin`. Critical privilege-escalation bug.
  3. Frontend "Sign Out" only navigates to `/`; it does not clear the token or call logout. Backend logout does not actually revoke refresh tokens.
  4. Login page has hardcoded demo credentials (`industry@afis.com / industry123`, `operator@afis.com / operator123`).
  5. Fabricated values: `Math.random()` is used for displayed numbers in `Analytics.tsx`, `DemandManagement.tsx`, `demandController.ts` (confidence), `wagonDemandForecastService.ts`, and `digitalTwinService.ts` (stops, delays, speed).
  6. `src/data/mockData.ts` exists (currently unused) and `seedData.ts` creates fake industries, wagons and requests.
  7. IRCTC PNR polling (`irctcService`, `irctcController`, `irctcRoutes`, `jobs/irctcPolling`) is a **passenger** ticket feature wired into freight tracking. It does not belong in a freight system.
  8. OpenRouteService is called with the `driving-car` profile (road routing) for a railway system. Railway distances come from a hardcoded table of unverified numbers.
  9. Rate limiting only applies when `NODE_ENV=production`; CORS allowlist includes localhost origins by default; DB URI points to localhost.
  10. "Forecasting" is a linear regression with fixed seasonal factors, and "AI" confidences/model registry/A-B testing are not backed by trained, validated models.

## 2. NON-NEGOTIABLE RULES

**R1. UI is frozen.** Do not change layout, components, styling, colors, fonts, spacing, routes, navigation, icons, page structure or copy of any existing page. You may only:
- change where data comes from (replace mock/random/hardcoded data with real API data);
- use the **existing** `Skeleton`, `Alert`, `Tooltip`, `StatusBadge`, `KPICard`, `GlassCard` components to show loading, empty and error states;
- show data provenance inside existing **Tooltip** components (no new layout elements);
- make the demo-login buttons visible only when `VITE_ENABLE_DEMO_LOGIN=true` (default false in production). This is the only visible-behavior change allowed.

**R2. Preserve API response shapes.** Every endpoint the frontend calls today must keep returning the same JSON shape. If a field has no real source, return `null` (or an empty array) and make the UI render an existing empty state or "-". Never invent a value to fill a field.

**R3. No fabricated data.** Forbidden in production code: `Math.random()` for data, metrics, confidences or timestamps; hardcoded KPI numbers; fake users, wagons, requests or alerts; `mockData.ts`. Randomness is allowed only in a **seeded**, deterministic simulation (explicit seed stored with the run) and in tests.

**R4. Provenance on every data point.** Each stored/returned record carries `dataSource` with one of: `real-api` (weather, data.gov.in, OSM), `derived` (computed from real data), `operator-entered` (typed or uploaded by an authorized user), `simulated` (digital twin / model-estimated). Never present `simulated` data as live.

**R5. Honest scope (Tier 4 is OUT).** Do NOT build or fake: live GPS wagon/rake tracking, live FOIS integration, live indent feeds, real-time freight train positions, fully autonomous dispatch. Wagon location is **operator-entered movement events** (single update or CSV import). The system **recommends**; an operator **approves**. Where the repo claims "autonomous" in UI copy, leave the copy as is (UI frozen) but do not implement auto-execution without approval.

**R6. Secrets.** Never print, commit or log secrets. Create `.env.example` files with placeholder values only. Add `.gitignore` entries for `.env*`. Read config only through one validated config module (use `zod`) that fails fast at startup if a required variable is missing or weak (JWT secrets >= 32 random chars).

**R7. Work discipline.** After each phase: run `tsc --noEmit`, lint, tests and the app; fix everything; commit with a clear message; print a short report: files changed, files deleted, endpoints affected, tests added, anything blocked. If an external API/key is missing or a data.gov.in resource has an unexpected schema, **stop and report**. Do not fall back to made-up data.

**R8. Verify external facts.** Before relying on any external API (Open-Meteo, Overpass/OpenStreetMap, data.gov.in), read its current documentation and terms of use, respect rate limits, cache responses, and record the terms/licence/attribution in `docs/DATA_SOURCES.md`. Do not assume an API or resource ID exists; test it with a real request and handle failure.

## 3. FEATURES TO KEEP / ADD (Real-world scope only)

| # | Feature | Real data / algorithm | Where in UI |
|---|---|---|---|
| F1 | Weather monitoring + risk scoring | Open-Meteo forecast API per station lat/lon; rule-based risk score | Alerts, Routes, Simulation, Dashboards |
| F2 | Railway network graph (stations, links, distances) | OpenStreetMap (Overpass) station + rail geometry, stored in MongoDB | Routes, Booking, Network map |
| F3 | Historical freight analytics | data.gov.in freight datasets (national / zone / commodity), stored in `freight_stats` | Analytics, Demand, Dashboards |
| F4 | Demand forecasting with accuracy metrics | Python ml-service: ETS / SARIMAX / XGBoost, rolling backtest, MAE/RMSE/MAPE | Demand, Industry Dashboard, AI Control |
| F5 | Weather-aware route recommendation | Dijkstra + Yen k-shortest on the OSM graph with weather risk weights | Routes, Booking, Tracking |
| F6 | Alerts | Rules on F1, F4, F8 outputs, deduplicated, with Socket.io push | Alerts, Dashboards |
| F7 | Wagon inventory + movement history | Operator-entered / CSV import, full history | Wagons, Rake Formation |
| F8 | Wagon allocation + empty-run optimization | OR-Tools (min-cost flow / MIP) vs greedy baseline | AI Control, Approvals, Analytics |
| F9 | Yard/corridor congestion model | Computed from station capacity (operator-configured) and planned inbound rakes | Dashboards, Simulation |
| F10 | Digital Twin what-if | SimPy discrete-event simulation, seeded, scenarios: blockage, surge, closure, weather | Simulation |
| F11 | Performance comparison | Baseline vs optimized on identical inputs (empty-km, utilization, congestion index) | Analytics, AI Control |
| F12 | Freight booking, approval, tracking workflow | Real MongoDB workflow with transactions, tracking events from operator actions | Industry + Approvals |
| F13 | Auth, roles, audit | JWT access + rotating refresh tokens, RBAC, audit log | Login, all pages |

**REMOVE completely (code, routes, jobs, env vars, tests, docs):**
- IRCTC/PNR: `irctcService`, `irctcController`, `irctcRoutes`, `jobs/irctcPolling`, `RAPIDAPI_*` vars, related tests and Swagger entries.
- OpenRouteService usage for railway routing (and `ORS_API_KEY`).
- `afis-frontend/src/data/mockData.ts` and `afis-frontend/src/services/realRailwayData.ts` plus `afis-backend/src/services/realRailwayData.ts` (hardcoded distance/volume tables).
- Model-registry A/B testing (`ENABLE_AI_AB_TESTING`, `ml/modelRegistry*.ts`, related admin endpoints) unless re-implemented as a thin `model_runs` store (see section 6).
- S3 archive (`archiveService`, `ARCHIVE_*`, `AWS_*`) and the local backup shell scripts (replaced by Atlas Cloud Backup).
- OpenTelemetry tracing (`src/tracing/`, `OTEL_*`) unless needed; keep logging + `/health` + `/metrics`.
- Grafana dashboards `afis-security.json`, `afis-ai-ml.json`, `afis-business-kpis.json` if they depend on removed metrics (keep `afis-system-health.json`).
- All `Math.random` data fabrication listed in section 1.
- Seeded fake industries/wagons/requests in production paths. A separate `npm run seed:demo` may exist for local development only and must refuse to run when `NODE_ENV=production`.

## 4. TARGET ARCHITECTURE

```
React (Vite, UI unchanged)
   |  HTTPS + JWT (Authorization header)  +  Socket.io (JWT handshake)
Node/Express API (TypeScript)  --- MongoDB Atlas (mongodb+srv, TLS)
   |  jobs (node-cron): weather, data.gov.in sync, alerts, retrain
   |  internal HTTP + shared secret
Python ml-service (FastAPI):  /forecast  /train  /allocate  /simulate  /health
   libs: pandas, numpy, statsmodels, xgboost, scikit-learn, ortools, simpy, networkx
External (read-only):  Open-Meteo, Overpass/OSM, data.gov.in
```

Repo layout to produce:
```
afis-frontend/   afis-backend/   afis-ml/   docs/   docker-compose.yml   .github/workflows/
```

## 5. MONGODB ATLAS (REAL DATABASE SPEC)

Connection: `MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>/<db>?retryWrites=true&w=majority` via env only. Remove `MONGODB_REPLICA_SET` / manual TLS flags (Atlas handles them). Use Atlas database user with least privilege (readWrite on `afis` only), IP access list restricted to the hosts running the backend, and Cloud Backup enabled (M10+ for continuous backup; state this in docs).

Collections (Mongoose models, with indexes and validation):
- `users` (unique email, role enum, `isActive`, `lastLoginAt`, `failedLogins`, `lockedUntil`)
- `refresh_tokens` (userId, tokenHash, family, expiresAt TTL index, revokedAt, userAgent, ip)
- `stations` (name, code, aliases[], `location` GeoJSON 2dsphere, zone, `yardCapacity` operator-set, `dataSource`)
- `rail_edges` (from, to, distanceKm, `distanceSource`: `osm-derived` | `estimated`, geometry optional)
- `wagons` (wagonNumber unique, type, capacity, status, currentStation, nextMaintenanceDue, `locationHistory[]`)
- `rakes`, `routes`, `freight_requests` (keep existing fields; add `assignedWagons`, `optimizationRunId`, `trackingEvents[]`)
- `weather_snapshots` (stationId, forecastFor, precipMm, windKph, tempC, riskScore, fetchedAt; **TTL 7 days**)
- `freight_stats` (period, commodity, zone, tonnes, resourceId, fetchedAt, `asOf`)
- `forecasts` (series key, model, horizon, points[], intervals, `modelRunId`, createdAt)
- `model_runs` (task, algorithm, trainedAt, trainWindow, MAE, RMSE, MAPE, backtestFolds, status)
- `optimization_runs` (inputs hash, baseline KPIs, optimized KPIs, moves[], solverStatus, durationMs, createdBy)
- `simulation_runs` (scenario, seed, inputs, steps[], KPIs, `dataSource: "simulated"`)
- `alerts` (with `dedupeKey` unique-sparse, category, severity, status, relatedEntity)
- `audit_logs` (keep; TTL per retention policy)
- `job_runs` (jobName, startedAt, finishedAt, status, error) so operations can see sync health

Use MongoDB **transactions** for: booking approval + wagon/rake assignment, rake formation, optimization-apply. Create all indexes in a migration script (`npm run migrate`) that is idempotent.

## 6. FEATURE SPECIFICATIONS (what "done" means)

**F1 Weather.** Job every 30 min: for each active station, call Open-Meteo hourly forecast (batch coordinates where the API allows), store snapshot, compute `riskScore` 0-100 by a documented rule (precipitation mm/h, wind gust, thresholds in `config/riskThresholds.ts`). Expose `GET /api/weather/stations` and `GET /api/weather/corridor?from&to`. If the API fails, serve last snapshot with `stale: true` and age; never fabricate.

**F2 Network.** Script `npm run ingest:network`: curated hub list in `config/hubs.json` (name, aliases, approximate coordinates, zone). Query Overpass for the matching `railway=station` nodes (fair-use, cached, retries with backoff). Build the rail graph from OSM `railway=rail` ways for the corridors between hubs, snap hubs to the nearest rail node, compute shortest rail distances between adjacent hubs, store in `stations` + `rail_edges` with `distanceSource`. Any edge that cannot be derived is marked `estimated` (great-circle x documented circuity factor) and surfaced in a Tooltip. `GET /api/routes/stations/coordinates` returns real coordinates. `NetworkMap.tsx` keeps its look and now plots real lat/lon projected into its existing coordinate space (reuse existing projection code; do not redesign).

**F3 Freight analytics.** Keep and harden `dataGovInService`: introspect the dataset schema at runtime, map fields via explicit aliases, validate rows with zod, upsert into `freight_stats` with `resourceId`, `asOf`, `fetchedAt`. Daily cron + `POST /api/analytics/sync` (admin). If no API key / schema mismatch: record failure in `job_runs`, keep the previous data, raise a system alert.

**F4 Forecasting (ml-service).** `POST /forecast` with a series and horizon. Candidates: seasonal-naive, ETS (Holt-Winters), SARIMAX, XGBoost with lag/calendar features. Select by **rolling-origin backtest** (MAPE primary; also MAE, RMSE). Return forecast, 80/95% intervals, chosen model and metrics. Persist in `model_runs` + `forecasts`. Series shorter than 24 monthly points: use ETS/seasonal-naive only and mark `lowConfidence: true`. **Station-level demand** is forecast only from the platform's own `freight_requests`; if fewer than the configured minimum observations, return `insufficient_data` and let the UI show its empty state. "Confidence" shown in UI = `100 - MAPE` from the backtest (or null). Retrain when new `freight_stats` arrive and monthly on schedule.

**F5 Routing.** Replace the hardcoded graph with the `rail_edges` graph. Keep Dijkstra and Yen k-shortest. Edge weight = distanceKm x (1 + weatherPenalty) where `weatherPenalty` comes from the latest corridor risk score (documented formula). Keep the existing response shape (`path`, `totalDistance`, `totalTime`, `alternatives`, `geojson`). Transit time = distance / configurable average freight speed (`config`, default stated in docs) plus weather/congestion factors, labeled `derived`.

**F6 Alerts.** Rules: weather risk above threshold on a corridor with active/planned rakes; forecast surge versus trailing average above threshold; predicted station overload from F9; wagon maintenance due; approval SLA breach. Deduplicate with `dedupeKey`; auto-resolve when the condition clears; push over Socket.io to operators.

**F7 Wagons.** CRUD, `PUT /:id/location` (records event in `locationHistory` with user and timestamp), `POST /api/wagons/import` (CSV with validation and a dry-run mode). No GPS claims; UI labels remain as they are, Tooltip says "operator-updated".

**F8 Allocation optimizer (ml-service `/allocate`).** Inputs: available wagons by station and type, demand (approved + pending requests, optionally forecast), station capacity, distance matrix (shortest rail path from `rail_edges`), weather risk. Model: min-cost flow / MIP in OR-Tools. Objective: minimize empty wagon-km + penalty x unmet demand + risk penalty. Constraints: wagon type vs commodity compatibility, wagon capacity, station yard capacity. Also run a **greedy nearest-first baseline** on identical inputs. Output moves, KPIs for both, solver status/time. Persist in `optimization_runs`. Applying a plan requires operator approval (Approvals / AI Control actions) and writes through a transaction.

**F9 Congestion.** For each station and hour in the horizon: load = wagons present + planned inbound arrivals (from rake plans and routes) vs `yardCapacity`; index = load/capacity (0-100+). Fully deterministic; label `simulated/model-estimated`. Replace the current random-based congestion/delay numbers.

**F10 Digital Twin (ml-service `/simulate`).** SimPy discrete-event simulation of a rake along its route: stations, dwell, capacity queues, weather-risk speed factor, scenarios (route blockage, demand surge, station closure, weather). **Seeded** (seed stored). Return steps in the **existing `SimulationResult` shape** so `DigitalTwin.tsx` works unchanged; `dataSource: "simulated"`.

**F11 Comparison.** `GET /api/analytics/dashboard` serves real aggregates from MongoDB (requests by status, wagon utilization, empty-run %, forecast accuracy from `model_runs`, optimizer baseline-vs-optimized from `optimization_runs`). Remove all random fallbacks in `Analytics.tsx` and `DemandManagement.tsx`.

**F12 Booking/approval/tracking.** Booking validates stations against `stations`, computes route via F5. Approval flow shows an optimizer-derived recommendation text and a **rule-based** confidence (documented formula, not random). Tracking timeline = `trackingEvents` created by real state changes and operator updates; ETA = route time + current delay estimate, labeled `derived`.

**F13 Auth & security (see section 7).**

## 7. AUTH AND SECURITY REQUIREMENTS

- Public `POST /auth/register` creates **industry** users only (ignore any `role` in the body). Operators/admins are created by an admin endpoint or `npm run create-admin` (password from prompt/env, never hardcoded). No default passwords anywhere.
- Passwords: bcrypt cost 12, min length 10, breached/common password check optional; account lockout after repeated failures.
- Tokens: access token 15 min; refresh token rotation with reuse detection; store only **hashed** refresh tokens in `refresh_tokens`; refresh token in an `httpOnly; Secure; SameSite` cookie; `/auth/logout` revokes. Frontend: `axiosConfig.ts` handles 401 by calling `/auth/refresh` once, then retries; "Sign Out" clears local state **and** calls logout (UI stays the same).
- Socket.io: authenticate the handshake with the access token; rooms by role.
- RBAC via `roleCheck`; ownership checks (an industry user can only read its own requests).
- Helmet, strict CORS from env (no localhost in production), rate limiting **always on** with stricter limits on `/auth/*`, request size limits, `express-validator`/zod on every input, NoSQL-injection sanitization (`express-mongo-sanitize` or equivalent), consistent error shape without stack traces in production.
- Audit log on logins, approvals, allocation applies, role changes.
- Dependency audit in CI (`npm audit --omit=dev`), no secrets in logs.

## 8. JOBS AND REAL-TIME

node-cron (timezone Asia/Kolkata), each job writes a `job_runs` row, is idempotent, has a lock to prevent overlap, and a documented schedule: weather 30 min; alert evaluation 10 min; data.gov.in sync daily; forecast retrain on new data/monthly; weather snapshot TTL cleanup automatic. Socket events (keep existing names used by `useWebSocket.ts`): alerts, wagon location update, approval status, optimization applied. If `useWebSocket.ts` currently fabricates events, replace with real server events.

## 9. ML SERVICE (`afis-ml`) CONTRACT

FastAPI + Pydantic v2, Dockerfile, `requirements.txt` with pinned versions, `pytest` tests. Auth: `X-Service-Token` header equal to `ML_SERVICE_TOKEN`; reject otherwise. Endpoints: `GET /health`, `POST /forecast`, `POST /train`, `POST /allocate`, `POST /simulate`. All requests/responses validated with schemas, 30s timeouts, structured logs, no external calls. The Node backend calls it through one client module with timeout, retry (idempotent calls), circuit-breaker, and clear errors; when the ml-service is down, endpoints return a 503 with a clear message (UI shows its existing error state), never fake output.

## 10. TESTING, CI AND DEPLOYMENT

- Unit tests for risk score, route weighting, forecast selection, optimizer constraints, auth flows; integration tests with `mongodb-memory-server`; ml-service tests with small fixed datasets; frontend tests for auth and data-state rendering; Playwright smoke test: login -> book -> approve -> track.
- Optimizer acceptance test: on a fixed scenario the optimized plan's empty wagon-km is <= baseline and all constraints hold.
- Forecast acceptance test: backtest metrics stored and returned.
- `docker-compose.yml` for local (backend, ml, frontend; Atlas via env). Production Dockerfiles run as non-root, with healthchecks.
- CI: lint, typecheck, tests (backend, frontend, ml), `npm audit`, build images. CD: staging then production with manual approval; secrets from the CI/host secret store.
- Docs: `README.md` (setup, env, run, deploy), `docs/DATA_SOURCES.md` (every source, terms, limits, refresh), `docs/ARCHITECTURE.md`, `docs/LIMITATIONS.md` (see section 11), `docs/RUNBOOK.md`.

## 11. LIMITATIONS DOC (must exist, plain language)

State clearly: wagon locations and inventory are operator-entered, not live railway feeds; freight congestion and transit times are model estimates; station-level demand forecasts require enough platform history; public freight statistics are aggregate; no integration with FOIS or other railway operational systems exists; all recommendations require human approval. Add an "integration adapter" section describing where an authorized railway data feed could plug in later.

## 12. DEFINITION OF DONE (whole project)

- App runs end to end against a real Atlas cluster with no seed data in production.
- `grep -r "Math.random" afis-backend/src afis-frontend/src afis-ml` shows only tests or the seeded simulator.
- `grep -ri "irctc\|rapidapi\|openrouteservice\|mockData" .` returns nothing outside docs/changelog.
- UI visually unchanged on every page (compare screenshots before/after).
- Every number shown in the UI traces to a DB record, a real API response, a stored model run, or a seeded simulation labeled as such.
- All tests and CI green; security checklist in section 7 verified; secrets rotated and not in Git history (rewrite history or start a clean repo if they were ever committed).

---

# PART B: PHASE PROMPTS (paste one at a time)

## PHASE 0: Audit and plan (no deletions yet)
```
Read the whole repo and the standing instructions (Part A). Produce docs/MIGRATION_PLAN.md containing:
1) A table of every frontend page and component -> API endpoints it calls -> current data source (real / hardcoded / random / mock).
2) A list of every file to delete, every file to modify, every file to create.
3) The exact list of all Math.random / hardcoded-data locations.
4) A list of API response shapes the frontend depends on (so we can preserve them).
5) Risks and open questions.
Do not change code in this phase. Stop and show me the plan.
```
Done when: plan reviewed by you; no code changed.

## PHASE 1: Secrets, config, cleanup
```
Execute Part A sections 2 (R6) and 3 "REMOVE". Specifically:
- Add root .gitignore, create .env.example for backend, frontend and afis-ml; remove .env files from the repo tree and tell me which secrets must be rotated (do not print their values).
- Create a zod-validated config module; fail fast on missing/weak values.
- Delete IRCTC/PNR code, ORS usage, mockData.ts, hardcoded realRailwayData files (leave temporary stubs ONLY if needed to compile, and mark TODO for Phase 4/5), A/B-testing/model-registry, S3 archive, OTel, backup scripts.
- Remove their routes from app.ts, Swagger and tests. Keep everything compiling.
Run typecheck, lint, tests. Commit.
```
Done when: project builds; no references to removed modules; `.env` not tracked.

## PHASE 2: MongoDB Atlas + models + migrations
```
Implement Part A section 5 exactly: Atlas connection via MONGODB_URI (mongodb+srv), new/updated Mongoose models and indexes (including 2dsphere on stations, TTL on weather_snapshots and refresh_tokens), an idempotent `npm run migrate`, and `npm run seed:demo` for local development only (refuses to run if NODE_ENV=production). Remove seed logic from any production path. Add transactions for approval+assignment and rake formation. Write integration tests with mongodb-memory-server. Document Atlas setup steps (cluster, DB user, IP access list, backups) in docs/ATLAS_SETUP.md.
```
Done when: migrations run twice with no errors; tests pass; app connects to Atlas.

## PHASE 3: Authentication and security hardening (+ frontend wiring)
```
Implement Part A section 7. Fix the privilege-escalation bug (public register -> industry only), rotating hashed refresh tokens in Mongo, httpOnly cookie, logout revocation, lockout, always-on rate limits, strict CORS from env, mongo-sanitize, validation, audit log. Add admin creation CLI. Frontend: update axiosConfig.ts with refresh-and-retry, make Sign Out clear state and call /auth/logout, hide demo-login buttons unless VITE_ENABLE_DEMO_LOGIN=true. Do NOT change any visual UI. Add tests for every auth flow and a test proving a public user cannot become operator/admin.
```
Done when: all auth tests pass; manual check of login/logout/refresh; UI screenshots unchanged.

## PHASE 4: Real data ingestion (weather, network, freight stats)
```
Implement F1, F2, F3 from Part A section 6. Read each API's current docs/terms first (R8) and write docs/DATA_SOURCES.md. Build: Open-Meteo weather job + risk score + endpoints; `npm run ingest:network` using Overpass with caching/backoff and the hubs config; hardened data.gov.in sync with runtime schema introspection and zod validation. Add job_runs logging and stale-data handling. If any API/key/schema is unavailable, STOP and report instead of using fake data. Replace the removed hardcoded distance tables with rail_edges-backed lookups. Add unit tests with recorded fixtures (no live calls in tests).
```
Done when: weather snapshots, stations/rail_edges and freight_stats exist in Atlas; endpoints return real data with provenance fields.

## PHASE 5: ML service (forecast, optimizer, digital twin) + Node integration
```
Create afis-ml (FastAPI) per Part A section 9 and implement F4, F8, F10 exactly as specified (rolling-origin backtest and model selection; OR-Tools allocation with greedy baseline; seeded SimPy simulation returning the existing SimulationResult shape). Add pytest tests (including optimizer-vs-baseline acceptance test). In Node, create one ml-client module (timeout, retry, circuit breaker, 503 on failure), persist model_runs / forecasts / optimization_runs / simulation_runs, and wire existing endpoints (/demand/predict, /routes/*, /simulation/run, /ai/recommendations, /ai/execute-action) to the real services while preserving response shapes. Remove every Math.random-based value in services and controllers.
```
Done when: ml tests pass; endpoints return real forecasts/plans/simulations; no random-based outputs remain.

## PHASE 6: Wire every page to real data (UI frozen)
```
Go through each page in the Part A feature table (Industry: Dashboard, Booking, Tracking; Operations: Dashboard, Demand, Wagons, Rake Formation, Routes, Simulation, AI Control, Analytics, Alerts, Approvals) and make it use real endpoints only. Remove Math.random fallbacks in Analytics.tsx and DemandManagement.tsx. Add loading/empty/error states using existing Skeleton/Alert components and provenance Tooltips. Implement F6, F7 (including CSV import), F9, F11, F12 and the rule-based approval confidence. Replace any fabricated WebSocket events with real server events. Keep UI pixel-identical otherwise: take before/after screenshots of every page and list any difference.
```
Done when: every number on every page traces to DB/API/model run/seeded simulation; screenshots match.

## PHASE 7: Tests, CI/CD, containers, deployment
```
Implement Part A section 10: complete test suites, Playwright smoke test (login -> book -> approve -> track), docker-compose, production Dockerfiles (non-root, healthchecks), GitHub Actions (lint, typecheck, tests, npm audit, image build, staging/production deploy with manual approval). Update README and docs (ARCHITECTURE, RUNBOOK, LIMITATIONS, DATA_SOURCES). Provide step-by-step deploy instructions for: frontend (static host), backend + ml-service (container host), MongoDB Atlas, environment variables per environment, custom domain + HTTPS, and CORS settings.
```
Done when: CI green; staging deploy works; smoke test passes against staging.

## PHASE 8: Final verification report
```
Run the Definition of Done checklist (Part A section 12) and produce docs/FINAL_REPORT.md: results of each check, grep outputs, test coverage, list of data sources with refresh schedule, known limitations, security checklist status, and a table "feature -> real / derived / operator-entered / simulated". Flag anything that does not meet the checklist; do not mark it complete.
```
Done when: report shows all checks passed or lists exact gaps.

---

# PART C: THINGS YOU MUST DO YOURSELF (the IDE cannot)

1. **Rotate the leaked keys** (RapidAPI, OpenRouteService, data.gov.in) and generate new JWT secrets (>= 32 random characters). Assume the keys in the zip are exposed. If this project was ever pushed to GitHub with `.env`, remove it from history.
2. Create the **MongoDB Atlas** cluster, database user, IP access list, and enable backups; put the connection string in your host's secret store.
3. Get a **data.gov.in API key** and confirm the freight dataset resource IDs still work; check the terms of use of Open-Meteo and Overpass/OpenStreetMap for your intended use (academic demo vs commercial).
4. Decide hosting (e.g., any container host + Atlas + static frontend host) and provide credentials to CI as secrets.
5. **Be transparent in your viva/report:** wagon locations/inventory are operator-entered, congestion/transit are model estimates, and live railway integration is future scope.
