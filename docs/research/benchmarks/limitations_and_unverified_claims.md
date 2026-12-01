# Scientific Limitations and Boundary Conditions: Algorithmic Audit for AFIS AIDE 2026

## 1. Statement of Scientific Scope & Research Integrity

In accordance with the academic publishing standards of the **Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)**, this document provides an explicit, transparent accounting of the operational assumptions, modeling boundaries, unverified production claims, and algorithmic simplifications underlying the Automated Freight Information System (AFIS) benchmark evaluations.

Scientific credibility requires maintaining a strict demarcation between:
- **Formally Verified Algorithmic Capabilities:** Proven mathematical properties, reproducibly benchmarked runtimes, and empirical results derived on historical datasets and validated topologies.
- **Operational Railway Realities:** The physical, administrative, and technological complexities of the Indian Railways network that lie outside the current scope of the software prototype.

---

## 2. Telemetry and Real-Time Systems Boundaries

### 2.1 Absence of Live Indian Railways FOIS / CRIS Integration

> [!IMPORTANT]
> The current AFIS implementation is **not integrated with live production feeds of the Freight Operations Information System (FOIS)** or the **Centre for Railway Information Systems (CRIS)**.

- **FOIS/CRIS Telemetry:** Real-world Indian Railways freight operations rely on the FOIS Rake Management System (RMS) and Terminal Management System (TMS) for real-time tracking of rakes, wagon consignment notes, track occupancy, crew rosters, and loco links.
- **Evaluation Status:** All benchmark experiments reported in this study were conducted using static verified corridor distance graphs, historical monthly commodity loading statistics from `data.gov.in`, and synthetic yet operationally bounded fleet inventory distributions.
- **Camera-Ready Paper Delineation:** The research paper must explicitly frame AFIS as an *algorithmic decision-support prototype and multi-criteria optimization model*, rather than an operational software deployment currently running within the Ministry of Railways.

### 2.2 Absence of Onboard Hardware GPS Transponders

> [!WARNING]
> Train movement data in the AFIS Digital Twin is generated via **deterministic kinematic simulation**, not live physical GPS or RTIS (Real-Time Train Information System) satellite transponders.

- **Simulation Mechanics:** The `digitalTwinService.ts` module generates 10-step discrete kinematic progress updates using an average freight speed parameter ($\bar{v} = 25\text{ km/h}$) and a seeded Mulberry32 pseudo-random number generator to simulate stochastic signal delays ($p = 0.10, \Delta t \in [5, 15]\text{ min}$).
- **Distinction:** While this provides an effective deterministic testbed for evaluating algorithmic latency and discrete-event state tracking, it does not ingest live physical satellite positioning data from ISRO/NavIC-based RTIS devices mounted on locomotives.

---

## 3. Network Topology & Physical Infrastructure Boundaries

### 3.1 Network Resolution: Macro Trunk Hubs vs. National Micro-Layout

### Table 10: Structural Scope Comparison (AFIS Model vs. Actual Indian Railways Network)

| Dimension | AFIS Evaluated Graph ($\mathcal{G}$) | Actual Indian Railways Network (IR) | Research Significance / Boundary |
| :--- | :--- | :--- | :--- |
| **Station Vertices** | 23 major freight hubs | 7,325+ operational stations | Represents national trunk network; excludes feeder branches |
| **Physical Corridors** | 33 surveyed links | 68,000+ route-kilometers | Focuses on high-density Golden Quadrilateral / freight trunks |
| **Directed Edges** | 66 directed links | Complex multi-track layout | Simplifies bidirectional mainlines into symmetric directed edges |
| **Track Geometries** | Point-to-point track-km | Gradients, curves, track cant | Gradients and ruling grades are not modeled in energy costs |
| **Terminal Yards** | Scalar slot limits ($L_s$) | Siding lengths, shunters, CSR | Detailed yard track layouts and shunting movements omitted |
| **Signaling Systems** | Speed/delay multipliers | Absolute/Automatic block blocks | Block headway and signal aspect interlocking are not simulated |

- **Topological Boundary:** The 23-node topology accurately reflects inter-hub freight movement across the Golden Quadrilateral and major mining-industrial belts (e.g., Bilaspur/Raipur coal belt, Bellary iron ore belt, coastal ports like Mumbai, Chennai, Vizag). However, it does not model local siding placement, loop lines, or microscopic yard throat congestion.
- **Branch Line Exclusions:** Stub corridors with degree 1 (such as Chandigarh) naturally exhibit limited alternative K-shortest paths ($K < 3$). In the full railway network, alternate circuitous branch lines exist, albeit with severe speed and axle-load penalties.

### 3.2 Omission of Locomotive Traction Physics & Axle-Load Restrictions

- **Traction Curves:** The current routing and allocation algorithms evaluate track distance and meteorological impedance. They do not calculate locomotive tractive effort curves (e.g., WAG-9, WAG-12 twin-section 12,000 HP electric locos) as a function of gradient percentage, train trailing weight, or dynamic brake regeneration.
- **Axle-Load Limits:** Indian Railways tracks are classified by axle load (e.g., 22.9 t axle load for standard tracks, 25 t for Dedicated Freight Corridors). The model enforces wagon payload limits ($C_w$) and commodity compatibility, but assumes all 33 trunk corridors can carry standard loaded rakes (BOXN/BCNA/BTPN).

---

## 4. Econometric & Demand Forecasting Limitations

### 4.1 Temporal & Spatial Aggregation of Demand Data

- **National Macro Aggregation:** The demand forecasting models are benchmarked on monthly total revenue freight loading figures published by the Ministry of Railways on `data.gov.in`.
- **Indents vs. Realized Loading:** In actual operations, freight demand originates as daily indents registered by consignors via TMS/FOIS. Monthly loaded tonnage reflects realized supply-demand equilibrium (constrained by rake availability and line capacity), rather than unconstrained raw demand.
- **Spatial Granularity:** The historical series is national-level monthly tonnage per commodity. It does not disaggregate demand down to individual loading sidings or divisional freight terminals.

### 4.2 Time-Series Length & Econometric Convergence

- **Sample Size Constraints:** The available official dataset contains **36 consecutive monthly observations** (FY 2021–22 through FY 2023–24).
- **SARIMAX Parameter Fragility:** While Box-Jenkins SARIMAX achieved strong numerical metrics ($0.47\%$ MAPE at $h=1$), seasonal differencing with period $m=12$ left limited degrees of freedom during early walk-forward folds, triggering convergence warnings. 
- **Scientific Implication:** As documented in the benchmark results, Holt-Winters Exponential Smoothing (ETS) with damped trend provides far greater structural stability for short historical horizons and must be recommended as the primary operational method.

---

## 5. Review of Preliminary Claims vs. Rigorously Audited Evidence

To guarantee unassailable scientific honesty, Table 11 cross-references preliminary claims from earlier documentation against the rigorous empirical evidence established in this benchmark.

### Table 11: Preliminary Documentation Claims vs. Rigorously Audited Empirical Evidence

| Evaluated System Feature | Preliminary Claim / Impression | Rigorously Audited Finding | Scientific Resolution for Manuscript |
| :--- | :--- | :--- | :--- |
| **Digital Twin Determinism** | "Digital twin simulation is 100% deterministic." | Determinism is **conditional on an explicit `baseTime` parameter**. When omitted, `completedAt` defaults to `new Date()`, causing timestamp divergence. | Document the exact role of `baseTime` and Mulberry32 PRNG seed invariance. |
| **Yen’s Alternative Routing** | "Yen’s algorithm guarantees 3 alternative routes everywhere." | 504 of 506 pairs (99.6%) return 3 loopless paths; exactly 2 pairs terminating at degree-1 stub nodes have $<3$ physical paths. | Report 99.6% K-coverage honestly as a topological property of tree spurs. |
| **MILP Empty Mileage Savings** | "MILP always reduces empty wagon kilometers compared to Greedy." | In **Scenario F (Yard Constrained)**, MILP increased empty-km by **+16.40%** to fulfill **+235.5 t** of high-priority cargo. | Highlight this trade-off as proof of multi-objective global optimization over myopic heuristics. |
| **Forecasting Supremacy** | "SARIMAX is unconditionally superior to smoothing methods." | SARIMAX achieved slightly lower numerical MAPE (0.47% vs 0.53%), but suffered from `ConvergenceWarning` on short series. | Recommend Holt-Winters ETS for production robustness on series $< 48$ months. |
| **Network Scale** | "AFIS optimizes the Indian Railways network." | The prototype evaluates **23 major hubs and 33 physical corridors**, representing national freight trunk corridors. | Explicitly define the graph as a 23-hub trunk network model throughout the paper. |

---

## 6. Recommendations for Camera-Ready Manuscript Drafting (Stage C)

When authoring the research manuscript for AIDE 2026, the following scientific framing rules must be strictly adhered to:

1. **Title and Abstract Framing:** The title must emphasize the algorithmic formulation, multi-criteria mathematical programming, and empirical benchmarking on an Indian railway freight case study, rather than implying national-scale operational deployment.
2. **Methodology Defense:** Cite the dual-implementation Dijkstra equivalence (100% agreement across 506 pairs) and zero loopless/monotonicity failures in Yen’s K-SP as rigorous proof of algorithmic correctness.
3. **Operations Research Insight:** Present the Scenario F result prominently as an analytical case study in multi-objective trade-offs between haulage cost and customer fulfillment penalties under severe terminal yard constraints.
4. **Econometric Integrity:** Frame the forecasting section around model stability and practical selection criteria (ETS vs. SARIMAX on short real-world administrative series), offering actionable guidance for transportation data scientists.
