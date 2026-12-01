"""
Pydantic schemas for Demand Forecasting and Training endpoints.
Strictly validates time-series points, horizons, and candidate algorithms.
"""

from typing import List, Optional, Literal
from pydantic import BaseModel, Field, field_validator


class TimeSeriesPoint(BaseModel):
    """Historical observation."""
    date: str = Field(description="Date string or ISO formatted period (e.g. '2025-08-01')")
    value: float = Field(ge=0, description="Observed tonnage or booking count")


class ForecastRequest(BaseModel):
    """Payload for POST /forecast."""
    series_key: str = Field(description="Unique series key, e.g. 'Mumbai:Coal' or 'national:Steel'")
    history: List[TimeSeriesPoint] = Field(description="Chronological historical observations")
    horizon: int = Field(default=3, ge=1, le=12, description="Forecast horizon in months (1-12)")
    candidate_models: List[str] = Field(
        default=["seasonal_naive", "ets", "sarimax"],
        description="Candidate algorithms to evaluate via rolling-origin backtest"
    )

    @field_validator("history")
    @classmethod
    def validate_history_not_empty(cls, v: List[TimeSeriesPoint]) -> List[TimeSeriesPoint]:
        if not v:
            raise ValueError("History list cannot be empty")
        return v


class ForecastPointResult(BaseModel):
    """Predicted future observation with confidence intervals."""
    date: str
    predicted: float = Field(ge=0)
    lower80: Optional[float] = None
    upper80: Optional[float] = None
    lower95: Optional[float] = None
    upper95: Optional[float] = None


class BacktestMetrics(BaseModel):
    """Rolling-origin backtesting evaluation metrics."""
    mae: float = Field(ge=0, description="Mean Absolute Error")
    rmse: float = Field(ge=0, description="Root Mean Squared Error")
    mape: float = Field(ge=0, description="Mean Absolute Percentage Error (%)")
    folds: int = Field(ge=1, description="Number of evaluated rolling folds")


class ForecastResponse(BaseModel):
    """Standardized response from POST /forecast."""
    series_key: str
    chosen_model: str
    horizon: int
    points: List[ForecastPointResult]
    backtest_metrics: Optional[BacktestMetrics] = None
    confidence_score: Optional[float] = Field(
        default=None,
        description="Confidence percentage derived from 100 - MAPE (or null if insufficient data)"
    )
    low_confidence: bool = Field(
        default=False,
        description="Flagged true when series has fewer than 24 historical points"
    )
    status: Literal["success", "insufficient_data"] = Field(
        default="success",
        description="Explicit status indicator"
    )
    message: str = Field(default="Forecast generated successfully")


class TrainRequest(BaseModel):
    """Payload for POST /train."""
    series_key: str
    history: List[TimeSeriesPoint]


class TrainResponse(BaseModel):
    """Response from POST /train."""
    series_key: str
    selected_model: str
    metrics: BacktestMetrics
    trained_at: str
    status: str = "success"
    message: str = "Model trained and evaluated via rolling-origin backtesting"
