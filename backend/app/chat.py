"""The chat: a typed question in, and one of three honest things out (docs/DECISIONS.md ADR-016).

1. A question the log can answer (the next dose, today's doses, the last reading) is answered from the log, by the
   same templates the voice assistant uses. Nothing new is generated.
2. A general question ("who is the president of Egypt") goes to the family's own SearXNG, and the answer is the
   links themselves: this module never writes prose out of a web page, because a page is not a source this app can
   vouch for. The reply says it searched, and the screen shows every link it used.
3. A question this assistant must not answer — a symptom, a dose, "what should I take" — is refused in one line and
   sent to the doctor. It is never searched.

The guard rails live here, on the server, because the screen can be old, cached or edited. Two rules are absolute:
- a medical or urgent question is never searched;
- a search query never carries anything about her: no medication name, no number, no "my mother".

The query is built from the question alone. Nothing from the database, the readings or the profile is ever added.
"""
from __future__ import annotations

import re

from . import voice as voice_mod
from .websearch import Result, SearchUnavailable

MAX_QUESTION = 300

#: Words that make a question about her body, her medicine or an emergency. Deliberately broad: a false refusal costs
#: her one sentence, a wrong search would put her health in someone else's log.
_GUARD_WORDS = (
    # symptoms and emergencies
    "وجع", "الم", "دوخه", "دوار", "صداع", "ترجيع", "اسهال", "حراره", "سخونيه", "تعبان", "تعبانه", "حاسس", "حاسه",
    "وقعت", "اغمى", "اتنفس", "بتنفس", "صدري", "قلبي", "رجلي", "ركبتي", "ضغطي", "سكري", "سكر", "ضغط", "نبض",
    # medicine and doses
    "دوا", "دوايا", "ادويه", "جرعه", "قرص", "اقراص", "حبه", "كبسوله", "فيتامين", "انسولين", "مرهم", "قطره",
    "اخد", "اخدها", "ازود", "ازيد", "اقلل", "اوقف", "اغير", "ابطل", "ينفع", "علاج", "تشخيص", "مرض", "دكتور",
    "دوا ماما", "روشته", "تحليل", "اشعه", "مستشفى", "عياده",
    # the patient herself
    "ماما", "امي", "والدتي", "ست الكل", "صحتها", "حالتها", "عندها", "بتاخد", "قياسها", "قياساتها",
)
_URGENT_WORDS = ("وقعت", "اغمى", "مش قادره اتنفس", "مش قادر اتنفس", "وجع في صدري", "مش شايفه")

#: Two digits together are a reading, a dose or an age: none of them belongs in a search query.
_DIGITS = re.compile(r"\d{2,}")

_TEMPLATES = {
    # said only when the search ran and returned links
    "SEARCHED": "دورت على النت، ودي اللي لقيتُه. بصي على اللينكات بنفسك قبل ما تعتمدي على أي حاجة:",
    "NO_RESULTS": "دورت على النت وما لقيتش حاجة واضحة. جرّبي تسألي بطريقة تانية.",
    # search is switched off or the engine is down: say it plainly, never pretend
    "SEARCH_UNAVAILABLE": "البحث على النت مش متاح دلوقتي، فمش هقدر أجاوب على السؤال ده. باقي التطبيق شغال عادي.",
    # the question was about her, so it does not leave the house
    "REFUSED_PRIVATE": "السؤال ده فيه حاجة عن صحتها، ومش هبعته للنت. أنا بجاوب عن الدوا والقياس من اللي متسجل بس، وأي حاجة تانية اسألي الدكتور.",
    "TOO_LONG": "السؤال طويل قوي. اكتبيه في سطر واحد قصير وأنا أجاوبه.",
}


#: The words that make "مين" a question about the assistant rather than about the world. The voice router maps any
#: "مين" to WHO; in a text chat "مين رئيس مصر" is a general question and belongs in the search.
_ASSISTANT_WORDS = ("انت", "انتي", "اسمك", "بتعرفي", "بتقدري", "بتعملي", "المساعد")


def _norm(text: str) -> str:
    return voice_mod.normalize_ar(text)


def refusal(text: str, med_names: tuple[str, ...] = ()) -> str | None:
    """Why this question must not be searched, or None when it is safe to send.

    Order matters: an emergency is refused before anything else is considered.
    """
    n = _norm(text)
    if not n:
        return "empty"
    if any(_norm(w) in n for w in _URGENT_WORDS):
        return "urgent"
    if any(_norm(w) in n.split() or _norm(w) in n for w in _GUARD_WORDS):
        return "medical"
    if _DIGITS.search(n):
        return "numbers"
    for name in med_names:
        for part in _norm(name).split():
            if len(part) >= 4 and part in n:      # a medication name, however it is spelled around
                return "medication"
    return None


def search_query(text: str, med_names: tuple[str, ...] = ()) -> tuple[str | None, str]:
    """(query, reason). The query is the question itself, cleaned: nothing is added, ever."""
    q = " ".join(str(text or "").split())[:MAX_QUESTION]
    if len(q) > 200:
        return None, "too_long"
    if len(q) < 3:
        return None, "empty"
    why = refusal(q, med_names)
    if why:
        return None, why
    return q, "ok"


def turn(text: str, ctx: voice_mod.VoiceContext, *, search=None, med_names: tuple[str, ...] = (),
         search_available: bool | None = None) -> dict:
    """One chat turn. Pure except for `search.search()`, and it never raises: a search failure is an answer too."""
    heard = " ".join(str(text or "").split())[:MAX_QUESTION]
    intent, confidence = voice_mod.classify_intent(heard)
    if intent == "WHO" and not any(_norm(w) in _norm(heard) for w in _ASSISTANT_WORDS):
        intent = "UNKNOWN"      # "مين رئيس مصر": a question about the world, so it may be searched

    # 1. Something the log can answer, or something this assistant must not answer. Never searched.
    if intent in ("NEXT_DOSE", "TODAY_DOSES", "LAST_READING", "HELP", "WHO", "GREETING", "THANKS", "REPEAT"):
        out = voice_mod.ask(heard, ctx)
        return {"kind": "answer", "intent": intent, "reply": out["reply"], "links": [], "searched": False}
    if intent in ("MEDICAL_QUESTION", "URGENT"):
        out = voice_mod.ask(heard, ctx)
        return {"kind": "refused", "intent": intent, "reply": out["reply"], "links": [], "searched": False}

    # 2. A general question: the guard decides whether it may leave the house at all.
    query, why = search_query(heard, med_names)
    if query is None:
        reply = _TEMPLATES["TOO_LONG"] if why == "too_long" else _TEMPLATES["REFUSED_PRIVATE"]
        if why == "empty":
            reply = voice_mod.answer("UNKNOWN", ctx)
        return {"kind": "refused", "intent": "UNKNOWN", "reply": reply, "links": [], "searched": False, "reason": why}

    available = search_available if search_available is not None else bool(search and search.configured())
    if not available or search is None:
        return {"kind": "unavailable", "intent": "UNKNOWN", "reply": _TEMPLATES["SEARCH_UNAVAILABLE"],
                "links": [], "searched": False}

    try:
        results: list[Result] = search.search(query)
    except SearchUnavailable:
        # The engine answered nothing: say it is unavailable rather than pretending the answer was "no results".
        return {"kind": "unavailable", "intent": "UNKNOWN", "reply": _TEMPLATES["SEARCH_UNAVAILABLE"],
                "links": [], "searched": True}

    if not results:
        return {"kind": "search", "intent": "UNKNOWN", "reply": _TEMPLATES["NO_RESULTS"], "links": [], "searched": True}
    return {"kind": "search", "intent": "UNKNOWN", "reply": _TEMPLATES["SEARCHED"], "searched": True,
            "links": [{"title": r.title, "url": r.url, "snippet": r.snippet} for r in results]}
