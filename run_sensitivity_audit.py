import sys, os, copy
sys.path.insert(0, "afis-ml")
sys.path.insert(0, "docs/research/experiments")

from exp2_allocation_benchmark import generate_scenario, build_yard_capacity_map, DISTANCE_MATRIX, DISTANCE_PROVENANCE
from services.allocation import solve_ortools_mip, PRIORITY_PENALTIES, PRIORITY_ORDER
import services.allocation as alloc_module

wagons, demands, stn_caps = generate_scenario(
    num_wagons=150,
    num_demands=30,
    seed=505,
    supply_deficit=False,
    tight_yard=True,
)
yard_limits = build_yard_capacity_map(stn_caps)

scales = [0.01, 0.10, 0.50, 1.00, 2.00, 5.00, 10.00]
results = []

for s in scales:
    scaled_penalties = {k: v * s for k, v in PRIORITY_PENALTIES.items()}
    orig_penalties = copy.deepcopy(alloc_module.PRIORITY_PENALTIES)
    alloc_module.PRIORITY_PENALTIES = scaled_penalties
    
    status, kpis, moves, unassigned = solve_ortools_mip(
        wagons=wagons,
        demands=demands,
        yard_limits=yard_limits,
        distance_matrix=DISTANCE_MATRIX,
        distance_prov=DISTANCE_PROVENANCE,
        weather_risks={},
        timeout_sec=30,
    )
    alloc_module.PRIORITY_PENALTIES = orig_penalties
    
    results.append({
        "scale": s,
        "empty_km": kpis.total_empty_wagon_km,
        "fulfilled": kpis.fulfilled_tonnes,
        "unmet": kpis.unmet_demand_tonnes,
        "status": status,
        "moves_count": len(moves),
        "unassigned_count": len(unassigned)
    })

base_empty = next(r["empty_km"] for r in results if r["scale"] == 1.00)

print(f"Baseline (1.00x) Empty-km = {base_empty:.1f} km\n")
print("Scale  | Empty-km | Diff vs 1.00x (%) | Fulfilled (t) | Unmet (t) | Status")
print("-" * 75)
for r in results:
    s = r["scale"]
    e = r["empty_km"]
    f = r["fulfilled"]
    u = r["unmet"]
    st = r["status"]
    diff_pct = ((e - base_empty) / base_empty) * 100.0
    print(f"{s:5.2f}x | {e:8.1f} | {diff_pct:+17.3f}% | {f:13.1f} | {u:9.1f} | {st}")

