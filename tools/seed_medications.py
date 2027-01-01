"""Load an INITIAL medication list into a running CareBridge server as the caregiver (no schedules: times are set later in the app).
The list itself is health data => it lives in a git-ignored file (default data/mom_meds.local.json), never in the repo.
Format: see docs/seed/meds.example.json. Safe to run twice: event ids are deterministic (server de-duplicates) and ids are stable.

  export CBM_CAREGIVER_TOKEN=...            # env, not argv (argv is visible in process lists)
  python tools/seed_medications.py --url https://<your-funnel-host> [--file data/mom_meds.local.json] [--dry-run]
"""
import argparse
import json
import os
import re
import sys
import urllib.request

REQUIRED = ("name_en", "strength")


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "med"


def build_events(items: list[dict]) -> list[dict]:
    events, seen = [], set()
    for it in items:
        missing = [k for k in REQUIRED if not str(it.get(k, "")).strip()]
        if missing:
            raise SystemExit(f"entry {it.get('name_en', '?')!r} is missing {missing}")
        s = slug(it["name_en"])
        if s in seen:
            raise SystemExit(f"duplicate medication in file: {it['name_en']!r}")
        seen.add(s)
        payload = {"id": f"seed-{s}", "name_en": it["name_en"].strip(), "name_ar": (it.get("name_ar") or None), "strength": it["strength"].strip(),
                   "instructions_ar": (it.get("instructions_ar") or "—"), "current_stock": int(it.get("current_stock", 30)), "is_active": 1,
                   "generic_ingredient": it.get("generic_ingredient") or None}
        events.append({"event_id": f"evt-seed-{s}-v1", "entity": "medication", "payload": payload})
    return events


def post(url: str, token: str, events: list[dict]) -> dict:
    if not url.lower().startswith("https://") and "localhost" not in url and "127.0.0.1" not in url:
        raise SystemExit("refusing a non-HTTPS server URL (the token would travel in clear text)")
    req = urllib.request.Request(url.rstrip("/") + "/v1/sync/events", data=json.dumps({"events": events}).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310
        return json.load(r)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--url", required=True); ap.add_argument("--file", default="data/mom_meds.local.json"); ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    items = [i for i in json.load(open(a.file, encoding="utf8")) if isinstance(i, dict)]
    events = build_events(items)
    if a.dry_run:
        print(json.dumps(events, ensure_ascii=False, indent=1)); return 0
    token = os.environ.get("CBM_CAREGIVER_TOKEN", "")
    if not token:
        print("set CBM_CAREGIVER_TOKEN first", file=sys.stderr); return 2
    res = post(a.url, token, events)
    for e, r in zip(events, res.get("results", [])):
        print(f"{e['payload']['name_en']:<40} {r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
