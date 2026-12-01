"""
Tests for Pydantic v2 schemas: boundary checks, validation, and error reporting.
"""

import pytest
from pydantic import ValidationError
from schemas.forecast import ForecastRequest, TimeSeriesPoint
from schemas.allocation import AllocationRequest, WagonItem, DemandRequestItem, StationCapacity
from schemas.simulation import SimulationRequest


def test_forecast_request_valid():
    """Valid forecast payload passes schema validation."""
    req = ForecastRequest(
        series_key="Mumbai:Coal",
        history=[
            TimeSeriesPoint(date="2025-01-01", value=1200.5),
            TimeSeriesPoint(date="2025-02-01", value=1350.0),
        ],
        horizon=6,
    )
    assert req.series_key == "Mumbai:Coal"
    assert req.horizon == 6
    assert len(req.history) == 2


def test_forecast_request_rejects_empty_history():
    """Empty history must raise ValidationError."""
    with pytest.raises(ValidationError):
        ForecastRequest(
            series_key="Mumbai:Coal",
            history=[],
            horizon=3,
        )


def test_forecast_request_rejects_invalid_horizon():
    """Horizon outside 1-12 range must raise ValidationError."""
    with pytest.raises(ValidationError):
        ForecastRequest(
            series_key="Mumbai:Coal",
            history=[TimeSeriesPoint(date="2025-01-01", value=100)],
            horizon=0,
        )

    with pytest.raises(ValidationError):
        ForecastRequest(
            series_key="Mumbai:Coal",
            history=[TimeSeriesPoint(date="2025-01-01", value=100)],
            horizon=13,
        )


def test_allocation_request_valid():
    """Valid allocation request passes validation."""
    req = AllocationRequest(
        wagons=[
            WagonItem(
                id="w1",
                wagon_number="WGN-001",
                wagon_type="BOXN",
                capacity=58.0,
                current_station="Mumbai",
            )
        ],
        demands=[
            DemandRequestItem(
                request_id="req1",
                source_station="Mumbai",
                destination_station="Delhi",
                commodity="Coal",
                quantity_tonnes=1000.0,
            )
        ],
        station_capacities=[
            StationCapacity(station="Mumbai", yard_capacity=120, current_inventory=25)
        ],
        distance_matrix={"Mumbai": {"Delhi": 1384.0}},
    )
    assert len(req.wagons) == 1
    assert req.wagons[0].wagon_type == "BOXN"
    assert len(req.demands) == 1


def test_allocation_request_rejects_invalid_wagon_type():
    """Invalid wagon type raises ValidationError."""
    with pytest.raises(ValidationError):
        WagonItem(
            id="w1",
            wagon_number="WGN-001",
            wagon_type="INVALID_TYPE",  # Not in Literal enum
            capacity=58.0,
            current_station="Mumbai",
        )


def test_simulation_request_valid():
    """Valid simulation request passes validation."""
    req = SimulationRequest(
        source="Mumbai",
        destination="Delhi",
        seed=100,
        speedMultiplier=1.5,
        wagonCount=5,
    )
    assert req.source == "Mumbai"
    assert req.destination == "Delhi"
    assert req.seed == 100
    assert req.speedMultiplier == 1.5
    assert req.wagonCount == 5


def test_simulation_request_rejects_invalid_multiplier():
    """Speed multiplier out of range raises ValidationError."""
    with pytest.raises(ValidationError):
        SimulationRequest(source="Mumbai", destination="Delhi", speedMultiplier=0.0)
