"""
exp2_allocation_benchmark.py

Standalone empirical benchmark for Experiment 2: Fleet Allocation Optimization.
Compares Google OR-Tools Mixed-Integer Linear Programming (SCIP solver) against
the deterministic Greedy Baseline on identical, documented railway freight instances.

Evaluates across:
1. Scenario A: Small (50 wagons, 10 demand requests)
2. Scenario B: Medium (100 wagons, 25 demand requests)
3. Scenario C: Large (250 wagons, 50 demand requests)
4. Scenario D: Stress (500 wagons, 100 demand requests)
5. Scenario E: Supply Deficit (Wagons < Demand, penalty sensitivity)
6. Scenario F: Yard-Constrained (Tight station track limits, congestion spillover)

Outputs:
- docs/research/experiments/data/exp2_allocation_raw.json
- docs/research/experiments/data/exp2_allocation_summary.csv
"""

import sys
import os
import json
import time
import random
from typing import List, Dict, Tuple

# Add afis-ml to sys.path so we can import services and schemas
AFIS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../"))
ML_DIR = os.path.join(AFIS_ROOT, "afis-ml")
sys.path.insert(0, ML_DIR)

from schemas.allocation import (
    WagonItem,
    DemandRequestItem,
    StationCapacity,
    AllocationKPIs,
)
from services.allocation import (
    solve_ortools_mip,
    solve_greedy_baseline,
    build_yard_capacity_map,
)

OUTPUT_DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
os.makedirs(OUTPUT_DATA_DIR, exist_ok=True)

# ── Load Authoritative Network Graph ──────────────────────────────────────────
HUBS_JSON_PATH = os.path.join(AFIS_ROOT, "afis-backend/src/config/hubs.json")
with open(HUBS_JSON_PATH, "r") as f:
    hubs_data = json.load(f)

STATIONS = [s["name"] for s in hubs_data["stations"]]
CORRIDORS = hubs_data["verifiedCorridors"]

# Build all-pairs shortest distance matrix using Dijkstra on the 33 verified corridors
def build_all_pairs_distance_matrix() -> Dict[str, Dict[str, float]]:
    adj: Dict[str, Dict[str, float]] = {s: {} for s in STATIONS}
    for c in CORRIDORS:
        u, v, d = c["from"], c["to"], float(c["distanceKm"])
        adj[u][v] = min(adj[u].get(v, float("inf")), d)
        adj[v][u] = min(adj[v].get(u, float("inf")), d)

    dist_matrix: Dict[str, Dict[str, float]] = {s: {} for s in STATIONS}
    for src in STATIONS:
        dist = {s: float("inf") for s in STATIONS}
        dist[src] = 0.0
        unvisited = set(STATIONS)

        while unvisited:
            curr = min(unvisited, key=lambda s: dist[s])
            if dist[curr] == float("inf"):
                break
            unvisited.remove(curr)

            for neighbor, weight in adj[curr].items():
                if dist[curr] + weight < dist[neighbor]:
                    dist[neighbor] = dist[curr] + weight

        dist_matrix[src] = {dst: dist[dst] for dst in STATIONS if dist[dst] < float("inf")}

    return dist_matrix

DISTANCE_MATRIX = build_all_pairs_distance_matrix()
DISTANCE_PROVENANCE = {s1: {s2: "osm-derived" for s2 in STATIONS} for s1 in STATIONS}

# ── Scenario Generator (Reproducible with Fixed Seed) ─────────────────────────
WAGON_TYPES_LIST = ["BOXN", "BCNA", "BFNSM", "BTPN", "BOBR"]
COMMODITIES_LIST = [
    ("coal", "BOXN"),
    ("cement", "BCNA"),
    ("steel", "BFNSM"),
    ("petroleum", "BTPN"),
    ("iron ore", "BOBR"),
    ("fertilizer", "BCNA"),
    ("foodgrains", "BCNA"),
]
PRIORITIES = ["low", "medium", "high", "critical"]

def generate_scenario(
    num_wagons: int,
    num_demands: int,
    seed: int,
    supply_deficit: bool = False,
    tight_yard: bool = False,
) -> Tuple[List[WagonItem], List[DemandRequestItem], List[StationCapacity]]:
    rng = random.Random(seed)

    # 1. Wagons
    wagons: List[WagonItem] = []
    wagon_type_caps = {
        "BOXN": 58.0,
        "BCNA": 60.0,
        "BFNSM": 62.0,
        "BTPN": 64.0,
        "BOBR": 56.0,
    }

    for i in range(1, num_wagons + 1):
        w_type = rng.choice(WAGON_TYPES_LIST)
        stn = rng.choice(STATIONS)
        base_cap = wagon_type_caps[w_type]
        cap = base_cap + rng.randint(-2, 2)
        wagons.append(
            WagonItem(
                id=f"WGN-{seed}-{i:04d}",
                wagon_number=f"IR-{w_type}-{i:04d}",
                wagon_type=w_type,
                capacity=float(cap),
                current_station=stn,
                status="available",
            )
        )

    # 2. Demand Requests
    demands: List[DemandRequestItem] = []
    total_wagon_tonnage = sum(w.capacity for w in wagons)

    for j in range(1, num_demands + 1):
        comm, matched_wtype = rng.choice(COMMODITIES_LIST)
        src = rng.choice(STATIONS)
        dest_candidates = [s for s in STATIONS if s != src]
        dest = rng.choice(dest_candidates)
        prio = rng.choice(PRIORITIES)

        # Scale quantity
        if supply_deficit:
            # Demands collectively demand 1.8x available capacity
            target_total = total_wagon_tonnage * 1.8
            avg_per_demand = target_total / num_demands
            qty = round(rng.uniform(0.6 * avg_per_demand, 1.4 * avg_per_demand), 1)
        else:
            # Demands collectively demand ~0.65x available capacity
            target_total = total_wagon_tonnage * 0.65
            avg_per_demand = target_total / num_demands
            qty = round(rng.uniform(0.5 * avg_per_demand, 1.3 * avg_per_demand), 1)

        demands.append(
            DemandRequestItem(
                request_id=f"REQ-{seed}-{j:03d}",
                source_station=src,
                destination_station=dest,
                commodity=comm,
                quantity_tonnes=max(50.0, qty),
                priority=prio,
            )
        )

    # 3. Station Capacities
    station_caps: List[StationCapacity] = []
    for stn in STATIONS:
        if tight_yard:
            # Tight capacity: only 5-15 wagons incoming permitted
            cap = rng.randint(10, 20)
            inv = rng.randint(5, 12)
        else:
            cap = rng.randint(80, 150)
            inv = rng.randint(10, 40)
        station_caps.append(
            StationCapacity(
                station=stn,
                yard_capacity=cap,
                current_inventory=inv,
            )
        )

    return wagons, demands, station_caps


def run_experiment_2():
    print("================================================================")
    print("EXPERIMENT 2: WAGON ALLOCATION OPTIMIZATION (SCIP MILP vs GREEDY)")
    print("================================================================")

    test_matrix = [
        {"name": "Scenario_A_Small", "wagons": 50, "demands": 10, "deficit": False, "tight": False, "seed": 42},
        {"name": "Scenario_B_Medium", "wagons": 100, "demands": 25, "deficit": False, "tight": False, "seed": 101},
        {"name": "Scenario_C_Large", "wagons": 250, "demands": 50, "deficit": False, "tight": False, "seed": 202},
        {"name": "Scenario_D_Stress", "wagons": 500, "demands": 100, "deficit": False, "tight": False, "seed": 303},
        {"name": "Scenario_E_SupplyDeficit", "wagons": 100, "demands": 35, "deficit": True, "tight": False, "seed": 404},
        {"name": "Scenario_F_YardConstrained", "wagons": 150, "demands": 30, "deficit": False, "tight": True, "seed": 505},
    ]

    all_results = []
    summary_rows = [
        "Scenario,Wagons,Demands,Greedy_Empty_km,MIP_Empty_km,Empty_km_Savings_pct,Greedy_Util_pct,MIP_Util_pct,Greedy_Fulfilled_t,MIP_Fulfilled_t,Greedy_Runtime_ms,MIP_Runtime_ms,Solver_Status"
    ]

    for item in test_matrix:
        scen_name = item["name"]
        print(f"\n--- Running {scen_name} ({item['wagons']} wagons, {item['demands']} demands) ---")

        wagons, demands, stn_caps = generate_scenario(
            num_wagons=item["wagons"],
            num_demands=item["demands"],
            seed=item["seed"],
            supply_deficit=item["deficit"],
            tight_yard=item["tight"],
        )

        yard_limits = build_yard_capacity_map(stn_caps)
        total_demand_tonnes = sum(d.quantity_tonnes for d in demands)
        total_wagon_cap = sum(w.capacity for w in wagons)

        print(f"  Total Fleet Capacity: {total_wagon_cap:.1f} tonnes | Total Demand: {total_demand_tonnes:.1f} tonnes")

        # 1. Run Greedy Baseline
        t0_g = time.perf_counter()
        greedy_kpis, greedy_moves, greedy_unassigned = solve_greedy_baseline(
            wagons=wagons,
            demands=demands,
            yard_limits=yard_limits,
            distance_matrix=DISTANCE_MATRIX,
            distance_prov=DISTANCE_PROVENANCE,
        )
        t1_g = time.perf_counter()
        greedy_time_ms = round((t1_g - t0_g) * 1000.0, 2)

        # 2. Run Google OR-Tools SCIP MILP
        t0_m = time.perf_counter()
        status, mip_kpis, mip_moves, mip_unassigned = solve_ortools_mip(
            wagons=wagons,
            demands=demands,
            yard_limits=yard_limits,
            distance_matrix=DISTANCE_MATRIX,
            distance_prov=DISTANCE_PROVENANCE,
            weather_risks={},
            timeout_sec=30,
        )
        t1_m = time.perf_counter()
        mip_time_ms = round((t1_m - t0_m) * 1000.0, 2)

        # Compute Empty km savings %
        greedy_empty = greedy_kpis.total_empty_wagon_km
        mip_empty = mip_kpis.total_empty_wagon_km
        if greedy_empty > 0:
            savings_pct = round(((greedy_empty - mip_empty) / greedy_empty) * 100.0, 2)
        else:
            savings_pct = 0.0

        print(f"  [Greedy] Empty-km: {greedy_empty:.1f} km | Fulfilled: {greedy_kpis.fulfilled_tonnes:.1f} t | Util: {greedy_kpis.wagon_utilization_pct:.1f}% | Runtime: {greedy_time_ms:.2f} ms")
        print(f"  [OR-Tools] Empty-km: {mip_empty:.1f} km | Fulfilled: {mip_kpis.fulfilled_tonnes:.1f} t | Util: {mip_kpis.wagon_utilization_pct:.1f}% | Runtime: {mip_time_ms:.2f} ms | Status: {status}")
        print(f"  ==> Empty Wagon-km Reduction: {savings_pct:+.2f}%")

        res_record = {
            "scenario": scen_name,
            "wagonCount": item["wagons"],
            "demandCount": item["demands"],
            "totalFleetCapacityTonnes": total_wagon_cap,
            "totalDemandTonnes": total_demand_tonnes,
            "isDeficit": item["deficit"],
            "isTightYard": item["tight"],
            "solverStatus": status,
            "emptyKmSavingsPct": savings_pct,
            "greedy": {
                "emptyKm": greedy_kpis.total_empty_wagon_km,
                "loadedKm": greedy_kpis.total_loaded_wagon_km,
                "utilizationPct": greedy_kpis.wagon_utilization_pct,
                "fulfilledTonnes": greedy_kpis.fulfilled_tonnes,
                "unmetDemandTonnes": greedy_kpis.unmet_demand_tonnes,
                "runtimeMs": greedy_time_ms,
                "assignedCount": len(greedy_moves),
                "unassignedDemandCount": len(greedy_unassigned),
            },
            "ortoolsMip": {
                "emptyKm": mip_kpis.total_empty_wagon_km,
                "loadedKm": mip_kpis.total_loaded_wagon_km,
                "utilizationPct": mip_kpis.wagon_utilization_pct,
                "fulfilledTonnes": mip_kpis.fulfilled_tonnes,
                "unmetDemandTonnes": mip_kpis.unmet_demand_tonnes,
                "runtimeMs": mip_time_ms,
                "assignedCount": len(mip_moves),
                "unassignedDemandCount": len(mip_unassigned),
            },
        }
        all_results.append(res_record)

        summary_rows.append(
            f"{scen_name},{item['wagons']},{item['demands']},{greedy_empty},{mip_empty},{savings_pct},{greedy_kpis.wagon_utilization_pct},{mip_kpis.wagon_utilization_pct},{greedy_kpis.fulfilled_tonnes},{mip_kpis.fulfilled_tonnes},{greedy_time_ms},{mip_time_ms},{status}"
        )

    # Save outputs
    raw_json_path = os.path.join(OUTPUT_DATA_DIR, "exp2_allocation_raw.json")
    with open(raw_json_path, "w") as f:
        json.dump(
            {
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "solver": "Google OR-Tools SCIP v9.x",
                "scenarios": all_results,
            },
            f,
            indent=2,
        )
    print(f"\n[Export] Raw allocation data saved to: {raw_json_path}")

    summary_csv_path = os.path.join(OUTPUT_DATA_DIR, "exp2_allocation_summary.csv")
    with open(summary_csv_path, "w") as f:
        f.write("\n".join(summary_rows) + "\n")
    print(f"[Export] Allocation summary CSV saved to: {summary_csv_path}")

if __name__ == "__main__":
    run_experiment_2()
