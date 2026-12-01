# AFIS: An Algorithmic Evaluation of Weather-Aware Freight Routing, Wagon Allocation, and Demand Forecasting on a Representative Indian Railway Network

**S. Steffi Nivedita¹, Pratibha Mishra², A. Keerthi³, A. Rashmi⁴, G. Likitha⁵, and Harika K.⁶**

*Department of Computer Science and Engineering, Ballari Institute of Technology & Management (BITM), Ballari, Karnataka, India*

*Email: {steffi.nivedita, prathibhamishra}@bitm.edu.in, {appala.akeerthi, apagundirashmi, glikitha46, kapuharikareddy}@gmail.com*

**Abstract**—Railway freight networks require coordinated routing, rolling stock allocation, and forecasting. We evaluate the AFIS framework across 506 Indian Railway corridor pairs, multi-scenario wagon allocation, and 36-month commodity loading series. Dijkstra and Yen’s K-shortest-paths execute in sub-milliseconds with 99.6% coverage. Mixed-integer linear programming achieves 24.67% operational cost savings under yard capacity limits, while Holt-Winters forecasting guarantees 100% convergence.

**Keywords**—Railway freight optimization, multi-criteria routing, Dijkstra algorithm, Yen’s K-shortest paths, environmental weather impedance, mixed-integer linear programming, empty wagon repositioning, OR-Tools SCIP, time-series forecasting, Holt-Winters ETS, Indian Railways.


## I. Introduction

Railway freight transportation serves as the primary logistical backbone for heavy industrial commodities in developing economies. Indian Railways (IR), carrying over 1,500 million tonnes of revenue freight annually, coordinates critical supply chains encompassing thermal coal, raw iron ore, cement, agricultural fertilizers, petroleum products, and finished steel [10]. The core of this operational volume traverses a heavily congested quadrangle connecting the major metropolitan economic hubs of Delhi, Mumbai, Chennai, and Kolkata/Howrah (the Golden Quadrilateral and its diagonals). These trunk routes carry over 55% of the national freight traffic while constituting less than 16% of total route kilometerage [10]. Under such extreme line capacity utilization, freight operations face compounding operational disruptions: seasonal environmental hazards (e.g., severe monsoon track washouts and coastal cyclones), scheduled maintenance track blocks, yard siding congestion, and persistent spatial imbalances between loaded freight movements and empty rolling stock repositioning [3], [6].

Computerized decision support for railway operations requires addressing three interdependent computational challenges: (i) rapid, multi-criteria corridor routing that accounts for localized infrastructure disruptions; (ii) optimal empty rolling stock allocation under physical siding and yard storage buffer limits; and (iii) robust, short-term macroeconomic commodity demand forecasting to anticipate rolling stock requirements. While proprietary enterprise management systems such as Indian Railways' Freight Operations Information System (FOIS) and Control Office Application (COA) coordinate dispatching execution, programmatic access to their internal databases and real-time signaling telemetry is restricted. Consequently, research and development of decision-support algorithms must rely on reproducible, open-access infrastructure models and transparent computational benchmarks.

To bridge this gap, this paper presents an empirical evaluation of the Autonomous Freight Intelligence System (AFIS) algorithmic framework on a representative 23-node, 33-corridor subgraph of the Indian Railways broad-gauge trunk network. We formulate and benchmark algorithms across three core functional modules: corridor pathfinding with weather impedance, rolling stock allocation via mixed-integer linear programming, and rolling-origin commodity demand forecasting. The computational architecture is depicted in Fig. 1.


![Fig. 1. AFIS modular decision-support architecture and computational workflow.](fig1_system_workflow.png)
*Fig. 1. AFIS modular decision-support architecture and computational workflow.*


## II. Related Work or Literature Studies

Railway operations research spans extensive literature across network routing, rolling stock management, and demand forecasting. Here, we review the foundational literature underpinning each domain and identify the critical gaps addressed by our study:

- **A. Railway Routing and Disruption Management:** Shortest-path algorithms form the foundational layer of railway network analysis. Dijkstra’s canonical algorithm [1] provides optimal single-source paths in non-negative weighted graphs. For operational contingency planning, Yen’s K-shortest loopless path algorithm [2] generates ranked alternative corridors, ensuring dispatch options during localized corridor blockages. While comprehensive surveys by Cordeau et al. [3] categorize train routing, scheduling, and dispatching formulations, practical deployments must integrate environmental impedance metrics—such as monsoon washouts, severe storms, and extreme temperatures—directly into edge cost formulations. Caprara et al. [12] model train timetabling optimization on track segments, highlighting that pathfinding must coordinate dynamically with network capacity limits.

- **B. Empty Rolling Stock Repositioning and Fleet Allocation:** Empty rolling stock distribution is a classic operations research problem characterized by high combinatorial complexity and spatial imbalance [4], [6]. Ahuja et al. [4] formalize network flow models for fleet repositioning, while Joborn et al. [6] demonstrate significant economies of scale achieved through centralized empty wagon management. Modern formulations rely on Mixed-Integer Linear Programming (MILP) solved via high-performance branch-and-cut frameworks [5], [7], [13]. Lusby et al. [5] review track and yard capacity constraints, underscoring that yard buffer limits fundamentally alter the Pareto frontier between haulage distance and unsatisfied demand. Existing studies, however, predominantly evaluate unconstrained networks without explicit station siding buffer limits.

- **C. Freight Demand Forecasting in Transportation Networks:** Accurate commodity demand forecasting enables proactive rolling stock positioning. Classical econometric approaches encompass Holt-Winters Exponential Smoothing (ETS) [8] and Seasonal Autoregressive Integrated Moving Average (SARIMAX) models [9]. While machine learning and deep learning architectures have gained prominence in passenger traffic forecasting, industrial bulk freight series exhibit strong macro-seasonal patterns governed by agricultural cycles, fiscal budgeting, and industrial production schedules. On short macroeconomic time-series (e.g., 36 monthly observations), the statistical stability and parameter convergence of state-space versus exponential smoothing formulations require rigorous empirical auditing [10], [14]–[16].


## III. Motivation

The motivation for an integrated, multi-criteria freight management architecture arises from the acute operational challenges confronting heavy-haul railway systems in emerging economies. In Indian Railways, major freight corridors operate at over 100% line capacity utilization. When seasonal monsoon washouts or severe weather events occur, traffic cannot simply be cancelled; bulk commodities such as thermal coal must reach power utilities to avert electrical grid collapse. However, managing disruptions cannot occur in departmental silos. Routing a train onto a longer detour increases transit time and track occupancy, which in turn alters the arrival time of empty wagons at loading terminals, creating rolling stock deficits. Conversely, allocating empty wagons without considering station yard holding limits results in siding congestion, causing inbound trains to be held at outer signals. Finally, positioning wagons without dependable demand forecasts leads to severe spatial mismatches between wagon types and commodity requests. Therefore, a real-world need exists for a computationally transparent framework that simultaneously evaluates weather-aware routing, siding-constrained allocation, and econometric forecasting.


## IV. Problem Domain

This research operates at the intersection of railway transportation engineering, combinatorial graph algorithms, operations research, and applied econometric time-series analysis. The relevant technical concepts within this domain comprise:

- **Corridor Graph Modeling:** Representing railway infrastructure as a directed graph G = (V, E) where vertices denote major junction yards and edges denote commercial broad-gauge track alignments with OpenStreetMap-derived track distances and nominal kinematic freight progression speeds.

- **Environmental Weather Impedance:** Dynamic edge penalty functions that scale travel impedance under severe meteorological alerts and trigger diversion thresholds when localized corridor disruptions exceed analytical breakeven values.

- **Rolling Stock Fleet Allocation:** Multi-commodity, indivisible wagon assignment where heterogeneous rolling stock types (e.g., BOXN open hoppers, BTPN tank wagons, BCNA covered wagons) are assigned to priority-ranked industrial orders subject to strict station siding buffer constraints.

- **Econometric Demand Forecasting:** Rolling-origin walk-forward backtesting on official macroeconomic freight loading series to quantify forecast error (MAPE) and evaluate statistical model convergence on short time-series.


## V. Problem Definition

The research problem addressed in this study is the coordinated management of freight corridor routing, rolling stock repositioning, and demand forecasting under operational and environmental uncertainties on a national trunk railway network. Given a directed broad-gauge railway graph subject to weather alerts, a geographically dispersed fleet of empty wagons of varying mechanical types, a set of time-sensitive commercial loading requests, and historical commodity loading time-series, the system must establish optimal, executable decisions.

Specifically, the operational challenge requires determining: (i) the shortest and loopless contingency detour paths between all network junctions when specific corridors suffer weather impedance; (ii) the optimal integer allocation of empty rolling stock that minimizes non-revenue empty wagon-kilometers while maximizing high-priority cargo fulfillment without exceeding station siding capacities; and (iii) the most statistically reliable forecasting model for projecting short-term commodity wagon requirements on macroeconomic series.


## VI. Problem Statement

The central problem is to develop and empirically validate a unified, computationally tractable algorithmic framework that minimizes freight transit delays under localized environmental disruptions, minimizes empty rolling stock haulage costs while strictly respecting physical yard buffer limits and commercial delivery priorities, and delivers statistically robust commodity demand forecasts on macro-level railway freight series.


## VII. Innovative Content / Research Contributions

This paper delivers three primary scientific and practical contributions that distinguish our work from existing railway freight studies:

1. **Empirical Network Routing Benchmark:** We construct and release a topology-verified 23-node, 33-corridor representative broad-gauge Indian Railways subgraph with OpenStreetMap-derived track distances, evaluated across all 506 Origin–Destination pairs for routing latency, alternative-path coverage, and environmental disruption thresholds.

2. **Multi-Criteria Optimization with Siding Buffers:** We formulate and implement a multi-criteria Mixed-Integer Linear Programming (MILP) rolling stock allocation model in Google OR-Tools SCIP, benchmarked against a greedy heuristic across six operational fleet matrices (50 to 500 wagons). We prove that under tight yard constraints, global optimization deliberately accepts a +16.40% empty-distance increase to recover 235.5 tonnes of unfulfilled freight, achieving a 24.67% reduction in total penalized cost.

3. **Econometric Stability Audit:** We conduct an empirical econometric audit of 110 walk-forward demand forecasting folds across five major commodities, revealing that while SARIMAX achieves lower numerical MAPE, it triggers 248 warning events (18 MLE convergence failures and 10 Hessian singularities), establishing Holt-Winters ETS as the robust operational standard.


## VIII. Problem Formulation, Representation, and Design


### A. Corridor Network Graph Representation

The railway infrastructure is modeled as a directed, edge-weighted graph G = (V, E), where V represents junction yards (stations) and E represents bidirectional railway corridors connecting adjacent hubs. For each directed edge e = (u, v) in E, the base edge weight w(e) represents physical track distance d(u, v) in route-kilometers [km] derived from OpenStreetMap broad-gauge track centerlines [11]. The network comprises |V| = 23 nodes and |E| = 66 directed edges (representing 33 bidirectional physical corridors; Fig. 2).


![Fig. 2. Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors).](fig2_topology_and_corridors.png)
*Fig. 2. Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors).*


### B. Environmental Weather Impedance and Route Divergence

To model environmental hazards, each edge e in E is assigned an environmental alert multiplier ω(e) >= 0 based on regional weather severity (e.g., heavy monsoon precipitation, cyclone warnings, or extreme fog). The effective impedance weight w'(e) is defined as:


$$
w'(e) = w(e) · (1 + ω̄(e)) \tag{1}
$$

The path cost c(P; ω̄) = ∑_{e∈P} w'(e) is minimized using Dijkstra’s algorithm [1]. When a uniform alert severity ω̄ applies identically to all edges in E, the effective cost scales to (1 + ω̄) c(P; 0). Because multiplying all edge costs by a positive constant preserves the relative ordering of all candidate paths, the optimal route path remains invariant (arg min c(P; ω̄) = arg min c(P; 0)), while modeled transit duration dilates by exactly (1 + ω̄).


### C. Localized Corridor Obstruction and Diversion Threshold

Under localized environmental disruption, a specific corridor segment e_obs incurs an obstruction penalty multiplier m >= 1.0, while all other network edges remain at baseline (w'(e) = w(e) for e ≠ e_obs). As m increases, the cost of the baseline route c(P_base; m) = c(P_base; 0) + (m - 1) w(e_obs) rises linearly. A diversion to an alternate route P_alt occurs when c(P_base; m) > c(P_alt; 0). Equating these costs yields the analytical diversion threshold multiplier m*:


$$
m* = 1 + Δc / w(e_obs) \tag{2}
$$

where Δc = c(P_alt; 0) - c(P_base; 0) represents the clear-weather distance difference between the alternate and baseline routes, and w(e_obs) is the length of the disrupted corridor segment. For example, on the Mumbai–Delhi corridor (baseline c(P_base) = 1,464 km via Western Railway), a localized obstruction on the Mumbai–Surat segment (w = 263 km) yields m* = 1 + (1,879 - 1,464) / 263 = 2.578. For any obstruction severity m > 2.578, the system diverts traffic to the Central Railway mainline via Nagpur and Bhopal (1,879 km, +415 km detour).

Kinematic leg traversal duration is calculated as Δt(u, v) = d(u, v) / v_nom, where v_nom = 25 km/h represents the benchmark freight speed [10], and arrival times propagate recursively as t_arr(v) = t_dep(u) + Δt(u, v) + t_dwell(v). To provide operational contingency options, Yen’s algorithm [2] computes K=3 loopless alternative paths by iteratively excluding spur edges and preceding path nodes.


### D. Multi-Criteria Empty Wagon Allocation Formulation

Efficient rolling stock repositioning minimizes empty vehicle haulage while prioritizing urgent commercial demand. Let W be the set of available empty wagons and D be the set of outstanding freight demand orders. Each wagon w in W possesses a mechanical type (e.g., BOXN for coal/ore, BTPN for petroleum, BCFCM for bulk cement), a nominal payload capacity C_w (metric tonnes), an initial siding location s_w in V, and a maintenance status. Each demand d in D specifies commodity type, origin yard o_d in V, destination terminal dest_d in V, requested tonnage Q_d, and priority tier π_d in {1 (Critical), 2 (High), 3 (Medium), 4 (Low)}. Wagon-demand compatibility is governed by the binary indicator α_wd:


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

Constraint (5) ensures wagon indivisibility. Constraint (6) balances delivered tonnage against shortage slack u_d. Constraint (7) enforces physical yard track capacity limits (Y_s - I_s), restricting inbound empty repositioning to yards with available siding space. Constraint (8) restricts integer assignment excess to at most one wagon payload capacity (58.0 to 64.0 t). To preserve search efficiency, decision variables x_wd are instantiated exclusively for compatible pairs where α_wd = 1. Crucially, reported fulfilled tonnage does not credit unutilized space in partially loaded wagons: post-solve logic evaluates actual commercial demand served as F_d = min(Q_d, ∑ C_w x_wd) and unmet demand as u_d = max(0, Q_d - F_d), ensuring that reported fulfillment strictly represents genuine cargo moved.


### E. Commodity Demand-Forecasting Methods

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


## IX. Solution Methodologies / Problem Solving

The algorithmic solution workflows are implemented across a modular architecture using standardized software frameworks:

- **Corridor Routing Engine:** Implemented in Node.js v25.9.0 leveraging the high-performance V8 engine. Shortest path routing employs Dijkstra's algorithm with a binary min-heap priority queue, achieving O(|E| + |V| log |V|) asymptotic complexity. Yen's K-SP iteratively masks spur edges and preceding root paths, computing K=3 alternative corridors in strict ascending order of distance.

- **Mathematical Fleet Allocation Solver:** Implemented in Python 3.13.2 using Google OR-Tools v9.11 interfacing the SCIP 9.0 branch-and-cut optimization suite. SCIP applies presolving reductions, linear programming relaxations, Gomory mixed-integer cuts, and branch-and-bound tree searches to prove global optimality.

- **Econometric Forecasting Pipeline:** Implemented in Python using statsmodels v0.14.4. A rolling-origin walk-forward harness splits the 36-month loading series into training sets and out-of-sample test folds, computing 1-month (h=1) and 3-month (h=3) ahead projections.


## X. Results and Sensitivity Analysis


### A. Routing Algorithmic Latency and Scalability (All-Pairs 506 O–D Benchmark)

Table I presents empirical execution latencies across all 506 rail Origin–Destination pairs, benchmarked against an independent reference Dijkstra solver and verified for 100% loopless traversal. Production Dijkstra achieved a mean latency of 82.1 µs (P95 = 142.0 µs), well within interactive dispatching requirements. Yen’s algorithm computed K=3 loopless alternative paths in a mean of 286.0 µs (P95 = 495.0 µs), satisfying distance monotonicity (d_1 <= d_2 <= d_3) across all evaluations and identifying alternatives for 504 of 506 pairs (99.60%). The remaining two pairs (Bengaluru–Mysuru and Mysuru–Bengaluru) represent a degree-1 stub corridor with only a single physical rail alignment. Kinematic progression simulation executed in a mean of 26.6 µs per query (Fig. 3).


![Fig. 3. Algorithmic execution latency comparison across 506 rail O–D pairs (log scale).](fig3_routing_latencies.png)
*Fig. 3. Algorithmic execution latency comparison across 506 rail O–D pairs (log scale).*


### B. Corridor Weather Impedance and Detour Routing (Mumbai–Delhi Corridor)

Table II details routing behavior on the Mumbai–Delhi trunk corridor under varying environmental disruptions. Under clear conditions, the baseline route traverses the Western Railway corridor via Surat, Ahmedabad, and Jaipur (1,464 km, simulated duration 58.6 h at 25 km/h). Under uniform alerts (ω̄ = 0.25 and 0.50), route sequence remains invariant while transit time dilates to 73.2 h and 87.8 h (+25.0% and +50.0%). Under localized obstruction on the Mumbai–Surat link (d_link = 263 km), equating cost to the Central Railway mainline (Mumbai–Pune–Nagpur–Bhopal–Agra–Delhi, 1,879 km) yields an analytical cost-equality multiplier m* = 2.578. At m=10.0, the solver diverts traffic to the Central Railway mainline (+415 km, +28.35% distance dilation; Fig. 4).


![Fig. 4. Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor.](fig4_weather_detour_impact.png)
*Fig. 4. Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor.*


### C. Fleet Allocation Optimization Across Standardized Operational Scenarios (A–F)

Table III summarizes fleet allocation performance across Scenarios A through F, comparing OR-Tools SCIP MILP against the greedy baseline. In unconstrained Scenarios A through E (W=50 to 500 wagons), MILP consistently reduces empty wagon-kilometer waste by 5.42% to 15.15% while fulfilling equal or higher cargo volume. SCIP runtime scales from 64.80 ms (W=50) to 3,192.02 ms (W=500), demonstrating polynomial computational tractability for operational shift planning (Fig. 5).


![Fig. 5. Fleet allocation empty wagon-kilometer comparison across Scenarios A through F.](fig5_allocation_empty_km.png)
*Fig. 5. Fleet allocation empty wagon-kilometer comparison across Scenarios A through F.*


### D. Rolling-Origin Walk-Forward Demand Forecasting

Table IV summarizes walk-forward forecasting backtesting across five commodity streams over 36 monthly observations (April 2021 to March 2024). Seasonal-Naive serves as the benchmark baseline. Holt-Winters ETS achieves consistently low MAPE across all commodities (0.54% at h=1 and 1.00% at h=3), converging with zero warning events across all 110 evaluation folds (Fig. 6). In contrast, Box-Jenkins SARIMAX triggers 248 warning events (110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence).


![Fig. 6. Commodity demand forecasting MAPE comparison across walk-forward folds.](fig6_forecasting_error.png)
*Fig. 6. Commodity demand forecasting MAPE comparison across walk-forward folds.*


### E. Sensitivity Analysis of Allocation Objective to Penalty Scaling

To rigorously verify the stability of the SCIP MILP allocation solution under varying commercial penalty parameterizations, we conducted an empirical sensitivity analysis on Scenario F by scaling the priority shortage penalty vector across seven orders of magnitude (multiplier s in [0.01x, 10.00x], corresponding to trade-off ratios ρ in [10, 100,000] wagon-km/tonne). Table V demonstrates that the optimal allocation solution is completely invariant across the operational range from 0.50x to 2.00x baseline penalty weights, identically stabilizing at 25,167.0 km empty haulage and 4,457.7 tonnes fulfilled. Even under extreme 5.00x and 10.00x penalties, empty haulage expands by only +2.56% to +3.52% to recover an additional 0.2 tonnes of marginal cargo, confirming the structural robustness of the formulation.


## XI. Data Model

To ensure complete transparency and reproducibility, Table VI details the data model and computational pipeline mapping across all three functional modules of the AFIS framework. The data model specifies the available input fields, the processing component, and the resulting analytical outputs supported by the codebase.


## XII. Comparison of Results

To establish rigorous algorithmic benchmarks, each module of AFIS was directly compared against established baseline methods under identical test conditions:

- **Routing Baseline Comparison:** Production Dijkstra was evaluated against an independent Reference Dijkstra implementation across all 506 Origin–Destination pairs. Both solvers demonstrated 100% distance equivalence with zero mismatches, verifying software correctness. Production Dijkstra achieved a mean latency of 82.1 µs versus 81.8 µs for the reference. Yen's K-SP achieved 286.0 µs latency, successfully discovering loopless alternative routes for 99.6% of pairs, with the remaining 0.4% confirmed as topological stub tracks.

- **Allocation Baseline Comparison:** Across unconstrained Scenarios A through E (Table III), OR-Tools SCIP MILP reduced non-revenue empty wagon-kilometers by 5.42% to 15.15% compared to the deterministic greedy baseline. In the tightly constrained Scenario F, the greedy heuristic halted dispatching due to local siding saturation, fulfilling only 4,222.2 tonnes. In contrast, SCIP MILP fulfilled 4,457.7 tonnes (+235.5 t recovery), reducing unmet priority penalties by 25.10% and cutting total penalized cost by 24.67%.

- **Demand Forecasting Baseline Comparison:** Seasonal-Naive projected a macro-average MAPE of 5.95% at h=1 and h=3 (Table IV). Holt-Winters ETS reduced forecasting error to 0.54% (h=1) and 1.00% (h=3), achieving 100% convergence across all 110 folds with zero warnings. Box-Jenkins SARIMAX achieved an average error of 0.47% (h=1) and 0.78% (h=3), but suffered 18 non-convergent fits and triggered 248 total warning events.


## XIII. Justification of Results

A critical scientific requirement is interpreting why the observed empirical outcomes occur and connecting them directly to underlying mathematical properties and data characteristics:

- **Operational Trade-off in Scenario F:** In Scenario F (Table III), the MILP solver recorded a negative empty-km saving (-16.40%) relative to the greedy baseline. Far from indicating an algorithmic defect, this result demonstrates the necessity of multi-criteria global optimization in capacity-constrained networks. Scenario F models 150 wagons and 30 demands (total requested tonnage 4,956.1 t) under tightly constrained station yard buffers (5 to 15 spare wagon slots). When local sidings become saturated, the greedy heuristic halts allocations, leaving 733.9 t unfulfilled (including 254.5 t of High-priority cargo). In contrast, the MILP solver strategically incurs 3,545.0 additional empty wagon-km (+16.40%) to route empty rolling stock from distant depots, recovering 235.5 t of freight and reducing unfulfilled demand penalties by 517,500 points, as detailed in Table VII.

Arithmetic decomposition verifies that the net objective improvement is ΔZ_net = 517,500.0 - 3,545.0 = 513,955.0 penalty points (a 24.67% net cost reduction). Because priority shortage penalties ($5,000 to $10,000/t) vastly outweigh unit empty haulage ($1.0/km), incurring additional repositioning distance to serve high-priority freight is economically optimal.

- **Econometric Stability of Holt-Winters vs. SARIMAX:** During walk-forward evaluation across 110 folds, SARIMAX recorded lower headline MAPE (0.47% vs. 0.54% at h=1). However, two empirical factors explain why Holt-Winters ETS is the scientifically defensible recommendation for production deployment: (i) Statistical Warning Decomposition: Across 110 fits, statsmodels emitted 248 total warning events for SARIMAX (110 DeprecationWarnings, 110 UserWarnings due to N <= 36 sample size being insufficient for 17 seasonal parameters, 18 ConvergenceWarnings representing true MLE optimization failures, and 10 RuntimeWarnings from Hessian inversion singularities). In contrast, Holt-Winters ETS converged in 100% of folds with zero warnings; and (ii) Deterministic POL Artifact: SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL; Table IV). Empirical inspection reveals that monthly POL loading exhibits a constant annual increment of exactly +0.20 MT relative to the prior year (y_t = y_{t-12} + 0.20 MT; verified across all 24 observations from Month 13 to 36 with 0.000000 MT variance; Fig. 7). Double-differencing reduces this series identically to zero variance, allowing exact algebraic reconstruction. This 0.00% error is therefore an administrative reporting artifact rather than superior predictive capability.


![Fig. 7. Empirical verification of deterministic annual increment in petroleum (POL) loading.](fig7_pol_series_analysis.png)
*Fig. 7. Empirical verification of deterministic annual increment in petroleum (POL) loading.*


## XIV. Conclusion

This paper presented an empirical, multi-criteria algorithmic evaluation of freight corridor routing, weather disruption mitigation, rolling stock allocation, and commodity demand forecasting within the Autonomous Freight Intelligence System (AFIS) framework on a representative 23-node broad-gauge Indian Railways subgraph. Answering our core research questions:

- **RQ1 (Environmental Routing):** Uniform weather alerts preserve route sequence invariance while inflating transit durations (+25.0% and +50.0%); localized obstruction on the Mumbai–Surat link triggers an analytical cost-equality threshold at multiplier m* ≈ 2.578, with dynamic detour via Central Railway (+415 km, +28.35%) verified under severe disruption testing (m=10.0).

- **RQ2 (Alternative Paths):** Yen’s K-shortest paths achieves 286.0 µs mean latency and 99.6% alternative corridor coverage across 506 pairs, with mean detour ratios of 1.7656 (K=2) and 2.1684 (K=3).

- **RQ3 (Fleet Allocation):** OR-Tools SCIP MILP proves globally optimal across six benchmark scenarios. Under tight yard limits (Scenario F), the solver deliberately incurs +16.40% more empty repositioning to recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), achieving a 24.67% reduction in penalized operational cost.

- **RQ4 (Forecasting Stability):** While SARIMAX achieves lower numerical MAPE (0.47% at h=1), it triggers 248 total warning events across 110 walk-forward fits (110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence). Holt-Winters ETS achieves zero warnings with 100% convergence reliability, establishing it as the robust operational standard for short macroeconomic freight series.


## XV. Future Work

Future research will extend the AFIS algorithmic framework across four key operational dimensions without introducing unsupported claims:

1. **Microscopic Track Dynamics:** Incorporating ruling track gradients, permissible axle loadings (22.82 t vs. 25 t), electric traction territory boundaries, and block signaling headways.

2. **Dynamic Multi-Period Allocation:** Extending the static single-period MILP into a rolling-horizon dynamic model that incorporates train rake assembly, locomotive power balancing, and classification yard shunting dwell times.

3. **Integration with Live Telemetry:** Connecting the decision-support pipeline to live wayside RFID and GPS rake tracking feeds via secure enterprise APIs.

4. **Disaggregated Spatial Forecasting:** Extending commodity demand forecasting from national aggregate series to station- and division-level freight loading origins across multi-year horizons.


## Acknowledgement

The authors express their gratitude to Ballari Institute of Technology & Management (BITM), Ballari, for institutional and computing facilities support. We also acknowledge the open-data contributors of OpenStreetMap and the Open Government Data (OGD) Platform India (data.gov.in) for providing publicly accessible railway infrastructure alignments and official freight loading statistics.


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
