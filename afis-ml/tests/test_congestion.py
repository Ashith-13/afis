"""
Deterministic Unit and Integration Test Suite for Feature F9: Station Congestion Calculation.
Verifies factual vs derived separation, edge cases, deduplication, and HTTP endpoints.
"""

from datetime import datetime, timezone, timedelta
import pytest
from starlette.testclient import TestClient

from schemas.congestion import (
    StationCongestionInput,
    ScheduledArrivalItem,
    ScheduledDepartureItem,
    BatchCongestionRequest,
)
from services.congestion import (
    calculate_station_congestion,
    calculate_batch_congestion,
)


def test_inventory_below_capacity():
    """Normal operations with inventory below capacity produces 'low' or 'medium' congestion."""
    inp = StationCongestionInput(
        station="NDLS",
        yard_capacity=100,
        current_inventory=30,
    )
    res = calculate_station_congestion(inp)
    assert res.status == "reliable"
    assert res.observed_inventory == 30
    assert res.reported_yard_capacity == 100
    assert res.available_capacity == 70
    assert res.congestion_index == 30.0
    assert res.congestion_level == "low"


def test_inventory_at_capacity():
    """Inventory exactly matching capacity yields 100% congestion and 'critical' level."""
    inp = StationCongestionInput(
        station="CNB",
        yard_capacity=50,
        current_inventory=50,
    )
    res = calculate_station_congestion(inp)
    assert res.status == "reliable"
    assert res.available_capacity == 0
    assert res.congestion_index == 100.0
    assert res.congestion_level == "critical"


def test_inventory_above_capacity_overflow():
    """Inventory exceeding reported capacity correctly flags overflow and critical level."""
    inp = StationCongestionInput(
        station="BKN",
        yard_capacity=40,
        current_inventory=48,  # Over-capacity
    )
    res = calculate_station_congestion(inp)
    assert res.status == "reliable"
    assert res.available_capacity == 0
    assert res.congestion_index == 100.0
    assert res.congestion_level == "critical"
    assert any("overflow condition" in r for r in res.reasons)


def test_missing_capacity_fails_honestly():
    """Missing or zero yard capacity returns insufficient_data without crashing."""
    inp_none = StationCongestionInput(station="HWH", yard_capacity=None, current_inventory=20)
    res_none = calculate_station_congestion(inp_none)
    assert res_none.status == "insufficient_data"
    assert res_none.congestion_level == "unknown"
    assert res_none.congestion_index is None

    inp_zero = StationCongestionInput(station="HWH", yard_capacity=0, current_inventory=20)
    res_zero = calculate_station_congestion(inp_zero)
    assert res_zero.status == "insufficient_data"


def test_missing_inventory_fails_honestly():
    """Missing observed inventory does not silently assume zero wagons."""
    inp = StationCongestionInput(station="PRYJ", yard_capacity=50, current_inventory=None)
    res = calculate_station_congestion(inp)
    assert res.status == "insufficient_data"
    assert res.congestion_level == "unknown"
    assert any("will not silently assume 0" in r for r in res.reasons)


def test_stale_observations_flagged():
    """Observations older than 24h are explicitly marked as stale_data."""
    old_time = (datetime.now(timezone.utc) - timedelta(hours=30)).isoformat()
    inp = StationCongestionInput(
        station="DDU",
        yard_capacity=80,
        current_inventory=40,
        observation_timestamp=old_time,
    )
    res = calculate_station_congestion(inp)
    assert res.status == "stale_data"
    assert any("older than 24 hours" in r for r in res.reasons)


def test_scheduled_vs_forecast_arrivals():
    """Scheduled arrivals carry 1.0 weight while forecast arrivals carry 0.5 weight."""
    inp = StationCongestionInput(
        station="ASN",
        yard_capacity=100,
        current_inventory=40,
        scheduled_arrivals=[
            ScheduledArrivalItem(id="arr-1", wagon_count=20, origin_station="HWH", is_forecast=False),
            ScheduledArrivalItem(id="arr-2", wagon_count=20, origin_station="GAYA", is_forecast=True),
        ],
        scheduled_departures=[
            ScheduledDepartureItem(id="dep-1", wagon_count=10, destination_station="CNB"),
        ],
    )
    res = calculate_station_congestion(inp)
    # Effective wagons = 40 + (1.0 * 20) + (0.5 * 20) - (1.0 * 10) = 40 + 20 + 10 - 10 = 60.
    # Congestion index = (60 / 100) * 100 = 60.0%
    assert res.observed_inventory == 40
    assert res.scheduled_arrivals_count == 20
    assert res.forecast_arrivals_count == 20
    assert res.scheduled_departures_count == 10
    assert res.congestion_index == 60.0
    assert res.congestion_level == "medium"


def test_duplicate_arrival_deduplication():
    """Duplicate arrival records with the same ID are deduplicated prior to aggregation."""
    inp = StationCongestionInput(
        station="GAYA",
        yard_capacity=60,
        current_inventory=20,
        scheduled_arrivals=[
            ScheduledArrivalItem(id="dup-1", wagon_count=10, origin_station="DDU"),
            ScheduledArrivalItem(id="dup-1", wagon_count=10, origin_station="DDU"),  # Duplicate
        ],
    )
    res = calculate_station_congestion(inp)
    assert res.scheduled_arrivals_count == 10
    assert any("Deduplicated 1 duplicate" in r for r in res.reasons)


def test_invalid_negative_values():
    """Negative values produce invalid_input status."""
    inp_neg_inv = StationCongestionInput(station="NDLS", yard_capacity=100, current_inventory=-5)
    assert calculate_station_congestion(inp_neg_inv).status == "invalid_input"

    inp_neg_cap = StationCongestionInput(station="NDLS", yard_capacity=-10, current_inventory=20)
    assert calculate_station_congestion(inp_neg_cap).status == "invalid_input"


def test_repeated_calculation_determinism():
    """Identical inputs produce identical congestion indices."""
    inp = StationCongestionInput(station="NDLS", yard_capacity=100, current_inventory=65)
    r1 = calculate_station_congestion(inp)
    r2 = calculate_station_congestion(inp)
    assert r1.congestion_index == r2.congestion_index
    assert r1.congestion_level == r2.congestion_level


def test_api_post_congestion_integration(client: TestClient, valid_auth_headers: dict):
    """POST /congestion returns HTTP 200 with verified StationCongestionResult."""
    payload = {
        "station": "NDLS",
        "yard_capacity": 100,
        "current_inventory": 70,
        "scheduled_arrivals": [
            {"id": "arr-101", "wagon_count": 10, "origin_station": "CNB", "is_forecast": False}
        ],
    }
    resp = client.post("/congestion", json=payload, headers=valid_auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["station"] == "NDLS"
    assert data["congestion_index"] == 80.0
    assert data["congestion_level"] == "high"
    assert data["status"] == "reliable"
    assert data["dataSource"] == "derived"


def test_api_post_congestion_batch_integration(client: TestClient, valid_auth_headers: dict):
    """POST /congestion/batch returns evaluations for multiple stations."""
    payload = {
        "stations": [
            {"station": "NDLS", "yard_capacity": 100, "current_inventory": 40},
            {"station": "CNB", "yard_capacity": 80, "current_inventory": 75},
        ]
    }
    resp = client.post("/congestion/batch", json=payload, headers=valid_auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["results"]) == 2
    assert data["results"][0]["station"] == "NDLS"
    assert data["results"][1]["station"] == "CNB"


def test_verified_zero_inventory_is_valid_observation():
    """Verified zero inventory is a valid observation and produces 0% congestion."""
    inp = StationCongestionInput(station="NDLS", yard_capacity=100, current_inventory=0)
    res = calculate_station_congestion(inp)
    assert res.status == "reliable"
    assert res.observed_inventory == 0
    assert res.congestion_index == 0.0
    assert res.congestion_level == "low"


def test_missing_inventory_unavailability():
    """Missing inventory results in insufficient_data without assuming zero wagons."""
    inp = StationCongestionInput(station="NDLS", yard_capacity=100, current_inventory=None)
    res = calculate_station_congestion(inp)
    assert res.status == "insufficient_data"
    assert res.observed_inventory is None
    assert any("will not silently assume 0" in r for r in res.reasons)


def test_stale_inventory_explicit_flag():
    """Explicitly flagged stale inventory marks evaluation as stale_data."""
    inp = StationCongestionInput(station="NDLS", yard_capacity=100, current_inventory=25, is_stale=True)
    res = calculate_station_congestion(inp)
    assert res.status == "stale_data"


def test_unknown_yard_capacity_fails_honestly():
    """Unknown yard capacity returns insufficient_data while retaining station identity."""
    inp = StationCongestionInput(station="UNKNOWN_YARD", yard_capacity=None, current_inventory=30)
    res = calculate_station_congestion(inp)
    assert res.station == "UNKNOWN_YARD"
    assert res.status == "insufficient_data"
    assert res.reported_yard_capacity is None
    assert any("cannot compute congestion denominator" in r for r in res.reasons)


def test_verified_scheduled_arrival_provenance():
    """Verified timetable schedule carries 1.0 weight."""
    inp = StationCongestionInput(
        station="CNB",
        yard_capacity=100,
        current_inventory=20,
        scheduled_arrivals=[
            ScheduledArrivalItem(
                id="sched-1",
                wagon_count=20,
                origin_station="NDLS",
                classification="scheduled",
                is_forecast=False,
                estimated_arrival="2026-10-12T12:00:00Z",
            )
        ],
    )
    res = calculate_station_congestion(inp)
    assert res.scheduled_arrivals_count == 20
    assert res.forecast_arrivals_count == 0
    assert res.unverified_arrivals_count == 0
    assert res.congestion_index == 40.0


def test_unverified_in_transit_movement_excluded():
    """In-transit movement without verified timetable schedule or forecast carries 0.0 weight."""
    inp = StationCongestionInput(
        station="CNB",
        yard_capacity=100,
        current_inventory=20,
        scheduled_arrivals=[
            ScheduledArrivalItem(
                id="unver-1",
                wagon_count=20,
                origin_station="IN-TRANSIT",
                classification="unverified",
                is_forecast=False,
                estimated_arrival=None,
            )
        ],
    )
    res = calculate_station_congestion(inp)
    assert res.scheduled_arrivals_count == 0
    assert res.forecast_arrivals_count == 0
    assert res.unverified_arrivals_count == 20
    assert res.congestion_index == 20.0
    assert any("Excluded 20 unverified in-transit wagons" in r for r in res.reasons)


def test_genuine_forecast_arrival_provenance():
    """Model-derived forecast arrival carries 0.5 weight."""
    inp = StationCongestionInput(
        station="CNB",
        yard_capacity=100,
        current_inventory=20,
        scheduled_arrivals=[
            ScheduledArrivalItem(
                id="fcst-1",
                wagon_count=20,
                origin_station="HWH",
                classification="forecast",
                is_forecast=True,
            )
        ],
    )
    res = calculate_station_congestion(inp)
    assert res.scheduled_arrivals_count == 0
    assert res.forecast_arrivals_count == 20
    assert res.unverified_arrivals_count == 0
    assert res.congestion_index == 30.0


def test_missing_schedule_information_classified_unverified():
    """Arrival lacking schedule information does not invent ETA and is handled safely."""
    inp = StationCongestionInput(
        station="PRYJ",
        yard_capacity=50,
        current_inventory=10,
        scheduled_arrivals=[
            ScheduledArrivalItem(
                id="no-sched-1",
                wagon_count=10,
                origin_station="DDU",
                classification="unverified",
                estimated_arrival=None,
            )
        ],
    )
    res = calculate_station_congestion(inp)
    assert res.unverified_arrivals_count == 10
    assert res.congestion_index == 20.0
