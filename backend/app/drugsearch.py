"""Online medicine lookup (search + same-ingredient alternatives) backed by the public CC0 dataset
github.com/karem505/egyptian-drug-database (CSV). Used ONLY as a typing aid for caregivers/patient when adding a medicine.

Hard rules (docs/SAFETY.md, AGENTS.md):
- Never used for alerts, doses, schedules or interaction checks. Nothing here decides anything clinical.
- The dataset is NOT committed and NOT bundled: the SERVER downloads it on first use and caches it on disk (phones never contact GitHub,
  so search text never leaves the home server). If offline, a stale cache is used; with no cache at all the lookup reports 'unavailable'
  and the app keeps working with free-text entry.
- Prices are dropped on purpose (stale, and irrelevant here). Arabic names in the dataset are machine transliterations: flagged unverified.
- Provenance of the dataset is not stated by its maintainer: treat every result as a SUGGESTION to confirm against the box / EDA / pharmacist.
"""
from __future__ import annotations

import csv
import io
import os
import re
import threading
import time
import urllib.request
from pathlib import Path

DEFAULT_URL = "https://raw.githubusercontent.com/karem505/egyptian-drug-database/main/data/egyptian-drugs.csv"
REQUIRED = {"commercial_name_en", "commercial_name_ar", "scientific_name", "manufacturer", "drug_class", "route"}
MAX_BYTES = 20 * 1024 * 1024
_AR_MARKS = re.compile(r"[\u064B-\u065F\u0670\u0640]")


_STRENGTH = re.compile(r"(\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)*)\s*(mg|mcg|gm|g|iu|i\.u\.|ml|%)", re.I)


def strength_of(name: str) -> str | None:
    """'AMARYL 3 MG 30 TABS.' -> '3mg'; '5/5 MG' -> '5/5mg'. None when the name carries no strength (then callers must not filter)."""
    m = _STRENGTH.search(name or "")
    return None if not m else re.sub(r"\s+", "", m.group(1)).lower() + m.group(2).lower().replace("i.u.", "iu")


class Unavailable(Exception):
    """Dataset could not be loaded (no cache and no network)."""


def normalize(s: str) -> str:
    s = _AR_MARKS.sub("", str(s or "").lower())
    s = re.sub("[أإآٱ]", "ا", s).replace("ى", "ي").replace("ة", "ه")
    return re.sub(r"\s+", " ", s).strip()


def _http_fetch(url: str) -> bytes:
    if not url.lower().startswith("https://"):
        raise Unavailable("only https URLs are allowed")
    req = urllib.request.Request(url, headers={"User-Agent": "carebridge-mom/1 (+drug lookup)"})
    with urllib.request.urlopen(req, timeout=25) as r:  # noqa: S310 (https enforced above)
        data = r.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise Unavailable("dataset larger than the safety cap")
    return data


class DrugIndex:
    def __init__(self, url: str, cache_path: str, max_age_days: float = 30, fetch=_http_fetch, clock=time.time):
        self.url, self.path, self.max_age, self._fetch, self._clock = url, Path(cache_path), max_age_days * 86400, fetch, clock
        self._lock = threading.Lock()
        self._rows: list[dict] = []
        self._loaded_at = 0.0

    # ---- loading -------------------------------------------------------------------------------------------------
    def _parse(self, raw: bytes) -> list[dict]:
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
        if not REQUIRED.issubset(reader.fieldnames or []):
            raise Unavailable("dataset columns changed; refusing to use it")
        out = []
        for r in reader:
            name = (r["commercial_name_en"] or "").strip()
            if not name:
                continue
            out.append({"name_en": name, "name_ar": (r["commercial_name_ar"] or "").strip(), "scientific_name": (r["scientific_name"] or "").strip(),
                        "manufacturer": (r["manufacturer"] or "").strip(), "drug_class": (r["drug_class"] or "").strip(), "route": (r["route"] or "").strip(),
                        "_en": normalize(name), "_ar": normalize(r["commercial_name_ar"]), "_sci": normalize(r["scientific_name"])})
        if len(out) < 1000:
            raise Unavailable("dataset suspiciously small; refusing to use it")
        return out

    def ensure(self) -> None:
        with self._lock:
            now = self._clock()
            if self._rows and now - self._loaded_at < self.max_age:
                return
            fresh_cache = self.path.exists() and now - self.path.stat().st_mtime < self.max_age
            raw = None
            if fresh_cache:
                raw = self.path.read_bytes()
            else:
                try:
                    raw = self._fetch(self.url)
                    self._parse(raw)  # validate BEFORE replacing the cache
                    self.path.parent.mkdir(parents=True, exist_ok=True)
                    tmp = self.path.with_suffix(".tmp")
                    tmp.write_bytes(raw)
                    os.replace(tmp, self.path)
                except Exception:  # offline / bad data: fall back to whatever we already have
                    if self._rows:
                        self._loaded_at = now  # keep serving the in-memory copy; retry after max_age
                        return
                    raw = self.path.read_bytes() if self.path.exists() else None
            if raw is None:
                raise Unavailable("no cached dataset and download failed")
            self._rows, self._loaded_at = self._parse(raw), now

    def status(self) -> dict:
        return {"loaded": bool(self._rows), "rows": len(self._rows), "source": self.url,
                "age_days": round((self._clock() - self._loaded_at) / 86400, 2) if self._rows else None}

    # ---- queries -------------------------------------------------------------------------------------------------
    @staticmethod
    def _public(r: dict) -> dict:
        return {k: r[k] for k in ("name_en", "name_ar", "scientific_name", "manufacturer", "drug_class", "route")} | {"name_ar_is_transliteration": True}

    def search(self, query: str, limit: int = 8) -> list[dict]:
        q = normalize(query)
        if len(q) < 2:
            return []
        self.ensure()
        scored = []
        for r in self._rows:
            en, ar, sci = r["_en"], r["_ar"], r["_sci"]
            if en.startswith(q) or ar.startswith(q):
                s = 3
            elif any(w.startswith(q) for w in en.split()) or any(w.startswith(q) for w in ar.split()):
                s = 2
            elif any(w.startswith(q) for w in sci.split()):
                s = 1.5
            elif q in en or q in ar or q in sci:
                s = 1
            else:
                continue
            scored.append((-s, len(en), en, r))
        scored.sort(key=lambda t: t[:3])
        return [self._public(t[3]) for t in scored[: max(1, min(limit, 25))]]

    def alternatives(self, scientific_name: str, exclude_name: str = "", limit: int = 12) -> list[dict]:
        """Other trade names with EXACTLY the same ingredient text. When the excluded (current) name has a parseable strength only the same strength is returned; otherwise all strengths are returned and the UI must say so. Still NOT a substitution recommendation."""
        sci = normalize(scientific_name)
        if not sci:
            return []
        self.ensure()
        ex = normalize(exclude_name)
        want = strength_of(exclude_name)  # same ingredient AND same strength when we can tell; never mix strengths silently
        seen, out = set(), []
        for r in self._rows:
            if r["_sci"] == sci and r["_en"] != ex and r["_en"] not in seen and (want is None or strength_of(r["name_en"]) == want):
                seen.add(r["_en"])
                out.append(self._public(r))
                if len(out) >= max(1, min(limit, 30)):
                    break
        return out
