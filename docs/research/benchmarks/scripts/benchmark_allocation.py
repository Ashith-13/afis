"""
benchmark_allocation.py

Standalone empirical benchmark script for Section D: Wagon Allocation Optimization.
Directly invokes Google OR-Tools SCIP MILP optimizer and the deterministic Greedy Baseline
from afis-ml/services/allocation.py across 6 documented scenario instances.

Outputs:
- docs/research/benchmarks/data/allocation_benchmark_raw.json
- docs/research/benchmarks/data/allocation_benchmark_summary.csv
"""

import sys
import os
import json
import time
import random
from typing import List, Dict, Tuple

AFIS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../../"))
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

OUTPUT_DATA_DIR = os.path.join(os.path.dirname(__file__), "../data")
os.makedirs(OUTPUT_DATA_DIR, exist_ok=True)

# Load network topology
HUBS_JSON_PATH = os.path.join(AFIS_ROOT, "afis-backend/src/config/hubs.json")
with open(HUBS_JSON_PATH, "r") as f:
    hubs_data = json.load(f)

STATIONS = [s["name"] for s in hubs_data["stations"]]
CORRIDORS = hubs_data["verifiedCorridors"]

def build_all_pairs_distance_matrix() -> Dict[str, Dict[str, float]]:
    adj = {s: {} for s in STATIONS}
    for c in CORRIDORS:
        u, v, d = c["from"], c["to"], float(c["distanceKm"])
        adj[u][v] = min(adj[u].get(v, float("inf")), d)
        adj[v][u] = min(adj[v].get(u, float("inf")), d)

    dist_matrix = {s: {} for s in STATIONS}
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
    wagon_type_caps = {
        "BOXN": 58.0,
        "BCNA": 60.0,
        "BFNSM": 62.0,
        "BTPN": 64.0,
        "BOBR": 56.0,
    }

    wagons = []
    for i in range(1, num_wagons + 1):
        w_type = rng.choice(WAGON_TYPES_LIST)
        stn = rng.choice(STATIONS)
        cap = wagon_type_caps[w_type] + rng.randint(-2, 2)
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

    total_wagon_tonnage = sum(w.capacity for w in wagons)
    demands = []
    for j in range(1, num_demands + 1):
        comm, _ = rng.choice(COMMODITIES_LIST)
        src = rng.choice(STATIONS)
        dest_candidates = [s for s in STATIONS if s != src]
        dest = rng.choice(dest_candidates)
        prio = rng.choice(PRIORITIES)

        if supply_deficit:
            target_total = total_wagon_tonnage * 1.8
            avg_per_demand = target_total / num_demands
            qty = round(rng.uniform(0.6 * avg_per_demand, 1.4 * avg_per_demand), 1)
        else:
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

    station_caps = []
    for stn in STATIONS:
        if tight_yard:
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


def run_benchmark():
    print("================================================================")
    print("STAGE B: FLEET ALLOCATION BENCHMARK (OR-TOOLS SCIP vs GREEDY)")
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
        "Scenario,Fleet_Wagons,Demand_Orders,Fleet_Tonnage_t,Demand_Tonnage_t,Greedy_Empty_km,MILP_Empty_km,Empty_km_Savings_pct,Greedy_Fulfilled_t,MILP_Fulfilled_t,Greedy_Util_pct,MILP_Util_pct,Greedy_Runtime_ms,MILP_Runtime_ms,Solver_Status"
    ]

    for item in test_matrix:
        scen_name = item["name"]
        print(f"\nEvaluating {scen_name} ({item['wagons']} wagons, {item['demands']} orders)...")

        wagons, demands, stn_caps = generate_scenario(
            num_wagons=item["wagons"],
            num_demands=item["demands"],
            seed=item["seed"],
            supply_deficit=item["deficit"],
            tight_yard=item["tight"],
        )

        yard_limits = build_yard_capacity_map(stn_caps)
        total_fleet_cap = sum(w.capacity for w in wagons)
        total_demand_tonnes = sum(d.quantity_tonnes for d in demands)

        # 1. Greedy Baseline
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

        # 2. OR-Tools SCIP MILP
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

        greedy_empty = greedy_kpis.total_empty_wagon_km
        mip_empty = mip_kpis.total_empty_wagon_km
        savings_pct = round(((greedy_empty - mip_empty) / greedy_empty) * 100.0, 2) if greedy_empty > 0 else 0.0

        print(f"  [Greedy] Empty-km: {greedy_empty:,.1f} km | Fulfilled: {greedy_kpis.fulfilled_tonnes:,.1f} t | Util: {greedy_kpis.wagon_utilization_pct:.1f}% | Runtime: {greedy_time_ms:.2f} ms")
        print(f"  [OR-Tools] Empty-km: {mip_empty:,.1f} km | Fulfilled: {mip_kpis.fulfilled_tonnes:,.1f} t | Util: {mip_kpis.wagon_utilization_pct:.1f}% | Runtime: {mip_time_ms:.2f} ms | Status: {status}")
        print(f"  ==> Empty Wagon-km Savings: {savings_pct:+.2f}%")

        res_record = {
            "scenario": scen_name,
            "fleetWagons": item["wagons"],
            "demandOrders": item["demands"],
            "fleetTonnage": total_fleet_cap,
            "demandTonnage": total_demand_tonnes,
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
                "unassignedCount": len(greedy_unassigned),
            },
            "ortoolsMip": {
                "emptyKm": mip_kpis.total_empty_wagon_km,
                "loadedKm": mip_kpis.total_loaded_wagon_km,
                "utilizationPct": mip_kpis.wagon_utilization_pct,
                "fulfilledTonnes": mip_kpis.fulfilled_tonnes,
                "unmetDemandTonnes": mip_kpis.unmet_demand_tonnes,
                "runtimeMs": mip_time_ms,
                "assignedCount": len(mip_moves),
                "unassignedCount": len(mip_unassigned),
            },
        }
        all_results.append(res_record)

        summary_rows.append(
            f"{scen_name},{item['wagons']},{item['demands']},{total_fleet_cap:.1f},{total_demand_tonnes:.1f},{greedy_empty:.1f},{mip_empty:.1f},{savings_pct:.2f},{greedy_kpis.fulfilled_tonnes:.1f},{mip_kpis.fulfilled_tonnes:.1f},{greedy_kpis.wagon_utilization_pct:.1f},{mip_kpis.wagon_utilization_pct:.1f},{greedy_time_ms:.2f},{mip_time_ms:.2f},{status}"
        )

    raw_json_path = os.path.join(OUTPUT_DATA_DIR, "allocation_benchmark_raw.json")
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
    print(f"\n[Export] Raw allocation benchmark written to: {raw_json_path}")

    summary_csv_path = os.path.join(OUTPUT_DATA_DIR, "allocation_benchmark_summary.csv")
    with open(summary_csv_path, "w") as f:
        f.write("\n".join(summary_rows) + "\n")
    print(f"[Export] Summary allocation CSV written to: {summary_csv_path}")

if __name__ == "__main__":
    run_benchmark()
