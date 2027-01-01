"""Deterministic severity classification.

Rules come ONLY from shared/thresholds.default.json. No LLM is ever involved here.
"""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

SHARED = Path(os.getenv("CBM_SHARED_DIR") or Path(__file__).resolve().parents[2] / "shared")


def validate_thresholds(t: dict) -> None:
    """Refuse nonsensical thresholds (e.g. a typo making warning > critical). Raises ValueError."""
    def num(d, *keys):
        for k in keys:
            d = d[k]
        if isinstance(d, bool) or not isinstance(d, (int, float)):
            raise ValueError(f"threshold {'.'.join(keys)} must be a number")
        return d
    try:
        bp = ("blood_pressure",)
        if not (num(t, *bp, "valid_range", "systolic_min") < num(t, *bp, "critical_low", "systolic_lt")
                < num(t, *bp, "warning_high", "systolic_gte") < num(t, *bp, "critical_high", "systolic_gte")
                < num(t, *bp, "valid_range", "systolic_max")):
            raise ValueError("systolic thresholds must satisfy min < critical_low < warning_high < critical_high < max")
        if not (num(t, *bp, "valid_range", "diastolic_min") < num(t, *bp, "critical_low", "diastolic_lt")
                < num(t, *bp, "warning_high", "diastolic_gte") < num(t, *bp, "critical_high", "diastolic_gte")
                < num(t, *bp, "valid_range", "diastolic_max")):
            raise ValueError("diastolic thresholds must satisfy min < critical_low < warning_high < critical_high < max")
        g = ("glucose_mgdl",)
        if not (num(t, *g, "valid_range", "min") < num(t, *g, "critical_low_lt") < num(t, *g, "fasting", "warning_high_gt")
                < num(t, *g, "fasting", "critical_high_gt") <= num(t, *g, "critical_high_any_time_gt") < num(t, *g, "valid_range", "max")):
            raise ValueError("glucose thresholds must be ordered: min < critical_low < fasting warning < fasting critical <= any-time critical < max")
        if not (num(t, *g, "postprandial_2h", "warning_high_gt") < num(t, *g, "critical_high_any_time_gt")):
            raise ValueError("postprandial warning must be below the any-time critical threshold")
        num(t, *g, "unknown_context_warning_high_gt")
        for k in ("grace_period_minutes", "low_stock_days", "early_log_minutes"):
            num(t, "medication", k)
        if not all(isinstance(x, (int, float)) for x in t["medication"]["reminder_offsets_minutes"]):
            raise ValueError("reminder_offsets_minutes must be numbers")
    except (KeyError, TypeError) as e:
        raise ValueError(f"thresholds file is missing or malformed: {e}") from e


@lru_cache(maxsize=4)
def _load(path: str) -> dict:
    t = json.loads(Path(path).read_text(encoding="utf-8"))
    validate_thresholds(t)
    return t


def load_thresholds(path: str | None = None) -> dict:
    """Default file, or the physician-approved per-patient file named by CBM_THRESHOLDS_PATH."""
    return _load(str(path or os.getenv("CBM_THRESHOLDS_PATH") or SHARED / "thresholds.default.json"))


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
