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


# ---------- v0.2 features ----------
from app import push as push_mod  # noqa: E402
from app.scheduler import check_stale_device, send_reminders  # noqa: E402
from app.summary import build_summary  # noqa: E402


def _seed(conn, stock=6, sched_times=("08:00",), old=None):
    old = old or "2026-01-01T00:00:00+00:00"
    conn.execute("INSERT INTO medications(medication_id,name_en,strength,instructions_ar,source_type,current_stock,updated_at)"
                 " VALUES ('m1','X','5mg','قرص','PRESCRIPTION',?,?)", (stock, old))
    for i, t in enumerate(sched_times):
        conn.execute("INSERT INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,updated_at) VALUES (?,?,?,?)",
                     (f"s{i}", "m1", t, old))
    conn.commit()


def test_low_stock_alert_once_and_reset_on_edit(env):
    client, app, s, sent = env
    _seed(app.state.conn, stock=6)  # 1 dose/day, threshold 5 days
    def take(n):
        d = {"id": f"d{n}", "schedule_id": "s0", "medication_id": "m1", "scheduled_datetime_utc": f"2026-01-0{n}T06:00:00+00:00",
             "status": "TAKEN", "logged_via": "BIG_BUTTON"}
        client.post("/v1/sync/events", json=ev(f"evt-stock-{n:04d}", "dose_log", d), headers=P)
    take(1)  # stock 5 -> 5 days, not < 5
    assert not any(x[1] == "دواء قارب على الانتهاء" for x in sent)
    take(2)  # stock 4 -> alert
    take(3)  # stock 3 -> no second alert
    assert sum(x[1] == "دواء قارب على الانتهاء" for x in sent) == 1
    assert app.state.conn.execute("SELECT current_stock FROM medications").fetchone()[0] == 3
    med = {"id": "m1", "name_en": "X", "strength": "5mg", "instructions_ar": "قرص", "current_stock": 30}
    client.post("/v1/sync/events", json=ev("evt-stock-edit", "medication", med), headers=C)
    assert app.state.conn.execute("SELECT low_stock_alerted FROM medications").fetchone()[0] == 0


def test_reminders_sent_once_per_offset(env, monkeypatch):
    client, app, s, _ = env
    pushed = []
    monkeypatch.setattr(push_mod, "configured", lambda st: True)
    monkeypatch.setattr(push_mod, "send_to_patient", lambda c, st, t, b, url="./", alarm=False: pushed.append(t) or 1)
    _seed(app.state.conn)
    t0 = datetime(2026, 1, 5, 6, 1, tzinfo=timezone.utc)  # 08:01 Cairo, slot 08:00
    assert send_reminders(app.state.conn, s, t0) == 1
    assert send_reminders(app.state.conn, s, t0) == 0  # idempotent
    assert send_reminders(app.state.conn, s, t0 + timedelta(minutes=15)) == 1  # T+15
    assert pushed == ["ميعاد الدوا", "افتكري الدوا"]
    assert send_reminders(app.state.conn, s, t0 + timedelta(hours=3)) == 0  # too late: no stale reminders


def test_first_reminder_carries_the_alarm_second_does_not(env, monkeypatch):
    """T+0 is the dose alarm (opens the dose screen, asks for vibration); T+15 is a quiet nudge."""
    client, app, s, _ = env
    calls = []
    monkeypatch.setattr(push_mod, "configured", lambda st: True)
    monkeypatch.setattr(push_mod, "send_to_patient",
                        lambda c, st, t, b, url="./", alarm=False: calls.append((url, alarm)) or 1)
    _seed(app.state.conn)
    send_reminders(app.state.conn, s, datetime(2026, 1, 5, 6, 1, tzinfo=timezone.utc))    # T+0
    send_reminders(app.state.conn, s, datetime(2026, 1, 5, 6, 16, tzinfo=timezone.utc))   # T+15
    assert calls == [("./?dose=1", True), ("./", False)]


def test_no_reminder_after_dose_taken(env, monkeypatch):
    client, app, s, _ = env
    monkeypatch.setattr(push_mod, "configured", lambda st: True)
    monkeypatch.setattr(push_mod, "send_to_patient", lambda *a, **k: 1)
    _seed(app.state.conn)
    app.state.conn.execute("INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,status,logged_via,created_at)"
                           " VALUES ('x','s0','m1','2026-01-05T06:00:00+00:00','TAKEN','BIG_BUTTON','t')")
    app.state.conn.commit()
    assert send_reminders(app.state.conn, s, datetime(2026, 1, 5, 6, 1, tzinfo=timezone.utc)) == 0


def test_stale_device_alert_once_and_cleared_on_contact(env):
    client, app, s, sent = env
    client.get("/v1/me", headers=P)  # heartbeat
    later = datetime.now(timezone.utc) + timedelta(hours=25)
    assert check_stale_device(app.state.conn, s, later) is True
    assert check_stale_device(app.state.conn, s, later) is False
    client.get("/v1/me", headers=P)  # back online
    assert app.state.conn.execute("SELECT stale_alerted FROM device_state").fetchone()[0] == 0
    assert any(x[1] == "تليفون ماما مش متصل" for x in sent)


def test_push_subscribe_and_me(env):
    client, *_ = env
    sub = {"endpoint": "https://push.example/abc", "p256dh": "k", "auth": "a"}
    assert client.post("/v1/push/subscribe", json=sub, headers=C).status_code == 403
    assert client.post("/v1/push/subscribe", json=sub, headers=P).status_code == 200
    assert client.get("/v1/me", headers=C).json()["role"] == "CAREGIVER"
    assert client.get("/v1/push/public-key", headers=P).status_code == 503  # not configured in tests


def test_summary_adherence_and_trajectory(env):
    client, app, *_ = env
    conn = app.state.conn
    now = datetime(2026, 2, 1, tzinfo=timezone.utc)
    _seed(conn)
    def dose(i, days_ago, status):
        conn.execute("INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,status,logged_via,created_at)"
                     " VALUES (?,?,?,?,?,'BIG_BUTTON','t')", (f"dl{i}", "s0", "m1", (now - timedelta(days=days_ago)).isoformat(), status))
    for i in range(4): dose(i, 1 + i, "TAKEN")
    dose(10, 6, "MISSED")
    def bp(i, days_ago, sys_):
        conn.execute("INSERT INTO health_measurements(measurement_id,metric_type,primary_value,secondary_value,unit,severity_level,"
                     "capture_method,measured_at_utc,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                     (f"b{i}", "BLOOD_PRESSURE", sys_, 80, "mmHg", "NORMAL", "MANUAL", (now - timedelta(days=days_ago)).isoformat(), "t"))
    for i, d in enumerate((2, 4, 6)): bp(i, d, 130)       # current window
    for i, d in enumerate((16, 18, 20)): bp(10 + i, d, 150)  # prior window
    sm = build_summary(conn, 30, now)
    assert sm["adherence"] == {"taken": 4, "not_taken": 1, "pct": 80.0}
    assert sm["trajectory"]["bp"] == "IMPROVING" and sm["trajectory"]["bp_delta_systolic"] == -20.0
    assert sm["trajectory"]["adherence"] == "INSUFFICIENT_DATA"
    assert client.get("/v1/summary", headers=P).status_code == 403
    assert client.get("/v1/summary", headers=C).status_code == 200


# ---------- interaction advisory ----------
def _rule(**kw):
    base = {"id": "r1", "tags_a": ["NSAID"], "tags_b": ["ACE_INHIBITOR"], "warning_ar": "اسألي الدكتور أو الصيدلي",
            "source": "fixture", "reviewed_by": "test", "reviewed_on": "2026-01-01"}
    return {**base, **kw}


def _add(client, eid, mid, tags=None, ing=None, hdr=C):
    p = {"id": mid, "name_en": mid, "strength": "1", "instructions_ar": "قرص", "interaction_tags": tags or [], "generic_ingredient": ing}
    client.post("/v1/sync/events", json=ev(eid, "medication", p), headers=hdr)


def test_reviewed_rule_warns_and_alerts(env, monkeypatch):
    client, app, _, sent = env
    monkeypatch.setattr("app.interactions.load_rules", lambda: [_rule()])
    _add(client, "evt-int-0001", "ace", ["ACE_INHIBITOR"])
    _add(client, "evt-int-0002", "ibu", ["NSAID"], hdr=P)  # patient adds OTC
    row = app.state.conn.execute("SELECT interaction_warning_ar FROM medications WHERE medication_id='ibu'").fetchone()
    assert row[0] == "اسألي الدكتور أو الصيدلي"
    assert any(x[1] == "تحذير: احتمال تداخل دوائي" for x in sent)


def test_unreviewed_rule_is_ignored():
    from app.interactions import load_rules
    import json, os, tempfile
    f = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8")
    json.dump({"rules": [_rule(reviewed_by=""), _rule(id="r2", source=""), _rule(id="r3")]}, f); f.close()
    os.environ["CBM_INTERACTION_RULES"] = f.name
    try:
        assert [r["id"] for r in load_rules()] == ["r3"]
    finally:
        del os.environ["CBM_INTERACTION_RULES"]


def test_duplicate_ingredient_flagged_without_any_rules(env, monkeypatch):
    client, app, *_ = env
    monkeypatch.setattr("app.interactions.load_rules", lambda: [])
    _add(client, "evt-int-0003", "a1", ing="Paracetamol")
    _add(client, "evt-int-0004", "a2", ing="paracetamol ")
    w = app.state.conn.execute("SELECT interaction_warning_ar FROM medications WHERE medication_id='a2'").fetchone()[0]
    assert "المادة الفعالة" in w


def test_shipped_rules_file_is_empty():
    import json
    from pathlib import Path
    d = json.loads((Path(__file__).resolve().parents[2] / "shared" / "interaction_rules.json").read_text(encoding="utf-8"))
    assert d["rules"] == []  # medical data must be added only by a reviewer, via an explicit commit that updates this test


# ---------- v0.3: threshold override, digest, escalation, rate limit, day-part ----------
import copy  # noqa: E402
import json as _json  # noqa: E402
from app import thresholds as th  # noqa: E402
from app.scheduler import escalate_unacked, send_digest  # noqa: E402
from app.summary import adherence_by_part_of_day  # noqa: E402


def _defaults():
    return copy.deepcopy(_json.loads((th.SHARED / "thresholds.default.json").read_text(encoding="utf-8")))


def test_default_thresholds_validate_and_bad_override_is_refused(tmp_path):
    th.validate_thresholds(_defaults())
    bad = _defaults(); bad["blood_pressure"]["warning_high"]["systolic_gte"] = 200   # warning above critical
    with pytest.raises(ValueError):
        th.validate_thresholds(bad)
    bad2 = _defaults(); bad2["glucose_mgdl"]["critical_low_lt"] = 500
    with pytest.raises(ValueError):
        th.validate_thresholds(bad2)
    bad3 = _defaults(); del bad3["medication"]
    with pytest.raises(ValueError):
        th.validate_thresholds(bad3)
    p = tmp_path / "t.json"; p.write_text(_json.dumps(bad))
    with pytest.raises(ValueError):
        th.load_thresholds(str(p))


def test_override_file_changes_classification(tmp_path, monkeypatch):
    t = _defaults(); t["blood_pressure"]["warning_high"]["systolic_gte"] = 130
    p = tmp_path / "patient.json"; p.write_text(_json.dumps(t))
    monkeypatch.setenv("CBM_THRESHOLDS_PATH", str(p))
    assert th.classify_bp(135, 80) == "WARNING_HIGH"       # default file would say NORMAL
    monkeypatch.delenv("CBM_THRESHOLDS_PATH")
    assert th.classify_bp(135, 80) == "NORMAL"


def _digest_env(monkeypatch, mode="digest", **kw):
    sent = []
    monkeypatch.setattr("app.notifier.send_caregiver", lambda s, sev, t, b, topic=None: sent.append((sev, t, b, topic)) or True)
    s = Settings(db_path=":memory:", patient_token="p", caregiver_token="c", scheduler_enabled=False, warning_mode=mode, **kw)
    return s, create_app(s), sent


def test_digest_mode_delays_warning_but_never_critical(monkeypatch):
    s, app, sent = _digest_env(monkeypatch)
    with TestClient(app) as client:
        h = {"Authorization": "Bearer p"}
        client.post("/v1/sync/events", json=ev("evt-dg-0001", "health_measurement", bp("w1", 150, 95)), headers=h)   # WARNING
        assert sent == []                                                                                          # held back
        client.post("/v1/sync/events", json=ev("evt-dg-0002", "health_measurement", bp("c1", 190, 100)), headers=h)  # CRITICAL
        assert len(sent) == 1 and sent[0][0] == "CRITICAL"
        conn = app.state.conn
        before = datetime(2026, 1, 5, 17, 0, tzinfo=timezone.utc)   # 19:00 Cairo: before digest hour
        assert send_digest(conn, s, before) == 0
        at = datetime(2026, 1, 5, 18, 30, tzinfo=timezone.utc)      # 20:30 Cairo
        assert send_digest(conn, s, at) == 1
        assert sent[-1][1] == "ملخص اليوم" and "150" not in sent[-1][2]  # count only, no values
        assert send_digest(conn, s, at) == 0                        # once per day


def test_escalation_after_unacked_critical(monkeypatch):
    s, app, sent = _digest_env(monkeypatch, mode="immediate", ntfy_escalation_topic="second", escalate_minutes=15)
    with TestClient(app) as client:
        client.post("/v1/sync/events", json=ev("evt-es-0001", "health_measurement", bp("c2", 190, 100)), headers={"Authorization": "Bearer p"})
        conn = app.state.conn
        assert escalate_unacked(conn, s, datetime.now(timezone.utc) + timedelta(minutes=5)) == 0
        assert escalate_unacked(conn, s, datetime.now(timezone.utc) + timedelta(minutes=16)) == 1
        assert sent[-1][3] == "second"
        assert escalate_unacked(conn, s, datetime.now(timezone.utc) + timedelta(minutes=60)) == 0   # only once
        aid = conn.execute("SELECT alert_id FROM caregiver_alerts").fetchone()[0]
        client.post(f"/v1/alerts/{aid}/ack", headers={"Authorization": "Bearer c"})


def test_acked_alert_is_not_escalated(monkeypatch):
    s, app, sent = _digest_env(monkeypatch, mode="immediate", ntfy_escalation_topic="second")
    with TestClient(app) as client:
        client.post("/v1/sync/events", json=ev("evt-es-0002", "health_measurement", bp("c3", 190, 100)), headers={"Authorization": "Bearer p"})
        aid = app.state.conn.execute("SELECT alert_id FROM caregiver_alerts").fetchone()[0]
        client.post(f"/v1/alerts/{aid}/ack", headers={"Authorization": "Bearer c"})
        assert escalate_unacked(app.state.conn, s, datetime.now(timezone.utc) + timedelta(hours=2)) == 0


def test_rate_limit_blocks_repeated_bad_tokens(monkeypatch):
    s = Settings(db_path=":memory:", patient_token="p", caregiver_token="c", scheduler_enabled=False, rate_limit_failures=3)
    with TestClient(create_app(s)) as client:
        for _ in range(3):
            assert client.get("/v1/me", headers={"Authorization": "Bearer wrong"}).status_code == 401
        assert client.get("/v1/me", headers={"Authorization": "Bearer wrong"}).status_code == 429
        assert client.get("/v1/me", headers={"Authorization": "Bearer p"}).status_code == 429   # that client is throttled for the window
        assert client.get("/v1/me", headers={"Authorization": "Bearer p", "X-Forwarded-For": "9.9.9.9"}).status_code == 200  # other client unaffected


def test_adherence_by_part_of_day(env):
    _, app, *_ = env
    conn = app.state.conn
    _seed(conn)
    def d(i, utc, st):
        conn.execute("INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,status,logged_via,created_at)"
                     " VALUES (?,?,?,?,?,'BIG_BUTTON','t')", (f"p{i}", "s0", "m1", utc, st))
    d(1, "2026-01-05T06:00:00+00:00", "TAKEN")    # 08:00 Cairo -> morning
    d(2, "2026-01-06T06:00:00+00:00", "MISSED")   # morning
    d(3, "2026-01-05T18:00:00+00:00", "TAKEN")    # 20:00 Cairo -> evening
    r = adherence_by_part_of_day(conn, "2026-01-01T00:00:00+00:00", "2026-02-01T00:00:00+00:00")
    assert r["morning"] == {"taken": 1, "not_taken": 1, "pct": 50.0}
    assert r["evening"]["pct"] == 100.0 and r["afternoon"]["pct"] is None


def test_concurrent_requests_do_not_500(tmp_path):
    """Regression: one shared SQLite connection used from FastAPI's thread pool raised InterfaceError (seen in the e2e run)."""
    from concurrent.futures import ThreadPoolExecutor
    s = Settings(db_path=str(tmp_path / "c.db"), patient_token="patient-secret", caregiver_token="caregiver-secret", scheduler_enabled=False)
    with TestClient(create_app(s)) as client:
        def hit(i):
            if i % 3 == 0:
                return client.post("/v1/sync/events", headers=P, json=ev(f"evt-conc-{i:04d}", "health_measurement", bp(f"b{i}", 120, 80))).status_code
            return client.get(["/v1/medications", "/v1/schedules", "/v1/dose-logs"][i % 3], headers=P).status_code
        with ThreadPoolExecutor(12) as ex:
            codes = list(ex.map(hit, range(240)))
    assert set(codes) == {200}, {c: codes.count(c) for c in set(codes)}
