"""
AFIS Machine Learning Service — FastAPI Application Entrypoint
Spec: AFIS: FINAL PLAN + MASTER PROMPTS (v2) - Section 9
"""

import sys
import time
import logging
from datetime import datetime, timezone
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, Depends, Request, status
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError

from config import settings
from middleware.auth import verify_service_token
from schemas.health import HealthResponse
from schemas.forecast import (
    ForecastRequest,
    ForecastResponse,
    TrainRequest,
    TrainResponse,
)
from schemas.allocation import (
    AllocationRequest,
    AllocationResponse,
)
from schemas.simulation import (
    SimulationRequest,
    SimulationResponse,
)
from schemas.congestion import (
    StationCongestionInput,
    StationCongestionResult,
    BatchCongestionRequest,
    BatchCongestionResponse,
)

# --- Structured Logging Setup ---
logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="[%(asctime)s] %(levelname)s: %(message)s [service=afis-ml]",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("afis-ml")

START_TIME = 0.0


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan context manager for startup and shutdown hooks."""
    global START_TIME
    START_TIME = time.time()
    logger.info("Starting AFIS ML Service...")
    logger.info("Environment: %s", settings.ENVIRONMENT)
    logger.info("Service bind target: %s:%d", settings.HOST, settings.PORT)
    logger.info("Service Token Auth: ACTIVE (X-Service-Token header required for ML routes)")
    yield
    logger.info("Shutting down AFIS ML Service...")


app = FastAPI(
    title="AFIS Machine Learning Service",
    description="Dedicated Operations Research, Time-Series Forecasting, and Digital Twin Simulation Engine for Indian Railways Freight",
    version="1.0.0",
    docs_url="/docs" if settings.ENVIRONMENT != "production" else None,
    redoc_url="/redoc" if settings.ENVIRONMENT != "production" else None,
    lifespan=lifespan,
)

# --- CORS Configuration ---
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.BACKEND_URL, "http://localhost:5001", "http://localhost:8080"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


# --- Custom Exception Handlers ---
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    """Format Pydantic schema validation errors uniformly."""
    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "error": "Validation Error",
            "details": exc.errors(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        },
    )


# --- Endpoints ---


@app.get("/health", response_model=HealthResponse, tags=["Health"])
async def get_health() -> HealthResponse:
    """
    Public health check probe.
    Returns operational state, uptime, version, and runtime diagnostics.
    """
    uptime = time.time() - START_TIME if START_TIME > 0 else 0.0
    return HealthResponse(
        status="healthy",
        service="AFIS ML Service",
        version="1.0.0",
        environment=settings.ENVIRONMENT,
        python_version=sys.version.split()[0],
        uptime_seconds=round(uptime, 2),
        timestamp=datetime.now(timezone.utc).isoformat(),
    )


@app.get("/health/live", tags=["Health"])
async def get_health_live() -> dict:
    """
    Fast liveness probe (Section J).
    Returns HTTP 200 OK as long as the Python process and event loop are alive.
    Does not fail merely because external dependencies or heavy solvers are busy.
    """
    uptime = time.time() - START_TIME if START_TIME > 0 else 0.0
    return {
        "status": "alive",
        "service": "AFIS ML Service",
        "uptime_seconds": round(uptime, 2),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/health/ready", tags=["Health"])
async def get_health_ready() -> JSONResponse:
    """
    Readiness probe (Section J).
    Verifies runtime environment and OR-Tools SCIP solver availability.
    """
    uptime = time.time() - START_TIME if START_TIME > 0 else 0.0
    ortools_ready = False
    try:
        from ortools.linear_solver import pywraplp
        solver = pywraplp.Solver.CreateSolver("SCIP")
        ortools_ready = solver is not None
    except Exception:
        ortools_ready = False

    ready = ortools_ready
    status_code = 200 if ready else 503
    return JSONResponse(
        status_code=status_code,
        content={
            "status": "ready" if ready else "unready",
            "service": "AFIS ML Service",
            "version": "1.0.0",
            "uptime_seconds": round(uptime, 2),
            "checks": {
                "ortools_solver": {"ready": ortools_ready, "solver": "SCIP"},
                "python_runtime": {"ready": True, "version": sys.version.split()[0]},
            },
            "timestamp": datetime.now(timezone.utc).isoformat(),
        },
    )


@app.get("/metrics", tags=["Observability"])
async def get_metrics() -> PlainTextResponse:
    """
    Prometheus metrics exposition endpoint (Section J).
    Emits standard Prometheus text format metrics for scraper ingestion.
    """
    uptime = time.time() - START_TIME if START_TIME > 0 else 0.0
    lines = [
        "# HELP afis_ml_service_health Current service health gauge (1 = healthy, 0 = unhealthy)",
        "# TYPE afis_ml_service_health gauge",
        f'afis_ml_service_health{{service="afis-ml",environment="{settings.ENVIRONMENT}"}} 1',
        "# HELP afis_ml_uptime_seconds Total ML service uptime in seconds",
        "# TYPE afis_ml_uptime_seconds gauge",
        f'afis_ml_uptime_seconds{{service="afis-ml",environment="{settings.ENVIRONMENT}"}} {uptime:.2f}',
    ]
    return PlainTextResponse(
        "\n".join(lines) + "\n",
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


@app.post(
    "/forecast",
    response_model=ForecastResponse,
    dependencies=[Depends(verify_service_token)],
    tags=["Forecasting"],
)
async def post_forecast(payload: ForecastRequest) -> ForecastResponse:
    """
    Demand forecasting endpoint (Feature F4).
    Evaluates candidate models via rolling-origin backtesting and outputs point forecasts.
    """
    from services.forecasting import generate_forecast

    return generate_forecast(
        series_key=payload.series_key,
        history_points=payload.history,
        horizon=payload.horizon,
        candidate_models=payload.candidate_models,
    )


@app.post(
    "/train",
    response_model=TrainResponse,
    dependencies=[Depends(verify_service_token)],
    tags=["Forecasting"],
)
async def post_train(payload: TrainRequest) -> TrainResponse:
    """
    Model retraining and evaluation endpoint (Feature F4).
    Selects best model via rolling-origin backtesting.
    """
    from services.forecasting import train_and_evaluate

    return train_and_evaluate(
        series_key=payload.series_key,
        history_points=payload.history,
    )


@app.post(
    "/allocate",
    response_model=AllocationResponse,
    dependencies=[Depends(verify_service_token)],
    tags=["Optimization"],
)
async def post_allocate(payload: AllocationRequest) -> AllocationResponse:
    """
    Wagon allocation optimizer (Feature F8 via OR-Tools SCIP MIP).
    Requires X-Service-Token header. Minimizes empty wagon-km and benchmarks against greedy baseline.
    """
    from services.allocation import optimize_wagon_allocation

    return optimize_wagon_allocation(payload)


@app.post(
    "/simulate",
    response_model=SimulationResponse,
    dependencies=[Depends(verify_service_token)],
    tags=["Simulation"],
)
async def post_simulate(payload: SimulationRequest) -> SimulationResponse:
    """
    Digital twin discrete-event simulator (Feature F10 via SimPy).
    Requires X-Service-Token header. Executes deterministic, seeded railway journey simulation.
    """
    from services.simulation import run_simpy_digital_twin

    return run_simpy_digital_twin(payload)


@app.post(
    "/congestion",
    response_model=StationCongestionResult,
    dependencies=[Depends(verify_service_token)],
    tags=["Congestion"],
)
async def post_congestion(payload: StationCongestionInput) -> StationCongestionResult:
    """
    Deterministic station congestion calculation endpoint (Feature F9).
    Requires X-Service-Token header. Distinguishes observed facts from derived congestion metrics.
    """
    from services.congestion import calculate_station_congestion

    return calculate_station_congestion(payload)


@app.post(
    "/congestion/batch",
    response_model=BatchCongestionResponse,
    dependencies=[Depends(verify_service_token)],
    tags=["Congestion"],
)
async def post_congestion_batch(payload: BatchCongestionRequest) -> BatchCongestionResponse:
    """
    Batch station congestion calculation endpoint (Feature F9).
    Requires X-Service-Token header.
    """
    from services.congestion import calculate_batch_congestion

    return calculate_batch_congestion(payload)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host=settings.HOST, port=settings.PORT, reload=False)
