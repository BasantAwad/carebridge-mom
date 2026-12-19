from __future__ import annotations

import os
from dataclasses import dataclass, field


def _split(v: str) -> list[str]:
    return [x.strip() for x in v.split(",") if x.strip()]


@dataclass(frozen=True)
class Settings:
    db_path: str = field(default_factory=lambda: os.getenv("CBM_DB_PATH", "data/carebridge.sqlite3"))
    timezone: str = field(default_factory=lambda: os.getenv("CBM_TZ", "Africa/Cairo"))
    # Two shared secrets (household of 2). Empty = refuse to start in production (see main.py).
    patient_token: str = field(default_factory=lambda: os.getenv("CBM_PATIENT_TOKEN", ""))
    caregiver_token: str = field(default_factory=lambda: os.getenv("CBM_CAREGIVER_TOKEN", ""))
    ntfy_url: str = field(default_factory=lambda: os.getenv("CBM_NTFY_URL", ""))
    ntfy_caregiver_topic: str = field(default_factory=lambda: os.getenv("CBM_NTFY_CAREGIVER_TOPIC", ""))
    ntfy_token: str = field(default_factory=lambda: os.getenv("CBM_NTFY_TOKEN", ""))
    cors_origins: list[str] = field(default_factory=lambda: _split(os.getenv("CBM_CORS_ORIGINS", "")))
    scheduler_enabled: bool = field(default_factory=lambda: os.getenv("CBM_SCHEDULER", "1") == "1")


def get_settings() -> Settings:
    return Settings()
