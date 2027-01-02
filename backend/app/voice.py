"""The voice assistant's brain: turn a sentence into one of a closed set of intents, then answer from a template.

Deterministic code only (AGENTS.md 2, ADR-006, ADR-014): no model writes an answer, no answer is generated, and
nothing here can produce a dose, a diagnosis or a recommendation. The intent router reads the database through
`build_context` (a read-only query) and the answers are fixed Arabic strings filled with what is already logged.

Rules this module exists to keep:
- It reads back. It never writes: a spoken sentence can never log a dose or a reading (SAFETY.md 5, human-in-the-loop).
- Anything that smells like "what should I take / how much / should I stop" goes to the doctor line. No exceptions.
- A sentence it is not sure about gets the "I did not hear you well" line, not a guess.
"""
from __future__ import annotations

import re
import sqlite3
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

MAX_TEXT = 300          # a spoken sentence, not a paragraph
MIN_CONFIDENCE = 0.55   # below this the recogniser itself is not trusted, so neither are we

# ---------------------------------------------------------------- normalisation

_TASHKEEL = re.compile(r"[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
_NON_WORD = re.compile(r"[^\w\s]|_", re.UNICODE)

# Spellings of the same Egyptian word, folded to one form. Order matters: longest first.
_FOLD = [
    ("دلوقت", "دلوقتي"), ("دلوقتى", "دلوقتي"), ("دلوقتی", "دلوقتي"),
    ("النهارده", "النهارده"), ("النهاردة", "النهارده"), ("النهارده", "النهارده"),
    ("امتي", "امتي"), ("إمتى", "امتي"), ("امتى", "امتي"), ("إمتي", "امتي"),
    ("ايه", "ايه"), ("إيه", "ايه"), ("ايوه", "ايه"), ("إيه؟", "ايه"),
    ("اخر", "اخر"), ("آخر", "اخر"),
    ("الدوا", "الدوا"), ("الدواء", "الدوا"), ("دواء", "دوا"),
    ("الادويه", "الادويه"), ("الأدوية", "الادويه"), ("ادوية", "ادويه"), ("أدوية", "ادويه"),
    ("الجرعه", "الجرعه"), ("الجرعة", "الجرعه"), ("جرعة", "جرعه"),
    ("معاد", "ميعاد"), ("المعاد", "الميعاد"), ("موعد", "ميعاد"), ("الموعد", "الميعاد"), ("ميعاد", "ميعاد"),
    ("عايزه", "عايزه"), ("عاوزة", "عايزه"), ("عاوزه", "عايزه"), ("عايزة", "عايزه"),
    ("قياس", "قياس"), ("قرايه", "قرايه"), ("قراءة", "قرايه"),
]


def normalize_ar(text: str) -> str:
    """Fold Arabic spelling variation so one rule catches how people actually type and how ASR spells it.

    Removes tashkeel/tatweel and punctuation, unifies alef/ya/ta-marbuta, and collapses whitespace. It is
    deliberately lossy: the router compares shapes of words, not exact spellings.
    """
    s = unicodedata.normalize("NFKC", str(text or ""))
    s = _TASHKEEL.sub("", s)
    s = _NON_WORD.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    # Word folds run before the letter folding below, because half the table is spelled with أ/ة/ى and those
    # letters are gone by then.
    for a, b in _FOLD:
        s = re.sub(rf"(?<!\w){re.escape(a)}(?!\w)", b, s)
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ٱ", "ا")
    s = s.replace("ى", "ي").replace("ئ", "ي").replace("ؤ", "و").replace("ة", "ه")
    return re.sub(r"\s+", " ", s).strip()


def tokens(text: str) -> set[str]:
    return set(normalize_ar(text).split())


# ---------------------------------------------------------------- intents

#: Closed set. Adding an intent means adding its answer below and a test in tests/test_voice.py.
INTENTS = (
    "NEXT_DOSE", "TODAY_DOSES", "LAST_READING", "HELP", "WHO", "GREETING", "THANKS",
    "REPEAT", "STOP", "MEDICAL_QUESTION", "URGENT", "UNKNOWN",
)

# A sentence asking the app to decide something clinical goes to the doctor line. Matched on whole words,
# because "اخد" inside "اخدت" is a question about what she already took, not a request for advice.
_MEDICAL_WORDS = (
    "اخد", "اخدها", "اخده", "اخدهم", "ازود", "ازيد", "اقلل", "اوقف", "اوقفها", "اغير", "ابطل", "ابطله",
    "ينفع", "ينفعني", "علاج", "تشخيص", "مرض", "وجع", "الم", "دوخه", "دوار", "صداع", "ترجيع", "اسهال",
    "حراره", "سخونيه", "انزل", "اطلع", "تعبان", "تعبانه", "حاسس", "حاسه",
)
_MEDICAL_PHRASES = ("كام حبه", "كام قرص", "كام مره", "ازاي اخد", "اعمل ايه", "اخد ايه", "اخدها ازاي", "ينفع اخد")
_URGENT = ("وقعت", "مش قادره اقف", "مش قادر اقف", "مش قادره اتكلم", "مش قادر اتكلم", "وجع في صدري",
           "مش شايفه", "اغمى عليا", "مش قادره اتنفس", "مش قادر اتنفس")
_DOSE_WORDS = ("دوا", "ادويه", "جرعه", "حبه", "قرص", "كبسوله", "فيتامين", "انسولين")
_WHEN_WORDS = ("امتي", "وقت", "ميعاد", "الميعاد", "بعدين", "جاي", "لسه")
_TAKEN_WORDS = ("خدت", "اخدت", "خدتها", "خلصت", "كملت")
_READING_WORDS = ("قياس", "قرايه", "ضغط", "سكر", "نبض", "قست")
_LAST_WORDS = ("اخر", "اخيره", "اخرها", "الاخير")


def _tokens_with_stems(normalized: str) -> set[str]:
    """Tokens plus the form without the definite article: "الدوا" has to match the rule for "دوا"."""
    out = set(normalized.split())
    out |= {t[2:] for t in out if t.startswith("ال") and len(t) > 4}          # الدوا -> دوا
    out |= {t[3:] for t in out if t.startswith("لل") and len(t) > 5}          # للضغط -> ضغط
    return out


def classify_intent(text: str) -> tuple[str, float]:
    """(intent, rule confidence). Pure function of the text: same sentence, same answer, every time."""
    n = normalize_ar(text)
    if not n:
        return "UNKNOWN", 0.0
    toks = _tokens_with_stems(n)
    has = lambda *ws: any(w in toks for w in ws)  # noqa: E731

    # Safety first: an urgent-sounding sentence is never answered with a dose time.
    if any(p in n for p in _URGENT):
        return "URGENT", 0.9
    # "الدوا الجاي امتي" is a time question even though it names a dose; "ينفع اخد دوا تاني" is not.
    asks_when = has(*_WHEN_WORDS) and has(*_DOSE_WORDS)
    if not asks_when and (has(*_MEDICAL_WORDS) or any(p in n for p in _MEDICAL_PHRASES)):
        return "MEDICAL_QUESTION", 0.85
    if has("خلاص", "بس", "كفايه", "اسكتي", "بطلتي"):
        return "STOP", 0.8
    if has("تاني", "كرري", "كرر"):
        return "REPEAT", 0.75
    if has("شكرا", "متشكره", "تسلمي") or "ربنا يخليكي" in n:
        return "THANKS", 0.8
    if has("صباح", "مساء", "ازيك", "عامله", "اهلا", "هاي", "السلام"):
        return "GREETING", 0.8
    if has("مين", "اسمك") or (has("انت") and not has("بتعرفي", "بتقدري", "بتعملي")):
        return "WHO", 0.7
    if has("ساعديني", "مساعده", "بتعرفي", "بتقدري", "بتعملي", "help"):
        return "HELP", 0.6
    if has(*_READING_WORDS) and (has(*_LAST_WORDS) or has("كام", "قد", "رقم")):
        return "LAST_READING", 0.85
    if asks_when:
        return "NEXT_DOSE", 0.85
    if has(*_TAKEN_WORDS) and has("ايه", "كام", "النهارده", "اليوم", "فاضل", "باقي"):
        return "TODAY_DOSES", 0.8
    if has(*_DOSE_WORDS) and (has(*_TAKEN_WORDS) or has("النهارده", "اليوم", "كام", "فاضل", "باقي")):
        return "TODAY_DOSES", 0.8
    if has(*_DOSE_WORDS) and has("ايه", "ايه ده", "فاضل"):
        return "TODAY_DOSES", 0.6
    if has(*_READING_WORDS):
        return "LAST_READING", 0.6
    return "UNKNOWN", 0.2


# ---------------------------------------------------------------- the context we are allowed to speak

#: The words the family offers for the caregiver (web/src/i18n.js `cgWho`), mapped to the possessive the replies use.
#: Anything else is not accepted: a query parameter must never become an arbitrary sentence inside the answer.
_CAREGIVER_WORDS = {"بنتي": "بنتك", "بنتى": "بنتك", "ابني": "ابنك", "ابنى": "ابنك", "حبيبتي": "بنتك", "بنتك": "بنتك"}


def caregiver_word(raw: str | None) -> str:
    return _CAREGIVER_WORDS.get(str(raw or "").strip(), "بنتك")


@dataclass(frozen=True)
class DoseLine:
    time: str          # "08:00" local
    name: str
    status: str        # PENDING | TAKEN | SKIPPED | MISSED


@dataclass(frozen=True)
class VoiceContext:
    caregiver: str = "بنتك"                  # the word the family chose in Settings
    doses: tuple[DoseLine, ...] = field(default_factory=tuple)
    last_reading: str | None = None          # already-rendered Arabic, e.g. "الضغط 130 على 80، الساعة ٩ الصبح"
    name: str = ""                            # what to call her


def _part_ar(hhmm: str) -> str:
    """"08:00" -> "الساعة 8 الصبح" in the register the rest of the app uses."""
    try:
        h, m = (int(x) for x in hhmm.split(":")[:2])
    except (ValueError, AttributeError):
        return str(hhmm)
    part = "الصبح" if 5 <= h < 12 else "الظهر" if 12 <= h < 17 else "بالليل" if 17 <= h < 22 else "بالليل"
    if h == 0:
        hh, part = 12, "بالليل"
    elif h > 12:
        hh = h - 12
    else:
        hh = h
    return f"الساعة {hh}{f' و{m}' if m else ''} {part}"


# ---------------------------------------------------------------- answers: fixed strings, filled from the log

def _dose_summary(ctx: VoiceContext) -> str:
    if not ctx.doses:
        return f"ما فيش مواعيد دوا متسجلة النهارده. {ctx.caregiver} تقدر تضيفها من التطبيق."
    taken = sum(1 for d in ctx.doses if d.status == "TAKEN")
    pending = [d for d in ctx.doses if d.status == "PENDING"]
    total = len(ctx.doses)
    if taken == total:
        return "ما شاء الله، خدتي كل أدوية النهارده. برافو عليكي."
    head = f"خدتي {taken} من {total} النهارده."
    if not pending:
        return head
    lines = "، ".join(f"{_part_ar(d.time)} {d.name}" for d in pending[:2])
    return f"{head} فاضل {lines}."


def _next_dose(ctx: VoiceContext) -> str:
    pending = [d for d in ctx.doses if d.status == "PENDING"]
    if not ctx.doses:
        return _dose_summary(ctx)
    if not pending:
        return "ما فيش دوا جاي النهارده، كله اتسجل. ربنا يخليكي."
    d = pending[0]
    return f"الدوا الجاي {_part_ar(d.time)}: {d.name}. لسه ما خدتيهوش."


_TEMPLATES = {
    "HELP": "تقدري تسأليني: الدوا الجاي امتي؟ دوا النهارده فاضل ايه؟ آخر قياس كام؟",
    "WHO": "أنا المساعد بتاع رعاية ماما. بعرف أقولك مواعيد الدوا وآخر القياس. أنا مش دكتور ومش بدّي نصايح طبية.",
    "GREETING": "أهلاً بيكي. أنا هنا لو حبتي تعرفي مواعيد الدوا ولا آخر قياس.",
    "THANKS": "العفو يا حبيبتي. أنا موجودة.",
    "STOP": "تمام. أنا هنا لو حبتي حاجة.",
    "REPEAT": "أنا سامعاكي. تحبي تسألي تاني؟",
    "UNKNOWN": "مش فاهمة قوي. جرّبي تقولي: الدوا الجاي امتي؟ ولا آخر قياس كام؟",
    "LOW_CONFIDENCE": "مش سامعتك كويس. جرّبي تاني، وقرّبي التليفون من بقك شوية.",
    "URGENT": "لو حاسة إنك تعبانة دلوقتي، كلمي {caregiver} بالزرار الأحمر، أو كلمي الدكتور. أنا مش دكتور.",
    "MEDICAL_QUESTION": "أنا مبعرفش أقولك تاخدي إيه ولا قد إيه. اسألي الدكتور أو الصيدلي. ولو حاسة إنك تعبانة كلمي {caregiver}.",
    "LAST_READING": "آخر قياس مسجل: {last_reading}.",
    "NO_READING": "ما فيش قياس متسجل لسه. لو قستي، سجّليه من زرار «تسجيل قياس».",
}

#: Words that must never appear in an answer this module can produce. Enforced by a test, not by hope.
FORBIDDEN_IN_ANSWERS = (
    "قرص", "اقراص", "حبه", "حبوب", "كبسوله", "ملليجرام", "mg", "وحده", "زود", "قلل", "اوقف الدوا",
    "بلاش الدوا", "الجرعه", "جرعه", "مقدار", "نص حبه", "مرتين", "تلات مرات",
)


def answer(intent: str, ctx: VoiceContext, *, repeat: str | None = None) -> str:
    """The one place a sentence is chosen. Fixed text, values only from what is logged."""
    if intent == "NEXT_DOSE":
        return _next_dose(ctx)
    if intent == "TODAY_DOSES":
        return _dose_summary(ctx)
    if intent == "LAST_READING":
        return _TEMPLATES["LAST_READING"].format(last_reading=ctx.last_reading) if ctx.last_reading else _TEMPLATES["NO_READING"]
    if intent == "REPEAT":
        return repeat or _TEMPLATES["REPEAT"]
    tpl = _TEMPLATES.get(intent, _TEMPLATES["UNKNOWN"])
    return tpl.format(caregiver=ctx.caregiver, last_reading=ctx.last_reading or "")


def is_safe_answer(text: str) -> bool:
    """True when the sentence says nothing about what to take or how much. The safety net under `answer`."""
    n = normalize_ar(text)
    return not any(f in n for f in (normalize_ar(x) for x in FORBIDDEN_IN_ANSWERS))


def ask(text: str, ctx: VoiceContext, *, asr_confidence: float = 1.0, min_confidence: float = MIN_CONFIDENCE,
        repeat: str | None = None) -> dict:
    """The whole turn, pure: (heard text, context) -> {intent, reply, confident}.

    Two independent confidence gates: the recogniser's, and the router's. Either one low and she gets the warm
    "I did not hear you" line instead of an answer that might be about the wrong thing.
    """
    heard = (text or "").strip()[:MAX_TEXT]
    if asr_confidence < min_confidence:
        return {"intent": "UNKNOWN", "reply": _TEMPLATES["LOW_CONFIDENCE"], "confident": False}
    intent, rule_conf = classify_intent(heard)
    if intent == "UNKNOWN" or rule_conf < 0.5:
        return {"intent": "UNKNOWN", "reply": _TEMPLATES["UNKNOWN"], "confident": False}
    reply = answer(intent, ctx, repeat=repeat)
    return {"intent": intent, "reply": reply, "confident": True}


# ---------------------------------------------------------------- reading the log (read-only)

_STATUSES = ("TAKEN", "SKIPPED", "MISSED")


def build_context(conn: sqlite3.Connection, now: datetime | None = None, *, caregiver: str = "بنتك",
                  tz: str = "Africa/Cairo") -> VoiceContext:
    """Today's slots and the newest reading, read from the same tables the screens use. Never writes."""
    now = now or datetime.now(timezone.utc)
    local = now.astimezone(ZoneInfo(tz))
    dow = str(local.isoweekday())
    start_local = local.replace(hour=0, minute=0, second=0, microsecond=0)
    day_start = start_local.astimezone(timezone.utc).isoformat(timespec="seconds")
    day_end = start_local.replace(hour=23, minute=59, second=59).astimezone(timezone.utc).isoformat(timespec="seconds")

    rows = conn.execute(
        "SELECT s.scheduled_time_local t, COALESCE(m.name_ar, m.name_en) n, s.schedule_id sid, s.medication_id mid, "
        "m.approval_status ap, m.is_active act, s.days_of_week dw FROM medication_schedules s "
        "JOIN medications m ON m.medication_id=s.medication_id WHERE s.is_enabled=1 ORDER BY s.scheduled_time_local"
    ).fetchall()
    logs = conn.execute(
        "SELECT schedule_id, status FROM dose_logs WHERE scheduled_datetime_utc>=? AND scheduled_datetime_utc<=? "
        "AND status IN ('TAKEN','SKIPPED','MISSED')", (day_start, day_end)).fetchall()
    taken = {r["schedule_id"]: r["status"] for r in logs}

    doses = []
    for r in rows:
        if not r["act"] or r["ap"] == "REJECTED":
            continue
        if dow not in str(r["dw"] or "1,2,3,4,5,6,7").split(","):
            continue
        doses.append(DoseLine(time=str(r["t"]), name=str(r["n"] or ""), status=taken.get(r["sid"], "PENDING")))

    reading = conn.execute(
        "SELECT metric_type, primary_value, secondary_value, unit, meal_context, measured_at_utc "
        "FROM health_measurements ORDER BY measured_at_utc DESC LIMIT 1").fetchone()
    return VoiceContext(caregiver=caregiver, doses=tuple(doses), last_reading=render_reading(reading, tz=tz))


def render_reading(row, *, tz: str = "Africa/Cairo") -> str | None:
    """One logged reading as a sentence: the numbers, the unit and the time. No interpretation, no severity word."""
    if not row:
        return None
    try:
        when = datetime.fromisoformat(str(row["measured_at_utc"]).replace("Z", "+00:00")).astimezone(ZoneInfo(tz))
    except (ValueError, TypeError):
        when = None
    stamp = _part_ar(f"{when.hour:02d}:{when.minute:02d}") if when else ""
    if row["metric_type"] == "BLOOD_PRESSURE":
        num = f"{row['primary_value']} على {row['secondary_value']}"
        return f"الضغط {num}{f'، {stamp}' if stamp else ''}"
    if row["metric_type"] == "BLOOD_GLUCOSE":
        ctx = {"FASTING": " صايم", "AFTER_MEAL_2H": " بعد الأكل بساعتين"}.get(str(row["meal_context"]), "")
        return f"السكر {row['primary_value']}{ctx}{f'، {stamp}' if stamp else ''}"
    return None
