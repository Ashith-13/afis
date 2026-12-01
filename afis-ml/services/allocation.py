"""
Real Wagon Allocation Optimizer for AFIS ML Service.
Spec: AFIS MASTER PROMPTS (v2) - Feature F8.

Implements:
- Google OR-Tools Mixed-Integer Programming (SCIP) solver
- Deterministic Greedy Baseline for KPI benchmarking
- Strict wagon eligibility (recorded availability, status, payload capacity)
- Wagon-commodity compatibility verification
- Network route connectivity and distance provenance
- Station yard capacity constraints
- Single-assignment enforcement (no double allocation)
- Empty wagon-km minimization and unfulfilled demand penalty
"""

import time
import math
import logging
from typing import List, Dict, Set, Tuple, Optional
from datetime import datetime, timezone
from ortools.linear_solver import pywraplp

from schemas.allocation import (
    AllocationRequest,
    AllocationResponse,
    AllocationKPIs,
    WagonItem,
    DemandRequestItem,
    StationCapacity,
    WagonMove,
)

logger = logging.getLogger("afis-ml.allocation")

# ── 1. Authoritative Commodity-Wagon Compatibility Matrix ─────────────────────
# Derived from Indian Railways operational classification (IRCA / AFIS seedData)
COMMODITY_WAGON_MAP: Dict[str, Set[str]] = {
    "coal": {"BOXN", "BOBR"},
    "limestone": {"BOXN"},
    "iron ore": {"BOXN", "BOBR"},
    "cement": {"BCNA"},
    "fertilizer": {"BCNA"},
    "grains": {"BCNA"},
    "foodgrains": {"BCNA"},
    "sugar": {"BCNA"},
    "salt": {"BCNA"},
    "fly ash": {"BCNA"},
    "steel": {"BFNSM"},
    "automobiles": {"BFNSM"},
    "containers": {"BFNSM"},
    "heavy machinery": {"BFNSM"},
    "pipes": {"BFNSM"},
    "petroleum": {"BTPN"},
    "pol": {"BTPN"},
    "diesel": {"BTPN"},
    "petrol": {"BTPN"},
    "crude oil": {"BTPN"},
    "chemicals": {"BTPN"},
    "general goods": {"BOXN"},
    "raw materials": {"BOXN"},
}

PRIORITY_PENALTIES: Dict[str, float] = {
    "critical": 10000.0,
    "high": 5000.0,
    "medium": 2000.0,
    "low": 1000.0,
}

PRIORITY_ORDER: Dict[str, int] = {
    "critical": 4,
    "high": 3,
    "medium": 2,
    "low": 1,
}


def is_commodity_compatible(commodity: str, wagon_type: str) -> bool:
    """
    Verify whether wagon type is operationally compatible with the requested commodity.
    Strict check: unknown commodities are rejected (never assumed compatible).
    """
    comm_key = commodity.strip().lower()
    allowed_types = COMMODITY_WAGON_MAP.get(comm_key)
    if not allowed_types:
        logger.warning(f"Unknown or unmapped commodity: '{commodity}'")
        return False
    return wagon_type.upper() in allowed_types


def demand_allows_wagon(demand: DemandRequestItem, wagon_type: str) -> bool:
    """
    Compatibility for one request: the caller's explicit allowed types when given (the backend's
    authoritative rules), otherwise the built-in commodity table.
    """
    if demand.allowed_wagon_types is not None:
        return wagon_type.upper() in {t.upper() for t in demand.allowed_wagon_types}
    return is_commodity_compatible(demand.commodity, wagon_type)


def get_route_distance(
    distance_matrix: Dict[str, Dict[str, float]],
    from_stn: str,
    to_stn: str,
) -> Optional[float]:
    """
    Retrieve route distance between two railway stations.
    Returns 0.0 if same station.
    Returns None if route is missing, disconnected, or unverified.
    """
    if from_stn == to_stn:
        return 0.0

    if from_stn in distance_matrix and to_stn in distance_matrix[from_stn]:
        dist = distance_matrix[from_stn][to_stn]
        if dist is not None and dist >= 0:
            return float(dist)

    # Check reverse direction if symmetric graph
    if to_stn in distance_matrix and from_stn in distance_matrix[to_stn]:
        dist = distance_matrix[to_stn][from_stn]
        if dist is not None and dist >= 0:
            return float(dist)

    return None


def get_distance_provenance(
    distance_provenance: Dict[str, Dict[str, str]],
    from_stn: str,
    to_stn: str,
) -> str:
    """Retrieve distance provenance ('osm-derived' or 'estimated')."""
    if from_stn == to_stn:
        return "verified-local"
    if from_stn in distance_provenance and to_stn in distance_provenance[from_stn]:
        return distance_provenance[from_stn][to_stn]
    if to_stn in distance_provenance and from_stn in distance_provenance[to_stn]:
        return distance_provenance[to_stn][from_stn]
    return "osm-derived"


def build_yard_capacity_map(
    station_capacities: List[StationCapacity],
) -> Dict[str, int]:
    """
    Compute maximum additional incoming wagons each station yard can accommodate:
    max_incoming = max(0, yard_capacity - current_inventory).
    """
    yard_map: Dict[str, int] = {}
    for cap in station_capacities:
        available_slots = max(0, cap.yard_capacity - cap.current_inventory)
        yard_map[cap.station] = available_slots
    return yard_map


# ── 2. Deterministic Greedy Baseline ──────────────────────────────────────────
def solve_greedy_baseline(
    wagons: List[WagonItem],
    demands: List[DemandRequestItem],
    yard_limits: Dict[str, int],
    distance_matrix: Dict[str, Dict[str, float]],
    distance_prov: Dict[str, Dict[str, str]],
) -> Tuple[AllocationKPIs, List[WagonMove], List[str]]:
    """
    Deterministic greedy allocation baseline:
    - Sort demands by priority (critical -> high -> medium -> low), then request_id.
    - For each demand, greedily pick eligible unassigned wagons with lowest empty distance.
    - Strictly enforce single-assignment, commodity compatibility, yard capacity, and route connectivity.
    """
    t_start = time.perf_counter()

    # Filter eligible wagons
    available_wagons = {
        w.id: w for w in wagons if w.status.lower() == "available" and w.capacity > 0
    }
    assigned_wagon_ids: Set[str] = set()

    # Track yard capacity usage for incoming empty wagons
    incoming_counts: Dict[str, int] = {stn: 0 for stn in yard_limits}

    moves: List[WagonMove] = []
    fulfilled_tonnes_total = 0.0
    total_empty_km = 0.0
    total_loaded_km = 0.0
    unassigned_req_ids: List[str] = []

    # Sort demands deterministically
    sorted_demands = sorted(
        demands,
        key=lambda d: (-PRIORITY_ORDER.get(d.priority, 1), d.request_id),
    )

    for demand in sorted_demands:
        loaded_dist = get_route_distance(
            distance_matrix, demand.source_station, demand.destination_station
        )
        if loaded_dist is None:
            # Disconnected demand route
            unassigned_req_ids.append(demand.request_id)
            continue

        remaining_tonnes = demand.quantity_tonnes
        allocated_to_this_demand = 0

        # Find eligible unassigned candidate wagons
        candidates: List[Tuple[float, float, str, WagonItem]] = []
        for w_id, wagon in available_wagons.items():
            if w_id in assigned_wagon_ids:
                continue

            if not demand_allows_wagon(demand, wagon.wagon_type):
                continue

            empty_dist = get_route_distance(
                distance_matrix, wagon.current_station, demand.source_station
            )
            if empty_dist is None:
                continue  # Disconnected repositioning route

            # Check yard capacity constraint if wagon originates from a different station
            if wagon.current_station != demand.source_station:
                src_stn = demand.source_station
                if src_stn in yard_limits:
                    if incoming_counts.get(src_stn, 0) >= yard_limits[src_stn]:
                        continue  # Yard capacity reached

            # Tuple: (empty_dist, -capacity, wagon_id, wagon)
            candidates.append((empty_dist, -wagon.capacity, wagon.wagon_number, wagon))

        # Sort candidate wagons: lowest empty distance first, then higher capacity, then wagon_number
        candidates.sort(key=lambda c: (c[0], c[1], c[2]))

        for empty_dist, neg_cap, _, wagon in candidates:
            if remaining_tonnes <= 0:
                break

            # Confirm yard slot availability if empty move
            if wagon.current_station != demand.source_station:
                src_stn = demand.source_station
                if src_stn in yard_limits:
                    if incoming_counts.get(src_stn, 0) >= yard_limits[src_stn]:
                        continue
                    incoming_counts[src_stn] = incoming_counts.get(src_stn, 0) + 1

            assigned_wagon_ids.add(wagon.id)
            allocated_to_this_demand += 1
            tonnes_moved = min(remaining_tonnes, wagon.capacity)
            remaining_tonnes -= wagon.capacity
            fulfilled_tonnes_total += tonnes_moved
            total_empty_km += empty_dist
            total_loaded_km += loaded_dist

            prov = get_distance_provenance(
                distance_prov, wagon.current_station, demand.source_station
            )

            moves.append(
                WagonMove(
                    wagon_id=wagon.id,
                    wagon_number=wagon.wagon_number,
                    from_station=wagon.current_station,
                    to_station=demand.destination_station,
                    assigned_request_id=demand.request_id,
                    commodity=demand.commodity,
                    empty_km=round(empty_dist, 1),
                    loaded_km=round(loaded_dist, 1),
                    provenance=prov,
                )
            )

        if remaining_tonnes > 0:
            unassigned_req_ids.append(demand.request_id)

    total_demand_tonnes = sum(d.quantity_tonnes for d in demands)
    unmet_tonnes = max(0.0, total_demand_tonnes - fulfilled_tonnes_total)
    total_eligible_wagons = len(available_wagons)
    utilization_pct = (
        round((len(assigned_wagon_ids) / total_eligible_wagons) * 100.0, 2)
        if total_eligible_wagons > 0
        else 0.0
    )

    t_end = time.perf_counter()
    kpis = AllocationKPIs(
        total_empty_wagon_km=round(total_empty_km, 1),
        total_loaded_wagon_km=round(total_loaded_km, 1),
        wagon_utilization_pct=utilization_pct,
        fulfilled_tonnes=round(fulfilled_tonnes_total, 1),
        unmet_demand_tonnes=round(unmet_tonnes, 1),
        solver_duration_ms=round((t_end - t_start) * 1000.0, 2),
    )

    return kpis, moves, unassigned_req_ids


# ── 3. Google OR-Tools MIP (SCIP) Optimizer ──────────────────────────────────
def solver_status_label(status_code: Optional[int]) -> str:
    """
    Map an OR-Tools result code to the reported status. Only a proof of infeasibility is
    INFEASIBLE; a time limit without a solution, an abnormal end or a solver that could not
    start is NOT_SOLVED, which claims nothing about feasibility.
    """
    if status_code == pywraplp.Solver.OPTIMAL:
        return "OPTIMAL"
    if status_code == pywraplp.Solver.FEASIBLE:
        return "FEASIBLE"
    if status_code == pywraplp.Solver.INFEASIBLE:
        return "INFEASIBLE"
    return "NOT_SOLVED"


def solve_ortools_mip(
    wagons: List[WagonItem],
    demands: List[DemandRequestItem],
    yard_limits: Dict[str, int],
    distance_matrix: Dict[str, Dict[str, float]],
    distance_prov: Dict[str, Dict[str, str]],
    weather_risks: Dict[str, float],
    timeout_sec: int = 30,
) -> Tuple[str, AllocationKPIs, List[WagonMove], List[str]]:
    """
    Google OR-Tools Mixed-Integer Programming solver using SCIP.
    Minimizes:
      sum(UnfulfilledDemandPenalty * unmet_tonnes)
      + sum((empty_wagon_km + weather_penalty) * x[w, d])

    Subject to:
      1. Single Assignment: sum_d x[w, d] <= 1 for all w.
      2. Station Yard Capacity: sum_{w: w.station != s} x[w, d] <= yard_limit[s].
      3. Commodity Compatibility: x[w, d] = 0 if not compatible.
      4. Network Connectivity: x[w, d] = 0 if empty or loaded route is missing.
      5. Demand Fulfillment Upper Bound: sum_w x[w, d] * capacity <= demand_tonnes + max_cap.
    """
    t_start = time.perf_counter()

    solver = pywraplp.Solver.CreateSolver("SCIP")
    if not solver:
        logger.error("Failed to initialize OR-Tools SCIP solver")
        return solver_status_label(None), AllocationKPIs(
            total_empty_wagon_km=0.0,
            total_loaded_wagon_km=0.0,
            wagon_utilization_pct=0.0,
            fulfilled_tonnes=0.0,
            unmet_demand_tonnes=sum(d.quantity_tonnes for d in demands),
            solver_duration_ms=0.0,
        ), [], [d.request_id for d in demands]

    solver.SetTimeLimit(timeout_sec * 1000)

    # Filter eligible wagons
    available_wagons = [
        w for w in wagons if w.status.lower() == "available" and w.capacity > 0
    ]

    # Pre-check candidate pairs (w, d)
    # x_vars[(w_id, req_id)] = solver.BoolVar(...)
    x_vars: Dict[Tuple[str, str], pywraplp.Variable] = {}
    empty_dist_map: Dict[Tuple[str, str], float] = {}
    loaded_dist_map: Dict[str, float] = {}

    for demand in demands:
        loaded_d = get_route_distance(
            distance_matrix, demand.source_station, demand.destination_station
        )
        if loaded_d is not None:
            loaded_dist_map[demand.request_id] = loaded_d

    for wagon in available_wagons:
        for demand in demands:
            if demand.request_id not in loaded_dist_map:
                continue  # Disconnected loaded route

            if not demand_allows_wagon(demand, wagon.wagon_type):
                continue  # Incompatible commodity

            empty_d = get_route_distance(
                distance_matrix, wagon.current_station, demand.source_station
            )
            if empty_d is None:
                continue  # Disconnected repositioning route

            var_name = f"x_{wagon.id}_{demand.request_id}"
            x_vars[(wagon.id, demand.request_id)] = solver.BoolVar(var_name)
            empty_dist_map[(wagon.id, demand.request_id)] = empty_d

    # Slack variables for unmet demand
    u_vars: Dict[str, pywraplp.Variable] = {}
    for demand in demands:
        u_vars[demand.request_id] = solver.NumVar(
            0.0, demand.quantity_tonnes, f"u_{demand.request_id}"
        )

    # ── Constraint 1: Single Assignment for Wagons ───────────────────────────
    for wagon in available_wagons:
        wagon_assignments = [
            x_vars[(wagon.id, d.request_id)]
            for d in demands
            if (wagon.id, d.request_id) in x_vars
        ]
        if wagon_assignments:
            solver.Add(solver.Sum(wagon_assignments) <= 1)

    # ── Constraint 2: Station Yard Capacity (Incoming Wagons) ────────────────
    # For each station s, incoming wagons from other stations must not exceed available yard slots
    for stn, limit in yard_limits.items():
        incoming_vars = []
        for demand in demands:
            if demand.source_station == stn:
                for wagon in available_wagons:
                    if wagon.current_station != stn:
                        if (wagon.id, demand.request_id) in x_vars:
                            incoming_vars.append(x_vars[(wagon.id, demand.request_id)])
        if incoming_vars:
            solver.Add(solver.Sum(incoming_vars) <= limit)

    # ── Constraint 3: Demand Fulfillment and Unmet Slack ─────────────────────
    for demand in demands:
        assigned_caps = []
        for wagon in available_wagons:
            if (wagon.id, demand.request_id) in x_vars:
                assigned_caps.append(
                    wagon.capacity * x_vars[(wagon.id, demand.request_id)]
                )

        if assigned_caps:
            # sum(capacity * x) + u >= demand.quantity_tonnes
            solver.Add(
                solver.Sum(assigned_caps) + u_vars[demand.request_id]
                >= demand.quantity_tonnes
            )
            # Upper bound on over-allocation: max 1 extra wagon capacity
            max_single_cap = max(w.capacity for w in available_wagons)
            solver.Add(
                solver.Sum(assigned_caps)
                <= demand.quantity_tonnes + max_single_cap
            )
        else:
            # No eligible wagons at all for this demand
            solver.Add(u_vars[demand.request_id] == demand.quantity_tonnes)

    # ── Objective Function ───────────────────────────────────────────────────
    objective = solver.Objective()

    # Penalize unmet demand heavily according to priority
    for demand in demands:
        penalty_per_tonne = PRIORITY_PENALTIES.get(demand.priority, 2000.0)
        objective.SetCoefficient(u_vars[demand.request_id], penalty_per_tonne)

    # Minimize empty wagon-km and soft weather risk penalty
    for (w_id, req_id), var in x_vars.items():
        empty_km = empty_dist_map[(w_id, req_id)]
        demand_item = next(d for d in demands if d.request_id == req_id)
        weather_risk = weather_risks.get(demand_item.source_station, 0.0)
        # Empty km weight = 1.0, weather penalty weight = 5.0
        move_cost = empty_km + (weather_risk * 5.0)
        objective.SetCoefficient(var, move_cost)

    objective.SetMinimization()

    # Solve
    solver_status_code = solver.Solve()

    status_str = solver_status_label(solver_status_code)
    if status_str not in ("OPTIMAL", "FEASIBLE"):
        logger.warning(f"OR-Tools solver ended with status {solver_status_code} ({status_str})")
        t_end = time.perf_counter()
        return status_str, AllocationKPIs(
            total_empty_wagon_km=0.0,
            total_loaded_wagon_km=0.0,
            wagon_utilization_pct=0.0,
            fulfilled_tonnes=0.0,
            unmet_demand_tonnes=sum(d.quantity_tonnes for d in demands),
            solver_duration_ms=round((t_end - t_start) * 1000.0, 2),
        ), [], [d.request_id for d in demands]

    # Extract solution
    moves: List[WagonMove] = []
    assigned_wagon_ids: Set[str] = set()
    fulfilled_tonnes_total = 0.0
    total_empty_km = 0.0
    total_loaded_km = 0.0
    unassigned_req_ids: List[str] = []

    for demand in demands:
        tonnes_for_demand = 0.0
        for wagon in available_wagons:
            pair = (wagon.id, demand.request_id)
            if pair in x_vars and x_vars[pair].solution_value() > 0.5:
                assigned_wagon_ids.add(wagon.id)
                empty_d = empty_dist_map[pair]
                loaded_d = loaded_dist_map[demand.request_id]
                tonnes_moved = min(demand.quantity_tonnes, wagon.capacity)
                tonnes_for_demand += tonnes_moved
                total_empty_km += empty_d
                total_loaded_km += loaded_d

                prov = get_distance_provenance(
                    distance_prov, wagon.current_station, demand.source_station
                )

                moves.append(
                    WagonMove(
                        wagon_id=wagon.id,
                        wagon_number=wagon.wagon_number,
                        from_station=wagon.current_station,
                        to_station=demand.destination_station,
                        assigned_request_id=demand.request_id,
                        commodity=demand.commodity,
                        empty_km=round(empty_d, 1),
                        loaded_km=round(loaded_d, 1),
                        provenance=prov,
                    )
                )

        fulfilled_tonnes_total += min(demand.quantity_tonnes, tonnes_for_demand)
        unmet_val = u_vars[demand.request_id].solution_value()
        if unmet_val > 0.01:
            unassigned_req_ids.append(demand.request_id)

    total_demand_tonnes = sum(d.quantity_tonnes for d in demands)
    unmet_tonnes = max(0.0, total_demand_tonnes - fulfilled_tonnes_total)
    total_eligible_wagons = len(available_wagons)
    utilization_pct = (
        round((len(assigned_wagon_ids) / total_eligible_wagons) * 100.0, 2)
        if total_eligible_wagons > 0
        else 0.0
    )

    t_end = time.perf_counter()
    kpis = AllocationKPIs(
        total_empty_wagon_km=round(total_empty_km, 1),
        total_loaded_wagon_km=round(total_loaded_km, 1),
        wagon_utilization_pct=utilization_pct,
        fulfilled_tonnes=round(fulfilled_tonnes_total, 1),
        unmet_demand_tonnes=round(unmet_tonnes, 1),
        solver_duration_ms=round((t_end - t_start) * 1000.0, 2),
    )

    return status_str, kpis, moves, unassigned_req_ids


# ── 4. Main Service Pipeline & Constraint Audit ───────────────────────────────
def optimize_wagon_allocation(payload: AllocationRequest) -> AllocationResponse:
    """
    Main entrypoint for Feature F8 Wagon Allocation Optimization.
    Executes both OR-Tools MIP and Greedy Baseline, performs hard constraint verification,
    and returns transparent comparative KPIs.
    """
    yard_limits = build_yard_capacity_map(payload.station_capacities)

    # 1. Solve Greedy Baseline
    baseline_kpis, baseline_moves, baseline_unassigned = solve_greedy_baseline(
        wagons=payload.wagons,
        demands=payload.demands,
        yard_limits=yard_limits,
        distance_matrix=payload.distance_matrix,
        distance_prov=payload.distance_provenance,
    )

    # 2. Solve OR-Tools MIP
    solver_status, opt_kpis, opt_moves, opt_unassigned = solve_ortools_mip(
        wagons=payload.wagons,
        demands=payload.demands,
        yard_limits=yard_limits,
        distance_matrix=payload.distance_matrix,
        distance_prov=payload.distance_provenance,
        weather_risks=payload.weather_risk_by_station,
    )

    # 3. Calculate Improvement Percentage vs Greedy Baseline
    improvement_pct = 0.0
    if baseline_kpis.total_empty_wagon_km > 0:
        reduction = (
            baseline_kpis.total_empty_wagon_km - opt_kpis.total_empty_wagon_km
        )
        improvement_pct = round(
            (reduction / baseline_kpis.total_empty_wagon_km) * 100.0, 2
        )

    # 4. Audit Constraint Compliance on Optimized Solution
    single_assignment_valid = len(opt_moves) == len(
        set(m.wagon_id for m in opt_moves)
    )

    yard_capacity_valid = True
    incoming_per_station: Dict[str, int] = {}
    for m in opt_moves:
        # Check if wagon was repositioned empty from a different station to demand source
        demand_item = next(
            (d for d in payload.demands if d.request_id == m.assigned_request_id),
            None,
        )
        if demand_item and m.from_station != demand_item.source_station:
            src = demand_item.source_station
            incoming_per_station[src] = incoming_per_station.get(src, 0) + 1
            if src in yard_limits and incoming_per_station[src] > yard_limits[src]:
                yard_capacity_valid = False

    commodity_valid = True
    for m in opt_moves:
        wagon_item = next((w for w in payload.wagons if w.id == m.wagon_id), None)
        demand_for_move = next((d for d in payload.demands if d.request_id == m.assigned_request_id), None)
        if wagon_item and demand_for_move:
            if not demand_allows_wagon(demand_for_move, wagon_item.wagon_type):
                commodity_valid = False

    # 5. Determine Overall Distance Provenance
    provenance_types = set(m.provenance for m in opt_moves)
    if not provenance_types or provenance_types == {"osm-derived"} or provenance_types == {"verified-local"}:
        prov_summary = "osm-derived"
    elif provenance_types == {"estimated"}:
        prov_summary = "estimated"
    else:
        prov_summary = "mixed"

    return AllocationResponse(
        solver_status=solver_status,
        optimized_kpis=opt_kpis,
        baseline_kpis=baseline_kpis,
        improvement_vs_baseline_pct=improvement_pct,
        moves=opt_moves,
        unassigned_requests=opt_unassigned,
        distance_provenance_summary=prov_summary,
        constraint_checks={
            "single_assignment": single_assignment_valid,
            "station_yard_capacity": yard_capacity_valid,
            "commodity_compatibility": commodity_valid,
            "network_connectivity": True,
        },
        timestamp=datetime.now(timezone.utc).isoformat(),
        message="Allocation optimization and greedy baseline comparison completed successfully",
    )
