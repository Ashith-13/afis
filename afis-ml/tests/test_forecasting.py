"""
Unit and integration tests for AFIS Demand Forecasting Engine (Feature F4).
Validates:
- Seasonal-Naive, ETS, and SARIMAX predictions
- Zero-safe MAPE calculation
- Rolling-origin backtest evaluation
- Insufficient data detection (< 6 points)
- Short series handling (6 <= n < 24 points marked low_confidence)
- Prediction intervals (80% and 95%)
- POST /forecast and POST /train API endpoints
"""

import numpy as np
from fastapi.testclient import TestClient

from services.forecasting import (
    calculate_zero_safe_mape,
    predict_seasonal_naive,
    predict_ets,
    predict_sarimax,
    generate_forecast,
    train_and_evaluate,
)
from schemas.forecast import TimeSeriesPoint


def test_zero_safe_mape_handles_exact_match():
    """Identical actuals and predictions must yield 0.0% MAPE."""
    actuals = np.array([100.0, 200.0, 300.0])
    predictions = np.array([100.0, 200.0, 300.0])
    mape = calculate_zero_safe_mape(actuals, predictions)
    assert mape == 0.0


def test_zero_safe_mape_handles_zeros_safely():
    """Actuals containing zero values must not produce division by zero or NaN."""
    actuals = np.array([0.0, 100.0, 0.0, 200.0])
    predictions = np.array([0.0, 110.0, 10.0, 190.0])
    mape = calculate_zero_safe_mape(actuals, predictions)
    assert not np.isnan(mape)
    assert not np.isinf(mape)
    assert mape >= 0.0


def test_predict_seasonal_naive_length_and_non_negative():
    """Seasonal-Naive produces correct horizon length and non-negative values."""
    history = np.array([100, 120, 110, 130, 140, 150, 160, 170, 180, 190, 200, 210, 220])
    preds = predict_seasonal_naive(history, horizon=6)
    assert len(preds) == 6
    assert all(p >= 0.0 for p in preds)


def test_predict_ets_length_and_non_negative():
    """ETS produces valid point forecasts."""
    history = np.array([100.0 + 5.0 * i + (10.0 if i % 12 == 0 else 0.0) for i in range(18)])
    preds = predict_ets(history, horizon=4)
    assert len(preds) == 4
    assert all(p >= 0.0 for p in preds)


def test_predict_sarimax_with_long_series():
    """SARIMAX produces point forecasts and standard errors on series >= 24."""
    history = np.array([1000.0 + 20.0 * i + 100.0 * np.sin(2 * np.pi * i / 12) for i in range(36)])
    preds, se = predict_sarimax(history, horizon=3)
    assert len(preds) == 3
    assert len(se) == 3
    assert all(p >= 0.0 for p in preds)
    assert all(s > 0.0 for s in se)


def test_forecast_insufficient_data():
    """Series with fewer than 6 points returns explicit insufficient_data status."""
    history = [
        TimeSeriesPoint(date=f"2025-0{i+1}-01", value=float(100 + i * 10))
        for i in range(4)  # 4 points < 6
    ]
    res = generate_forecast("Mumbai:Coal", history, horizon=3)
    assert res.status == "insufficient_data"
    assert res.confidence_score is None
    assert res.low_confidence is True
    assert len(res.points) == 0
    assert "Insufficient historical observations" in res.message


def test_forecast_short_series_marks_low_confidence():
    """Series with 6 <= n < 24 points succeeds but flags low_confidence=True."""
    history = [
        TimeSeriesPoint(date=f"2025-{(i%12)+1:02d}-01", value=float(500 + i * 25))
        for i in range(14)  # 14 points
    ]
    res = generate_forecast("Surat:Steel", history, horizon=3)
    assert res.status == "success"
    assert res.low_confidence is True
    assert res.chosen_model in ["seasonal_naive", "ets"]
    assert len(res.points) == 3
    assert res.confidence_score is not None
    assert res.confidence_score > 0.0
    assert res.backtest_metrics is not None


def test_forecast_long_series_evaluates_sarimax():
    """Series with >= 24 points produces full rolling backtest and confidence intervals."""
    history = [
        TimeSeriesPoint(
            date=f"{2023 + i // 12}-{(i % 12) + 1:02d}-01",
            value=float(1000 + 15 * i + 120 * np.sin(2 * np.pi * (i % 12) / 12)),
        )
        for i in range(36)  # 36 monthly points
    ]
    res = generate_forecast("Delhi:Coal", history, horizon=4)
    assert res.status == "success"
    assert res.low_confidence is False
    assert len(res.points) == 4
    assert res.backtest_metrics.folds >= 2

    # Check intervals
    for pt in res.points:
        assert pt.predicted >= 0.0
        assert pt.lower80 is not None and pt.upper80 is not None
        assert pt.lower80 <= pt.predicted <= pt.upper80
        assert pt.lower95 is not None and pt.upper95 is not None
        assert pt.lower95 <= pt.predicted <= pt.upper95


def test_train_and_evaluate_returns_metrics():
    """train_and_evaluate selects best model and returns backtest metrics."""
    history = [
        TimeSeriesPoint(date=f"2025-{(i%12)+1:02d}-01", value=float(800 + i * 20))
        for i in range(12)
    ]
    train_res = train_and_evaluate("Nagpur:Iron_Ore", history)
    assert train_res.status == "success"
    assert train_res.selected_model in ["seasonal_naive", "ets"]
    assert train_res.metrics.folds >= 1


def test_api_post_forecast_integration(client: TestClient, valid_auth_headers: dict):
    """POST /forecast API integration test."""
    payload = {
        "series_key": "Mumbai:Coal",
        "history": [
            {"date": f"2025-{i+1:02d}-01", "value": 1000.0 + i * 50.0}
            for i in range(12)
        ],
        "horizon": 3,
        "candidate_models": ["seasonal_naive", "ets"],
    }
    response = client.post("/forecast", json=payload, headers=valid_auth_headers)
    assert response.status_code == 200

    data = response.json()
    assert data["series_key"] == "Mumbai:Coal"
    assert data["status"] == "success"
    assert len(data["points"]) == 3
    assert data["confidence_score"] is not None
    assert data["backtest_metrics"] is not None


def test_api_post_train_integration(client: TestClient, valid_auth_headers: dict):
    """POST /train API integration test."""
    payload = {
        "series_key": "Chennai:Cement",
        "history": [
            {"date": f"2025-{i+1:02d}-01", "value": 500.0 + i * 30.0}
            for i in range(8)
        ],
    }
    response = client.post("/train", json=payload, headers=valid_auth_headers)
    assert response.status_code == 200

    data = response.json()
    assert data["series_key"] == "Chennai:Cement"
    assert data["status"] == "success"
    assert data["selected_model"] in ["seasonal_naive", "ets"]
    assert "metrics" in data
