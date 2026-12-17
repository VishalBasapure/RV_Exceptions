from __future__ import annotations

from app.config import get_emission_factors


def estimate_carbon_kg(weight_kg: float, distance_km: float, transport_mode: str = "ROAD") -> float:
    cfg = get_emission_factors()
    factors = cfg.get("factors", {})
    ef = float(factors.get(transport_mode, 0.107))
    return round((float(weight_kg) / 1000.0) * float(distance_km) * ef, 2)


def get_emission_metadata() -> tuple[float, str]:
    cfg = get_emission_factors()
    ef = float(cfg.get("factors", {}).get("ROAD", 0.107))
    citation = str(cfg.get("citation", "UK DESNZ/DEFRA 2024 Road Freight HGV Average (0.107 kg CO2e/tonne-km)"))
    return ef, citation
