# Stage 1 Audit and Overlap Matrix: Existing AFIS Manuscript vs. Proposed ICITIIT 2027 Research

**Date:** October 20, 2026  
**Auditor:** Senior Research Scientist & IEEE Reviewer Audit Pass  
**Venue / Context:** ICITIIT 2027 (IEEE Conference Format, 6-Page Review Limit)

---

## 1. Existing AFIS Artifacts and Baseline Inventory

The existing research codebase and manuscripts encompass the following primary documents:
1. **Primary AIDE 2026 Manuscript:**
   - DOCX: `AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.docx`
   - PDF: `AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.pdf`
   - Markdown: `AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.md`
   - Title: *AFIS: An AI-Driven Framework for Railway Freight Management*
2. **Core Components Covered in AIDE 2026:**
   - **Module 1 (Routing):** Dijkstra shortest-path ($82.1\ \mu\text{s}$), Yen’s loopless K-SP ($286.0\ \mu\text{s}$, $K=3$, $99.6\%$ coverage), and environmental weather impedance $\omega(e)$ with analytical detour threshold ($m^* = 2.578$).
   - **Module 2 (Fleet Allocation):** Google OR-Tools SCIP MILP vs. Deterministic Greedy Baseline across six static, nominal scenarios (A: 50w/10d, B: 100w/25d, C: 250w/50d, D: 500w/100d, E: 100w/35d deficit, F: 150w/30d tight yard with seed 505); post-hoc penalty scaling sensitivity ($\rho \in [0.01\times, 10.0\times]$).
   - **Module 3 (Forecasting):** 36-month rolling-origin walk-forward forecasting across five commodities; econometric audit of 248 SARIMAX warnings (18 MLE convergence failures, 10 Hessian singularities); POL deterministic increment verification.
3. **Data Provenance in AIDE 2026:**
   - Topology: 23-node, 33-corridor representative Indian broad-gauge railway network (OpenStreetMap track distances).
   - Freight loading series: Ministry of Railways monthly loading records via OGD Platform India (Resource ID: `9ef84268-d588-465a-a308-a864a43d0070`, April 2021 to March 2024).

---

## 2. Research Questions and Contribution Overlap Matrix

| Dimension | Existing AFIS Paper (AIDE 2026) | Proposed ICITIIT 2027 Paper | Overlap Status & Distinctiveness Justification |
|:---|:---|:---|:---|
| **Core Research Focus** | Broad tripartite architecture survey: routing, nominal fleet allocation, and econometric forecasting. | Deep-dive stress-testing of railway wagon allocation under demand and yard-capacity uncertainty. | **Completely Distinct Focus:** Omits routing and forecasting; focuses exclusively on combinatorial optimization robustness under stress. |
| **Research Questions** | **RQ1:** Environmental routing & detour threshold.<br>**RQ2:** Latency/coverage of Yen's K-SP.<br>**RQ3:** Static fleet allocation trade-offs (A–F).<br>**RQ4:** Econometric forecasting stability (ETS vs SARIMAX). | **RQ1 (Demand Volatility):** How does $\pm 10\%$ to $\pm 30\%$ demand perturbation degrade fulfillment and empty haulage in greedy vs. MILP?<br>**RQ2 (Yard Chokepoint Stress):** At what yard capacity contraction threshold ($100\%$ down to $5\%$) does greedy allocation suffer severe unmet demand?<br>**RQ3 (Compound Shocks):** How do simultaneous demand surges and yard throttling impact priority-tier cargo protection and runtime? | **Zero Overlap:** New research questions specifically target uncertainty, degradation thresholds, and priority-tier sacrifice dynamics. |
| **Experimental Design** | 6 static, isolated benchmark scenarios (one seed per scenario: seeds 42, 101, 202, 303, 404, 505) with fixed nominal demand and yard buffers. | Controlled factorial stress-testing: 7 demand levels ($\pm 30\%$), 6 yard capacity levels ($100\%$ to $5\%$), combined stress grids, replicated across 10 deterministic random seeds per point. | **Genuinely New Experiments:** Evaluates dynamic system response across 500+ solver executions with statistical confidence bounds (mean $\pm$ std). |
| **Optimization Solvers** | OR-Tools SCIP MILP vs. Deterministic Greedy Baseline. | Identical solver implementations (OR-Tools SCIP MILP vs. Deterministic Greedy Baseline). | **Shared Tooling, New Evaluation:** Same foundational solver code, but subjected to systematic adversarial operational perturbations never previously tested. |
| **Datasets & Network** | 23-node railway network, OSM distances, 36-month OGD freight series. | Same 23-node railway network graph and rolling stock models (BOXN, BCNA, BFNSM, BTPN, BOBR). | **Shared Network Topology:** Preserves realistic Indian Railways broad-gauge corridor topology as benchmark substrate. OGD time-series is **not** used. |
| **Tables & Figures** | Tables I–VI (Routing, Detours, Nominal A–F, Forecast MAPE, Scenario F trade-off, Sensitivity).<br>Figs 1–7 (Workflow, Map, Latency, Detour, Empty-km, Error, POL). | Entirely new Tables I–IV and Figures 1–4 dedicated to demand elasticity curves, yard constriction degradation curves, compound stress heatmaps, and priority fulfillment trade-offs. | **Zero Result Reuse:** Every number, chart, and table in ICITIIT 2027 will be generated from newly executed stress-test experiments. |

---

## 3. Strict Rules for ICITIIT 2027 Development

1. **No Duplication of AIDE 2026 Results:** The static results from Scenarios A through F and the routing/forecasting numbers from AIDE 2026 will not be presented as new findings.
2. **Transparent Labeling:** All perturbed demand matrices and throttled yard limits are explicitly defined as *synthetic stress-test benchmarks* designed to test algorithmic robustness boundaries, not observed field telemetry.
3. **Reproducibility Guarantee:** All experiment code, seeds, raw JSON logs, summary CSVs, and visualization scripts will be stored in `docs/research/icitiit2027/`.
4. **Preservation of Existing Assets:** The existing directories (`AFIS_REVISED_FORMATTED/`, `AFIS_FINAL_CORRECTED/`) remain frozen.
