"""The morning line: rotation, the morning minute, and every reason the server stays quiet.

No network and no VAPID keys: `push.send_greeting` is monkeypatched to record the line it was handed.
"""
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest

from app import greetings
from app.config import Settings
from app.db import connect
from app.scheduler import send_greeting
from app.services import apply_event

SHARED = Path(__file__).resolve().parents[2] / "shared"
CAIRO_OFFSET = 2  # January: Egypt is UTC+2; DST starts in April


def settings(**kw):
    return Settings(db_path=":memory:", patient_token="p", caregiver_token="c", scheduler_enabled=False, **kw)


def local(y, mo, d, hh, mm=0):
    """A Cairo wall-clock moment, as the UTC instant the scheduler sees."""
    return datetime(y, mo, d, hh, mm, tzinfo=timezone.utc) - timedelta(hours=CAIRO_OFFSET)


@pytest.fixture()
def env(monkeypatch):
    sent = []
    monkeypatch.setattr("app.push.configured", lambda s: True)
    monkeypatch.setattr("app.push.send_greeting", lambda conn, s, line: sent.append(line) or 1)
    conn = connect(":memory:")
    yield conn, settings(), sent
    conn.close()


def seed(conn, times=("08:00",), updated="2026-01-01T00:00:00+00:00"):
    conn.execute("INSERT OR IGNORE INTO medications(medication_id,name_en,strength,instructions_ar,source_type,updated_at)"
                 " VALUES ('m1','X','5mg','قرص','PRESCRIPTION',?)", (updated,))
    for i, t in enumerate(times):
        conn.execute("INSERT OR REPLACE INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,updated_at)"
                     " VALUES (?,?,?,?)", (f"s{i}", "m1", t, updated))
    conn.commit()


# ---------- the bank itself ----------

def test_the_bank_is_short_warm_and_never_a_question():
    bank = greetings.load_bank()
    lines = bank["lines"]
    assert len(lines) >= 8, "a handful of lines would read like a machine within a week"
    assert len(set(lines)) == len(lines)
    for line in lines:
        assert 4 <= len(line) <= 45, line          # one line, not a paragraph
        assert "?" not in line and "؟" not in line  # never something she has to answer
        assert not any(w in line for w in greetings.HEALTH_WORDS), line
        assert "\n" not in line


def test_a_bad_bank_is_refused(tmp_path):
    good = json.loads((SHARED / "greetings.json").read_text(encoding="utf-8"))
    def refused(mutate):
        b = json.loads(json.dumps(good))
        mutate(b)
        p = tmp_path / "g.json"
        p.write_text(json.dumps(b, ensure_ascii=False), encoding="utf-8")
        with pytest.raises(ValueError):
            greetings.load_bank(str(p))
    refused(lambda b: b["lines"].__setitem__(0, "صباح الخير يا ماما؟"))   # a question
    refused(lambda b: b["lines"].__setitem__(0, "خدي الدوا يا ماما"))     # health nagging
    refused(lambda b: b.update(lines=b["lines"][:2]))                    # too few to rotate
    refused(lambda b: b["lines"].append(b["lines"][0]))                  # duplicate
    refused(lambda b: b["morning"].update(latest_minute=60))             # latest before base
    refused(lambda b: b["morning"].update(guard_minutes=0))


# ---------- rotation ----------

def test_rotation_never_repeats_twice_in_a_row_and_comes_back_round():
    bank = greetings.load_bank()
    n = len(bank["lines"])
    epoch = date.fromisoformat(bank["epoch"])
    seq = [greetings.line_for_date(epoch + timedelta(days=i), bank) for i in range(-40, 800)]
    assert all(a != b for a, b in zip(seq, seq[1:])), "the same line twice in a row"
    # a bag is emptied before it is refilled, so every line shows up within any two cycles
    for i in range(0, len(seq) - 2 * n):
        assert len(set(seq[i:i + 2 * n])) == n
    assert len(set(seq)) == n, "a line that never comes up is dead weight"


def test_rotation_is_deterministic_and_a_permutation():
    assert greetings.cycle_order(7, 12) == greetings.cycle_order(7, 12)
    assert sorted(greetings.cycle_order(7, 12)) == list(range(12))
    assert greetings.cycle_order(7, 12) != greetings.cycle_order(8, 12)


def test_the_shared_vectors_pin_both_languages_to_the_same_words():
    """web/tests/greeting.test.js runs the same file: if one side's rotation drifts, one of the two goes red."""
    v = json.loads((SHARED / "greeting_vectors.json").read_text(encoding="utf-8"))
    bank = greetings.load_bank()
    for row in v["days"]:
        assert greetings.line_for_date(date.fromisoformat(row["date"]), bank) == row["line"], row["date"]


def test_day_index_counts_calendar_days_not_hours():
    bank = greetings.load_bank()
    assert greetings.day_index(date(2026, 1, 1), bank) == 0
    assert greetings.day_index(date(2026, 1, 2), bank) == 1
    assert greetings.day_index(date(2027, 1, 1), bank) == 365   # 2026 is not a leap year


# ---------- the morning minute ----------

def test_the_greeting_starts_at_noon_and_stays_out_of_the_evening():
    m = greetings.greeting_minute([])
    assert m == 720                                    # 12:00 local, the hour her family chose
    assert 11 * 60 <= m <= 13 * 60                     # never in the evening
    assert m < 15 * 60


def test_the_greeting_steps_around_the_dose_reminders():
    assert greetings.greeting_minute([480]) == 720                       # 08:00 dose: noon is clear
    assert greetings.greeting_minute([720, 735]) == 780                  # noon dose + its T+15 nudge -> 13:00
    assert greetings.greeting_minute([705, 720]) == 760                  # 11:45 + 12:00 -> 12:40
    every = range(720, 781, 20)
    assert greetings.greeting_minute(list(every)) is None                # no room left: skip the day


# ---------- the push ----------

def test_one_greeting_a_morning_and_never_at_night(env):
    conn, s, sent = env
    seed(conn)
    assert send_greeting(conn, s, local(2026, 1, 5, 11, 59)) == 0         # too early
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 1
    assert sent == [greetings.line_for_date(date(2026, 1, 5))]
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 5)) == 0          # same day, already sent
    assert send_greeting(conn, s, local(2026, 1, 5, 21, 0)) == 0          # evening: never
    assert send_greeting(conn, s, local(2026, 1, 6, 12, 1)) == 1          # a new day, a new line
    assert sent[0] != sent[1]


def test_a_dose_reminder_owns_its_morning_minute(env):
    conn, s, sent = env
    seed(conn, times=("12:00",))
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 0          # the dose speaks first
    assert send_greeting(conn, s, local(2026, 1, 5, 13, 1)) == 1          # an hour later, quietly
    assert sent and "دوا" not in sent[0]


def test_a_dose_already_taken_does_not_push_the_greeting_later(env):
    conn, s, sent = env
    seed(conn, times=("12:00",))
    conn.execute("INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,status,logged_via,created_at)"
                 " VALUES ('d1','s0','m1','2026-01-05T10:00:00+00:00','TAKEN','BIG_BUTTON','t')")
    conn.commit()
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 1


def test_switched_off_means_silent(env):
    conn, s, sent = env
    seed(conn)
    assert apply_event(conn, s, "PATIENT", {"event_id": "evt-greet-off", "entity": "greeting_pref",
                                            "payload": {"id": "g1", "enabled": False}}) == "applied"
    assert not greetings.greeting_enabled(conn)
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 0
    assert sent == []
    assert apply_event(conn, s, "PATIENT", {"event_id": "evt-greet-on", "entity": "greeting_pref",
                                            "payload": {"id": "g2", "enabled": True}}) == "applied"
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 1


def test_the_switch_refuses_a_payload_it_cannot_read(env):
    conn, s, _ = env
    assert apply_event(conn, s, "PATIENT", {"event_id": "evt-greet-bad1", "entity": "greeting_pref",
                                            "payload": {"id": "g3"}}) == "rejected:missing_field:enabled"
    assert apply_event(conn, s, "PATIENT", {"event_id": "evt-greet-bad2", "entity": "greeting_pref",
                                            "payload": {"id": "g4", "enabled": "off"}}) == "rejected:bad_enabled"
    assert greetings.greeting_enabled(conn)  # still on: a malformed switch must not turn anything off


def test_no_second_greeting_when_the_line_is_already_on_her_screen(env):
    conn, s, sent = env
    seed(conn)
    conn.execute("INSERT INTO device_state(role,last_seen_utc,stale_alerted) VALUES ('PATIENT',?,0)",
                 (local(2026, 1, 5, 11, 30).isoformat(timespec="seconds"),))
    conn.commit()
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 0          # she opened the app this morning
    conn.execute("UPDATE device_state SET last_seen_utc=? WHERE role='PATIENT'",
                 (local(2026, 1, 4, 20, 0).isoformat(timespec="seconds"),))
    conn.commit()
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 1          # yesterday's visit does not count


def test_nothing_is_sent_when_push_is_not_configured(env, monkeypatch):
    conn, s, sent = env
    seed(conn)
    monkeypatch.setattr("app.push.configured", lambda st: False)
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 0
    assert sent == []
    monkeypatch.setattr("app.push.configured", lambda st: True)
    assert send_greeting(conn, s, local(2026, 1, 5, 12, 1)) == 1          # the day was not burnt
