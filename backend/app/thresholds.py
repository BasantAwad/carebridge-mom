"""Deterministic severity classification.

Rules come ONLY from shared/thresholds.default.json. No LLM is ever involved here.
"""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

SHARED = Path(os.getenv("CBM_SHARED_DIR") or Path(__file__).resolve().parents[2] / "shared")


@lru_cache(maxsize=1)
def load_thresholds(path: str | None = None) -> dict:
    p = Path(path) if path else SHARED / "thresholds.default.json"
    return json.loads(p.read_text(encoding="utf-8"))


def classify_bp(sys_: float, dia: float, t: dict | None = None) -> str:
    t = t or load_thresholds()
    bp = t["blood_pressure"]
    r = bp["valid_range"]
    if not (r["systolic_min"] <= sys_ <= r["systolic_max"] and r["diastolic_min"] <= dia <= r["diastolic_max"]):
        return "INVALID"
    ch, wh, cl = bp["critical_high"], bp["warning_high"], bp["critical_low"]
    if sys_ >= ch["systolic_gte"] or dia >= ch["diastolic_gte"]:
        return "CRITICAL_HIGH"
    if sys_ < cl["systolic_lt"] or dia < cl["diastolic_lt"]:
        return "CRITICAL_LOW"
    if sys_ >= wh["systolic_gte"] or dia >= wh["diastolic_gte"]:
        return "WARNING_HIGH"
    return "NORMAL"


def classify_glucose(mgdl: float, context: str, t: dict | None = None) -> str:
    t = t or load_thresholds()
    g = t["glucose_mgdl"]
    r = g["valid_range"]
    if not (r["min"] <= mgdl <= r["max"]):
        return "INVALID"
    if mgdl < g["critical_low_lt"]:
        return "CRITICAL_LOW"
    if mgdl > g["critical_high_any_time_gt"]:
        return "CRITICAL_HIGH"
    if context == "FASTING":
        if mgdl > g["fasting"]["critical_high_gt"]:
            return "CRITICAL_HIGH"
        if mgdl > g["fasting"]["warning_high_gt"]:
            return "WARNING_HIGH"
        return "NORMAL"
    if context == "AFTER_MEAL_2H":
        return "WARNING_HIGH" if mgdl > g["postprandial_2h"]["warning_high_gt"] else "NORMAL"
    # BEFORE_MEAL / BEDTIME / UNKNOWN: documented open question in docs/SAFETY.md
    return "WARNING_HIGH" if mgdl > g["unknown_context_warning_high_gt"] else "NORMAL"
