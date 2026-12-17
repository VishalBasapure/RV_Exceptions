from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parents[2]
CONFIG_DIR = ROOT_DIR / "config" if (ROOT_DIR / "config").exists() else Path(__file__).resolve().parents[1] / "config"


class Settings(BaseSettings):
    # Reads repo-root .env or backend/.env regardless of working directory.
    model_config = SettingsConfigDict(
        env_file=(str(ROOT_DIR / ".env"), str(ROOT_DIR / "backend" / ".env")),
        extra="ignore",
    )

    database_url: str = "postgresql+psycopg://papertrail:papertrail@localhost:5432/papertrail"
    auth_mode: str = "local"  # "local" | "firebase"
    jwt_secret: str = "dev-paper-trail-change-me-in-prod"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 720
    firebase_project_id: str = ""
    sim_api_key: str = "dev-sim-key-papertrail"
    ingest_api_key: str = "dev-ingest-key-papertrail"
    cors_origins: str = "http://localhost:3000"
    telemetry_retention_hours: int = 24

    # Agentic AI (Gemini). Key stays server-side only — never expose to the frontend.
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash-lite"
    gemini_fallback_model: str = "gemini-flash-lite-latest"
    agent_max_steps: int = 6

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


def _load_yaml(filename: str) -> dict[str, Any]:
    path = CONFIG_DIR / filename
    if not path.exists():
        return {}
    with path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


@lru_cache
def get_health_rules() -> dict[str, Any]:
    return _load_yaml("health_rules.yaml")


@lru_cache
def get_emission_factors() -> dict[str, Any]:
    return _load_yaml("emission_factors.yaml")


@lru_cache
def get_skus_config() -> dict[str, dict[str, Any]]:
    data = _load_yaml("skus.yaml")
    return {item["code"]: item for item in data.get("skus", []) if "code" in item}
