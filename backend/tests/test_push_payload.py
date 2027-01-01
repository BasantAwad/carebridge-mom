"""The dose-alarm push payload: pure functions, no network, no VAPID keys needed.

What a push can and cannot do (README, "What actually rings where"):
- a web page cannot choose the notification sound: the phone plays its own, and silent mode still wins;
- `vibrate` and `requireInteraction` are honoured on Android/desktop Chrome and ignored on iOS;
- the siren is the app's own, once the dose screen opens.
"""
from app.push import DOSE_URL, reminder_payload, send_dose_alarm

ALARM_KEYS = {"title", "body", "url", "alarm", "tag", "requireInteraction", "vibrate"}


def test_reminder_payload_stays_a_plain_reminder():
    p = reminder_payload("ميعاد الدوا", "افتحي رعاية ماما وسجّلي الدوا")
    assert p == {"title": "ميعاد الدوا", "body": "افتحي رعاية ماما وسجّلي الدوا", "url": "./"}


def test_dose_alarm_payload_opens_the_dose_screen_and_asks_for_vibration():
    p = reminder_payload("ميعاد الدوا", "افتحي رعاية ماما وسجّلي الدوا", DOSE_URL, True)
    assert p["alarm"] is True
    assert p["url"] == "./?dose=1"
    assert p["tag"] == "cbm-alarm"          # its own tag: a reminder must not replace the alarm banner
    assert p["requireInteraction"] is True
    assert len(p["vibrate"]) >= 3
    # PRIVACY (AGENTS.md §2): nothing but generic text and UI flags may ride along, never a drug name or a value.
    assert set(p) == ALARM_KEYS


def test_send_dose_alarm_delegates_with_the_alarm_flag(monkeypatch):
    calls = []
    monkeypatch.setattr("app.push.send_to_patient",
                        lambda c, s, t, b, url="./", alarm=False: calls.append((t, url, alarm)) or 1)
    assert send_dose_alarm(None, None, "ميعاد الدوا", "body") == 1
    assert calls == [("ميعاد الدوا", "./?dose=1", True)]
