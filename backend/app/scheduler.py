"""Server-side scheduler: reminders to mom, missed-dose detector, stale-device alert.

Why server-side: a PWA cannot guarantee exact local alarms when closed (docs/DECISIONS.md ADR-002),
so the server is the authority that notices a dose was never logged.
"""
from __future__ import annotations

import asyncio
import logging
import sqlite3
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from . import push
from .config import Settings
from .services import create_alert, utcnow
from .thresholds import load_thresholds

log = logging.getLogger("carebridge.scheduler")
REMINDER_WINDOW_MIN = 10  # never send a reminder more than this late (e.g. after server downtime)


LATE_LOOKBACK_HOURS = 12  # how long after its grace window a slot may still be marked missed (server downtime)


def _slots_for_day(conn: sqlite3.Connection, settings: Settings, day: date):
    """Yield (row, slot_local, slot_utc_iso, resolved) for every approved, active schedule on that local date.
    Never yields slots before the schedule was created/edited (no back-fill)."""
    tz = ZoneInfo(settings.timezone)
    rows = conn.execute(
        "SELECT s.schedule_id, s.medication_id, s.scheduled_time_local, s.days_of_week, s.grace_period_minutes, s.updated_at "
        "FROM medication_schedules s JOIN medications m ON m.medication_id=s.medication_id "
        "WHERE s.is_enabled=1 AND m.is_active=1 AND m.approval_status='APPROVED'"
    ).fetchall()
    for r in rows:
        if str(day.isoweekday()) not in r["days_of_week"].split(","):  # ISO: Mon=1..Sun=7
            continue
        hh, mm = map(int, r["scheduled_time_local"].split(":"))
        slot_local = datetime.combine(day, time(hh, mm), tzinfo=tz)
        if slot_local < datetime.fromisoformat(r["updated_at"]).astimezone(tz):
            continue
        slot_utc = slot_local.astimezone(timezone.utc).isoformat(timespec="seconds")
        resolved = conn.execute(
            "SELECT 1 FROM dose_logs WHERE schedule_id=? AND scheduled_datetime_utc=? AND status IN ('TAKEN','SKIPPED','MISSED')",
            (r["schedule_id"], slot_utc)).fetchone() is not None
        yield r, slot_local, slot_utc, resolved


def _slots_recent(conn: sqlite3.Connection, settings: Settings, now_utc: datetime):
    """Today plus yesterday: a slot late enough to cross midnight (23:50 + 30 min grace) only becomes overdue
    on the next local date, and dropping yesterday would hide the last dose of the day for ever."""
    today = now_utc.astimezone(ZoneInfo(settings.timezone)).date()
    for day in (today - timedelta(days=1), today):
        yield from _slots_for_day(conn, settings, day)


def check_missed_doses(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> int:
    """Mark overdue slots MISSED (once) and alert the caregiver. Returns number of new MISSED logs."""
    now_utc = now_utc or datetime.now(timezone.utc)
    local_now = now_utc.astimezone(ZoneInfo(settings.timezone))
    created = 0
    for r, slot_local, slot_utc, resolved in list(_slots_recent(conn, settings, now_utc)):
        if resolved:
            continue
        overdue_since = slot_local + timedelta(minutes=r["grace_period_minutes"])
        if local_now < overdue_since or local_now > overdue_since + timedelta(hours=LATE_LOOKBACK_HOURS):
            continue  # not due yet, or too old to be worth a fresh alert after a long outage
        log_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,action_datetime_utc,"
            "status,logged_via,created_at) VALUES (?,?,?,?,?,'MISSED','AUTO_TIMEOUT',?)",
            (log_id, r["schedule_id"], r["medication_id"], slot_utc, utcnow(), utcnow()))
        conn.commit()
        create_alert(conn, settings, "MISSED_DOSE", "WARNING", log_id)
        created += 1
    return created


def send_reminders(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> int:
    """Web Push reminders at the offsets from thresholds.medication.reminder_offsets_minutes (default T+0, T+15)."""
    if not push.configured(settings):
        return 0
    now_utc = now_utc or datetime.now(timezone.utc)
    local_now = now_utc.astimezone(ZoneInfo(settings.timezone))
    offsets = load_thresholds()["medication"]["reminder_offsets_minutes"]
    sent = 0
    today = local_now.date()
    for r, slot_local, slot_utc, resolved in list(_slots_for_day(conn, settings, today)):
        if resolved:
            continue
        for off in offsets:
            due = slot_local + timedelta(minutes=off)
            if not (due <= local_now < due + timedelta(minutes=REMINDER_WINDOW_MIN)):
                continue
            cur = conn.execute("INSERT OR IGNORE INTO reminders_sent(schedule_id,slot_utc,offset_min) VALUES (?,?,?)",
                               (r["schedule_id"], slot_utc, off))
            conn.commit()
            if cur.rowcount == 0:
                continue  # already sent
            title, body = ("ميعاد الدوا", "افتحي رعاية ماما وسجّلي الدوا") if off == 0 else ("افتكري الدوا", "لسه ما سجلتيش الدوا")
            # T+0 is the dose alarm: it opens the dose screen and asks the OS to vibrate. T+15 stays a quiet nudge,
            # because a second alarm for the same dose trains her to ignore both.
            if off == 0:
                push.send_dose_alarm(conn, settings, title, body)
            else:
                push.send_to_patient(conn, settings, title, body)
            sent += 1
    return sent


def check_stale_device(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> bool:
    """Dead-man's switch: alert once if the patient's phone has not contacted the server for stale_hours."""
    now_utc = now_utc or datetime.now(timezone.utc)
    row = conn.execute("SELECT last_seen_utc, stale_alerted FROM device_state WHERE role='PATIENT'").fetchone()
    if not row or row["stale_alerted"]:
        return False
    if now_utc - datetime.fromisoformat(row["last_seen_utc"]) < timedelta(hours=settings.stale_hours):
        return False
    conn.execute("UPDATE device_state SET stale_alerted=1 WHERE role='PATIENT'")
    conn.commit()
    create_alert(conn, settings, "DEVICE_STALE", "WARNING", None)
    return True


def send_digest(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> int:
    """Digest mode only: one generic push per day summarising stored WARNING alerts (count only, no values)."""
    if settings.warning_mode != "digest":
        return 0
    now_utc = now_utc or datetime.now(timezone.utc)
    local = now_utc.astimezone(ZoneInfo(settings.timezone))
    today = local.date().isoformat()
    if local.hour < settings.digest_hour or (conn.execute("SELECT v FROM kv WHERE k='digest_date'").fetchone() or [None])[0] == today:
        return 0
    rows = conn.execute("SELECT alert_id FROM caregiver_alerts WHERE alert_type IN ('WARNING_BP','WARNING_GLUCOSE') "
                        "AND delivered_at_utc IS NULL AND acknowledged_at_utc IS NULL").fetchall()
    conn.execute("INSERT INTO kv(k,v) VALUES ('digest_date',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (today,))
    conn.commit()
    if not rows:
        return 0
    from . import notifier
    notifier.send_caregiver(settings, "INFO", "ملخص اليوم", f"في {len(rows)} قياسات تحتاج مراجعتك في التطبيق")
    conn.executemany("UPDATE caregiver_alerts SET delivered_at_utc=? WHERE alert_id=?", [(utcnow(), r["alert_id"]) for r in rows])
    conn.commit()
    return len(rows)


def escalate_unacked(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> int:
    """CRITICAL alert not acknowledged within escalate_minutes -> push once to the second caregiver's topic."""
    if not settings.ntfy_escalation_topic:
        return 0
    from . import notifier
    now_utc = now_utc or datetime.now(timezone.utc)
    cutoff = (now_utc - timedelta(minutes=settings.escalate_minutes)).isoformat(timespec="seconds")
    rows = conn.execute("SELECT alert_id FROM caregiver_alerts WHERE severity='CRITICAL' AND acknowledged_at_utc IS NULL "
                        "AND escalated_at_utc IS NULL AND triggered_at_utc<=?", (cutoff,)).fetchall()
    for r in rows:
        notifier.send_caregiver(settings, "CRITICAL", "تنبيه عاجل لم يتم الرد عليه", "في تنبيه عاجل عن ماما لم يتم الاطلاع عليه", topic=settings.ntfy_escalation_topic)
        conn.execute("UPDATE caregiver_alerts SET escalated_at_utc=? WHERE alert_id=?", (utcnow(), r["alert_id"]))
    conn.commit()
    return len(rows)


async def run_forever(conn: sqlite3.Connection, settings: Settings, interval_s: int = 60) -> None:
    while True:
        try:
            check_missed_doses(conn, settings)
            send_reminders(conn, settings)
            check_stale_device(conn, settings)
            send_digest(conn, settings)
            escalate_unacked(conn, settings)
        except Exception:  # noqa: BLE001
            log.exception("scheduler tick failed")
        await asyncio.sleep(interval_s)
