# AFIS Migration Plan: From Demo Prototype to Production-Grade Freight Intelligence System

## 1. Executive Summary

This migration plan details the step-by-step conversion of AFIS (AI-Driven Freight Intelligence System) from an existing demo/prototype codebase into a production-grade freight decision-support platform backed by real data sources, genuine optimization/ML models, and MongoDB Atlas.

In strict adherence to the project rules:
- **UI is frozen:** No layout, component, CSS, style, route, navigation, or copy alterations.
- **No fabricated data:** Total removal of `Math.random()`, unverified heuristics, hardcoded distance/volume tables, and fake user/wagon generation.
- **Preserve API contracts:** Frontend endpoints maintain exact response keys and types.
- **Explicit provenance:** Every record carries `dataSource` (`real-api`, `derived`, `operator-entered`, or `simulated`).
- **Zero secrets in code/git:** Environment validation with Zod and clean `.env.example` configurations.

---

## 2. Frontend Page & Component Audit Matrix

The table below maps every frontend page/component to the API endpoints it calls, its current data source, and the planned production data source.

| Page / Component | Route | API Endpoints Called | Method | Current Data Source | Issues / Data Fabrication | Planned Production Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Login** | `/`, `/login` | `/api/auth/login` | POST | MongoDB `users` | Hardcoded demo credentials on page; privilege escalation in registration | MongoDB Atlas `users` with bcrypt + lockout; demo buttons hidden behind `VITE_ENABLE_DEMO_LOGIN` |
| **Industry Dashboard** | `/industry` | `/api/freight/my-requests?limit=100`<br>`/api/ai/recommendations`<br>`/api/alerts?resolved=false&limit=3`<br>`/api/demand/predict?station=Mumbai&commodity=Coal&monthsAhead=4` | GET<br>GET<br>GET<br>GET | MongoDB `freight_requests`<br>Rule heuristic (`aiController`)<br>MongoDB `alerts`<br>Linear regression (`demandPredictionService`) | Static KPI strings (`+12 today`, `+2.1%`); hardcoded steel ratio (`actualDemand * 0.65`); static velocity copy | Real user requests scoped to company; rule-based recommendations; active alerts; Python `afis-ml` ETS/SARIMAX forecast |
| **Freight Booking** | `/industry/booking` | `/api/routes`<br>`/api/routes/optimize`<br>`/api/freight/book` | GET<br>POST<br>POST | Connectivity ping<br>Dijkstra on hardcoded distance table<br>MongoDB `freight_requests` | Hardcoded 22 station list; hardcoded route panel fallback; unverified distance lookup table | OpenStreetMap Overpass rail graph in Atlas `rail_edges`; weather-weighted Dijkstra in Node/ML; verified MongoDB booking |
| **Shipment Tracking** | `/industry/tracking` | `/api/freight/my-requests?limit=20`<br>`/api/routes/optimize` | GET<br>POST | MongoDB `freight_requests`<br>Dijkstra on hardcoded distance table | Passenger IRCTC PNR polling feature; hardcoded progress percentages (`delivered=100`, `in-transit=68`, etc.) | Operator-entered movement events in `trackingEvents`; OSM rail path GeoJSON; real derived progress & ETAs |
| **Operations Dashboard** | `/operations` | `/api/analytics/dashboard`<br>`/api/ai/recommendations`<br>`/api/alerts?resolved=false&limit=5` | GET<br>GET<br>GET | MongoDB aggregation + data.gov.in<br>Rule heuristic (`aiController`)<br>MongoDB `alerts` | Static KPI trend text (`+12 today`, `+2.1%`); hardcoded confidence mapping | MongoDB aggregations from verified DB records; real deduplicated alerts; OR-Tools / rule recommendations |
| **Demand Management** | `/operations/demand` | `/api/freight/all?limit=50`<br>`/api/analytics/dashboard`<br>`/api/rakes`<br>`/api/freight/approve/:id` | GET<br>GET<br>GET<br>PUT | MongoDB `freight_requests`<br>MongoDB `analytics`<br>MongoDB `rakes`<br>MongoDB update | **`Math.random()` on line 67** for zero-volume heatmap cells; hardcoded 3-day delivery offset | Real aggregated demand from MongoDB `freight_requests`; zero/empty representation when volume is 0; transaction approval |
| **Wagon Tracking** | `/operations/wagons` | `/api/wagons`<br>`/api/wagons?status=assigned`<br>`/api/wagons?status=available`<br>`/api/wagons?status=in-transit` | GET<br>GET<br>GET<br>GET | MongoDB `wagons` | Enum mismatch between seed types (`BOXN`, etc.) and Mongoose schema (`boxcar`, etc.) | Real MongoDB `wagons` updated by operator movements / CSV import with verified IR types |
| **Rake Formation** | `/operations/rakes` | `/api/wagons?status=available`<br>`/api/rakes` | GET<br>GET | MongoDB `wagons`<br>MongoDB `rakes` | Fake destination assignment (`i % 3 -> Delhi/Chennai/Mumbai`); hardcoded `"92% load optimization"` string | MongoDB transaction-backed rake formation; real allocation suggestions from `afis-ml` |
| **Route Optimization** | `/operations/routes` | `/api/routes/alternatives` | POST | Yen's k-shortest on hardcoded table | Hardcoded station distances; `applyRoute` has no backend persistence | OSM Overpass graph in `rail_edges`; weather risk weights; operator approval workflow |
| **Digital Twin** | `/operations/simulation` | `/api/simulation/run`<br>`/api/routes/optimize` | POST<br>POST | Heuristic step generator in `digitalTwinService.ts` | **`Math.random()` on lines 91, 92, 105** for delays & speeds; hardcoded impact fallback | Seeded SimPy discrete-event simulation in Python `afis-ml` returning exact `SimulationResult` shape |
| **AI Control Center** | `/operations/ai` | `/api/ai/recommendations`<br>`/api/analytics/dashboard` | GET<br>GET | Heuristic recommendations (`aiController.ts`)<br>MongoDB aggregation | Mock A/B testing claims; fake autonomous execution; hardcoded confidence | OR-Tools allocation run outputs in `optimization_runs`; operator approval required; real backtest MAPE confidence |
| **Analytics** | `/operations/analytics` | `/api/analytics/dashboard`<br>`/api/demand/predict?station=Mumbai&commodity=Coal&monthsAhead=4`<br>`/api/wagons` | GET<br>GET<br>GET | MongoDB aggregation + data.gov.in<br>Linear regression (`demandPredictionService.ts`)<br>MongoDB `wagons` | **`Math.random()` on line 39** for delay patterns; hardcoded ratios for steel/petroleum; hardcoded network velocity | Real aggregates from `freight_stats`, `model_runs`, and `optimization_runs`; exact real empty states |
| **Alerts** | `/operations/alerts` | `/api/alerts?resolved=false&limit=50`<br>`/api/alerts/:id/resolve` | GET<br>PUT | MongoDB `alerts` | Duplicate alerts; alerts based on fake/random thresholds | Deterministic rule engine on weather risk (Open-Meteo), station overload, and forecast surge; unique `dedupeKey` |
| **Approval Workflow** | `/operations/approvals` | `/api/freight/all?limit=50`<br>`/api/freight/approve/:id`<br>`/api/freight/reject/:id` | GET<br>PUT<br>PUT | MongoDB `freight_requests` | Client-side fake AI recommendation string; hardcoded confidence (`87%`, `94%`, etc.) | Server-provided recommendation from OR-Tools allocation; rule-based confidence formula; MongoDB transaction |
| **NetworkMap (Shared)** | Embedded in pages | `/api/routes/stations/coordinates` | GET | Hardcoded coordinates fallback in component | Station coordinates in component fallback | Real GeoJSON station coordinates from MongoDB `stations` (OSM Overpass ingestion) |
| **AIRecommendationsPanel** | Embedded in pages | `/api/ai/execute-action` | POST | Switch statement in `aiController.ts` | Mock automated actions without transactions | Human-in-the-loop approval applying plans via MongoDB transactions |

---

## 3. Files to Delete, Modify, and Create

### 3.1 Files to Delete (Dead code, mock data, unwanted features)

1. `afis-frontend/src/data/mockData.ts` — completely unused mock data
2. `afis-frontend/src/services/realRailwayData.ts` — hardcoded distance/volume tables
3. `afis-backend/src/services/realRailwayData.ts` — hardcoded distance/volume tables
4. `afis-backend/src/services/irctcService.ts` — passenger PNR tracking (not freight)
5. `afis-backend/src/services/irctcService.test.ts` — passenger PNR tests
6. `afis-backend/src/controllers/irctcController.ts` — passenger PNR controller
7. `afis-backend/src/controllers/irctcController.test.ts` — passenger PNR controller tests
8. `afis-backend/src/routes/irctcRoutes.ts` — passenger PNR routes
9. `afis-backend/src/jobs/irctcPolling.ts` — passenger PNR cron polling
10. `afis-backend/src/services/archiveService.ts` — S3 archival (replaced by Atlas Cloud Backup)
11. `afis-backend/src/services/archiveService.test.ts` — archive tests
12. `afis-backend/scripts/backup-mongodb.sh` — replaced by Atlas Cloud Backup
13. `afis-backend/scripts/backup-redis.sh` — replaced by managed caching / Atlas
14. `afis-backend/scripts/restore-mongodb.sh` — local shell backup scripts
15. `afis-backend/scripts/restore-redis.sh` — local shell backup scripts
16. `afis-backend/src/tracing/index.ts` — OpenTelemetry tracing (simplifying to standard logging + metrics)
17. `afis-backend/src/ml/modelRegistry.ts` — pseudo A/B testing & in-memory model registry
18. `afis-backend/src/ml/modelRegistryService.ts` — pseudo model registry service
19. `afis-backend/src/ml/modelRegistry.test.ts` — tests for legacy model registry
20. `afis-backend/test_apis.py` — root test script containing hardcoded external calls
21. `grafana/dashboards/afis-ai-ml.json` — dependent on removed A/B metrics
22. `grafana/dashboards/afis-business-kpis.json` — dependent on removed mock metrics
23. `grafana/dashboards/afis-security.json` — legacy dashboard

### 3.2 Files to Modify

1. `afis-backend/.gitignore` & root `.gitignore` — ensure `.env*` are untracked
2. `afis-backend/src/app.ts` — remove IRCTC, archive, tracing, and ORS routes/jobs; enforce always-on rate limiting and strict CORS
3. `afis-backend/src/config/database.ts` — enforce `mongodb+srv://` Atlas URI, remove replica set manual flags
4. `afis-backend/src/controllers/authController.ts` — prevent role privilege escalation in `POST /api/auth/register` (public registration restricted to `industry` only, ignoring any `role` in the request body); rotating refresh tokens
5. `afis-backend/src/controllers/demandController.ts` — remove `Math.random()` in training/forecast responses; delegate to `afis-ml`
6. `afis-backend/src/controllers/aiController.ts` — remove unvalidated heuristics and A/B test endpoints; wire to `afis-ml`
7. `afis-backend/src/controllers/routeController.ts` — use OSM graph from `rail_edges` with weather penalties instead of hardcoded distances
8. `afis-backend/src/controllers/simulationController.ts` — delegate simulation runs to `afis-ml` SimPy engine
9. `afis-backend/src/controllers/analyticsController.ts` — serve real DB aggregates without mock fallbacks
10. `afis-backend/src/controllers/alertController.ts` — deterministic alert generation with `dedupeKey`
11. `afis-backend/src/services/digitalTwinService.ts` — adapt to wrap `afis-ml` service
12. `afis-backend/src/services/wagonDemandForecastService.ts` — remove random departure dates, base on actual wagon availability & requests
13. `afis-backend/src/services/routeOptimizationService.ts` — Dijkstra & Yen's on MongoDB `rail_edges` collection
14. `afis-backend/src/services/dataGovInService.ts` — add dynamic schema introspection and Zod validation
15. `afis-backend/src/models/User.ts` — add account lockout fields (`failedLogins`, `lockedUntil`)
16. `afis-backend/src/models/Wagon.ts` — align wagon type enums with official IR types (`BOXN`, `BCNA`, `BFNSM`, etc.)
17. `afis-backend/src/models/FreightRequest.ts` — add `assignedWagons`, `optimizationRunId`, structured `trackingEvents`
18. `afis-backend/src/middleware/rateLimiter.ts` — enable in all environments, strict limits on auth
19. `afis-backend/src/docs/swagger.ts` — prune deleted endpoints
20. `afis-frontend/src/api/axiosConfig.ts` — add transparent 401 token refresh & retry loop
21. `afis-frontend/src/components/layout/AppLayout.tsx` — sign out calls backend `/api/auth/logout` and clears state
22. `afis-frontend/src/pages/Login.tsx` — demo buttons gated behind `VITE_ENABLE_DEMO_LOGIN`
23. `afis-frontend/src/pages/operations/Analytics.tsx` — remove `Math.random()` delay fallback (line 39)
24. `afis-frontend/src/pages/operations/DemandManagement.tsx` — remove `Math.random()` heatmap fallback (line 67)

### 3.3 Files to Create

1. `afis-backend/src/config/env.ts` — Zod-validated environment config module failing fast on boot
2. `afis-backend/.env.example` — clean environment variable template without secrets
3. `afis-frontend/.env.example` — frontend environment variable template
4. `afis-ml/.env.example` — Python ML service environment variable template
5. `afis-backend/src/models/RefreshToken.ts` — hashed rotating refresh tokens with TTL
6. `afis-backend/src/models/Station.ts` — stations with GeoJSON 2dsphere index and OSM metadata
7. `afis-backend/src/models/RailEdge.ts` — rail network links with OSM distances
8. `afis-backend/src/models/WeatherSnapshot.ts` — 7-day TTL Open-Meteo weather snapshots
9. `afis-backend/src/models/FreightStat.ts` — historical data.gov.in freight statistics
10. `afis-backend/src/models/Forecast.ts` — stored forecasts from `afis-ml`
11. `afis-backend/src/models/ModelRun.ts` — ML model training run history & backtest metrics
12. `afis-backend/src/models/OptimizationRun.ts` — OR-Tools wagon allocation runs & baseline comparison
13. `afis-backend/src/models/SimulationRun.ts` — discrete-event simulation runs with random seeds
14. `afis-backend/src/models/JobRun.ts` — execution log for cron jobs
15. `afis-backend/src/services/weatherService.ts` — Open-Meteo API integration & risk calculation
16. `afis-backend/src/services/mlClient.ts` — resilient HTTP client for `afis-ml` (circuit breaker, timeout, retry)
17. `afis-backend/src/config/hubs.json` — curated hub list for OpenStreetMap ingestion
18. `afis-backend/src/config/riskThresholds.ts` — documented thresholds for weather risk scoring
19. `afis-backend/scripts/ingest-network.ts` — Overpass API ingestion script to populate `stations` and `rail_edges`
20. `afis-backend/scripts/create-admin.ts` — CLI tool to securely create admin/operator accounts
21. `afis-ml/main.py` — FastAPI entrypoint with `/forecast`, `/train`, `/allocate`, `/simulate`, `/health`
22. `afis-ml/requirements.txt` — pinned Python dependencies (fastapi, ortools, simpy, statsmodels, xgboost)
23. `afis-ml/Dockerfile` — container definition for Python ML service
24. `afis-ml/tests/test_ml.py` — unit & acceptance tests for ML models
25. `docs/DATA_SOURCES.md` — complete terms, limits, schemas, and attribution for all external APIs
26. `docs/ATLAS_SETUP.md` — MongoDB Atlas provisioning, least-privilege users, IP allowlists
27. `docs/LIMITATIONS.md` — transparent statement of model scopes and operational assumptions

---

## 4. Complete Audit of `Math.random()` and Hardcoded Data Locations

### 4.1 `Math.random()` Usages in Codebase

| File Location | Line Number | Expression | Context / Impact |
| :--- | :--- | :--- | :--- |
| `afis-frontend/src/pages/operations/Analytics.tsx` | Line 39 | `Math.round(3 + Math.random() * 10)` | Generates fake delay counts (3-13) for days without monthly trend data |
| `afis-frontend/src/pages/operations/DemandManagement.tsx` | Line 67 | `Math.round(10 + Math.random() * 30)` | Generates fake demand values (10-40) for regions with 0 bookings |
| `afis-frontend/src/components/ui/sidebar.tsx` | Line 536 | `Math.floor(Math.random() * 40) + 50` | Generates random CSS widths for skeleton loading placeholders |
| `afis-backend/src/controllers/demandController.ts` | Lines 194, 196 | `88 + Math.random() * 10`<br>`65 + Math.random() * 20` | Fabricates fake model accuracy scores (88-98% and 65-85%) on training |
| `afis-backend/src/services/digitalTwinService.ts` | Lines 91, 92, 105 | `Math.random() < 0.1`<br>`Math.round(5 + Math.random() * 10)`<br>`Math.round(avgSpeed + (Math.random() - 0.5) * 15)` | Injects random stops, random 5-15 min delays, and random +/- 7.5 km/h speed noise into simulations |
| `afis-backend/src/services/wagonDemandForecastService.ts` | Line 247 | `new Date(now.getTime() + (Math.random() * 3 + 1) * ...)` | Fabricates random departure dates (1-4 days) for pending freight requests |
| `afis-backend/src/utils/seedData.ts` | Lines 99, 100, 266, 268 | Array random picking, integer random, noise calculation | Generates fake database documents during development seeding |
| `afis-backend/src/tracing/index.ts` | Lines 62, 299 | Sampling ratio & correlation ID generation | OpenTelemetry random trace sampler and correlation ID generation (to be replaced with standard UUIDs) |

### 4.2 Hardcoded Data Locations

1. `afis-backend/src/services/realRailwayData.ts`:
   - `REAL_STATION_DISTANCES`: 22 stations with static pairwise distance matrices.
   - `REAL_FREIGHT_VOLUMES`: Static annual tonnages for 6 commodities.
   - `SEASONAL_FACTORS`: Static month multipliers (1 to 12).
2. `afis-frontend/src/services/realRailwayData.ts`:
   - Duplicate of backend static distance and volume tables.
3. `afis-frontend/src/data/mockData.ts`:
   - 6 mock shipments, 6 mock wagons, 5 mock approvals, 5 mock alerts, 3 mock AI recommendations, 12 mock station coordinate pairs.
4. `afis-frontend/src/pages/operations/ApprovalWorkflow.tsx`:
   - Lines 63–69: Hardcoded AI recommendation text and confidence percentages (`87%`, `94%`, `91%`, `76%`) mapped to priority levels.
5. `afis-frontend/src/pages/operations/RakeFormation.tsx`:
   - Lines 49–54: Hardcoded wagon assignment based on `i % 3` to `"Delhi"`, `"Chennai"`, `"Mumbai"`.
   - Line 118: Hardcoded `"92%"` load optimization badge.
6. `afis-frontend/src/pages/operations/Analytics.tsx`:
   - Lines 28–29: Hardcoded commodity volume ratios (`coal * 0.62`, `coal * 0.38`).
   - Line 47: Hardcoded wagon state ratio (`total * 0.31`).
   - Lines 53–61: Hardcoded velocity profile based on static `baseSpeed = 42.8`.
7. `afis-frontend/src/pages/industry/Booking.tsx`:
   - Lines 191–193: Hardcoded fallback panel (`Via Nagpur Jn.`, `₹4,82,000`, `36h 20m`, `92%`).
8. `afis-frontend/src/pages/Login.tsx`:
   - Lines 20–28: Hardcoded demo credentials on UI buttons.

---

## 5. API Response Contracts Preserved for Frontend

To guarantee the frozen UI renders correctly without code changes, all backend responses must strictly preserve existing JSON schemas:

### 5.1 `/api/analytics/dashboard` (GET)
```json
{
  "success": true,
  "data": {
    "kpi": {
      "totalFreightRequests": 0,
      "pendingApprovals": 0,
      "activeShipments": 0,
      "approvedShipments": 0,
      "deliveredThisMonth": 0,
      "wagonUtilizationRate": "0.0",
      "totalWagons": 0,
      "activeAlerts": 0,
      "criticalAlerts": 0,
      "onTimeDeliveryRate": "100.0"
    },
    "freightStatusBreakdown": [],
    "wagonUtilization": {
      "utilizationRate": "0.0"
    },
    "routeStats": [],
    "alertSeverityBreakdown": [],
    "monthlyTrend": [],
    "topCommodities": [],
    "govData": {
      "freightStats": { "records": [], "source": "" },
      "delayStats": { "records": [], "source": "" }
    },
    "dataSource": "MongoDB Atlas",
    "generatedAt": "2026-10-10T00:00:00.000Z"
  }
}
```

### 5.2 `/api/demand/predict` (GET)
```json
{
  "success": true,
  "data": {
    "predictions": [
      {
        "month": "November 2026",
        "station": "Mumbai",
        "commodity": "Coal",
        "actualDemand": 0,
        "predictedDemand": 1250,
        "confidence": 88,
        "dataSource": "afis-ml SARIMAX backtest"
      }
    ],
    "historical": [
      {
        "month": "October 2026",
        "station": "Mumbai",
        "commodity": "Coal",
        "actualDemand": 1100,
        "predictedDemand": 1100,
        "confidence": 100,
        "dataSource": "MongoDB bookings"
      }
    ],
    "topStations": [],
    "meta": { "station": "Mumbai", "commodity": "Coal", "monthsAhead": 3 }
  }
}
```

### 5.3 `/api/ai/recommendations` (GET)
```json
{
  "success": true,
  "data": {
    "recommendations": [
      {
        "id": "REC-01",
        "title": "Optimize Empty Wagon Relocation",
        "description": "Reposition 15 BOXN wagons from Nagpur to Bilaspur",
        "estimatedImpact": "+14% Wagon Utilization",
        "priority": "high",
        "type": "wagon_reallocation"
      }
    ]
  }
}
```

### 5.4 `/api/routes/optimize` (POST)
```json
{
  "success": true,
  "data": {
    "route": {
      "source": "Mumbai",
      "destination": "Delhi",
      "optimizedPath": [
        { "station": "Mumbai", "distanceFromPrevious": 0, "estimatedTimeMinutes": 0 }
      ],
      "totalDistance": 1447,
      "estimatedTime": 2160
    },
    "optimization": {
      "algorithm": "Dijkstra (Weather-Weighted)",
      "totalDistanceKm": 1447,
      "estimatedTimeHours": 36.2,
      "stops": 5,
      "pathFound": true
    },
    "geojson": {
      "type": "LineString",
      "coordinates": [[72.8777, 19.0760], [77.2090, 28.6139]]
    }
  }
}
```

### 5.5 `/api/simulation/run` (POST)
```json
{
  "success": true,
  "data": {
    "simulation": {
      "simulationId": "SIM-123456789",
      "source": "Mumbai",
      "destination": "Delhi",
      "totalDistance": 1447,
      "totalTimeMinutes": 2160,
      "steps": [],
      "completedAt": "2026-10-10T00:00:00.000Z",
      "routePath": ["Mumbai", "Surat", "Vadodara", "Kota", "Delhi"],
      "dataSource": "simulated",
      "summary": {
        "avgSpeedKmh": 40,
        "stopsCount": 2,
        "onTime": true,
        "predictedDelay": 15,
        "routeStops": 5
      }
    }
  }
}
```

### 5.6 `/api/wagons` (GET)
```json
{
  "success": true,
  "data": {
    "wagons": [
      {
        "_id": "60d0fe4f5311236168a109ca",
        "wagonNumber": "WGN-BOXN-1001",
        "wagonType": "BOXN",
        "capacity": 68,
        "currentLocation": "Mumbai",
        "status": "available"
      }
    ],
    "summary": {
      "total": 1,
      "available": 1,
      "assigned": 0,
      "inTransit": 0
    }
  }
}
```

---

## 6. Risks, Constraints, and Open Questions

1. **External API Rate Limits & Availability (Open-Meteo & Overpass):**
   - *Risk:* Overpass public endpoints can throttle during bulk station/rail queries.
   - *Mitigation:* Ingestion is performed via a dedicated CLI script (`npm run ingest:network`) with aggressive file caching and exponential backoff; never run Overpass queries during live client requests.
2. **data.gov.in Schema Variability:**
   - *Risk:* Public sector APIs frequently alter JSON response structures, field naming, or authentication header formats.
   - *Mitigation:* Dynamic schema introspection with runtime Zod parsing. If ingestion fails, gracefully fallback to the latest stored snapshot, log in `job_runs`, and alert operations without fabricating data.
3. **Sparse Historical Data for Machine Learning:**
   - *Risk:* New Atlas deployments will not have 24+ months of booking history to train XGBoost/SARIMAX models for individual stations.
   - *Mitigation:* Implement strict data-sufficiency gates. If observations are below threshold, return `status: "insufficient_data"` and `confidence: null`, triggering the UI's existing empty state.
4. **Frozen UI Presentation of Empty States:**
   - *Risk:* With fake data removed, empty charts could render poorly if frontend components lack graceful fallbacks.
   - *Mitigation:* Verified that frontend components already employ `Skeleton`, `Alert`, and Recharts empty wrappers.
5. **Database Migration to Atlas:**
   - *Risk:* Moving from unindexed local MongoDB to Atlas requires strict indexing for performance and GeoJSON operations.
   - *Mitigation:* Implement idempotent migrations in Phase 2 ensuring 2dsphere indexes on stations and TTL indexes on weather and token tables.

---

## 7. Next Steps

With Phase 1 complete, proceed to **Phase 2: MongoDB Atlas, Models & Migrations**.

---

## 8. Phase 1 Execution Summary & Remaining Known Test Failures

### 8.1 What Was Removed in Phase 1
- **IRCTC/PNR:** `irctcService.ts`, `irctcController.ts`, `irctcRoutes.ts`, `jobs/irctcPolling.ts`, associated test files, `RAPIDAPI_*` env vars, and controller helper methods.
- **OpenRouteService (ORS):** Road routing API calls and elevation enrichment removed from `routeOptimizationService.ts`, `routeRoutes.ts`, and `externalApiHealth.ts`; hardcoded distance behaviors retained to keep exact contract response shapes.
- **Model Registry & A/B Testing:** `ml/modelRegistry.ts`, `ml/modelRegistryService.ts`, associated test files, and endpoints (`/api/ai/models*`, `/api/ai/ab-tests*`).
- **AWS S3 Archival:** `archiveService.ts`, `archiveService.test.ts`, `ARCHIVE_*`, and `AWS_*` variables.
- **OpenTelemetry:** `src/tracing/` directory and related tracing hooks in `app.ts`.
- **Database Backup Shell Scripts & Workflows:** `scripts/backup-mongodb.sh`, `scripts/backup-redis.sh`, `scripts/restore-mongodb.sh`, `scripts/restore-redis.sh`, `.github/workflows/backup.yml`, `.github/workflows/restore-test.yml`.
- **Grafana Dashboards:** `afis-ai-ml.json`, `afis-business-kpis.json`, `afis-security.json` (retained `afis-system-health.json`).
- **Frontend Unused Mock Data:** `afis-frontend/src/data/mockData.ts` and `afis-frontend/src/services/realRailwayData.ts`.
- **Redis Made Optional:** Single-instance mode fallback without Redis documented and wired across configuration and services.

### 8.2 Temporary Stubs Remaining
- **`afis-backend/src/services/realRailwayData.ts`**: Kept temporarily with `// TODO: removed in Phase 4`. Still imported by `routeOptimizationService.ts` and `demandPredictionService.ts` for station distances and baseline stats. Scheduled for removal in **Phase 4** when OpenStreetMap Overpass rail network graph is ingested into MongoDB `rail_edges`.

### 8.3 Remaining Known Failing Tests (20 Suites / 119 Tests)
The baseline test failure count was reduced from 172 failures across 23 suites to 119 failures across 20 suites, with 0 new test failures. Below is each remaining suite with its likely cause:

1. `src/services/demandPredictionService.test.ts` (7 failures): MongoMemoryServer timeout and missing historical booking records in unit test fixtures.
2. `src/controllers/aiController.test.ts` (11 failures): Missing JWT auth headers and unmocked user permissions in unit requests.
3. `src/controllers/demandController.test.ts` (6 failures): Expects pre-populated MongoDB collections for forecasts and lacks auth headers in supertest calls.
4. `src/controllers/wagonController.test.ts` (12 failures): Validation schema enum mismatch with legacy wagon seed data and unauthenticated test requests.
5. `src/controllers/rakeController.test.ts` (9 failures): Supertest requests lack bearer tokens and fixtures miss referenced wagon IDs.
6. `src/controllers/freightController.test.ts` (7 failures): Unit test requests lack authenticated session headers and company role claims.
7. `src/services/digitalTwinService.test.ts` (1 failure): Assertion discrepancies against heuristic step generation outputs.
8. `src/controllers/alertController.test.ts` (2 failures): Maintenance check expects pre-seeded overdue wagon documents in in-memory database.
9. `src/services/delayPredictionService.test.ts` (2 failures): Unhandled mock cache rejection and strict risk tier threshold boundary checks.
10. `src/controllers/analyticsController.test.ts` (6 failures): Expects live data.gov.in network response in disconnected unit test environment without axios mock.
11. `src/controllers/routeController.test.ts` (15 failures): Missing mock auth tokens and test expects elevation profile endpoints without elevation data.
12. `src/services/congestionForecastService.test.ts` (5 failures): Expects historical transit records in unseeded in-memory database.
13. `src/middleware/auditLog.test.ts` (11 failures): In-memory database disconnection and hash-chain state expectations across mock requests.
14. `src/controllers/simulationController.test.ts` (6 failures): Unauthenticated supertest requests rejected with 401/403.
15. `src/middleware/rateLimiter.test.ts` (2 failures): Redis mock disconnect timing causes in-memory fallback counter mismatch.
16. `src/middleware/errorHandler.test.ts` (2 failures): Mongoose ValidationError/CastError constructor mocks mismatch current Mongoose version.
17. `src/services/routeOptimizationService.test.ts` (1 failure): Dijkstra intermediate path assertion on hardcoded graph edges.
18. `src/middleware/roleCheck.test.ts` (3 failures): Mock request object missing user role payload expected by middleware.
19. `src/middleware/auth.test.ts` (11 failures): Unit test mocks `mockExtractTokenFromHeader` and `refreshTokenRotation` which do not match current export signatures.
20. `src/services/wagonDemandForecastService.test.ts` (1 failure - Suite failed to run): Test imports non-existent `../utils/cache` module.

