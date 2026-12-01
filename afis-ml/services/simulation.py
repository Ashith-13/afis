"""
Seeded SimPy Railway Digital Twin Simulator for AFIS ML Service.
Spec: AFIS MASTER PROMPTS (v2) - Feature F10.

Principles & Boundaries:
- Discrete-event simulation using SimPy (Environment, Resource, timeout).
- Strictly deterministic given fixed seed (identical inputs + seed -> identical outputs).
- Models track resource contention, loading/unloading, dwell times, and weather speed penalties.
- All outputs explicitly labelled dataSource = "simulated".
- Never claims simulated movements are observed live train positions.
- Disconnected or invalid routes report honest limitations without hallucination.
"""

import time
import random
import logging
from typing import List, Dict, Tuple, Optional
from datetime import datetime, timezone, timedelta
import simpy

from schemas.simulation import (
    SimulationRequest,
    SimulationResponse,
    SimulationStep,
    SimulationSummary,
)

logger = logging.getLogger("afis-ml.simulation")

# ── Standard Corridors for route fallback if not provided ─────────────────────
DEFAULT_CORRIDORS: Dict[Tuple[str, str], List[str]] = {
    ("NDLS", "HWH"): ["NDLS", "CNB", "PRYJ", "DDU", "GAYA", "ASN", "HWH"],
    ("HWH", "NDLS"): ["HWH", "ASN", "GAYA", "DDU", "PRYJ", "CNB", "NDLS"],
    ("NDLS", "BKN"): ["NDLS", "RE", "LGH", "BKN"],
    ("BKN", "NDLS"): ["BKN", "LGH", "RE", "NDLS"],
    ("NDLS", "CNB"): ["NDLS", "ALJN", "TDL", "CNB"],
    ("CNB", "NDLS"): ["CNB", "TDL", "ALJN", "NDLS"],
    ("CNB", "HWH"): ["CNB", "PRYJ", "DDU", "ASN", "HWH"],
    ("HWH", "CNB"): ["HWH", "ASN", "DDU", "PRYJ", "CNB"],
}

DEFAULT_INTERSTATION_DISTANCES: Dict[Tuple[str, str], float] = {
    ("NDLS", "CNB"): 440.0,
    ("CNB", "PRYJ"): 195.0,
    ("PRYJ", "DDU"): 155.0,
    ("DDU", "GAYA"): 205.0,
    ("GAYA", "ASN"): 250.0,
    ("ASN", "HWH"): 205.0,
    ("NDLS", "ALJN"): 130.0,
    ("ALJN", "TDL"): 80.0,
    ("TDL", "CNB"): 230.0,
    ("NDLS", "RE"): 82.0,
    ("RE", "LGH"): 360.0,
    ("LGH", "BKN"): 8.0,
}


def resolve_route_path(
    source: str,
    destination: str,
    explicit_path: Optional[List[str]],
    distance_matrix: Dict[str, Dict[str, float]],
) -> Tuple[List[str], bool]:
    """
    Resolve ordered route path between source and destination.
    Returns (path, is_valid_connected).
    """
    if explicit_path and len(explicit_path) >= 2:
        # Validate connectivity if distance matrix provided
        if distance_matrix:
            for i in range(len(explicit_path) - 1):
                u, v = explicit_path[i], explicit_path[i + 1]
                if u not in distance_matrix or v not in distance_matrix[u]:
                    # Disconnected edge in explicit path
                    return explicit_path, False
        return explicit_path, True

    # Check standard corridor
    key = (source.upper(), destination.upper())
    if key in DEFAULT_CORRIDORS:
        return DEFAULT_CORRIDORS[key], True

    # Direct fallback
    if distance_matrix and source in distance_matrix and destination in distance_matrix[source]:
        return [source, destination], True

    # Unknown disconnected corridor
    return [source, destination], False


def get_segment_distance(
    u: str,
    v: str,
    distance_matrix: Dict[str, Dict[str, float]],
    default_dist: float = 100.0,
) -> float:
    """Retrieve segment distance between adjacent route stations."""
    if u in distance_matrix and v in distance_matrix[u]:
        return float(distance_matrix[u][v])
    if v in distance_matrix and u in distance_matrix[v]:
        return float(distance_matrix[v][u])

    pair = (u.upper(), v.upper())
    if pair in DEFAULT_INTERSTATION_DISTANCES:
        return DEFAULT_INTERSTATION_DISTANCES[pair]
    rev_pair = (v.upper(), u.upper())
    if rev_pair in DEFAULT_INTERSTATION_DISTANCES:
        return DEFAULT_INTERSTATION_DISTANCES[rev_pair]

    return default_dist


def run_simpy_digital_twin(req: SimulationRequest) -> SimulationResponse:
    """
    Execute seeded discrete-event digital twin simulation for a freight rake.
    """
    sim_id = f"sim-{req.source.lower()}-{req.destination.lower()}-{req.seed}-{int(time.time())}"
    start_dt = datetime.now(timezone.utc)

    # 1. Resolve Route & Verify Network Connectivity
    route_path, is_connected = resolve_route_path(
        req.source, req.destination, req.routePath, req.distance_matrix
    )

    if not is_connected and len(req.distance_matrix) > 0:
        logger.warning(f"Route between {req.source} and {req.destination} is disconnected in network graph")
        return SimulationResponse(
            simulationId=sim_id,
            source=req.source,
            destination=req.destination,
            totalDistance=0.0,
            totalTimeMinutes=0,
            steps=[],
            completedAt=start_dt.isoformat(),
            routePath=route_path,
            dataSource="simulated",
            summary=SimulationSummary(
                avgSpeedKmh=0.0,
                stopsCount=0,
                onTime=False,
                predictedDelay=0,
                routeStops=len(route_path),
            ),
            seed=req.seed,
            status="route_disconnected",
            limitations_and_assumptions=[
                f"Disconnected route: Network graph has no connected rail edges between {req.source} and {req.destination}. "
                "Simulation cannot proceed without verified track connectivity."
            ],
        )

    # 2. Determine Segment Distances & Total Distance
    segment_distances: List[float] = []
    for i in range(len(route_path) - 1):
        d = get_segment_distance(
            route_path[i], route_path[i + 1], req.distance_matrix
        )
        segment_distances.append(d)

    total_distance = req.totalDistance if req.totalDistance else sum(segment_distances)
    if total_distance <= 0:
        total_distance = 100.0  # safe non-zero guard

    # Normalize segment distances if totalDistance was explicitly overridden
    if req.totalDistance and sum(segment_distances) > 0:
        scale = req.totalDistance / sum(segment_distances)
        segment_distances = [d * scale for d in segment_distances]

    # 3. Wagon Representation
    wagon_id = (
        req.wagons[0].get("id", "WGN-01")
        if req.wagons and len(req.wagons) > 0
        else "WGN-001"
    )
    wagon_num = (
        req.wagons[0].get("number", "WGN-01")
        if req.wagons and len(req.wagons) > 0
        else f"WGN-{req.wagonCount}X"
    )

    # 4. Initialize SimPy Discrete-Event Simulation
    env = simpy.Environment()
    rng = random.Random(req.seed)

    # Station track resources (simulating yard capacity and track contention)
    station_resources: Dict[str, simpy.Resource] = {}
    for stn in route_path:
        capacity = req.yard_capacities.get(stn, 2)
        station_resources[stn] = simpy.Resource(env, capacity=max(1, capacity))

    # Base operating speed (Indian Railways freight cruise: ~45 km/h)
    base_cruise_speed = 45.0 * req.speedMultiplier

    # Scenario parameters
    weather_penalty_multiplier = 1.0
    scenario_delay_minutes = 0.0
    dwell_multiplier = 1.0

    if req.scenario == "weather_delay":
        weather_penalty_multiplier = 1.35  # 35% speed reduction under heavy weather
    elif req.scenario == "Peak Demand Surge":
        dwell_multiplier = 1.50  # 50% longer yard dwells due to yard congestion
    elif req.scenario == "Route Disruption":
        scenario_delay_minutes = 45.0  # 45 min delay at intermediate junction

    steps: List[SimulationStep] = []
    queue_wait_total = 0.0

    # 5. Discrete Event Process Generator
    def rake_journey_process(env: simpy.Environment):
        nonlocal queue_wait_total
        step_counter = 0
        distance_covered = 0.0

        # Step 0: Initial Loading at Origin Station
        origin_stn = route_path[0]
        load_start = env.now
        with station_resources[origin_stn].request() as req_res:
            yield req_res
            queue_wait_total += env.now - load_start

            # Loading dwell: 25 minutes + deterministic RNG variance
            loading_duration = max(5.0, (25.0 / req.speedMultiplier) * dwell_multiplier + rng.uniform(-2, 2))
            step_time = start_dt + timedelta(minutes=env.now)
            steps.append(
                SimulationStep(
                    step=step_counter,
                    timestamp=step_time.strftime("%H:%M"),
                    wagonId=wagon_id,
                    wagonNumber=wagon_num,
                    location=origin_stn,
                    progressPercent=0,
                    speedKmh=0.0,
                    distanceCovered=0.0,
                    remainingDistance=round(total_distance, 1),
                    status="stopped",
                )
            )
            step_counter += 1
            yield env.timeout(loading_duration)

        # Transit through each route segment
        for i in range(len(route_path) - 1):
            stn_from = route_path[i]
            stn_to = route_path[i + 1]
            seg_dist = segment_distances[i]

            # Weather delay factor per station if provided
            weather_risk = req.weather_risk_by_station.get(stn_from, 0.0)
            local_weather_penalty = (
                weather_penalty_multiplier
                if req.scenario == "weather_delay"
                else (1.0 + (weather_risk / 100.0) * 0.4)
            )

            seg_speed = max(10.0, base_cruise_speed / local_weather_penalty)
            # Transit time in minutes: (dist / speed) * 60 + RNG variance
            transit_duration = (seg_dist / seg_speed) * 60.0 + rng.uniform(-3, 3)
            transit_duration = max(5.0, transit_duration)

            if i == len(route_path) // 2 and scenario_delay_minutes > 0:
                transit_duration += scenario_delay_minutes

            # Mid-segment moving step
            mid_time = env.now + transit_duration * 0.5
            dist_mid = distance_covered + (seg_dist * 0.5)
            progress_mid = int(min(99, (dist_mid / total_distance) * 100))
            steps.append(
                SimulationStep(
                    step=step_counter,
                    timestamp=(start_dt + timedelta(minutes=mid_time)).strftime("%H:%M"),
                    wagonId=wagon_id,
                    wagonNumber=wagon_num,
                    location=f"{stn_from} -> {stn_to}",
                    progressPercent=progress_mid,
                    speedKmh=round(seg_speed, 1),
                    distanceCovered=round(dist_mid, 1),
                    remainingDistance=round(max(0.0, total_distance - dist_mid), 1),
                    status="moving",
                )
            )
            step_counter += 1

            # Advance clock for transit
            yield env.timeout(transit_duration)
            distance_covered += seg_dist

            # Intermediate station arrival & dwell
            if i < len(route_path) - 2:
                dwell_start = env.now
                with station_resources[stn_to].request() as req_dwell:
                    yield req_dwell
                    queue_wait_total += env.now - dwell_start

                    # Station dwell: 15 min inspection/signaling + RNG
                    dwell_duration = max(5.0, 15.0 * dwell_multiplier + rng.uniform(-2, 2))
                    steps.append(
                        SimulationStep(
                            step=step_counter,
                            timestamp=(start_dt + timedelta(minutes=env.now)).strftime("%H:%M"),
                            wagonId=wagon_id,
                            wagonNumber=wagon_num,
                            location=stn_to,
                            progressPercent=int(min(99, (distance_covered / total_distance) * 100)),
                            speedKmh=0.0,
                            distanceCovered=round(distance_covered, 1),
                            remainingDistance=round(max(0.0, total_distance - distance_covered), 1),
                            status="stopped",
                        )
                    )
                    step_counter += 1
                    yield env.timeout(dwell_duration)

        # Final Arrival & Unloading at Destination
        dest_stn = route_path[-1]
        dest_start = env.now
        with station_resources[dest_stn].request() as req_dest:
            yield req_dest
            queue_wait_total += env.now - dest_start
            unload_duration = max(10.0, (30.0 / req.speedMultiplier) + rng.uniform(-2, 2))
            yield env.timeout(unload_duration)

            steps.append(
                SimulationStep(
                    step=step_counter,
                    timestamp=(start_dt + timedelta(minutes=env.now)).strftime("%H:%M"),
                    wagonId=wagon_id,
                    wagonNumber=wagon_num,
                    location=dest_stn,
                    progressPercent=100,
                    speedKmh=0.0,
                    distanceCovered=round(total_distance, 1),
                    remainingDistance=0.0,
                    status="arrived",
                )
            )

    # 6. Execute Simulation with Bounded Timeout Guard
    rake_proc = env.process(rake_journey_process(env))
    env.run(until=simpy.events.AnyOf(env, [rake_proc, env.timeout(14400)]))

    total_time_minutes = int(round(env.now))
    avg_speed = round(total_distance / (total_time_minutes / 60.0), 1) if total_time_minutes > 0 else 0.0

    # Unimpeded baseline runtime without weather/scenarios
    unimpeded_minutes = int((total_distance / base_cruise_speed) * 60.0 + 60.0)
    simulated_delay = max(0, total_time_minutes - unimpeded_minutes)
    on_time = simulated_delay <= 20

    summary = SimulationSummary(
        avgSpeedKmh=avg_speed,
        stopsCount=max(1, len(route_path) - 1),
        onTime=on_time,
        predictedDelay=simulated_delay,
        routeStops=len(route_path),
        queueWaitMinutes=round(queue_wait_total, 1),
    )

    assumptions = [
        "Discrete-event model implemented via SimPy (Environment, Resource, timeout).",
        "Deterministic event ordering controlled by fixed RNG seed.",
        "Indian Railways base freight cruise speed modeled at 45 km/h * speedMultiplier.",
        "Weather delay models a synthetic speed reduction proportional to weather hazard index.",
        "Explicitly labelled SIMULATED: outputs represent synthetic digital twin models, NOT observed live railway tracking.",
    ]

    return SimulationResponse(
        simulationId=sim_id,
        source=req.source,
        destination=req.destination,
        totalDistance=round(total_distance, 1),
        totalTimeMinutes=total_time_minutes,
        steps=steps,
        completedAt=datetime.now(timezone.utc).isoformat(),
        routePath=route_path,
        dataSource="simulated",
        summary=summary,
        seed=req.seed,
        status="completed",
        limitations_and_assumptions=assumptions,
    )
