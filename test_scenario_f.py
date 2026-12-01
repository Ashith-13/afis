import sys, os
sys.path.insert(0, "afis-ml")
sys.path.insert(0, "docs/research/experiments")

from exp2_allocation_benchmark import generate_scenario, build_yard_capacity_map, DISTANCE_MATRIX, DISTANCE_PROVENANCE
from services.allocation import solve_ortools_mip, solve_greedy_baseline, PRIORITY_PENALTIES, PRIORITY_ORDER

wagons, demands, stn_caps = generate_scenario(
    num_wagons=150,
    num_demands=30,
    seed=505,
    supply_deficit=False,
    tight_yard=True,
)
yard_limits = build_yard_capacity_map(stn_caps)

# 1. Greedy baseline
greedy_kpis, greedy_moves, greedy_unassigned = solve_greedy_baseline(
    wagons=wagons,
    demands=demands,
    yard_limits=yard_limits,
    distance_matrix=DISTANCE_MATRIX,
    distance_prov=DISTANCE_PROVENANCE,
)

# 2. SCIP MILP
status, milp_kpis, milp_moves, milp_unassigned = solve_ortools_mip(
    wagons=wagons,
    demands=demands,
    yard_limits=yard_limits,
    distance_matrix=DISTANCE_MATRIX,
    distance_prov=DISTANCE_PROVENANCE,
    weather_risks={},
    timeout_sec=30,
)

# Priority breakdown of unmet demands
demands_by_id = {d.request_id: d for d in demands}

def compute_priority_breakdown(moves, kpis):
    unmet_by_prio = {"critical": 0.0, "high": 0.0, "medium": 0.0, "low": 0.0}
    fulfilled_by_prio = {"critical": 0.0, "high": 0.0, "medium": 0.0, "low": 0.0}
    
    # Track assigned per demand
    for d in demands:
        d_moves = [m for m in moves if m.assigned_request_id == d.request_id]
        d_wagons = [w for w in wagons if w.id in {m.wagon_id for m in d_moves}]
        nom_cap = sum(w.capacity for w in d_wagons)
        served = min(d.quantity_tonnes, nom_cap)
        unmet = max(0.0, d.quantity_tonnes - served)
        fulfilled_by_prio[d.priority] += served
        unmet_by_prio[d.priority] += unmet
        
    return fulfilled_by_prio, unmet_by_prio

g_ful, g_unm = compute_priority_breakdown(greedy_moves, greedy_kpis)
m_ful, m_unm = compute_priority_breakdown(milp_moves, milp_kpis)

print("=== PRIORITY BREAKDOWN ===")
print("GREEDY:")
print("  Fulfilled:", {k: round(v, 1) for k, v in g_ful.items()}, "Total:", round(sum(g_ful.values()), 1))
print("  Unmet:    ", {k: round(v, 1) for k, v in g_unm.items()}, "Total:", round(sum(g_unm.values()), 1))
print("MILP:")
print("  Fulfilled:", {k: round(v, 1) for k, v in m_ful.items()}, "Total:", round(sum(m_ful.values()), 1))
print("  Unmet:    ", {k: round(v, 1) for k, v in m_unm.items()}, "Total:", round(sum(m_unm.values()), 1))
print("NET RECOVERY (MILP - Greedy):")
for prio in ["critical", "high", "medium", "low"]:
    diff_ful = m_ful[prio] - g_ful[prio]
    diff_unm = g_unm[prio] - m_unm[prio]
    print(f"  {prio.capitalize():8s}: Fulfilled diff = {diff_ful:+.1f} t, Unmet reduced = {diff_unm:+.1f} t")
net_ful = sum(m_ful.values()) - sum(g_ful.values())
print(f"  TOTAL   : Fulfilled diff = {net_ful:+.1f} t")

# Calculate Penalty Costs and Objective Values
# Penalty weights: critical=10000, high=5000, medium=2000, low=1000
def calc_penalty_cost(unm):
    return sum(unm[p] * PRIORITY_PENALTIES[p] for p in PRIORITY_PENALTIES)

g_penalty = calc_penalty_cost(g_unm)
m_penalty = calc_penalty_cost(m_unm)
penalty_savings = g_penalty - m_penalty

# Total objective: Z = Empty_km * 1.0 + Penalty_Cost (weather = 0)
g_obj = greedy_kpis.total_empty_wagon_km + g_penalty
m_obj = milp_kpis.total_empty_wagon_km + m_penalty
net_obj_savings = g_obj - m_obj
pct_obj_reduction = (net_obj_savings / g_obj) * 100.0

print("\n=== OBJECTIVE AND PENALTY ARITHMETIC ===")
print(f"Greedy Empty-km : {greedy_kpis.total_empty_wagon_km:.1f} km (points: {greedy_kpis.total_empty_wagon_km:.1f})")
print(f"MILP Empty-km   : {milp_kpis.total_empty_wagon_km:.1f} km (points: {milp_kpis.total_empty_wagon_km:.1f})")
empty_km_diff = milp_kpis.total_empty_wagon_km - greedy_kpis.total_empty_wagon_km
empty_km_pct = (empty_km_diff / greedy_kpis.total_empty_wagon_km) * 100.0
print(f"Empty-km Diff   : {empty_km_diff:+.1f} km ({empty_km_pct:+.2f}%)")

print(f"\nGreedy Penalty  : {g_penalty:.1f} pts")
print(f"MILP Penalty    : {m_penalty:.1f} pts")
print(f"Penalty Savings : {penalty_savings:.1f} pts")

print(f"\nGreedy Total Z  : {g_obj:.1f} pts")
print(f"MILP Total Z    : {m_obj:.1f} pts")
print(f"Net Obj Savings : {net_obj_savings:.1f} pts ({pct_obj_reduction:.2f}% reduction)")

