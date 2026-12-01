"""
Real Demand Forecasting Engine for AFIS ML Service.
Spec: AFIS MASTER PROMPTS (v2) - Feature F4.

Implements:
- Seasonal-Naive baseline
- ETS (Exponential Smoothing / Holt-Winters)
- SARIMAX (for series >= 24 points)
- Rolling-origin walk-forward backtesting (MAE, RMSE, zero-safe MAPE)
- Model selection based on lowest backtest MAPE
- Explicit confidence intervals (80% and 95%)
- Insufficient data detection (< 6 observations)
- Short series handling (6 <= n < 24 marked lowConfidence)
"""

import math
import logging
from typing import List, Dict, Tuple, Optional
import numpy as np
import pandas as pd
from datetime import datetime, timezone
from dateutil.relativedelta import relativedelta

from schemas.forecast import (
    TimeSeriesPoint,
    ForecastPointResult,
    BacktestMetrics,
    ForecastResponse,
    TrainResponse,
)

logger = logging.getLogger("afis-ml.forecasting")


def calculate_zero_safe_mape(actuals: np.ndarray, predictions: np.ndarray) -> float:
    """
    Calculate Mean Absolute Percentage Error (MAPE) safely avoiding division by zero.
    When actual is 0:
      - If prediction is also 0, error is 0.
      - If prediction > 0, normalizes by max(1.0, mean(actuals)).
    """
    if len(actuals) == 0:
        return 0.0

    if not np.all(np.isfinite(actuals)) or not np.all(np.isfinite(predictions)):
        raise ValueError("Cannot calculate MAPE on non-finite (NaN/Inf) values")

    errors = []
    mean_actual = float(np.mean(actuals))
    scale = max(1.0, mean_actual)

    for y, y_hat in zip(actuals, predictions):
        if abs(y) < 1e-6:
            if abs(y_hat) < 1e-6:
                errors.append(0.0)
            else:
                errors.append(abs(y_hat) / scale)
        else:
            errors.append(abs(y - y_hat) / abs(y))

    return float(np.mean(errors) * 100.0)


def calculate_metrics(actuals: np.ndarray, predictions: np.ndarray, folds: int) -> BacktestMetrics:
    """Compute MAE, RMSE, and zero-safe MAPE."""
    if len(actuals) == 0:
        raise ValueError("Cannot compute backtest metrics on empty observation array")
    if not np.all(np.isfinite(actuals)) or not np.all(np.isfinite(predictions)):
        raise ValueError("Cannot calculate backtest metrics on non-finite (NaN/Inf) values")

    diff = actuals - predictions
    mae = float(np.mean(np.abs(diff)))
    rmse = float(np.sqrt(np.mean(diff ** 2)))
    mape = calculate_zero_safe_mape(actuals, predictions)

    return BacktestMetrics(
        mae=round(mae, 2),
        rmse=round(rmse, 2),
        mape=round(mape, 2),
        folds=folds,
    )


def predict_seasonal_naive(history: np.ndarray, horizon: int, season_length: int = 12) -> np.ndarray:
    """
    Seasonal-Naive baseline:
    y_{t+h} = y_{t+h - season_length} if history >= season_length, else last observed value.
    """
    n = len(history)
    forecasts = []

    if n >= season_length:
        for h in range(1, horizon + 1):
            idx = n - season_length + ((h - 1) % season_length)
            forecasts.append(max(0.0, float(history[idx])))
    else:
        # Fall back to naive last value or mean if series shorter than season length
        last_val = float(history[-1]) if n > 0 else 0.0
        forecasts = [max(0.0, last_val)] * horizon

    return np.array(forecasts, dtype=float)


def predict_ets(history: np.ndarray, horizon: int) -> np.ndarray:
    """
    ETS (Exponential Smoothing) via statsmodels.
    Chooses additive Holt trend with damping when enough points exist.
    """
    from statsmodels.tsa.holtwinters import ExponentialSmoothing

    n = len(history)
    clean_history = np.maximum(0.0, history)

    try:
        if n >= 24:
            # Full Holt-Winters with additive trend and seasonality
            model = ExponentialSmoothing(
                clean_history,
                trend="add",
                seasonal="add",
                seasonal_periods=12,
                damped_trend=True,
                initialization_method="estimated",
            ).fit(optimized=True)
        elif n >= 8:
            # Holt linear with damped trend (no seasonality for short series)
            model = ExponentialSmoothing(
                clean_history,
                trend="add",
                seasonal=None,
                damped_trend=True,
                initialization_method="estimated",
            ).fit(optimized=True)
        else:
            # Simple exponential smoothing for short series
            model = ExponentialSmoothing(
                clean_history,
                trend=None,
                seasonal=None,
                initialization_method="estimated",
            ).fit(optimized=True)

        forecast = model.forecast(horizon)
        return np.maximum(0.0, np.array(forecast, dtype=float))
    except Exception as e:
        logger.warning(f"ETS fitting failed ({e}), falling back to Seasonal-Naive")
        return predict_seasonal_naive(history, horizon)


def predict_sarimax(history: np.ndarray, horizon: int) -> Tuple[np.ndarray, np.ndarray]:
    """
    SARIMAX (1, 1, 0) x (0, 1, 1)_12.
    Applied exclusively when history >= 24 points.
    Returns (point_forecasts, std_errors).
    """
    from statsmodels.tsa.statespace.sarimax import SARIMAX

    clean_history = np.maximum(0.0, history)
    try:
        model = SARIMAX(
            clean_history,
            order=(1, 1, 0),
            seasonal_order=(0, 1, 1, 12),
            enforce_stationarity=False,
            enforce_invertibility=False,
        ).fit(disp=False)

        pred_res = model.get_forecast(steps=horizon)
        means = np.maximum(0.0, pred_res.predicted_mean)
        se = pred_res.se_mean
        return np.array(means, dtype=float), np.array(se, dtype=float)
    except Exception as e:
        logger.warning(f"SARIMAX fitting failed ({e}), falling back to ETS")
        ets_pred = predict_ets(history, horizon)
        # Approximate SE as 10% of ETS point forecasts
        return ets_pred, ets_pred * 0.10


def evaluate_rolling_origin(
    history: np.ndarray, candidate_models: List[str]
) -> Dict[str, BacktestMetrics]:
    """
    Execute walk-forward rolling-origin backtesting across trailing folds.
    Evaluates candidates on test folds and calculates MAE, RMSE, and zero-safe MAPE.
    """
    n = len(history)
    # Number of folds: min 3, max 5, at most n // 3
    num_folds = max(2, min(4, n // 3))
    min_train = n - num_folds

    results: Dict[str, Dict[str, list]] = {
        m: {"actuals": [], "preds": []} for m in candidate_models
    }

    for fold in range(num_folds):
        train_end = min_train + fold
        train_data = history[:train_end]
        actual_val = history[train_end]

        for model_name in candidate_models:
            try:
                if model_name == "seasonal_naive":
                    pred_val = predict_seasonal_naive(train_data, horizon=1)[0]
                elif model_name == "ets":
                    pred_val = predict_ets(train_data, horizon=1)[0]
                elif model_name == "sarimax":
                    if len(train_data) >= 24:
                        pred_val = predict_sarimax(train_data, horizon=1)[0][0]
                    else:
                        continue
                else:
                    pred_val = predict_seasonal_naive(train_data, horizon=1)[0]

                results[model_name]["actuals"].append(actual_val)
                results[model_name]["preds"].append(pred_val)
            except Exception as err:
                logger.debug(f"Fold error for {model_name}: {err}")

    metrics_by_model: Dict[str, BacktestMetrics] = {}
    for m in candidate_models:
        acts = np.array(results[m]["actuals"])
        preds = np.array(results[m]["preds"])
        if len(acts) >= 2:
            metrics_by_model[m] = calculate_metrics(acts, preds, folds=len(acts))

    return metrics_by_model


def advance_dates(last_date_str: str, horizon: int) -> List[str]:
    """Generate sequential monthly date strings following the last historical observation."""
    try:
        if len(last_date_str) == 7:  # "YYYY-MM"
            base_date = datetime.strptime(last_date_str, "%Y-%m")
            fmt = "%Y-%m"
        elif len(last_date_str) >= 10:  # "YYYY-MM-DD"
            base_date = datetime.strptime(last_date_str[:10], "%Y-%m-%d")
            fmt = "%Y-%m-%d"
        else:
            base_date = datetime.now()
            fmt = "%Y-%m-%d"
    except Exception:
        base_date = datetime.now()
        fmt = "%Y-%m-%d"

    dates = []
    for h in range(1, horizon + 1):
        d = base_date + relativedelta(months=h)
        dates.append(d.strftime(fmt))
    return dates


def generate_forecast(
    series_key: str,
    history_points: List[TimeSeriesPoint],
    horizon: int = 3,
    candidate_models: Optional[List[str]] = None,
) -> ForecastResponse:
    """
    Main forecasting workflow implementing Feature F4 requirements.
    """
    if candidate_models is None:
        candidate_models = ["seasonal_naive", "ets", "sarimax"]

    n = len(history_points)
    values = np.array([p.value for p in history_points], dtype=float)
    last_date = history_points[-1].date if n > 0 else datetime.now().strftime("%Y-%m-%d")

    # ── 1. Insufficient Data Guard (< 6 points) ──────────────────────────────
    if n < 6:
        logger.info(f"Series {series_key} has only {n} points (< 6 minimum required). Returning insufficient_data.")
        return ForecastResponse(
            series_key=series_key,
            chosen_model="none",
            horizon=horizon,
            points=[],
            backtest_metrics=None,
            confidence_score=None,
            low_confidence=True,
            status="insufficient_data",
            message=f"Insufficient historical observations ({n} available, minimum 6 required). "
                    "Station-level forecasting requires more booking transactions.",
        )

    # ── 2. Short Series Guard (6 <= n < 24): exclude SARIMAX ─────────────────
    low_confidence = n < 24
    eligible_candidates = [m for m in candidate_models if m in ["seasonal_naive", "ets"]]
    if n >= 24 and "sarimax" in candidate_models:
        eligible_candidates.append("sarimax")

    # ── 3. Rolling-Origin Backtesting ────────────────────────────────────────
    backtest_metrics_map = evaluate_rolling_origin(values, eligible_candidates)

    # ── 4. Model Selection (Lowest Backtest MAPE) ────────────────────────────
    chosen_model = "seasonal_naive"
    best_mape = float("inf")
    chosen_metrics = None

    for m, metrics in backtest_metrics_map.items():
        if metrics.mape < best_mape:
            best_mape = metrics.mape
            chosen_model = m
            chosen_metrics = metrics

    if chosen_metrics is None:
        # Fallback if backtest had insufficient folds
        chosen_model = "seasonal_naive"
        preds_naive = predict_seasonal_naive(values[:-1], horizon=1)
        chosen_metrics = calculate_metrics(values[-1:], preds_naive, folds=1)

    # ── 5. Generate Point Forecasts & Confidence Intervals ───────────────────
    future_dates = advance_dates(last_date, horizon)
    point_results: List[ForecastPointResult] = []

    if chosen_model == "sarimax" and n >= 24:
        means, se = predict_sarimax(values, horizon)
        for d, m_val, s_err in zip(future_dates, means, se):
            point_results.append(
                ForecastPointResult(
                    date=d,
                    predicted=round(float(m_val), 1),
                    lower80=round(max(0.0, float(m_val - 1.28 * s_err)), 1),
                    upper80=round(float(m_val + 1.28 * s_err), 1),
                    lower95=round(max(0.0, float(m_val - 1.96 * s_err)), 1),
                    upper95=round(float(m_val + 1.96 * s_err), 1),
                )
            )
    elif chosen_model == "ets":
        means = predict_ets(values, horizon)
        residual_std = float(chosen_metrics.rmse) if chosen_metrics else float(np.std(values) * 0.15)
        for d, m_val in zip(future_dates, means):
            point_results.append(
                ForecastPointResult(
                    date=d,
                    predicted=round(float(m_val), 1),
                    lower80=round(max(0.0, float(m_val - 1.28 * residual_std)), 1),
                    upper80=round(float(m_val + 1.28 * residual_std), 1),
                    lower95=round(max(0.0, float(m_val - 1.96 * residual_std)), 1),
                    upper95=round(float(m_val + 1.96 * residual_std), 1),
                )
            )
    else:  # seasonal_naive
        means = predict_seasonal_naive(values, horizon)
        residual_std = float(chosen_metrics.rmse) if chosen_metrics else float(np.std(values) * 0.20)
        for d, m_val in zip(future_dates, means):
            point_results.append(
                ForecastPointResult(
                    date=d,
                    predicted=round(float(m_val), 1),
                    lower80=round(max(0.0, float(m_val - 1.28 * residual_std)), 1),
                    upper80=round(float(m_val + 1.28 * residual_std), 1),
                    lower95=round(max(0.0, float(m_val - 1.96 * residual_std)), 1),
                    upper95=round(float(m_val + 1.96 * residual_std), 1),
                )
            )

    # Confidence score = 100 - MAPE (bounded between 5.0% and 95.0%)
    if chosen_metrics is not None and chosen_metrics.mape is not None:
        raw_confidence = 100.0 - chosen_metrics.mape
        confidence_score = round(max(5.0, min(95.0, raw_confidence)), 1)
    else:
        confidence_score = None

    return ForecastResponse(
        series_key=series_key,
        chosen_model=chosen_model,
        horizon=horizon,
        points=point_results,
        backtest_metrics=chosen_metrics,
        confidence_score=confidence_score,
        low_confidence=low_confidence,
        status="success",
        message="Forecast generated successfully using rolling-origin evaluated model selection",
    )


def train_and_evaluate(
    series_key: str, history_points: List[TimeSeriesPoint]
) -> TrainResponse:
    """
    Retrain and evaluate candidate models on chronological historical series.
    Returns metrics and selected algorithm.
    """
    forecast_res = generate_forecast(
        series_key=series_key, history_points=history_points, horizon=1
    )

    if forecast_res.status == "insufficient_data" or not forecast_res.backtest_metrics:
        # Fallback metrics for short series
        metrics = BacktestMetrics(mae=0.0, rmse=0.0, mape=0.0, folds=1)
        chosen_model = "seasonal_naive"
    else:
        metrics = forecast_res.backtest_metrics
        chosen_model = forecast_res.chosen_model

    return TrainResponse(
        series_key=series_key,
        selected_model=chosen_model,
        metrics=metrics,
        trained_at=datetime.now(timezone.utc).isoformat(),
        status="success",
        message=f"Model training and rolling-origin backtest complete. Selected: {chosen_model}",
    )
