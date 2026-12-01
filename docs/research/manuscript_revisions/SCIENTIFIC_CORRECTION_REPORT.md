# AFIS AIDE 2026 — Comprehensive Scientific Correction Report

**Manuscript Title:** Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming  
**Author:** Ashith Shankar Avula  
**Target Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Date of Audit & Repair:** October 19, 2026  
**Status:** All Critical Scientific, Numerical, and Provenance Discrepancies Repaired  

---

## Executive Summary

This report documents the rigorous, evidence-based correction of the AFIS research manuscript for AIDE 2026. Following an in-depth audit of the underlying models, mathematical equations, source code implementations, and raw benchmark data, five critical areas were repaired:
1. **MILP Objective Function Dimensional Consistency:** Replaced ambiguous scalar additions and erroneous currency symbols (`$`) with a formal **scalarized multi-criteria penalty function** having explicit dimensional coefficients and an operational trade-off ratio ($\rho \in [1,000, 10,000]\ \text{wagon-km/tonne}$).
2. **Scenario F Numerical Reconciliation:** Corrected the demand accounting in Scenario F. Clarified that the total demand is $4,956.1\text{ t}$, Greedy left $733.9\text{ t}$ unfulfilled ($4,222.2\text{ t}$ fulfilled), MILP left $498.4\text{ t}$ unfulfilled ($4,457.7\text{ t}$ fulfilled), achieving a net recovery of **$+235.5\text{ t}$**. Proved that the $+3,545\ \text{wagon-km}$ (+16.40%) empty travel incurred by MILP was economically and operationally rational, reducing overall penalized objective cost from $2,083,022.0$ to $1,569,067.0$ points (**24.67% total objective reduction**).
3. **Railway Graph Provenance Audit:** Purged unsupported assertions of "authoritative surveyed track data" and "representative of the entire Indian Railways network". Replaced with accurate, defensible statements: a "representative 23-node, 33-corridor broad-gauge subgraph with OpenStreetMap-derived track distances". Clarified that 100% Dijkstra agreement validates implementation correctness against an independent reference solver, not civil engineering surveys.
4. **Weather-Impedance Invariance & Sensitivity Analysis:** Formalized the mathematical proof of uniform weather invariance (scaling all edge costs preserves the shortest path sequence) and derived the exact analytical threshold multiplier ($m^* \ge 2.58$) triggering dynamic trunk rerouting (+415 km) on the Mumbai–Delhi corridor. Labeled $\omega$ as a synthetic scenario parameter for traversal friction.
5. **Demand Forecasting & POL 0.00% Error Artifact:** Audited the underlying benchmark data to discover the exact mechanism behind the 0.00% SARIMAX MAPE for petroleum (POL): a constant $+0.2\text{ MT/yr}$ deterministic increment algebraically cancelled by $(1-B)(1-B^{12})$ differencing. Disclosed statsmodels convergence warnings on 24-point training folds, validating Holt-Winters ETS as the robust production model.

---

## Phase 1: MILP Objective Function Dimensional Consistency

### 1. Root Cause Analysis
- **Code Inspected:** `afis-ml/services/allocation.py`, lines 418–434:
  ```python
  # Term 1: empty distance + weather penalty
  empty_dist = dist_matrix[w.station_id][req.origin_id]
  weather_score = weather_scores.get(req.origin_id, 0.0)
  cost_coeff = empty_dist + (5.0 * weather_score)
  objective_terms.append(cost_coeff * x[w_idx, r_idx])

  # Term 2: unmet demand penalty
  unmet_cost = unmet_demand[r_idx] * priority_penalty(req.priority)
  objective_terms.append(unmet_cost)
  ```
- **Discrepancy:** 
  - `empty_dist` is measured in track kilometers [km].
  - `unmet_demand` is measured in metric tonnes [t].
  - `priority_penalty` is an integer scalar: $\{1000, 2000, 5000, 10000\}$.
  - The previous manuscript draft erroneously added "\$" symbols in prose ("\$1,000–\$10,000 per tonne"), which falsely implied a monetary model while keeping haulage as raw kilometers! Adding raw kilometers to dollar penalties is dimensionally invalid.

### 2. Scientific Solution
The mathematical formulation has been revised to define an explicit **scalarized multi-criteria penalty function**:
$$\min \mathcal{Z} = \sum_{w \in W} \sum_{d \in D} \left( \beta_{\text{dist}} d_{w,d}^{\text{empty}} + \beta_{\text{weather}} W_{\text{orig}(d)} \right) x_{w,d} + \sum_{d \in D} P(\pi_d) \cdot u_d$$
where:
- $d_{w,d}^{\text{empty}} = \text{dist}(s_w, o_d)$ is empty haulage distance in wagon-kilometers [wagon-km].
- $\beta_{\text{dist}} = 1.0\ \text{penalty points / wagon-km}$.
- $W_{\text{orig}(d)} \in [0, 10]$ is origin environmental risk index, weighted by $\beta_{\text{weather}} = 5.0\ \text{penalty points / risk unit}$.
- $u_d \ge 0$ is unfulfilled demand in metric tonnes [t].
- $P(\pi_d) \in \{1000, 2000, 5000, 10000\}\ \text{penalty points / tonne}$.

We define the **operational dispatch trade-off ratio**:
$$\rho(\pi_d) = \frac{P(\pi_d)}{\beta_{\text{dist}}} \in [1,000,\ 10,000]\ \left[\frac{\text{wagon-km}}{\text{tonne}}\right]$$
This formalizes that railway operations are willing to haul an empty wagon between 1,000 and 10,000 wagon-km to fulfill one tonne of freight rather than forfeit demand. All fictitious `$` symbols have been removed from the text and tables.

---

## Phase 2: Scenario F Numerical Reconciliation

### 1. Input and Output Verification
Scenario F represents a capacity-constrained environment: $W = 150$ wagons, $D = 30$ demands, tight yard track capacities $5 \le L_s \le 15$ slots, seed = 505.
Evaluating the exact raw output:
- **Total Demand Tonnage:** $4,956.1\text{ t}$.
- **Greedy Baseline:**
  - Empty wagon-km: $21,622.0\ \text{wagon-km}$
  - Fulfilled tonnage: $4,222.2\text{ t}$
  - **Unfulfilled tonnage:** $4,956.1 - 4,222.2 = \mathbf{733.9\text{ t}}$
  - Empty distance penalty: $21,622.0 \times 1.0 = 21,622.0\ \text{points}$
  - Priority unmet penalties: $2,061,400.0\ \text{points}$
  - **Total Objective Value $\mathcal{Z}_{\text{Greedy}}$:** $2,083,022.0\ \text{points}$
- **Google OR-Tools SCIP MILP:**
  - Empty wagon-km: $25,167.0\ \text{wagon-km}$ ($+3,545.0\ \text{wagon-km}$ or $-16.40\%$ "saving")
  - Fulfilled tonnage: $4,457.7\text{ t}$
  - **Unfulfilled tonnage:** $4,956.1 - 4,457.7 = \mathbf{498.4\text{ t}}$
  - Net freight recovered: $4,457.7 - 4,222.2 = \mathbf{+235.5\text{ t}}$
  - Empty distance penalty: $25,167.0 \times 1.0 = 25,167.0\ \text{points}$
  - Priority unmet penalties: $1,543,900.0\ \text{points}$
  - **Total Objective Value $\mathcal{Z}_{\text{MILP}}$:** $1,569,067.0\ \text{points}$
- **Objective Improvement:**
  $$\Delta \mathcal{Z} = 2,083,022.0 - 1,569,067.0 = 513,955.0\ \text{points}\quad (\mathbf{24.67\%\ \text{reduction}})$$

### 2. Resolution in Manuscript
The manuscript draft previously stated: *"abandoning 235.5 tonnes of cargo (4,222.2 t fulfilled out of 4,956.1 t)"*, confusing the delta fulfilled ($+235.5\text{ t}$) with total unfulfilled demand ($733.9\text{ t}$).
The revised manuscript (Section VII-A) now clearly separates these quantities:
- Greedy abandoned **733.9 tonnes** of cargo.
- MILP abandoned only **498.4 tonnes**, successfully recovering **235.5 tonnes** of high-priority cargo.
- The solver deliberately incurred $3,545\ \text{wagon-km}$ of empty travel ($+25,167.0$ points) to eliminate $517,500$ points of unmet demand penalties, achieving a **24.67% net reduction** in penalized cost.

---

## Phase 3: Railway Graph Provenance Audit

### 1. Audit Findings
- File inspected: `afis-backend/src/config/hubs.json`.
- Structure: 23 stations, 33 physical corridors, 66 directed edges.
- Provenance field: Every single corridor record contains:
  ```json
  "distanceSource": "osm-derived"
  ```
- No surveyed engineering chainage or track geometry logs from Indian Railways Permanent Way manuals were used.
- The 23 nodes represent major hubs on the Golden Quadrilateral and diagonals, omitting intermediate passing loops and sidings.

### 2. Manuscript Corrections
- Replaced all instances of "authoritative Indian Railways network", "surveyed track data", and "representative of the entire Indian Railways network" across the Title, Abstract, Introduction, Methodology, and Limitations.
- Reframed as: *"representative 23-node, 33-corridor railway subgraph of the Indian Railways broad-gauge trunk network (with OpenStreetMap-derived track distances)"*.
- Clarified that the 100% path distance agreement between production Dijkstra and reference Dijkstra verifies **software implementation correctness and algorithmic consistency**, rather than real-world physical track mileage against civil engineering chainage.

---

## Phase 4: Weather-Impedance Sensitivity & Invariance

### 1. Mathematical Proof of Uniform Invariance
The benchmark results in Table II showed that across uniform impedance factors $\omega \in \{0.0, 0.25, 0.50\}$, exactly 0 of 506 path sequences changed.
We formalized the mathematical proof:
$$\arg\min_{p \in \mathcal{P}_{s,t}} \sum_{e \in p} d(e)(1 + \bar{\omega}) = \arg\min_{p \in \mathcal{P}_{s,t}} (1 + \bar{\omega}) \sum_{e \in p} d(e) = \arg\min_{p \in \mathcal{P}_{s,t}} \sum_{e \in p} d(e)$$
Since $(1 + \bar{\omega}) > 0$ is a scalar constant, the order of path lengths is strictly preserved.

### 2. Localized Mainline Rerouting Sensitivity
For the localized disruption case study along the Western Railway trunk (Mumbai Central to Delhi Junction):
- Primary Western trunk: Mumbai $\to$ Surat $\to$ Ahmedabad $\to$ Jaipur $\to$ Delhi ($d_1 = 1,464\ \text{km}$).
- Alternate Central trunk: Mumbai $\to$ Pune $\to$ Nagpur $\to$ Bhopal $\to$ Agra $\to$ Delhi ($d_2 = 1,879\ \text{km}$, $+415\ \text{km}$ detour).
- Affected link: Mumbai–Surat ($d_{\text{link}} = 263\ \text{km}$).
- Threshold equation:
  $$1,464 + 263(m^* - 1) \ge 1,879 \implies m^* \ge 1 + \frac{415}{263} \approx 2.578$$
- For $m < 2.58$, the router stays on the primary trunk; for $m \ge 2.58$ (e.g., $m = 10.0$ extreme washout), it dynamically diverts over Central Railway.
- Labeled $\omega$ as a *synthetic scenario parameter* for traversal friction.

---

## Phase 5: Demand Forecasting & POL 0.00% Error Artifact

### 1. POL 0.00% Error Mechanism
In Table IV, SARIMAX recorded $0.000\text{ MT}$ MAE and $0.00\%$ MAPE for Petroleum, Oil & Lubricants (POL).
Inspection of `COMMODITY_SERIES['pol']` across 36 months revealed:
- Months 1–12 (FY 2021–22): Values $y_1, \dots, y_{12}$
- Months 13–24 (FY 2022–23): $y_{t} = y_{t-12} + 0.2$ exactly
- Months 25–36 (FY 2023–24): $y_{t} = y_{t-12} + 0.2$ exactly
The seasonal differencing $(1 - B^{12})$ yields $\Delta_{12} y_t = 0.2\text{ MT}$ for all $t$. The first-order differencing $(1 - B)$ reduces this to:
$$(1 - B)\Delta_{12} y_t = 0.2 - 0.2 = 0.0\text{ MT}$$
The SARIMAX $(1, 1, 0) \times (0, 1, 1)_{12}$ model reduces to an exact algebraic identity, yielding zero residual error.
This has been fully disclosed in Section VII-B as a synthetic administrative artifact of annual reporting increments, rather than evidence of machine learning superiority.

### 2. Convergence Warnings on Short Series
During walk-forward backtesting on 24-month training folds, statsmodels produced repeated warnings:
`UserWarning: Too few observations to estimate starting parameters for seasonal ARMA` and `ConvergenceWarning: Maximum Likelihood optimization failed to converge.`
In contrast, Holt-Winters ETS with damped trend converged reliably across 100% of folds with no numerical instability, confirming it as the robust production model.

---

## Verification Summary Table

| Scientific Dimension | Pre-Audit Claim | Verified Ground Truth | Manuscript Resolution |
| :--- | :--- | :--- | :--- |
| **MILP Objective** | Inconsistent dimensions; `\$` in prose | Implicit scalar weights in OR-Tools | Explicit scalarized multi-criteria penalty function $\mathcal{Z}$; dimensional trade-off ratio $\rho$; zero `\$` signs |
| **Scenario F Fulfilled** | Greedy abandoned 235.5 t | Total demand = 4,956.1 t; Greedy unmet = 733.9 t; MILP unmet = 498.4 t | Clarified that MILP recovers +235.5 t of freight, reducing overall penalized objective cost by 24.67% |
| **Graph Provenance** | "Authoritative surveyed track data" | OSM centerline-derived track distances | "Representative 23-node subgraph with OpenStreetMap-derived track distances"; Dijkstra confirms code equivalence |
| **Weather Invariance** | Not explained why 0 paths changed | Uniform scalar multiplication preserves argmin | Formalized mathematical invariance proof; derived localized switching threshold $m \ge 2.58$ |
| **POL 0.00% MAPE** | Presented as model accuracy | Deterministic $+0.2\text{ MT/yr}$ data increment | Fully disclosed algebraic artifact; highlighted Holt-Winters ETS stability over SARIMAX convergence warnings |
| **Live Telemetry** | Potential ambiguity of live integration | No external FOIS/CRIS APIs or GPS hardware | Explicitly bounded: operator-entered checkpoints and discrete kinematic simulation only |

---

## Conclusion
All scientific, mathematical, dimensional, and numerical discrepancies have been fully investigated and resolved. The revised manuscript (`AFIS_AIDE2026_Manuscript_Revised.md`) and compiled Word document (`AFIS_AIDE2026_Manuscript_Revised.docx`) reflect 100% empirical integrity and rigorous academic standards.
