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

from . import greetings, push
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


def _kv(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT v FROM kv WHERE k=?", (key,)).fetchone()
    return row["v"] if row else None


def _opened_app_this_morning(conn: sqlite3.Connection, settings: Settings, local_now: datetime) -> bool:
    """Has her phone already put the line on the screen today? Every authenticated patient request writes a
    heartbeat, so a heartbeat after this morning's start means the app was open and she has read the line.
    Sending it again by push would be the same sentence twice in one morning."""
    row = conn.execute("SELECT last_seen_utc FROM device_state WHERE role='PATIENT'").fetchone()
    if not row:
        return False
    morning = local_now.replace(hour=greetings.load_bank()["in_app"]["first_hour"], minute=0, second=0, microsecond=0)
    seen = datetime.fromisoformat(row["last_seen_utc"]).astimezone(ZoneInfo(settings.timezone))
    return seen >= morning


def send_greeting(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> int:
    """One warm line a day, at the morning hour her family chose: at most once a day, never in the evening, and
    never on top of a dose reminder.

    Quiet when: she switched it off, push is not configured, it is not this morning's minute, the line already
    went out today, her phone already has the line on screen, or every candidate minute is taken by a dose.
    """
    if not push.configured(settings):
        return 0
    if not greetings.greeting_enabled(conn):
        return 0
    now_utc = now_utc or datetime.now(timezone.utc)
    local_now = now_utc.astimezone(ZoneInfo(settings.timezone))
    today = local_now.date()
    if _kv(conn, greetings.GREETING_SENT_KV) == today.isoformat():
        return 0
    bank = greetings.load_bank()
    offsets = load_thresholds()["medication"]["reminder_offsets_minutes"]
    busy: list[int] = []
    for _row, slot_local, _slot_utc, resolved in _slots_for_day(conn, settings, today):
        if resolved:
            continue
        minute = slot_local.hour * 60 + slot_local.minute
        busy.extend(minute + int(off) for off in offsets)
    minute = greetings.greeting_minute(busy, bank)
    if minute is None:
        return 0
    now_minute = local_now.hour * 60 + local_now.minute
    if not (minute <= now_minute < minute + bank["morning"]["send_window_minutes"]):
        return 0
    if _opened_app_this_morning(conn, settings, local_now):
        return 0
    # Marked before sending: "at most one a day" matters more than a retry, and if the push fails she still has
    # the line on the home screen. Two greetings in one morning would read like a machine.
    conn.execute("INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
                 (greetings.GREETING_SENT_KV, today.isoformat()))
    conn.commit()
    return push.send_greeting(conn, settings, greetings.line_for_date(today, bank))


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
            send_greeting(conn, settings)
            check_stale_device(conn, settings)
            send_digest(conn, settings)
            escalate_unacked(conn, settings)
        except Exception:  # noqa: BLE001
            log.exception("scheduler tick failed")
        await asyncio.sleep(interval_s)
