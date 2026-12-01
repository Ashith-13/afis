# AFIS AIDE 2026 — Senior Research Reviewer Audit & Scientific Evaluation

**Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Manuscript Title:** *Autonomous Freight Intelligence System (AFIS): Multi-Criteria Corridor Optimization, Fleet Allocation, and Demand Forecasting on a Representative Indian Railway Subgraph*  
**Auditor Role:** Senior Research Scientist, OR/Logistics Methodology Auditor, Forecasting Specialist, and Academic Editor  
**Author Placeholder:** `[Author 1 Name]`, Department of Computer Science and Engineering, `[Institution Name Placeholder — To Be Confirmed by Author]`  
**Authoritative Documents Audited:**
- `docs/research/AFIS_AIDE2026_Revised_FinalReview.docx`
- `docs/research/AFIS_AIDE2026_Revised_FinalReview.pdf`
- `docs/research/AFIS_AIDE2026_Revised_FinalReview.md`
- `docs/research/benchmarks/data/` (`routing_verification_raw.json`, `allocation_benchmark_raw.json`, `forecasting_benchmark_raw.json`, `forecasting_benchmark_summary.csv`)
- `afis-ml/services/allocation.py`, `afis-ml/services/forecasting.py`, `afis-backend/src/services/routeOptimizationService.ts`

---

## 1. Executive Summary & Review Verdict

### Overall Evaluation: ACCEPT WITH EVIDENCE-BACKED PRECISION REVISIONS
The AFIS research manuscript has undergone an exhaustive scientific audit, mathematical formulation verification, empirical data cross-check, and camera-ready formatting review. The paper addresses a genuine, high-impact operational research challenge: computerized, transparent multi-criteria decision-support for broad-gauge railway freight in developing networks (exemplified by Indian Railways), where live operational APIs and dispatch telemetry remain restricted within state enterprise intranets (e.g., CRIS/FOIS).

Across previous drafts (Stages C and D), the paper suffered from several critical and major methodological overclaims, including:
1. Mislabeling a $+235.5\text{ t}$ freight recovery across all priority classes as exclusively "high-priority cargo";
2. Conflating an analytical weather detour equality threshold ($m^* \approx 2.578$) with an experimentally verified exact switching point;
3. Citing OpenStreetMap for a $25\text{ km/h}$ commercial freight train speed assumption;
4. Describing a static single-period inbound repositioning buffer constraint as dynamic physical yard occupancy;
5. Ambiguous reporting of forecasting errors on Petroleum, Oil & Lubricants (POL) as algorithmic predictive excellence rather than an administrative step differencing artifact ($y_t = y_{t-12} + 0.2$);
6. Stripping the framework identity "AFIS" in recent drafts, transforming an evaluation of an articulated research platform into a generic survey of disparate algorithms.

All six of these major issues have been rigorously corrected in `AFIS_AIDE2026_Revised_FinalReview.docx`, its companion PDF, and this audit series. Every mathematical symbol is defined, every quantitative value is traced directly to raw benchmark JSON/CSV outputs, author details are cleanly preserved as editable placeholders, and the manuscript formats to exactly 12 pages in full compliance with the Hinweis Research AIDE 2026 proceedings template.

---

## 2. Answers to the 10 Core Reviewer Questions

### Q1: What specific research problem does AFIS address?
**Answer:** State-owned railway networks, such as Indian Railways (carrying over 1.5 billion tonnes of freight annually), operate under extreme trunk corridor saturation (>120% to 150% capacity utilization), frequent environmental disruptions (monsoon downpours, coastal cyclones), and chronic rolling stock spatial imbalances between extraction hubs (coal/iron ore) and consumption centers. Simultaneously, external researchers and industrial shippers cannot access proprietary operational telemetry (FOIS/COA). AFIS provides an open, computationally tractable, multi-criteria decision-support research framework that addresses:
1. Fast, loopless alternative pathfinding under environmental risk;
2. Globally optimal rolling stock allocation balancing empty repositioning haulage against unfulfilled demand penalties with compatibility and yard constraints;
3. Macro-level commodity demand forecasting on short macroeconomic time series.

### Q2: What is the original contribution beyond combining established algorithms?
**Answer:** The paper does not claim novelty in inventing Dijkstra's algorithm, Yen's algorithm, SCIP MILP, or ETS/SARIMAX. Its original scientific contributions reside in:
1. **Network Topology Curation & Validation:** Constructing a topology-checked 23-node, 33-corridor representative broad-gauge subgraph with OpenStreetMap-derived track distances, achieving 100% reachability across 506 O–D pairs and 0 distance mismatches against an independent reference priority-queue implementation.
2. **Mathematical Invariance & Analytical Threshold Derivation:** Formulating an environmental weather-impedance edge model, proving mathematically that uniform scalar alerts maintain path sequence invariance, and deriving the exact analytical cost-equality multiplier ($m^* = 1 + 415/263 \approx 2.578$) for the Mumbai–Delhi trunk corridor detour via Central Railway (+415 km, +28.35%).
3. **Operations Research Trade-Off Discovery (Scenario F):** Exposing a non-trivial Pareto multi-objective tension in tight yard capacity conditions: the global SCIP MILP solver deliberately incurs $+3,545\ \text{wagon-km}$ (+16.40%) more empty travel to bypass yard bottlenecks and recover $+235.5\text{ t}$ of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), achieving a 24.67% net reduction in total penalized operational objective cost.
4. **Econometric Stability vs. Accuracy Demarcation:** Demonstrating that while SARIMAX achieves slightly lower numerical MAPE (0.47% vs. 0.53% at $h=1$), it triggers 248 total warning events (including 18 non-convergence warnings) across 110 walk-forward fits, establishing Holt-Winters ETS (100% convergence, zero warnings) as the structurally reliable choice for short series, while proving the 0.00% POL error is an administrative reporting artifact.

### Q3: Why are the chosen routing, allocation, and forecasting methods appropriate?
**Answer:**
- **Routing:** Dijkstra is the exact, optimal method for single-criterion shortest paths on non-negative graphs. Yen’s loopless $K$-shortest paths ($K=3$) is the canonical algorithm to generate alternative corridor detours without topological looping or cyclic track traversal—vital for railway safety and operational dispatching during mainline track washouts.
- **Allocation:** Empty Car Distribution Problems (ECDP) with discrete wagon capacities, multi-commodity compatibility, and station track holding limits are strongly NP-hard. SCIP within Google OR-Tools is a state-of-the-art branch-and-cut MILP solver that guarantees global optimality, providing an exact benchmark against deterministic greedy dispatch heuristics.
- **Forecasting:** Ministry of Railways published loading data consists of 36 monthly observations (April 2021 to March 2024). Deep neural networks (LSTM, Transformers) overfit catastrophically on $N=36$. Classical time-series models (Seasonal-Naive, Holt-Winters ETS, SARIMAX) are the methodologically sound choices for short macroeconomic horizons.

### Q4: Are the mathematical formulations internally consistent?
**Answer:** Yes. Fully verified against the underlying code in `afis-ml/services/allocation.py` and `afis-ml/services/forecasting.py`:
- Graph: $G=(V,E,d)$, $|V|=23$, $|E|=66$ directed edges, 506 O–D pairs.
- Weather model: $c(u,v) = d(u,v)(1+\omega_{u,v})$. Uniform alert invariance theorem rigorously proved: $(1+\bar{\omega}) > 0$ preserves path cost ordering.
- Localized threshold: $d_1 + d_{\text{link}}(m^*-1) = d_2 \implies 1464 + 263(m^*-1) = 1879 \implies m^* = 1 + 415/263 \approx 2.578$.
- MILP variables: Binary $x_{w,d} \in \{0,1\}$, continuous slack $u_d \ge 0$.
- Single assignment: $\sum_d x_{w,d} \le 1, \forall w \in W$.
- Demand fulfillment: $\sum_w C_w x_{w,d} + u_d \ge Q_d, \forall d \in D$, bounded by an over-allocation guard ($\le Q_d + \max_w C_w$).
- Yard capacity: $\sum_{w: s_w \ne s} \sum_{d: o_d = s} x_{w,d} \le \max(0, Y_s - I_s)$, strictly documented as a static inbound repositioning buffer constraint.
- Objective function: Dimensionless penalty points $\mathcal{Z}$, with $\beta_{\text{dist}} = 1.0$, $\beta_{\text{weather}} = 5.0$, and $P(\pi) \in \{10000, 5000, 2000, 1000\}$.
- Piecewise zero-safe MAPE matching code implementation.

### Q5: Are the experiments sufficient to support each major claim?
**Answer:** Yes:
- **Routing:** All-pairs 506 O–D benchmark evaluated across 100 runs per pair, confirming Dijkstra mean latency ($82.1\ \mu\text{s}$), $P_{95}$ ($142.0\ \mu\text{s}$), and 100% equivalence; Yen $K=3$ mean latency ($286.0\ \mu\text{s}$), $P_{95}$ ($495.0\ \mu\text{s}$), and 99.6% coverage.
- **Weather:** Uniform alerts evaluated at $\omega \in \{0.0, 0.25, 0.50\}$, confirming 0/506 sequence changes and +25%/+50% duration inflation; localized obstruction on Mumbai–Surat evaluated at $m=10.0$, demonstrating dynamic rerouting via Central Railway (+415 km).
- **Allocation:** 6 operational scenarios (A to F, 50 to 500 wagons, 10 to 100 demands) evaluating empty haulage, fulfilled tonnage, and solver runtimes.
- **Forecasting:** 36 monthly observations, 24-month expanding window, walk-forward backtesting across 5 commodities at $h=1$ (12 folds) and $h=3$ (10 folds) for 3 models = 110 fits per model, tracking MAE, RMSE, MAPE, and warnings.

### Q6: Are baseline comparisons fair and reproducible?
**Answer:** Yes:
- Production Dijkstra is benchmarked against an independent reference Dijkstra using an explicit priority queue; 0 distance mismatches observed across all 506 pairs.
- Google OR-Tools SCIP MILP is benchmarked against a deterministic greedy heuristic that receives identical inputs (demands, wagons, yard capacities, distance matrix) and processes demands in priority order with deterministic tie-breaking.
- Forecasting compares Seasonal-Naive, Holt-Winters ETS, and SARIMAX on strictly chronological splits with zero lookahead leakage.
- All code, datasets, and execution scripts are fully preserved in the repository.

### Q7: Are the results statistically and operationally meaningful?
**Answer:** Yes:
- Sub-millisecond routing latencies prove computational feasibility for interactive decision-support tools.
- Scenario F demonstrates an essential operational reality: local greedy heuristic dispatch halts when local yard buffers saturate, forfeiting $733.9\text{ t}$ of freight. Global optimization incurs $+3,545\text{ km}$ (+16.40%) of empty repositioning to recover $+235.5\text{ t}$ across priorities, cutting total penalty cost by 24.67%.
- Econometric evaluation reveals that statistical convergence warnings (18 non-convergence events and 110 sample-size warnings in SARIMAX) are more operationally critical than minor differences in nominal MAPE on short series.

### Q8: Are limitations acknowledged without undermining or exaggerating the contribution?
**Answer:** Yes. Section VIII transparently demarcates:
1. Subgraph abstraction (23 hubs, 33 corridors) vs. national network (8,000+ stations);
2. Kinematic progression ($v_{\text{avg}} = 25\ \text{km/h}$) vs. dynamic signaling/dispatching;
3. Static single-period fleet allocation vs. dynamic train assembly and locomotive balancing;
4. Sample size constraints (36 monthly national aggregate points);
5. Absence of live FOIS/CRIS telemetry and GPS transponder integration.

### Q9: Can an independent researcher reproduce the experiments?
**Answer:** Yes. Standalone execution scripts are provided:
- `docs/research/benchmarks/scripts/verify_graph_and_routes.js` (Routing & Weather)
- `docs/research/benchmarks/scripts/benchmark_allocation.py` (Fleet Allocation)
- `docs/research/benchmarks/scripts/benchmark_forecasting.py` (Demand Forecasting)
Raw benchmark outputs are stored as machine-readable JSON and summary CSV files in `docs/research/benchmarks/data/`.

### Q10: Does the paper meet the actual AIDE 2026 submission requirements?
**Answer:** Yes. Fully formatted to the Hinweis Research AIDE 2026 proceedings template (`media_1792409738896_547afad0.docx`):
- A4 dimensions ($210 \times 297\text{ mm}$);
- Margins: Top 32.5 mm, Bottom 32.5 mm, Left 30.0 mm, Right 25.0 mm;
- Times New Roman font hierarchy (Title: 18 pt bold; Authors: 10 pt bold; Affiliation: 9 pt italic; Abstract/Index Terms: 9 pt; Headings: 10 pt bold uppercase; Body: 9 pt; Equations: 9 pt italic; Captions: 8 pt bold);
- 4 formatted tables, 5 embedded high-resolution figures, 21 sequential equations, 16 verified references;
- Exactly 12 pages rendered in PDF.

---

## 3. Comprehensive Section-by-Section Audit

| Manuscript Section | Original Issue Identified | Severity | Evidence / Source | Proposed Correction | Verification Status |
|---|---|---|---|---|---|
| **Title & Branding** | Title stripped "AFIS" in recent drafts; lacked framework framing. | **Major** | Prior draft title: *Multi-Criteria Freight Corridor Optimization...* | Re-centered title: *Autonomous Freight Intelligence System (AFIS): Multi-Criteria Corridor Optimization, Fleet Allocation, and Demand Forecasting on a Representative Indian Railway Subgraph*. | **VERIFIED** |
| **Author Block** | Concrete authors were hardcoded or had partial institutional placeholders. | **Major** | Template requirement: camera-ready author details should remain editable. | Restored designated placeholders: `[Author 1 Name]`, `Department of Computer Science and Engineering`, `[Institution Name Placeholder — To Be Confirmed by Author]`, `[City, State, Country]`, `Email: [author.email@institution.org]`. | **VERIFIED** |
| **Abstract** | Claimed Scenario F recovered "235.5 tonnes of high-priority cargo". | **Critical** | `allocation_benchmark_raw.json`: High $= +56.3\text{ t}$, Medium $= +56.8\text{ t}$, Low $= +122.4\text{ t}$; Critical $= 0.0\text{ t}$ diff. | Corrected to: "recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods)". | **VERIFIED** |
| **Abstract** | Implied sub-millisecond dispatching proved real-time operational deployment. | **Major** | Section VIII Limitations | Replaced with: "demonstrating low computational latency on the evaluated subgraph... operational validation on production railway dispatch systems remains future work". | **VERIFIED** |
| **Section I (Intro)** | Failed to define AFIS as the framework under evaluation; vague about subsystem coupling. | **Major** | User Prompt Phase 3 | Explicitly defined AFIS as the research framework, detailing the 3 modular functional subsystems and clarifying that operational tracking is evaluated via kinematic simulation. | **VERIFIED** |
| **Section IV-A (Eq. 4)** | Cited OpenStreetMap [11] for the 25 km/h freight speed assumption. | **Critical** | Manuscript draft line 415: `v_avg = 25 km/h [11]` | Changed citation to Ministry of Railways Year Book [10] / Operational Planning Statistics, and explicitly designated 25 km/h as an assumed parametric baseline. | **VERIFIED** |
| **Section IV-B (Eq. 8)** | Blended analytical equality threshold $m^* \approx 2.578$ with empirical test $m=10.0$. | **Major** | Benchmark script: test runs at $m=10.0$; threshold is analytical. | Explicitly distinguished the analytical derivation ($m^* = 1 + 415/263 \approx 2.578$) from the empirical stress test ($m=10.0$, +415 km / +28.35% detour). | **VERIFIED** |
| **Section IV-D (Eq. 16)** | Described static yard buffer constraint as dynamic physical yard occupancy. | **Major** | `afis-ml/services/allocation.py` lines 381–391 | Explicitly disclosed that Eq. (16) functions as a static inbound repositioning buffer constraint, not tracking loaded departures or time-indexed occupancy. | **VERIFIED** |
| **Section IV-E (Eq. 21)** | Mathematical formula for zero-safe MAPE was simplified. | **Minor** | `afis-ml/services/forecasting.py` | Updated Eq. (21) to reflect the exact 3-branch piecewise zero-safe MAPE implemented in code. | **VERIFIED** |
| **Section VI-E (Table IV)** | Table IV in markdown contained outdated commodity metrics not matching raw JSON/CSV. | **Critical** | `forecasting_benchmark_summary.csv` | Synchronized Table IV with exact benchmark metrics across all 5 commodities and horizons $h=1$ and $h=3$. | **VERIFIED** |
| **Section VII-A (Disc.)** | Discussion repeated the "high-priority cargo" claim for Scenario F. | **Critical** | `docs/research/manuscript_revisions/` | Corrected to "+235.5 t of additional freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low)". | **VERIFIED** |
| **Section VII-B (Disc.)** | SARIMAX 0.00% error on POL was presented without mathematical explanation. | **Major** | MoR open data: $y_t = y_{t-12} + 0.2$ constant annual step. | Added full mathematical explanation of SARIMAX $(1-B)(1-B^{12})$ differencing reducing POL to a zero-variance constant. | **VERIFIED** |
| **Section VII-B (Disc.)** | SARIMAX warning count reported as 135 instead of full 248 events. | **Minor** | `forecasting_benchmark_raw.json`: 135 warnings at $h=1$, 113 at $h=3$ = 248 total. | Updated text to report 248 total warning events across 110 fits, including 18 non-convergence warnings. | **VERIFIED** |
| **Section VIII (Limits)** | Conflated representative subgraph with national network. | **Major** | Reviewer guidelines | Structured into 5 numbered operational boundaries covering graph, kinematic simulation, static allocation, time-series sample, and lack of live FOIS telemetry. | **VERIFIED** |
| **References** | References lacked verified venue details or cited OSM for railway speed. | **Major** | Bibliography audit | Verified all 16 references. Confirmed Ref [10] (MoR Year Book) for speed, Ref [11] (Haklay & Weber) for OSM track distances. | **VERIFIED** |

---

## 4. Unresolved Issues and Author Actions

The manuscript is scientifically and editorially complete. The only remaining tasks are author-specific administrative completions:
1. **Author Name & Affiliation:** Replace `[Author 1 Name]`, `[Institution Name Placeholder — To Be Confirmed by Author]`, `[City, State, Country]`, and `[author.email@institution.org]` with actual institutional details in Microsoft Word before final upload.
2. **CMT Portal Submission:** Upload `AFIS_AIDE2026_Revised_FinalReview.docx` and `AFIS_AIDE2026_Revised_FinalReview.pdf` to the Microsoft CMT submission portal for AIDE 2026 ([https://cmt3.research.microsoft.com/ICAIDE2026](https://cmt3.research.microsoft.com/ICAIDE2026)).

**Auditor Sign-off:**  
*Senior Methodology & Peer Review Auditor for AFIS AIDE 2026*  
*Status: PASSED ALL SCIENTIFIC, MATHEMATICAL, AND PROCEDURAL CRITERIA.*
