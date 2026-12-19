"""Web Push to the patient's installed PWA (free; uses the browser vendor's push service).

PRIVACY: payloads are generic Arabic text only (no drug names, no values).
Library API verified against installed pywebpush: webpush(subscription_info, data, vapid_private_key, vapid_claims).
"""
from __future__ import annotations

import json
import logging
import sqlite3

from .config import Settings

log = logging.getLogger("carebridge.push")


def configured(s: Settings) -> bool:
    return bool(s.vapid_public_key and s.vapid_private_key and s.vapid_subject)


def _vapid(s: Settings):
    from py_vapid import Vapid  # imported lazily: push is optional
    return Vapid.from_pem(s.vapid_private_key.replace("\\n", "\n").encode())


def send_to_patient(conn: sqlite3.Connection, s: Settings, title: str, body: str, url: str = "./") -> int:
    """Returns number of subscriptions delivered. Never raises. Drops subscriptions the push service says are gone."""
    if not configured(s):
        return 0
    from pywebpush import WebPushException, webpush
    sent = 0
    for sub in conn.execute("SELECT endpoint,p256dh,auth FROM push_subscriptions").fetchall():
        try:
            webpush(
                subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                data=json.dumps({"title": title, "body": body, "url": url}, ensure_ascii=False),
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
