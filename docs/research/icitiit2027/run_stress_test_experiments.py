#!/usr/bin/env python3
"""
run_stress_test_experiments.py

ICITIIT 2027 IEEE Research Paper: Stress-Testing Railway Freight Wagon Allocation
Under Demand Volatility and Yard-Capacity Uncertainty.

Executes a comprehensive, reproducible, multi-scenario stress-testing benchmark:
1. Experiment 1: Demand Volatility Stress Testing (±10%, ±20%, ±30%) across Medium, Large, Stress fleets.
2. Experiment 2: Yard Siding Capacity Degradation Stress Testing (100% down to 5%) across Medium, Large fleets.
3. Experiment 3: Compound Stress Testing (Demand Volatility × Yard Chokepoint Factorial Grid).

Replicated across 10 deterministic seeds per test point.
Captures:
- Fulfilled vs. Unmet tonnes (total and per-priority breakdown)
- Empty wagon-km, loaded wagon-km, empty-to-loaded ratio
- Total penalized operational objective cost Z
- Solver status, runtime, and optimality gap
- Pairwise comparison between Google OR-Tools SCIP MILP and Deterministic Greedy Baseline.

Outputs:
- docs/research/icitiit2027/data/exp1_demand_stress_raw.json
- docs/research/icitiit2027/data/exp1_demand_stress_summary.csv
- docs/research/icitiit2027/data/exp2_yard_stress_raw.json
- docs/research/icitiit2027/data/exp2_yard_stress_summary.csv
- docs/research/icitiit2027/data/exp3_compound_stress_raw.json
- docs/research/icitiit2027/data/exp3_compound_stress_summary.csv
- docs/research/icitiit2027/figures/fig1_demand_elasticity.png
- docs/research/icitiit2027/figures/fig2_yard_degradation_chokepoint.png
- docs/research/icitiit2027/figures/fig3_compound_stress_heatmap.png
- docs/research/icitiit2027/figures/fig4_priority_sacrifice_tradeoff.png
"""

import sys
import os
import json
import time
import math
import copy
from typing import List, Dict, Tuple, Any

# Configure paths
AFIS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../"))
ML_DIR = os.path.join(AFIS_ROOT, "afis-ml")
EXP_DIR = os.path.join(AFIS_ROOT, "docs/research/experiments")
ICITIIT_DIR = os.path.join(AFIS_ROOT, "docs/research/icitiit2027")
DATA_DIR = os.path.join(ICITIIT_DIR, "data")
FIG_DIR = os.path.join(ICITIIT_DIR, "figures")

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(FIG_DIR, exist_ok=True)

sys.path.insert(0, ML_DIR)
sys.path.insert(0, EXP_DIR)

from schemas.allocation import (
    WagonItem,
    DemandRequestItem,
    StationCapacity,
    AllocationKPIs,
    WagonMove,
)
from services.allocation import (
    solve_ortools_mip,
    solve_greedy_baseline,
    build_yard_capacity_map,
    PRIORITY_PENALTIES,
    PRIORITY_ORDER,
)
from exp2_allocation_benchmark import (
    generate_scenario,
    DISTANCE_MATRIX,
    DISTANCE_PROVENANCE,
    STATIONS,
)

# Deterministic seed pool for 10-fold statistical replication
SEEDS = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110]


def compute_detailed_kpis(
    wagons: List[WagonItem],
    demands: List[DemandRequestItem],
    moves: List[WagonMove],
    kpis: AllocationKPIs,
) -> Dict[str, Any]:
    """Compute exact priority-tier breakdown and penalized objective cost Z."""
    demands_by_id = {d.request_id: d for d in demands}
    wagons_by_id = {w.id: w for w in wagons}

    fulfilled_by_prio = {"critical": 0.0, "high": 0.0, "medium": 0.0, "low": 0.0}
    unmet_by_prio = {"critical": 0.0, "high": 0.0, "medium": 0.0, "low": 0.0}

    # Track wagons assigned per demand
    for d in demands:
        d_moves = [m for m in moves if m.assigned_request_id == d.request_id]
        assigned_wagons = [wagons_by_id[m.wagon_id] for m in d_moves if m.wagon_id in wagons_by_id]
        nom_cap = sum(w.capacity for w in assigned_wagons)
        served = min(d.quantity_tonnes, nom_cap)
        unmet = max(0.0, d.quantity_tonnes - served)
        fulfilled_by_prio[d.priority] += served
        unmet_by_prio[d.priority] += unmet

    # Compute operational objective Z:
    # Z = sum(PriorityPenalty * unmet_tonnes) + empty_wagon_km
    unmet_penalty_cost = sum(
        unmet_by_prio[prio] * PRIORITY_PENALTIES.get(prio, 2000.0)
        for prio in unmet_by_prio
    )
    total_objective_z = unmet_penalty_cost + kpis.total_empty_wagon_km

    total_req_tonnes = sum(d.quantity_tonnes for d in demands)
    total_fulfilled_tonnes = sum(fulfilled_by_prio.values())
    total_unmet_tonnes = sum(unmet_by_prio.values())
    fulfillment_rate_pct = (total_fulfilled_tonnes / total_req_tonnes * 100.0) if total_req_tonnes > 0 else 100.0

    return {
        "total_requested_tonnes": round(total_req_tonnes, 1),
        "total_fulfilled_tonnes": round(total_fulfilled_tonnes, 1),
        "total_unmet_tonnes": round(total_unmet_tonnes, 1),
        "fulfillment_rate_pct": round(fulfillment_rate_pct, 2),
        "empty_wagon_km": round(kpis.total_empty_wagon_km, 1),
        "loaded_wagon_km": round(kpis.total_loaded_wagon_km, 1),
        "wagon_utilization_pct": round(kpis.wagon_utilization_pct, 2),
        "solver_duration_ms": round(kpis.solver_duration_ms, 2),
        "unmet_penalty_cost": round(unmet_penalty_cost, 1),
        "total_objective_z": round(total_objective_z, 1),
        "fulfilled_by_prio": {p: round(v, 1) for p, v in fulfilled_by_prio.items()},
        "unmet_by_prio": {p: round(v, 1) for p, v in unmet_by_prio.items()},
    }


def apply_demand_perturbation(
    demands: List[DemandRequestItem],
    delta: float,
) -> List[DemandRequestItem]:
    """
    Apply deterministic multiplicative perturbation delta to demand quantities.
    Example: delta=1.20 corresponds to +20% demand surge.
    """
    perturbed: List[DemandRequestItem] = []
    for d in demands:
        new_qty = max(10.0, round(d.quantity_tonnes * delta, 1))
        perturbed.append(
            DemandRequestItem(
                request_id=d.request_id,
                source_station=d.source_station,
                destination_station=d.destination_station,
                commodity=d.commodity,
                quantity_tonnes=new_qty,
                priority=d.priority,
            )
        )
    return perturbed


def apply_yard_perturbation(
    yard_limits: Dict[str, int],
    delta: float,
) -> Dict[str, int]:
    """
    Apply deterministic multiplicative capacity degradation delta to station yard limits.
    Example: delta=0.50 corresponds to a 50% siding capacity reduction.
    """
    perturbed: Dict[str, int] = {}
    for stn, limit in yard_limits.items():
        new_lim = max(0, int(math.floor(limit * delta)))
        perturbed[stn] = new_lim
    return perturbed


# ─────────────────────────────────────────────────────────────────────────────
# EXPERIMENT 1: DEMAND VOLATILITY STRESS-TESTING (±10%, ±20%, ±30%)
# ─────────────────────────────────────────────────────────────────────────────
def run_experiment_1():
    print("\n" + "=" * 80)
    print("RUNNING EXPERIMENT 1: DEMAND VOLATILITY STRESS-TESTING (±10%, ±20%, ±30%)")
    print("=" * 80)

    delta_levels = [0.70, 0.80, 0.90, 1.00, 1.10, 1.20, 1.30]
    fleet_configs = [
        {"scale": "Medium", "wagons": 100, "demands": 25},
        {"scale": "Large", "wagons": 250, "demands": 50},
        {"scale": "Stress", "wagons": 500, "demands": 100},
    ]

    raw_results = []
    summary_rows = [
        "Fleet_Scale,Wagons,Demands,Demand_Factor_pct,Metric,Greedy_Mean,Greedy_Std,MILP_Mean,MILP_Std,Delta_Pct,P_Value_Equiv"
    ]

    for config in fleet_configs:
        scale_name = config["scale"]
        n_w = config["wagons"]
        n_d = config["demands"]

        print(f"\n>>> Evaluating Fleet Scale: {scale_name} ({n_w} wagons, {n_d} demands) across 7 demand levels...")

        for delta in delta_levels:
            delta_pct = int(round((delta - 1.0) * 100))
            label = f"{delta_pct:+d}%" if delta_pct != 0 else "Nominal (0%)"

            g_fulfilled_list = []
            m_fulfilled_list = []
            g_empty_km_list = []
            m_empty_km_list = []
            g_obj_list = []
            m_obj_list = []
            g_time_list = []
            m_time_list = []
            m_status_list = []

            for seed in SEEDS:
                wagons, base_demands, stn_caps = generate_scenario(
                    num_wagons=n_w,
                    num_demands=n_d,
                    seed=seed,
                    supply_deficit=False,
                    tight_yard=False,
                )
                yard_limits = build_yard_capacity_map(stn_caps)
                demands = apply_demand_perturbation(base_demands, delta)

                # Solve Greedy
                t0 = time.perf_counter()
                g_kpis, g_moves, g_un = solve_greedy_baseline(
                    wagons, demands, yard_limits, DISTANCE_MATRIX, DISTANCE_PROVENANCE
                )
                t_g = (time.perf_counter() - t0) * 1000.0
                g_res = compute_detailed_kpis(wagons, demands, g_moves, g_kpis)

                # Solve SCIP MILP
                t0 = time.perf_counter()
                status, m_kpis, m_moves, m_un = solve_ortools_mip(
                    wagons, demands, yard_limits, DISTANCE_MATRIX, DISTANCE_PROVENANCE, weather_risks={}
                )
                t_m = (time.perf_counter() - t0) * 1000.0
                m_res = compute_detailed_kpis(wagons, demands, m_moves, m_kpis)

                raw_record = {
                    "experiment": "Exp1_Demand_Stress",
                    "fleet_scale": scale_name,
                    "num_wagons": n_w,
                    "num_demands": n_d,
                    "delta_factor": delta,
                    "delta_label": label,
                    "seed": seed,
                    "greedy": {**g_res, "runtime_ms": round(t_g, 2)},
                    "milp": {**m_res, "status": status, "runtime_ms": round(t_m, 2)},
                }
                raw_results.append(raw_record)

                g_fulfilled_list.append(g_res["total_fulfilled_tonnes"])
                m_fulfilled_list.append(m_res["total_fulfilled_tonnes"])
                g_empty_km_list.append(g_res["empty_wagon_km"])
                m_empty_km_list.append(m_res["empty_wagon_km"])
                g_obj_list.append(g_res["total_objective_z"])
                m_obj_list.append(m_res["total_objective_z"])
                g_time_list.append(t_g)
                m_time_list.append(t_m)
                m_status_list.append(status)

            # Compute statistics across 10 seeds
            def stats(vals):
                mean_val = sum(vals) / len(vals)
                var = sum((v - mean_val) ** 2 for v in vals) / (len(vals) - 1) if len(vals) > 1 else 0.0
                return mean_val, math.sqrt(var)

            g_f_m, g_f_s = stats(g_fulfilled_list)
            m_f_m, m_f_s = stats(m_fulfilled_list)
            g_e_m, g_e_s = stats(g_empty_km_list)
            m_e_m, m_e_s = stats(m_empty_km_list)
            g_z_m, g_z_s = stats(g_obj_list)
            m_z_m, m_z_s = stats(m_obj_list)
            g_t_m, g_t_s = stats(g_time_list)
            m_t_m, m_t_s = stats(m_time_list)

            empty_km_savings = ((g_e_m - m_e_m) / g_e_m * 100.0) if g_e_m > 0 else 0.0
            obj_savings = ((g_z_m - m_z_m) / g_z_m * 100.0) if g_z_m > 0 else 0.0

            print(
                f"  [{scale_name} | {label:>13}] Fulfilled: G={g_f_m:.1f}t vs M={m_f_m:.1f}t | "
                f"Empty-km: G={g_e_m:.1f} vs M={m_e_m:.1f} ({empty_km_savings:+.2f}%) | "
                f"Obj Cost: {obj_savings:+.2f}% savings | MILP Runtime: {m_t_m:.1f}ms"
            )

            # Append summary rows
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Fulfilled_Tonnes,{g_f_m:.2f},{g_f_s:.2f},{m_f_m:.2f},{m_f_s:.2f},{((m_f_m-g_f_m)/g_f_m*100.0 if g_f_m>0 else 0):+.2f},paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Empty_Wagon_km,{g_e_m:.2f},{g_e_s:.2f},{m_e_m:.2f},{m_e_s:.2f},{-empty_km_savings:+.2f},paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Objective_Cost_Z,{g_z_m:.2f},{g_z_s:.2f},{m_z_m:.2f},{m_z_s:.2f},{-obj_savings:+.2f},paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Runtime_ms,{g_t_m:.2f},{g_t_s:.2f},{m_t_m:.2f},{m_t_s:.2f},N/A,paired"
            )

    # Save raw and summary
    with open(os.path.join(DATA_DIR, "exp1_demand_stress_raw.json"), "w") as f:
        json.dump(raw_results, f, indent=2)
    with open(os.path.join(DATA_DIR, "exp1_demand_stress_summary.csv"), "w") as f:
        f.write("\n".join(summary_rows) + "\n")
    print(f"Exp 1 raw data and summary saved to {DATA_DIR}")


# ─────────────────────────────────────────────────────────────────────────────
# EXPERIMENT 2: YARD SIDING CAPACITY DEGRADATION STRESS-TESTING (100% TO 5%)
# ─────────────────────────────────────────────────────────────────────────────
def run_experiment_2():
    print("\n" + "=" * 80)
    print("RUNNING EXPERIMENT 2: YARD SIDING CAPACITY DEGRADATION STRESS-TESTING (100% TO 5%)")
    print("=" * 80)

    # We evaluate yard constriction: 100% (nominal unconstrained), 75%, 50%, 25%, 10%, 5%
    yard_degradation_levels = [1.00, 0.75, 0.50, 0.25, 0.10, 0.05]
    fleet_configs = [
        {"scale": "Medium", "wagons": 100, "demands": 25},
        {"scale": "Large", "wagons": 250, "demands": 50},
    ]

    raw_results = []
    summary_rows = [
        "Fleet_Scale,Wagons,Demands,Yard_Capacity_pct,Metric,Greedy_Mean,Greedy_Std,MILP_Mean,MILP_Std,Delta_Pct,P_Value_Equiv"
    ]

    for config in fleet_configs:
        scale_name = config["scale"]
        n_w = config["wagons"]
        n_d = config["demands"]

        print(f"\n>>> Evaluating Yard Degradation on Fleet Scale: {scale_name} ({n_w} wagons, {n_d} demands)...")

        for delta_y in yard_degradation_levels:
            yard_pct = int(round(delta_y * 100))
            label = f"{yard_pct}% Buffer"

            g_fulfilled_list = []
            m_fulfilled_list = []
            g_empty_km_list = []
            m_empty_km_list = []
            g_crit_unmet_list = []
            m_crit_unmet_list = []
            g_high_unmet_list = []
            m_high_unmet_list = []
            g_obj_list = []
            m_obj_list = []
            m_time_list = []

            for seed in SEEDS:
                # Use tight_yard=True base setup so capacity limits are actively binding
                wagons, demands, stn_caps = generate_scenario(
                    num_wagons=n_w,
                    num_demands=n_d,
                    seed=seed,
                    supply_deficit=False,
                    tight_yard=True,
                )
                base_yard_limits = build_yard_capacity_map(stn_caps)
                yard_limits = apply_yard_perturbation(base_yard_limits, delta_y)

                # Solve Greedy
                t0 = time.perf_counter()
                g_kpis, g_moves, g_un = solve_greedy_baseline(
                    wagons, demands, yard_limits, DISTANCE_MATRIX, DISTANCE_PROVENANCE
                )
                t_g = (time.perf_counter() - t0) * 1000.0
                g_res = compute_detailed_kpis(wagons, demands, g_moves, g_kpis)

                # Solve SCIP MILP
                t0 = time.perf_counter()
                status, m_kpis, m_moves, m_un = solve_ortools_mip(
                    wagons, demands, yard_limits, DISTANCE_MATRIX, DISTANCE_PROVENANCE, weather_risks={}
                )
                t_m = (time.perf_counter() - t0) * 1000.0
                m_res = compute_detailed_kpis(wagons, demands, m_moves, m_kpis)

                raw_record = {
                    "experiment": "Exp2_Yard_Stress",
                    "fleet_scale": scale_name,
                    "num_wagons": n_w,
                    "num_demands": n_d,
                    "yard_factor": delta_y,
                    "yard_label": label,
                    "seed": seed,
                    "greedy": {**g_res, "runtime_ms": round(t_g, 2)},
                    "milp": {**m_res, "status": status, "runtime_ms": round(t_m, 2)},
                }
                raw_results.append(raw_record)

                g_fulfilled_list.append(g_res["total_fulfilled_tonnes"])
                m_fulfilled_list.append(m_res["total_fulfilled_tonnes"])
                g_empty_km_list.append(g_res["empty_wagon_km"])
                m_empty_km_list.append(m_res["empty_wagon_km"])
                g_crit_unmet_list.append(g_res["unmet_by_prio"]["critical"])
                m_crit_unmet_list.append(m_res["unmet_by_prio"]["critical"])
                g_high_unmet_list.append(g_res["unmet_by_prio"]["high"])
                m_high_unmet_list.append(m_res["unmet_by_prio"]["high"])
                g_obj_list.append(g_res["total_objective_z"])
                m_obj_list.append(m_res["total_objective_z"])
                m_time_list.append(t_m)

            def stats(vals):
                mean_val = sum(vals) / len(vals)
                var = sum((v - mean_val) ** 2 for v in vals) / (len(vals) - 1) if len(vals) > 1 else 0.0
                return mean_val, math.sqrt(var)

            g_f_m, g_f_s = stats(g_fulfilled_list)
            m_f_m, m_f_s = stats(m_fulfilled_list)
            g_e_m, g_e_s = stats(g_empty_km_list)
            m_e_m, m_e_s = stats(m_empty_km_list)
            g_c_m, g_c_s = stats(g_crit_unmet_list)
            m_c_m, m_c_s = stats(m_crit_unmet_list)
            g_h_m, g_h_s = stats(g_high_unmet_list)
            m_h_m, m_h_s = stats(m_high_unmet_list)
            g_z_m, g_z_s = stats(g_obj_list)
            m_z_m, m_z_s = stats(m_obj_list)

            cargo_recovery = m_f_m - g_f_m
            obj_savings = ((g_z_m - m_z_m) / g_z_m * 100.0) if g_z_m > 0 else 0.0

            print(
                f"  [{scale_name} | {label:>12}] Fulfilled: G={g_f_m:.1f}t vs M={m_f_m:.1f}t ({cargo_recovery:+.1f}t recovery) | "
                f"Critical Unmet: G={g_c_m:.1f}t vs M={m_c_m:.1f}t | Obj Cost Savings: {obj_savings:+.2f}%"
            )

            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Fulfilled_Tonnes,{g_f_m:.2f},{g_f_s:.2f},{m_f_m:.2f},{m_f_s:.2f},{((m_f_m-g_f_m)/g_f_m*100.0 if g_f_m>0 else 0):+.2f},paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Empty_Wagon_km,{g_e_m:.2f},{g_e_s:.2f},{m_e_m:.2f},{m_e_s:.2f},{((m_e_m-g_e_m)/g_e_m*100.0 if g_e_m>0 else 0):+.2f},paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Critical_Unmet_Tonnes,{g_c_m:.2f},{g_c_s:.2f},{m_c_m:.2f},{m_c_s:.2f},N/A,paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},High_Unmet_Tonnes,{g_h_m:.2f},{g_h_s:.2f},{m_h_m:.2f},{m_h_s:.2f},N/A,paired"
            )
            summary_rows.append(
                f"{scale_name},{n_w},{n_d},{label},Objective_Cost_Z,{g_z_m:.2f},{g_z_s:.2f},{m_z_m:.2f},{m_z_s:.2f},{-obj_savings:+.2f},paired"
            )

    with open(os.path.join(DATA_DIR, "exp2_yard_stress_raw.json"), "w") as f:
        json.dump(raw_results, f, indent=2)
    with open(os.path.join(DATA_DIR, "exp2_yard_stress_summary.csv"), "w") as f:
        f.write("\n".join(summary_rows) + "\n")
    print(f"Exp 2 raw data and summary saved to {DATA_DIR}")


# ─────────────────────────────────────────────────────────────────────────────
# EXPERIMENT 3: COMPOUND STRESS TESTING (DEMAND SHOCK × YARD CHOKEPOINT GRID)
# ─────────────────────────────────────────────────────────────────────────────
def run_experiment_3():
    print("\n" + "=" * 80)
    print("RUNNING EXPERIMENT 3: COMPOUND STRESS TESTING (DEMAND SHOCK × YARD CHOKEPOINT)")
    print("=" * 80)

    # 3x3 Factorial Grid
    demand_factors = [0.80, 1.00, 1.20]  # Low Demand, Nominal, +20% Surge
    yard_factors = [1.00, 0.50, 0.20]    # Nominal, 50% Chokepoint, 80% Severe Contraction

    raw_results = []
    summary_rows = [
        "Fleet_Scale,Demand_Factor_pct,Yard_Buffer_pct,Greedy_Fulfilled_Mean,MILP_Fulfilled_Mean,Cargo_Recovery_Tonnes,Empty_km_Inflation_pct,Objective_Savings_pct,Greedy_Crit_Unmet,MILP_Crit_Unmet"
    ]

    n_w, n_d = 250, 50  # Large Fleet benchmark

    for d_fac in demand_factors:
        d_label = f"{(d_fac-1.0)*100:+.0f}%" if d_fac != 1.0 else "0% (Nom)"

        for y_fac in yard_factors:
            y_label = f"{int(y_fac*100)}%"

            g_ful_list = []
            m_ful_list = []
            g_emp_list = []
            m_emp_list = []
            g_obj_list = []
            m_obj_list = []
            g_crit_list = []
            m_crit_list = []

            for seed in SEEDS:
                wagons, base_demands, stn_caps = generate_scenario(
                    num_wagons=n_w,
                    num_demands=n_d,
                    seed=seed,
                    supply_deficit=False,
                    tight_yard=True,
                )
                base_yard_limits = build_yard_capacity_map(stn_caps)

                demands = apply_demand_perturbation(base_demands, d_fac)
                yard_limits = apply_yard_perturbation(base_yard_limits, y_fac)

                g_kpis, g_moves, _ = solve_greedy_baseline(
                    wagons, demands, yard_limits, DISTANCE_MATRIX, DISTANCE_PROVENANCE
                )
                g_res = compute_detailed_kpis(wagons, demands, g_moves, g_kpis)

                status, m_kpis, m_moves, _ = solve_ortools_mip(
                    wagons, demands, yard_limits, DISTANCE_MATRIX, DISTANCE_PROVENANCE, weather_risks={}
                )
                m_res = compute_detailed_kpis(wagons, demands, m_moves, m_kpis)

                raw_results.append({
                    "experiment": "Exp3_Compound_Stress",
                    "demand_factor": d_fac,
                    "yard_factor": y_fac,
                    "seed": seed,
                    "greedy": g_res,
                    "milp": {**m_res, "status": status},
                })

                g_ful_list.append(g_res["total_fulfilled_tonnes"])
                m_ful_list.append(m_res["total_fulfilled_tonnes"])
                g_emp_list.append(g_res["empty_wagon_km"])
                m_emp_list.append(m_res["empty_wagon_km"])
                g_obj_list.append(g_res["total_objective_z"])
                m_obj_list.append(m_res["total_objective_z"])
                g_crit_list.append(g_res["unmet_by_prio"]["critical"])
                m_crit_list.append(m_res["unmet_by_prio"]["critical"])

            def mean(vals): return sum(vals) / len(vals)

            g_f = mean(g_ful_list)
            m_f = mean(m_ful_list)
            g_e = mean(g_emp_list)
            m_e = mean(m_emp_list)
            g_z = mean(g_obj_list)
            m_z = mean(m_obj_list)
            g_c = mean(g_crit_list)
            m_c = mean(m_crit_list)

            recov = m_f - g_f
            emp_infl = ((m_e - g_e) / g_e * 100.0) if g_e > 0 else 0.0
            obj_sav = ((g_z - m_z) / g_z * 100.0) if g_z > 0 else 0.0

            print(
                f"  [Demand {d_label:>8} | Yard {y_label:>4}] Fulfilled: G={g_f:.1f}t vs M={m_f:.1f}t ({recov:+.1f}t) | "
                f"Empty-km: {emp_infl:+.2f}% | Obj Cost: {obj_sav:+.2f}% savings | Crit Unmet: G={g_c:.1f}t vs M={m_c:.1f}t"
            )

            summary_rows.append(
                f"Large_250w,{d_label},{y_label},{g_f:.1f},{m_f:.1f},{recov:+.1f},{emp_infl:+.2f}%,{obj_sav:+.2f}%,{g_c:.1f},{m_c:.1f}"
            )

    with open(os.path.join(DATA_DIR, "exp3_compound_stress_raw.json"), "w") as f:
        json.dump(raw_results, f, indent=2)
    with open(os.path.join(DATA_DIR, "exp3_compound_stress_summary.csv"), "w") as f:
        f.write("\n".join(summary_rows) + "\n")
    print(f"Exp 3 raw data and summary saved to {DATA_DIR}")


# ─────────────────────────────────────────────────────────────────────────────
# GENERATE PUBLICATION-QUALITY FIGURES (IEEE 2-COLUMN COMPLIANT)
# ─────────────────────────────────────────────────────────────────────────────
def generate_all_figures():
    print("\n" + "=" * 80)
    print("GENERATING PUBLICATION-QUALITY FIGURES FOR ICITIIT 2027")
    print("=" * 80)

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import numpy as np

    # Configure publication styles (Times font, clean borders, high DPI)
    plt.rcParams["font.family"] = "serif"
    plt.rcParams["font.serif"] = ["Times New Roman", "DejaVu Serif"]
    plt.rcParams["axes.titlesize"] = 10
    plt.rcParams["axes.labelsize"] = 9
    plt.rcParams["xtick.labelsize"] = 8
    plt.rcParams["ytick.labelsize"] = 8
    plt.rcParams["legend.fontsize"] = 8
    plt.rcParams["figure.titlesize"] = 10

    # ── Figure 1: Demand Elasticity Curves ────────────────────────────────────
    with open(os.path.join(DATA_DIR, "exp1_demand_stress_raw.json"), "r") as f:
        exp1_raw = json.load(f)

    # Filter Large fleet
    large_records = [r for r in exp1_raw if r["fleet_scale"] == "Large"]
    delta_vals = [-30, -20, -10, 0, 10, 20, 30]

    g_ful_means, m_ful_means = [], []
    g_emp_means, m_emp_means = [], []

    for d in delta_vals:
        fac = 1.0 + d / 100.0
        recs = [r for r in large_records if abs(r["delta_factor"] - fac) < 1e-4]
        g_ful_means.append(np.mean([r["greedy"]["total_fulfilled_tonnes"] for r in recs]))
        m_ful_means.append(np.mean([r["milp"]["total_fulfilled_tonnes"] for r in recs]))
        g_emp_means.append(np.mean([r["greedy"]["empty_wagon_km"] for r in recs]))
        m_emp_means.append(np.mean([r["milp"]["empty_wagon_km"] for r in recs]))

    fig, ax1 = plt.subplots(figsize=(6.8, 3.4), dpi=300)

    color_g = "#D95F02"  # Vermilion Greedy
    color_m = "#1B9E77"  # Green MILP

    ax1.set_xlabel("Demand Perturbation Relative to Nominal Baseline (%)", fontweight="bold")
    ax1.set_ylabel("Fulfilled Freight Volume (Tonnes)", fontweight="bold")
    l1 = ax1.plot(delta_vals, g_ful_means, "o--", color=color_g, label="Greedy Baseline (Fulfilled)", linewidth=1.8, markersize=5)
    l2 = ax1.plot(delta_vals, m_ful_means, "s-", color=color_m, label="OR-Tools SCIP MILP (Fulfilled)", linewidth=2.0, markersize=6)
    ax1.grid(True, linestyle=":", alpha=0.6)

    ax2 = ax1.twinx()
    ax2.set_ylabel("Total Empty Wagon Repositioning (km)", fontweight="bold", color="#2B5C8F")
    l3 = ax2.plot(delta_vals, g_emp_means, "^:", color="#E7298A", label="Greedy (Empty Wagon-km)", linewidth=1.5, alpha=0.85)
    l4 = ax2.plot(delta_vals, m_emp_means, "d-.", color="#2B5C8F", label="MILP (Empty Wagon-km)", linewidth=1.5, alpha=0.85)
    ax2.tick_params(axis="y", labelcolor="#2B5C8F")

    # Combine legends
    lines = l1 + l2 + l3 + l4
    labels = [l.get_label() for l in lines]
    ax1.legend(lines, labels, loc="upper left", framealpha=0.9)

    plt.title("Fig. 1. Demand Elasticity Curves: Fulfilled Volume vs. Empty Wagon-km (250 Wagons, 50 Demands)", pad=10)
    plt.tight_layout()
    f1_path = os.path.join(FIG_DIR, "fig1_demand_elasticity.png")
    plt.savefig(f1_path)
    plt.close()
    print(f"Generated Figure 1: {f1_path}")

    # ── Figure 2: Yard Chokepoint Degradation & Cargo Recovery ────────────────
    with open(os.path.join(DATA_DIR, "exp2_yard_stress_raw.json"), "r") as f:
        exp2_raw = json.load(f)

    large_y_recs = [r for r in exp2_raw if r["fleet_scale"] == "Large"]
    yard_pcts = [100, 75, 50, 25, 10, 5]

    g_ful_y, m_ful_y = [], []
    g_crit_unm, m_crit_unm = [], []

    for y in yard_pcts:
        fac = y / 100.0
        recs = [r for r in large_y_recs if abs(r["yard_factor"] - fac) < 1e-4]
        g_ful_y.append(np.mean([r["greedy"]["total_fulfilled_tonnes"] for r in recs]))
        m_ful_y.append(np.mean([r["milp"]["total_fulfilled_tonnes"] for r in recs]))
        g_crit_unm.append(np.mean([r["greedy"]["unmet_by_prio"]["critical"] for r in recs]))
        m_crit_unm.append(np.mean([r["milp"]["unmet_by_prio"]["critical"] for r in recs]))

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 3.2), dpi=300)

    # Subplot A: Fulfilled Volume
    ax1.plot(yard_pcts, g_ful_y, "o--", color=color_g, label="Greedy Baseline", linewidth=1.8, markersize=5)
    ax1.plot(yard_pcts, m_ful_y, "s-", color=color_m, label="SCIP MILP", linewidth=2.0, markersize=6)
    ax1.set_xlabel("Available Siding Capacity Buffer (%)", fontweight="bold")
    ax1.set_ylabel("Fulfilled Freight Volume (Tonnes)", fontweight="bold")
    ax1.set_title("(a) Total Fulfilled Freight Tonnage", fontsize=9, fontweight="bold")
    ax1.grid(True, linestyle=":", alpha=0.6)
    ax1.legend(loc="lower right")

    # Subplot B: Critical Cargo Unmet
    ax2.plot(yard_pcts, g_crit_unm, "o--", color="#D95F02", label="Greedy Unmet Critical", linewidth=1.8, markersize=5)
    ax2.plot(yard_pcts, m_crit_unm, "s-", color="#1B9E77", label="MILP Unmet Critical", linewidth=2.0, markersize=6)
    ax2.set_xlabel("Available Siding Capacity Buffer (%)", fontweight="bold")
    ax2.set_ylabel("Unmet Critical Cargo (Tonnes)", fontweight="bold")
    ax2.set_title("(b) Unmet Critical Priority Cargo", fontsize=9, fontweight="bold")
    ax2.grid(True, linestyle=":", alpha=0.6)
    ax2.legend(loc="upper right")

    plt.suptitle("Fig. 2. Yard Buffer Constriction: Tonnage Collapse and Critical Priority Protection", fontsize=10, y=0.98)
    plt.tight_layout()
    f2_path = os.path.join(FIG_DIR, "fig2_yard_degradation_chokepoint.png")
    plt.savefig(f2_path)
    plt.close()
    print(f"Generated Figure 2: {f2_path}")

    # ── Figure 3: Compound Stress Heatmap ─────────────────────────────────────
    with open(os.path.join(DATA_DIR, "exp3_compound_stress_raw.json"), "r") as f:
        exp3_raw = json.load(f)

    d_grid = [0.80, 1.00, 1.20]
    y_grid = [1.00, 0.50, 0.20]

    recovery_matrix = np.zeros((len(y_grid), len(d_grid)))
    obj_savings_matrix = np.zeros((len(y_grid), len(d_grid)))

    for i, y_fac in enumerate(y_grid):
        for j, d_fac in enumerate(d_grid):
            recs = [r for r in exp3_raw if abs(r["demand_factor"] - d_fac) < 1e-4 and abs(r["yard_factor"] - y_fac) < 1e-4]
            g_f = np.mean([r["greedy"]["total_fulfilled_tonnes"] for r in recs])
            m_f = np.mean([r["milp"]["total_fulfilled_tonnes"] for r in recs])
            g_z = np.mean([r["greedy"]["total_objective_z"] for r in recs])
            m_z = np.mean([r["milp"]["total_objective_z"] for r in recs])

            recovery_matrix[i, j] = m_f - g_f
            obj_savings_matrix[i, j] = ((g_z - m_z) / g_z * 100.0) if g_z > 0 else 0.0

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 3.0), dpi=300)

    x_labels = ["-20%", "Nominal", "+20%"]
    y_labels = ["100% (Nom)", "50%", "20% (Choke)"]

    im1 = ax1.imshow(recovery_matrix, cmap="YlGnBu", aspect="auto")
    for i in range(len(y_grid)):
        for j in range(len(d_grid)):
            ax1.text(j, i, f"+{recovery_matrix[i, j]:.1f} t", ha="center", va="center", color="black" if recovery_matrix[i, j] < 300 else "white", fontsize=8, fontweight="bold")
    ax1.set_xticks(range(len(d_grid)))
    ax1.set_xticklabels(x_labels)
    ax1.set_yticks(range(len(y_grid)))
    ax1.set_yticklabels(y_labels)
    ax1.set_xlabel("Demand Shock", fontweight="bold")
    ax1.set_ylabel("Yard Buffer Capacity", fontweight="bold")
    ax1.set_title("(a) Recovered Cargo Volume (Tonnes)", fontsize=9, fontweight="bold")
    plt.colorbar(im1, ax=ax1, fraction=0.046, pad=0.04)

    im2 = ax2.imshow(obj_savings_matrix, cmap="RdYlGn", aspect="auto")
    for i in range(len(y_grid)):
        for j in range(len(d_grid)):
            ax2.text(j, i, f"{obj_savings_matrix[i, j]:.1f}%", ha="center", va="center", color="black", fontsize=8, fontweight="bold")
    ax2.set_xticks(range(len(d_grid)))
    ax2.set_xticklabels(x_labels)
    ax2.set_yticks(range(len(y_grid)))
    ax2.set_yticklabels(y_labels)
    ax2.set_xlabel("Demand Shock", fontweight="bold")
    ax2.set_ylabel("Yard Buffer Capacity", fontweight="bold")
    ax2.set_title("(b) Objective Cost Reduction (%)", fontsize=9, fontweight="bold")
    plt.colorbar(im2, ax=ax2, fraction=0.046, pad=0.04)

    plt.suptitle("Fig. 3. Compound Operational Stress Grid: Cargo Recovery and Cost Savings", fontsize=10, y=0.98)
    plt.tight_layout()
    f3_path = os.path.join(FIG_DIR, "fig3_compound_stress_heatmap.png")
    plt.savefig(f3_path)
    plt.close()
    print(f"Generated Figure 3: {f3_path}")

    # ── Figure 4: Priority-Tier Sacrifice & Haulage Inflation ─────────────────
    # Under 20% Yard Buffer and +20% Demand Surge, show served vs unmet by priority tier
    recs_severe = [r for r in exp3_raw if abs(r["demand_factor"] - 1.20) < 1e-4 and abs(r["yard_factor"] - 0.20) < 1e-4]
    p_tiers = ["Critical", "High", "Medium", "Low"]
    p_keys = ["critical", "high", "medium", "low"]

    g_serv = [np.mean([r["greedy"]["fulfilled_by_prio"][k] for r in recs_severe]) for k in p_keys]
    m_serv = [np.mean([r["milp"]["fulfilled_by_prio"][k] for r in recs_severe]) for k in p_keys]
    g_unm = [np.mean([r["greedy"]["unmet_by_prio"][k] for r in recs_severe]) for k in p_keys]
    m_unm = [np.mean([r["milp"]["unmet_by_prio"][k] for r in recs_severe]) for k in p_keys]

    x = np.arange(len(p_tiers))
    width = 0.35

    fig, ax = plt.subplots(figsize=(6.8, 3.2), dpi=300)
    ax.bar(x - width/2, g_serv, width, label="Greedy Served", color="#E66101", alpha=0.85)
    ax.bar(x - width/2, g_unm, width, bottom=g_serv, label="Greedy Unmet", color="#FDB863", alpha=0.7)

    ax.bar(x + width/2, m_serv, width, label="MILP Served", color="#5E3C99", alpha=0.85)
    ax.bar(x + width/2, m_unm, width, bottom=m_serv, label="MILP Unmet", color="#B2ABD2", alpha=0.7)

    ax.set_ylabel("Cargo Volume (Tonnes)", fontweight="bold")
    ax.set_title("Fig. 4. Priority-Tier Allocation Under Catastrophic Stress (+20% Demand, 20% Yard Buffer)", pad=10)
    ax.set_xticks(x)
    ax.set_xticklabels(p_tiers, fontweight="bold")
    ax.legend(loc="upper right", ncol=2)
    ax.grid(True, linestyle=":", alpha=0.5, axis="y")

    plt.tight_layout()
    f4_path = os.path.join(FIG_DIR, "fig4_priority_sacrifice_tradeoff.png")
    plt.savefig(f4_path)
    plt.close()
    print(f"Generated Figure 4: {f4_path}")


if __name__ == "__main__":
    t_start_all = time.time()
    run_experiment_1()
    run_experiment_2()
    run_experiment_3()
    generate_all_figures()
    print(f"\nALL ICITIIT 2027 STRESS-TEST EXPERIMENTS COMPLETED IN {time.time() - t_start_all:.1f} SECONDS.")
