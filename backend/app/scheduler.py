"""Server-side missed-dose detector.

Why server-side: a PWA cannot guarantee exact local alarms when closed (see docs/DECISIONS.md ADR-002),
so the server is the authority that notices a dose was never logged.
"""
from __future__ import annotations

import asyncio
import logging
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from .config import Settings
from .services import create_alert, utcnow

log = logging.getLogger("carebridge.scheduler")


def check_missed_doses(conn: sqlite3.Connection, settings: Settings, now_utc: datetime | None = None) -> int:
    """Mark overdue slots MISSED (once) and alert the caregiver. Returns number of new MISSED logs."""
    now_utc = now_utc or datetime.now(timezone.utc)
    tz = ZoneInfo(settings.timezone)
    local_now = now_utc.astimezone(tz)
    created = 0
    rows = conn.execute(
        "SELECT s.schedule_id, s.medication_id, s.scheduled_time_local, s.days_of_week, s.grace_period_minutes, s.updated_at "
        "FROM medication_schedules s JOIN medications m ON m.medication_id=s.medication_id "
        "WHERE s.is_enabled=1 AND m.is_active=1 AND m.approval_status='APPROVED'"
    ).fetchall()
    for r in rows:
        # ISO weekday: Monday=1..Sunday=7 (matches days_of_week column)
        if str(local_now.isoweekday()) not in r["days_of_week"].split(","):
            continue
        hh, mm = map(int, r["scheduled_time_local"].split(":"))
        slot_local = local_now.replace(hour=hh, minute=mm, second=0, microsecond=0)
        deadline = slot_local + timedelta(minutes=r["grace_period_minutes"])
        if local_now < deadline:
            continue
        # Never back-fill: a schedule created/edited after the slot must not produce a phantom MISSED.
        if slot_local < datetime.fromisoformat(r["updated_at"]).astimezone(tz):
            continue
        slot_utc = slot_local.astimezone(timezone.utc).isoformat(timespec="seconds")
        exists = conn.execute(
            "SELECT 1 FROM dose_logs WHERE schedule_id=? AND scheduled_datetime_utc=? AND status IN ('TAKEN','SKIPPED','MISSED')",
            (r["schedule_id"], slot_utc),
        ).fetchone()
        if exists:
            continue
        log_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,action_datetime_utc,"
            "status,logged_via,created_at) VALUES (?,?,?,?,?,'MISSED','AUTO_TIMEOUT',?)",
            (log_id, r["schedule_id"], r["medication_id"], slot_utc, utcnow(), utcnow()),
        )
        conn.commit()
        create_alert(conn, settings, "MISSED_DOSE", "WARNING", log_id)
        created += 1
    return created


async def run_forever(conn: sqlite3.Connection, settings: Settings, interval_s: int = 60) -> None:
    while True:
        try:
            n = check_missed_doses(conn, settings)
            if n:
                log.info("marked %d missed doses", n)
        except Exception:  # noqa: BLE001
            log.exception("scheduler tick failed")
        await asyncio.sleep(interval_s)
