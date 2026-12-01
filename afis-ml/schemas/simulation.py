"""
Pydantic schemas for Digital Twin Simulation endpoint (POST /simulate).
Guarantees exact schema compatibility with DigitalTwin.tsx and SimulationResult TypeScript model.
"""

from typing import List, Dict, Optional, Literal
from pydantic import BaseModel, Field


class SimulationStep(BaseModel):
    """Single incremental step along the simulated route."""
    step: int
    timestamp: str
    wagonId: str
    wagonNumber: str
    location: str
    progressPercent: int = Field(ge=0, le=100)
    speedKmh: float = Field(ge=0)
    distanceCovered: float = Field(ge=0)
    remainingDistance: float = Field(ge=0)
    status: Literal["moving", "stopped", "arrived"]


class SimulationSummary(BaseModel):
    """High-level metrics for the simulated rake run."""
    avgSpeedKmh: float = Field(ge=0)
    stopsCount: int = Field(ge=0)
    onTime: bool
    predictedDelay: int = Field(ge=0, description="Cumulative simulated delay in minutes")
    routeStops: int = Field(ge=1)
    queueWaitMinutes: float = Field(default=0.0, ge=0, description="Simulated resource contention queue time")


class SimulationRequest(BaseModel):
    """Payload for POST /simulate."""
    source: str
    destination: str
    scenario: Literal["normal", "Peak Demand Surge", "Route Disruption", "Fleet Rebalancing", "weather_delay"] = "normal"
    seed: int = Field(default=42, description="RNG seed for deterministic reproducibility")
    speedMultiplier: float = Field(default=1.0, ge=0.1, le=5.0)
    wagonCount: int = Field(default=3, ge=1, le=50)
    routePath: Optional[List[str]] = Field(default=None, description="Ordered station codes/names")
    totalDistance: Optional[float] = Field(default=None, gt=0)
    wagons: Optional[List[Dict[str, str]]] = Field(
        default=None,
        description="Array of real wagon descriptors [{'id': '...', 'number': '...'}]"
    )
    weather_risk_by_station: Dict[str, float] = Field(
        default_factory=dict,
        description="Ambient weather risk hazard scores (0-100) per station"
    )
    yard_capacities: Dict[str, int] = Field(
        default_factory=dict,
        description="Simulated track resource limits per station"
    )
    distance_matrix: Dict[str, Dict[str, float]] = Field(
        default_factory=dict,
        description="Pairwise distances between network hubs"
    )


class SimulationResponse(BaseModel):
    """Response matching SimulationResult TypeScript model."""
    simulationId: str
    source: str
    destination: str
    totalDistance: float
    totalTimeMinutes: int
    steps: List[SimulationStep]
    completedAt: str
    routePath: List[str]
    dataSource: str = "simulated"
    summary: SimulationSummary
    seed: int = Field(description="Seed used for this deterministic run")
    status: Literal["completed", "route_disconnected", "invalid_scenario"] = "completed"
    limitations_and_assumptions: List[str] = Field(
        default_factory=list,
        description="Explicit documentation of simulation assumptions and modeling boundaries"
    )
