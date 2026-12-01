"""
Tests for service-to-service authentication middleware.
"""

from fastapi.testclient import TestClient


def test_protected_route_rejects_missing_token(client: TestClient):
    """Protected endpoints must reject requests lacking X-Service-Token."""
    endpoints = [
        ("/forecast", {"series_key": "Mumbai:Coal", "history": [{"date": "2025-01-01", "value": 100}]}),
        ("/train", {"series_key": "Mumbai:Coal", "history": [{"date": "2025-01-01", "value": 100}]}),
        ("/allocate", {"wagons": [], "demands": [], "station_capacities": [], "distance_matrix": {}}),
        ("/simulate", {"source": "Mumbai", "destination": "Delhi"}),
    ]

    for path, payload in endpoints:
        response = client.post(path, json=payload)
        # Missing required header returns 422 (FastAPI required header) or 401
        assert response.status_code in [401, 422], f"Path {path} did not reject missing token"


def test_protected_route_rejects_invalid_token(client: TestClient, invalid_auth_headers: dict):
    """Protected endpoints must return 401 Unauthorized for incorrect token."""
    response = client.post(
        "/forecast",
        json={"series_key": "Mumbai:Coal", "history": [{"date": "2025-01-01", "value": 100}]},
        headers=invalid_auth_headers,
    )
    assert response.status_code == 401
    assert "Invalid X-Service-Token" in response.json().get("detail", "")


def test_protected_route_accepts_valid_token(client: TestClient, valid_auth_headers: dict):
    """Protected endpoints must authenticate successfully with valid token."""
    response = client.post(
        "/forecast",
        json={"series_key": "Mumbai:Coal", "history": [{"date": "2025-01-01", "value": 100}]},
        headers=valid_auth_headers,
    )
    # Authenticated successfully: returns 200 with forecast response
    assert response.status_code == 200
    assert response.json()["series_key"] == "Mumbai:Coal"

    # Route in Stage 5B returns 200
    sim_response = client.post(
        "/simulate",
        json={"source": "Mumbai", "destination": "Delhi"},
        headers=valid_auth_headers,
    )
    assert sim_response.status_code == 200
