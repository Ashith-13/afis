# Empirical Benchmarking Methodology: Multi-Criteria Freight Optimization & Forecasting (AFIS AIDE 2026)

## 1. Executive Summary & Experimental Philosophy

This document outlines the rigorous mathematical formulations, experimental protocols, test execution environments, and independent verification procedures utilized to benchmark the core algorithmic components of the **Automated Freight Information System (AFIS)**.

To satisfy the scientific reproducibility standards of the **Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)**, every experimental trial reported herein follows three strict methodological principles:

1. **Empirical Verification Over Documentation Claims:** No metric reported in previous descriptive papers or system specifications is accepted without executing controlled, deterministic benchmark scripts on the local production codebase.
2. **Dual-Implementation Baseline Comparison:** Algorithmic performance is evaluated against independent reference implementations and well-established heuristic baselines (e.g., an independent reference Dijkstra solver against the production Dijkstra implementation; an optimal SCIP Mixed-Integer Linear Program against an operational Greedy allocation heuristic; Box-Jenkins SARIMAX and Holt-Winters ETS against a classical Seasonal-Naive baseline).
3. **Transparent Failure and Limitation Reporting:** Discrepancies, optimization trade-offs, numerical convergence behaviors, and operational boundaries (such as the absence of live Indian Railways telemetry or the macro-granularity of public freight data) are explicitly formulated and documented.

---

## 2. Experimental Hardware, Software & Runtime Environment

All benchmark experiments were executed on an isolated dedicated host environment with zero background load. Table 1 summarizes the execution specifications.

### Table 1: Benchmark Host & Software Environment

| Environment Component | Specification | Operational Role |
| :--- | :--- | :--- |
| **Compute Hardware** | Apple Silicon (arm64, 8-core CPU, unified memory architecture) | Algorithmic execution host |
| **Operating System** | macOS Darwin 24.6.0 (Kernel Version Darwin 24.6.0) | Execution platform |
| **Node.js Runtime** | Node.js v25.9.0 (V8 engine v13.2.152.26-node.14) | Network graph routing, Yen's K-SP, Digital Twin simulation |
| **Python Environment** | Python 3.13.2 (Virtualenv: `afis-ml/.venv`) | Mathematical programming and econometric forecasting |
| **MIP Solver Engine** | Google OR-Tools 9.11.4210 / SCIP 9.0.0 (Solving Constraint Integer Programs) | Optimal multi-criteria wagon allocation |
| **Econometrics Stack** | `statsmodels` 0.14.4, `scipy` 1.15.2, `pandas` 2.2.3, `numpy` 2.2.3 | Time-series forecasting and statistical walk-forward backtesting |
| **Data Provenance** | Ministry of Railways (MoR), Government of India (data.gov.in Resource ID: `9ef84268`) | Monthly revenue freight loading (36 consecutive months: Apr 2021 – Mar 2024) |
| **Topology Dataset** | Indian Railways Verified Hub Corridor Topology (`afis-backend/src/config/hubs.json`) | 23 hub stations, 33 physical corridors, 66 directed edges |

---

## 3. Experiment 1: Railway Network Graph & Multi-Criteria Routing Methodology

### 3.1 Network Graph Topology Formulation

The railway network is modeled as a directed, weighted multigraph $\mathcal{G} = (\mathcal{V}, \mathcal{E})$, where:
- $\mathcal{V}$ denotes the set of major railway freight terminals and operational junctions ($|\mathcal{V}| = 23$).
- $\mathcal{E}$ denotes the set of directed railway links connecting adjacent hubs ($|\mathcal{E}| = 66$, representing 33 bidirectional physical corridors).
- $d_{u,v} \in \mathbb{R}^+$ represents the surveyed physical track distance in track-kilometers between adjacent stations $u$ and $v$ ($d_{u,v} = d_{v,u}$).

The complete set of directed origin–destination (O–D) pairs evaluated is given by:
$$|\mathcal{P}| = |\mathcal{V}| \times (|\mathcal{V}| - 1) = 23 \times 22 = 506 \text{ pairs}$$

### 3.2 Dual-Implementation Dijkstra Verification Protocol

To verify that the production implementation in `afis-backend/src/services/routeOptimizationService.ts` contains zero path traversal anomalies or cycle-generation defects, an independent reference Dijkstra algorithm with a binary priority queue was implemented directly within `verify_graph_and_routes.js`.

For every ordered pair $(s, t) \in \mathcal{P}$, three invariant checks are executed:
1. **Distance Metric Equivalence:** The total railway distance computed by production Dijkstra $d_{\text{prod}}(s, t)$ must match the independent reference distance $d_{\text{ref}}(s, t)$ with absolute tolerance $|d_{\text{prod}}(s, t) - d_{\text{ref}}(s, t)| < 10^{-6} \text{ km}$.
2. **Path Continuity Invariant:** For a reconstructed vertex sequence $P = \langle v_0, v_1, \dots, v_m \rangle$ with $v_0 = s$ and $v_m = t$, every consecutive link $(v_i, v_{i+1})$ must exist in the authoritative physical edge set $\mathcal{E}$, and:
   $$\sum_{i=0}^{m-1} d(v_i, v_{i+1}) = d_{\text{prod}}(s, t)$$
3. **Loopless Traversal Invariant:** The vertex sequence must contain no duplicate stations:
   $$v_i \ne v_j \quad \forall i \ne j$$

### 3.3 Yen’s K-Shortest Loopless Paths Formulation

Alternative corridor routing is computed via Yen’s algorithm ($K = 3$), which guarantees loopless alternative paths by iteratively constructing deviation paths from spur nodes:
1. The primary shortest path $A^1 = \text{Dijkstra}(s, t)$ is initialized.
2. For $k = 2$ to $K$, for each node $v_i$ along the sub-path of $A^{k-1}$ from $s$ to the $(n-1)$-th node:
   - The root path $R = A^{k-1}[0 \dots i]$ is isolated.
   - For every previously discovered path $A^j$ ($j < k$) that shares the identical root path $R$, the outgoing edge $(A^j[i], A^j[i+1])$ is temporarily removed from the working graph $\mathcal{G}'$.
   - All nodes in $R \setminus \{A^{k-1}[i]\}$ are removed from $\mathcal{G}'$ to prevent cyclic loops.
   - The spur path $S = \text{Dijkstra}(A^{k-1}[i], t)$ is computed on $\mathcal{G}'$.
   - If found, the candidate path $C = R \circ S$ is added to candidate heap $\mathcal{B}$.
3. The lowest-cost loopless candidate from $\mathcal{B}$ is selected as $A^k$.

Three properties are audited across all 506 pairs:
- **K-Coverage:** Verification of whether 3 distinct paths exist in the physical topology.
- **Strict Monotonicity:** $d(A^1) \le d(A^2) \le d(A^3)$.
- **Distinctness:** $A^1 \ne A^2 \ne A^3$.

### 3.4 Weather Impedance & Detour Routing Formulation

Adverse meteorological events (heavy monsoon rainfall, track washouts, cyclonic winds, extreme thermal stress) are modeled via localized edge impedance multipliers.

The effective routing cost $c_{u,v}$ of an edge $(u, v) \in \mathcal{E}$ is formulated as:
$$c_{u,v} = d_{u,v} \cdot \left(1 + \lambda \cdot I_{u,v}\right)$$
where $d_{u,v}$ is the base track distance (km), $I_{u,v} \in [0, 10]$ is the meteorological severity index on corridor $(u, v)$, and $\lambda \ge 0$ is the operational impedance sensitivity parameter.

Two rigorous behavioral invariants are tested:
1. **Scalar Penalty Invariant:** If a uniform impedance multiplier $\mu = (1 + \lambda \cdot \bar{I})$ is applied to all edges $\forall (u, v) \in \mathcal{E}$, then:
   $$\arg\min_{P \in \mathcal{P}_{s,t}} \sum_{(u,v) \in P} \mu \cdot d_{u,v} = \arg\min_{P \in \mathcal{P}_{s,t}} \sum_{(u,v) \in P} d_{u,v}$$
   The optimal path sequence $P^*$ remains strictly invariant under uniform scalar inflation.
2. **Localized Corridor Obstruction Invariant:** When a high localized penalty ($I_{\text{Mumbai},\text{Surat}} = 10, \lambda = 0.5 \implies \text{cost} = d \times 6.0$) is applied to the Mumbai–Surat coastal corridor, the routing engine must deterministically compute a feasible alternative detour path bypassing the disrupted link.

### 3.5 Deterministic Digital Twin Simulation Protocol

The digital twin execution engine (`digitalTwinService.ts`) simulates train movement using a 10-step discrete kinematic progression between origin and destination.

To audit determinism:
- The pseudo-random number generator (PRNG) is isolated to a 32-bit Mulberry32 algorithm seeded with parameter $S \in \mathbb{N}$:
  $$s_{k+1} = (s_k + \mathtt{0x6D2B79F5}) \pmod{2^{32}}$$
  $$t = (s_{k+1} \oplus (s_{k+1} \gg 15)) \times (1 \mid s_{k+1})$$
  $$\text{Mulberry32}(s_k) = \frac{(t \oplus (t \gg 7)) \times (61 \mid t) \oplus ((t \oplus (t \gg 7)) \times (61 \mid t) \gg 14)}{2^{32}}$$
- When initialized with an explicit `baseTime` anchor ($T_0$), the entire trajectory state vector $\mathbf{X}_t = \langle \text{step}, \text{timestamp}, \text{location}, \text{speed}, \text{status}, \text{delay} \rangle$ must be bitwise identical across repeated executions.
- Latency is profiled across 2,530 consecutive runs ($5 \text{ runs} \times 506 \text{ pairs}$) to establish microsecond-level timing bounds.

---

## 4. Experiment 2: Fleet Wagon Allocation Formulation (MILP vs. Greedy)

### 4.1 Problem Definition & Mathematical Model

The rolling stock allocation problem requires assigning available freight wagons located at various yards across the national network to pending freight demand orders such that empty repositioning mileage is minimized, urgent customer orders are fulfilled, and physical yard track capacity limits are respected.

#### Sets & Indices
- $w \in \mathcal{W}$: Set of available freight wagons ($|\mathcal{W}| = N_w$).
- $d \in \mathcal{D}$: Set of transport demand orders ($|\mathcal{D}| = N_d$).
- $s \in \mathcal{S}$: Set of railway yards / stations ($|\mathcal{S}| = 23$).
- $\mathcal{C}$: Set of commodity classifications (Coal, Iron Ore, Cement, Fertilizer, Petroleum/POL, Steel, etc.).

#### Parameters
- $C_w \in \mathbb{R}^+$: Maximum payload capacity of wagon $w$ in metric tonnes (e.g., BOXN: 58.0 t, BOBR: 62.0 t, BCNA: 63.5 t, BTPN: 54.0 t).
- $T_w \in \{\text{BOXN, BOBR, BCNA, BFNSM, BTPN}\}$: Rolling stock type of wagon $w$.
- $s(w) \in \mathcal{S}$: Current holding station / yard of wagon $w$.
- $Q_d \in \mathbb{R}^+$: Requested cargo quantity in metric tonnes for demand $d$.
- $c(d) \in \mathcal{C}$: Cargo commodity type for demand $d$.
- $\text{orig}(d), \text{dest}(d) \in \mathcal{S}$: Loading source and delivery destination of demand $d$.
- $p(d) \in \{\text{critical, high, medium, low}\}$: Operational priority tier of demand $d$.
- $P(p_d) \in \mathbb{R}^+$: Unfulfilled demand penalty coefficient per tonne:
  $$P(\text{critical}) = 10,000, \quad P(\text{high}) = 5,000, \quad P(\text{medium}) = 2,000, \quad P(\text{low}) = 1,000$$
- $L_s \in \mathbb{N}$: Available track holding capacity for incoming empty wagons at yard $s$, defined as:
  $$L_s = \max(0, \text{YardCapacity}_s - \text{CurrentInventory}_s)$$
- $d^{\text{empty}}_{w,d} \in \mathbb{R}^+$: Shortest rail network distance from $s(w)$ to $\text{orig}(d)$ (0 km if $s(w) = \text{orig}(d)$).
- $W_s \in [0, 10]$: Meteorological hazard index at station $s$.
- $c_{w,d} = d^{\text{empty}}_{w,d} + 5.0 \cdot W_{\text{orig}(d)}$: Combined repositioning impedance cost.

#### Decision Variables
- $x_{w,d} \in \{0, 1\}$: Binary variable indicating whether wagon $w$ is allocated to demand $d$ ($x_{w,d} = 1$) or not ($x_{w,d} = 0$).
- $u_d \ge 0$: Continuous slack variable representing unfulfilled tonnage for demand order $d$ ($0 \le u_d \le Q_d$).

#### Objective Function
The Mixed-Integer Linear Program minimizes the weighted sum of unfulfilled demand penalties and empty repositioning costs:
$$\min_{\mathbf{x}, \mathbf{u}} \mathcal{Z} = \sum_{d \in \mathcal{D}} P(p_d) \cdot u_d + \sum_{w \in \mathcal{W}} \sum_{d \in \mathcal{D}} c_{w,d} \cdot x_{w,d}$$

#### Operational Constraints
1. **Single-Assignment (Wagon Exclusivity):** Each freight wagon may be assigned to at most one demand order:
   $$\sum_{d \in \mathcal{D}} x_{w,d} \le 1 \quad \forall w \in \mathcal{W}$$

2. **Station Yard Holding Capacity:** The number of empty wagons repositioned from external stations into station $s$ cannot exceed its available intake slots:
   $$\sum_{d \in \mathcal{D}: \text{orig}(d) = s} \sum_{w \in \mathcal{W}: s(w) \ne s} x_{w,d} \le L_s \quad \forall s \in \mathcal{S}$$

3. **Demand Conservation & Fulfillment:** The allocated wagon payload plus unfulfilled tonnage must satisfy demand:
   $$\sum_{w \in \mathcal{W}} C_w \cdot x_{w,d} + u_d \ge Q_d \quad \forall d \in \mathcal{D}$$

4. **Over-Allocation Capacity Upper Bound:** To prevent wasteful allocation of excessive rolling stock beyond order requirements, over-allocation is bounded by at most one single wagon capacity:
   $$\sum_{w \in \mathcal{W}} C_w \cdot x_{w,d} \le Q_d + \max_{w \in \mathcal{W}} C_w \quad \forall d \in \mathcal{D}$$

5. **Commodity Compatibility & Reachability Filtering:**
   $$x_{w,d} = 0 \quad \text{if } T_w \notin \text{Compatible}(c(d)) \lor d^{\text{empty}}_{w,d} = \infty \lor \text{dist}(\text{orig}(d), \text{dest}(d)) = \infty$$

### 4.2 Greedy Baseline Heuristic Protocol

The deterministic Greedy baseline simulates current manual dispatching practices:
1. Demand orders are sorted deterministically by priority rank ($\text{critical} > \text{high} > \text{medium} > \text{low}$) and broken by `request_id`.
2. For each order $d$, eligible unassigned wagons that satisfy commodity compatibility are filtered.
3. Candidate wagons are sorted eagerly by:
   - Lowest empty repositioning distance $d^{\text{empty}}_{w,d}$.
   - Highest payload capacity $C_w$.
   - Unique alphanumeric wagon identifier.
4. Wagons are assigned sequentially until order quantity $Q_d$ is satisfied or no eligible wagons remain without violating yard limits $L_s$.

### 4.3 Standardized Evaluation Scenarios

Six standardized benchmark scenarios were designed to evaluate scalability, congestion handling, and supply deficits:
- **Scenario A (Small Fleet):** 50 wagons, 10 demand orders (Favorable supply-demand ratio).
- **Scenario B (Medium Fleet):** 100 wagons, 25 demand orders (Balanced operational conditions).
- **Scenario C (Large Scale):** 250 wagons, 50 demand orders (High-density regional freight corridor).
- **Scenario D (Stress Fleet):** 500 wagons, 100 demand orders (National-scale fleet repositioning).
- **Scenario E (Supply Deficit):** 100 wagons, 35 demand orders requiring 10,047 tonnes against 5,985 tonnes available capacity (Severe wagon shortage).
- **Scenario F (Yard Constrained):** 150 wagons, 30 demand orders with severe yard capacity constraints ($5 \le L_s \le 15$ wagons per station).

---

## 5. Experiment 3: Commodity Demand Forecasting Methodology

### 5.1 Dataset Provenance & Preprocessing

Empirical demand forecasting was benchmarked on official monthly revenue freight traffic data published by the Ministry of Railways (MoR), Government of India (Open Government Data Portal `data.gov.in`, Resource ID: `9ef84268-c918-47f6-95ff-f2dbe0ae2145`).

The dataset spans **36 consecutive calendar months** (April 2021 to March 2024 inclusive, corresponding to Indian Financial Years FY 2021–22, FY 2022–23, and FY 2023–24). Five critical industrial commodities representing $>85\%$ of total Indian Railways freight tonnage were evaluated:
1. **Coal** (Thermal power plants and steel washeries)
2. **Iron Ore** (Mining export and domestic blast furnaces)
3. **Cement** (Infrastructure and construction)
4. **Fertilizer** (Agricultural distribution)
5. **Petroleum, Oil & Lubricants (POL)** (Refinery liquid distribution)

### 5.2 Econometric Forecasting Models

#### Model 1: Seasonal-Naive Baseline
Assumes that freight loading follows strict annual seasonality:
$$\hat{y}_{t+h} = y_{t+h-12}$$
For series where historical length $n < 12$, the last observed value $\hat{y}_{t+h} = y_t$ is projected.

#### Model 2: Holt-Winters Additive Exponential Smoothing (ETS)
Formulated with level ($\ell_t$), damped additive trend ($b_t$), and additive seasonal components ($s_t$) with period $m = 12$:
$$\hat{y}_{t+h\mid t} = \ell_t + \phi_h b_t + s_{t+h-m(k+1)}$$
where $\phi_h = \sum_{i=1}^h \phi^i$ with damping factor $\phi \in (0, 1]$. Updating equations:
$$\ell_t = \alpha (y_t - s_{t-m}) + (1 - \alpha)(\ell_{t-1} + \phi b_{t-1})$$
$$b_t = \beta (\ell_t - \ell_{t-1}) + (1 - \beta)\phi b_{t-1}$$
$$s_t = \gamma (y_t - \ell_{t-1} - \phi b_{t-1}) + (1 - \gamma) s_{t-m}$$
Parameters $\alpha, \beta, \gamma, \phi$ are estimated via maximum likelihood.

#### Model 3: Box-Jenkins SARIMAX
Formulated as $\text{SARIMAX}(p=1, d=1, q=0) \times (P=0, D=1, Q=1)_{12}$:
$$(1 - \phi_1 B)(1 - B)(1 - B^{12}) y_t = (1 + \Theta_1 B^{12}) \epsilon_t$$
where $B$ is the backshift operator ($B^k y_t = y_{t-k}$) and $\epsilon_t \sim \mathcal{WN}(0, \sigma^2)$.

### 5.3 Walk-Forward Rolling-Origin Backtesting Protocol

To avoid look-ahead bias and simulate real-world monthly decision making, expanding-window walk-forward backtesting was executed across two operational planning horizons:
- **Horizon $h = 1$ Month:** 12 rolling folds (Training origins: Month 24 through Month 35; Testing targets: Month 25 through Month 36).
- **Horizon $h = 3$ Months:** 10 rolling folds (Training origins: Month 24 through Month 33; Testing targets: Months $t+1, t+2, t+3$).

### 5.4 Accuracy Metrics Formulation

For test folds $k = 1, \dots, K$ with actual observations $y_k$ and model forecasts $\hat{y}_k$:

1. **Mean Absolute Error (MAE):**
   $$\text{MAE} = \frac{1}{K} \sum_{k=1}^K |y_k - \hat{y}_k| \quad (\text{Million Tonnes})$$

2. **Root Mean Squared Error (RMSE):**
   $$\text{RMSE} = \sqrt{\frac{1}{K} \sum_{k=1}^K (y_k - \hat{y}_k)^2} \quad (\text{Million Tonnes})$$

3. **Zero-Safe Mean Absolute Percentage Error (MAPE):**
   To prevent division-by-zero singularities while remaining mathematically robust:
   $$\text{MAPE} = \frac{100\%}{K} \sum_{k=1}^K \delta(y_k, \hat{y}_k)$$
   where:
   $$\delta(y_k, \hat{y}_k) = \begin{cases} 
   0.0 & \text{if } |y_k| < 10^{-6} \text{ and } |\hat{y}_k| < 10^{-6} \\
   \frac{|\hat{y}_k|}{\max(1.0, \bar{y})} & \text{if } |y_k| < 10^{-6} \text{ and } |\hat{y}_k| \ge 10^{-6} \\
   \frac{|y_k - \hat{y}_k|}{|y_k|} & \text{otherwise}
   \end{cases}$$

---

## 6. Verification and Reproducibility Scripts

All benchmarks are executed via standalone, automated scripts residing in `docs/research/benchmarks/scripts/`:
1. `verify_graph_and_routes.js`: Network topology, all-pairs reachability, reference Dijkstra validation, Yen K-shortest paths audit, weather detour tests, digital twin determinism.
2. `benchmark_allocation.py`: Google OR-Tools SCIP MILP vs. Greedy heuristic across Scenarios A through F.
3. `benchmark_forecasting.py`: Walk-forward backtesting on 36-month MoR dataset across 5 commodities for horizons $h=1$ and $h=3$.
4. `generate_benchmark_figures.py`: Publication-grade vector SVG figure generation based strictly on verified raw data tables.
