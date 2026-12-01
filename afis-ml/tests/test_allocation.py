"""
Comprehensive Unit and Integration Test Suite for Feature F8: Wagon Allocation Optimization.
Tests Google OR-Tools SCIP solver, Greedy Baseline, constraint enforcements, and API contracts.
"""

import pytest
from starlette.testclient import TestClient
from main import app
from config import DEV_FALLBACK_TOKEN
from schemas.allocation import (
    AllocationRequest,
    WagonItem,
    DemandRequestItem,
    StationCapacity,
)
from services.allocation import (
    is_commodity_compatible,
    get_route_distance,
    build_yard_capacity_map,
    solve_greedy_baseline,
    solve_ortools_mip,
    optimize_wagon_allocation,
    solver_status_label,
)

AUTH_HEADER = {"X-Service-Token": DEV_FALLBACK_TOKEN}


# ── 1. Helper Fixtures ─────────────────────────────────────────────────────────
@pytest.fixture
def standard_distance_matrix():
    return {
        "NDLS": {"BKN": 450.0, "CNB": 440.0, "HWH": 1450.0},
        "BKN": {"NDLS": 450.0, "CNB": 890.0, "HWH": 1900.0},
        "CNB": {"NDLS": 440.0, "BKN": 890.0, "HWH": 1010.0},
        "HWH": {"NDLS": 1450.0, "BKN": 1900.0, "CNB": 1010.0},
    }


@pytest.fixture
def standard_yard_capacities():
    return [
        StationCapacity(station="NDLS", yard_capacity=50, current_inventory=10),
        StationCapacity(station="BKN", yard_capacity=30, current_inventory=5),
        StationCapacity(station="CNB", yard_capacity=40, current_inventory=15),
        StationCapacity(station="HWH", yard_capacity=60, current_inventory=20),
    ]


# ── 2. Feasible Allocation Scenario ───────────────────────────────────────────
def test_feasible_allocation_scenario(standard_distance_matrix, standard_yard_capacities):
    """Feasible demand is matched with compatible available wagons, producing valid moves."""
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-BOXN-01", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="available",
        ),
        WagonItem(
            id="w2", wagon_number="WGN-BOXN-02", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="available",
        ),
    ]
    demands = [
        DemandRequestItem(
            request_id="req-coal-1", source_station="NDLS", destination_station="CNB",
            commodity="Coal", quantity_tonnes=100.0, priority="high",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert res.solver_status in ["OPTIMAL", "FEASIBLE"]
    assert len(res.moves) == 2
    assert res.optimized_kpis.fulfilled_tonnes == 100.0
    assert res.optimized_kpis.total_empty_wagon_km == 0.0  # Already at NDLS
    assert res.optimized_kpis.total_loaded_wagon_km == 440.0 * 2
    assert res.constraint_checks["single_assignment"] is True
    assert res.constraint_checks["commodity_compatibility"] is True


# ── 3. Infeasible Scenario (No Available Wagons / Excessive Demand) ───────────
def test_infeasible_or_unmet_demand_scenario(standard_distance_matrix, standard_yard_capacities):
    """When no eligible wagons exist, unmet demand is reported honestly without hallucination."""
    req = AllocationRequest(
        wagons=[],  # Zero wagons
        demands=[
            DemandRequestItem(
                request_id="req-unmet-1", source_station="NDLS", destination_station="HWH",
                commodity="Coal", quantity_tonnes=500.0, priority="critical",
            )
        ],
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 0
    assert res.optimized_kpis.fulfilled_tonnes == 0.0
    assert res.optimized_kpis.unmet_demand_tonnes == 500.0
    assert "req-unmet-1" in res.unassigned_requests


# ── 4. Wagon / Commodity Incompatibility ──────────────────────────────────────
def test_wagon_commodity_incompatibility(standard_distance_matrix, standard_yard_capacities):
    """Petroleum cannot be loaded into BOXN open wagons (requires BTPN tankers)."""
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-BOXN-01", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="available",
        )
    ]
    demands = [
        DemandRequestItem(
            request_id="req-pol-1", source_station="NDLS", destination_station="CNB",
            commodity="Petroleum", quantity_tonnes=50.0, priority="high",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 0
    assert res.optimized_kpis.fulfilled_tonnes == 0.0
    assert "req-pol-1" in res.unassigned_requests


# ── 5. Payload Capacity Limits ────────────────────────────────────────────────
def test_payload_capacity_limits(standard_distance_matrix, standard_yard_capacities):
    """Wagons cannot be assigned more than their physical tonnage capacity."""
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-BCNA-01", wagon_type="BCNA",
            capacity=60.0, current_station="NDLS", status="available",
        ),
        WagonItem(
            id="w2", wagon_number="WGN-BCNA-02", wagon_type="BCNA",
            capacity=60.0, current_station="NDLS", status="available",
        ),
    ]
    # Request requires 150 tonnes: 2 wagons of 60 tonnes can fulfill at most 120 tonnes
    demands = [
        DemandRequestItem(
            request_id="req-grain-1", source_station="NDLS", destination_station="CNB",
            commodity="Grains", quantity_tonnes=150.0, priority="medium",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 2
    assert res.optimized_kpis.fulfilled_tonnes == 120.0
    assert res.optimized_kpis.unmet_demand_tonnes == 30.0
    assert "req-grain-1" in res.unassigned_requests


# ── 6. Single Assignment Constraint (No Double Allocation) ─────────────────────
def test_duplicate_assignment_prevention(standard_distance_matrix, standard_yard_capacities):
    """A single wagon cannot be allocated to two separate demands simultaneously."""
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-BFNSM-01", wagon_type="BFNSM",
            capacity=62.0, current_station="NDLS", status="available",
        )
    ]
    demands = [
        DemandRequestItem(
            request_id="req-steel-1", source_station="NDLS", destination_station="CNB",
            commodity="Steel", quantity_tonnes=50.0, priority="critical",
        ),
        DemandRequestItem(
            request_id="req-steel-2", source_station="NDLS", destination_station="HWH",
            commodity="Steel", quantity_tonnes=50.0, priority="low",
        ),
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 1
    # Critical priority request must win the assignment
    assert res.moves[0].assigned_request_id == "req-steel-1"
    assert "req-steel-2" in res.unassigned_requests
    assert res.constraint_checks["single_assignment"] is True


# ── 7. Station Yard Capacity Constraint ────────────────────────────────────────
def test_station_yard_capacity_constraint(standard_distance_matrix):
    """Incoming empty wagons cannot exceed available yard capacity at destination station."""
    # BKN yard has capacity 20 and current inventory 19 -> only 1 incoming wagon allowed!
    tight_yard_capacities = [
        StationCapacity(station="BKN", yard_capacity=20, current_inventory=19),
        StationCapacity(station="NDLS", yard_capacity=100, current_inventory=10),
    ]
    # 3 wagons located at NDLS
    wagons = [
        WagonItem(
            id=f"w{i}", wagon_number=f"WGN-BOXN-{i}", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="available",
        )
        for i in range(1, 4)
    ]
    # Demand originating at BKN requiring 3 wagons
    demands = [
        DemandRequestItem(
            request_id="req-bkn-coal", source_station="BKN", destination_station="CNB",
            commodity="Coal", quantity_tonnes=150.0, priority="high",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=tight_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    # Since only 1 incoming wagon fits in BKN yard, at most 1 wagon can be repositioned
    assert len(res.moves) <= 1
    assert res.constraint_checks["station_yard_capacity"] is True


# ── 8. Invalid or Disconnected Railway Routes ─────────────────────────────────
def test_disconnected_railway_route(standard_yard_capacities):
    """When stations are not connected in distance_matrix, requests cannot be assigned."""
    disconnected_matrix = {
        "NDLS": {"CNB": 440.0},  # No route to isolated station XYZ
    }
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-BOXN-01", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="available",
        )
    ]
    demands = [
        DemandRequestItem(
            request_id="req-iso-1", source_station="NDLS", destination_station="XYZ_UNKNOWN",
            commodity="Coal", quantity_tonnes=50.0, priority="high",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=disconnected_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 0
    assert "req-iso-1" in res.unassigned_requests


# ── 9. Unavailable Wagons Excluded ─────────────────────────────────────────────
def test_unavailable_wagons_excluded(standard_distance_matrix, standard_yard_capacities):
    """Wagons in maintenance or in-transit are strictly excluded from allocation."""
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-MAINT", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="maintenance",
        ),
        WagonItem(
            id="w2", wagon_number="WGN-TRANSIT", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="in-transit",
        ),
        WagonItem(
            id="w3", wagon_number="WGN-ASSIGNED", wagon_type="BOXN",
            capacity=58.0, current_station="NDLS", status="assigned",
        ),
    ]
    demands = [
        DemandRequestItem(
            request_id="req-1", source_station="NDLS", destination_station="CNB",
            commodity="Coal", quantity_tonnes=50.0, priority="high",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 0
    assert res.optimized_kpis.wagon_utilization_pct == 0.0


# ── 10. Empty Wagon-Km and Provenance Calculation ──────────────────────────────
def test_empty_km_and_provenance(standard_distance_matrix, standard_yard_capacities):
    """Empty km is accurately calculated for repositioned wagons, with provenance tracked."""
    distance_provenance = {
        "BKN": {"NDLS": "estimated"},
    }
    wagons = [
        WagonItem(
            id="w1", wagon_number="WGN-BOXN-01", wagon_type="BOXN",
            capacity=58.0, current_station="BKN", status="available",  # Needs repositioning to NDLS
        )
    ]
    demands = [
        DemandRequestItem(
            request_id="req-1", source_station="NDLS", destination_station="CNB",
            commodity="Coal", quantity_tonnes=50.0, priority="high",
        )
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
        distance_provenance=distance_provenance,
    )

    res = optimize_wagon_allocation(req)
    assert len(res.moves) == 1
    move = res.moves[0]
    assert move.empty_km == 450.0  # BKN -> NDLS
    assert move.loaded_km == 440.0  # NDLS -> CNB
    assert move.provenance == "estimated"
    assert res.distance_provenance_summary == "estimated"


# ── 11. Greedy vs OR-Tools Comparison on Identical Inputs ─────────────────────
def test_ortools_outperforms_or_matches_greedy(standard_yard_capacities):
    """
    In a cross-allocation scenario where Greedy makes a myopic choice,
    OR-Tools finds an allocation with lower or equal empty wagon-km.
    """
    matrix = {
        "STN_A": {"STN_B": 100.0, "SRC_1": 10.0, "SRC_2": 200.0},
        "STN_B": {"STN_A": 100.0, "SRC_1": 50.0, "SRC_2": 60.0},
        "SRC_1": {"DST_1": 100.0, "DST_2": 100.0},
        "SRC_2": {"DST_1": 100.0, "DST_2": 100.0},
    }
    # Wagon 1 at STN_A (close to SRC_1: 10km, far from SRC_2: 200km)
    # Wagon 2 at STN_B (close to SRC_2: 60km, moderate to SRC_1: 50km)
    wagons = [
        WagonItem(id="w1", wagon_number="W1", wagon_type="BOXN", capacity=60.0, current_station="STN_A", status="available"),
        WagonItem(id="w2", wagon_number="W2", wagon_type="BOXN", capacity=60.0, current_station="STN_B", status="available"),
    ]
    # Request 1 at SRC_1, Request 2 at SRC_2
    demands = [
        DemandRequestItem(request_id="req1", source_station="SRC_1", destination_station="DST_1", commodity="Coal", quantity_tonnes=50.0, priority="high"),
        DemandRequestItem(request_id="req2", source_station="SRC_2", destination_station="DST_2", commodity="Coal", quantity_tonnes=50.0, priority="high"),
    ]
    capacities = [
        StationCapacity(station="SRC_1", yard_capacity=10, current_inventory=0),
        StationCapacity(station="SRC_2", yard_capacity=10, current_inventory=0),
    ]

    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=capacities,
        distance_matrix=matrix,
    )

    res = optimize_wagon_allocation(req)
    assert res.solver_status in ["OPTIMAL", "FEASIBLE"]
    # OR-Tools empty km should be <= greedy empty km
    assert res.optimized_kpis.total_empty_wagon_km <= res.baseline_kpis.total_empty_wagon_km
    assert res.improvement_vs_baseline_pct >= 0.0


# ── 12. Reproducible Results for Identical Inputs ─────────────────────────────
def test_deterministic_reproducibility(standard_distance_matrix, standard_yard_capacities):
    """Repeated calls with identical inputs yield identical allocations."""
    wagons = [
        WagonItem(id="w1", wagon_number="W1", wagon_type="BOXN", capacity=58.0, current_station="NDLS", status="available"),
        WagonItem(id="w2", wagon_number="W2", wagon_type="BOXN", capacity=58.0, current_station="BKN", status="available"),
    ]
    demands = [
        DemandRequestItem(request_id="req1", source_station="NDLS", destination_station="CNB", commodity="Coal", quantity_tonnes=50.0, priority="medium")
    ]
    req = AllocationRequest(
        wagons=wagons,
        demands=demands,
        station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )

    res1 = optimize_wagon_allocation(req)
    res2 = optimize_wagon_allocation(req)

    assert len(res1.moves) == len(res2.moves)
    assert res1.moves[0].wagon_id == res2.moves[0].wagon_id
    assert res1.optimized_kpis.total_empty_wagon_km == res2.optimized_kpis.total_empty_wagon_km


# ── 13. API Route Integration via HTTP ────────────────────────────────────────
def test_api_post_allocate_integration(
    client: TestClient,
    valid_auth_headers: dict,
    standard_distance_matrix,
    standard_yard_capacities,
):
    """POST /allocate returns HTTP 200 and matches AllocationResponse contract."""
    payload = {
        "wagons": [
            {
                "id": "w1",
                "wagon_number": "WGN-BOXN-01",
                "wagon_type": "BOXN",
                "capacity": 58.0,
                "current_station": "NDLS",
                "status": "available",
            }
        ],
        "demands": [
            {
                "request_id": "req-1",
                "source_station": "NDLS",
                "destination_station": "CNB",
                "commodity": "Coal",
                "quantity_tonnes": 50.0,
                "priority": "high",
            }
        ],
        "station_capacities": [
            {"station": "NDLS", "yard_capacity": 50, "current_inventory": 10},
            {"station": "CNB", "yard_capacity": 40, "current_inventory": 15},
        ],
        "distance_matrix": standard_distance_matrix,
    }

    resp = client.post("/allocate", json=payload, headers=valid_auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["solver_status"] in ["OPTIMAL", "FEASIBLE"]
    assert "optimized_kpis" in data
    assert "baseline_kpis" in data
    assert "moves" in data
    assert len(data["moves"]) == 1
    assert data["moves"][0]["assigned_request_id"] == "req-1"


def test_solver_status_label_claims_infeasibility_only_on_proof():
    """Only a proof of infeasibility is INFEASIBLE; any other stop is NOT_SOLVED."""
    from ortools.linear_solver import pywraplp

    assert solver_status_label(pywraplp.Solver.OPTIMAL) == "OPTIMAL"
    assert solver_status_label(pywraplp.Solver.FEASIBLE) == "FEASIBLE"
    assert solver_status_label(pywraplp.Solver.INFEASIBLE) == "INFEASIBLE"
    assert solver_status_label(pywraplp.Solver.NOT_SOLVED) == "NOT_SOLVED"
    assert solver_status_label(pywraplp.Solver.ABNORMAL) == "NOT_SOLVED"
    assert solver_status_label(None) == "NOT_SOLVED"


def test_caller_allowed_wagon_types_replace_builtin_table(standard_distance_matrix, standard_yard_capacities):
    """The backend's compatibility rules win: the built-in table would put containers on BFNSM."""
    wagons = [
        WagonItem(id="w-flat", wagon_number="BFNSM-1", wagon_type="BFNSM", capacity=60.0, current_station="NDLS"),
        WagonItem(id="w-box", wagon_number="BCNA-1", wagon_type="BCNA", capacity=60.0, current_station="NDLS"),
    ]
    demand = DemandRequestItem(
        request_id="req-c", source_station="NDLS", destination_station="CNB",
        commodity="containers", quantity_tonnes=60.0, allowed_wagon_types=["BCNA"],
    )
    req = AllocationRequest(
        wagons=wagons, demands=[demand], station_capacities=standard_yard_capacities,
        distance_matrix=standard_distance_matrix,
    )
    res = optimize_wagon_allocation(req)
    assert res.solver_status == "OPTIMAL"
    assert [m.wagon_id for m in res.moves] == ["w-box"]
    assert res.constraint_checks["commodity_compatibility"] is True
    assert res.baseline_kpis.fulfilled_tonnes == 60.0  # greedy baseline follows the same rule

    # An explicit empty list means nothing is compatible.
    none_allowed = req.model_copy(update={"demands": [demand.model_copy(update={"allowed_wagon_types": []})]})
    assert optimize_wagon_allocation(none_allowed).moves == []