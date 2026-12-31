from __future__ import annotations

import sqlite3
import threading
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS processed_events (
    event_id TEXT PRIMARY KEY,
    processed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS medications (
    medication_id TEXT PRIMARY KEY,
    name_en TEXT NOT NULL,
    name_ar TEXT,
    strength TEXT NOT NULL,
    instructions_ar TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('PRESCRIPTION','OTC_SELF_ADDED','CAREGIVER_ADDED')),
    approval_status TEXT NOT NULL DEFAULT 'APPROVED'
        CHECK (approval_status IN ('APPROVED','PENDING_CAREGIVER_REVIEW','REJECTED')),
    is_active INTEGER NOT NULL DEFAULT 1,
    current_stock INTEGER DEFAULT 30,
    low_stock_alerted INTEGER NOT NULL DEFAULT 0,
    generic_ingredient TEXT,
    interaction_tags TEXT,
    interaction_warning_ar TEXT,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS medication_schedules (
    schedule_id TEXT PRIMARY KEY,
    medication_id TEXT NOT NULL REFERENCES medications(medication_id),
    scheduled_time_local TEXT NOT NULL,
    days_of_week TEXT NOT NULL DEFAULT '1,2,3,4,5,6,7',
    grace_period_minutes INTEGER NOT NULL DEFAULT 30,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dose_logs (
    dose_log_id TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL,
    medication_id TEXT NOT NULL,
    scheduled_datetime_utc TEXT NOT NULL,
    action_datetime_utc TEXT,
    status TEXT NOT NULL CHECK (status IN ('PENDING','TAKEN','SKIPPED','MISSED','SNOOZED')),
    logged_via TEXT NOT NULL CHECK (logged_via IN ('BIG_BUTTON','VOICE_AGENT','CAREGIVER_REMOTE','AUTO_TIMEOUT')),
    created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_dose_slot
    ON dose_logs(schedule_id, scheduled_datetime_utc) WHERE status IN ('TAKEN','SKIPPED','MISSED');
CREATE TABLE IF NOT EXISTS health_measurements (
    measurement_id TEXT PRIMARY KEY,
    metric_type TEXT NOT NULL CHECK (metric_type IN ('BLOOD_PRESSURE','BLOOD_GLUCOSE')),
    primary_value REAL NOT NULL,
    secondary_value REAL,
    pulse_bpm INTEGER,
    unit TEXT NOT NULL,
    meal_context TEXT NOT NULL DEFAULT 'UNKNOWN',
    severity_level TEXT NOT NULL,
    capture_method TEXT NOT NULL CHECK (capture_method IN ('CAMERA_OCR','VOICE','MANUAL')),
    measured_at_utc TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS caregiver_alerts (
    alert_id TEXT PRIMARY KEY,
    alert_type TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
    reference_id TEXT,
    title_ar TEXT NOT NULL,
    body_ar TEXT NOT NULL,
    triggered_at_utc TEXT NOT NULL,
    delivered_at_utc TEXT,
    acknowledged_at_utc TEXT,
    escalated_at_utc TEXT
);
CREATE TABLE IF NOT EXISTS kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reminders_sent (
    schedule_id TEXT NOT NULL,
    slot_utc TEXT NOT NULL,
    offset_min INTEGER NOT NULL,
    PRIMARY KEY (schedule_id, slot_utc, offset_min)
);
CREATE TABLE IF NOT EXISTS device_state (
    role TEXT PRIMARY KEY,
    last_seen_utc TEXT NOT NULL,
    stale_alerted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit_logs (
    audit_id TEXT PRIMARY KEY,
    actor_role TEXT NOT NULL,
    action_type TEXT NOT NULL,
    target_table TEXT NOT NULL,
    target_id TEXT NOT NULL,
    new_value_json TEXT,
    created_at TEXT NOT NULL
);
"""


class _Rows:
    """Eagerly fetched result so no cursor is shared between threads after the lock is released."""
    def __init__(self, cur):
        self._rows, self.lastrowid, self.rowcount = cur.fetchall(), cur.lastrowid, cur.rowcount
        self._i = 0

    def fetchall(self):
        return list(self._rows)

    def fetchone(self):
        if self._i >= len(self._rows):
            return None
        self._i += 1
        return self._rows[self._i - 1]

    def __iter__(self):
        return iter(self._rows)


class LockedConn:
    """One SQLite connection shared by FastAPI's thread pool AND the scheduler thread. sqlite3 raises
    'bad parameter or other API misuse' under concurrent use (found by the e2e run), so every call is serialised.
    Fine for a single-family app; SQLite is not the bottleneck at this scale."""
    def __init__(self, raw: sqlite3.Connection):
        self._raw, self._lock = raw, threading.RLock()

    def execute(self, sql, params=()):
        with self._lock:
            return _Rows(self._raw.execute(sql, params))

    def executemany(self, sql, seq):
        with self._lock:
            return _Rows(self._raw.executemany(sql, seq))

    def executescript(self, sql):
        with self._lock:
            self._raw.executescript(sql)

    def commit(self):
        with self._lock:
            self._raw.commit()

    def close(self):
        with self._lock:
            self._raw.close()


def connect(path: str) -> "LockedConn":
    if path != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript(SCHEMA)
    return LockedConn(conn)
