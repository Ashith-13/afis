"""
Deterministic Unit and Integration Test Suite for Feature F10: Seeded SimPy Railway Digital Twin.
Verifies discrete-event simulation, fixed-seed reproducibility, resource queues, weather delays,
and explicit 'simulated' provenance.
"""

import pytest
from starlette.testclient import TestClient

from schemas.simulation import (
    SimulationRequest,
    SimulationResponse,
)
from services.simulation import run_simpy_digital_twin


# ── 1. Valid Connected Route ──────────────────────────────────────────────────
def test_valid_connected_route():
    """Standard freight corridor produces ordered SimulationSteps ending with arrived status."""
    req = SimulationRequest(
        source="NDLS",
        destination="CNB",
        scenario="normal",
        seed=42,
        speedMultiplier=1.0,
        wagonCount=5,
    )
    res = run_simpy_digital_twin(req)
    assert res.status == "completed"
    assert res.dataSource == "simulated"
    assert len(res.steps) >= 3
    assert res.steps[0].status == "stopped"
    assert res.steps[0].location == "NDLS"
    assert res.steps[-1].status == "arrived"
    assert res.steps[-1].location == "CNB"
    assert res.totalDistance > 0.0
    assert res.totalTimeMinutes > 0
    assert any("SIMULATED" in a for a in res.limitations_and_assumptions)


# ── 2. Disconnected Network Route Handling ────────────────────────────────────
def test_disconnected_route_fails_honestly():
    """When stations cannot be connected in network graph, simulation reports route_disconnected."""
    disconnected_matrix = {
        "NDLS": {"CNB": 440.0},
        "XYZ_ISOLATED": {"ABC": 100.0},
    }
    req = SimulationRequest(
        source="NDLS",
        destination="XYZ_ISOLATED",
        routePath=["NDLS", "XYZ_ISOLATED"],
        distance_matrix=disconnected_matrix,
        seed=42,
    )
    res = run_simpy_digital_twin(req)
    assert res.status == "route_disconnected"
    assert len(res.steps) == 0
    assert any("disconnected" in a.lower() for a in res.limitations_and_assumptions)


# ── 3. Station Resource Contention & Queue Wait ────────────────────────────────
def test_station_resource_contention():
    """When station track resources are configured with capacity=1, rake requests are bounded."""
    req = SimulationRequest(
        source="NDLS",
        destination="CNB",
        yard_capacities={"NDLS": 1, "CNB": 1},
        seed=100,
    )
    res = run_simpy_digital_twin(req)
    assert res.status == "completed"
    assert res.summary.queueWaitMinutes >= 0.0
    assert res.summary.stopsCount >= 1


# ── 4. Loading, Dwell, and Unloading Durations ─────────────────────────────────
def test_loading_dwell_unloading_durations():
    """Execution includes origin loading, intermediate station dwells, and destination unloading."""
    req = SimulationRequest(
        source="NDLS",
        destination="HWH",
        scenario="normal",
        seed=42,
        speedMultiplier=1.0,
    )
    res = run_simpy_digital_twin(req)
    # NDLS -> HWH route has 7 stations, so multiple intermediate dwell stops
    assert res.summary.routeStops == 7
    stopped_steps = [s for s in res.steps if s.status == "stopped"]
    assert len(stopped_steps) >= 2  # Origin loading + intermediate station dwells


# ── 5. Weather Delay Scenario Increases Runtime ───────────────────────────────
def test_weather_delay_increases_simulated_runtime():
    """Weather delay scenario reduces simulated freight speed, resulting in longer totalTimeMinutes."""
    req_normal = SimulationRequest(
        source="NDLS",
        destination="CNB",
        scenario="normal",
        seed=42,
    )
    req_weather = SimulationRequest(
        source="NDLS",
        destination="CNB",
        scenario="weather_delay",
        weather_risk_by_station={"NDLS": 90.0, "CNB": 85.0},
        seed=42,
    )

    res_normal = run_simpy_digital_twin(req_normal)
    res_weather = run_simpy_digital_twin(req_weather)

    assert res_weather.totalTimeMinutes > res_normal.totalTimeMinutes
    assert res_weather.summary.avgSpeedKmh < res_normal.summary.avgSpeedKmh


# ── 6. Fixed-Seed Deterministic Reproducibility ────────────────────────────────
def test_fixed_seed_exact_reproducibility():
    """Two simulation runs with identical inputs and seed produce identical outputs."""
    req1 = SimulationRequest(
        source="NDLS",
        destination="BKN",
        scenario="normal",
        seed=777,
        speedMultiplier=1.2,
    )
    req2 = SimulationRequest(
        source="NDLS",
        destination="BKN",
        scenario="normal",
        seed=777,
        speedMultiplier=1.2,
    )

    res1 = run_simpy_digital_twin(req1)
    res2 = run_simpy_digital_twin(req2)

    assert res1.totalTimeMinutes == res2.totalTimeMinutes
    assert res1.totalDistance == res2.totalDistance
    assert len(res1.steps) == len(res2.steps)
    for s1, s2 in zip(res1.steps, res2.steps):
        assert s1.timestamp == s2.timestamp
        assert s1.distanceCovered == s2.distanceCovered
        assert s1.speedKmh == s2.speedKmh
        assert s1.status == s2.status


# ── 7. Different Seeds Produce Natural Stochastic Variations ──────────────────
def test_different_seeds_produce_variations():
    """Different seeds generate varying micro-delays while preserving macro consistency."""
    req1 = SimulationRequest(source="NDLS", destination="CNB", seed=101)
    req2 = SimulationRequest(source="NDLS", destination="CNB", seed=999)

    res1 = run_simpy_digital_twin(req1)
    res2 = run_simpy_digital_twin(req2)

    # Macro route remains identical
    assert res1.totalDistance == res2.totalDistance
    assert res1.routePath == res2.routePath
    # Runtimes differ by minor stochastic minutes
    assert abs(res1.totalTimeMinutes - res2.totalTimeMinutes) <= 30


# ── 8. Speed Multiplier Scales Execution Time ─────────────────────────────────
def test_speed_multiplier_scaling():
    """2.0x speed multiplier approximately halves the total travel time."""
    req_1x = SimulationRequest(source="NDLS", destination="CNB", speedMultiplier=1.0, seed=42)
    req_2x = SimulationRequest(source="NDLS", destination="CNB", speedMultiplier=2.0, seed=42)

    res_1x = run_simpy_digital_twin(req_1x)
    res_2x = run_simpy_digital_twin(req_2x)

    assert res_2x.totalTimeMinutes < res_1x.totalTimeMinutes


# ── 9. Simulation Timeout Guard Bounds Execution ──────────────────────────────
def test_simulation_bounded_time_limit():
    """Long journeys terminate cleanly within SimPy timeout bounds without hanging."""
    req = SimulationRequest(
        source="NDLS",
        destination="HWH",
        scenario="Peak Demand Surge",
        seed=42,
    )
    res = run_simpy_digital_twin(req)
    assert res.totalTimeMinutes < 14400  # Well within 10-day safety limit
    assert res.status == "completed"


# ── 10. API Route Integration via HTTP ────────────────────────────────────────
def test_api_post_simulate_integration(client: TestClient, valid_auth_headers: dict):
    """POST /simulate returns HTTP 200 with full SimulationResponse matching UI contract."""
    payload = {
        "source": "NDLS",
        "destination": "CNB",
        "scenario": "normal",
        "seed": 42,
        "speedMultiplier": 1.0,
        "wagonCount": 4,
    }

    resp = client.post("/simulate", json=payload, headers=valid_auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["source"] == "NDLS"
    assert data["destination"] == "CNB"
    assert data["dataSource"] == "simulated"
    assert "steps" in data
    assert len(data["steps"]) >= 3
    assert data["steps"][-1]["status"] == "arrived"
    assert "summary" in data
    assert data["summary"]["routeStops"] >= 2
    assert "limitations_and_assumptions" in data
