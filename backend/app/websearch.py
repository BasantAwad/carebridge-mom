"""Web search, on the family's own server, through a self-hosted SearXNG (docs/DECISIONS.md ADR-016).

Why SearXNG: it is free, open source (AGPL-3.0), needs no API key and no account, and runs as one more container
next to the API. Its JSON API is `/search?q=…&format=json`, which only answers when `json` is in `search.formats`
(see `searxng/settings.yml` in this repo); without that setting every call is a 403, which is why public instances
refuse it.

This module only talks HTTP. It does not decide *whether* a question may be searched — that is `chat.py`, and the
rules there are the point. Nothing here logs a query.
"""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

#: Enough to answer a general question and few enough to stay readable on a phone.
MAX_RESULTS = 5
#: A search that has not answered in this long is not worth making her wait for.
TIMEOUT_S = 6.0
#: The status call is cheap but not free: one health probe per window, shared by every caller.
HEALTH_TTL_S = 30.0


class SearchUnavailable(RuntimeError):
    """No SearXNG configured, or it did not answer. The app must say so, never fail silently."""


@dataclass(frozen=True)
class Result:
    title: str
    url: str
    snippet: str


def _clean(text: str, limit: int = 300) -> str:
    return " ".join(str(text or "").split())[:limit]


class SearxngClient:
    """A thin, synchronous client. One instance per process; `search()` is called from FastAPI's threadpool."""

    def __init__(self, base_url: str = "", timeout: float = TIMEOUT_S, max_results: int = MAX_RESULTS):
        self.base_url = (base_url or "").strip().rstrip("/")
        self.timeout = timeout
        self.max_results = max_results
        self._health: tuple[float, bool] = (0.0, False)

    def configured(self) -> bool:
        return bool(self.base_url)

    def health(self, now: float | None = None) -> bool:
        """Is the search engine reachable right now? Cached for HEALTH_TTL_S so the status screen can ask freely."""
        import time
        now = time.monotonic() if now is None else now
        stamp, ok = self._health
        if stamp and now - stamp < HEALTH_TTL_S:
            return ok
        ok = False
        if self.configured():
            try:
                with urllib.request.urlopen(f"{self.base_url}/healthz", timeout=2.0) as r:
                    ok = 200 <= r.status < 300
            except (urllib.error.URLError, OSError, ValueError):
                ok = False
        self._health = (now, ok)
        return ok

    def search(self, query: str) -> list[Result]:
        """Top results for a query that has already passed the guard in chat.py. Raises SearchUnavailable."""
        if not self.configured():
            raise SearchUnavailable("not configured")
        qs = urllib.parse.urlencode({"q": query, "format": "json", "language": "ar", "safesearch": "1"})
        try:
            with urllib.request.urlopen(f"{self.base_url}/search?{qs}", timeout=self.timeout) as r:
                if r.status != 200:
                    raise SearchUnavailable(f"http {r.status}")
                data = json.loads(r.read().decode("utf-8", "replace"))
        except (urllib.error.URLError, OSError, ValueError, json.JSONDecodeError) as exc:
            raise SearchUnavailable(type(exc).__name__) from exc
        out: list[Result] = []
        for item in (data.get("results") or [])[: self.max_results]:
            url = str(item.get("url") or "")
            if not url.startswith(("http://", "https://")):   # never hand the phone a javascript:/data: link
                continue
            title = _clean(item.get("title"), 120)
            if not title:
                continue
            out.append(Result(title=title, url=url, snippet=_clean(item.get("content"), 300)))
        if not out:
            raise SearchUnavailable("no results")
        return out


def make_client(settings) -> SearxngClient:
    return SearxngClient(base_url=getattr(settings, "searxng_url", ""),
                         timeout=getattr(settings, "searxng_timeout", TIMEOUT_S))
