"""Deterministic interaction advisory. Only pharmacist/doctor-reviewed rules fire. No LLM, no web data."""
from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path

from .thresholds import SHARED

DUPLICATE_WARNING_AR = "ممكن يكون عندك نفس المادة الفعالة في دواء تاني. اسألي الدكتور أو الصيدلي قبل ما تاخديه."


def load_rules() -> list[dict]:
    path = Path(os.getenv("CBM_INTERACTION_RULES") or SHARED / "interaction_rules.json")
    rules = json.loads(path.read_text(encoding="utf-8")).get("rules", [])
    return [r for r in rules if r.get("source") and r.get("reviewed_by") and r.get("reviewed_on")]  # unreviewed = ignored


def _tags(raw) -> set[str]:
    if not raw:
        return set()
    try:
        return {str(t).upper() for t in (json.loads(raw) if isinstance(raw, str) else raw)}
    except (ValueError, TypeError):
        return set()


def check_new_medication(conn: sqlite3.Connection, med_id: str, rules: list[dict] | None = None) -> list[str]:
    """Returns Arabic warning texts for `med_id` vs the other active, approved medications."""
    rules = load_rules() if rules is None else rules
    me = conn.execute("SELECT generic_ingredient, interaction_tags FROM medications WHERE medication_id=?", (med_id,)).fetchone()
    if not me:
        return []
    others = conn.execute("SELECT generic_ingredient, interaction_tags FROM medications WHERE medication_id<>? "
                          "AND is_active=1 AND approval_status='APPROVED'", (med_id,)).fetchall()
    warnings: list[str] = []
    my_ing = (me["generic_ingredient"] or "").strip().lower()
    if my_ing and any((o["generic_ingredient"] or "").strip().lower() == my_ing for o in others):
        warnings.append(DUPLICATE_WARNING_AR)
    mine = _tags(me["interaction_tags"])
    for rule in rules:
        a, b = {t.upper() for t in rule["tags_a"]}, {t.upper() for t in rule["tags_b"]}
        for o in others:
            theirs = _tags(o["interaction_tags"])
            if (mine & a and theirs & b) or (mine & b and theirs & a):
                if rule["warning_ar"] not in warnings:
                    warnings.append(rule["warning_ar"])
    return warnings
