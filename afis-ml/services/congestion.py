"""
Deterministic Station Congestion Calculation Engine for AFIS ML Service.
Spec: AFIS MASTER PROMPTS (v2) - Feature F9.

Strict Principles:
1. Distinguish observed facts (inventory, reported capacity) from derived metrics.
2. Distinguish recorded scheduled arrivals from model-derived forecast arrivals.
3. Never silently assume missing inventory is zero.
4. Never silently treat missing capacity as valid.
5. Deduplicate arrival records deterministically.
6. Handle stale data, over-capacity conditions, and invalid inputs honestly.
"""

import logging
from typing import List, Dict, Set
from datetime import datetime, timezone, timedelta

from schemas.congestion import (
    StationCongestionInput,
    StationCongestionResult,
    BatchCongestionRequest,
    BatchCongestionResponse,
)

logger = logging.getLogger("afis-ml.congestion")


def calculate_station_congestion(inp: StationCongestionInput) -> StationCongestionResult:
    """
    Compute deterministic station yard congestion using verified factual inputs.
    """
    reasons: List[str] = []

    # ── 1. Validate Input Integrity ──────────────────────────────────────────
    if inp.yard_capacity is not None and inp.yard_capacity < 0:
        return StationCongestionResult(
            station=inp.station,
            status="invalid_input",
            congestion_level="unknown",
            reasons=["Yard capacity cannot be negative"],
        )

    if inp.current_inventory is not None and inp.current_inventory < 0:
        return StationCongestionResult(
            station=inp.station,
            status="invalid_input",
            congestion_level="unknown",
            reasons=["Observed inventory cannot be negative"],
        )

    # ── 2. Check for Missing Required Inputs ──────────────────────────────────
    if inp.yard_capacity is None or inp.yard_capacity == 0:
        reasons.append("Zero or missing reported yard capacity; cannot compute congestion denominator")
        return StationCongestionResult(
            station=inp.station,
            observed_inventory=inp.current_inventory,
            reported_yard_capacity=inp.yard_capacity,
            status="insufficient_data",
            congestion_level="unknown",
            reasons=reasons,
        )

    if inp.current_inventory is None:
        reasons.append("Missing observed inventory; will not silently assume 0 wagons")
        return StationCongestionResult(
            station=inp.station,
            reported_yard_capacity=inp.yard_capacity,
            status="insufficient_data",
            congestion_level="unknown",
            reasons=reasons,
        )

    # ── 3. Check Stale Observations ──────────────────────────────────────────
    is_stale = inp.is_stale
    if inp.observation_timestamp:
        try:
            obs_dt = datetime.fromisoformat(inp.observation_timestamp.replace("Z", "+00:00"))
            now_dt = datetime.now(timezone.utc)
            if now_dt - obs_dt > timedelta(hours=24):
                is_stale = True
                reasons.append("Observation timestamp is older than 24 hours (stale data)")
        except Exception:
            reasons.append("Malformed observation timestamp")

    # ── 4. Process & Deduplicate Arrivals and Departures ─────────────────────
    seen_arrival_ids: Set[str] = set()
    scheduled_arrivals_total = 0
    forecast_arrivals_total = 0
    unverified_arrivals_total = 0
    duplicate_arrivals_count = 0

    for arr in inp.scheduled_arrivals:
        if arr.id in seen_arrival_ids:
            duplicate_arrivals_count += 1
            continue
        seen_arrival_ids.add(arr.id)

        # Provenance-aware arrival classification:
        # 1. 'unverified': In-transit movement without verified schedule or genuine forecast -> excluded from calculation
        # 2. 'forecast': Genuine model-derived forecast arrival
        # 3. 'scheduled': Verified timetable / recorded schedule arrival
        if arr.classification == "unverified":
            unverified_arrivals_total += arr.wagon_count
        elif arr.classification == "forecast" or arr.is_forecast:
            forecast_arrivals_total += arr.wagon_count
        else:
            scheduled_arrivals_total += arr.wagon_count

    if duplicate_arrivals_count > 0:
        reasons.append(f"Deduplicated {duplicate_arrivals_count} duplicate arrival records")

    if unverified_arrivals_total > 0:
        reasons.append(
            f"Excluded {unverified_arrivals_total} unverified in-transit wagons lacking verified schedule or genuine forecast from congestion pressure"
        )

    seen_departure_ids: Set[str] = set()
    scheduled_departures_total = 0
    for dep in inp.scheduled_departures:
        if dep.id in seen_departure_ids:
            continue
        seen_departure_ids.add(dep.id)
        scheduled_departures_total += dep.wagon_count

    # ── 5. Calculate Available Capacity and Occupancy ────────────────────────
    available_capacity = max(0, inp.yard_capacity - inp.current_inventory)
    over_capacity = inp.current_inventory > inp.yard_capacity
    if over_capacity:
        reasons.append(
            f"Observed inventory ({inp.current_inventory}) exceeds reported capacity ({inp.yard_capacity}); overflow condition"
        )

    # ── 6. Deterministic Congestion Index Formula ────────────────────────────
    # Effective pressure weights:
    # 1.0 * current inventory
    # 1.0 * scheduled arrivals (observed scheduled operations)
    # 0.5 * forecast arrivals (downweighted due to forecast variance)
    # -1.0 * scheduled departures (dispatched outgoing rakes)
    # (Unverified in-transit movements without schedule/forecast carry 0.0 weight to prevent invented ETAs)
    effective_wagons = (
        inp.current_inventory
        + (1.0 * scheduled_arrivals_total)
        + (0.5 * forecast_arrivals_total)
        - (1.0 * scheduled_departures_total)
    )

    congestion_ratio = max(0.0, effective_wagons / inp.yard_capacity)
    congestion_index = round(min(100.0, congestion_ratio * 100.0), 1)

    # ── 7. Classify Congestion Level Thresholds ──────────────────────────────
    if over_capacity or congestion_index >= 90.0:
        congestion_level = "critical"
    elif congestion_index >= 75.0:
        congestion_level = "high"
    elif congestion_index >= 50.0:
        congestion_level = "medium"
    else:
        congestion_level = "low"

    status = "stale_data" if is_stale else "reliable"

    return StationCongestionResult(
        station=inp.station,
        observed_inventory=inp.current_inventory,
        reported_yard_capacity=inp.yard_capacity,
        available_capacity=available_capacity,
        scheduled_arrivals_count=scheduled_arrivals_total,
        forecast_arrivals_count=forecast_arrivals_total,
        unverified_arrivals_count=unverified_arrivals_total,
        scheduled_departures_count=scheduled_departures_total,
        congestion_index=congestion_index,
        congestion_level=congestion_level,
        status=status,
        reasons=reasons,
        dataSource="derived",
    )


def calculate_batch_congestion(req: BatchCongestionRequest) -> BatchCongestionResponse:
    """Evaluate congestion for multiple hubs in batch."""
    results = [calculate_station_congestion(stn_in) for stn_in in req.stations]
    return BatchCongestionResponse(
        results=results,
        timestamp=datetime.now(timezone.utc).isoformat(),
    )
