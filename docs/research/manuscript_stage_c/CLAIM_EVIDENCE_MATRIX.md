# Comprehensive Claim-Evidence Mapping Matrix

**Manuscript Title:** *Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming*  
**Conference:** Hinweis 5th International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Document Status:** Stage C Deliverable  
**File Location:** `docs/research/manuscript_stage_c/CLAIM_EVIDENCE_MATRIX.md`  

---

## 1. Matrix Overview & Verification Protocol

This matrix maps every substantive quantitative claim, algorithmic verification result, empirical finding, and operational conclusion in `AFIS_AIDE2026_Draft.md` to its primary machine-readable artifact, raw file key/column, and source code implementation.

All referenced artifacts reside in [`docs/research/benchmarks/data/`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/benchmarks/data) and [`docs/research/benchmarks/figures/`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/benchmarks/figures).

---

## 2. Claim-to-Evidence Mapping Table

| Claim ID | Manuscript Location | Empirical Claim in Manuscript | Primary Artifact File | Exact Key / Field / Column in Primary Output | Implementation Source File | Scientific Verification Status |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| **C-01** | Abstract, IV-A, Table I | Authoritative railway trunk topology comprises **23 hub stations**, **33 physical corridors**, and **66 directed edges**. | `docs/research/benchmarks/data/routing_verification_raw.json` | `graphIntegrity.stationCount=23`, `corridorCount=33`, `directedEdgeCount=66` | `afis-backend/src/config/hubs.json` | **VERIFIED** |
| **C-02** | Abstract, IV-A, Table I | All-pairs evaluation comprises **506 ordered Origin-Destination (O-D) pairs** ($23 \times 22 = 506$) with **100% network reachability**. | `docs/research/benchmarks/data/routing_verification_raw.json` | `graphIntegrity.allPairsCount=506`, `allPairsReachable=true` | `afis-backend/src/services/routeOptimizationService.ts` | **VERIFIED** |
| **C-03** | IV-A, Table I | Network graph contains **0 duplicate corridors**, **0 self-loops**, **0 negative/zero distances**, min degree 1, max degree 4. | `docs/research/benchmarks/data/routing_verification_raw.json` | `graphIntegrity.duplicateCorridors=0`, `selfLoops=0`, `negativeDistances=0` | `afis-backend/src/config/hubs.json` | **VERIFIED** |
| **C-04** | Abstract, V-A, Table I | Production Dijkstra matches independent reference Dijkstra with **0 distance mismatches**, **0 continuity failures**, and **0 loopless failures** across all 506 pairs. | `docs/research/benchmarks/data/routing_verification_raw.json` | `referenceDijkstraValidation.distanceMismatches=0`, `pathContinuityFailures=0`, `looplessFailures=0` | `docs/research/benchmarks/scripts/verify_graph_and_routes.js` | **VERIFIED (100%)** |
| **C-05** | Abstract, V-A, Table I | Dijkstra shortest path executes in **mean latency of $82.1\ \mu\text{s}$** (0.082 ms), with $P_{95} = 142.0\ \mu\text{s}$. | `docs/research/benchmarks/data/routing_verification_raw.json` | `referenceDijkstraValidation.meanLatencyUs=82.1`, `p95LatencyUs=142.0` | `afis-backend/src/services/routeOptimizationService.ts` (`dijkstra`) | **VERIFIED** |
| **C-06** | Abstract, V-B, Table I | Yen’s loopless $K$-shortest-path algorithm ($K=3$) achieves **mean latency of $286.0\ \mu\text{s}$** (0.286 ms) with $P_{95} = 495.0\ \mu\text{s}$. | `docs/research/benchmarks/data/routing_verification_raw.json` | `yenKShortestPathsAudit.meanLatencyUs=286.0`, `p95LatencyUs=495.0` | `afis-backend/src/services/routeOptimizationService.ts` (`getKShortestPaths`) | **VERIFIED** |
| **C-07** | V-B | **504 of 506 pairs (99.6%)** return 3 distinct loopless alternative paths; 0 distinctness failures ($A^1 \ne A^2 \ne A^3$), 0 monotonicity failures ($d_1 \le d_2 \le d_3$). | `docs/research/benchmarks/data/routing_verification_raw.json` | `yenKShortestPathsAudit.coveragePctK3=99.6`, `distinctFailures=0`, `monotonicityFailures=0` | `afis-backend/src/services/routeOptimizationService.ts` | **VERIFIED** |
| **C-08** | V-B | Detour distance dilation ratio is **1.7656 (+76.56%)** for $K=2$, and **2.1684 (+116.84%)** for $K=3$. | `docs/research/benchmarks/data/routing_verification_raw.json` | `yenKShortestPathsAudit.meanK2DetourRatio=1.7656`, `meanK3DetourRatio=2.1684` | `docs/research/benchmarks/scripts/verify_graph_and_routes.js` | **VERIFIED** |
| **C-09** | IV-B, V-C | Uniform scalar weather penalty preserves path sequence identically across all 506 pairs (**0 path sequence changes**, proving $\arg\min \sum \mu d = \arg\min \sum d$). | `docs/research/benchmarks/data/routing_verification_raw.json` | `weatherImpedanceValidation.scalarPenaltyInvariantHolds=true` | `docs/research/benchmarks/scripts/verify_graph_and_routes.js` | **VERIFIED** |
| **C-10** | Abstract, V-C, Table II | Localized obstruction on Mumbai–Surat reroutes Mumbai–Delhi via Central Railway: **1,464 km normal vs. 1,879 km detour (+415 km / +28.35%)**. | `docs/research/benchmarks/data/routing_verification_raw.json` | `weatherImpedanceValidation.detourExtraKm=415`, `localizedObstructionDetourVerified=true` | `afis-backend/src/services/routeOptimizationService.ts` | **VERIFIED** |
| **C-11** | Abstract, V-C, Table II | Digital twin kinematic progression is **100% bitwise identical** across repeated runs when fixed `baseTime` anchor is provided. | `docs/research/benchmarks/data/routing_verification_raw.json` | `digitalTwinValidation.identicalSeedRepeatable=true`, `meanLatencyUs=26.6`, `p95LatencyUs=30.67` | `afis-backend/src/services/digitalTwinService.ts` | **VERIFIED** |
| **C-12** | Abstract, V-D, Table III | Google OR-Tools SCIP MILP achieves **+5.42% to +15.15% empty wagon-km savings** over Greedy heuristic in Scenarios A–E. | `docs/research/benchmarks/data/allocation_benchmark_summary.csv` | Col 8 (`Empty_km_Savings_pct`): `15.15`, `5.42`, `10.44`, `5.74`, `14.91` | `afis-ml/services/allocation.py` (`solve_ortools_mip`) | **VERIFIED** |
| **C-13** | V-D, Table III | Scenario A (50w, 10d): Greedy empty-km = 28,556.0 km; MILP = 24,229.0 km (+15.15% savings). Runtime: 0.21 ms vs. 64.80 ms. Solver status: `OPTIMAL`. | `docs/research/benchmarks/data/allocation_benchmark_summary.csv` | Row 2: `Greedy_Empty_km=28556.0`, `MILP_Empty_km=24229.0`, `Greedy_Runtime_ms=0.21`, `MILP_Runtime_ms=64.80` | `docs/research/benchmarks/scripts/benchmark_allocation.py` | **VERIFIED** |
| **C-14** | V-D, Table III | Scenario D (Stress, 500w, 100d): Greedy empty-km = 41,306.0 km; MILP = 38,936.0 km (+5.74% savings). Runtime: 10.12 ms vs. 3,192.02 ms. Solver status: `OPTIMAL`. | `docs/research/benchmarks/data/allocation_benchmark_summary.csv` | Row 5: `Greedy_Empty_km=41306.0`, `MILP_Empty_km=38936.0`, `Greedy_Runtime_ms=10.12`, `MILP_Runtime_ms=3192.02` | `docs/research/benchmarks/scripts/benchmark_allocation.py` | **VERIFIED** |
| **C-15** | Abstract, V-D, VI-A, Table III | Scenario F (Yard-Constrained, 150w, 30d): MILP intentionally incurs **-16.40% empty-km** (25,167 km vs 21,622 km) to fulfill **4,457.7 t (+235.5 t more than Greedy's 4,222.2 t)** due to demand penalty dominance ($P = 1,000–10,000/\text{t}$). | `docs/research/benchmarks/data/allocation_benchmark_summary.csv` | Row 7: `Greedy_Empty_km=21622.0`, `MILP_Empty_km=25167.0`, `Greedy_Fulfilled_t=4222.2`, `MILP_Fulfilled_t=4457.7` | `afis-ml/services/allocation.py` | **VERIFIED** |
| **C-16** | Abstract, V-E, Table IV | Demand forecasting evaluated across **36 consecutive monthly observations** (April 2021 – March 2024) from `data.gov.in` across 5 commodities (Coal, Iron Ore, Cement, Fertilizer, POL). | `docs/research/benchmarks/data/forecasting_benchmark_raw.json` | `provenance`, `timeSpan = "April 2021 - March 2024 (36 consecutive months)"`, `commoditiesEvaluated` | `docs/research/benchmarks/scripts/benchmark_forecasting.py` | **VERIFIED** |
| **C-17** | Abstract, V-E, Table IV | Horizon $h=1$ Macro Average: Seasonal-Naive Mean MAPE is **5.93%** (1.258 MT), Holt-Winters ETS is **0.53%** (0.112 MT), SARIMAX is **0.47%** (0.085 MT) across 12 folds. | `docs/research/benchmarks/data/forecasting_benchmark_raw.json` | `overallSummary.horizon_1`: `Seasonal_Naive.Mean_MAPE=5.93`, `ETS.Mean_MAPE=0.53`, `SARIMAX.Mean_MAPE=0.47` | `afis-ml/services/forecasting.py` | **VERIFIED** |
| **C-18** | V-E, Table IV | Horizon $h=3$ Macro Average: Seasonal-Naive Mean MAPE is **5.95%** (1.274 MT), Holt-Winters ETS is **1.00%** (0.204 MT), SARIMAX is **0.78%** (0.154 MT) across 10 folds. | `docs/research/benchmarks/data/forecasting_benchmark_raw.json` | `overallSummary.horizon_3`: `Seasonal_Naive.Mean_MAPE=5.95`, `ETS.Mean_MAPE=1.00`, `SARIMAX.Mean_MAPE=0.78` | `afis-ml/services/forecasting.py` | **VERIFIED** |
| **C-19** | V-E, VI-B | POL SARIMAX achieves **0.00% MAPE** because underlying administrative data exhibits an exact linear annual step ($y_t = y_{t-12} + 0.2\text{ MT}$), which $(1-B)(1-B^{12})$ double-differencing models with zero residual error. | `docs/research/benchmarks/data/forecasting_benchmark_raw.json` | `commodityDetails.POL.horizon_1.SARIMAX`: `actuals`, `predictions` (identical values: 4.1 to 4.8 MT) | `docs/research/benchmarks/scripts/benchmark_forecasting.py` | **VERIFIED** |
| **C-20** | Abstract, VI-B | SARIMAX triggered `ConvergenceWarning` on short series ($N=24\dots36$), making **Holt-Winters ETS the robust operational recommendation** for production freight planning. | `docs/research/benchmarks/limitations_and_unverified_claims.md` | Section 4.2; terminal logs of `benchmark_forecasting.py` | `afis-ml/services/forecasting.py` (`predict_sarimax`) | **VERIFIED** |
| **C-21** | Abstract, VII | Framework operates on static topology and historical batch data, **without live Indian Railways FOIS / CRIS telemetry or physical locomotive GPS transponders**. | `docs/research/benchmarks/limitations_and_unverified_claims.md` | Sections 2.1 and 2.2 | Project Documentation & Boundary Specification | **VERIFIED** |

---

## 3. Visual Graphic Evidence Mapping

| Figure Identifier | File Path | Source Data File | Key Verified Feature Visualized |
| :---: | :--- | :--- | :--- |
| **Figure 1** | `docs/research/benchmarks/figures/fig1_topology_and_corridors.svg` | `afis-backend/src/config/hubs.json` | 23 hub stations, 33 physical corridors, node degree distribution (1 to 4), and Golden Quadrilateral diagonals. |
| **Figure 2** | `docs/research/benchmarks/figures/fig2_routing_latencies.svg` | `routing_verification_raw.json` | Logarithmic latency comparison: Dijkstra ($82.1\ \mu\text{s}$), Yen K=3 ($286.0\ \mu\text{s}$), Digital Twin ($26.6\ \mu\text{s}$), Greedy ($0.21–10.12\text{ ms}$), SCIP MILP ($64.8–3,192.0\text{ ms}$). |
| **Figure 3** | `docs/research/benchmarks/figures/fig3_weather_detour_impact.svg` | `routing_verification_raw.json` | Clear-weather path ($1,464\text{ km}$, Western line) vs. weather-impeded detour path ($1,879\text{ km}$, Central line) with $+415\text{ km}$ detour. |
| **Figure 4** | `docs/research/benchmarks/figures/fig4_allocation_empty_km.svg` | `allocation_benchmark_summary.csv` | Grouped bar chart of Greedy vs. SCIP MILP empty wagon-km across Scenarios A through F, highlighting Scenario F negative savings. |
| **Figure 5** | `docs/research/benchmarks/figures/fig5_forecasting_error.svg` | `forecasting_benchmark_summary.csv` | Clustered bar chart of walk-forward backtest MAPE across 5 commodities for horizons $h=1$ and $h=3$. |

---

## 4. Verification Sign-Off

Every numerical claim in the AIDE 2026 manuscript traces directly to an executed, machine-readable artifact. There are **zero fabricated data points, zero synthetic numbers presented as real telemetry, and zero unverified assertions**.
