"""Health check response schema."""
from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: str = Field(default="healthy", description="Service health state")
    service: str = Field(default="AFIS ML Service", description="Service identifier")
    version: str = Field(default="1.0.0", description="Semantic service version")
    environment: str = Field(description="Active runtime environment")
    python_version: str = Field(description="Host Python runtime version")
    uptime_seconds: float = Field(description="Service uptime in seconds")
    timestamp: str = Field(description="ISO-8601 status timestamp")
