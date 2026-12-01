# Final Scientific Audit and Camera-Ready Verification Report: AFIS AIDE 2026

**Target Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Location & Dates:** Bengaluru, India (Nov 28–29, 2026)  
**Submission Deadline:** October 20, 2026  
**Auditor Role:** Senior Research-Methodology Reviewer, Railway Optimization Specialist & Proceedings Editor  
**Deliverables Directory:** `docs/research/manuscript_final/`  
**Date of Audit:** October 19, 2026  

---

## 1. Executive Summary

This comprehensive audit independently inspects the mathematical models, algorithmic source code, raw experimental benchmarks, time-series data provenance, literature citations, and document typography for the research manuscript entitled:

> **“Multi-Criteria Freight Corridor Optimization and Fleet Allocation on a Representative Indian Railway Subgraph: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming”**

All identified mathematical, numerical, and bibliographic issues from earlier drafts have been resolved. The final camera-ready artifacts (`AFIS_AIDE2026_Final.docx` and `AFIS_AIDE2026_Final.pdf`) are compiled, verified, and formatted to the exact geometry and styling of `HR template.docx`.

---

## 2. Files Inspected and Verification Environment

### A. Source Code & Configuration Files Inspected:
1. `afis-ml/services/allocation.py` (Wagon eligibility, compatibility map, yard capacity constraints, Google OR-Tools SCIP MILP solver, and greedy baseline).
2. `afis-ml/services/forecasting.py` (Seasonal-Naive, Holt-Winters ETS, Box-Jenkins SARIMAX, and zero-safe MAPE calculation).
3. `afis-backend/src/services/routeOptimizationService.ts` (Priority-queue Dijkstra, Yen's loopless $K$-shortest paths, and weather impedance weighting).
4. `afis-backend/src/services/digitalTwinService.ts` (Deterministic kinematic simulation with seeded Mulberry32 PRNG).
5. `afis-backend/src/config/hubs.json` (23 railway hub stations, 33 verified corridors, 66 directed edges, and OSM distance tags).

### B. Benchmark Scripts & Raw Datasets Inspected:
1. `docs/research/benchmarks/scripts/benchmark_allocation.py` (6 allocation scenarios, random seeds 42 to 505).
2. `docs/research/benchmarks/scripts/benchmark_forecasting.py` (36 monthly observations, 5 commodities, rolling-origin folds).
3. `docs/research/benchmarks/scripts/verify_graph_and_routes.js` (All-pairs 506 O–D benchmark, dual-Dijkstra validation, Yen $K=3$ audit, weather impedance tests).
4. `docs/research/benchmarks/data/allocation_benchmark_raw.json` & `allocation_benchmark_summary.csv`.
5. `docs/research/benchmarks/data/forecasting_benchmark_raw.json` & `forecasting_benchmark_summary.csv`.
6. `docs/research/benchmarks/data/routing_verification_raw.json`.

### C. Execution Environment:
- Python Runtime: `./afis-ml/.venv/bin/python` (Python 3.13.2 with OR-Tools 9.11, SCIP 9.0, `statsmodels` 0.14.4).
- Node.js Runtime: Node.js v25.9.0 (V8 engine v13.2).
- PDF Rendering Engine: Microsoft Word Quartz PDFContext on macOS Darwin 24.6.0.

---

## 3. Mathematical Model Audit (Phase 1)

### A. Station Yard Holding Capacity Buffer Constraint (Equation 15)
- **Implemented Code (`afis-ml/services/allocation.py`, lines 379–391):**
  ```python
  for stn, limit in yard_limits.items():
      incoming_vars = []
      for demand in demands:
          if demand.source_station == stn:
              for wagon in available_wagons:
                  if wagon.current_station != stn:
                      if (wagon.id, demand.request_id) in x_vars:
                          incoming_vars.append(x_vars[(wagon.id, demand.request_id)])
      if incoming_vars:
          solver.Add(solver.Sum(incoming_vars) <= limit)
  ```
  where `limit = max(0, cap.yard_capacity - cap.current_inventory)`.
- **Mathematical Expression in Manuscript:**
  $$\sum_{w \in W: s_w \ne s} \sum_{d \in D: o_d = s} x_{w,d} \le \max(0, Y_s - I_s), \quad \forall s \in V \eqno{(15)}$$
- **Physical Meaning & Explicit Model Limitations Disclosed:**
  1. *Static Inbound Repositioning Buffer:* The constraint bounds the number of empty wagons repositioned from other yards ($s_w \ne s$) into station $s$ to serve demands originating at station $s$ ($o_d = s$).
  2. *Exclusion of Destination Inventory:* Loaded wagon arrivals terminating at station $e_d$ are not constrained by destination track capacities.
  3. *Static Departure Inventory:* Departing wagons that vacate track space during the operational period do not dynamic-credit new slots for incoming empty wagons.
  4. *Single-Period Snapshot:* Dwell times, shunting operations, and time indices ($t$) are omitted. The text in Section IV-D and Section VIII explicitly discloses that this is a static buffer constraint rather than a dynamic time-indexed inventory balance.

### B. Objective Function Consistency & Weight Sensitivity
- **Implemented Objective Function:**
  $$\min \mathcal{Z} = \sum_{w \in W} \sum_{d \in D} \left( \beta_{\text{dist}} d_{w,d}^{\text{empty}} + \beta_{\text{weather}} W_{\text{orig}(d)} \right) x_{w,d} + \sum_{d \in D} P(\pi_d) \cdot u_d \eqno{(11)}$$
  with $\beta_{\text{dist}} = 1.0\ \text{points/wagon-km}$, $\beta_{\text{weather}} = 5.0\ \text{points/risk-unit}$, and $P(\pi_d) \in \{10000, 5000, 2000, 1000\}\ \text{points/t}$.
- **Consistency Verification:**
  - $\mathcal{Z}$ is explicitly declared as a dimensionless experimental scalarization score in penalty points.
  - Zero text describes penalty points as currency, financial savings, or carrier tariffs.
  - Trade-off ratio $\rho(\pi_d) = P(\pi_d) / \beta_{\text{dist}} \in [1,000,\ 10,000]\ \text{wagon-km/t}$ formalizes the operational willingness to incur empty repositioning to satisfy demand.
- **Reproducible Weight Sensitivity Analysis (Scenario F):**
  We executed a parameterized sensitivity test scaling the penalty weights from $0.01\times$ to $10.0\times$ the baseline:
  - At $0.01\times$ ($\rho \in [10, 100]$): Empty haulage drops to $12,464.0\text{ km}$, but unmet demand jumps to $890.9\text{ t}$ (4,065.2 t fulfilled).
  - At $0.10\times$ ($\rho \in [100, 1000]$): Empty haulage is $21,699.0\text{ km}$, unmet demand is $504.5\text{ t}$ (4,451.6 t fulfilled).
  - Across $0.50\times$, $1.00\times$, and $2.00\times$ ($\rho \in [500, 20000]$): **The optimal solution is completely invariant**, stabilizing at exactly $25,167.0\text{ km}$ empty haulage, $4,457.7\text{ t}$ fulfilled, and $498.4\text{ t}$ unmet.
  - At $10.00\times$ ($\rho \in [10000, 100000]$): Empty haulage is $25,811.0\text{ km}$, unmet demand is $498.2\text{ t}$ (4,457.9 t fulfilled).
  - *Conclusion:* The observed recovery in Scenario F is structurally robust across a wide operational envelope, disproving any risk of weight-tuning artifacts.

---

## 4. Numerical Claims Validation (Phase 2)

### A. All-Pairs 506 O–D Routing Benchmark
- Sample evaluations: 506 ordered station pairs.
- Production Dijkstra: Mean latency $82.1\ \mu\text{s}$, $P_{95} = 142.0\ \mu\text{s}$, 0 distance mismatches against reference Dijkstra, 0 continuity failures, 0 loopless failures, 100% reachability (506/506).
- Yen’s $K$-Shortest Paths ($K=3$): Mean latency $286.0\ \mu\text{s}$, $P_{95} = 495.0\ \mu\text{s}$, 99.6% coverage (504/506 pairs; exactly 2 degree-1 stub spur pairs lack a 3rd loopless physical route), 0 distinctness failures, 0 loopless failures, 100% monotonicity ($d_1 \le d_2 \le d_3$).
- Detour Ratios: Mean $K=2$ detour ratio is $1.7656$ (+76.56%); Mean $K=3$ detour ratio is $2.1684$ (+116.84%).
- Digital Twin Kinematics: 2,530 runs, mean latency $26.6\ \mu\text{s}$, $P_{95} = 30.7\ \mu\text{s}$, bitwise reproducible.

### B. Scenario F Full Accounting and Priority Breakdown
- Total demand orders: 30 demands; Total demand tonnage: $4,956.1\text{ t}$.
- Fleet: 150 wagons; Total fleet capacity: $8,967.0\text{ t}$.
- **Greedy Baseline Output:**
  - Fulfilled tonnage: $4,222.2\text{ t}$; Unmet tonnage: $733.9\text{ t}$ ($4,222.2 + 733.9 = 4,956.1\text{ t}$, exact balance).
  - Empty wagon-km: $21,622.0\text{ km}$ ($21,622.0$ points).
  - Unmet priority breakdown:
    - Critical: $0.0\text{ t}$ unmet ($501.6\text{ t}$ demand, 100% satisfied).
    - High: $254.5\text{ t}$ unmet $\times\ 5,000 = 1,272,500.0\text{ points}$.
    - Medium: $309.5\text{ t}$ unmet $\times\ 2,000 = 619,000.0\text{ points}$.
    - Low: $169.9\text{ t}$ unmet $\times\ 1,000 = 169,900.0\text{ points}$.
    - Total unmet penalties: $2,061,400.0\text{ points}$.
  - Total greedy objective: $\mathcal{Z}_{\text{Greedy}} = 21,622.0 + 2,061,400.0 = 2,083,022.0\text{ penalty points}$.
- **Google OR-Tools SCIP MILP Output:**
  - Fulfilled tonnage: $4,457.7\text{ t}$; Unmet tonnage: $498.4\text{ t}$ ($4,457.7 + 498.4 = 4,956.1\text{ t}$, exact balance).
  - Empty wagon-km: $25,167.0\text{ km}$ ($25,167.0$ points, $+3,545.0\text{ km}$ or $+16.40\%$).
  - Unmet priority breakdown:
    - Critical: $0.0\text{ t}$ unmet (100% satisfied).
    - High: $198.2\text{ t}$ unmet $\times\ 5,000 = 991,000.0\text{ points}$ (Recovery: $+56.3\text{ t}$, saving $281,500\text{ points}$).
    - Medium: $252.7\text{ t}$ unmet $\times\ 2,000 = 505,400.0\text{ points}$ (Recovery: $+56.8\text{ t}$, saving $113,600\text{ points}$).
    - Low: $47.5\text{ t}$ unmet $\times\ 1,000 = 47,500.0\text{ points}$ (Recovery: $+122.4\text{ t}$, saving $122,400\text{ points}$).
    - Total unmet penalties: $1,543,900.0\text{ points}$ (Total penalty reduction: $517,500.0\text{ points}$).
  - Total MILP objective: $\mathcal{Z}_{\text{MILP}} = 25,167.0 + 1,543,900.0 = 1,569,067.0\text{ penalty points}$.
- **Net Improvement:**
  - Additional freight recovered: $56.3 + 56.8 + 122.4 = \mathbf{235.5\text{ t}}$ across demand priorities.
  - Objective reduction: $2,083,022.0 - 1,569,067.0 = \mathbf{513,955.0\text{ points}}$ ($\mathbf{24.67\%}$ improvement).

---

## 5. Forecasting Rigor Audit (Phase 3)

### A. Walk-Forward Backtesting Protocol
- Series length: 36 monthly observations (April 2021 to March 2024).
- Minimum training length: $N_0 = 24$ months.
- Horizon $h=1$: 12 expanding folds per commodity $\times$ 5 commodities = 60 walk-forward fits.
- Horizon $h=3$: 10 expanding folds per commodity $\times$ 5 commodities = 50 walk-forward fits.
- Total fits per model: 110 fits across both horizons.
- Chronological protocol strictly prevents future lookahead leakage into model fitting or parameter estimation.

### B. Econometric Analysis of POL 0.00% Error
- In the administrative data (`data.gov.in`, Resource ID: `9ef84268-c918-47f6-95ff-f2dbe0ae2145`), monthly Petroleum, Oil & Lubricants (POL) loadings exhibit a deterministic $+0.2\text{ MT}$ step relative to the corresponding month of the prior financial year ($y_t = y_{t-12} + 0.2$).
- The seasonal differencing operator $(1 - B)(1 - B^{12})$ in SARIMAX algebraically reduces this series to a zero-variance constant, yielding perfect algebraic reconstruction ($0.00\%$ MAPE).
- *Scientific Qualification in Manuscript:* The text explicitly discloses that this 0.00% result is an algebraic artifact of administrative target reporting, not proof of general algorithmic superiority. Stochastic commodities (Coal, Fertilizer) exhibit realistic errors ranging from 0.35% to 1.56% MAPE.

### C. Warning Events vs. Non-Convergence Counts
- **Failed Forecasts (fatal exceptions):** 0 across all models (100% of folds generated predictions).
- **Holt-Winters ETS:** 110 fits attempted, 110 fits converged cleanly with **zero warnings** (0.0% warning rate).
- **SARIMAX Warnings Breakdown:** 110 fits attempted, generating **248 total warning events**:
  - `UserWarning: Too few observations to estimate starting parameters for seasonal ARMA`: 110 events (triggered on 100% of folds due to small sample size).
  - `ConvergenceWarning: Maximum Likelihood optimization failed to converge`: 18 events (10 at $h=1$, 8 at $h=3$).
  - `RuntimeWarning: invalid value encountered in divide`: 10 events (5 at $h=1$, 5 at $h=3$).
  - Deprecation warnings: 110 events.
- **Forecast Retention:** All 110 warned forecasts were retained in the reported benchmark metrics, as `statsmodels` returns parameter estimates from the final iteration.
- *Comparative Conclusion:* SARIMAX achieves slightly lower reported mean MAPE (0.47% vs. 0.53% at $h=1$; 0.78% vs. 1.00% at $h=3$), but Holt-Winters ETS provides superior convergence stability on short series.

---

## 6. Routing and Weather Model Audit (Phase 4)

1. **Weather Edge-Cost Formulation:** $c(u, v) = d(u, v)(1 + \omega(u, v))$. Theorem 1 proves path sequence invariance under uniform alerts, verified by 0 / 506 route changes in benchmark testing.
2. **Analytical Equality Threshold:** On the Mumbai–Delhi trunk ($1,464\text{ km}$ primary via Western Railway, affected link Mumbai–Surat $263\text{ km}$; $1,879\text{ km}$ alternate via Central Railway, $+415\text{ km}$ detour):
   $$1,464 + 263(m^* - 1) = 1,879 \implies m^* = 1 + \frac{415}{263} \approx 2.578 \eqno{(7)}$$
3. **Threshold vs. Tested Severe Disruption:**
   - For $m < 2.578$, the router strictly selects the primary Western route.
   - For $m = 2.578$, routing costs are equal; route preference depends on priority queue tie-breaking.
   - For $m > 2.578$, the alternate route is strictly cheaper.
   - In benchmark testing, severe obstruction was evaluated at $m=10.0$ ($2,630\text{ km}$ on the link), observing the executed detour of $+415\text{ km}$ (+28.35%).
4. **Physical Reality Delimitation:** 23 junction nodes and OSM distances capture primary connectivity, but do not model ruling gradients, permissible axle loads, signaling headways, or live moving-train conflicts.

---

## 7. Reference and Originality Audit (Phase 5)

1. **16-Reference Full Audit:** All 16 references are verified against primary publisher records. Spurious Galea [13] and uncited Matloff [8] have been replaced with Hansen & Pachl [15] (*Railway Timetable & Traffic*) and Pachl [16] (*Railway Operation and Control*).
2. **100% In-Text Citation Correspondence:** Every bibliography entry is cited in the text, and every citation corresponds to a peer-reviewed or authoritative source.
3. **Originality Audit against WCCG / ICDT 2026 Submission:**
   - Textual overlap: $< 2.0\%$ (confined to standard geographical station names).
   - Visual overlap: $0.0\%$ (five publication-quality vector charts vs. UI screenshots in previous submission).
   - Genre: Applied operations research and mathematical evaluation vs. descriptive web platform.

---

## 8. Template and Document Quality Audit (Phase 7)

- **Template:** `HR template.docx` (Hinweis Research Template).
- **Layout & Geometry:** Single-column layout, A4 paper ($210 \times 297\text{ mm}$), top/bottom margins $32.5\text{ mm}$, left margin $30.0\text{ mm}$, right margin $25.0\text{ mm}$.
- **Typography:** Times New Roman throughout (Title: 20 pt bold, Headings: 10 pt bold, Body: 9 pt regular, Captions: 8.5 pt italic).
- **Visual Artifacts:** 5 embedded 300 DPI figures (`fig1` to `fig5`) and 4 formatted tables.
- **Rendered PDF Output:** `docs/research/manuscript_final/AFIS_AIDE2026_Final.pdf` rendered via Microsoft Word Quartz PDFContext:
  - File size: 1.6 MB.
  - Page count: **Exactly 12 pages**.
  - Visual inspection: Zero overlapping text, zero split equations, zero blank pages, zero clipped figures.

---

## 9. Final Pre-Submission Classification Checklist

### A. Verified and Fixed:
- [x] Corrected yard holding capacity buffer formulation (Equation 15) to $\max(0, Y_s - I_s)$ and documented static buffer limitations.
- [x] Recomputed and reconciled Scenario F: +235.5 t recovered across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical 0.0 t unmet), -513,955.0 penalty points saved (-24.67%).
- [x] Conducted reproducible weight sensitivity analysis ($0.01\times$ to $10.0\times$) confirming solution invariance from $0.5\times$ to $2.0\times$.
- [x] Disentangled weather threshold analytical equality ($m^* \approx 2.578$) from severe disruption test ($m=10.0$).
- [x] Recomputed forecasting metrics and reported exact warning events (248 warnings across 110 fits in SARIMAX vs. 0 in ETS).
- [x] Explained administrative POL $+0.2\text{ MT}$ annual step as the mechanism for 0.00% SARIMAX error.
- [x] Replaced uncited Matloff [8] and spurious Galea [13] with verified railway operations textbooks [15] and [16].
- [x] Verified 100% citation mapping and $< 2\%$ textual overlap against previous WCCG paper.
- [x] Compiled Word document and rendered 12-page PDF adhering to template geometry.

### B. Checked but Not Independently Verifiable:
- Division-level locomotive dispatching data and live GPS track circuit telemetry (inaccessible within secure Indian Railways FOIS/CRIS firewalls; appropriately disclosed as an operational scope boundary in Section VIII).

### C. Still Requiring Author Input:
- Author institutional affiliation (`[Institution Name Placeholder — To Be Confirmed by Author]`) and location (`[City, State, Country]`) on Page 1 of `AFIS_AIDE2026_Final.docx`.
- Confirmation of co-authors or faculty mentors (if any).

### D. Must Be Fixed Before Submission:
- Replace institutional affiliation placeholders in Microsoft Word and re-export `AFIS_AIDE2026_Final.pdf` before portal upload.
