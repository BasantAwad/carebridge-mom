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
    vapid_public_key: str = field(default_factory=lambda: os.getenv("CBM_VAPID_PUBLIC_KEY", ""))
    vapid_private_key: str = field(default_factory=lambda: os.getenv("CBM_VAPID_PRIVATE_KEY", ""))
    vapid_subject: str = field(default_factory=lambda: os.getenv("CBM_VAPID_SUBJECT", ""))
    stale_hours: float = field(default_factory=lambda: float(os.getenv("CBM_STALE_HOURS", "24")))
    warning_mode: str = field(default_factory=lambda: os.getenv("CBM_WARNING_MODE", "immediate"))  # immediate | digest
    digest_hour: int = field(default_factory=lambda: int(os.getenv("CBM_DIGEST_HOUR", "20")))
    ntfy_escalation_topic: str = field(default_factory=lambda: os.getenv("CBM_NTFY_ESCALATION_TOPIC", ""))
    escalate_minutes: int = field(default_factory=lambda: int(os.getenv("CBM_ESCALATE_MINUTES", "15")))
    rate_limit_failures: int = field(default_factory=lambda: int(os.getenv("CBM_RATE_FAILURES", "10")))
    rate_limit_per_minute: int = field(default_factory=lambda: int(os.getenv("CBM_RATE_PER_MIN", "300")))
    drug_db_url: str = field(default_factory=lambda: os.getenv("CBM_DRUG_DB_URL", "https://raw.githubusercontent.com/karem505/egyptian-drug-database/main/data/egyptian-drugs.csv"))
    drug_db_cache: str = field(default_factory=lambda: os.getenv("CBM_DRUG_DB_CACHE", ""))  # empty => next to the SQLite file
    drug_db_max_age_days: float = field(default_factory=lambda: float(os.getenv("CBM_DRUG_DB_MAX_AGE_DAYS", "30")))
    scheduler_enabled: bool = field(default_factory=lambda: os.getenv("CBM_SCHEDULER", "1") == "1")
    # --- the voice assistant (docs/DECISIONS.md ADR-014) ---
    # Transcription is an optional extra: with the model missing the API says "unavailable" and the app never asks
    # for the microphone. Model size is a deployment decision; `small` int8 is what a laptop CPU runs comfortably.
    voice_enabled: bool = field(default_factory=lambda: os.getenv("CBM_VOICE", "1") == "1")
    asr_model: str = field(default_factory=lambda: os.getenv("CBM_ASR_MODEL", "small"))
    asr_compute_type: str = field(default_factory=lambda: os.getenv("CBM_ASR_COMPUTE", "int8"))
    asr_download_root: str = field(default_factory=lambda: os.getenv("CBM_ASR_HOME", ""))
    voice_max_seconds: float = field(default_factory=lambda: float(os.getenv("CBM_VOICE_MAX_SECONDS", "12")))
    voice_min_confidence: float = field(default_factory=lambda: float(os.getenv("CBM_VOICE_MIN_CONF", "0.55")))
    # --- the chat and its web search (docs/DECISIONS.md ADR-016) ---
    # Empty = search switched off, and the app says so instead of failing. Inside docker-compose this is
    # http://searxng:8080; from a phone it is never exposed, because the phone only ever talks to this API.
    searxng_url: str = field(default_factory=lambda: os.getenv("CBM_SEARXNG_URL", ""))
    searxng_timeout: float = field(default_factory=lambda: float(os.getenv("CBM_SEARXNG_TIMEOUT", "6")))


def get_settings() -> Settings:
    return Settings()
