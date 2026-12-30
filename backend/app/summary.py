"""Read-only analytics for the caregiver dashboard and the printable doctor summary.
Deterministic arithmetic only. The trajectory label is a simple heuristic (NOT clinical advice; see docs/SAFETY.md)."""
from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

MIN_READINGS = 3
BP_DELTA = 5.0       # mmHg change in mean systolic between 14-day windows
ADHERENCE_DELTA = 5.0  # percentage points


def _adherence(conn, start: str, end: str):
    r = conn.execute(
        "SELECT SUM(status='TAKEN') t, SUM(status IN ('SKIPPED','MISSED')) m FROM dose_logs "
        "WHERE scheduled_datetime_utc>=? AND scheduled_datetime_utc<?", (start, end)).fetchone()
    t, m = r["t"] or 0, r["m"] or 0
    return {"taken": t, "not_taken": m, "pct": round(100 * t / (t + m), 1) if t + m else None}


def _bp(conn, start: str, end: str):
    r = conn.execute(
        "SELECT COUNT(*) n, AVG(primary_value) s, AVG(secondary_value) d, MAX(primary_value) smax FROM health_measurements "
        "WHERE metric_type='BLOOD_PRESSURE' AND measured_at_utc>=? AND measured_at_utc<?", (start, end)).fetchone()
    return {"count": r["n"], "avg_systolic": round(r["s"], 1) if r["n"] else None,
            "avg_diastolic": round(r["d"], 1) if r["n"] else None, "max_systolic": r["smax"]}


def _glucose(conn, start: str, end: str):
    out = {}
    for key, cond in (("fasting", "meal_context='FASTING'"), ("other", "meal_context<>'FASTING'")):
        r = conn.execute(f"SELECT COUNT(*) n, AVG(primary_value) a, MAX(primary_value) mx, MIN(primary_value) mn FROM health_measurements "
                         f"WHERE metric_type='BLOOD_GLUCOSE' AND {cond} AND measured_at_utc>=? AND measured_at_utc<?", (start, end)).fetchone()
        out[key] = {"count": r["n"], "avg": round(r["a"], 1) if r["n"] else None, "max": r["mx"], "min": r["mn"]}
    return out


def _part_of_day(hour: int) -> str:
    return "morning" if 5 <= hour < 12 else "afternoon" if 12 <= hour < 17 else "evening" if 17 <= hour < 22 else "night"


def adherence_by_part_of_day(conn, start: str, end: str, tz: str = "Africa/Cairo") -> dict:
    out = {p: {"taken": 0, "not_taken": 0, "pct": None} for p in ("morning", "afternoon", "evening", "night")}
    for r in conn.execute("SELECT scheduled_datetime_utc d, status FROM dose_logs WHERE scheduled_datetime_utc>=? AND scheduled_datetime_utc<? "
                          "AND status IN ('TAKEN','SKIPPED','MISSED')", (start, end)):
        part = _part_of_day(datetime.fromisoformat(r["d"]).astimezone(ZoneInfo(tz)).hour)
        out[part]["taken" if r["status"] == "TAKEN" else "not_taken"] += 1
    for v in out.values():
        n = v["taken"] + v["not_taken"]
        v["pct"] = round(100 * v["taken"] / n, 1) if n else None
    return out


def trajectory(conn, now: datetime) -> dict:
    cur_s, prev_s, prev_e = ((now - timedelta(days=d)).isoformat() for d in (14, 28, 14))
    end = now.isoformat()
    bp_c, bp_p = _bp(conn, cur_s, end), _bp(conn, prev_s, prev_e)
    ad_c, ad_p = _adherence(conn, cur_s, end), _adherence(conn, prev_s, prev_e)

    def label(delta, good_when_negative, threshold):
        if delta is None:
            return "INSUFFICIENT_DATA"
        if abs(delta) < threshold:
            return "STABLE"
        return "IMPROVING" if (delta < 0) == good_when_negative else "WORSENING"

    bp_delta = (bp_c["avg_systolic"] - bp_p["avg_systolic"]) if bp_c["count"] >= MIN_READINGS and bp_p["count"] >= MIN_READINGS else None
    ad_delta = (ad_c["pct"] - ad_p["pct"]) if ad_c["pct"] is not None and ad_p["pct"] is not None else None
    return {"bp": label(bp_delta, True, BP_DELTA), "adherence": label(ad_delta, False, ADHERENCE_DELTA),
            "bp_delta_systolic": None if bp_delta is None else round(bp_delta, 1),
            "adherence_delta_pct": None if ad_delta is None else round(ad_delta, 1),
            "note": "Heuristic comparison of the last 14 days vs the 14 days before. Not clinical advice."}


def build_summary(conn: sqlite3.Connection, days: int = 30, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    start, end = (now - timedelta(days=days)).isoformat(), now.isoformat()
    meds = [dict(r) for r in conn.execute(
        "SELECT name_en,name_ar,strength,instructions_ar,source_type,approval_status,is_active,current_stock "
        "FROM medications ORDER BY source_type,name_en")]
    return {
        "days": days, "generated_at_utc": end,
        "adherence": _adherence(conn, start, end), "adherence_by_part_of_day": adherence_by_part_of_day(conn, start, end), "blood_pressure": _bp(conn, start, end),
        "glucose": _glucose(conn, start, end), "trajectory": trajectory(conn, now),
        "medications": {"prescribed": [m for m in meds if m["source_type"] != "OTC_SELF_ADDED" and m["is_active"]],
                        "otc_self_added": [m for m in meds if m["source_type"] == "OTC_SELF_ADDED" and m["is_active"]],
                        "discontinued": [m for m in meds if not m["is_active"]]},
        "recent_measurements": [dict(r) for r in conn.execute(
            "SELECT metric_type,primary_value,secondary_value,pulse_bpm,meal_context,severity_level,measured_at_utc "
            "FROM health_measurements WHERE measured_at_utc>=? ORDER BY measured_at_utc DESC LIMIT 200", (start,))],
    }
