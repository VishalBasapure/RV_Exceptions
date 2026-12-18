"""Synthetic logistics dataset generator matched 1-to-1 with repo Shipment & Map schema.

Generates realistic multi-modal trips across:
- All 72 Karnataka corridors in `backend/app/data/routes.json` (BLR, ECP, WFD, YHK, MYS, TUM, HSN, MNG, HOS)
- Pan-India intercity distances (5 km urban hops up to 1,200 km expressway linehauls)
- Peak-hour Bengaluru ORR/NH-44 congestion, Shiradi Ghat terrain drag, monsoon/rain slowdowns,
  cargo weight drag, telemetry speed drops, and active operational exceptions.
"""
from __future__ import annotations

import csv
import math
import random
from pathlib import Path
from typing import Any

from app.services.routes import load_routes_data

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
SYNTHETIC_CSV_PATH = DATA_DIR / "synthetic_trips.csv"

ROUTE_TYPE_MAP = {"URBAN": 0, "HIGHWAY": 1, "EXPRESSWAY": 2, "GHAT": 3}
PRIORITY_MAP = {"STANDARD": 0, "RUSH": 1, "CRITICAL": 2}
MODE_MAP = {"ROAD": 0, "RAIL": 1, "AIR": 2, "SEA": 3}
EXCEPTION_MAP = {
    "NONE": 0,
    "DELAY": 1,
    "TRAFFIC": 2,
    "WEATHER": 3,
    "DOCUMENTATION": 4,
    "CUSTOMS": 4,
    "OTHER": 2,
    "DAMAGE": 4,
    "SHORTAGE": 1,
    "BREAKDOWN": 5,
    "VEHICLE_BREAKDOWN": 5,
}
TRAFFIC_MAP = {"LOW": 0, "MODERATE": 1, "HIGH": 2}
WEATHER_MAP = {"CLEAR": 0, "RAIN": 1, "STORM": 2}

NOMINAL_MODE_SPEED_KMH = {
    "ROAD": 56.0,
    "RAIL": 68.0,
    "AIR": 460.0,
    "SEA": 32.0,
}

FEATURE_NAMES: list[str] = [
    "planned_distance_km",
    "remaining_km",
    "progress_ratio",
    "physics_base_minutes",
    "route_type_code",
    "weight_kg",
    "quantity_cases",
    "priority_code",
    "transport_mode_code",
    "current_speed_kmh",
    "deviation_km",
    "signal_lost",
    "exception_code",
    "hour_of_day",
    "is_peak_hour",
    "is_weekend",
    "traffic_code",
    "weather_code",
]


def infer_route_type(distance_km: float, corridor_label: str | None = None) -> str:
    label = (corridor_label or "").upper()
    if "SHIRADI" in label or "GHAT" in label or "MNG" in label:
        return "GHAT"
    if "ORR" in label or "RING" in label or distance_km <= 35.0:
        return "URBAN"
    if "NH-275" in label or "NH-48" in label or distance_km >= 180.0:
        return "EXPRESSWAY"
    return "HIGHWAY"


def build_feature_vector(
    *,
    planned_distance_km: float,
    remaining_km: float,
    weight_kg: float = 950.0,
    quantity_cases: int = 90,
    priority: str = "STANDARD",
    transport_mode: str = "ROAD",
    route_type: str | None = None,
    corridor_label: str | None = None,
    current_speed_kmh: float | None = None,
    deviation_km: float = 0.0,
    signal_lost: bool = False,
    exception_type: str | None = None,
    hour_of_day: int = 14,
    is_weekend: bool = False,
    traffic_level: str | None = None,
    weather: str = "CLEAR",
) -> list[float]:
    planned = max(1.0, float(planned_distance_km))
    rem = max(0.0, min(float(remaining_km), planned * 1.25))
    progress_ratio = max(0.0, min(1.0, 1.0 - (rem / planned)))

    mode = (transport_mode or "ROAD").upper()
    if mode not in MODE_MAP:
        mode = "ROAD"
    nominal_speed = NOMINAL_MODE_SPEED_KMH[mode]
    physics_base_min = (rem / nominal_speed) * 60.0

    rtype = (route_type or infer_route_type(planned, corridor_label)).upper()
    rtype_code = ROUTE_TYPE_MAP.get(rtype, 1)

    hr = int(hour_of_day) % 24
    peak = 1 if hr in {8, 9, 10, 17, 18, 19, 20} else 0

    if traffic_level is None:
        if peak and rtype == "URBAN":
            t_code = 2
        elif peak or rtype == "URBAN":
            t_code = 1
        else:
            t_code = 0
    else:
        t_code = TRAFFIC_MAP.get(traffic_level.upper(), 1)

    w_code = WEATHER_MAP.get((weather or "CLEAR").upper(), 0)
    p_code = PRIORITY_MAP.get((priority or "STANDARD").upper(), 0)
    exc_key = (exception_type or "NONE").upper()
    e_code = EXCEPTION_MAP.get(exc_key, 2 if exc_key != "NONE" else 0)

    spd = float(current_speed_kmh) if (current_speed_kmh is not None and current_speed_kmh > 0) else nominal_speed

    return [
        round(planned, 3),
        round(rem, 3),
        round(progress_ratio, 4),
        round(physics_base_min, 3),
        float(rtype_code),
        round(max(10.0, float(weight_kg)), 2),
        float(max(1, int(quantity_cases))),
        float(p_code),
        float(MODE_MAP[mode]),
        round(spd, 2),
        round(max(0.0, float(deviation_km)), 3),
        1.0 if signal_lost else 0.0,
        float(e_code),
        float(hr),
        float(peak),
        1.0 if is_weekend else 0.0,
        float(t_code),
        float(w_code),
    ]


def _simulate_ground_truth(
    rng: random.Random,
    *,
    planned_km: float,
    rem_km: float,
    rtype: str,
    mode: str,
    weight_kg: float,
    cases: int,
    priority: str,
    speed_kmh: float,
    deviation_km: float,
    signal_lost: bool,
    exc: str,
    hour: int,
    weekend: bool,
    traffic: str,
    weather: str,
) -> tuple[float, int]:
    """Domain-realistic travel time & SLA delay breach outcome."""
    if rem_km <= 0.05:
        return 0.0, 0

    # Base corridor speed by road type & mode
    if mode == "ROAD":
        base_speed = {"URBAN": 31.0, "HIGHWAY": 54.0, "EXPRESSWAY": 68.0, "GHAT": 37.0}[rtype]
    else:
        base_speed = NOMINAL_MODE_SPEED_KMH[mode]

    # Peak hour & traffic slowdown (strongest on Bengaluru URBAN & HIGHWAY corridors)
    peak = hour in {8, 9, 10, 17, 18, 19, 20}
    traffic_mult = 1.0
    if mode == "ROAD":
        if traffic == "HIGH":
            traffic_mult *= 1.42 if rtype == "URBAN" else 1.26
        elif traffic == "MODERATE":
            traffic_mult *= 1.18 if rtype == "URBAN" else 1.10
        if peak and not weekend:
            traffic_mult *= 1.16 if rtype == "URBAN" else 1.07
        if weekend and rtype == "EXPRESSWAY" and hour in {9, 10, 17, 18, 19}:
            traffic_mult *= 1.12

    # Weather drag (Shiradi Ghat + urban waterlogging hit hardest)
    weather_mult = 1.0
    if weather == "RAIN":
        weather_mult = 1.28 if rtype == "GHAT" else 1.16 if rtype == "URBAN" else 1.10
    elif weather == "STORM":
        weather_mult = 1.55 if rtype == "GHAT" else 1.34

    # Heavy cargo drag (>1.5 tonnes on road / ghat climbs)
    tonnes = weight_kg / 1000.0
    weight_mult = 1.0 + min(0.22, max(0.0, tonnes - 0.8) * (0.045 if rtype == "GHAT" else 0.022))

    # Blend live GPS speed momentum with expected corridor speed
    realized_corridor_speed = base_speed / (traffic_mult * weather_mult * weight_mult)
    effective_speed = max(9.0, 0.58 * realized_corridor_speed + 0.42 * max(10.0, speed_kmh))

    # Priority handling buffer (CRITICAL/RUSH get express dock & toll lane priority)
    priority_mult = 0.93 if priority == "CRITICAL" else 0.96 if priority == "RUSH" else 1.0

    travel_min = ((rem_km + deviation_km * 1.4) / effective_speed) * 60.0 * priority_mult

    # Fixed incident / exception delays
    exc_delay = {
        "NONE": 0.0,
        "DELAY": 22.0,
        "TRAFFIC": 26.0,
        "WEATHER": 30.0,
        "DOCUMENTATION": 35.0,
        "BREAKDOWN": 58.0,
    }.get(exc, 20.0)
    if signal_lost:
        exc_delay += 16.0

    # Handling / dock turnaround overhead
    dock_min = min(18.0, 4.0 + cases * 0.03)
    noise = rng.gauss(0.0, max(1.8, 0.045 * travel_min))
    actual_eta_min = max(2.0, travel_min + exc_delay + dock_min + noise)

    # SLA breach label: promised window assumes nominal dry non-peak corridor + 18% buffer
    planned_nominal_min = (rem_km / base_speed) * 60.0 * 1.18 + 10.0
    delayed_breach = 1 if actual_eta_min > planned_nominal_min else 0
    return round(actual_eta_min, 2), delayed_breach


def generate_synthetic_dataset(n_rows: int = 6000, seed: int = 42, save_csv: bool = True) -> list[dict[str, Any]]:
    """Generate deterministic synthetic dataset matching repo corridors + pan-India routes."""
    rng = random.Random(seed)
    routes_dict = load_routes_data().get("routes", {})
    repo_routes = list(routes_dict.values())

    rows: list[dict[str, Any]] = []
    priorities = ["STANDARD", "STANDARD", "RUSH", "CRITICAL"]
    modes = ["ROAD", "ROAD", "ROAD", "ROAD", "ROAD", "RAIL", "AIR"]
    weathers = ["CLEAR", "CLEAR", "CLEAR", "RAIN", "STORM"]
    exceptions = ["NONE"] * 12 + ["DELAY", "TRAFFIC", "WEATHER", "DOCUMENTATION", "BREAKDOWN"]

    for _ in range(n_rows):
        # 70% sampled directly from the 72 Karnataka corridors in routes.json, 30% pan-India custom pins
        if repo_routes and rng.random() < 0.70:
            r = rng.choice(repo_routes)
            planned_km = float(r["distance_km"])
            corridor = r.get("corridor_label")
            rtype = infer_route_type(planned_km, corridor)
        else:
            rtype = rng.choice(["URBAN", "HIGHWAY", "EXPRESSWAY", "GHAT"])
            if rtype == "URBAN":
                planned_km = rng.uniform(6.0, 35.0)
            elif rtype == "HIGHWAY":
                planned_km = rng.uniform(36.0, 180.0)
            elif rtype == "GHAT":
                planned_km = rng.uniform(90.0, 310.0)
            else:
                planned_km = rng.uniform(180.0, 1150.0)
            corridor = rtype

        mode = "ROAD" if planned_km < 160 else rng.choice(modes)
        progress = 0.0 if rng.random() < 0.35 else rng.uniform(0.05, 0.92)
        rem_km = max(1.5, planned_km * (1.0 - progress))

        cases = rng.randint(12, 320)
        case_wt = rng.choice([8.8, 9.2, 10.4, 11.0, 12.5, 16.0, 22.0])
        weight_kg = round(cases * case_wt, 1)
        priority = rng.choice(priorities)
        hour = rng.randint(0, 23)
        weekend = rng.random() < (2.0 / 7.0)
        peak = hour in {8, 9, 10, 17, 18, 19, 20}

        if peak and rtype == "URBAN":
            traffic = rng.choice(["MODERATE", "HIGH", "HIGH"])
        elif peak:
            traffic = rng.choice(["LOW", "MODERATE", "HIGH"])
        else:
            traffic = rng.choice(["LOW", "LOW", "MODERATE"])

        weather = rng.choice(weathers)
        exc = rng.choice(exceptions)
        signal_lost = rng.random() < (0.14 if rtype == "GHAT" else 0.04)
        deviation_km = round(rng.uniform(0.0, 4.5) if rng.random() < 0.18 else 0.0, 2)

        nominal = NOMINAL_MODE_SPEED_KMH[mode]
        if mode == "ROAD":
            nominal = {"URBAN": 30.0, "HIGHWAY": 54.0, "EXPRESSWAY": 68.0, "GHAT": 36.0}[rtype]
        speed_drop = 0.45 if exc == "BREAKDOWN" else 0.68 if (traffic == "HIGH" or weather != "CLEAR") else 1.0
        current_speed = max(8.0, rng.gauss(nominal * speed_drop, nominal * 0.14))

        actual_eta_min, delayed_breach = _simulate_ground_truth(
            rng,
            planned_km=planned_km,
            rem_km=rem_km,
            rtype=rtype,
            mode=mode,
            weight_kg=weight_kg,
            cases=cases,
            priority=priority,
            speed_kmh=current_speed,
            deviation_km=deviation_km,
            signal_lost=signal_lost,
            exc=exc,
            hour=hour,
            weekend=weekend,
            traffic=traffic,
            weather=weather,
        )

        feats = build_feature_vector(
            planned_distance_km=planned_km,
            remaining_km=rem_km,
            weight_kg=weight_kg,
            quantity_cases=cases,
            priority=priority,
            transport_mode=mode,
            route_type=rtype,
            corridor_label=corridor,
            current_speed_kmh=current_speed,
            deviation_km=deviation_km,
            signal_lost=signal_lost,
            exception_type=exc,
            hour_of_day=hour,
            is_weekend=weekend,
            traffic_level=traffic,
            weather=weather,
        )
        physics_base = max(1.0, feats[3])
        eta_multiplier = round(actual_eta_min / physics_base, 4)

        row = {name: val for name, val in zip(FEATURE_NAMES, feats)}
        row["actual_eta_minutes"] = actual_eta_min
        row["eta_multiplier"] = eta_multiplier
        row["is_delayed_breach"] = delayed_breach
        rows.append(row)

    if save_csv:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        fieldnames = FEATURE_NAMES + ["actual_eta_minutes", "eta_multiplier", "is_delayed_breach"]
        with SYNTHETIC_CSV_PATH.open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)

    return rows
