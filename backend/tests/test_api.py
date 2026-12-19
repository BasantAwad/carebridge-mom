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


def bp(i, sys_, dia):
    return {"id": i, "metric_type": "BLOOD_PRESSURE", "primary_value": sys_, "secondary_value": dia,
            "unit": "mmHg", "capture_method": "MANUAL", "measured_at_utc": "2026-01-01T08:00:00+00:00"}


def test_auth_required(env):
    client, *_ = env
    assert client.get("/v1/medications").status_code == 401
    assert client.get("/v1/alerts/unacknowledged", headers=P).status_code == 403


def test_critical_bp_alerts_and_server_recomputes_severity(env):
    client, _, _, sent = env
    body = ev("evt-0001-aaaa", "health_measurement", {**bp("m1", 185, 110), "severity_level": "NORMAL"})  # lying client
    r = client.post("/v1/sync/events", json=body, headers=P).json()
    assert r["results"]["evt-0001-aaaa"] == "applied"
    assert sent and sent[0][0] == "CRITICAL"
    alerts = client.get("/v1/alerts/unacknowledged", headers=C).json()
    assert alerts[0]["alert_type"] == "CRITICAL_BP"


def test_sync_is_idempotent(env):
    client, _, _, sent = env
    body = ev("evt-0002-bbbb", "health_measurement", bp("m2", 150, 95))
    client.post("/v1/sync/events", json=body, headers=P)
    r = client.post("/v1/sync/events", json=body, headers=P).json()
    assert r["results"]["evt-0002-bbbb"] == "duplicate"
    assert len(sent) == 1


def test_out_of_range_rejected_no_alert(env):
    client, _, _, sent = env
    r = client.post("/v1/sync/events", json=ev("evt-0003-cccc", "health_measurement", bp("m3", 20, 80)), headers=P).json()
    assert r["results"]["evt-0003-cccc"] == "rejected:out_of_physiological_range"
    assert not sent


def test_patient_medication_is_forced_pending_and_alerts(env):
    client, *_ , sent = env
    med = {"id": "med1", "name_en": "Vitamin D3", "strength": "5000 IU", "instructions_ar": "قرص بعد الفطار",
           "approval_status": "APPROVED"}  # patient tries to self-approve
    client.post("/v1/sync/events", json=ev("evt-0004-dddd", "medication", med), headers=P)
    m = client.get("/v1/medications", headers=P).json()[0]
    assert m["approval_status"] == "PENDING_CAREGIVER_REVIEW"
    assert m["source_type"] == "OTC_SELF_ADDED"
    assert client.post("/v1/medications/med1/review?decision=APPROVED", headers=P).status_code == 403
    assert client.post("/v1/medications/med1/review?decision=APPROVED", headers=C).status_code == 200
    assert sent


def test_double_dose_same_slot_rejected(env):
    client, *_ = env
    d = {"id": "d1", "schedule_id": "s1", "medication_id": "med1", "scheduled_datetime_utc": "2026-01-01T06:00:00+00:00",
         "status": "TAKEN", "logged_via": "BIG_BUTTON"}
    client.post("/v1/sync/events", json=ev("evt-0005-eeee", "dose_log", d), headers=P)
    r = client.post("/v1/sync/events", json=ev("evt-0006-ffff", "dose_log", {**d, "id": "d2"}), headers=P).json()
    assert r["results"]["evt-0006-ffff"] == "rejected:slot_already_resolved"


def test_missed_dose_detected_once_and_not_backfilled(env):
    client, app, s, sent = env
    conn = app.state.conn
    tz_now = datetime(2026, 1, 5, 10, 0, tzinfo=timezone.utc)  # Monday; Cairo = UTC+2 -> 12:00 local
    old = (tz_now - timedelta(days=1)).isoformat()
    conn.execute("INSERT INTO medications(medication_id,name_en,strength,instructions_ar,source_type,updated_at)"
                 " VALUES ('m1','X','5mg','قرص','PRESCRIPTION',?)", (old,))
    conn.execute("INSERT INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,updated_at)"
                 " VALUES ('s1','m1','08:00',?)", (old,))
    conn.commit()
    assert check_missed_doses(conn, s, tz_now) == 1
    assert check_missed_doses(conn, s, tz_now) == 0  # idempotent
    assert any(x[1] == "جرعة فائتة" for x in sent)
    # schedule created AFTER its slot today -> no phantom miss
    conn.execute("INSERT INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,updated_at)"
                 " VALUES ('s2','m1','09:00',?)", (tz_now.isoformat(),))
    conn.commit()
    assert check_missed_doses(conn, s, tz_now) == 0


def test_schedule_caregiver_only_and_sos(env):
    client, _, _, sent = env
    sch = {"id": "s9", "medication_id": "m9", "scheduled_time_local": "08:00"}
    r = client.post("/v1/sync/events", json=ev("evt-0011-kkkk", "schedule", sch), headers=C).json()
    assert r["results"]["evt-0011-kkkk"] == "rejected:unknown_medication"
    med = {"id": "m9", "name_en": "X", "strength": "5mg", "instructions_ar": "قرص"}
    client.post("/v1/sync/events", json=ev("evt-0012-llll", "medication", med), headers=C)
    r = client.post("/v1/sync/events", json=ev("evt-0007-gggg", "schedule", sch), headers=P).json()
    assert r["results"]["evt-0007-gggg"] == "rejected:caregiver_only"
    r = client.post("/v1/sync/events", json=ev("evt-0008-hhhh", "schedule", sch), headers=C).json()
    assert r["results"]["evt-0008-hhhh"] == "applied"
    assert client.get("/v1/schedules", headers=P).json()[0]["scheduled_time_local"] == "08:00"
    bad = client.post("/v1/sync/events", json=ev("evt-0009-iiii", "schedule", {**sch, "scheduled_time_local": "25:99"}), headers=C).json()
    assert bad["results"]["evt-0009-iiii"] == "rejected:bad_time"
    client.post("/v1/sync/events", json=ev("evt-0010-jjjj", "sos", {"id": "sos1"}), headers=P)
    assert sent[-1][0] == "CRITICAL"
