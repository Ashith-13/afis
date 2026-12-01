# Multi-Criteria Freight Corridor Optimization and Fleet Allocation on a Representative Indian Railway Subgraph: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming

**Ashith Shankar Avula**  
*Department of Computer Science and Engineering*  
*[Institution Name Placeholder — To Be Confirmed by Author]*  
*[City, State, Country]*  
ashithshankaravula@gmail.com  

---

### Abstract
Indian Railways operates one of the world's largest rail freight networks, transporting over 1.5 billion tonnes of bulk commodities annually across saturated trunk corridors. In the absence of publicly accessible application programming interfaces (APIs) for live operational telemetry, computerized railway freight decision-support systems require transparent, reproducible, and computationally tractable algorithms for route pathfinding, weather-induced disruption mitigation, and empty rolling stock distribution. This paper presents an empirical, multi-criteria algorithmic evaluation of graph-theoretic routing, discrete kinematic simulation, and mathematical programming on a topology-checked representative 23-node, 33-corridor Indian broad-gauge railway subgraph with OpenStreetMap-derived physical distances. Across 506 origin–destination (O–D) pairs, single-criterion Dijkstra executes with a mean latency of $82.1\ \mu\text{s}$, achieving 100% equivalence against an independent reference priority-queue implementation. Yen’s loopless $K$-shortest-path algorithm ($K=3$) achieves a mean latency of $286.0\ \mu\text{s}$ ($P_{95} = 495.0\ \mu\text{s}$) with 99.6% alternative path coverage (504/506 pairs). In environmental impedance evaluations, we prove analytically that uniform scalar penalties maintain route sequence invariance while inflating transit durations by +25.0% and +50.0% under moderate and severe alerts; for localized track obstruction, we derive the analytical cost-equality multiplier ($m^* = 1 + 415/263 \approx 2.578$) for the Mumbai–Delhi trunk corridor and demonstrate dynamic mainline rerouting (+415 km, +28.35% detour) under severe disruption testing ($m=10.0$). For fleet allocation, Google OR-Tools SCIP Mixed-Integer Linear Programming (MILP) is benchmarked against a deterministic greedy baseline across six operational scenarios. In tight yard capacity conditions (Scenario F: 150 wagons, 30 orders), the MILP deliberately incurs +16.40% more empty repositioning distance ($+3,545\ \text{wagon-km}$) to recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), reducing total penalized objective cost by 24.67% (513,955 penalty points saved). Finally, rolling-origin walk-forward backtesting across 36 monthly observations for five commodity series demonstrates that Holt-Winters Exponential Smoothing (ETS) converges reliably across all 110 evaluated folds with zero warnings, whereas SARIMAX triggers 248 total warning events (including 18 non-convergence warnings), establishing ETS as the operational standard on short macroeconomic series despite SARIMAX's slightly lower reported mean MAPE (0.47% vs. 0.53% at $h=1$).

**Index Terms**—Railway freight optimization, multi-criteria routing, Yen’s K-shortest paths, environmental impedance, mixed-integer linear programming, rolling stock allocation, time-series forecasting.

---

## I. Introduction

RAILWAY freight transportation serves as the primary logistical artery for heavy industrial commodities across the Indian subcontinent, moving coal, iron ore, cement, finished steel, petroleum products, and foodgrains over average haul distances exceeding 900 km [10]. The railway network accounts for over 1.5 billion tonnes of originating freight annually, with core trunk corridors—particularly the Golden Quadrilateral and its diagonals linking New Delhi, Mumbai, Kolkata, and Chennai—operating at line capacity utilization levels frequently exceeding 120% to 150% [10]. Under such severe saturation, operational disruptions caused by extreme convective monsoon rains, seasonal tropical cyclones, and scheduled infrastructure maintenance blocks cascade across contiguous railway divisions, inducing significant transit delays and regional rolling stock imbalances [3], [6].

Historically, freight operations management in state-owned railway administrations has relied either on manual rule-based block allocation or centralized enterprise platforms, such as the Freight Operations Information System (FOIS) developed by the Centre for Railway Information Systems (CRIS) [10]. However, live operational APIs, micro-level line capacity telemetry, and track circuit occupancy data remain restricted within secure ministerial firewalls, inaccessible to open academic inquiry and third-party algorithmic research. Consequently, external transportation planners and logistics researchers require rigorous, open-source, reproducible decision-support models that operate effectively on published open data, verified spatial network topologies, and empirical administrative traffic statistics [3], [5].

To address this challenge, this paper presents an algorithmic and empirical study evaluating multi-criteria graph routing, rolling stock fleet allocation, and commodity demand forecasting on a representative Indian broad-gauge railway network. Rather than proposing speculative deep learning architectures or describing high-level software interfaces, this investigation evaluates concrete mathematical models and algorithmic implementations:
1. **Network Pathfinding:** Single-criterion Dijkstra and Yen’s loopless $K$-shortest paths ($K=3$) evaluated across all 506 ordered station pairs to quantify reachability, loopless traversal, and alternative corridor detour dilation.
2. **Environmental Resiliency:** A parameterized weather-impedance edge-weighting model evaluated under uniform regional weather alerts and localized mainline washouts, establishing analytical switching thresholds and dynamic rerouting behaviors.
3. **Rolling Stock Fleet Allocation:** An exact Google OR-Tools SCIP Mixed-Integer Linear Program (MILP) formulated with commodity-wagon compatibility, static yard capacity buffer constraints, and unmet demand penalties, benchmarked against a deterministic greedy heuristic baseline across six operational scenarios.
4. **Econometric Commodity Demand Forecasting:** Chronological rolling-origin walk-forward backtesting comparing Seasonal-Naive, Holt-Winters Exponential Smoothing (ETS), and Seasonal Autoregressive Integrated Moving Average (SARIMAX) across 36 monthly observations of official Ministry of Railways data for five major commodity streams.

The remainder of this manuscript is organized as follows: Section II surveys related work in railway routing, rolling stock distribution, time-series forecasting, and simulation. Section III formalizes our four research questions and specific scientific contributions. Section IV details the system model, mathematical formulations, and experimental protocols. Section V describes the experimental setup. Section VI presents comprehensive empirical results across all benchmark suites. Section VII discusses operational trade-offs, solver scalability, and econometric model stability. Section VIII transparently analyzes threats to validity and operational boundaries. Section IX concludes the paper with directions for future work.

---

## II. Related Work

### A. Railway Network Routing and Alternative Path Algorithms
Shortest-path computation on railway networks forms the cornerstone of train pathing, blocking, and dispatching [1], [3]. Classical implementations rely on Dijkstra’s labeling algorithm [1] or the Bellman-Ford algorithm for single-criterion distance minimization. However, real-world railway dispatching requires multi-criteria routing incorporating track occupancy, speed restrictions, and environmental risk factors [5]. When primary corridors suffer scheduled maintenance blocks or severe weather washouts, dispatchers require loopless alternative detours. The canonical method for generating alternative routes without topological cycles is Yen’s $K$-shortest loopless paths algorithm [2]. Yen's algorithm avoids cyclic looping through systematic spur-node branching and temporary edge/vertex exclusions. While alternative pathfinding has been surveyed in multimodal road logistics, its empirical execution latency, alternative-path coverage, and distance dilation ratios on national-scale broad-gauge railway topologies remain underexplored [11].

### B. Rolling Stock Allocation and Empty Wagon Repositioning
The empty car distribution problem (ECDP) represents one of the largest controllable operating expenses in freight railroading [6]. Due to geographical imbalances between raw material extraction hubs (e.g., coal and iron ore mines in eastern India) and consumer demand centers, wagons frequently return empty. Early studies formalized ECDP as minimum-cost network flow problems [4]. However, practical broad-gauge operations introduce hard operational restrictions: (i) specialized rolling stock cannot carry incompatible cargo (e.g., open hopper wagons cannot haul bulk petroleum); (ii) station yards possess finite track capacities, creating bottleneck spillover when excessive wagons dwell simultaneously; and (iii) unmet freight demand incurs severe industrial penalties [6], [12]. Cordeau et al. [3] and Lusby et al. [5] demonstrated that Mixed-Integer Programming (MIP) provides rigorous global optimality guarantees compared to greedy heuristic dispatching. Modern solvers, such as SCIP within Google OR-Tools [7], [13], enable exact solving of medium-scale combinatorial allocation models, yet empirical sensitivity under varying fleet constraints requires systematic quantification.

### C. Freight Demand Forecasting in Railway Systems
Accurate demand forecasting enables proactive rolling stock pre-positioning and corridor capacity reservation [8]. Classical railway planning literature frequently employs econometric time-series models, including Autoregressive Integrated Moving Average (ARIMA) and Holt-Winters Exponential Smoothing (ETS) [8], [9]. While deep learning models (e.g., LSTM and Transformer architectures) have gained traction in high-frequency passenger traffic, macro-level freight loading statistics published by government agencies typically exhibit low-frequency, short-duration time horizons (e.g., 24 to 48 monthly observations) [14]. Hyndman and Athanasopoulos [8] emphasized that on short macroeconomic series, complex multi-parameter models risk severe parameter over-fitting and optimization divergence, positioning classical statistical and exponential smoothing techniques as more robust benchmarks.

### D. Digital Twin and Railway Kinematic Simulation
Simulation modeling provides a risk-free computational environment to evaluate train movements, headway interactions, and timetable stability before field implementation [15], [16]. Microscopic simulation frameworks explicitly model interlocking logic, block signaling, and locomotive traction dynamics [15]. For high-level decision support on strategic freight networks where block-level interlocking data is unavailable, discrete-event kinematic progression models provide computational tractability [16]. By anchoring progression to fixed time origins and deterministic pseudo-random number generators, kinematic simulations allow reproducible evaluation of journey runtimes and corridor congestion without the computational overhead of microscopic multi-body physics [15].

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
3. **Exact MILP Allocation Model and Trade-off Discovery:** We formalize a SCIP MILP allocation model incorporating Indian Railways wagon classifications (`BOXN`, `BOBR`, `BCNA`, `BFNSM`, `BTPN`) and yard buffer constraints. We uncover an essential operational trade-off in capacity-constrained yards where the optimal solver deliberately incurs 3,545 additional empty repositioning wagon-km (+16.40%) to fulfill 235.5 additional tonnes of freight across demand priorities, reducing total penalized operational objective cost by 24.67%.
4. **Econometric Stability vs. Accuracy Analysis on Public Freight Data:** Using 36 months of official Ministry of Railways data from `data.gov.in`, we provide a chronological walk-forward evaluation demonstrating that while SARIMAX achieves lower numerical MAPE across commodities, Holt-Winters ETS provides superior convergence reliability on short series (zero optimization warnings across 110 fits vs. 248 warning events in SARIMAX), while explaining the mathematical mechanism behind the apparent 0.00% error on POL series.
5. **Open Science and Reproducibility:** We publish all standalone benchmark scripts, machine-readable raw JSON outputs, summary CSV tables, and vector SVG visualizations under open licensing.

---

## IV. System Model and Mathematical Formulations

### A. Network Graph and Static Corridors
The railway network is modeled as a directed graph $G = (V, E)$, where $V$ represents the set of $|V| = 23$ major railway junction stations (Table I), and $E$ represents the set of $|E| = 66$ directed broad-gauge track corridors corresponding to 33 bidirectional physical links. Each directed edge $(u, v) \in E$ possesses a physical track distance $d(u, v) \in \mathbb{R}^+$ in kilometers [km], derived from OpenStreetMap rail centerlines between major junction yards.

Freight transit duration is estimated using an assumed operational planning average speed $v_{\text{avg}}$:
$$v_{\text{avg}} = 25\ \text{km/h} \eqno{(1)}$$
reflecting the empirical long-haul freight operating benchmark reported in official Indian Railways planning statistics [10]. For a path $p = (v_0, v_1, \dots, v_k)$, the physical distance $D(p)$ and nominal transit time $T(p)$ are:
$$D(p) = \sum_{i=0}^{k-1} d(v_i, v_{i+1}), \quad T(p) = \frac{D(p)}{v_{\text{avg}}} \eqno{(2)}$$

### B. Multi-Criteria Weather Impedance Edge-Weighting Model
To model environmental disruptions (e.g., convective monsoonal flooding and tropical cyclones), each edge $(u, v)$ is assigned an effective traversal cost $c(u, v)$:
$$c(u, v) = d(u, v) \cdot \left( 1 + \omega(u, v) \right) \eqno{(3)}$$
where $\omega(u, v) \ge 0$ is a dimensionless weather impedance factor.

#### 1) Theorem 1 (Path Sequence Invariance Under Uniform Scalar Alert):
If a uniform impedance penalty $\omega(u, v) = \omega$ is applied across all edges $(u, v) \in E$, the effective cost of any path $p$ scales as:
$$c_\omega(p) = \sum_{e \in p} d(e)(1 + \omega) = (1 + \omega) \sum_{e \in p} d(e) = (1 + \omega) \cdot d(p) \eqno{(4)}$$
Because $(1 + \omega) > 0$ is a strictly positive constant multiplier, the relative cost ordering of all candidate paths between any origin $s$ and destination $t$ is strictly preserved:
$$\arg\min_{p \in \mathcal{P}_{s,t}} c_\omega(p) = \arg\min_{p \in \mathcal{P}_{s,t}} d(p) \eqno{(5)}$$
Consequently, uniform weather alerts inflate journey durations and nominal costs uniformly across the network without inducing route switching.

#### 2) Localized Corridor Obstruction and Rerouting Threshold:
When localized track obstruction affects a specific critical link $(u^*, v^*)$, its effective cost is scaled by an obstruction multiplier $m > 1$:
$$c(u^*, v^*) = d(u^*, v^*) \times m \eqno{(6)}$$
For example, along the Western Railway trunk connecting Mumbai Central to Delhi Junction ($d_1 = 1,464\ \text{km}$ via Surat, Ahmedabad, and Jaipur), the shortest alternate broad-gauge route via Central Railway traverses Mumbai $\to$ Pune $\to$ Nagpur $\to$ Bhopal $\to$ Agra $\to$ Delhi ($d_2 = 1,879\ \text{km}$, $+415\ \text{km}$ detour). The disrupted link is Mumbai–Surat ($d_{\text{link}} = 263\ \text{km}$). Cost equality between the two corridors occurs at:
$$1,464 + 263(m^* - 1) = 1,879 \implies 263(m^* - 1) = 415 \implies m^* = 1 + \frac{415}{263} \approx 2.578 \eqno{(7)}$$
Analytically, at $m = m^* \approx 2.578$, both routes have identical total traversal cost ($1,879\text{ km}$); the strict route selection at this exact boundary depends on solver tie-breaking logic and numerical precision. For $m < 2.578$, the router strictly favors the Western trunk. In our empirical benchmark test suite, severe obstruction is evaluated at $m = 10.0$, observing an executed dynamic detour across Central Railway (+415 km).

### C. Dijkstra and Yen’s K-Shortest-Path Evaluation
1. **Dijkstra Shortest Path:** Given origin $s$ and destination $t$, Dijkstra’s algorithm determines the path $p^* = \arg\min_{p \in \mathcal{P}_{s,t}} \sum_{e \in p} c(e)$ using a priority queue.
2. **Yen’s Loopless $K$-Shortest Paths:** To generate $K$ loopless alternative paths $(p_1, p_2, \dots, p_K)$ sorted by ascending cost, Yen’s algorithm [2] operates iteratively:
   - Path $p_1$ is computed via Dijkstra.
   - For $k = 2$ to $K$, the algorithm iterates through each vertex $v_i$ (the spur node) along the prefix root path $p_{k-1}[0 \dots i]$:
     - All edges $(v_i, v_{i+1})$ belonging to previously found shortest paths sharing the identical root path are temporarily removed from graph $G$:
       $$E_{\text{temp}} = E \setminus \{(v_i, v_{i+1}) \mid p_j[0 \dots i] = p_{k-1}[0 \dots i], \forall j < k\} \eqno{(8)}$$
     - All root path nodes $v_0, \dots, v_{i-1}$ (except the spur node $v_i$) are temporarily excised from the working graph to prevent topological looping:
       $$V_{\text{temp}} = V \setminus \{v_0, v_1, \dots, v_{i-1}\} \eqno{(9)}$$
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
\end{cases} \eqno{(10)}$$
where $\Omega(\text{coal}) = \{\text{BOXN}, \text{BOBR}\}$, $\Omega(\text{iron ore}) = \{\text{BOXN}, \text{BOBR}\}$, $\Omega(\text{cement}) = \{\text{BCNA}\}$, $\Omega(\text{fertilizer}) = \{\text{BCNA}\}$, $\Omega(\text{steel}) = \{\text{BFNSM}\}$, and $\Omega(\text{petroleum}) = \{\text{BTPN}\}$.

#### 2) MILP Mathematical Formulation:
Define decision variables:
- $x_{w,d} \in \{0, 1\}$: Binary variable equal to 1 if wagon $w$ is allocated to demand $d$, 0 otherwise.
- $u_d \ge 0$: Continuous slack variable representing unfulfilled tonnage for demand request $d$ in metric tonnes [t].

The Google OR-Tools SCIP MILP minimizes an explicit scalarized multi-criteria penalty function $\mathcal{Z}$:
$$\min \mathcal{Z} = \sum_{w \in W} \sum_{d \in D} \left( \beta_{\text{dist}} d_{w,d}^{\text{empty}} + \beta_{\text{weather}} W_{\text{orig}(d)} \right) x_{w,d} + \sum_{d \in D} P(\pi_d) \cdot u_d \eqno{(11)}$$
where:
- $d_{w,d}^{\text{empty}} = \text{dist}(s_w, o_d)$ is the empty haulage distance in wagon-kilometers [wagon-km].
- $\beta_{\text{dist}} = 1.0\ \text{penalty points / wagon-km}$ is the empty repositioning distance weight.
- $W_{\text{orig}(d)} \in [0, 10]$ is the environmental risk index at demand origin $o_d$, weighted by $\beta_{\text{weather}} = 5.0\ \text{penalty points / risk unit}$.
- $P(\pi_d)$ denotes the unmet demand penalty in penalty points per unfulfilled tonne [points/t]: $P(\text{critical}) = 10,000$, $P(\text{high}) = 5,000$, $P(\text{medium}) = 2,000$, and $P(\text{low}) = 1,000$.

Importantly, $\mathcal{Z}$ is an experimental objective score measured in dimensionless penalty points, designed to establish operational trade-offs rather than financial expenditures or observed carrier tariffs. The dimensional trade-off ratio:
$$\rho(\pi_d) = \frac{P(\pi_d)}{\beta_{\text{dist}}} \in [1,000,\ 10,000]\ \left[\frac{\text{wagon-km}}{\text{tonne}}\right] \eqno{(12)}$$
formalizes that railway operations are willing to incur between 1,000 and 10,000 wagon-km of empty repositioning to fulfill one tonne of freight rather than forfeit demand.

Subject to:
1. **Single Assignment Constraint:** Each wagon is assigned to at most one freight request:
   $$\sum_{d \in D} x_{w,d} \le 1, \quad \forall w \in W \eqno{(13)}$$
2. **Demand Fulfillment Upper Bound:** Total allocated capacity plus unfulfilled tonnage satisfies demand:
   $$\sum_{w \in W} C_w \cdot x_{w,d} + u_d \ge Q_d, \quad \forall d \in D \eqno{(14)}$$
3. **Station Yard Holding Capacity Buffer:** Inbound empty repositioning moves must not exceed station spare track slots:
   $$\sum_{w \in W: s_w \ne s} \sum_{d \in D: o_d = s} x_{w,d} \le \max(0, Y_s - I_s), \quad \forall s \in V \eqno{(15)}$$
   where $Y_s$ is the physical wagon holding capacity of yard $s$ and $I_s$ is the baseline inventory. In the implemented model, (15) functions as a static inbound repositioning buffer: it restricts empty wagons moving into station $s$ from other locations to serve demands originating at $s$. It does not track loaded arrivals terminating at $s$, does not credit departing wagons with freeing yard space, and does not model time-indexed yard occupancy.
4. **Compatibility and Connectivity Restriction:**
   $$x_{w,d} \le \alpha_{w,d}, \quad \forall w \in W, \forall d \in D \eqno{(16)}$$

#### 3) Deterministic Greedy Baseline:
The greedy baseline implements standard railway yard dispatch heuristics:
1. Demands are ordered by descending priority $\pi_d$, breaking ties deterministically by request ID.
2. For each demand $d$, available candidate wagons satisfying compatibility ($\alpha_{w,d} = 1$) and yard capacity are identified.
3. Candidate wagons are sorted ascending by empty haulage distance $d_{w,d}^{\text{empty}}$, then descending by capacity $C_w$.
4. Wagons are greedily assigned until demand $Q_d$ is satisfied or candidate wagons are exhausted.

### E. Demand-Forecasting Methods
To evaluate demand prediction across major freight commodity streams, we evaluate three time-series methods:
1. **Seasonal-Naive Baseline:** Projects the observation from the corresponding season of the preceding year ($s = 12$ months):
   $$\hat{y}_{t+h} = y_{t+h - 12} \eqno{(17)}$$
2. **Holt-Winters Exponential Smoothing (ETS):** Implements an additive damped trend and additive seasonal component:
   $$\hat{y}_{t+h} = \ell_t + \sum_{i=1}^h \phi^i b_t + s_{t+h - 12} \eqno{(18)}$$
   with smoothing parameters $\alpha, \beta, \gamma \in (0, 1)$ and damping parameter $\phi \in (0, 1)$ optimized via maximum likelihood.
3. **SARIMAX Model:** Formulated as $(p, d, q) \times (P, D, Q)_s$:
   $$\Phi_P(B^{12}) \phi_p(B) (1 - B)^d (1 - B^{12})^D y_t = \Theta_Q(B^{12}) \theta_q(B) \epsilon_t \eqno{(19)}$$
   configured with orders $(1, 1, 0) \times (0, 1, 1)_{12}$.

#### Rolling-Origin Walk-Forward Backtesting Protocol:
Evaluation enforces strict chronological splits without lookahead leakage. Given series length $N = 36$ months and minimum training length $N_0 = 24$ months, models forecast $h$-steps ahead to predict target $y_{N_0 + k + h}$. The Absolute Percentage Error ($\text{APE}_f$) for fold $f$ is evaluated using the zero-safe piecewise formulation implemented in `afis-ml/services/forecasting.py`:
$$\text{APE}_f = \begin{cases} 
\frac{|y_f - \hat{y}_f|}{|y_f|}, & \text{if } |y_f| \ge 10^{-6} \\
0, & \text{if } |y_f| < 10^{-6} \text{ and } |\hat{y}_f| < 10^{-6} \\
\frac{|\hat{y}_f|}{\max(1.0, \bar{y})}, & \text{if } |y_f| < 10^{-6} \text{ and } |\hat{y}_f| \ge 10^{-6}
\end{cases} \eqno{(20)}$$
where $\bar{y} = \frac{1}{F}\sum y_f$, and the floor of $1.0\text{ MT}$ serves as a physical scale normalizer for zero-activity periods. The Mean Absolute Percentage Error is then $\text{MAPE} = \frac{100\%}{F} \sum_{f=1}^F \text{APE}_f$. Because all monthly loadings in our empirical dataset satisfy $y_f \ge 3.6\text{ MT} \gg 10^{-6}$, the first branch holds strictly for all folds, matching standard canonical MAPE.

### F. Deterministic Digital-Twin Kinematic Simulation
To provide a repeatable computational baseline for journey progression, we implement a discrete kinematic digital-twin progression. The simulator tracks train position along route path $p = (v_0, v_1, \dots, v_k)$ as a function of elapsed simulation time $t_{\text{sim}}$:
$$s(t_{\text{sim}}) = \min\left( D(p),\ v_{\text{avg}} \cdot t_{\text{sim}} \right) \eqno{(21)}$$
Stochastic intermediate delays are generated via a seeded Mulberry32 pseudo-random number generator anchored to an explicit UTC `baseTime`. This ensures bitwise reproducibility across benchmark executions while maintaining microsecond evaluation latencies.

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
*(Refer to figure artifact: `docs/research/manuscript_final/figures/fig1_topology_and_corridors.png`)*

Fig. 2. Algorithmic Execution Latency Comparison Across Evaluated Solvers  
*(Refer to figure artifact: `docs/research/manuscript_final/figures/fig2_routing_latencies.png`)*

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
*(Refer to figure artifact: `docs/research/manuscript_final/figures/fig3_weather_detour_impact.png`)*

### D. Fleet Allocation Optimization (OR-Tools SCIP MILP vs. Greedy Baseline)
Table III details performance across Scenarios A through F, documenting empty wagon-kilometers, tonnage fulfillment, and solver runtimes.

Table III. Multi-Scenario Rolling Stock Allocation Optimization Results
| Scenario | Fleet ($W$) | Orders ($D$) | Greedy Empty-km | MILP Empty-km | Empty-km Savings | Greedy Fulfilled | MILP Fulfilled | Greedy Time | MILP Time | Solver Status |
|---|---|---|---|---|---|---|---|---|---|---|
| **A (Small)** | 50 | 10 | 28,556.0 km | 24,229.0 km | **+15.15%** | 1,872.1 t | 1,966.6 t | 0.21 ms | 64.80 ms | OPTIMAL |
| **B (Medium)** | 100 | 25 | 24,357.0 km | 23,038.0 km | **+5.42%** | 2,824.1 t | 2,939.3 t | 0.58 ms | 90.73 ms | OPTIMAL |
| **C (Large)** | 250 | 50 | 49,291.0 km | 44,143.0 km | **+10.44%** | 8,130.3 t | 8,392.1 t | 2.52 ms | 1,757.02 ms | OPTIMAL |
| **D (Stress)** | 500 | 100 | 41,306.0 km | 38,936.0 km | **+5.74%** | 16,207.3 t | 16,886.8 t | 10.12 ms | 3,192.02 ms | OPTIMAL |
| **E (Deficit)** | 100 | 35 | 62,139.0 km | 52,871.0 km | **+14.91%** | 5,026.9 t | 5,225.0 t | 0.63 ms | 114.67 ms | OPTIMAL |
| **F (Tight Yard)** | 150 | 30 | 21,622.0 km | 25,167.0 km | **-16.40%** | 4,222.2 t | 4,457.7 t | 1.22 ms | 572.49 ms | OPTIMAL |

Fig. 4. Fleet Allocation Empty Wagon-Kilometer Comparison (Scenarios A through F)  
*(Refer to figure artifact: `docs/research/manuscript_final/figures/fig4_allocation_empty_km.png`)*

### E. Rolling-Origin Demand Forecasting Across 5 Commodity Streams
Table IV summarizes walk-forward evaluation metrics across 36 monthly observations for Horizons $h=1$ (12 rolling folds) and $h=3$ (10 rolling folds).

Table IV. Walk-Forward Demand Forecasting Error Metrics (MoR Data 2021–2024)
| Commodity Stream | Horizon | Seasonal-Naive MAE | Seasonal-Naive MAPE | Holt-Winters ETS MAE | Holt-Winters ETS MAPE | SARIMAX MAE | SARIMAX MAPE |
|---|---|---|---|---|---|---|---|
| **Coal** | $h=1$ | 4.417 MT | 7.37% | 0.447 MT | 0.77% | **0.203 MT** | **0.35%** |
| | $h=3$ | 4.670 MT | 7.64% | 0.814 MT | 1.39% | **0.584 MT** | **0.99%** |
| **Iron Ore** | $h=1$ | 0.867 MT | 5.86% | 0.089 MT | 0.60% | **0.063 MT** | **0.42%** |
| | $h=3$ | 0.860 MT | 5.67% | 0.134 MT | 0.89% | **0.106 MT** | **0.70%** |
| **Cement** | $h=1$ | 0.700 MT | 5.28% | 0.070 MT | 0.52% | **0.046 MT** | **0.34%** |
| | $h=3$ | 0.700 MT | 5.14% | 0.093 MT | 0.69% | **0.057 MT** | **0.42%** |
| **Fertilizer** | $h=1$ | 0.300 MT | 6.09% | **0.035 MT** | **0.72%** | 0.061 MT | 1.23% |
| | $h=3$ | 0.300 MT | 5.92% | **0.052 MT** | **1.05%** | 0.076 MT | 1.56% |
| **POL** | $h=1$ | 0.200 MT | 4.67% | 0.020 MT | 0.06% | **0.000 MT** | **0.00%** |
| | $h=3$ | 0.200 MT | 4.60% | 0.024 MT | 0.07% | **0.000 MT** | **0.00%** |
| **Mean (All Streams)** | $h=1$ | 1.297 MT | 5.85% | 0.132 MT | 0.53% | **0.075 MT** | **0.47%** |
| | $h=3$ | 1.274 MT | 5.95% | 0.204 MT | 1.00% | **0.154 MT** | **0.78%** |

Fig. 5. Demand Forecasting MAPE Comparison Across Evaluated Horizons ($h=1$ and $h=3$)  
*(Refer to figure artifact: `docs/research/manuscript_final/figures/fig5_forecasting_error.png`)*

---

## VII. Discussion

### A. Multi-Objective Dominance in Scenario F (Yard Capacity vs. Empty Travel)
A critical scientific finding emerges from Scenario F (Table III), where the MILP solver recorded a negative empty-km saving (-16.40%) relative to the greedy baseline. This outcome reveals a fundamental multi-objective tension in constrained rolling stock networks:
- **Demand and Yard Parameters:** Scenario F comprises 150 wagons, 30 demands, a total demand tonnage of $4,956.1\text{ t}$, and tightly constrained station yard track limits ($5 \le L_s \le 15$ wagon slots).
- **Greedy Heuristic Failure:** When local yard track capacities became saturated, the greedy heuristic halted inbound allocations, fulfilling only $4,222.2\text{ t}$ and leaving **$733.9\text{ t}$ of demand unfulfilled** (High: 254.5 t, Medium: 309.5 t, Low: 169.9 t; Critical: 0.0 t). Incurring $21,622.0\ \text{wagon-km}$ of empty movement ($21,622.0$ points) alongside $2,061,400.0$ points in unfulfilled demand penalties, the greedy total objective value was $\mathcal{Z}_{\text{Greedy}} = 2,083,022.0$ penalty points.
- **MILP Global Optimization:** In contrast, the MILP solver fulfilled $4,457.7\text{ t}$, leaving only **$498.4\text{ t}$ unfulfilled** (High: 198.2 t, Medium: 252.7 t, Low: 47.5 t; Critical: 0.0 t). The net recovery was **$+235.5\text{ t}$ of additional freight across demand priorities** (+56.3 t High, +56.8 t Medium, +122.4 t Low). To bypass saturated yards and access compatible wagons at distant terminals, the solver dispatched wagons across $25,167.0\ \text{wagon-km}$ ($+3,545.0\ \text{wagon-km}$ or $+16.40\%$ more empty repositioning). This incurred $25,167.0$ points in haulage distance, but reduced unfulfilled demand penalties to $1,543,900.0$ points (a savings of $517,500.0$ penalty points).
- **Objective Function Superiority:** Total penalized objective cost fell from $2,083,022.0$ to $1,569,067.0$ points—an overall **reduction of 513,955.0 points (24.67% improvement)**.
- **Weight Sensitivity Analysis:** We conducted a parameterized sensitivity analysis on Scenario F by scaling the penalty weights from $0.01\times$ to $10.0\times$ the baseline. When penalty weights are severely deflated ($0.01\times$, trade-off ratio $\rho \in [10, 100]$), empty repositioning drops to $12,464.0\text{ km}$, but unmet demand jumps to $890.9\text{ t}$. However, across the wide operational envelope from $0.5\times$ to $2.0\times$ baseline weights ($\rho \in [500, 20000]$), the MILP solution is invariant, stabilizing at exactly $25,167.0\text{ km}$ empty haulage, $4,457.7\text{ t}$ fulfilled, and $498.4\text{ t}$ unmet. This confirms that the observed recovery is robust and not an artifact of fine-tuned weighting.

### B. Econometric Stability: Holt-Winters ETS vs. SARIMAX Convergence
During empirical walk-forward evaluation, SARIMAX achieved lower overall mean MAPE (0.47% at $h=1$ and 0.78% at $h=3$) than Holt-Winters ETS (0.53% and 1.00%). However, two critical econometric nuances must be distinguished:
1. **The Mechanism of POL 0.00% Error:** In Table IV, SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL). Inspection of administrative open data reveals that monthly POL loading exhibits a constant, deterministic annual increment of exactly $+0.2\text{ MT}$ relative to the corresponding month of the prior financial year ($y_t = y_{t-12} + 0.2$). The $(1 - B)(1 - B^{12})$ differencing structure in SARIMAX reduces this series to a zero-variance constant, allowing perfect algebraic reconstruction. This 0.00% figure is a reporting artifact rather than an indicator of superior algorithmic predictive power. For stochastic commodities like Coal and Fertilizer, SARIMAX errors range from 0.35% to 1.56% MAPE.
2. **Convergence Warnings on Short Series:** Across the 110 total walk-forward fits attempted per model (60 fits at $h=1$, 50 fits at $h=3$), SARIMAX triggered 248 total warning events in `statsmodels` (135 at $h=1$, 113 at $h=3$). These comprised 110 `UserWarning` events (triggered on 100% of folds due to insufficient sample size for seasonal parameter estimation), 18 `ConvergenceWarning: Maximum Likelihood optimization failed to converge` events (10 at $h=1$, 8 at $h=3$), and 10 `RuntimeWarning` division-by-zero events. All warned forecasts were retained in the reported benchmark metrics, as the solver returned parameter estimates from the final iteration. In contrast, Holt-Winters Exponential Smoothing (ETS) with damped trend converged reliably across 100% of folds (110 successful fits, zero optimization warnings), confirming ETS as the structurally robust recommendation for operational deployment on short macroeconomic time-series.

### C. Low Computational Latency on Evaluated Subgraph
Our experimental results demonstrate low computational latency on the evaluated 23-node graph:
- **Dijkstra Mean Latency:** $82.1\ \mu\text{s}$ ($P_{95} = 142.0\ \mu\text{s}$).
- **Yen’s $K$-SP ($K=3$) Latency:** $286.0\ \mu\text{s}$ ($P_{95} = 495.0\ \mu\text{s}$).
- **Digital Twin Kinematic Progression:** $26.6\ \mu\text{s}$ ($P_{95} = 30.7\ \mu\text{s}$).

These microsecond timings confirm that on static network topologies of this scale, graph traversal adds negligible overhead to computerized decision support. However, operational rail networks require integrating dynamic signaling constraints, block interlocking, and headway separation, which will increase computational complexity in production dispatching environments.

---

## VIII. Threats to Validity and Operational Boundaries

To maintain scientific integrity, the findings must be interpreted within their explicit experimental boundaries:
1. **Graph Abstraction and Distance Provenance:** The 23-hub, 33-corridor network is a simplified topological abstraction of the Indian Railways broad-gauge network. Track distances reflect OpenStreetMap rail alignments between major yard centroids rather than physical track chainage markers. Ruling gradients, track cant, permissible axle loadings (e.g., 22.82 t vs. 25 t axle load), and electric traction territory boundaries were omitted.
2. **Kinematic vs. Operational Dispatching:** The uniform freight speed $v_{\text{avg}} = 25\ \text{km/h}$ represents an assumed simulation parameter. It abstracts train acceleration, braking curves, locomotive tractive effort, precedence overtakes by passenger trains, and crew duty limits. Agreement between production and reference Dijkstra verifies software implementation correctness, not physical operational feasibility.
3. **Static Fleet Allocation Scope:** The OR-Tools SCIP MILP formulation models a single-period static snapshot. While commodity compatibility and yard buffer limits are enforced, dynamic train assembly (rake formation), locomotive power balancing, intermediate marshalling yard dwell times, and destination arrival yard capacity are not represented. The six scenarios evaluate fleet sizes up to 500 wagons and 100 orders, demonstrating combinatorial tractability within 3.2 seconds, but require scaling tests for division-wide deployments exceeding 10,000 wagons.
4. **Time-Series Horizon and Commodity Scope:** Empirical forecasting backtesting was conducted on 36 monthly observations (April 2021 to March 2024) across five national commodity categories. While sufficient for proof-of-concept rolling-origin backtesting, 36 points represent a limited econometric sample that triggers statistical warnings in SARIMAX. National aggregates also smooth out division-level volatility.

---

## IX. Conclusion and Future Work

This paper presented an empirical, multi-criteria algorithmic evaluation of freight corridor routing, weather disruption mitigation, rolling stock allocation, and commodity demand forecasting on a representative 23-node broad-gauge Indian Railways subgraph. Answering our four research questions:
- **RQ1 (Environmental Routing):** Uniform weather alerts preserve route sequence invariance while inflating transit durations (+25.0% and +50.0%); localized obstruction on the Mumbai–Surat link triggers an analytical cost-equality threshold at multiplier $m^* \approx 2.578$, with dynamic detour via Central Railway (+415 km, +28.35%) verified under severe disruption testing ($m=10.0$).
- **RQ2 (Alternative Paths):** Yen’s $K$-shortest paths achieves $286.0\ \mu\text{s}$ mean latency and 99.6% alternative corridor coverage across 506 pairs, with mean detour ratios of 1.7656 ($K=2$) and 2.1684 ($K=3$).
- **RQ3 (Fleet Allocation):** OR-Tools SCIP MILP proves globally optimal across six benchmark scenarios. Under tight yard limits (Scenario F), the solver deliberately incurs +16.40% more empty repositioning to recover 235.5 additional tonnes of freight across demand priorities, achieving a 24.67% reduction in penalized operational cost.
- **RQ4 (Forecasting Stability):** While SARIMAX achieves lower numerical MAPE (0.47% at $h=1$), it triggers 248 total warning events across 110 walk-forward fits. Holt-Winters ETS achieves zero warnings with 100% convergence reliability, establishing it as the robust operational standard for short macroeconomic freight series.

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
[8] R. J. Hyndman and G. Athanasopoulos, *Forecasting: Principles and Practice*, 2nd ed. Melbourne, Australia: OTexts, 2018.  
[9] G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, *Time Series Analysis: Forecasting and Control*, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015.  
[10] Ministry of Railways, Government of India, *Indian Railways Year Book 2022–23*. New Delhi: Railway Board, 2023.  
[11] M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” *IEEE Pervasive Computing*, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008.  
[12] A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” *Operations Research*, vol. 50, no. 5, pp. 851–861, Oct. 2002.  
[13] C. A. Floudas, *Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications*. New York: Oxford University Press, 1995.  
[14] Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: 9ef84268-c918-47f6-95ff-f2dbe0ae2145, 2024. [Online]. Available: https://data.gov.in  
[15] I. A. Hansen and J. Pachl, Eds., *Railway Timetable & Traffic: Analysis, Modelling, Simulation*. Hamburg, Germany: Eurailpress, 2008.  
[16] J. Pachl, *Railway Operation and Control*, 4th ed. Mountlake Terrace, WA: VTD Rail Publishing, 2018.  
