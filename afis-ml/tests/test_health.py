"""
Tests for GET /health endpoint.
"""

from fastapi.testclient import TestClient


def test_health_returns_200_and_diagnostics(client: TestClient):
    """Health endpoint must be public (no auth required) and return valid diagnostics."""
    response = client.get("/health")
    assert response.status_code == 200

    data = response.json()
    assert data["status"] == "healthy"
    assert data["service"] == "AFIS ML Service"
    assert data["version"] == "1.0.0"
    assert data["environment"] == "test"
    assert isinstance(data["uptime_seconds"], (int, float))
    assert data["uptime_seconds"] >= 0.0
    assert "python_version" in data
    assert "timestamp" in data


def test_health_live_returns_200_and_alive_status(client: TestClient):
    """Liveness probe must be fast and return alive status without authentication."""
    response = client.get("/health/live")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "alive"
    assert data["service"] == "AFIS ML Service"
    assert "uptime_seconds" in data
    assert "timestamp" in data


def test_health_ready_returns_200_and_solver_checks(client: TestClient):
    """Readiness probe must verify OR-Tools SCIP solver and runtime health."""
    response = client.get("/health/ready")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ready"
    assert data["checks"]["ortools_solver"]["ready"] is True
    assert data["checks"]["ortools_solver"]["solver"] == "SCIP"
    assert data["checks"]["python_runtime"]["ready"] is True


def test_metrics_returns_prometheus_format(client: TestClient):
    """Prometheus metrics endpoint must return text/plain exposition format."""
    response = client.get("/metrics")
    assert response.status_code == 200
    assert "text/plain" in response.headers["content-type"]
    body = response.text
    assert "afis_ml_service_health" in body
    assert "afis_ml_uptime_seconds" in body
