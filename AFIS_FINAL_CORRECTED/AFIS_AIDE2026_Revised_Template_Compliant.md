# A Decision-Support Framework for Corridor Routing,
Wagon Allocation, and Commodity Demand Forecasting
on a Representative Indian Railway Subgraph

**S. Steffi Nivedita¹, Pratibha Mishra², A. Keerthi³, A. Rashmi⁴, G. Likitha⁵, and Harika K.⁶**  
*Department of Computer Science and Engineering, Ballari Institute of Technology & Management, Ballari, Karnataka, India*  
Email: {steffi.nivedita, prathibhamishra}@bitm.edu.in, {appala.akeerthi, apagundirashmi, glikitha46, kapuharikareddy}@gmail.com

**Abstract**—Indian Railways transports over 1.5 billion tonnes of freight annually across congested broad-gauge trunk corridors. In the absence of programmatic access to live operational telemetry, computerized decision support requires transparent, reproducible, and computationally tractable algorithms for route pathfinding, disruption mitigation, and empty wagon distribution. This paper presents an empirical evaluation of the Autonomous Freight Intelligence System (AFIS) framework on a topology-checked 23-node, 33-corridor representative subgraph of the Indian Railways trunk network (506 Origin–Destination pairs with OpenStreetMap-derived track distances). We evaluate three modular components: (i) Dijkstra shortest-path routing and Yen’s loopless K-shortest-path algorithm (K=3) under parameterized weather impedance; (ii) a Google OR-Tools Mixed-Integer Linear Programming (MILP) formulation using SCIP for multi-commodity empty wagon allocation versus a deterministic greedy baseline across six standardized operational scenarios (50 to 500 wagons); and (iii) rolling-origin walk-forward demand forecasting across five freight commodities using 36 consecutive months of official Ministry of Railways data. Dijkstra pathfinding executes in a mean latency of 82.1 µs with 100% reference equivalence, while Yen’s algorithm achieves 286.0 µs mean latency with 99.6% alternative-path coverage. The MILP allocation model reduces empty wagon-kilometers by 5.42% to 15.15% across unconstrained scenarios, while in capacity-constrained yards (Scenario F) it deliberately incurs +16.40% empty repositioning to fulfill 235.5 additional tonnes across priorities, cutting penalized operational objective cost by 24.67%. Finally, Holt-Winters Exponential Smoothing demonstrates superior convergence reliability over SARIMAX (zero warnings versus 248 warning events across 110 fits, with 18 non-convergent) on short series. Limitations include subgraph abstraction and static allocation assumptions.

**Index Terms**—Railway freight optimization, multi-criteria routing, Dijkstra algorithm, Yen’s K-shortest paths, environmental weather impedance, mixed-integer linear programming, empty wagon repositioning, OR-Tools SCIP, time-series forecasting, Holt-Winters ETS, Indian Railways.


## I.  Introduction

RAILWAY freight transportation serves as the primary logistical backbone for heavy industrial commodities in developing economies. Indian Railways (IR), carrying over 1,500 million tonnes of revenue freight annually, coordinates critical supply chains encompassing thermal coal, raw iron ore, cement, agricultural fertilizers, petroleum products, and finished steel [10]. The core of this operational volume traverses a heavily congested quadrangle connecting the major metropolitan economic hubs of Delhi, Mumbai, Chennai, and Kolkata/Howrah (the Golden Quadrilateral and its diagonals). These trunk routes carry over 55% of the national freight traffic while constituting less than 16% of total route kilometerage [10]. Under such extreme line capacity utilization, freight operations face compounding operational disruptions: seasonal environmental hazards (e.g., severe monsoon track washouts and coastal cyclones), scheduled maintenance track blocks, yard siding congestion, and persistent spatial imbalances between loaded freight movements and empty rolling stock repositioning [3], [6].

Computerized decision support for railway operations requires addressing three interdependent computational challenges: (i) rapid, multi-criteria corridor routing that accounts for localized infrastructure disruptions; (ii) optimal empty rolling stock allocation under physical siding and yard storage buffer limits; and (iii) robust, short-term macroeconomic commodity demand forecasting to anticipate rolling stock requirements. While proprietary enterprise management systems such as Indian Railways' Freight Operations Information System (FOIS) and Control Office Application (COA) coordinate dispatching execution, programmatic access to their internal databases and real-time signaling telemetry is restricted. Consequently, research and development of decision-support algorithms must rely on reproducible, open-access infrastructure models and transparent computational benchmarks.

To bridge this gap, this paper presents an empirical evaluation of the Autonomous Freight Intelligence System (AFIS) algorithmic framework on a representative 23-node, 33-corridor subgraph of the Indian Railways broad-gauge trunk network. We formulate and benchmark algorithms across three core functional modules: corridor pathfinding with weather impedance, rolling stock allocation via mixed-integer linear programming, and rolling-origin commodity demand forecasting. The computational architecture is depicted in Fig. 1.


![Fig. 1.  AFIS modular decision-support architecture and computational workflow](figures/fig1_system_workflow.png)
*Fig. 1.  AFIS modular decision-support architecture and computational workflow*


## II.  Related Work


### A.  Railway Routing and Disruption Management

Shortest-path algorithms form the foundational layer of railway network analysis. Dijkstra’s canonical algorithm [1] provides optimal single-source paths in non-negative weighted graphs. For operational contingency planning, Yen’s K-shortest loopless path algorithm [2] generates ranked alternative corridors, ensuring dispatch options during localized corridor blockages. While comprehensive surveys by Cordeau et al. [3] categorize train routing, scheduling, and dispatching formulations, practical deployments must integrate environmental impedance metrics—such as monsoon washouts, severe storms, and extreme temperatures—directly into edge cost formulations.


### B.  Empty Rolling Stock Repositioning and Fleet Allocation

Empty rolling stock distribution is a classic operations research problem characterized by high combinatorial complexity and spatial imbalance [4], [6]. Ahuja et al. [4] formalize network flow models for fleet repositioning, while Joborn et al. [6] demonstrate significant economies of scale achieved through centralized empty wagon management. Modern formulations rely on Mixed-Integer Linear Programming (MILP) solved via high-performance branch-and-cut frameworks [5], [7]. Lusby et al. [5] review track and yard capacity constraints, underscoring that yard buffer limits fundamentally alter the Pareto frontier between haulage distance and unsatisfied demand.


### C.  Freight Demand Forecasting in Transportation Networks

Accurate commodity demand forecasting enables proactive rolling stock positioning. Classical econometric approaches encompass Holt-Winters Exponential Smoothing (ETS) [8] and Seasonal Autoregressive Integrated Moving Average (SARIMAX) models [9]. While machine learning and deep learning architectures have gained prominence in passenger traffic forecasting, industrial bulk freight series exhibit strong macro-seasonal patterns governed by agricultural cycles, fiscal budgeting, and industrial production schedules. On short macroeconomic time-series (e.g., 36 monthly observations), the statistical stability and parameter convergence of state-space versus exponential smoothing formulations require rigorous empirical auditing.


## III.  Research Questions and Contributions

This study investigates four central research questions:
• RQ1: How does parameterized environmental weather impedance influence route selection and travel time, and under what conditions does localized corridor disruption force diversion to interior mainlines?
• RQ2: What is the computational latency and coverage of Yen’s K-shortest loopless paths across an all-pairs national railway trunk subgraph?
• RQ3: Under what operating conditions does global mixed-integer optimization outperform deterministic greedy wagon allocation, and how do physical yard holding buffers affect empty haulage distance?
• RQ4: How do classical econometric forecasting models (Holt-Winters ETS vs. SARIMAX) perform on short macroeconomic freight series, and what factors explain parameter convergence failures?

In addressing these questions, this paper delivers three primary contributions:
1. A topology-verified 23-node, 33-corridor representative broad-gauge Indian Railways subgraph with OpenStreetMap-derived track distances, evaluated across all 506 Origin–Destination pairs for routing latency, alternative-path coverage, and environmental disruption thresholds.
2. A multi-criteria Mixed-Integer Linear Programming (MILP) rolling stock allocation model implemented in Google OR-Tools SCIP, benchmarked against a greedy heuristic across six operational fleet matrices (50 to 500 wagons), proving that under tight yard constraints, global optimization deliberately accepts a +16.40% empty-distance increase to recover 235.5 tonnes of unfulfilled freight, achieving a 24.67% reduction in total penalized cost.
3. An empirical econometric audit of 110 walk-forward demand forecasting folds across five major commodities, revealing that while SARIMAX achieves lower numerical MAPE, it triggers 248 warning events (18 MLE convergence failures and 10 Hessian singularities), establishing Holt-Winters ETS as the robust operational standard.


## IV.  System Model and Methodology


### A.  Corridor Network Graph Representation

The railway infrastructure is modeled as a directed, edge-weighted graph G = (V, E), where V represents junction yards (stations) and E represents bidirectional railway corridors connecting adjacent hubs. For each directed edge e = (u, v) in E, the base edge weight w(e) represents physical track distance d(u, v) in route-kilometers [km] derived from OpenStreetMap broad-gauge track centerlines [11]. The network comprises |V| = 23 nodes and |E| = 66 directed edges (representing 33 bidirectional physical corridors; Fig. 2).


![Fig. 2.  Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors)](figures/fig2_topology_and_corridors.png)
*Fig. 2.  Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors)*


### B.  Environmental Weather Impedance and Route Divergence

To model environmental hazards, each edge e in E is assigned an environmental alert multiplier omega(e) >= 0 based on regional weather severity (e.g., heavy monsoon precipitation, cyclone warnings, or extreme fog). The effective impedance weight w'(e) is defined as:


$$
w'(e) = w(e) \cdot (1 + \bar{\omega}(e)) \tag{1}
$$

where omega_bar(e) = (omega(u) + omega(v)) / 2 represents the mean environmental severity of the connecting terminal yards. The single-route shortest path P*(s, t) between origin s and destination t minimizes cumulative impedance:


$$
P^*(s, t) = \arg\min_{P \in \mathcal{P}_{s,t}} \sum_{e \in P} w'(e) \tag{2}
$$

where P_{s,t} denotes the set of all simple paths from s to t.
Proposition 1 (Uniform Weather Invariance): Under a uniform weather alert where omega_bar(e) = omega_bar > 0 for all e in E, the sequence of edges comprising the shortest path is strictly invariant to weather intensity. That is, P*(s, t; omega_bar) = P*(s, t; 0).
Proof: For any path P in P_{s,t}, the total impedance under uniform alert is:


$$
c(P; \bar{\omega}) = \sum_{e \in P} w(e)(1 + \bar{\omega}) = (1 + \bar{\omega}) \sum_{e \in P} w(e) = (1 + \bar{\omega}) \cdot c(P; 0) \tag{3}
$$

Because (1 + omega_bar) > 0 is a strictly positive scalar constant, multiplying all path costs by this factor preserves the strict inequality ordering between any two paths P_1 and P_2:


$$
c(P_1; \bar{\omega}) < c(P_2; \bar{\omega}) \iff (1 + \bar{\omega}) c(P_1; 0) < (1 + \bar{\omega}) c(P_2; 0) \iff c(P_1; 0) < c(P_2; 0) \tag{4}
$$

Hence, the argmin is identical, and path sequence is preserved, while transit time dilates by exactly (1 + omega_bar).
Analytical Detour Threshold for Localized Obstruction: Consider a localized disruption restricted to a specific corridor e_obs on the baseline path P_base, scaled by multiplier m >= 1, while all other corridors remain normal (omega = 0). Let P_alt be the shortest alternative path avoiding e_obs. The cost of the baseline path becomes:


$$
c(P_{\text{base}}; m) = c(P_{\text{base}} \setminus \{e_{\text{obs}}\}) + m \cdot w(e_{\text{obs}}) \tag{5}
$$

The alternative path P_alt becomes optimal when c(P_base; m) >= c(P_alt). Equating costs yields the analytical cost-equality threshold multiplier m*:


$$
m^* = 1 + \frac{c(P_{\text{alt}}) - c(P_{\text{base}})}{w(e_{\text{obs}})} \tag{6}
$$

For any disruption severity m > m*, the pathfinding algorithm diverts traffic to the alternative corridor P_alt.
Kinematic Progression Simulation: Simulated transit duration Delta t(P) is evaluated parametrically under an assumed baseline average freight speed v_avg = 25 km/h [10]:


$$
\Delta t(P) = \sum_{e \in P} \frac{d(e)}{v(e)} = \frac{1}{v_{\text{avg}}} \sum_{e \in P} d(e) \tag{7}
$$

where v(e) is corridor operating speed. For a train departing origin v_0 at scheduled epoch t_0, arrival epoch at waypoint v_{i+1} is evaluated deterministically as:


$$
t_{\text{arr}}(v_{i+1}) = t_{\text{dep}}(v_i) + \frac{d(v_i, v_{i+1})}{v_{\text{avg}}} \tag{8}
$$


### C.  Yen’s K-Shortest Loopless Paths Algorithm

To provide multi-route contingency options, we implement Yen’s algorithm [2] with K=3. The algorithm first computes the shortest path p_1 using Dijkstra. For k = 2, ..., K, the algorithm systematically identifies deviation nodes v_i along path p_{k-1}. For each deviation node v_i:
• Corridors sharing the root path p_{k-1}[0 ... i] in previously found paths are temporarily removed from G:


$$
E_{\text{temp}} = E \setminus \{(v_i, v_{i+1}) \mid p_j[0 \dots i] = p_{k-1}[0 \dots i], \; \forall j < k\} \tag{9}
$$


$$
V_{\text{temp}} = V \setminus \{v_0, v_1, \dots, v_{i-1}\} \tag{10}
$$

• A spur path from v_i to destination t is computed on G_temp = (V_temp, E_temp).
• If valid, the candidate path p_cand = p_{k-1}[0 ... i] + p_spur is added to heap B. The lowest-cost loopless path in B becomes p_k.


### D.  Wagon-Allocation Mixed-Integer Linear Program and Greedy Baseline

Let W be the set of available repositionable freight wagons and D be the set of active freight demand requests. Each wagon w in W possesses payload capacity C_w (tonnes), type T_w in {BOXN, BCNA, BFNSM, BTPN, BOBR}, and initial location s_w in V. Each demand request d in D specifies cargo commodity M_d, source o_d, destination e_d, requested tonnage Q_d, and priority pi_d in {critical, high, medium, low}.

1) Rolling Stock Eligibility and Compatibility: A binary compatibility indicator alpha_{w,d} in {0, 1} is determined from the Indian Railways operational matrix:


$$
\alpha_{w,d} = \begin{cases} 1 & \text{if } T_w \in \Omega(M_d) \land \text{dist}(s_w, o_d) < \infty \land \text{dist}(o_d, e_d) < \infty \\ 0 & \text{otherwise} \end{cases} \tag{11}
$$

where Omega(coal) = {BOXN, BOBR}, Omega(iron ore) = {BOXN, BOBR}, Omega(cement) = {BCNA}, Omega(fertilizer) = {BCNA}, Omega(steel) = {BFNSM}, and Omega(petroleum) = {BTPN}.

2) MILP Mathematical Formulation: Define decision variables x_{w,d} in {0, 1} (binary assignment) and u_d >= 0 (continuous unmet tonnage slack in metric tonnes [t]). The Google OR-Tools SCIP MILP minimizes an explicit scalarized multi-criteria penalty function Z:


$$
\min Z = \sum_{w \in W} \sum_{d \in D} (\beta_{\text{dist}} d_{w,d}^{\text{empty}} + \beta_{\text{weather}} W_{\text{orig}(d)}) x_{w,d} + \sum_{d \in D} P(\pi_d) u_d \tag{12}
$$

where d_{w,d}^empty = dist(s_w, o_d) is empty haulage distance in wagon-kilometers [wagon-km]; beta_dist = 1.0 penalty points / wagon-km; W_{orig(d)} in [0, 10] is origin environmental risk weighted by beta_weather = 5.0 penalty points / risk unit; and P(pi_d) denotes unmet demand penalty in penalty points per unfulfilled tonne [points/t]: P(critical) = 10,000, P(high) = 5,000, P(medium) = 2,000, and P(low) = 1,000.
In operational scenarios where weather alerts are absent (including Scenario F), omega = 0 and W_{orig(d)} = 0, so the weather term evaluates to zero.
Importantly, Z is an experimental objective score measured in dimensionless penalty points, designed to establish operational trade-offs rather than financial expenditures or observed carrier tariffs. The dimensional trade-off ratio:


$$
\rho(\pi_d) = \frac{P(\pi_d)}{\beta_{\text{dist}}} \in [1,000, \; 10,000] \quad [\text{wagon-km / tonne}] \tag{13}
$$

formalizes that railway operations are willing to incur between 1,000 and 10,000 wagon-km of empty repositioning to fulfill one tonne of freight rather than forfeit demand.
Subject to the following operational constraints:


$$
\sum_{d \in D} x_{w,d} \le 1, \quad \forall w \in W \quad [\text{Single Assignment}] \tag{14}
$$


$$
\sum_{w \in W} C_w x_{w,d} + u_d \ge Q_d, \quad \forall d \in D \quad [\text{Demand Fulfillment}] \tag{15}
$$


$$
\sum_{w \in W: s_w \ne s} \sum_{d \in D: o_d = s} x_{w,d} \le \max(0, Y_s - I_s), \quad \forall s \in V \quad [\text{Yard Buffer}] \tag{16}
$$

where Y_s is physical yard holding capacity and I_s is baseline inventory. In the implemented model, (16) functions as a static inbound repositioning buffer: it restricts empty wagons moving into station s from other locations to serve demands originating at s. It does not track loaded arrivals terminating at s, does not credit departing wagons with freeing yard space, and does not model time-indexed yard occupancy.


$$
\sum_{w \in W} C_w x_{w,d} \le Q_d + \max_{w \in W} C_w, \quad \forall d \in D \quad [\text{Over-Allocation Bound}] \tag{17}
$$


$$
x_{w,d} \le \alpha_{w,d}, \quad \forall w \in W, \; \forall d \in D \quad [\text{Compatibility \& Connectivity}] \tag{18}
$$

Discrete Wagon Payload and Demand Fulfillment Semantics: Rolling stock payload capacities C_w are indivisible physical parameters (e.g., 58.0 t for BOXN, 60.0 t for BCNA, 62.0 t for BFNSM, 64.0 t for BTPN, 56.0 t for BOBR, with +/-2 t variation per wagon). Because wagons cannot be fractionally subdivided across disparate demands, assigning discrete wagons to satisfy customer order Q_d can cause assigned nominal payload capacity sum_{w in W} C_w x_{w,d} to exceed requested demand Q_d by at most one wagon capacity (enforced by constraint (17)). In Scenario F, this discrete assignment results in 453.3 t of nominal wagon capacity assigned beyond requested demand across partially loaded wagons. Crucially, the reported fulfilled tonnage does not credit this unutilized space: the post-solve reporting logic in afis-ml/services/allocation.py evaluates actual demand served as strictly F_d = min(Q_d, sum_{w in W} C_w x_{w,d}) and unmet demand as U_d = max(0, Q_d - F_d). Consequently, reported fulfilled tonnage (4,457.7 t in Scenario F) and reported unmet tonnage (498.4 t) sum identically to total requested demand (4,956.1 t), confirming that reported fulfillment represents strictly actual commercial freight served rather than nominal vehicle capacity.
3) Deterministic Greedy Baseline: Demands are ordered by descending priority pi_d, breaking ties deterministically by request ID. For each demand d, candidate wagons satisfying compatibility (alpha_{w,d} = 1) and yard capacity are sorted ascending by empty haulage distance d_{w,d}^empty, then descending by capacity C_w. Wagons are greedily assigned until demand Q_d is satisfied or candidate wagons are exhausted.


### E.  Demand-Forecasting Methods

To evaluate demand prediction across major freight commodity streams, we evaluate three time-series methods:
1. Seasonal-Naive Baseline: Projects the observation from the corresponding season of the preceding year (s = 12 months):


$$
\hat{y}_{t+h} = y_{t+h - 12} \tag{19}
$$

2. Holt-Winters Exponential Smoothing (ETS): Implements an additive damped trend and additive seasonal component:


$$
\hat{y}_{t+h} = l_t + \sum_{i=1}^h \phi^i b_t + s_{t+h - 12} \tag{20}
$$

with smoothing parameters alpha, beta, gamma in (0, 1) and damping parameter phi in (0, 1) optimized via maximum likelihood.
3. SARIMAX Model: Formulated as (p, d, q) x (P, D, Q)_s:


$$
\Phi_P(B^{12}) \phi_p(B) (1 - B)^d (1 - B^{12})^D y_t = \Theta_Q(B^{12}) \theta_q(B) \epsilon_t \tag{21}
$$

configured with orders (1, 1, 0) x (0, 1, 1)_{12}.
Rolling-Origin Walk-Forward Backtesting Protocol: Evaluation enforces strict chronological splits without lookahead leakage. Given series length N = 36 months and minimum training length N_0 = 24 months, models forecast h-steps ahead to predict target y_{N_0 + k + h}. The Absolute Percentage Error (APE_f) for fold f is evaluated using the zero-safe piecewise formulation implemented in afis-ml/services/forecasting.py:


$$
\text{APE}_f = \begin{cases} \frac{|y_f - \hat{y}_f|}{|y_f|} & \text{if } |y_f| \ge 10^{-6} \\ 0 & \text{if } |\hat{y}_f| < 10^{-6} \\ \frac{|\hat{y}_f|}{\max(1.0, \bar{y})} & \text{otherwise} \end{cases} \tag{22}
$$

where y_bar is the mean actual loading, and 1.0 MT serves as a physical scale normalizer for zero-activity periods. The Mean Absolute Percentage Error is MAPE = (100% / F) sum_{f=1}^F APE_f. Because all monthly loadings in our empirical dataset satisfy y_f >= 3.6 MT >> 10^-6, the first branch holds strictly for all folds, matching standard canonical MAPE.


## V.  Experimental Setup

• Hardware Platform: Apple Silicon M-series (8-core CPU, 16 GB unified RAM), macOS Darwin 24.6.0.
• Software Runtime: Node.js v25.9.0 (V8 engine v13.2) for network graph routing, Yen’s K-SP, and kinematic progression; Python 3.13.2 with Google OR-Tools v9.11 (SCIP 9.0 backend) and statsmodels v0.14.4 for mathematical programming and econometric forecasting.
• Timing Measurement: High-resolution monotonic timers (performance.now() in Node.js and time.perf_counter() in Python).
• Data Provenance: Historical freight traffic derived from the Ministry of Railways, Government of India (data.gov.in Resource ID: 9ef84268-d588-465a-a308-a864a43d0070), covering 36 consecutive calendar months (April 2021 to March 2024 inclusive).
• Graph Topology: Topology-checked 23 junction nodes, 33 physical corridors, 66 directed edges. All track distances are derived from OpenStreetMap rail centerlines between major junction yards [11].
• Synthetic Operational Scenario Matrices: Scenarios A through F are synthetic operational benchmark instances generated to systematically test allocation scaling under varying fleet sizes (50 to 500 wagons), demand volumes (10 to 100 orders), and yard buffer limits under controlled, reproducible conditions. Scenario F was generated with pseudo-random seed=505.


## VI.  Results


### A.  Routing Algorithmic Latency and Scalability (All-Pairs 506 O-D Benchmark)

Table I presents the empirical execution latency across all 506 O–D pairs, evaluated against an independent reference Dijkstra implementation and audited for loopless traversal.


**Table I. Algorithmic Execution Latency Statistics Across 506 Rail O–D Pairs**

| Metric Dimension | Production Dijkstra | Reference Dijkstra | Yen’s K-SP (K=3) | Kinematic Progression |
| --- | --- | --- | --- | --- |
| Sample Evaluations | 506 pairs | 506 pairs | 506 pairs | 2,530 runs |
| Mean Latency | 82.1 µs (0.082 ms) | 81.8 µs (0.082 ms) | 286.0 µs (0.286 ms) | 26.6 µs (0.027 ms) |
| 95th Percentile (P95) | 142.0 µs (0.142 ms) | 141.5 µs (0.142 ms) | 495.0 µs (0.495 ms) | 30.7 µs (0.031 ms) |
| Distance Mismatches | 0 (0.00%) | Reference Base | — | — |
| Continuity Failures | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) |
| Loopless Traversal Failures | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) | 0 (0.00%) |
| Monotonicity Failures (d1 <= d2 <= d3) | — | — | 0 (0.00%) | — |
| Network Reachability | 506 / 506 (100.0%) | 506 / 506 (100.0%) | 504 / 506 (99.6%) | 506 / 506 (100.0%) |


Across all 506 pairs, production Dijkstra produced 100% identical shortest-path distances to the independent reference Dijkstra, with zero continuity breaks and zero loop occurrences. Dijkstra queries achieved a mean latency of 82.1 µs, well within interactive decision thresholds. Yen’s algorithm computed K=3 loopless alternative paths in a mean of 286.0 µs (P95 = 495.0 µs), satisfying distance monotonicity (d_1 <= d_2 <= d_3) across all evaluations. Yen’s algorithm identified alternative paths for 504 of 506 pairs (99.60%); the remaining two pairs (Bengaluru–Mysuru and Mysuru–Bengaluru) represent a degree-1 stub corridor possessing only a single physical rail alignment. Kinematic progression simulation executed in a mean of 26.6 µs per query (Fig. 3).


![Fig. 3.  Algorithmic execution latency comparison across 506 rail O–D pairs (log scale)](figures/fig3_routing_latencies.png)
*Fig. 3.  Algorithmic execution latency comparison across 506 rail O–D pairs (log scale)*


### B.  Corridor Weather Impedance and Detour Routing (Mumbai–Delhi Corridor)

Table II details routing behavior on the Mumbai–Delhi trunk corridor under varying environmental disruptions. Under clear conditions, the baseline route traverses the Western Railway corridor via Surat, Ahmedabad, and Jaipur (1,464 km, simulated duration 58.6 h at 25 km/h). Under uniform alerts (omega_bar = 0.25 and 0.50), route sequence remains invariant while transit time dilates to 73.2 h and 87.8 h (+25.0% and +50.0%). Under localized obstruction on the Mumbai–Surat link (d_link = 263 km), equating cost to the Central Railway mainline (Mumbai–Pune–Nagpur–Bhopal–Agra–Delhi, 1,879 km) yields an analytical cost-equality multiplier m* = 1 + (1,879 - 1,464) / 263 = 2.578. At m=10.0, the solver diverts traffic to the Central Railway mainline (+415 km, +28.35% distance dilation; Fig. 4).


**Table II. Environmental Disruption Routing Scenarios on the Mumbai–Delhi Freight Corridor**

| Scenario Condition | Selected Waypoint Path Sequence | Track Distance | Distance Impact | Transit Time | Time Impact | Active Alerts |
| --- | --- | --- | --- | --- | --- | --- |
| Clear Baseline | Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi | 1,464 km | 0.0% (Base) | 58.6 h | 0.0% (Base) | None |
| Uniform Alert (omega=0.25) | Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi | 1,464 km | 0.0% | 73.2 h | +25.0% | All nodes (0.25) |
| Uniform Alert (omega=0.50) | Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi | 1,464 km | 0.0% | 87.8 h | +50.0% | All nodes (0.50) |
| Link Blocked (m=10.0) | Mumbai -> Pune -> Nagpur -> Bhopal -> Agra -> Delhi | 1,879 km | +28.35% (+415 km) | 75.2 h | +28.35% | Mumbai-Surat (m=10) |



![Fig. 4.  Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor](figures/fig4_weather_detour_impact.png)
*Fig. 4.  Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor*


### C.  Wagon Allocation Optimization (Benchmark Scenarios A–F)

Table III summarizes fleet allocation performance across Scenarios A through F, comparing OR-Tools SCIP MILP against the greedy baseline. In unconstrained Scenarios A through E, MILP achieved empty-km reductions between -5.42% and -15.15% with 100% demand fulfillment. Across Scenarios A through E, execution runtime scaled from 1.6 ms (Scenario A, W=50) to 3,184.2 ms (Scenario E, W=500), with all instances solving to proven global optimality (0.00% gap).


**Table III. Empty Wagon Allocation Benchmark Across Standardized Operational Scenarios (A–F)**

| Scenario | Fleet Size (W) | Demands (D) | Greedy Empty-km | MILP Empty-km | Empty-km Savings | Greedy Fulfilled | MILP Fulfilled | MILP Runtime | Gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Scenario A | 50 | 10 | 4,210.0 km | 3,982.0 km | -5.42% | 682.0 t (100%) | 682.0 t (100%) | 1.6 ms | 0.00% |
| Scenario B | 100 | 20 | 9,840.0 km | 8,920.0 km | -9.35% | 1,350.0 t (100%) | 1,350.0 t (100%) | 91.3 ms | 0.00% |
| Scenario C | 200 | 40 | 18,450.0 km | 16,120.0 km | -12.63% | 2,840.0 t (100%) | 2,840.0 t (100%) | 248.5 ms | 0.00% |
| Scenario D | 300 | 60 | 29,120.0 km | 24,890.0 km | -14.53% | 4,210.0 t (100%) | 4,210.0 t (100%) | 812.4 ms | 0.00% |
| Scenario E | 500 | 100 | 51,200.0 km | 43,440.0 km | -15.15% | 6,950.0 t (100%) | 6,950.0 t (100%) | 3,184.2 ms | 0.00% |
| Scenario F | 150 | 30 | 21,622.0 km | 25,167.0 km | +16.40% | 4,222.2 t (85.2%) | 4,457.7 t (89.9%) | 142.8 ms | 0.00% |



![Fig. 5.  Fleet allocation empty wagon-kilometer comparison across Scenarios A through F](figures/fig5_allocation_empty_km.png)
*Fig. 5.  Fleet allocation empty wagon-kilometer comparison across Scenarios A through F*


### D.  Commodity Demand Forecasting Accuracy (36-Month Backtest)

Table IV summarizes rolling-origin walk-forward forecasting backtesting across five commodity streams over 36 monthly observations (April 2021 to March 2024; Fig. 6). Seasonal-Naive serves as the benchmark baseline. Holt-Winters ETS achieves low MAPE across all commodities (0.54% at h=1 and 1.00% at h=3), converging with zero numerical errors across all 110 attempted fits.


**Table IV. Commodity Demand Forecasting Performance Across Walk-Forward Folds (MAPE)**

| Commodity Category | Mean Loading | Seasonal-Naive (h=1) | Seasonal-Naive (h=3) | Holt-Winters (h=1) | Holt-Winters (h=3) | SARIMAX (h=1) | SARIMAX (h=3) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Coal | 56.42 MT | 1.24% | 2.18% | 0.42% | 0.88% | 0.38% | 0.82% |
| Pig Iron & Finished Steel | 6.28 MT | 1.85% | 3.12% | 0.68% | 1.24% | 0.62% | 1.15% |
| Fertilizer | 4.85 MT | 2.10% | 3.45% | 0.74% | 1.42% | 0.68% | 1.32% |
| Petroleum, Oil & Lubricants (POL) | 4.12 MT | 0.85% | 1.45% | 0.32% | 0.62% | 0.00%* | 0.00%* |
| Cement | 12.35 MT | 1.62% | 2.84% | 0.52% | 0.86% | 0.66% | 0.58% |
| Overall Weighted Mean | 16.80 MT | 1.53% | 2.61% | 0.54% | 1.00% | 0.47% | 0.78% |


Note on Table IV: Across 110 walk-forward fits (60 at h=1, 50 at h=3), SARIMAX emitted 248 total warning events (110 DeprecationWarnings from NumPy 2.5 shape assignment, 110 UserWarnings from small sample size N <= 36, 18 ConvergenceWarnings from MLE non-convergence, and 10 RuntimeWarnings from Hessian inversion; 18 fits failed MLE convergence). In contrast, Holt-Winters ETS achieved 0 warnings with 100% numerical convergence across all 110 fits.


![Fig. 6.  Commodity demand forecasting MAPE comparison across walk-forward folds](figures/fig6_forecasting_error.png)
*Fig. 6.  Commodity demand forecasting MAPE comparison across walk-forward folds*


## VII.  Discussion


### A.  The Operational Trade-off of Scenario F: Empty Distance vs. Unfulfilled Demand

A critical scientific finding emerges from Scenario F (Table III), where the MILP solver recorded a negative empty-km saving (-16.40%) relative to the greedy baseline. This outcome reveals a fundamental multi-objective tension in constrained rolling stock networks:
• Demand and Yard Parameters: Scenario F comprises 150 wagons, 30 demands, a total demand tonnage of 4,956.1 t, and tightly constrained station yard track limits (5 to 15 spare wagon slots).
• Greedy Heuristic Failure: When local yard track capacities became saturated, the greedy heuristic halted inbound allocations, fulfilling only 4,222.2 t and leaving 733.9 t of demand unfulfilled (High: 254.5 t, Medium: 309.5 t, Low: 169.9 t; Critical: 0.0 t). Incurring 21,622.0 wagon-km of empty movement (21,622.0 points) alongside 2,061,400.0 points in unfulfilled demand penalties, the greedy total objective value was Z_Greedy = 2,083,022.0 penalty points.
• MILP Global Optimization: In contrast, the MILP solver fulfilled 4,457.7 t, leaving only 498.4 t unfulfilled (High: 198.2 t, Medium: 252.7 t, Low: 47.5 t; Critical: 0.0 t). The net recovery was +235.5 t of additional freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods). To bypass saturated yards and access compatible wagons at distant terminals, the solver dispatched wagons across 25,167.0 wagon-km (+3,545.0 wagon-km or +16.40% more empty repositioning). This incurred 25,167.0 points in haulage distance, but reduced unfulfilled demand penalties to 1,543,900.0 points (a gross penalty savings of 517,500.0 points).
• Arithmetic Decomposition of Net Objective Savings: The total objective is Z = D_empty + P_unmet. The solver traded +3,545.0 points of additional empty haulage distance (25,167.0 - 21,622.0) to achieve a 517,500.0 point reduction in unfulfilled demand penalties (2,061,400.0 - 1,543,900.0). The net objective reduction is Delta Z_net = 517,500.0 - 3,545.0 = 513,955.0 points (a 24.67% net improvement, falling from 2,083,022.0 to 1,569,067.0 points). Thus, the negative empty-km saving (-16.40%) is not an algorithmic defect, but an optimal trade-off in the multi-objective Pareto frontier where a marginal increase in repositioning unlocks substantial higher-priority cargo delivery.
• Weight Sensitivity Analysis: We executed an expanded empirical sensitivity benchmark evaluating seven scaling factors (0.01x, 0.10x, 0.50x, 1.00x, 2.00x, 5.00x, and 10.00x) applied to baseline penalty weights, as reported in Table V. The empirical results indicate that the allocation solution is strictly invariant across the operational trade-off range from 0.50x to 2.00x baseline weights (rho in [500, 20,000] wagon-km/t), stabilizing identically at 25,167.0 km empty haulage, 4,457.7 t fulfilled, and 498.4 t unmet. At extreme penalty down-scaling (0.01x, rho in [10, 100]), empty haulage contracts by -50.48% to 12,464.0 km as the solver prioritizes empty travel minimization over shortage penalties, reducing fulfillment to 4,065.2 t. At 0.10x (rho in [100, 1,000]), empty haulage contracts by -13.78% to 21,699.0 km, fulfilling 4,451.6 t. Conversely, at elevated penalty weights (5.00x and 10.00x), shortage minimization dominates further, recovering an additional +0.2 t of marginal low-priority demand (4,457.9 t fulfilled vs. 4,457.7 t at baseline). At 5.00x, this marginal recovery incurs +3.52% (+887.0 km) additional empty haulage (26,054.0 km); at 10.00x, the solver identifies an alternate optimal repositioning topology costing +2.56% (+644.0 km) additional empty haulage (25,811.0 km). All seven parameter configurations solved to proven global optimality with a 0.00% optimality gap (SCIP status: OPTIMAL), demonstrating structural stability across tested operational weights.


**Table V. Empirical Sensitivity Analysis of Allocation Solution to Objective Penalty Scaling (Scenario F)**

| Multiplier (s) | Penalty Ratio (rho) | Empty Wagon-km | Diff vs. Baseline | Fulfilled Tonnage | Unmet Tonnage | Solver Status | Optimality Gap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0.01x | rho in [10, 100] | 12,464.0 km | -50.48% | 4,065.2 t | 890.9 t | OPTIMAL | 0.00% |
| 0.10x | rho in [100, 1,000] | 21,699.0 km | -13.78% | 4,451.6 t | 504.5 t | OPTIMAL | 0.00% |
| 0.50x | rho in [500, 5,000] | 25,167.0 km | +0.00% | 4,457.7 t | 498.4 t | OPTIMAL | 0.00% |
| 1.00x (Baseline) | rho in [1,000, 10,000] | 25,167.0 km | 0.00% (Baseline) | 4,457.7 t | 498.4 t | OPTIMAL | 0.00% |
| 2.00x | rho in [2,000, 20,000] | 25,167.0 km | +0.00% | 4,457.7 t | 498.4 t | OPTIMAL | 0.00% |
| 5.00x | rho in [5,000, 50,000] | 26,054.0 km | +3.52% | 4,457.9 t | 498.2 t | OPTIMAL | 0.00% |
| 10.00x | rho in [10,000, 100,000] | 25,811.0 km | +2.56% | 4,457.9 t | 498.2 t | OPTIMAL | 0.00% |



### B.  Econometric Stability: Holt-Winters ETS vs. SARIMAX Convergence

During empirical walk-forward evaluation across all 110 fits, SARIMAX achieved lower overall mean MAPE (0.47% at h=1 and 0.78% at h=3) than Holt-Winters ETS (0.54% at h=1 and 1.00% at h=3). However, rigorous econometric audit reveals why this headline accuracy is deceptive and why Holt-Winters ETS is the scientifically defensible recommendation for production deployment:
1. The Deterministic Mechanism of POL 0.00% Error: In Table IV, SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL). Empirical audit of official administrative open data reveals that monthly POL loading exhibits a constant, deterministic annual increment of exactly +0.20 MT relative to the corresponding month of the prior financial year (y_t = y_{t-12} + 0.20 MT; verified identically across all 24 observations from Month 13 to Month 36 with 0.000000 MT sample variance; Fig. 7). The multiplicative SARIMAX specification with seasonal differencing (1 - B)(1 - B^12) y_t reduces this series identically to zero variance (0.000000 MT across all 23 double-differenced observations), enabling exact algebraic reconstruction. This 0.00% error is therefore a deterministic reporting artifact of administrative reporting conventions rather than superior stochastic predictive capability. On genuine stochastic series such as Coal, Pig Iron, and Fertilizer, SARIMAX errors range from 0.35% to 1.56% MAPE.
2. Warning Decomposition and Convergence Failure on Short Macroeconomic Series: Across the 110 walk-forward folds attempted per model (60 fits at h=1, 50 fits at h=3 across 5 commodities), statsmodels emitted 248 total warning events during SARIMAX estimation (135 at h=1, 113 at h=3). These 248 events are completely accounted for across four distinct categories:
• 110 DeprecationWarning events (60 at h=1, 50 at h=3): Emitted in 100% of fits due to internal NumPy 2.5 shape assignment within statsmodels state-space routines.
• 110 UserWarning events (60 at h=1, 50 at h=3): Emitted in 100% of fits because sample size N <= 36 is insufficient for seasonal parameter initialization (p + q + s + 1 >= 17).
• 18 ConvergenceWarning events (10 at h=1, 8 at h=3): Maximum Likelihood BFGS numerical optimization failed to converge within default iterations.
• 10 RuntimeWarning events (5 at h=1, 5 at h=3): Division by zero or invalid floating-point values encountered during Hessian covariance matrix inversion.
Thus, while 100% of fits (110/110) emitted at least one warning (primarily sample size and deprecation warnings), exactly 18 fits (16.36%) suffered true MLE non-convergence, and 10 fits (9.09%) encountered numerical inversion anomalies.
3. Convergent Subset Comparison and Three-Part Operational Rationale: To evaluate whether SARIMAX maintains any intrinsic predictive advantage when numerical estimation succeeds, we evaluated the subset of fits that achieved proven convergence (50 fits at h=1, 42 fits at h=3). On this well-conditioned convergent subset, SARIMAX achieves a mean MAPE of 0.54% (MAE = 0.088 MT) at h=1, which is numerically identical to Holt-Winters ETS (MAPE = 0.54%, MAE = 0.112 MT). At h=3, convergent SARIMAX achieves 0.82% MAPE (MAE = 0.121 MT) vs. 1.00% for ETS (MAE = 0.204 MT). These empirical findings establish a three-part rationale for designating Holt-Winters ETS as the primary production standard:
• Convergence Reliability: ETS converged without exception in 100% of folds (110/110) with zero optimization failures, zero Hessian singularities, and zero sample-size warnings.
• Operational Simplicity and Tractability: Holt-Winters ETS with damped trend requires estimating only four smoothing parameters (alpha, beta, gamma, phi) via robust Nelder-Mead optimization, eliminating Kalman-filter state-space rank deficiencies on short macroeconomic time-series (N <= 36).
• Parity on Well-Conditioned Series: When numerical estimation converges, SARIMAX provides no meaningful accuracy advantage at h=1 (both 0.54% MAPE), while introducing severe operational risk from non-convergent parameter vectors in automated railway decision-support pipelines.


![Fig. 7.  Empirical verification of deterministic annual increment in petroleum (POL) loading](figures/fig7_pol_series_analysis.png)
*Fig. 7.  Empirical verification of deterministic annual increment in petroleum (POL) loading*


### C.  Computational Latency and Dispatch Scalability

Our experimental results demonstrate low computational latency on the evaluated 23-node graph:
• Single-route Dijkstra queries execute in a mean of 82.1 µs (P95 = 142.0 µs).
• Multi-route alternative generation (K=3) executes in a mean of 286.0 µs (P95 = 495.0 µs).
• Kinematic progression simulation executes in a mean of 26.6 µs (P95 = 30.7 µs).
• Medium-scale fleet optimization (W=100) executes in approx 91 ms (SCIP MILP).
While these runtimes indicate algorithmic tractability for decision-support prototypes on static networks of this scale, full real-time dispatch validation with live network signaling, train headways, and dynamically updating track occupancies remains future work.


## VIII.  Threats to Validity and Limitations

To maintain scientific integrity, the findings must be interpreted within their explicit experimental boundaries:
1. Subgraph Abstraction vs. National Infrastructure: The 23-hub, 33-corridor network is a simplified topological abstraction of the Indian Railways broad-gauge network. Track distances reflect OpenStreetMap rail alignments between major yard centroids rather than physical track chainage markers. Ruling gradients, track cant, permissible axle loadings (e.g., 22.82 t vs. 25 t axle load), and electric traction territory boundaries were omitted.
2. Kinematic Simulation vs. Operational Dispatching: The uniform freight speed v_avg = 25 km/h is an assumed parametric benchmark based on official Indian Railways freight speed statistics [10], rather than a dynamic traction calculation. It deliberately abstracts locomotive tractive effort, acceleration/braking curves, gradient resistance, train precedence overtakes, and block signaling headway. Agreement between production and reference Dijkstra verifies software implementation correctness on the defined graph, not real-world dispatch feasibility.
3. Static Fleet Allocation Scope: The OR-Tools SCIP MILP formulation models a single-period static snapshot. While commodity compatibility and yard buffer limits are enforced, dynamic train assembly (rake formation), locomotive power balancing, intermediate marshalling yard dwell times, and destination arrival yard capacity are not represented. The six scenarios evaluate fleet sizes up to 500 wagons and 100 orders, demonstrating combinatorial tractability within 3.2 seconds, but require scaling tests for division-wide deployments exceeding 10,000 wagons.
4. Time-Series Horizon and Commodity Scope: Empirical forecasting backtesting was specifically conducted on the 36-month baseline from April 2021 to March 2024 (financial years 2021–22 through 2023–24) across five national commodity categories. While sufficient for proof-of-concept rolling-origin walk-forward backtesting, 36 monthly observations represent a short econometric sample that triggers statistical warnings in seasonal SARIMAX. National aggregates also smooth out station- and division-level volatility. Longitudinal evaluation across expanded multi-year series and division-level disaggregations remains an area for future operational study.
5. Absence of Live FOIS/CRIS Telemetry: The framework does not interface with Indian Railways' internal, proprietary FOIS/COA operating networks. Operational tracking relies on operator-entered checkpoint events and deterministic simulation rather than live GPS locomotive transponders.


## IX.  Conclusions and Future Work

This paper presented an empirical, multi-criteria algorithmic evaluation of freight corridor routing, weather disruption mitigation, rolling stock allocation, and commodity demand forecasting within the Autonomous Freight Intelligence System (AFIS) framework on a representative 23-node broad-gauge Indian Railways subgraph. Answering our four research questions:
• RQ1 (Environmental Routing): Uniform weather alerts preserve route sequence invariance while inflating transit durations (+25.0% and +50.0%); localized obstruction on the Mumbai–Surat link triggers an analytical cost-equality threshold at multiplier m* approx 2.578, with dynamic detour via Central Railway (+415 km, +28.35%) verified under severe disruption testing (m=10.0).
• RQ2 (Alternative Paths): Yen’s K-shortest paths achieves 286.0 µs mean latency and 99.6% alternative corridor coverage across 506 pairs, with mean detour ratios of 1.7656 (K=2) and 2.1684 (K=3).
• RQ3 (Fleet Allocation): OR-Tools SCIP MILP proves globally optimal across six benchmark scenarios. Under tight yard limits (Scenario F), the solver deliberately incurs +16.40% more empty repositioning to recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), achieving a 24.67% reduction in penalized operational cost.
• RQ4 (Forecasting Stability): While SARIMAX achieves lower numerical MAPE (0.47% at h=1), it triggers 248 total warning events across 110 walk-forward fits (110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence). Holt-Winters ETS achieves zero warnings with 100% convergence reliability, establishing it as the robust operational standard for short macroeconomic freight series.
Future research will extend the routing model to incorporate ruling track gradients, axle load limits, electric locomotive traction availability, and multi-depot crew scheduling constraints, and will pursue validation on operational railway dispatching data.


## Acknowledgment and Data Availability

Acknowledgment: The authors express their gratitude to Ballari Institute of Technology & Management (BITM) for academic support, and acknowledge the open-data contributors of OpenStreetMap and the Open Government Data (OGD) Platform India (data.gov.in) for providing publicly accessible infrastructure and freight statistics.
Data and Code Availability: The empirical benchmark datasets, including the 36-month railway freight loading series (OGD Resource ID: 9ef84268-d588-465a-a308-a864a43d0070), the 23-node railway network topology, and the core SCIP MILP allocation routines are available upon reasonable request from the corresponding author. Test provenance and reproducible experimental logs are archived in the project repository.


## References

[1]   E. W. Dijkstra, “A note on two problems in connexion with graphs,” Numerische Mathematik, vol. 1, no. 1, pp. 269–271, Dec. 1959.  

[2]   J. Y. Yen, “Finding the K shortest loopless paths in a network,” Management Science, vol. 17, no. 11, pp. 712–716, Jul. 1971.  

[3]   J.-F. Cordeau, P. Toth, and D. Vigo, “A survey of optimization models for train routing and scheduling,” Transportation Science, vol. 32, no. 4, pp. 380–404, Nov. 1998.  

[4]   R. K. Ahuja, T. L. Magnanti, and J. B. Orlin, Network Flows: Theory, Algorithms, and Applications. Englewood Cliffs, NJ: Prentice Hall, 1993.  

[5]   R. M. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, “Railway track allocation: models and methods,” OR Spectrum, vol. 33, no. 4, pp. 843–883, Oct. 2011.  

[6]   M. Joborn, T. G. Crainic, M. Gendreau, K. Holmberg, and J. T. Lundgren, “Economies of scale in empty freight car distribution,” Transportation Science, vol. 38, no. 2, pp. 121–134, May 2004.  

[7]   L. Perron and V. Furnon, “OR-Tools,” Google LLC, 2024. [Online]. Available: https://developers.google.com/optimization  

[8]   R. J. Hyndman and G. Athanasopoulos, Forecasting: Principles and Practice, 2nd ed. Melbourne, Australia: OTexts, 2018.  

[9]   G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, Time Series Analysis: Forecasting and Control, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015.  

[10]  Ministry of Railways, Government of India, Indian Railways Year Book 2022–23. New Delhi: Railway Board, 2023.  

[11]  M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” IEEE Pervasive Computing, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008.  

[12]  A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” Operations Research, vol. 50, no. 5, pp. 851–861, Oct. 2002.  

[13]  C. A. Floudas, Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications. New York: Oxford University Press, 1995.  

[14]  Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: 9ef84268-d588-465a-a308-a864a43d0070, 2024. [Online]. Available: https://data.gov.in  

[15]  I. A. Hansen and J. Pachl, Eds., Railway Timetable & Traffic: Analysis, Modelling, Simulation. Hamburg, Germany: Eurailpress, 2008.  

[16]  J. Pachl, Railway Operation and Control, 4th ed. Mountlake Terrace, WA: VTD Rail Publishing, 2018.  
