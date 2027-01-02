"""Business logic. The server NEVER trusts client-computed severity: it recomputes."""
from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone

from . import interactions, notifier
from .config import Settings
from .thresholds import load_thresholds
from .thresholds import classify_bp, classify_glucose

# Generic Arabic texts. Hard-coded on purpose: an LLM must never author alert text.
ALERT_TEXT = {
    "CRITICAL_BP": ("تنبيه عاجل: قياس ضغط خطير", "افتح التطبيق لمراجعة القياس فورًا"),
    "WARNING_BP": ("تنبيه: قياس ضغط غير طبيعي", "افتح التطبيق لمراجعة القياس"),
    "CRITICAL_GLUCOSE": ("تنبيه عاجل: قياس سكر خطير", "افتح التطبيق لمراجعة القياس فورًا"),
    "WARNING_GLUCOSE": ("تنبيه: قياس سكر غير طبيعي", "افتح التطبيق لمراجعة القياس"),
    "MISSED_DOSE": ("جرعة فائتة", "ماما لم تسجّل جرعة في موعدها"),
    "SKIPPED_DOSE": ("جرعة تم تخطيها", "ماما ضغطت تخطي على جرعة"),
    "OTC_MED_ADDED": ("دواء/فيتامين جديد", "ماما أضافت عنصرًا جديدًا ويحتاج مراجعتك"),
    "LOW_STOCK": ("دواء قارب على الانتهاء", "عنصر في أدوية ماما قارب على الانتهاء"),
    "DEVICE_STALE": ("تليفون ماما مش متصل", "تليفون ماما لم يتصل بالسيرفر منذ فترة طويلة"),
    "INTERACTION_WARNING": ("تحذير: احتمال تداخل دوائي", "في عنصر جديد يحتاج مراجعتك قبل الموافقة"),
    "SOS_BUTTON": ("طوارئ", "ماما ضغطت زر الطوارئ"),
}


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def create_alert(conn: sqlite3.Connection, settings: Settings, alert_type: str, severity: str, reference_id: str | None, push: bool = True) -> str:
    title, body = ALERT_TEXT[alert_type]
    alert_id = str(uuid.uuid4())
    now = utcnow()
    conn.execute(
        "INSERT INTO caregiver_alerts(alert_id,alert_type,severity,reference_id,title_ar,body_ar,triggered_at_utc)"
        " VALUES (?,?,?,?,?,?,?)",
        (alert_id, alert_type, severity, reference_id, title, body, now),
    )
    conn.commit()
    if push and notifier.send_caregiver(settings, severity, title, body):
        conn.execute("UPDATE caregiver_alerts SET delivered_at_utc=? WHERE alert_id=?", (utcnow(), alert_id))
        conn.commit()
    return alert_id


def _audit(conn, role, action, table, target_id, payload):
    conn.execute(
        "INSERT INTO audit_logs(audit_id,actor_role,action_type,target_table,target_id,new_value_json,created_at)"
        " VALUES (?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), role, action, table, target_id, json.dumps(payload, ensure_ascii=False), utcnow()),
    )


def apply_event(conn: sqlite3.Connection, settings: Settings, role: str, ev: dict) -> str:
    """Returns 'applied' | 'duplicate' | 'rejected:<reason>'. Idempotent by event_id."""
    if conn.execute("SELECT 1 FROM processed_events WHERE event_id=?", (ev["event_id"],)).fetchone():
        return "duplicate"
    entity, p = ev["entity"], ev["payload"]
    result = "applied"
    if entity == "health_measurement":
        result = _apply_measurement(conn, settings, p)
    elif entity == "dose_log":
        result = _apply_dose(conn, settings, p, role)
    elif entity == "medication":
        result = _apply_medication(conn, settings, role, p)
    elif entity == "schedule":
        result = _apply_schedule(conn, role, p)
    elif entity == "greeting_pref":
        result = _apply_greeting_pref(conn, p)
    elif entity == "sos":
        create_alert(conn, settings, "SOS_BUTTON", "CRITICAL", p.get("id"))
    else:
        return f"rejected:unknown_entity:{entity}"
    if result == "applied":
        conn.execute("INSERT INTO processed_events(event_id,processed_at) VALUES (?,?)", (ev["event_id"], utcnow()))
        _audit(conn, role, ev.get("op", "UPSERT"), entity, p.get("id", ""), p)
        conn.commit()
    return result


def _apply_measurement(conn, settings, p) -> str:
    if p["metric_type"] == "BLOOD_PRESSURE":
        if p.get("secondary_value") is None:
            return "rejected:missing_diastolic"
        sev = classify_bp(p["primary_value"], p["secondary_value"])
    elif p["metric_type"] == "BLOOD_GLUCOSE":
        sev = classify_glucose(p["primary_value"], p.get("meal_context", "UNKNOWN"))
    else:
        return "rejected:bad_metric"
    if sev == "INVALID":
        return "rejected:out_of_physiological_range"  # client must ask the user to re-enter
    conn.execute(
        "INSERT OR IGNORE INTO health_measurements(measurement_id,metric_type,primary_value,secondary_value,pulse_bpm,"
        "unit,meal_context,severity_level,capture_method,measured_at_utc,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (p["id"], p["metric_type"], p["primary_value"], p.get("secondary_value"), p.get("pulse_bpm"), p["unit"],
         p.get("meal_context", "UNKNOWN"), sev, p["capture_method"], p["measured_at_utc"], utcnow()),
    )
    conn.commit()
    kind = "BP" if p["metric_type"] == "BLOOD_PRESSURE" else "GLUCOSE"
    if sev.startswith("CRITICAL"):
        create_alert(conn, settings, f"CRITICAL_{kind}", "CRITICAL", p["id"])
    elif sev.startswith("WARNING"):
        # digest mode: store now, push once a day (alert-fatigue control). CRITICAL is never delayed.
        create_alert(conn, settings, f"WARNING_{kind}", "WARNING", p["id"], push=settings.warning_mode != "digest")
    return "applied"


RESOLVED = ("TAKEN", "SKIPPED", "MISSED")


def canonical_slot(raw: str) -> str:
    """One instant = one string. "…T18:00:00.000Z" and "…T18:00:00+00:00" are the same dose slot, and the unique
    index can only stop a double dose if both spell it the same way."""
    dt = datetime.fromisoformat(str(raw).strip().replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("scheduled_datetime_utc must carry a UTC offset")
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def _resolve_slot_conflict(conn, settings, role, p, slot: str) -> str:
    """A row already owns this slot. A late "taken" may correct a MISSED/SKIPPED row in place; nothing else may."""
    row = conn.execute(
        "SELECT dose_log_id, status FROM dose_logs WHERE schedule_id=? AND scheduled_datetime_utc=? AND status IN ('TAKEN','SKIPPED','MISSED')",
        (p["schedule_id"], slot)).fetchone()
    if not row:
        return "rejected:duplicate_slot"
    if p["status"] != "TAKEN" or row["status"] not in ("MISSED", "SKIPPED"):
        return "rejected:slot_already_resolved"  # already taken: keep the first, never overwrite
    conn.execute("UPDATE dose_logs SET status='TAKEN', action_datetime_utc=?, logged_via=? WHERE dose_log_id=?",
                 (p.get("action_datetime_utc") or utcnow(), p["logged_via"], row["dose_log_id"]))
    conn.commit()
    _audit(conn, role, "CORRECT", "dose_log", row["dose_log_id"], {"from": row["status"], "to": "TAKEN", "slot": slot})
    _decrement_stock(conn, settings, p["medication_id"])
    return "applied"


def _apply_dose(conn, settings, p, role: str = "PATIENT") -> str:
    try:
        slot = canonical_slot(p["scheduled_datetime_utc"])
    except (ValueError, TypeError):
        return "rejected:bad_slot_time"
    if p["status"] in ("TAKEN", "SKIPPED"):
        early = load_thresholds()["medication"]["early_log_minutes"]
        if datetime.fromisoformat(slot) > datetime.now(timezone.utc) + timedelta(minutes=early):
            return "rejected:too_early"  # a tap hours before the dose must not silence its reminder
    try:
        conn.execute(
            "INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,action_datetime_utc,"
            "status,logged_via,created_at) VALUES (?,?,?,?,?,?,?,?)",
            (p["id"], p["schedule_id"], p["medication_id"], slot, p.get("action_datetime_utc"),
             p["status"], p["logged_via"], utcnow()),
        )
        conn.commit()
    except sqlite3.IntegrityError:
        return _resolve_slot_conflict(conn, settings, role, p, slot)
    if p["status"] == "SKIPPED":
        create_alert(conn, settings, "SKIPPED_DOSE", "WARNING", p["id"])
    elif p["status"] == "TAKEN":
        _decrement_stock(conn, settings, p["medication_id"])
    return "applied"


def _decrement_stock(conn, settings, medication_id: str) -> None:
    """One TAKEN = one unit. Alert ONCE when remaining days < threshold (flag reset when stock is edited)."""
    conn.execute("UPDATE medications SET current_stock = MAX(COALESCE(current_stock,0) - 1, 0) WHERE medication_id=?",
                 (medication_id,))
    row = conn.execute("SELECT current_stock, low_stock_alerted FROM medications WHERE medication_id=?",
                       (medication_id,)).fetchone()
    conn.commit()
    if not row:
        return
    per_day = conn.execute("SELECT COUNT(*) FROM medication_schedules WHERE medication_id=? AND is_enabled=1",
                           (medication_id,)).fetchone()[0] or 1
    low_days = load_thresholds()["medication"]["low_stock_days"]
    if row["current_stock"] / per_day < low_days and not row["low_stock_alerted"]:
        conn.execute("UPDATE medications SET low_stock_alerted=1 WHERE medication_id=?", (medication_id,))
        conn.commit()
        create_alert(conn, settings, "LOW_STOCK", "WARNING", medication_id)


def _apply_medication(conn, settings, role, p) -> str:
    # Patient-added items are ALWAYS pending until the caregiver approves (server-enforced).
    if role == "PATIENT":
        approval = "PENDING_CAREGIVER_REVIEW"
        source = "OTC_SELF_ADDED"
    else:
        approval = p.get("approval_status", "APPROVED")
        source = p.get("source_type", "CAREGIVER_ADDED")
    existing = conn.execute("SELECT approval_status FROM medications WHERE medication_id=?", (p["id"],)).fetchone()
    if existing and role == "PATIENT":
        return "rejected:patient_cannot_edit_existing_medication"
    conn.execute(
        "INSERT INTO medications(medication_id,name_en,name_ar,strength,instructions_ar,source_type,approval_status,"
        "is_active,current_stock,generic_ingredient,interaction_tags,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) "
        "ON CONFLICT(medication_id) DO UPDATE SET name_en=excluded.name_en,name_ar=excluded.name_ar,"
        "strength=excluded.strength,instructions_ar=excluded.instructions_ar,approval_status=excluded.approval_status,"
        "is_active=excluded.is_active,current_stock=excluded.current_stock,"
        "generic_ingredient=excluded.generic_ingredient,interaction_tags=excluded.interaction_tags,"
        "low_stock_alerted=CASE WHEN excluded.current_stock<>medications.current_stock THEN 0 ELSE medications.low_stock_alerted END,"
        "updated_at=excluded.updated_at",
        (p["id"], p["name_en"], p.get("name_ar"), p["strength"], p["instructions_ar"], source, approval,
         int(p.get("is_active", 1)), p.get("current_stock", 30), p.get("generic_ingredient"),
         json.dumps(p.get("interaction_tags") or []), utcnow()),
    )
    warnings = interactions.check_new_medication(conn, p["id"])
    conn.execute("UPDATE medications SET interaction_warning_ar=? WHERE medication_id=?", (" • ".join(warnings) or None, p["id"]))
    conn.commit()
    if warnings:
        create_alert(conn, settings, "INTERACTION_WARNING", "WARNING", p["id"])
    if role == "PATIENT":
        create_alert(conn, settings, "OTC_MED_ADDED", "INFO", p["id"])
    return "applied"


def _apply_greeting_pref(conn, p) -> str:
    """Her switch for the morning line, queued from her phone like every other action (offline-safe, idempotent).
    The phone also stops on its own at once; this is what stops the server from pushing."""
    if "enabled" not in p:
        return "rejected:missing_field:enabled"
    if not isinstance(p["enabled"], bool):
        return "rejected:bad_enabled"
    conn.execute("INSERT INTO kv(k,v) VALUES ('greeting',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
                 ("on" if p["enabled"] else "off",))
    conn.commit()
    return "applied"


def _apply_schedule(conn, role, p) -> str:
    if role != "CAREGIVER":
        return "rejected:caregiver_only"
    if not conn.execute("SELECT 1 FROM medications WHERE medication_id=?", (p["medication_id"],)).fetchone():
        return "rejected:unknown_medication"
    hh, _, mm = p["scheduled_time_local"].partition(":")
    if not (hh.isdigit() and mm.isdigit() and 0 <= int(hh) < 24 and 0 <= int(mm) < 60):
        return "rejected:bad_time"
    conn.execute(
        "INSERT INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,days_of_week,"
        "grace_period_minutes,is_enabled,updated_at) VALUES (?,?,?,?,?,?,?) "
        "ON CONFLICT(schedule_id) DO UPDATE SET scheduled_time_local=excluded.scheduled_time_local,"
        "days_of_week=excluded.days_of_week,grace_period_minutes=excluded.grace_period_minutes,"
        "is_enabled=excluded.is_enabled,updated_at=excluded.updated_at",
        (p["id"], p["medication_id"], p["scheduled_time_local"], p.get("days_of_week", "1,2,3,4,5,6,7"),
         int(p.get("grace_period_minutes", 30)), int(p.get("is_enabled", 1)), utcnow()),
    )
    conn.commit()
    return "applied"
