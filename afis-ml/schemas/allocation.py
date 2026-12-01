"""
Pydantic schemas for Wagon Allocation Optimization endpoint (POST /allocate).
Defines real fleet inputs, constraints, yard capacities, and comparison KPIs against greedy baseline.
"""

from typing import List, Dict, Optional, Literal
from pydantic import BaseModel, Field


class WagonItem(BaseModel):
    """Available or repositionable wagon."""
    id: str
    wagon_number: str
    wagon_type: Literal["BOXN", "BCNA", "BFNSM", "BTPN", "BOBR"]
    capacity: float = Field(gt=0, description="Payload capacity in tonnes")
    current_station: str
    status: str = "available"


class DemandRequestItem(BaseModel):
    """Freight request needing rake / wagon allocation."""
    request_id: str
    source_station: str
    destination_station: str
    commodity: str
    quantity_tonnes: float = Field(gt=0)
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    allowed_wagon_types: Optional[List[str]] = Field(
        default=None,
        description="Wagon types the caller's compatibility rules allow for this request; when given it replaces the built-in table",
    )


class StationCapacity(BaseModel):
    """Station infrastructure limits."""
    station: str
    yard_capacity: int = Field(gt=0, description="Max simultaneous wagons accommodated")
    current_inventory: int = Field(ge=0, default=0, description="Wagons currently in yard")


class AllocationRequest(BaseModel):
    """Payload for POST /allocate."""
    wagons: List[WagonItem]
    demands: List[DemandRequestItem]
    station_capacities: List[StationCapacity]
    distance_matrix: Dict[str, Dict[str, float]] = Field(
        description="Pairwise rail network distances from rail_edges graph"
    )
    weather_risk_by_station: Dict[str, float] = Field(
        default_factory=dict,
        description="Latest ambient weather risk scores (0-100) per hub"
    )
    distance_provenance: Dict[str, Dict[str, str]] = Field(
        default_factory=dict,
        description="Provenance of network distances ('osm-derived' or 'estimated') per edge"
    )


class WagonMove(BaseModel):
    """Planned wagon repositioning or dispatch move."""
    wagon_id: str
    wagon_number: str
    from_station: str
    to_station: str
    assigned_request_id: Optional[str] = None
    commodity: Optional[str] = None
    empty_km: float = Field(ge=0)
    loaded_km: float = Field(ge=0, default=0)
    provenance: str = "osm-derived"


class AllocationKPIs(BaseModel):
    """Performance indicators for allocation plans."""
    total_empty_wagon_km: float = Field(ge=0)
    total_loaded_wagon_km: float = Field(ge=0, default=0)
    wagon_utilization_pct: float = Field(ge=0, le=100)
    fulfilled_tonnes: float = Field(ge=0)
    unmet_demand_tonnes: float = Field(ge=0)
    solver_duration_ms: float = Field(ge=0)


class AllocationResponse(BaseModel):
    """Response from POST /allocate comparing OR-Tools MIP against greedy baseline."""
    solver_status: Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "NOT_SOLVED"]
    optimized_kpis: AllocationKPIs
    baseline_kpis: AllocationKPIs
    improvement_vs_baseline_pct: float = Field(
        description="Percentage reduction in empty wagon-km achieved by MIP over greedy baseline"
    )
    moves: List[WagonMove]
    unassigned_requests: List[str] = Field(
        default_factory=list,
        description="List of demand request IDs that were unassigned or partially unmet"
    )
    distance_provenance_summary: str = Field(
        default="osm-derived",
        description="Overall distance provenance ('osm-derived', 'estimated', or 'mixed')"
    )
    constraint_checks: Dict[str, bool] = Field(
        default_factory=dict,
        description="Audit checks verifying no hard constraints were violated"
    )
    timestamp: str
    message: str = "Allocation optimization completed"
