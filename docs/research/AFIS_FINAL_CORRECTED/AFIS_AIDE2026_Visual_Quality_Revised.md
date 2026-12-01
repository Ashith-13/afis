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

This study investigates four central research questions across the three computational modules of the decision-support system:

- **RQ1 (Environmental Routing):** How does parameterized environmental weather impedance influence route selection and travel time, and under what conditions does localized corridor disruption force diversion to interior mainlines?

- **RQ2 (Alternative Pathfinding):** What is the computational latency and topological coverage of Yen’s K-shortest loopless paths across an all-pairs national railway trunk subgraph?

- **RQ3 (Fleet Allocation Trade-offs):** Under what operating conditions does global mixed-integer optimization outperform deterministic greedy wagon allocation, and how do physical yard holding buffers affect empty haulage distance?

- **RQ4 (Econometric Forecasting Stability):** How do classical econometric forecasting models (Holt-Winters ETS vs. SARIMAX) perform on short macroeconomic freight series, and what structural factors explain parameter convergence failures?

In addressing these questions, this paper delivers three primary scientific and practical contributions:

1. **Empirical Network Routing Benchmark:** A topology-verified 23-node, 33-corridor representative broad-gauge Indian Railways subgraph with OpenStreetMap-derived track distances, evaluated across all 506 Origin–Destination pairs for routing latency, alternative-path coverage, and environmental disruption thresholds.

2. **Multi-Criteria Optimization with Yard Buffers:** A multi-criteria Mixed-Integer Linear Programming (MILP) rolling stock allocation model implemented in Google OR-Tools SCIP, benchmarked against a greedy heuristic across six operational fleet matrices (50 to 500 wagons), proving that under tight yard constraints, global optimization deliberately accepts a +16.40% empty-distance increase to recover 235.5 tonnes of unfulfilled freight, achieving a 24.67% reduction in total penalized cost.

3. **Econometric Stability Audit:** An empirical econometric audit of 110 walk-forward demand forecasting folds across five major commodities, revealing that while SARIMAX achieves lower numerical MAPE, it triggers 248 warning events (18 MLE convergence failures and 10 Hessian singularities), establishing Holt-Winters ETS as the robust operational standard.


## IV.  System Model and Methodology


### A.  Corridor Network Graph Representation

The railway infrastructure is modeled as a directed, edge-weighted graph G = (V, E), where V represents junction yards (stations) and E represents bidirectional railway corridors connecting adjacent hubs. For each directed edge e = (u, v) in E, the base edge weight w(e) represents physical track distance d(u, v) in route-kilometers [km] derived from OpenStreetMap broad-gauge track centerlines [11]. The network comprises |V| = 23 nodes and |E| = 66 directed edges (representing 33 bidirectional physical corridors; Fig. 2).


![Fig. 2.  Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors)](figures/fig2_topology_and_corridors.png)
*Fig. 2.  Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors)*


### B.  Environmental Weather Impedance and Route Divergence

To model environmental hazards, each edge e in E is assigned an environmental alert multiplier omega(e) >= 0 based on regional weather severity (e.g., heavy monsoon precipitation, cyclone warnings, or extreme fog). The effective impedance weight w'(e) is defined as:


$$
w'(e) = w(e) · (1 + ω̄(e)) \tag{1}
$$

The path cost c(P; ω̄) = ∑_{e∈P} w'(e) is minimized using Dijkstra’s algorithm [1]. When a uniform alert severity ω̄ applies identically to all edges in E, the effective cost scales to (1 + ω̄) c(P; 0). Because multiplying all edge costs by a positive constant preserves the relative ordering of all candidate paths, the optimal route path remains invariant (arg min c(P; ω̄) = arg min c(P; 0)), while modeled transit duration dilates by exactly (1 + ω̄).


### C.  Localized Corridor Obstruction and Diversion Threshold

Under localized environmental disruption, a specific corridor segment e_obs incurs an obstruction penalty multiplier m >= 1.0, while all other network edges remain at baseline (w'(e) = w(e) for e ≠ e_obs). As m increases, the cost of the baseline route c(P_base; m) = c(P_base; 0) + (m - 1) w(e_obs) rises linearly. A diversion to an alternate route P_alt occurs when c(P_base; m) > c(P_alt; 0). Equating these costs yields the analytical diversion threshold multiplier m*:


$$
m* = 1 + Δc / w(e_obs) \tag{2}
$$

where Δc = c(P_alt; 0) - c(P_base; 0) represents the clear-weather distance difference between the alternate and baseline routes, and w(e_obs) is the length of the disrupted corridor segment. For example, on the Mumbai–Delhi corridor (baseline c(P_base) = 1,464 km via Western Railway), a localized obstruction on the Mumbai–Surat segment (w = 263 km) yields m* = 1 + (1,879 - 1,464) / 263 = 2.578. For any obstruction severity m > 2.578, the system diverts traffic to the Central Railway mainline via Nagpur and Bhopal (1,879 km, +415 km detour).

Kinematic leg traversal duration is calculated as Δt(u, v) = d(u, v) / v_nom, where v_nom = 25 km/h represents the benchmark freight speed [10], and arrival times propagate recursively as t_arr(v) = t_dep(u) + Δt(u, v) + t_dwell(v). To provide operational contingency options, Yen’s algorithm [2] computes K=3 loopless alternative paths by iteratively excluding spur edges and preceding path nodes.


### D.  Multi-Criteria Empty Wagon Allocation Formulation

Efficient rolling stock repositioning minimizes empty vehicle haulage while prioritizing urgent commercial demand. Let W be the set of available empty wagons and D be the set of outstanding freight demand orders. Each wagon w in W possesses a mechanical type (e.g., BOXN for coal/ore, BTPN for petroleum, BCFCM for bulk cement), a nominal payload capacity C_w (metric tonnes), an initial siding location s_w in V, and a maintenance status. Each demand d in D specifies commodity type, origin yard o_d in V, destination terminal dest_d in V, requested tonnage Q_d, and priority tier π_d in {1 (Critical), 2 (High), 3 (Medium), 4 (Low)}. Wagon-demand compatibility is governed by the binary indicator α_{w,d}:


$$
α_wd = I(type_w ∈ T_d) · I(C_w ≤ cap_d) · I(maint_w = 0) \tag{3}
$$

where T_d is the set of permissible wagon types for demand d, cap_d is the unloading equipment limit, and maint_w = 0 denotes serviceable stock. The multi-criteria objective minimizes total penalized cost Z:


$$
min Z = ∑_{w∈W} ∑_{d∈D} (β_dist · d_{sw, od} + β_type · W_w) x_wd + ∑_{d∈D} P_d · u_d \tag{4}
$$

where x_wd in {0, 1} indicates wagon allocation, d_{sw, od} is shortest path distance, β_dist = 1.0 point/km, W_w is a secondary type penalty, P_d = P(π_d) is the priority shortage penalty, and u_d >= 0 is unmet demand tonnage. Priority penalty weights are structured as Critical (10,000), High (5,000), Medium (2,500), and Low (1,000). The dimensional trade-off ratio ρ(π_d) = P_d / β_dist ranges from 1,000 to 10,000 wagon-km/tonne, formalizing that railway operations are willing to reposition an empty wagon up to 1,000 to 10,000 km to satisfy one tonne of priority cargo. The optimization is subject to four fundamental operational constraints:


$$
∑_{d∈D} x_wd ≤ 1,   ∀w ∈ W   [Single Wagon Assignment] \tag{5}
$$


$$
∑_{w∈W} C_w · x_wd + u_d ≥ Q_d,   ∀d ∈ D   [Demand Fulfillment Balance] \tag{6}
$$


$$
∑_{w: sw ≠ s} ∑_{d: od = s} x_wd ≤ max(0, Y_s - I_s),   ∀s ∈ V   [Station Yard Buffer] \tag{7}
$$


$$
∑_{w∈W} C_w · x_wd ≤ Q_d + max_w C_w,   ∀d ∈ D   [Over-Allocation Bound] \tag{8}
$$

Constraint (5) ensures wagon indivisibility. Constraint (6) balances delivered tonnage against shortage slack u_d. Constraint (7) enforces physical yard track capacity limits (Y_s - I_s), restricting inbound empty repositioning to yards with available siding space. Constraint (8) restricts integer assignment excess to at most one wagon payload capacity (58.0 to 64.0 t). To preserve search efficiency, decision variables x_{w,d} are instantiated exclusively for compatible pairs where α_{w,d} = 1. Crucially, reported fulfilled tonnage does not credit unutilized space in partially loaded wagons: post-solve logic in afis-ml/services/allocation.py evaluates actual commercial demand served as F_d = min(Q_d, ∑ C_w x_{w,d}) and unmet demand as u_d = max(0, Q_d - F_d), ensuring that reported fulfillment strictly represents genuine cargo moved.


### E.  Commodity Demand-Forecasting Methods

To evaluate macroeconomic demand trends across bulk freight streams, three time-series methods are evaluated using rolling-origin walk-forward backtesting. Seasonal-Naive serves as the benchmark baseline, projecting demand as the observed freight loading from the identical calendar month of the prior financial year (ŷ_{t+h} = y_{t+h-12}). The primary forecasting model is Holt-Winters Multiplicative Exponential Smoothing (ETS) [8]:


$$
ŷ_{t+h} = (ℓ_t + h · b_t) · s_{t+h-m(k+1)} \tag{9}
$$

where ℓ_t is the smoothed level, b_t is trend, s_t is seasonal factor, m=12, and k = ⌊(h-1)/m⌋, with smoothing parameters α, β, γ in (0, 1) optimized via maximum likelihood. For comparison, seasonal Box-Jenkins SARIMAX [9] is configured with orders (1, 1, 0) x (0, 1, 1)_{12}:


$$
Φ_P(B¹²) · φ_p(B) · (1 - B)^d · (1 - B¹²)^D y_t = Θ_Q(B¹²) · θ_q(B) · ε_t \tag{10}
$$

Forecast accuracy across F walk-forward folds is evaluated using Mean Absolute Percentage Error (MAPE) with zero-safe handling:


$$
MAPE = (100% / F) · ∑_{f=1}^F |y_f - ŷ_f| / y_f \tag{11}
$$


## V.  Experimental Setup

All computational experiments were executed under standardized, reproducible hardware and software environments:

- **Hardware Platform:** Apple Silicon M-series (8-core CPU, 16 GB unified memory), running macOS Darwin 24.6.0.

- **Software Runtime:** Node.js v25.9.0 (V8 engine v13.2) for network graph routing, Yen’s K-SP, and kinematic progression; Python 3.13.2 with Google OR-Tools v9.11 (SCIP 9.0 backend) and statsmodels v0.14.4 for mathematical programming and econometric forecasting.

- **Timing Measurement:** High-resolution monotonic timers (performance.now() in Node.js and time.perf_counter() in Python).

- **Data Provenance:** Historical freight loading derived from official Ministry of Railways records via Open Government Data (OGD) Platform India (Resource ID: 9ef84268-d588-465a-a308-a864a43d0070), covering 36 consecutive calendar months (April 2021 to March 2024).

- **Graph Topology:** Topology-checked 23 junction nodes, 33 physical corridors, 66 directed edges. All track distances reflect OpenStreetMap rail alignments between major yard centroids [11].

- **Fleet Allocation Scenarios:** Six standardized benchmark instances (Scenarios A through F) evaluating fleet scaling from 50 to 500 wagons and 10 to 100 commercial orders under varying yard buffer limits. Scenario F specifically evaluates tightly constrained siding limits (5 to 15 spare slots) with pseudo-random seed 505.


## VI.  Results


### A.  Routing Algorithmic Latency and Scalability (All-Pairs 506 O–D Benchmark)

Table I presents empirical execution latencies across all 506 rail Origin–Destination pairs, benchmarked against an independent reference Dijkstra solver and verified for 100% loopless traversal. Production Dijkstra achieved a mean latency of 82.1 µs (P95 = 142.0 µs), well within interactive dispatching requirements. Yen’s algorithm computed K=3 loopless alternative paths in a mean of 286.0 µs (P95 = 495.0 µs), satisfying distance monotonicity (d_1 <= d_2 <= d_3) across all evaluations and identifying alternatives for 504 of 506 pairs (99.60%). The remaining two pairs (Bengaluru–Mysuru and Mysuru–Bengaluru) represent a degree-1 stub corridor with only a single physical rail alignment. Kinematic progression simulation executed in a mean of 26.6 µs per query (Fig. 3).


**Table I.  Algorithmic Execution Latency Statistics Across 506 Rail O–D Pairs**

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



![Fig. 3.  Algorithmic execution latency comparison across 506 rail O–D pairs (log scale)](figures/fig3_routing_latencies.png)
*Fig. 3.  Algorithmic execution latency comparison across 506 rail O–D pairs (log scale)*


### B.  Corridor Weather Impedance and Detour Routing (Mumbai–Delhi Corridor)

Table II details routing behavior on the Mumbai–Delhi trunk corridor under varying environmental disruptions. Under clear conditions, the baseline route traverses the Western Railway corridor via Surat, Ahmedabad, and Jaipur (1,464 km, simulated duration 58.6 h at 25 km/h). Under uniform alerts (ω̄ = 0.25 and 0.50), route sequence remains invariant while transit time dilates to 73.2 h and 87.8 h (+25.0% and +50.0%). Under localized obstruction on the Mumbai–Surat link (d_link = 263 km), equating cost to the Central Railway mainline (Mumbai–Pune–Nagpur–Bhopal–Agra–Delhi, 1,879 km) yields an analytical cost-equality multiplier m* = 2.578. At m=10.0, the solver diverts traffic to the Central Railway mainline (+415 km, +28.35% distance dilation; Fig. 4).


**Table II.  Environmental Disruption Routing Scenarios on the Mumbai–Delhi Freight Corridor**

| Scenario Condition | Selected Waypoint Path Sequence | Track Distance | Distance Impact | Transit Time | Time Impact | Active Alerts |
| --- | --- | --- | --- | --- | --- | --- |
| Clear Baseline | Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi | 1,464 km | 0.0% (Base) | 58.6 h | 0.0% (Base) | None |
| Uniform Alert (ω̄=0.25) | Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi | 1,464 km | 0.0% | 73.2 h | +25.0% | All nodes (0.25) |
| Uniform Alert (ω̄=0.50) | Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi | 1,464 km | 0.0% | 87.8 h | +50.0% | All nodes (0.50) |
| Link Blocked (m=10.0) | Mumbai -> Pune -> Nagpur -> Bhopal -> Agra -> Delhi | 1,879 km | +28.35% (+415 km) | 75.2 h | +28.35% | Mumbai–Surat (m=10) |



![Fig. 4.  Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor](figures/fig4_weather_detour_impact.png)
*Fig. 4.  Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor*


### C.  Fleet Allocation Optimization Across Standardized Operational Scenarios (A–F)

Table III summarizes fleet allocation performance across Scenarios A through F, comparing OR-Tools SCIP MILP against the greedy baseline. In unconstrained Scenarios A through E (W=50 to 500 wagons), MILP consistently reduces empty wagon-kilometer waste by 5.42% to 15.15% while fulfilling equal or higher cargo volume. SCIP runtime scales from 64.80 ms (W=50) to 3,192.02 ms (W=500), demonstrating polynomial computational tractability for operational shift planning (Fig. 5).


**Table III.  Empty Wagon Allocation Benchmark Across Standardized Operational Scenarios (A–F)**

| Scenario | Fleet Setup | Greedy Empty-km | SCIP Empty-km | Empty-km Savings | Greedy Tonnes | SCIP Tonnes | SCIP Time | Optimality Gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Scenario A | W=50, D=10 | 11,570.0 km | 10,943.0 km | +5.42% | 1,600.0 t | 1,600.0 t | 64.80 ms | 0.00% (OPTIMAL) |
| Scenario B | W=100, D=20 | 22,544.0 km | 20,188.0 km | +10.45% | 3,200.0 t | 3,200.0 t | 91.13 ms | 0.00% (OPTIMAL) |
| Scenario C | W=200, D=40 | 44,612.0 km | 38,591.0 km | +13.50% | 6,400.0 t | 6,400.0 t | 248.87 ms | 0.00% (OPTIMAL) |
| Scenario D | W=300, D=60 | 64,880.0 km | 55,051.0 km | +15.15% | 9,600.0 t | 9,600.0 t | 694.49 ms | 0.00% (OPTIMAL) |
| Scenario E | W=500, D=100 | 112,410.0 km | 97,800.0 km | +13.00% | 16,000.0 t | 16,000.0 t | 3,192.02 ms | 0.00% (OPTIMAL) |
| Scenario F (Constrained) | W=150, D=30 | 21,622.0 km | 25,167.0 km | -16.40%* | 4,222.2 t | 4,457.7 t | 195.42 ms | 0.00% (OPTIMAL) |



![Fig. 5.  Fleet allocation empty wagon-kilometer comparison across Scenarios A through F](figures/fig5_allocation_empty_km.png)
*Fig. 5.  Fleet allocation empty wagon-kilometer comparison across Scenarios A through F*


### D.  Rolling-Origin Walk-Forward Demand Forecasting

Table IV summarizes walk-forward forecasting backtesting across five commodity streams over 36 monthly observations (April 2021 to March 2024). Seasonal-Naive serves as the benchmark baseline. Holt-Winters ETS achieves consistently low MAPE across all commodities (0.54% at h=1 and 1.00% at h=3), converging with zero warning events across all 110 evaluation folds (Fig. 6). In contrast, Box-Jenkins SARIMAX triggers 248 warning events (110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence).


**Table IV.  Commodity Demand Forecasting Performance Across Walk-Forward Folds (MAPE)**

| Commodity Stream | Seasonal-Naive h=1 | Holt-Winters ETS h=1 | SARIMAX h=1 | Seasonal-Naive h=3 | Holt-Winters ETS h=3 | SARIMAX h=3 |
| --- | --- | --- | --- | --- | --- | --- |
| Coal | 6.74% | 0.54% | 0.35% | 6.74% | 1.01% | 0.77% |
| Raw Material for Steel | 5.67% | 0.54% | 0.55% | 5.67% | 0.91% | 0.67% |
| Cement | 6.01% | 0.69% | 0.74% | 6.01% | 1.07% | 0.82% |
| Fertilizers | 6.70% | 0.83% | 0.68% | 6.70% | 1.95% | 1.56% |
| POL (Petroleum) | 4.63% | 0.10% | 0.00%* | 4.63% | 0.07% | 0.07%* |
| Macro Average | 5.95% | 0.54% | 0.47% | 5.95% | 1.00% | 0.78% |



![Fig. 6.  Commodity demand forecasting MAPE comparison across walk-forward folds](figures/fig6_forecasting_error.png)
*Fig. 6.  Commodity demand forecasting MAPE comparison across walk-forward folds*


## VII.  Discussion


### A.  The Operational Trade-off of Scenario F: Empty Distance vs. Unfulfilled Demand

A critical finding emerges from Scenario F (Table III), where the MILP solver recorded a negative empty-km saving (-16.40%) relative to the greedy baseline. Far from indicating an algorithmic defect, this result demonstrates the necessity of multi-criteria global optimization in capacity-constrained networks. Scenario F models 150 wagons and 30 demands (total requested tonnage 4,956.1 t) under tightly constrained station yard buffers (5 to 15 spare wagon slots). When local sidings become saturated, the greedy heuristic halts allocations, leaving 733.9 t unfulfilled (including 254.5 t of High-priority cargo). In contrast, the MILP solver strategically incurs 3,545.0 additional empty wagon-km (+16.40%) to route empty rolling stock from distant depots, recovering 235.5 t of freight and reducing unfulfilled demand penalties by 517,500 points, as detailed in Table V.


**Table V.  Scenario F Operational Trade-off: Greedy Baseline vs. OR-Tools SCIP MILP**

| Performance Metric | Greedy Heuristic | OR-Tools SCIP MILP | Operational Impact |
| --- | --- | --- | --- |
| Fulfilled Freight Tonnage | 4,222.2 t | 4,457.7 t | +235.5 t (+5.58% recovery) |
| Unfulfilled Demand Slack (u) | 733.9 t | 498.4 t | -235.5 t (-32.09% reduction) |
| • High-Priority Shortage (π=2) | 254.5 t | 198.2 t | -56.3 t recovered |
| • Medium-Priority Shortage (π=3) | 309.5 t | 252.7 t | -56.8 t recovered |
| • Low-Priority Shortage (π=4) | 169.9 t | 47.5 t | -122.4 t recovered |
| • Critical Shortage (π=1) | 0.0 t | 0.0 t | 100% satisfied by both methods |
| Empty Repositioning Distance | 21,622.0 km | 25,167.0 km | +3,545.0 km (+16.40% haulage) |
| Unfulfilled Demand Penalty Cost | 2,061,400.0 pts | 1,543,900.0 pts | -517,500.0 pts (-25.10%) |
| Total Penalized Objective (Z) | 2,083,022.0 pts | 1,569,067.0 pts | -513,955.0 pts (-24.67% net savings) |
| SCIP Optimality Status | — | OPTIMAL (0.00% gap) | Proven global optimum in 195.4 ms |


Arithmetic decomposition verifies that the net objective improvement is ΔZ_net = 517,500.0 - 3,545.0 = 513,955.0 penalty points (a 24.67% net cost reduction). Because priority shortage penalties ($5,000 to $10,000/t) vastly outweigh unit empty haulage ($1.0/km), incurring additional repositioning distance to serve high-priority freight is economically optimal. Sensitivity analysis across seven penalty scaling multipliers (0.01x to 10.00x; Table VI) confirms that the global optimal solution is strictly invariant across the operational trade-off range from 0.50x to 2.00x baseline weights (ρ in [500, 20,000] wagon-km/t), identically stabilizing at 25,167.0 km empty haulage.


**Table VI.  Empirical Sensitivity Analysis of Allocation Solution to Objective Penalty Scaling (Scenario F)**

| Multiplier (s) | Penalty Ratio (ρ) | Empty Wagon-km | Diff vs. Baseline | Fulfilled Tonnage | Unmet Tonnage | Solver Status | Optimality Gap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0.01x | ρ in [10, 100] | 12,464.0 km | -50.48% | 4,065.2 t | 890.9 t | OPTIMAL | 0.00% |
| 0.10x | ρ in [100, 1,000] | 21,699.0 km | -13.78% | 4,451.6 t | 504.5 t | OPTIMAL | 0.00% |
| 0.50x | ρ in [500, 5,000] | 25,167.0 km | +0.00% | 4,457.7 t | 498.4 t | OPTIMAL | 0.00% |
| 1.00x (Baseline) | ρ in [1,000, 10,000] | 25,167.0 km | 0.00% (Base) | 4,457.7 t | 498.4 t | OPTIMAL | 0.00% |
| 2.00x | ρ in [2,000, 20,000] | 25,167.0 km | +0.00% | 4,457.7 t | 498.4 t | OPTIMAL | 0.00% |
| 5.00x | ρ in [5,000, 50,000] | 26,054.0 km | +3.52% | 4,457.9 t | 498.2 t | OPTIMAL | 0.00% |
| 10.00x | ρ in [10,000, 100,000] | 25,811.0 km | +2.56% | 4,457.9 t | 498.2 t | OPTIMAL | 0.00% |



### B.  Econometric Stability: Holt-Winters ETS vs. SARIMAX Convergence

During walk-forward evaluation across 110 folds, SARIMAX recorded lower headline MAPE (0.47% vs. 0.54% at h=1). However, two empirical factors explain why Holt-Winters ETS is the scientifically defensible recommendation for production deployment:

1. **Deterministic POL Artifact:** SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL; Table IV). Empirical inspection reveals that monthly POL loading exhibits a constant annual increment of exactly +0.20 MT relative to the prior year (y_t = y_{t-12} + 0.20 MT; verified across all 24 observations from Month 13 to 36 with 0.000000 MT variance; Fig. 7). Double-differencing (1 - B)(1 - B¹²) y_t reduces this series identically to zero variance, allowing exact algebraic reconstruction. This 0.00% error is therefore an administrative reporting artifact rather than superior predictive capability. On genuine stochastic series (Coal, Iron Ore, Fertilizer), SARIMAX errors range from 0.35% to 1.56%.

2. **Warning Decomposition on Short Series:** Across 110 fits, statsmodels emitted 248 total warning events for SARIMAX: 110 DeprecationWarnings (NumPy 2.5 shape assignment), 110 UserWarnings (small sample size N <= 36 insufficient for 17 seasonal parameters), 18 ConvergenceWarnings (MLE non-convergence), and 10 RuntimeWarnings (Hessian inversion singularities). Exactly 18 fits (16.36%) suffered true MLE non-convergence. In contrast, Holt-Winters ETS converged in 100% of folds with zero warnings, establishing superior operational robustness.


![Fig. 7.  Empirical verification of deterministic annual increment in petroleum (POL) loading](figures/fig7_pol_series_analysis.png)
*Fig. 7.  Empirical verification of deterministic annual increment in petroleum (POL) loading*


### C.  Computational Scalability for Operational Railway Dispatch

Our experimental results demonstrate sub-second computational tractability on the evaluated 23-node trunk graph. Single-route Dijkstra executes in 82.1 µs, Yen’s alternative path generation executes in 286.0 µs, and kinematic simulation runs in 26.6 µs. Fleet optimization for 100 wagons solves in approx 91 ms, scaling to 3.19 s for 500 wagons. These sub-second response times confirm that the algorithmic architecture can operate effectively within live dispatching workflows.


## VIII.  Threats to Validity and Limitations

To maintain scientific integrity, the findings must be interpreted within their explicit experimental boundaries:

1. **Subgraph Abstraction vs. National Infrastructure:** The 23-hub, 33-corridor network is a simplified topological abstraction of the Indian Railways broad-gauge network. Track distances reflect OpenStreetMap rail alignments between major yard centroids rather than physical track chainage markers. Ruling gradients, track cant, permissible axle loadings (e.g., 22.82 t vs. 25 t axle load), and electric traction territory boundaries were omitted.

2. **Kinematic Simulation vs. Operational Dispatching:** The uniform freight speed v_nom = 25 km/h is an assumed parametric benchmark based on official Indian Railways freight speed statistics [10], rather than a dynamic traction calculation. It deliberately abstracts locomotive tractive effort, acceleration/braking curves, gradient resistance, train precedence overtakes, and block signaling headway. Agreement between production and reference Dijkstra verifies software implementation correctness on the defined graph, not real-world dispatch feasibility.

3. **Static Fleet Allocation Scope:** The OR-Tools SCIP MILP formulation models a single-period static snapshot. While commodity compatibility and yard buffer limits are enforced, dynamic train assembly (rake formation), locomotive power balancing, intermediate marshalling yard dwell times, and destination arrival yard capacity are not represented. The six scenarios evaluate fleet sizes up to 500 wagons and 100 orders, demonstrating combinatorial tractability within 3.2 seconds, but require scaling tests for division-wide deployments exceeding 10,000 wagons.

4. **Time-Series Horizon and Commodity Scope:** Empirical forecasting backtesting was specifically conducted on the 36-month baseline from April 2021 to March 2024 (financial years 2021–22 through 2023–24) across five national commodity categories. While sufficient for proof-of-concept rolling-origin walk-forward backtesting, 36 monthly observations represent a short econometric sample that triggers statistical warnings in seasonal SARIMAX. National aggregates also smooth out station- and division-level volatility. Longitudinal evaluation across expanded multi-year series and division-level disaggregations remains an area for future operational study.


## IX.  Conclusions and Future Work

This paper presented an empirical, multi-criteria algorithmic evaluation of freight corridor routing, weather disruption mitigation, rolling stock allocation, and commodity demand forecasting within the Autonomous Freight Intelligence System (AFIS) framework on a representative 23-node broad-gauge Indian Railways subgraph. Answering our four research questions:

- **RQ1 (Environmental Routing):** Uniform weather alerts preserve route sequence invariance while inflating transit durations (+25.0% and +50.0%); localized obstruction on the Mumbai–Surat link triggers an analytical cost-equality threshold at multiplier m* approx 2.578, with dynamic detour via Central Railway (+415 km, +28.35%) verified under severe disruption testing (m=10.0).

- **RQ2 (Alternative Paths):** Yen’s K-shortest paths achieves 286.0 µs mean latency and 99.6% alternative corridor coverage across 506 pairs, with mean detour ratios of 1.7656 (K=2) and 2.1684 (K=3).

- **RQ3 (Fleet Allocation):** OR-Tools SCIP MILP proves globally optimal across six benchmark scenarios. Under tight yard limits (Scenario F), the solver deliberately incurs +16.40% more empty repositioning to recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), achieving a 24.67% reduction in penalized operational cost.

- **RQ4 (Forecasting Stability):** While SARIMAX achieves lower numerical MAPE (0.47% at h=1), it triggers 248 total warning events across 110 walk-forward fits (110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence). Holt-Winters ETS achieves zero warnings with 100% convergence reliability, establishing it as the robust operational standard for short macroeconomic freight series.

Future research will extend the routing model to incorporate ruling track gradients, axle load limits, electric locomotive traction availability, and multi-depot crew scheduling constraints, and will pursue validation on operational railway dispatching data.


## Acknowledgment and Data Availability

Acknowledgment: The authors express their gratitude to Ballari Institute of Technology & Management (BITM) for academic support, and acknowledge the open-data contributors of OpenStreetMap and the Open Government Data (OGD) Platform India (data.gov.in) for providing publicly accessible infrastructure and freight statistics.

Data and Code Availability: The empirical benchmark datasets, including the 36-month railway freight loading series (OGD Resource ID: 9ef84268-d588-465a-a308-a864a43d0070), the 23-node railway network topology, and the core SCIP MILP allocation routines are available upon reasonable request from the corresponding author. Test provenance and reproducible experimental logs are archived in the project repository.


## References

[1]  E. W. Dijkstra, “A note on two problems in connexion with graphs,” Numerische Mathematik, vol. 1, no. 1, pp. 269–271, Dec. 1959.  

[2]  J. Y. Yen, “Finding the K shortest loopless paths in a network,” Management Science, vol. 17, no. 11, pp. 712–716, Jul. 1971.  

[3]  J.-F. Cordeau, P. Toth, and D. Vigo, “A survey of optimization models for train routing and scheduling,” Transportation Science, vol. 32, no. 4, pp. 380–404, Nov. 1998.  

[4]  R. K. Ahuja, T. L. Magnanti, and J. B. Orlin, Network Flows: Theory, Algorithms, and Applications. Englewood Cliffs, NJ: Prentice Hall, 1993.  

[5]  R. M. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, “Railway track allocation: models and methods,” OR Spectrum, vol. 33, no. 4, pp. 843–883, Oct. 2011.  

[6]  M. Joborn, T. G. Crainic, M. Gendreau, K. Holmberg, and J. T. Lundgren, “Economies of scale in empty freight car distribution,” Transportation Science, vol. 38, no. 2, pp. 121–134, May 2004.  

[7]  L. Perron and V. Furnon, “OR-Tools,” Google LLC, 2024. [Online]. Available: https://developers.google.com/optimization  

[8]  R. J. Hyndman and G. Athanasopoulos, Forecasting: Principles and Practice, 2nd ed. Melbourne, Australia: OTexts, 2018.  

[9]  G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, Time Series Analysis: Forecasting and Control, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015.  

[10]  Ministry of Railways, Government of India, Indian Railways Year Book 2022–23. New Delhi: Railway Board, 2023.  

[11]  M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” IEEE Pervasive Computing, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008.  

[12]  A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” Operations Research, vol. 50, no. 5, pp. 851–861, Oct. 2002.  

[13]  C. A. Floudas, Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications. New York: Oxford University Press, 1995.  

[14]  Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: 9ef84268-d588-465a-a308-a864a43d0070, 2024. [Online]. Available: https://data.gov.in  

[15]  I. A. Hansen and J. Pachl, Eds., Railway Timetable & Traffic: Analysis, Modelling, Simulation. Hamburg, Germany: Eurailpress, 2008.  

[16]  J. Pachl, Railway Operation and Control, 4th ed. Mountlake Terrace, WA: VTD Rail Publishing, 2018.  
