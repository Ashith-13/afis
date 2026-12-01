"""AFIS ML Service Pydantic Schemas."""

from .health import HealthResponse
from .forecast import (
    TimeSeriesPoint,
    ForecastRequest,
    ForecastPointResult,
    BacktestMetrics,
    ForecastResponse,
    TrainRequest,
    TrainResponse,
)
from .allocation import (
    WagonItem,
    DemandRequestItem,
    StationCapacity,
    AllocationRequest,
    WagonMove,
    AllocationKPIs,
    AllocationResponse,
)
from .simulation import (
    SimulationStep,
    SimulationSummary,
    SimulationRequest,
    SimulationResponse,
)

__all__ = [
    "HealthResponse",
    "TimeSeriesPoint",
    "ForecastRequest",
    "ForecastPointResult",
    "BacktestMetrics",
    "ForecastResponse",
    "TrainRequest",
    "TrainResponse",
    "WagonItem",
    "DemandRequestItem",
    "StationCapacity",
    "AllocationRequest",
    "WagonMove",
    "AllocationKPIs",
    "AllocationResponse",
    "SimulationStep",
    "SimulationSummary",
    "SimulationRequest",
    "SimulationResponse",
]
