# Multi-Criteria Freight Corridor Optimization and Fleet Allocation on a Representative Indian Railway Subgraph: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming

**Ashith Shankar Avula**  
*Department of Computer Science and Engineering*  
*[Institution Name Placeholder — To Be Confirmed by Author]*  
*[City, State, Country]*  
Email: ashithshankaravula@gmail.com  

---

**Abstract—** Indian Railways operates one of the world's largest rail freight networks, transporting over 1.5 billion tonnes of bulk commodities annually across saturated trunk corridors. In the absence of publicly accessible application programming interfaces (APIs) for live operational telemetry, computerized railway freight decision-support systems require transparent, reproducible, and computationally tractable algorithms for route pathfinding, weather-induced disruption mitigation, and empty rolling stock distribution. This paper presents an empirical, multi-criteria algorithmic evaluation of graph-theoretic routing, discrete kinematic simulation, and mathematical programming models implemented on a topology-checked 23-node, 33-corridor representative subgraph of the Indian Railways broad-gauge trunk network (506 Origin–Destination pairs with OpenStreetMap-derived track distances). We evaluate: (i) Dijkstra shortest-path routing and Yen’s loopless $K$-shortest-path algorithm ($K=3$) under parameterized environmental weather impedance; (ii) a Google OR-Tools Mixed-Integer Linear Programming (MILP) formulation using the SCIP solver for multi-commodity empty wagon allocation versus a deterministic greedy baseline across six standardized operational scenarios (50 to 500 wagons); and (iii) chronological rolling-origin walk-forward time-series demand forecasting across five major freight commodity streams using 36 consecutive months of official Ministry of Railways data. Empirical benchmarking reveals that Dijkstra pathfinding resolves in a mean latency of $82.1\ \mu\text{s}$ ($P_{95} = 142.0\ \mu\text{s}$) with 100% path equivalence to an independent reference implementation, while Yen’s algorithm achieves a mean latency of $286.0\ \mu\text{s}$ ($P_{95} = 495.0\ \mu\text{s}$) with 99.6% alternative path coverage, demonstrating low computational latency on the evaluated subgraph. Analytically, a localized link disruption multiplier exceeding $m^* = 1 + 415/263 \approx 2.578$ makes an alternate broad-gauge mainline (+415 km detour on the Mumbai–Delhi trunk) cost-equivalent to the primary corridor; severe disruption ($m=10.0$) forces this dynamic detour in benchmark testing. The MILP allocation model achieves 5.42% to 15.15% empty wagon-kilometer savings across standard networks, while uncovering a critical operations-research trade-off under tight yard capacity constraints: the solver incurs 3,545 additional wagon-km of empty repositioning (+16.40%) to fulfill 235.5 additional tonnes of freight across demand priorities, achieving a 24.67% net reduction in total penalized operational objective cost. Finally, while SARIMAX achieves lower reported mean MAPE across evaluated series (0.47% vs. 0.53% at $h=1$; 0.78% vs. 1.00% at $h=3$), Holt-Winters Exponential Smoothing (ETS) provides superior numerical convergence stability on short macroeconomic series (zero optimization warnings versus repeated likelihood non-convergence in SARIMAX), while the apparent 0.00% error of SARIMAX on petroleum loading is shown to be a mathematical artifact of deterministic annual increments.

**Index Terms—** Railway freight optimization, multi-criteria routing, Dijkstra algorithm, Yen’s K-shortest paths, mixed-integer linear programming, empty wagon repositioning, OR-Tools SCIP, time-series forecasting, Holt-Winters ETS, Indian Railways.

---

## I. Introduction

RAILWAY freight transportation serves as the primary logistical artery for heavy industrial commodities in developing economies. Indian Railways (IR), carrying over 1,500 million tonnes of revenue freight annually, coordinates critical supply chains encompassing thermal coal, raw iron ore, cement, agricultural fertilizers, petroleum products, and finished steel [11]. The core of this operational volume traverses a heavily congested quadrangle connecting the major metropolitan economic hubs of Delhi, Mumbai, Chennai, and Kolkata/Howrah (the Golden Quadrilateral and its diagonals). These corridors carry over 55% of the national freight traffic while constituting less than 16% of total route kilometerage [11]. Under such extreme line capacity utilization, operations face compounding operational disruptions: seasonal environmental hazards (e.g., severe monsoon track washouts and coastal cyclones), scheduled maintenance track blocks, yard siding congestion, and persistent spatial imbalances between loaded freight movements and empty rolling stock repositioning [3], [6].

Historically, freight operations management in state-owned railway administrations has relied either on centralized, closed intranet systems—such as Indian Railways' Freight Operating Information System (FOIS) and Control Office Application (COA)—or on localized, manual heuristics applied by section controllers and yard masters [11]. Commercial shippers and third-party logistics operators lack direct programmatic access to live internal telemetry, necessitating independent, evidence-grounded computational decision-support tools. However, prior proposals in the literature frequently suffer from two opposing deficiencies: they either present high-level, descriptive software architectures devoid of verifiable algorithmic benchmarks, or they formulate abstract optimization models on synthetic toy graphs that omit practical operational constraints, such as rolling stock commodity compatibility, station yard track holding capacities, and algorithmic dispatch responsiveness [3], [5].

To address this challenge, this paper investigates the algorithmic behavior, computational tractability, and operational trade-offs of an integrated optimization framework evaluated on a representative Indian Railways freight network model. Rather than detailing client-side web interfaces or presentation dashboards, this study focuses strictly on the mathematical formulations, computational scaling, and empirical evaluation of three foundational decision-support subsystems:
1. **Multi-Criteria Resilient Routing:** Graph-theoretic shortest-path and loopless alternative pathfinding evaluated across all 506 Origin–Destination (O–D) pairs of a topology-checked 23-node representative trunk broad-gauge network under parameterized environmental weather impedance.
2. **Fleet Allocation and Empty Wagon Balancing:** A Mixed-Integer Linear Programming (MILP) model formulated in Google OR-Tools (SCIP solver) to minimize empty wagon-kilometer waste and unmet demand penalties under strict commodity-wagon compatibility and station yard capacity constraints.
3. **Macro Commodity Demand Forecasting:** Chronological rolling-origin walk-forward backtesting comparing Seasonal-Naive, Holt-Winters Exponential Smoothing (ETS), and Box-Jenkins SARIMAX time-series models on 36 consecutive months of freight loading statistics from official government open data portals.

Importantly, this framework operates as an independent decision-support model evaluated on a representative subgraph without direct connections to proprietary Indian Railways FOIS/COA databases or on-train GPS transponders; operational tracking is evaluated via discrete kinematic simulation and event-checkpoint logic. Live operational validation on production railway dispatch systems remains future work.

The remainder of this manuscript is organized as follows: Section II surveys related work in railway routing, rolling stock distribution, and time-series forecasting. Section III formalizes our four research questions and specific scientific contributions. Section IV details the system model, mathematical formulations, and experimental protocols. Section V describes the experimental setup. Section VI presents comprehensive empirical results across all benchmark suites. Section VII discusses operational trade-offs, solver scalability, and econometric model stability. Section VIII transparently analyzes threats to validity and operational boundaries. Section IX concludes the paper with directions for future work.

---

## II. Related Work

### A. Railway Network Routing and Alternative Path Algorithms
Shortest-path computation on railway networks forms the cornerstone of train pathing, blocking, and dispatching [1], [3]. Classical implementations rely on Dijkstra’s labeling algorithm [1] or the Bellman-Ford algorithm for single-criterion distance minimization. However, real-world railway dispatching requires multi-criteria routing incorporating track occupancy, speed restrictions, and environmental risk factors [5]. When primary corridors suffer scheduled maintenance blocks or severe weather washouts, dispatchers require loopless alternative detours. The canonical method for generating alternative routes without topological cycles is Yen’s $K$-shortest loopless paths algorithm [2]. Yen's algorithm avoids cyclic looping through systematic spur-node branching and temporary edge/vertex exclusions. While alternative pathfinding has been surveyed in multimodal road logistics, its empirical execution latency, alternative-path coverage, and distance dilation ratios on national-scale broad-gauge railway topologies remain underexplored [12].

### B. Rolling Stock Allocation and Empty Wagon Repositioning
The empty car distribution problem (ECDP) represents one of the largest controllable operating expenses in freight railroading [6]. Due to geographical imbalances between raw material extraction hubs (e.g., coal and iron ore mines in eastern India) and consumer demand centers, wagons frequently return empty. Early studies formalized ECDP as minimum-cost network flow problems [4]. However, practical broad-gauge operations introduce hard operational restrictions: (i) specialized rolling stock cannot carry incompatible cargo (e.g., open hopper wagons cannot haul bulk petroleum); (ii) station yards possess finite track capacities, creating bottleneck spillover when excessive wagons dwell simultaneously; and (iii) unmet freight demand incurs severe industrial penalties [6], [14]. Cordeau et al. [3] and Lusby et al. [5] demonstrated that Mixed-Integer Programming (MIP) provides rigorous global optimality guarantees compared to greedy heuristic dispatching. Modern solvers, such as SCIP within Google OR-Tools [7], [15], enable exact solving of medium-scale combinatorial allocation models, yet empirical sensitivity under varying fleet constraints requires systematic quantification.

### C. Freight Demand Forecasting in Railway Systems
Accurate demand forecasting enables proactive rolling stock pre-positioning and corridor capacity reservation [9]. Classical railway planning literature frequently employs econometric time-series models, including Autoregressive Integrated Moving Average (ARIMA) and Holt-Winters Exponential Smoothing (ETS) [9], [10]. While deep learning models (e.g., LSTM and Transformer architectures) have gained traction in high-frequency passenger traffic, macro-level freight loading statistics published by government agencies typically exhibit low-frequency, short-duration time horizons (e.g., 24 to 48 monthly observations) [16]. Hyndman and Athanasopoulos [9] emphasized that on short macroeconomic series, complex multi-parameter models risk severe parameter over-fitting and optimization divergence, positioning classical statistical and exponential smoothing techniques as more robust benchmarks.

---

## III. Research Questions and Contributions

To address the gaps identified in the literature, this paper investigates four primary research questions:
- **RQ1 (Environmental Routing Resiliency):** How does a parameterized environmental weather-impedance formulation alter freight journey durations, edge traversal costs, and corridor detour selections across trunk broad-gauge rail corridors compared to static distance-minimizing Dijkstra pathfinding?
- **RQ2 (Alternative Route Viability and Computational Scaling):** What computational latency, scaling behavior, and loopless alternative path coverage does Yen’s $K$-shortest-path algorithm ($K=3$) achieve across the complete all-pairs matrix of a topology-checked 23-node representative Indian Railways network?
- **RQ3 (Fleet Allocation Efficiency and Constraint Sensitivity):** How does an exact Google OR-Tools SCIP Mixed-Integer Linear Programming formulation compare against a deterministic greedy baseline across diverse fleet sizes, commodity classes, and yard capacity constraints in terms of empty wagon-kilometer waste, unmet demand, and runtime?
- **RQ4 (Econometric Demand Forecasting Stability):** What comparative forecasting accuracy (MAE, RMSE, zero-safe MAPE) and numerical convergence stability do Seasonal-Naive, Holt-Winters ETS, and SARIMAX demonstrate under strictly chronological rolling-origin walk-forward backtesting on real-world Indian Railways commodity loading series?

### Scientific Contributions:
1. **Empirical Benchmarking on Topology-Checked Subgraph:** We construct a topology-checked 23-station, 33-corridor representative subgraph of the Indian broad-gauge railway network with OpenStreetMap-derived track distances, evaluating 506 O–D pairs with 100% reachability and verifying production Dijkstra against an independent reference implementation.
2. **Multi-Criteria Impedance and Detour Analysis:** We formulate and evaluate a dynamic weather-impedance edge-weighting model, providing mathematical proof of scalar penalty invariance under uniform alerts and deriving the analytical threshold multiplier ($m^* = 1 + 415/263 \approx 2.578$) at which an alternate broad-gauge mainline (+415 km detour) becomes cost-equivalent to the primary corridor; dynamic rerouting is demonstrated under severe disruption ($m=10.0$).
3. **Exact MILP Allocation Model and Trade-off Discovery:** We formalize a SCIP MILP allocation model incorporating Indian Railways wagon classifications (`BOXN`, `BOBR`, `BCNA`, `BFNSM`, `BTPN`) and yard constraints. We uncover an essential operational trade-off in capacity-constrained yards where the optimal solver deliberately incurs 3,545 additional empty repositioning wagon-km (+16.40%) to fulfill 235.5 additional tonnes of freight across demand priorities, reducing total penalized operational objective cost by 24.67%.
4. **Econometric Stability vs. Accuracy Analysis on Public Freight Data:** Using 36 months of official Ministry of Railways data from `data.gov.in`, we provide a chronological walk-forward evaluation demonstrating that while SARIMAX achieves lower numerical MAPE across commodities, Holt-Winters ETS provides superior convergence reliability on short series (zero optimization warnings across 110 fits vs. 135 warnings in SARIMAX), while explaining the mathematical mechanism behind the apparent 0.00% error on POL series.
5. **Open Science and Reproducibility:** We publish all standalone benchmark scripts, machine-readable raw JSON outputs, summary CSV tables, and vector SVG visualizations under open licensing.

---

## IV. System Model and Methodology

### A. Railway Graph Topology and Route-Cost Formulation
We model the broad-gauge freight rail network as an undirected, weighted graph:
$$G = (V, E, d) \eqno{(1)}$$
where $V$ represents the set of $N = |V| = 23$ major railway junction terminals, $E$ denotes the set of $M = |E| = 33$ verified physical rail corridors (corresponding to 66 directed edges in the adjacency matrix), and $d: E \to \mathbb{R}^+$ defines the physical track distance in track-kilometers derived from OpenStreetMap rail centerline data between junction yard centroids.

The vertex set $V$ encompasses:
$$V = \{\text{Mumbai}, \text{Surat}, \text{Ahmedabad}, \text{Pune}, \text{Delhi}, \text{Agra}, \text{Jaipur}, \text{Bhopal}, \text{Nagpur}, \text{Raipur}, \text{Bilaspur},$$
$$\text{Hyderabad}, \text{Vijayawada}, \text{Vizag}, \text{Bhubaneswar}, \text{Chennai}, \text{Bengaluru}, \text{Mysuru}, \text{Coimbatore}, \text{Lucknow}, \text{Varanasi}, \text{Patna}, \text{Howrah}\}$$

The complete Origin–Destination matrix evaluates all ordered pairs:
$$\mathcal{P} = \{(u, v) \in V \times V \mid u \ne v\}, \quad |\mathcal{P}| = |V| \times (|V| - 1) = 23 \times 22 = 506 \eqno{(2)}$$

A route path $p = (v_0, v_1, \dots, v_k)$ is a sequence of connected vertices such that $(v_{i-1}, v_i) \in E$ for all $i \in \{1, \dots, k\}$. The physical route distance is:
$$\mathcal{D}(p) = \sum_{i=1}^k d(v_{i-1}, v_i) \eqno{(3)}$$

Freight transit duration is estimated using Indian Railways' standard operational planning average freight speed baseline $v_{\text{avg}} = 25\ \text{km/h}$ [11]:
$$\mathcal{T}(p) = \frac{\mathcal{D}(p)}{v_{\text{avg}}} = \frac{\mathcal{D}(p)}{25} \quad \text{[hours]} \eqno{(4)}$$
We emphasize that $\mathcal{T}(p)$ represents a modelled kinematic estimate for baseline comparison, rather than an observed telemetry or scheduled timetable runtime.

### B. Environmental Weather-Impedance Formulation
To account for adverse weather conditions (e.g., heavy monsoon downpours, severe crosswinds, and localized flooding) that impose mandatory speed restrictions or corridor closures, we introduce an environmental impedance parameter $\omega \ge 0$. The generalized traversal cost $c(u, v)$ for corridor $(u, v) \in E$ is formulated as:
$$c(u, v) = d(u, v) \times (1 + \omega_{u,v}) \eqno{(5)}$$
where $\omega_{u,v} \ge 0$ represents a synthetic scenario parameter reflecting generalized traversal friction and operational delay risk.

#### Mathematical Invariance Under Uniform Regional Weather:
When a uniform weather impedance factor $\omega_{u,v} = \bar{\omega}$ is applied across all corridors in graph $G$, the path minimization problem becomes:
$$\arg\min_{p \in \mathcal{P}_{s,t}} \sum_{e \in p} c(e) = \arg\min_{p \in \mathcal{P}_{s,t}} \sum_{e \in p} d(e)(1 + \bar{\omega}) = \arg\min_{p \in \mathcal{P}_{s,t}} (1 + \bar{\omega}) \sum_{e \in p} d(e) \eqno{(6)}$$
Since $(1 + \bar{\omega}) > 0$ is a strictly positive scalar constant, multiplying all edge weights by $(1 + \bar{\omega})$ preserves the exact ordering of path costs. Consequently, the optimal path sequence $p^*$ is identical to the baseline shortest path for all 506 O–D pairs, while total traversal costs and simulated transit times scale strictly by $(1 + \bar{\omega})$:
- **Baseline Clear Weather:** $\omega = 0.0$ (pure distance minimization).
- **Moderate Environmental Alert:** $\omega = 0.25$ (operational transit duration inflated by 25%).
- **Severe Monsoon Alert:** $\omega = 0.50$ (operational transit duration inflated by 50%).

#### Localized Mainline Disruption and Rerouting Sensitivity:
Under localized track washouts, an affected corridor $(u^*, v^*)$ is assigned a disruption multiplier $m > 1$:
$$c(u^*, v^*) = d(u^*, v^*) \times m \eqno{(7)}$$
For example, along the Western Railway trunk connecting Mumbai Central to Delhi Junction ($d_1 = 1,464\ \text{km}$ via Surat, Ahmedabad, and Jaipur), the shortest alternate broad-gauge route via Central Railway traverses Mumbai $\to$ Pune $\to$ Nagpur $\to$ Bhopal $\to$ Agra $\to$ Delhi ($d_2 = 1,879\ \text{km}$, $+415\ \text{km}$ detour). The disrupted link is Mumbai–Surat ($d_{\text{link}} = 263\ \text{km}$). Cost equality between the two corridors occurs at:
$$1,464 + 263(m^* - 1) = 1,879 \implies 263(m^* - 1) = 415 \implies m^* = 1 + \frac{415}{263} \approx 2.578 \eqno{(8)}$$
Analytically, at $m = m^* \approx 2.578$, both routes have identical total traversal cost ($1,879\text{ km}$); the strict route selection at this exact boundary depends on solver tie-breaking logic and numerical precision. For $m < 2.578$, the router strictly favors the Western trunk. In our empirical benchmark test suite, severe obstruction is evaluated at $m = 10.0$, observing an executed dynamic detour across Central Railway (+415 km).

### C. Dijkstra and Yen’s K-Shortest-Path Evaluation
1. **Dijkstra Shortest Path:** Given origin $s$ and destination $t$, Dijkstra’s algorithm determines the path $p^* = \arg\min_{p \in \mathcal{P}_{s,t}} \sum_{e \in p} c(e)$ using a priority queue.
2. **Yen’s Loopless $K$-Shortest Paths:** To generate $K$ loopless alternative paths $(p_1, p_2, \dots, p_K)$ sorted by ascending cost, Yen’s algorithm [2] operates iteratively:
   - Path $p_1$ is computed via Dijkstra.
   - For $k = 2$ to $K$, the algorithm iterates through each vertex $v_i$ (the spur node) along the prefix root path $p_{k-1}[0 \dots i]$:
     - All edges $(v_i, v_{i+1})$ belonging to previously found shortest paths sharing the identical root path are temporarily removed from graph $G$:
       $$E_{\text{temp}} = E \setminus \{(v_i, v_{i+1}) \mid p_j[0 \dots i] = p_{k-1}[0 \dots i], \forall j < k\} \eqno{(9)}$$
     - All root path nodes $v_0, \dots, v_{i-1}$ (except the spur node $v_i$) are temporarily excised from the working graph to prevent topological looping:
       $$V_{\text{temp}} = V \setminus \{v_0, v_1, \dots, v_{i-1}\} \eqno{(10)}$$
     - A spur path from $v_i$ to $t$ is computed on $G_{\text{temp}} = (V_{\text{temp}}, E_{\text{temp}})$.
     - If a valid spur path exists, the concatenated candidate path $p_{\text{cand}} = p_{k-1}[0 \dots i] \oplus p_{\text{spur}}$ is added to candidate heap $\mathcal{B}$.
   - The lowest-cost loopless path in heap $\mathcal{B}$ becomes the $k$-th shortest path $p_k$.

### D. Wagon-Allocation Mixed-Integer Linear Program and Greedy Baseline
Let $W$ be the set of available repositionable freight wagons and $D$ be the set of active freight demand requests.
- Each wagon $w \in W$ possesses payload capacity $C_w$ (tonnes), type $T_w \in \{\text{BOXN}, \text{BCNA}, \text{BFNSM}, \text{BTPN}, \text{BOBR}\}$, and initial station location $s_w \in V$.
- Each demand request $d \in D$ specifies cargo commodity $M_d$, source terminal $o_d \in V$, destination terminal $e_d \in V$, requested tonnage $Q_d$, and operational priority $\pi_d \in \{\text{critical}, \text{high}, \text{medium}, \text{low}\}$.

#### 1) Rolling Stock Eligibility and Compatibility:
A binary compatibility indicator $\alpha_{w,d} \in \{0, 1\}$ is determined from the Indian Railways operational matrix:
$$\alpha_{w,d} = \begin{cases} 
1, & \text{if } T_w \in \Omega(M_d) \text{ and } \text{dist}(s_w, o_d) < \infty \text{ and } \text{dist}(o_d, e_d) < \infty \\
0, & \text{otherwise}
\end{cases} \eqno{(11)}$$
where $\Omega(\text{coal}) = \{\text{BOXN}, \text{BOBR}\}$, $\Omega(\text{iron ore}) = \{\text{BOXN}, \text{BOBR}\}$, $\Omega(\text{cement}) = \{\text{BCNA}\}$, $\Omega(\text{fertilizer}) = \{\text{BCNA}\}$, $\Omega(\text{steel}) = \{\text{BFNSM}\}$, and $\Omega(\text{petroleum}) = \{\text{BTPN}\}$.

#### 2) MILP Mathematical Formulation:
Define decision variables:
- $x_{w,d} \in \{0, 1\}$: Binary variable equal to 1 if wagon $w$ is allocated to demand $d$, 0 otherwise.
- $u_d \ge 0$: Continuous slack variable representing unfulfilled tonnage for demand request $d$ in metric tonnes [t].

The Google OR-Tools SCIP MILP minimizes an explicit scalarized multi-criteria penalty function $\mathcal{Z}$:
$$\min \mathcal{Z} = \sum_{w \in W} \sum_{d \in D} \left( \beta_{\text{dist}} d_{w,d}^{\text{empty}} + \beta_{\text{weather}} W_{\text{orig}(d)} \right) x_{w,d} + \sum_{d \in D} P(\pi_d) \cdot u_d \eqno{(12)}$$
where:
- $d_{w,d}^{\text{empty}} = \text{dist}(s_w, o_d)$ is the empty haulage distance in wagon-kilometers [wagon-km].
- $\beta_{\text{dist}} = 1.0\ \text{penalty points / wagon-km}$ is the empty repositioning distance weight.
- $W_{\text{orig}(d)} \in [0, 10]$ is the environmental risk index at demand origin $o_d$, weighted by $\beta_{\text{weather}} = 5.0\ \text{penalty points / risk unit}$.
- $P(\pi_d)$ denotes the unmet demand penalty in penalty points per unfulfilled tonne [points/t]: $P(\text{critical}) = 10,000$, $P(\text{high}) = 5,000$, $P(\text{medium}) = 2,000$, and $P(\text{low}) = 1,000$.

Importantly, $\mathcal{Z}$ is an experimental objective score measured in dimensionless penalty points, designed to establish operational trade-offs rather than financial expenditures or observed carrier tariffs. The dimensional trade-off ratio:
$$\rho(\pi_d) = \frac{P(\pi_d)}{\beta_{\text{dist}}} \in [1,000,\ 10,000]\ \left[\frac{\text{wagon-km}}{\text{tonne}}\right] \eqno{(13)}$$
formalizes that railway operations are willing to incur between 1,000 and 10,000 wagon-km of empty repositioning to fulfill one tonne of freight rather than forfeit demand.

Subject to:
1. **Single Assignment Constraint:** Each wagon is assigned to at most one freight request:
   $$\sum_{d \in D} x_{w,d} \le 1, \quad \forall w \in W \eqno{(14)}$$
2. **Demand Fulfillment Upper Bound:** Total allocated capacity plus unfulfilled tonnage satisfies demand:
   $$\sum_{w \in W} C_w \cdot x_{w,d} + u_d \ge Q_d, \quad \forall d \in D \eqno{(15)}$$
3. **Station Yard Holding Capacity:** Inbound empty repositioning moves must not exceed station spare track slots:
   $$\sum_{w \in W: s_w \ne s} \sum_{d \in D: o_d = s} x_{w,d} \le Y_s - I_s, \quad \forall s \in V \eqno{(16)}$$
   where $Y_s$ is the total wagon capacity of yard $s$ and $I_s$ is the current baseline wagon inventory.
4. **Compatibility and Connectivity Restriction:**
   $$x_{w,d} \le \alpha_{w,d}, \quad \forall w \in W, \forall d \in D \eqno{(17)}$$

#### 3) Deterministic Greedy Baseline:
The greedy baseline implements standard railway yard dispatch heuristics:
1. Demands are ordered by descending priority $\pi_d$, breaking ties deterministically by request ID.
2. For each demand $d$, available candidate wagons satisfying compatibility ($\alpha_{w,d} = 1$) and yard capacity are identified.
3. Candidate wagons are sorted ascending by empty haulage distance $d_{w,d}^{\text{empty}}$, then descending by capacity $C_w$.
4. Wagons are greedily assigned until demand $Q_d$ is satisfied or candidate wagons are exhausted.

### E. Demand-Forecasting Methods
To evaluate demand prediction across major freight commodity streams, we evaluate three time-series methods:
1. **Seasonal-Naive Baseline:** Projects the observation from the corresponding season of the preceding year ($s = 12$ months):
   $$\hat{y}_{t+h} = y_{t+h - 12} \eqno{(18)}$$
2. **Holt-Winters Exponential Smoothing (ETS):** Implements an additive damped trend and additive seasonal component:
   $$\hat{y}_{t+h} = \ell_t + \sum_{i=1}^h \phi^i b_t + s_{t+h - 12} \eqno{(19)}$$
   with smoothing parameters $\alpha, \beta, \gamma \in (0, 1)$ and damping parameter $\phi \in (0, 1)$ optimized via maximum likelihood.
3. **SARIMAX Model:** Formulated as $(p, d, q) \times (P, D, Q)_s$:
   $$\Phi_P(B^{12}) \phi_p(B) (1 - B)^d (1 - B^{12})^D y_t = \Theta_Q(B^{12}) \theta_q(B) \epsilon_t \eqno{(20)}$$
   configured with orders $(1, 1, 0) \times (0, 1, 1)_{12}$.

#### Rolling-Origin Walk-Forward Backtesting Protocol:
Evaluation enforces strict chronological splits without lookahead leakage. Given series length $N = 36$ months and minimum training length $N_0 = 24$ months, models forecast $h$-steps ahead to predict target $y_{N_0 + k + h}$. The Absolute Percentage Error ($\text{APE}_f$) for fold $f$ is evaluated using the zero-safe piecewise formulation implemented in `afis-ml/services/forecasting.py`:
$$\text{APE}_f = \begin{cases} 
\frac{|y_f - \hat{y}_f|}{|y_f|}, & \text{if } |y_f| \ge 10^{-6} \\
0, & \text{if } |y_f| < 10^{-6} \text{ and } |\hat{y}_f| < 10^{-6} \\
\frac{|\hat{y}_f|}{\max(1.0, \bar{y})}, & \text{if } |y_f| < 10^{-6} \text{ and } |\hat{y}_f| \ge 10^{-6}
\end{cases} \eqno{(21)}$$
where $\bar{y} = \frac{1}{F}\sum y_f$, and the floor of $1.0\text{ MT}$ serves as a physical scale normalizer for zero-activity periods. The Mean Absolute Percentage Error is then $\text{MAPE} = \frac{100\%}{F} \sum_{f=1}^F \text{APE}_f$. Because all monthly loadings in our empirical dataset satisfy $y_f \ge 3.6\text{ MT} \gg 10^{-6}$, the first branch holds strictly for all folds, matching standard canonical MAPE.

---

## V. Experimental Setup

- **Hardware Platform:** Apple Silicon M-series (8-core CPU, 16 GB unified RAM), macOS Darwin 24.6.0.
- **Software Runtime:** Node.js v25.9.0 (V8 engine v13.2) for network graph routing, Yen’s K-SP, and digital twin simulation; Python 3.13.2 with Google OR-Tools v9.11 (SCIP 9.0 backend) and `statsmodels` v0.14.4 for mathematical programming and econometric forecasting.
- **Timing Measurement:** High-resolution monotonic timers (`performance.now()` in Node.js and `time.perf_counter()` in Python).
- **Data Provenance:** Historical freight traffic derived from the Ministry of Railways, Government of India (data.gov.in Resource ID: `9ef84268-c918-47f6-95ff-f2dbe0ae2145`), covering 36 consecutive calendar months (April 2021 to March 2024 inclusive).
- **Graph Topology:** Topology-checked 23 junction nodes, 33 physical corridors, 66 directed edges. All track distances are derived from OpenStreetMap rail centerlines between major junction yards.

---

## VI. Results

### A. Routing Algorithmic Latency and Scalability (All-Pairs 506 O-D Benchmark)
Table I presents the empirical execution latency across all 506 O–D pairs, evaluated against an independent reference Dijkstra implementation and audited for loopless traversal.

Table I. Algorithmic Execution Latency Statistics Across 506 Rail O–D Pairs
| Metric Dimension | Production Dijkstra | Reference Dijkstra | Yen’s K-SP ($K=3$) | Digital Twin Kinematics |
|---|---|---|---|---|
| **Sample Evaluations** | 506 pairs | 506 pairs | 506 pairs | 2,530 runs |
| **Mean Latency** | **82.1 µs** (0.082 ms) | 81.8 µs (0.082 ms) | **286.0 µs** (0.286 ms) | **26.6 µs** (0.027 ms) |
| **95th Percentile ($P_{95}$)** | **142.0 µs** (0.142 ms) | 141.5 µs (0.142 ms) | **495.0 µs** (0.495 ms) | **30.7 µs** (0.031 ms) |
| **Distance Mismatches** | **0** (0.00%) | Reference Base | — | — |
| **Continuity Failures** | **0** (0.00%) | **0** (0.00%) | **0** (0.00%) | **0** (0.00%) |
| **Loopless Traversal Failures** | **0** (0.00%) | **0** (0.00%) | **0** (0.00%) | **0** (0.00%) |
| **Monotonicity Failures ($d_1 \le d_2 \le d_3$)** | — | — | **0** (0.00%) | — |
| **Network Reachability** | 506 / 506 (100.0%) | 506 / 506 (100.0%) | 504 / 506 (99.6%) | 506 / 506 (100.0%) |

As documented in Table I and visualized in Fig. 2, production Dijkstra executes in a mean of $82.1\ \mu\text{s}$ with 100% equivalence to the reference solver. This confirms implementation correctness against the reference priority queue, while the underlying distances reflect OpenStreetMap rail alignments. Yen’s algorithm achieves a mean latency of $286.0\ \mu\text{s}$ ($P_{95} = 495.0\ \mu\text{s}$) with 99.6% alternative path coverage (504/506 pairs). Exactly two pairs terminating at degree-1 stub spurs lack a third loopless physical corridor. The digital twin kinematic progression resolves in $26.6\ \mu\text{s}$ with bitwise repeatability when anchored with an explicit `baseTime`. Both routing procedures exhibit low computational latency on the evaluated 23-node subgraph; live operational validation in full dispatch environments remains future work.

Fig. 1. Indian Railways Representative Trunk Network Topology (23 Hubs, 33 Corridors)  
*(Refer to figure artifact: `docs/research/manuscript_revisions/figures/fig1_topology_and_corridors.png`)*

Fig. 2. Algorithmic Execution Latency Comparison Across Evaluated Solvers  
*(Refer to figure artifact: `docs/research/manuscript_revisions/figures/fig2_routing_latencies.png`)*

### B. Alternative Path Detour Dilation and Continuity Verification (Yen $K=3$)
Across the 504 valid pairs:
- **Coverage:** 504/506 pairs (**99.6%**) successfully return three distinct loopless alternative paths.
- **Detour Distance Ratio ($d_k / d_1$):**
  - Second-shortest path ($K=2$): Mean detour ratio is **1.7656** (+76.56% additional distance).
  - Third-shortest path ($K=3$): Mean detour ratio is **2.1684** (+116.84% additional distance).

### C. Environmental Impedance Routing and Localized Obstruction Case Study
Table II details network-wide transit duration inflation under uniform weather impedance, alongside the localized Mumbai–Delhi corridor obstruction case study.

Table II. Environmental Weather Impedance and Localized Corridor Obstruction
| Scenario Parameter | Impedance Factor ($\omega$) | Path Sequence Changed | Mean Transit Time (h) | Network Total Transit (h) |
|---|---|---|---|---|
| **Baseline Clear** | $\omega = 0.0$ | Reference (0/506 changed) | **51.82 h** | 26,222.8 h |
| **Moderate Alert** | $\omega = 0.25$ | **0 / 506 changed (0.0%)** | **64.78 h** (+25.0%) | 32,778.7 h |
| **Severe Monsoon** | $\omega = 0.50$ | **0 / 506 changed (0.0%)** | **77.74 h** (+50.0%) | 39,334.6 h |

#### Localized Mainline Rerouting Case Study:
- **Corridor Tested:** Mumbai Central to Delhi Junction (Western Railway trunk route).
- **Clear Weather Path:** $\text{Mumbai} \to \text{Surat} \to \text{Ahmedabad} \to \text{Jaipur} \to \text{Delhi}$ (Total distance: **1,464 km**, modelled transit duration: 58.6 h).
- **Localized Disruption:** Severe track obstruction applied to `Mumbai ↔ Surat` ($d_{\text{link}} = 263\ \text{km}$).
- **Analytical Equality Threshold:** At multiplier $m^* = 1 + 415/263 \approx 2.578$, detour cost via Central Railway matches primary trunk cost.
- **Empirical Disruption Test ($m = 10.0$):** Under severe obstruction testing, the algorithm selects the alternate mainline: $\text{Mumbai} \to \text{Pune} \to \text{Nagpur} \to \text{Bhopal} \to \text{Agra} \to \text{Delhi}$ (Total distance: **1,879 km**, modelled transit duration: 75.2 h), producing an observed detour of **+415 km** (+28.35%), maintaining 100% loopless broad-gauge connectivity (Fig. 3).

Fig. 3. Environmental Impedance Impact on Transit Time & Corridor Detours  
*(Refer to figure artifact: `docs/research/manuscript_revisions/figures/fig3_weather_detour_impact.png`)*

### D. Fleet Allocation Optimization (OR-Tools SCIP MILP vs. Greedy Baseline)
Table III presents the comparative performance across six standardized operational scenario matrices.

Table III. Wagon Allocation Benchmark: Google OR-Tools SCIP MILP vs. Deterministic Greedy
| Scenario Identifier | Wagons ($W$) | Demands ($D$) | Greedy Empty-km (km) | MILP Empty-km (km) | Empty-km Savings (%) | Greedy Fulfilled (t) | MILP Fulfilled (t) | Greedy Time (ms) | MILP Time (ms) | Solver Status |
|---|---|---|---|---|---|---|---|---|---|---|
| **Scenario A (Small)** | 50 | 10 | 28,556.0 | **24,229.0** | **+15.15%** | 1,872.1 | 1,966.6 | 0.21 ms | 64.80 ms | `OPTIMAL` |
| **Scenario B (Medium)** | 100 | 25 | 24,357.0 | **23,038.0** | **+5.42%** | 2,824.1 | 2,939.3 | 0.58 ms | 90.73 ms | `OPTIMAL` |
| **Scenario C (Large)** | 250 | 50 | 49,291.0 | **44,143.0** | **+10.44%** | 8,130.3 | 8,392.1 | 2.52 ms | 1,757.02 ms | `OPTIMAL` |
| **Scenario D (Stress)** | 500 | 100 | 41,306.0 | **38,936.0** | **+5.74%** | 16,207.3 | 16,886.8 | 10.12 ms | 3,192.02 ms | `OPTIMAL` |
| **Scenario E (Deficit)** | 100 | 35 | 62,139.0 | **52,871.0** | **+14.91%** | 5,026.9 | **5,225.0** | 0.63 ms | 114.67 ms | `OPTIMAL` |
| **Scenario F (Yard Lim)**| 150 | 30 | 21,622.0 | **25,167.0** | **-16.40%** | 4,222.2 | **4,457.7** | 1.22 ms | 572.49 ms | `OPTIMAL` |

As shown in Table III and Fig. 4, the OR-Tools SCIP MILP consistently reduces empty wagon-kilometer waste by **5.42% to 15.15%** across Scenarios A through E, while fulfilling higher total tonnage than the greedy baseline. Runtime scales from 64.80 ms ($W=50$) to 3,192.02 ms ($W=500$), demonstrating mathematical programming tractability for shift planning on the benchmark network.

Fig. 4. Fleet Allocation Empty Wagon-Kilometer Comparison (Scenarios A through F)  
*(Refer to figure artifact: `docs/research/manuscript_revisions/figures/fig4_allocation_empty_km.png`)*

### E. Rolling-Origin Demand Forecasting Across 5 Commodity Streams
Table IV summarizes walk-forward evaluation metrics across 36 monthly observations for Horizons $h=1$ (12 rolling folds) and $h=3$ (10 rolling folds).

Table IV. Walk-Forward Demand Forecasting Error Metrics (MoR Data 2021–2024)
| Commodity Group | Horizon | Seasonal-Naive MAE (MT) | Seasonal-Naive MAPE (%) | Holt-Winters ETS MAE (MT) | Holt-Winters ETS MAPE (%) | SARIMAX MAE (MT) | SARIMAX MAPE (%) |
|---|---|---|---|---|---|---|---|
| **Coal** | $h=1$ | 4.058 MT | 6.72% | **0.335 MT** | **0.55%** | 0.204 MT | 0.35% |
| | $h=3$ | 4.110 MT | 6.74% | **0.629 MT** | **1.01%** | 0.474 MT | 0.77% |
| **Iron Ore** | $h=1$ | 0.875 MT | 5.67% | **0.086 MT** | **0.56%** | 0.088 MT | 0.58% |
| | $h=3$ | 0.880 MT | 5.70% | **0.142 MT** | **0.90%** | 0.112 MT | 0.72% |
| **Cement** | $h=1$ | 0.817 MT | 6.00% | **0.095 MT** | **0.71%** | 0.098 MT | 0.76% |
| | $h=3$ | 0.830 MT | 6.04% | **0.145 MT** | **1.05%** | 0.105 MT | 0.83% |
| **Fertilizer** | $h=1$ | 0.342 MT | 6.66% | **0.043 MT** | **0.82%** | 0.034 MT | 0.66% |
| | $h=3$ | 0.350 MT | 6.72% | **0.101 MT** | **1.94%** | 0.080 MT | 1.56% |
| **POL (Petroleum)** | $h=1$ | 0.200 MT | 4.61% | **0.001 MT** | **0.03%** | 0.000 MT | 0.00% |
| | $h=3$ | 0.200 MT | 4.57% | **0.004 MT** | **0.10%** | 0.000 MT | 0.00% |
| **Overall Macro Mean** | $h=1$ | 1.258 MT | 5.93% | **0.112 MT** | **0.53%** | 0.085 MT | 0.47% |
| | $h=3$ | 1.274 MT | 5.95% | **0.204 MT** | **1.00%** | 0.154 MT | 0.78% |

Fig. 5. Demand Forecasting MAPE Comparison Across Evaluated Horizons ($h=1$ and $h=3$)  
*(Refer to figure artifact: `docs/research/manuscript_revisions/figures/fig5_forecasting_error.png`)*

---

## VII. Discussion

### A. Multi-Objective Dominance in Scenario F (Yard Capacity vs. Empty Travel)
A critical scientific finding emerges from Scenario F (Table III), where the MILP solver recorded a negative empty-km saving (-16.40%) relative to the greedy baseline. This outcome reveals a fundamental multi-objective tension in constrained rolling stock networks:
- **Demand and Yard Parameters:** Scenario F comprises 150 wagons, 30 demands, a total demand tonnage of $4,956.1\text{ t}$, and tightly constrained station yard track limits ($5 \le L_s \le 15$ wagon slots).
- **Greedy Heuristic Failure:** When local yard track capacities became saturated, the greedy heuristic halted inbound allocations, fulfilling only $4,222.2\text{ t}$ and leaving **$733.9\text{ t}$ of demand unfulfilled**. Incurring $21,622.0\ \text{wagon-km}$ of empty movement ($21,622.0$ points) alongside $2,061,400.0$ points in unfulfilled demand penalties, the greedy total objective value was $\mathcal{Z}_{\text{Greedy}} = 2,083,022.0$ penalty points.
- **MILP Global Optimization:** In contrast, the MILP solver fulfilled $4,457.7\text{ t}$, leaving only **$498.4\text{ t}$ unfulfilled** (a net recovery of **$+235.5\text{ t}$ of additional freight across demand priorities**). To bypass saturated yards and access compatible wagons at distant terminals, the solver dispatched wagons across $25,167.0\ \text{wagon-km}$ ($+3,545.0\ \text{wagon-km}$ or $+16.40\%$ more empty repositioning). This incurred $25,167.0$ points in haulage distance, but reduced unfulfilled demand penalties to $1,543,900.0$ points (a savings of $517,500$ penalty points).
- **Objective Function Superiority:** Total penalized objective cost fell from $2,083,022.0$ to $1,569,067.0$ points—an overall **reduction of 513,955.0 points (24.67% improvement)**.
- **Operational Implication:** Evaluating empty wagon-kilometers in isolation is operationally deceptive. The optimization trade-off ratio $\rho(\pi_d) = P(\pi_d) / \beta_{\text{dist}} \in [1,000,\ 10,000]\ \text{wagon-km/tonne}$ demonstrates that incurring $3,545\ \text{wagon-km}$ of empty repositioning to recover $235.5\text{ t}$ of additional freight across demand priorities is mathematically optimal under the parameterized objective function.

### B. Econometric Stability: Holt-Winters ETS vs. SARIMAX Convergence
During empirical walk-forward evaluation, SARIMAX achieved lower overall mean MAPE (0.47% at $h=1$ and 0.78% at $h=3$) than Holt-Winters ETS (0.53% and 1.00%). However, two critical econometric nuances must be distinguished:
1. **The Mechanism of POL 0.00% Error:** In Table IV, SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL). Inspection of administrative open data reveals that monthly POL loading exhibits a constant, deterministic annual increment of exactly $+0.2\text{ MT}$ relative to the corresponding month of the prior financial year ($y_t = y_{t-12} + 0.2$). The $(1 - B)(1 - B^{12})$ differencing structure in SARIMAX reduces this series to a zero-variance constant, allowing perfect algebraic reconstruction. This 0.00% figure is a reporting artifact rather than an indicator of superior algorithmic predictive power. For stochastic commodities like Coal and Fertilizer, SARIMAX errors range from 0.35% to 1.56% MAPE.
2. **Convergence Warnings on Short Series:** Across the 110 total walk-forward fits attempted per model (60 fits at $h=1$, 50 fits at $h=3$), SARIMAX triggered 135 warnings in `statsmodels`, including `ConvergenceWarning: Maximum Likelihood optimization failed to converge` and `UserWarning: Too few observations to estimate starting parameters for seasonal ARMA`, caused by limited degrees of freedom on the 24-month initial window. In contrast, Holt-Winters Exponential Smoothing (ETS) with damped trend converged reliably across 100% of folds (110 successful fits, zero optimization warnings), confirming ETS as the structurally robust recommendation for operational deployment on short macroeconomic time-series.

### C. Low Computational Latency on Evaluated Subgraph
Our experimental results demonstrate low computational latency on the evaluated 23-node graph:
- Single-route Dijkstra queries execute in $\approx 82\ \mu\text{s}$.
- Multi-route alternative generation ($K=3$) executes in $\approx 286\ \mu\text{s}$.
- Medium-scale fleet optimization ($W=100$) executes in $\approx 91\ \text{ms}$.
While these runtimes indicate algorithmic tractability for decision-support prototypes, full real-time dispatch validation with live network signaling, train headways, and dynamically updating track occupancies remains future work.

---

## VIII. Threats to Validity and Limitations

To maintain scientific integrity, the following operational boundaries must be emphasized:
1. **Absence of Live FOIS/CRIS Telemetry:** The framework does not interface with Indian Railways' internal, proprietary FOIS/COA operating networks. Operational tracking relies on operator-entered checkpoint events and deterministic simulation rather than live GPS locomotive transponders.
2. **Topology Granularity:** While the topology-checked 23-node, 33-corridor representative subgraph captures primary freight trunk corridors, it abstracts minor intermediate passing sidings and single-track crossing loops. Track distances reflect OpenStreetMap rail alignments between junction yards rather than surveyed permanent way chainage.
3. **Scope of Fleet Allocation Scenarios:** Fleet allocation findings are established on six standardized benchmark scenario matrices (Scenarios A through F, spanning 50 to 500 wagons and 10 to 100 demands) using static yard holding limits. While these scenarios systematically test diverse fleet sizes, supply deficits, and yard bottlenecks, they do not encompass the full combinatorial complexity of thousands of simultaneously active rakes across the entire national rail network.
4. **Scope of Demand Forecasting Series:** Demand forecasting is evaluated on five major bulk commodity streams across 36 monthly observations (April 2021 to March 2024) at the national aggregate level published by `data.gov.in`. This sample size restricts high-order seasonal parameter estimation, and national totals do not capture station- or division-level indent volatility.
5. **Omission of Track Gradients and Traction Curves:** The route cost formulation incorporates physical track distance and environmental impedance, but excludes ruling gradients, dynamic locomotive tractive effort curves, and electrification constraints.

---

## IX. Conclusion and Future Work

This paper presented an empirical evaluation of multi-criteria freight routing, fleet allocation, and demand forecasting evaluated on a topology-checked 23-node representative subgraph of the Indian Railways broad-gauge network. Benchmarking demonstrated that Dijkstra shortest-path and Yen’s loopless $K$-shortest-path algorithms achieve low computational latencies ($82.1\ \mu\text{s}$ and $286.0\ \mu\text{s}$ on the evaluated network). Analytically, localized disruption multipliers exceeding $m^* \approx 2.578$ make an alternate mainline (+415 km) cost-equivalent to the primary corridor; dynamic detour rerouting was demonstrated under severe disruption ($m=10.0$). Formulating rolling stock repositioning as a Mixed-Integer Linear Program in Google OR-Tools SCIP delivered 5.42% to 15.15% reductions in empty wagon-kilometer waste across standard networks, while illuminating critical trade-offs where empty distance is intentionally incurred (+3,545 wagon-km) to recover unfulfilled demand (+235.5 t of additional freight across demand priorities) under tight yard limits, reducing overall penalized objective cost by 24.67%. In demand forecasting, while SARIMAX achieved lower numerical error across evaluated series, Holt-Winters ETS demonstrated superior convergence stability on short series, executing with zero numerical warnings across 110 walk-forward fits.

Future research will extend the routing model to incorporate ruling track gradients, axle load limits, electric locomotive traction availability, and multi-depot crew scheduling constraints, and will pursue validation on operational railway dispatching data.

---

## Acknowledgment
The author wishes to thank the open-data contributors of OpenStreetMap and the Open Government Data (OGD) Platform India (`data.gov.in`) for providing publicly accessible infrastructure and freight statistics.

---

## References

[1] E. W. Dijkstra, “A note on two problems in connexion with graphs,” *Numerische Mathematik*, vol. 1, no. 1, pp. 269–271, Dec. 1959.  
[2] J. Y. Yen, “Finding the K shortest loopless paths in a network,” *Management Science*, vol. 17, no. 11, pp. 712–716, Jul. 1971.  
[3] J.-F. Cordeau, P. Toth, and D. Vigo, “A survey of optimization models for train routing and scheduling,” *Transportation Science*, vol. 32, no. 4, pp. 380–404, Nov. 1998.  
[4] R. K. Ahuja, T. L. Magnanti, and J. B. Orlin, *Network Flows: Theory, Algorithms, and Applications*. Englewood Cliffs, NJ: Prentice Hall, 1993.  
[5] R. M. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, “Railway track allocation: models and methods,” *OR Spectrum*, vol. 33, no. 4, pp. 843–883, Oct. 2011.  
[6] M. Joborn, T. G. Crainic, M. Gendreau, K. Holmberg, and J. T. Lundgren, “Economies of scale in empty freight car distribution,” *Transportation Science*, vol. 38, no. 2, pp. 121–134, May 2004.  
[7] L. Perron and V. Furnon, “OR-Tools,” Google LLC, 2024. [Online]. Available: https://developers.google.com/optimization  
[8] N. Matloff, *Introduction to Discrete-Event Simulation and the SimPy Language*. Davis, CA: Dept. of Computer Science, University of California, Davis, 2008.  
[9] R. J. Hyndman and G. Athanasopoulos, *Forecasting: Principles and Practice*, 2nd ed. Melbourne, Australia: OTexts, 2018.  
[10] G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, *Time Series Analysis: Forecasting and Control*, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015.  
[11] Ministry of Railways, Government of India, *Indian Railways Year Book 2022–23*. New Delhi: Railway Board, 2023.  
[12] M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” *IEEE Pervasive Computing*, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008.  
[13] E. R. Galea, “Validation of computer simulations in railway operations,” *Journal of Rail Transport Planning & Management*, vol. 2, no. 1, pp. 1–10, 2012.  
[14] A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” *Operations Research*, vol. 50, no. 5, pp. 851–861, Oct. 2002.  
[15] C. A. Floudas, *Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications*. New York: Oxford University Press, 1995.  
[16] Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: 9ef84268-c918-47f6-95ff-f2dbe0ae2145, 2024. [Online]. Available: https://data.gov.in  
