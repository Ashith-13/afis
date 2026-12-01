"""
Pydantic schemas for Station Congestion Calculation endpoint (Feature F9).
Maintains strict separation between observed facts, scheduled arrivals, forecast traffic, and derived congestion indices.
"""

from typing import List, Optional, Literal
from pydantic import BaseModel, Field


class ScheduledArrivalItem(BaseModel):
    """Arrival of wagons/rakes heading to station."""
    id: str
    wagon_count: int = Field(gt=0, description="Number of wagons in arrival")
    origin_station: str
    estimated_arrival: Optional[str] = None
    is_forecast: bool = False  # False = observed/recorded schedule, True = model-derived forecast
    classification: Literal["scheduled", "forecast", "unverified"] = "scheduled"


class ScheduledDepartureItem(BaseModel):
    """Departure of wagons/rakes leaving the station."""
    id: str
    wagon_count: int = Field(gt=0, description="Number of wagons departing")
    destination_station: str
    scheduled_departure: Optional[str] = None


class StationCongestionInput(BaseModel):
    """Inputs required for deterministic station congestion evaluation."""
    station: str
    yard_capacity: Optional[int] = Field(
        default=None, description="Reported total yard capacity in wagons"
    )
    current_inventory: Optional[int] = Field(
        default=None, description="Observed wagons physically in yard"
    )
    scheduled_arrivals: List[ScheduledArrivalItem] = Field(
        default_factory=list, description="Recorded scheduled rake/wagon arrivals"
    )
    scheduled_departures: List[ScheduledDepartureItem] = Field(
        default_factory=list, description="Recorded scheduled rake/wagon departures"
    )
    observation_timestamp: Optional[str] = None
    is_stale: bool = False


class StationCongestionResult(BaseModel):
    """Derived congestion metrics maintaining explicit provenance and failure statuses."""
    station: str
    observed_inventory: Optional[int] = None
    reported_yard_capacity: Optional[int] = None
    available_capacity: Optional[int] = None
    scheduled_arrivals_count: int = 0
    forecast_arrivals_count: int = 0
    unverified_arrivals_count: int = 0
    scheduled_departures_count: int = 0
    congestion_index: Optional[float] = Field(
        default=None, ge=0.0, le=100.0, description="Normalized congestion score 0-100"
    )
    congestion_level: Literal["low", "medium", "high", "critical", "unknown"]
    status: Literal["reliable", "insufficient_data", "stale_data", "invalid_input"]
    reasons: List[str] = Field(
        default_factory=list, description="Audit trail explaining status or limitations"
    )
    dataSource: str = "derived"


class BatchCongestionRequest(BaseModel):
    """Batch assessment request for multiple railway hubs."""
    stations: List[StationCongestionInput]


class BatchCongestionResponse(BaseModel):
    """Batch assessment response."""
    results: List[StationCongestionResult]
    timestamp: str
