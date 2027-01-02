"""The morning line: one warm Egyptian-Arabic sentence from her daughter, at most once a day.

Two things decide the shape of this module.

1. **The server and the phone must pick the same words.** She may read the line as a push and then open the app;
   two different greetings for one morning would read like a machine talking to itself. So the bank and the
   morning window live in `shared/greetings.json`, and both languages run the same deterministic rotation over it
   (the same rule the clinical thresholds follow: one file, two languages, no way to disagree).

2. **It is not a health check and not a reminder.** It carries no values, no drug names, no question and nothing
   the app expects her to answer. It never lands on top of the medication alarm or a dose reminder, it never
   happens at night, and it is switched off for good by one tap. See docs/DECISIONS.md ADR-009.
"""
from __future__ import annotations

import json
import os
import sqlite3
from datetime import date
from functools import lru_cache
from pathlib import Path

from .thresholds import SHARED

GREETING_KV = "greeting"            # 'on' | 'off' (absent = on: the family asked for it, so it starts on)
GREETING_SENT_KV = "greeting_sent"  # local date (YYYY-MM-DD) of the last greeting pushed

MIN_LINES = 3                       # below three, "never the same line twice in a row" is a two-line loop
QUESTION_MARKS = ("?", "؟")
# Words that would turn a greeting into a nudge about her health. The bank must never need them.
HEALTH_WORDS = ("دوا", "جرعة", "قياس", "ضغط", "سكر", "دكتور", "دكتورة")


def _path(path: str | None = None) -> Path:
    return Path(path or os.getenv("CBM_GREETINGS_PATH") or SHARED / "greetings.json")


def validate_bank(b: dict) -> None:
    """Refuse a bank that would break the promise. Raises ValueError (fail fast at startup, like thresholds)."""
    try:
        lines, morning, in_app = b["lines"], b["morning"], b["in_app"]
        epoch = date.fromisoformat(b["epoch"])
        base, latest = int(morning["base_minute"]), int(morning["latest_minute"])
        step, guard, window = int(morning["step_minutes"]), int(morning["guard_minutes"]), int(morning["send_window_minutes"])
        first_hour, last_hour = int(in_app["first_hour"]), int(in_app["last_hour"])
    except (KeyError, TypeError, ValueError) as e:
        raise ValueError(f"greetings file is missing or malformed: {e}") from e
    del epoch
    if not isinstance(lines, list) or len(lines) < MIN_LINES:
        raise ValueError(f"greetings needs at least {MIN_LINES} lines")
    for line in lines:
        if not isinstance(line, str) or not line.strip() or "\n" in line:
            raise ValueError("every greeting must be a single non-empty line")
        if any(q in line for q in QUESTION_MARKS):
            raise ValueError(f"a greeting must never be a question: {line!r}")
        if any(w in line for w in HEALTH_WORDS):
            raise ValueError(f"a greeting must never mention health: {line!r}")
    if len(set(lines)) != len(lines):
        raise ValueError("duplicate greeting lines")
    if not (0 <= base < latest < 24 * 60):
        raise ValueError("morning minutes must satisfy 0 <= base < latest < 1440")
    if not (0 <= first_hour < last_hour <= 24):
        raise ValueError("the in-app window must satisfy 0 <= first_hour < last_hour <= 24")
    if step <= 0 or guard <= 0 or window <= 0:
        raise ValueError("step, guard and send window must be positive")


@lru_cache(maxsize=4)
def _load(path: str) -> dict:
    b = json.loads(Path(path).read_text(encoding="utf-8"))
    validate_bank(b)
    return b


def load_bank(path: str | None = None) -> dict:
    """The shared bank, validated once per path. `CBM_GREETINGS_PATH` overrides it (tests, a family edit)."""
    return _load(str(_path(path)))


# ---- rotation: the same algorithm in web/src/greeting-logic.js ----

def _rng(seed: int):
    """A 32-bit LCG. Deliberately tiny and integer-only: JS must produce the identical stream."""
    state = seed % (1 << 32)

    def nxt() -> int:
        nonlocal state
        state = (state * 1103515245 + 12345) % (1 << 32)
        return state >> 8

    return nxt


def cycle_order(cycle: int, n: int) -> list[int]:
    """The order the bank is read in for one cycle of n days: a shuffled bag, so every line appears once before
    any line comes back. Seeded by the cycle number alone, so the phone computes the same order."""
    rnd = _rng((cycle + 1) * 0x9E3779B1)
    order = list(range(n))
    for i in range(n - 1, 0, -1):
        j = rnd() % (i + 1)
        order[i], order[j] = order[j], order[i]
    return order


def line_index_for_day(index: int, n: int) -> int:
    """Which line belongs to day `index` (days since the bank's epoch).

    Never the same line twice in a row: a bag cannot repeat inside a cycle, and at the seam the new cycle's
    first line is swapped with its second when it would repeat the old cycle's last line. Swapping positions
    0 and 1 leaves the last element alone (n >= 3), so the seam fix stays local and needs no recursion.
    """
    if n < MIN_LINES:
        raise ValueError(f"a bank of {n} lines cannot rotate without repeating")
    cycle, pos = divmod(index, n)
    order = cycle_order(cycle, n)
    if order[0] == cycle_order(cycle - 1, n)[n - 1]:
        order[0], order[1] = order[1], order[0]
    return order[pos]


def day_index(day: date, bank: dict | None = None) -> int:
    """Calendar days since the epoch. A calendar day, not 24 hours: Egypt uses DST, and a greeting must not
    shift by an hour twice a year."""
    b = bank or load_bank()
    return (day - date.fromisoformat(b["epoch"])).days


def line_for_date(day: date, bank: dict | None = None) -> str:
    b = bank or load_bank()
    lines = b["lines"]
    return lines[line_index_for_day(day_index(day, b), len(lines))]


# ---- the morning minute ----

def greeting_minute(busy_minutes=(), bank: dict | None = None) -> int | None:
    """The minute of the morning this day's greeting may be sent, or None when every candidate is taken.

    `busy_minutes` are the minutes a dose reminder already speaks at (the dose time and its reminder offsets).
    The greeting starts at `base_minute` and steps later until it is `guard_minutes` clear of every one of them:
    two notifications within a minute of each other teach her to ignore both.
    """
    m = (bank or load_bank())["morning"]
    busy = [int(x) for x in busy_minutes]
    for minute in range(m["base_minute"], m["latest_minute"] + 1, m["step_minutes"]):
        if all(abs(minute - b) >= m["guard_minutes"] for b in busy):
            return minute
    return None


def greeting_enabled(conn: sqlite3.Connection) -> bool:
    """Her switch, as the server knows it. Absent means on: the family asked for the greeting."""
    row = conn.execute("SELECT v FROM kv WHERE k=?", (GREETING_KV,)).fetchone()
    return not row or row["v"] != "off"
