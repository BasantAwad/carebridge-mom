"""Push to caregiver via ntfy (free, open source, iOS + Android apps).

PRIVACY RULE: payloads sent to ntfy contain NO measurement values and NO drug names.
Only a generic Arabic title/body. Details are fetched from the authenticated API.
"""
from __future__ import annotations

import base64
import logging
import urllib.request

from .config import Settings

log = logging.getLogger("carebridge.notifier")

PRIORITY = {"INFO": "3", "WARNING": "4", "CRITICAL": "5"}


def send_caregiver(settings: Settings, severity: str, title: str, body: str, topic: str | None = None) -> bool:
    """Returns True if delivered. Never raises: the polling endpoint is the safety net."""
    topic = topic or settings.ntfy_caregiver_topic
    if not (settings.ntfy_url and topic):
        log.warning("ntfy not configured; alert stays queued for polling")
        return False
    req = urllib.request.Request(
        f"{settings.ntfy_url.rstrip('/')}/{topic}",
        data=body.encode("utf-8"),
        method="POST",
        headers={
            # HTTP headers are latin-1; ntfy accepts RFC 2047 encoded-words for UTF-8 titles.
            "Title": "=?UTF-8?B?" + base64.b64encode(title.encode("utf-8")).decode("ascii") + "?=",
            "Priority": PRIORITY.get(severity, "3"),
            "Tags": "rotating_light" if severity == "CRITICAL" else "pill",
            **({"Authorization": f"Bearer {settings.ntfy_token}"} if settings.ntfy_token else {}),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:  # noqa: S310 (url from trusted env)
            return 200 <= r.status < 300
    except Exception as e:  # noqa: BLE001
        log.error("ntfy delivery failed: %s", e)
        return False
