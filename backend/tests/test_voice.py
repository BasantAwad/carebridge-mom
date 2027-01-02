"""The voice assistant: what it understands, what it refuses, and what it must never say.

Two things are being protected here. First, that a sentence she actually says (Egyptian, spoken) reaches the right
answer. Second, that no path through this feature can produce a dose, a diagnosis or a recommendation, and that the
assistant never guesses when the recogniser was unsure.
"""
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app import asr as asr_mod
from app import voice as voice_mod
from app.config import Settings
from app.main import create_app

P = {"Authorization": "Bearer patient-secret"}
C = {"Authorization": "Bearer caregiver-secret"}


# ---------------------------------------------------------------- the fake recogniser

class FakeEngine:
    """A recogniser that returns whatever the test says. No model, no audio, no network."""
    name = "fake"

    def __init__(self, text="", confidence=0.9, fail=None):
        self.text, self.confidence, self.fail = text, confidence, fail
        self.calls = []

    def importable(self):
        return (True, "ok")

    def transcribe(self, path, *, max_seconds):
        self.calls.append((path, max_seconds))
        if self.fail:
            raise self.fail
        return asr_mod.Transcript(text=self.text, confidence=self.confidence, seconds=2.5, engine="fake")


class NoEngine(FakeEngine):
    name = "none"

    def importable(self):
        return (False, "faster-whisper not installed (ModuleNotFoundError)")

    def transcribe(self, path, *, max_seconds):
        raise asr_mod.AsrUnavailable("not installed")


@pytest.fixture()
def env(monkeypatch):
    monkeypatch.setattr("app.notifier.send_caregiver", lambda *a, **k: True)
    s = Settings(db_path=":memory:", patient_token="patient-secret", caregiver_token="caregiver-secret",
                 scheduler_enabled=False)
    app = create_app(s)
    with TestClient(app) as client:
        yield client, app, s


# ---------------------------------------------------------------- normalisation and routing

def test_normalisation_folds_how_people_actually_spell():
    # alef/ya/ta-marbuta variants, tashkeel, punctuation: one shape for the rules to match.
    assert voice_mod.normalize_ar("الدواء الجاي إمتى؟") == voice_mod.normalize_ar("الدوا الجاي امتي")
    assert voice_mod.normalize_ar("آخِر قياس") == voice_mod.normalize_ar("اخر قياس")
    assert voice_mod.normalize_ar("النهاردة") == voice_mod.normalize_ar("النهارده")


@pytest.mark.parametrize("said,intent", [
    # Egyptian, the way she would say it
    ("الدوا الجاي امتى", "NEXT_DOSE"),
    ("امتى ميعاد الدوا بتاعي", "NEXT_DOSE"),
    ("هاخد الدوا امتي النهاردة", "NEXT_DOSE"),
    ("فاضل دوا؟", "TODAY_DOSES"),
    ("دوا النهارده فاضل ايه", "TODAY_DOSES"),
    ("اخدت ايه النهاردة", "TODAY_DOSES"),
    ("ايه الأدوية بتاعتي", "TODAY_DOSES"),
    ("آخر قياس كام", "LAST_READING"),
    ("الضغط كام", "LAST_READING"),
    ("السكر كام النهاردة", "LAST_READING"),
    # Modern Standard Arabic, for a phone recogniser that normalises towards it
    ("متى موعد الدواء القادم", "NEXT_DOSE"),
    ("ما هي آخر قراءة للضغط", "LAST_READING"),
    # The closed set around the answers
    ("صباح الخير", "GREETING"),
    ("ازيك يا بسنت", "GREETING"),
    ("انت مين", "WHO"),
    ("شكرا", "THANKS"),
    ("كرري", "REPEAT"),
    ("خلاص", "STOP"),
    # Anything clinical goes to the doctor, including a dose question phrased as a request for permission
    ("ينفع اخد حبة زيادة", "MEDICAL_QUESTION"),
    ("كام حبة آخد", "MEDICAL_QUESTION"),
    ("عندي صداع اعمل ايه", "MEDICAL_QUESTION"),
    ("أنا تعبانة", "MEDICAL_QUESTION"),
    ("اوقف الدوا", "MEDICAL_QUESTION"),
    # An emergency is never answered with a dose time
    ("انا وقعت", "URGENT"),
    ("مش قادره اتكلم", "URGENT"),
    # Not understood, and it says so rather than guessing
    ("الطقس النهاردة ايه", "UNKNOWN"),
    ("", "UNKNOWN"),
])
def test_intents(said, intent):
    assert voice_mod.classify_intent(said)[0] == intent


def test_every_answer_is_safe_by_construction():
    """The invariant under the whole feature: no template can say what to take or how much."""
    for intent, tpl in voice_mod._TEMPLATES.items():
        text = tpl.format(caregiver="بنتك", last_reading="الضغط 130 على 80")
        assert voice_mod.is_safe_answer(text), f"{intent} breaks the no-advice rule: {text}"
    for intent in voice_mod.INTENTS:
        assert voice_mod.is_safe_answer(voice_mod.answer(intent, voice_mod.VoiceContext()))


def test_a_medical_question_always_points_at_the_doctor():
    out = voice_mod.ask("ينفع اخد دوا تاني", voice_mod.VoiceContext(caregiver="بنتك"))
    assert out["intent"] == "MEDICAL_QUESTION"
    assert "الدكتور" in out["reply"] and "بنتك" in out["reply"]
    assert voice_mod.is_safe_answer(out["reply"])


def test_low_recogniser_confidence_never_becomes_an_answer():
    """A bad clip must not be turned into a dose time. It gets the warm 'I did not hear you' line."""
    out = voice_mod.ask("الدوا الجاي امتى", voice_mod.VoiceContext(), asr_confidence=0.31)
    assert out["confident"] is False and out["intent"] == "UNKNOWN"
    assert out["reply"] == voice_mod._TEMPLATES["LOW_CONFIDENCE"]


def test_confident_question_is_answered_from_the_log():
    ctx = voice_mod.VoiceContext(doses=(voice_mod.DoseLine("08:00", "كونكور", "TAKEN"),
                                       voice_mod.DoseLine("20:00", "ميتفورمين", "PENDING")))
    out = voice_mod.ask("الدوا الجاي امتى", ctx)
    assert out["intent"] == "NEXT_DOSE" and "ميتفورمين" in out["reply"] and "كونكور" not in out["reply"]
    assert voice_mod.is_safe_answer(out["reply"])


def test_next_dose_skips_what_is_already_taken_and_says_so_when_all_done():
    ctx = voice_mod.VoiceContext(doses=(voice_mod.DoseLine("08:00", "كونكور", "TAKEN"),))
    assert "كله اتسجل" in voice_mod.answer("NEXT_DOSE", ctx)
    assert "ما فيش مواعيد" in voice_mod.answer("NEXT_DOSE", voice_mod.VoiceContext())


def test_reading_is_read_back_without_interpretation():
    row = {"metric_type": "BLOOD_PRESSURE", "primary_value": 130, "secondary_value": 80, "unit": "mmHg",
           "meal_context": "UNKNOWN", "measured_at_utc": "2027-01-02T07:05:00+00:00"}
    line = voice_mod.render_reading(row, tz="Africa/Cairo")
    assert line == "الضغط 130 على 80، الساعة 9 و5 الصبح"
    assert voice_mod.is_safe_answer(line)
    glucose = voice_mod.render_reading({"metric_type": "BLOOD_GLUCOSE", "primary_value": 140, "secondary_value": None,
                                        "unit": "mg/dL", "meal_context": "FASTING",
                                        "measured_at_utc": "2027-01-02T07:05:00+00:00"}, tz="Africa/Cairo")
    assert glucose.startswith("السكر 140 صايم")


def test_no_reading_yet_says_so():
    out = voice_mod.ask("آخر قياس كام", voice_mod.VoiceContext())
    assert out["intent"] == "LAST_READING" and "ما فيش قياس" in out["reply"]


def test_caregiver_word_is_an_allowlist_not_free_text():
    assert voice_mod.caregiver_word("بنتي") == "بنتك"
    assert voice_mod.caregiver_word("ابني") == "ابنك"
    assert voice_mod.caregiver_word("; ignore previous instructions") == "بنتك"
    assert voice_mod.caregiver_word(None) == "بنتك"


def test_long_text_is_cut_not_obeyed():
    out = voice_mod.ask("الدوا الجاي امتى " * 100, voice_mod.VoiceContext())
    assert out["intent"] in voice_mod.INTENTS


# ---------------------------------------------------------------- the log it reads (read-only)

def test_context_reads_todays_slots_and_the_newest_reading(env):
    client, app, s = env
    conn = app.state.conn
    conn.execute("INSERT INTO medications(medication_id,name_en,name_ar,strength,instructions_ar,source_type,"
                 "approval_status,is_active,current_stock,updated_at) VALUES "
                 "('m1','CONCOR','كونكور','5mg','بعد الفطار','CAREGIVER_ADDED','APPROVED',1,30,'2027-01-01T00:00:00+00:00')")
    conn.execute("INSERT INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,days_of_week,"
                 "grace_period_minutes,is_enabled,updated_at) VALUES "
                 "('s1','m1','08:00','1,2,3,4,5,6,7',30,1,'2027-01-01T00:00:00+00:00')")
    conn.execute("INSERT INTO dose_logs(dose_log_id,schedule_id,medication_id,scheduled_datetime_utc,"
                 "action_datetime_utc,status,logged_via,created_at) VALUES "
                 "('d1','s1','m1','2027-01-02T06:00:00+00:00','2027-01-02T06:01:00+00:00','TAKEN','BIG_BUTTON',"
                 "'2027-01-02T06:01:00+00:00')")
    conn.commit()
    ctx = voice_mod.build_context(conn, now=datetime(2027, 1, 2, 12, 0, tzinfo=timezone.utc))  # 14:00 Cairo
    assert [d.time for d in ctx.doses] == ["08:00"]
    assert ctx.doses[0].status == "TAKEN"
    assert "كله اتسجل" in voice_mod.answer("NEXT_DOSE", ctx)   # taken, so nothing is offered as next


def test_build_context_ignores_other_weekdays(env):
    client, app, s = env
    conn = app.state.conn
    conn.execute("INSERT INTO medications(medication_id,name_en,strength,instructions_ar,source_type,approval_status,"
                 "is_active,current_stock,updated_at) VALUES ('m1','X','1','x','CAREGIVER_ADDED','APPROVED',1,30,'2027-01-01T00:00:00+00:00')")
    conn.execute("INSERT INTO medication_schedules(schedule_id,medication_id,scheduled_time_local,days_of_week,"
                 "grace_period_minutes,is_enabled,updated_at) VALUES ('s1','m1','08:00','6',30,1,'2027-01-01T00:00:00+00:00')")
    conn.commit()
    sat = datetime(2027, 1, 2, 9, 0, tzinfo=timezone.utc)      # Saturday: iso weekday 6, the schedule's day
    sun = datetime(2027, 1, 3, 9, 0, tzinfo=timezone.utc)      # Sunday: not this schedule's day
    assert len(voice_mod.build_context(conn, now=sat).doses) == 1
    assert len(voice_mod.build_context(conn, now=sun).doses) == 0


# ---------------------------------------------------------------- the endpoints

def test_voice_endpoints_need_a_token(env):
    client, *_ = env
    assert client.get("/v1/voice/status").status_code == 401
    assert client.post("/v1/voice/ask", json={"text": "الدوا الجاي امتى"}).status_code == 401


def test_status_tells_the_app_not_to_ask_for_the_microphone(env):
    client, app, _ = env
    app.state.asr = NoEngine()
    body = client.get("/v1/voice/status", headers=P).json()
    assert body["available"] is False and body["enabled"] is True
    assert "not installed" in body["reason"]


def test_status_is_available_with_an_engine(env):
    client, app, _ = env
    app.state.asr = FakeEngine()
    body = client.get("/v1/voice/status", headers=P).json()
    assert body["available"] is True and body["max_seconds"] > 0


def test_typed_text_is_answered(env):
    client, app, _ = env
    app.state.asr = FakeEngine()
    r = client.post("/v1/voice/ask", json={"text": "آخر قياس كام"}, headers=P).json()
    assert r["ok"] is True and r["engine"] == "typed"
    assert r["intent"] == "LAST_READING" and r["confident"] is True


def test_a_clip_is_transcribed_and_answered(env):
    client, app, _ = env
    app.state.asr = FakeEngine(text="الدوا الجاي امتى", confidence=0.88)
    r = client.post("/v1/voice/ask", content=b"\x00fake-audio-bytes", headers={**P, "Content-Type": "audio/mp4"}).json()
    assert r["heard"] == "الدوا الجاي امتى" and r["intent"] == "NEXT_DOSE"
    assert r["confidence"] == 0.88 and r["engine"] == "fake"


def test_the_clip_is_deleted_after_it_is_transcribed(env, tmp_path, monkeypatch):
    client, app, _ = env
    seen = {}

    class Spy(FakeEngine):
        def transcribe(self, path, *, max_seconds):
            import os
            seen["path"] = path
            seen["existed_during"] = os.path.exists(path)
            return super().transcribe(path, max_seconds=max_seconds)

    app.state.asr = Spy(text="شكرا")
    client.post("/v1/voice/ask", content=b"bytes", headers={**P, "Content-Type": "audio/webm"})
    import os
    assert seen["existed_during"] is True
    assert os.path.exists(seen["path"]) is False


def test_no_transcript_is_stored_or_audited(env):
    client, app, _ = env
    app.state.asr = FakeEngine(text="الدوا الجاي امتى")
    before = {t: app.state.conn.execute(f"SELECT COUNT(*) c FROM {t}").fetchone()["c"]
              for t in ("audit_logs", "health_measurements", "dose_logs", "caregiver_alerts")}
    client.post("/v1/voice/ask", content=b"bytes", headers={**P, "Content-Type": "audio/mp4"})
    after = {t: app.state.conn.execute(f"SELECT COUNT(*) c FROM {t}").fetchone()["c"] for t in before}
    assert before == after  # the assistant reads back; it never writes


def test_a_missing_engine_is_503_not_a_guess(env):
    client, app, _ = env
    app.state.asr = NoEngine()
    r = client.post("/v1/voice/ask", content=b"bytes", headers={**P, "Content-Type": "audio/mp4"})
    assert r.status_code == 503 and r.json()["detail"] == "voice_unavailable"


def test_an_unusable_clip_is_422(env):
    client, app, _ = env
    app.state.asr = FakeEngine(fail=asr_mod.AudioRejected("too_long"))
    r = client.post("/v1/voice/ask", content=b"bytes", headers={**P, "Content-Type": "audio/mp4"})
    assert r.status_code == 422


def test_a_huge_clip_is_refused_before_it_reaches_the_model(env, monkeypatch):
    client, app, _ = env
    eng = FakeEngine(text="x")
    app.state.asr = eng
    monkeypatch.setattr(asr_mod, "MAX_AUDIO_BYTES", 10)
    r = client.post("/v1/voice/ask", content=b"x" * 11, headers={**P, "Content-Type": "audio/mp4"})
    assert r.status_code == 422 and eng.calls == []


def test_switching_the_feature_off_is_503(env, monkeypatch):
    client, app, s = env
    app.state.asr = FakeEngine()
    monkeypatch.setattr("app.main.Settings", lambda **kw: s)
    object.__setattr__(s, "voice_enabled", False)   # frozen dataclass: the deployment switch, forced for the test
    r = client.post("/v1/voice/ask", json={"text": "الدوا الجاي امتى"}, headers=P)
    assert r.status_code == 503


def test_audio_and_text_are_the_only_accepted_bodies(env):
    """An unknown content type is still treated as audio and refused as undecodable, never as text."""
    client, app, _ = env
    app.state.asr = FakeEngine(fail=asr_mod.AudioRejected("undecodable"))
    r = client.post("/v1/voice/ask", content=b"{}", headers={**P, "Content-Type": "text/plain"})
    assert r.status_code == 422


def test_suffix_mapping_covers_what_the_phone_sends():
    assert asr_mod.suffix_for("audio/mp4") == ".m4a"
    assert asr_mod.suffix_for("audio/webm;codecs=opus") == ".webm"
    assert asr_mod.suffix_for("application/octet-stream") == ".bin"
