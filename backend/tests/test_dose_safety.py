"""Regression tests for the dose paths that could hurt someone: a missed dose across midnight, a late dose
that must still be recordable, a dose logged hours early, and the same slot spelled two ways."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.scheduler import check_missed_doses

P = {"Authorization": "Bearer patient-secret"}
C = {"Authorization": "Bearer caregiver-secret"}


@pytest.fixture()
def env(monkeypatch):
    sent = []
    monkeypatch.setattr("app.notifier.send_caregiver", lambda s, sev, t, b: sent.append((sev, t, b)) or True)
    s = Settings(db_path=":memory:", patient_token="patient-secret", caregiver_token="caregiver-secret",
                 scheduler_enabled=False)
    app = create_app(s)
    with TestClient(app) as client:
        yield client, app, s, sent


def ev(eid, entity, payload):
    return {"events": [{"event_id": eid, "entity": entity, "payload": payload}]}


def seed(conn, schedule_id="s1", medication_id="m1", hhmm="08:00", updated=None):
    old = (updated or datetime(2025, 12, 1, tzinfo=timezone.utc)).isoformat()
    conn.execute("INSERT OR REPLACE INTO medications(medication_id,name_en,strength,instructions_ar,source_type,current_stock,updated_at)"
                 " VALUES (?,?,?,?,?,?,?)", (medication_id, "X", "5mg", "قرص", "PRESCRIPTION", 30, old))
    conn.execute("INSERT OR REPLACE INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,updated_at)"
                 " VALUES (?,?,?,?)", (schedule_id, medication_id, hhmm, old))
    conn.commit()


def dose(eid, did, slot, status="TAKEN"):
    return ev(eid, "dose_log", {"id": did, "schedule_id": "s1", "medication_id": "m1",
                                "scheduled_datetime_utc": slot, "action_datetime_utc": slot,
                                "status": status, "logged_via": "BIG_BUTTON"})


def test_last_dose_of_the_day_is_missed_across_midnight(env):
    """23:50 + 30 min grace only becomes overdue on the next local date. That used to be invisible."""
    _, app, s, sent = env
    conn = app.state.conn
    seed(conn, hhmm="23:50")
    inside_grace = datetime(2026, 1, 5, 22, 10, tzinfo=timezone.utc)   # 00:10 Cairo on the 6th (slot 23:50 + 30 min = 00:20)
    assert check_missed_doses(conn, s, inside_grace) == 0
    later = datetime(2026, 1, 5, 22, 25, tzinfo=timezone.utc)          # 00:25 Cairo: grace over, new local date
    assert check_missed_doses(conn, s, later) == 1
    assert any(x[1] == "جرعة فائتة" for x in sent)


def test_a_long_outage_does_not_backfill_old_slots(env):
    _, app, s, _ = env
    conn = app.state.conn
    seed(conn, hhmm="08:00")
    # 06:00 Cairo on the 8th: today's 08:00 is not due, yesterday's is 22 h past its grace -> past the 12 h lookback
    three_days_later = datetime(2026, 1, 8, 4, 0, tzinfo=timezone.utc)
    assert check_missed_doses(conn, s, three_days_later) == 0


def test_late_dose_corrects_a_missed_row(env):
    _, app, s, _ = env
    conn = app.state.conn
    seed(conn)
    slot = "2026-01-05T06:00:00+00:00"
    check_missed_doses(conn, s, datetime(2026, 1, 5, 9, 0, tzinfo=timezone.utc))
    assert conn.execute("SELECT status FROM dose_logs").fetchone()["status"] == "MISSED"
    client, *_ = env
    r = client.post("/v1/sync/events", json=dose("evt-late-0001", "d1", slot), headers=P).json()
    assert r["results"]["evt-late-0001"] == "applied"
    rows = conn.execute("SELECT status,action_datetime_utc FROM dose_logs").fetchall()
    assert len(rows) == 1 and rows[0]["status"] == "TAKEN"      # corrected in place, not a second dose
    assert conn.execute("SELECT current_stock FROM medications").fetchone()[0] == 29
    # and a second "taken" for the same slot is still refused
    r = client.post("/v1/sync/events", json=dose("evt-late-0002", "d2", slot), headers=P).json()
    assert r["results"]["evt-late-0002"] == "rejected:slot_already_resolved"


def test_same_slot_in_another_format_is_still_the_same_slot(env):
    client, *_ = env
    a = client.post("/v1/sync/events", json=dose("evt-fmt-0001", "d1", "2026-01-05T06:00:00+00:00"), headers=P).json()
    b = client.post("/v1/sync/events", json=dose("evt-fmt-0002", "d2", "2026-01-05T06:00:00.000Z"), headers=P).json()
    assert a["results"]["evt-fmt-0001"] == "applied"
    assert b["results"]["evt-fmt-0002"] == "rejected:slot_already_resolved"


def test_dose_logged_hours_early_is_refused(env):
    client, *_ = env
    future = (datetime.now(timezone.utc) + timedelta(hours=8)).isoformat(timespec="seconds")
    r = client.post("/v1/sync/events", json=dose("evt-early-01", "d1", future), headers=P).json()
    assert r["results"]["evt-early-01"] == "rejected:too_early"


def test_measurements_can_be_read_back(env):
    client, *_ = env
    m = {"id": "bp1", "metric_type": "BLOOD_PRESSURE", "primary_value": 190, "secondary_value": 110,
         "unit": "mmHg", "capture_method": "MANUAL",
         "measured_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    client.post("/v1/sync/events", json=ev("evt-meas-01", "health_measurement", m), headers=P)
    for h in (P, C):
        rows = client.get("/v1/measurements?days=7", headers=h).json()
        assert rows and rows[0]["primary_value"] == 190 and rows[0]["severity_level"] == "CRITICAL_HIGH"
        # the id the phone generated: the app joins its local photo to this row by it (ADR-011)
        assert rows[0]["measurement_id"] == "bp1"
