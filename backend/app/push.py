"""Web Push to the patient's installed PWA (free; uses the browser vendor's push service).

PRIVACY: payloads are generic Arabic text only (no drug names, no values).
Library API verified against installed pywebpush: webpush(subscription_info, data, vapid_private_key, vapid_claims).

A dose alarm is still a notification, not a ringtone: a web page cannot choose the sound the phone plays. What the
alarm flag buys is the dose screen on tap, the OS vibration where the platform supports it, and a notification the
system keeps on screen (Android/desktop). The siren itself comes from the app once it is open. See README.
"""
from __future__ import annotations

import json
import logging
import sqlite3

from .config import Settings

log = logging.getLogger("carebridge.push")

# The app rings its own alarm when it opens with this flag; the SW also messages any window that is already open.
DOSE_URL = "./?dose=1"
ALARM_VIBRATE = [500, 200, 500, 200, 500, 200, 900]


def reminder_payload(title: str, body: str, url: str = "./", alarm: bool = False, kind: str | None = None) -> dict:
    """The JSON the service worker receives. `alarm` marks a dose reminder that should open the alarm screen.
    `kind` tells the service worker which shape of notification this is; the morning line ("greeting") is
    deliberately the plainest one: no tag, no renotify, no requireInteraction, no vibration."""
    payload: dict = {"title": title, "body": body, "url": url}
    if kind:
        payload["kind"] = kind
    if alarm:
        payload.update({"alarm": True, "tag": "cbm-alarm", "requireInteraction": True, "vibrate": ALARM_VIBRATE})
    return payload


def configured(s: Settings) -> bool:
    return bool(s.vapid_public_key and s.vapid_private_key and s.vapid_subject)


def _vapid(s: Settings):
    from py_vapid import Vapid  # imported lazily: push is optional
    return Vapid.from_pem(s.vapid_private_key.replace("\\n", "\n").encode())


def send_to_patient(conn: sqlite3.Connection, s: Settings, title: str, body: str, url: str = "./", alarm: bool = False,
                    kind: str | None = None) -> int:
    """Returns number of subscriptions delivered. Never raises. Drops subscriptions the push service says are gone."""
    if not configured(s):
        return 0
    from pywebpush import WebPushException, webpush
    data = json.dumps(reminder_payload(title, body, url, alarm, kind), ensure_ascii=False)
    sent = 0
    for sub in conn.execute("SELECT endpoint,p256dh,auth FROM push_subscriptions").fetchall():
        try:
            webpush(
                subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                data=data,
                vapid_private_key=_vapid(s), vapid_claims={"sub": s.vapid_subject}, ttl=900,
            )
            sent += 1
        except WebPushException as e:
            status = getattr(e.response, "status_code", None)
            if status in (404, 410):
                conn.execute("DELETE FROM push_subscriptions WHERE endpoint=?", (sub["endpoint"],))
                conn.commit()
            log.error("web push failed (%s): %s", status, e)
        except Exception as e:  # noqa: BLE001
            log.error("web push error: %s", e)
    return sent


def send_dose_alarm(conn: sqlite3.Connection, s: Settings, title: str, body: str) -> int:
    """A dose-time push: same delivery, but the payload opens the dose screen and asks for vibration."""
    return send_to_patient(conn, s, title, body, DOSE_URL, True)

def send_greeting(conn: sqlite3.Connection, s: Settings, line: str) -> int:
    """The morning line. A notification, nothing more: no alarm flag, no tag, no renotify, no vibration, and an
    empty body so it cannot look like a message with an answer behind it.

    What each platform does with it (README, "The morning line"): iOS plays the app's own notification sound and
    mutes it with the silent switch or Focus; there is no vibration API for the web on iOS; `renotify` and
    `requireInteraction` are ignored there, so this payload does not use them.
    """
    return send_to_patient(conn, s, line, "", "./", False, "greeting")
