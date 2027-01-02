from __future__ import annotations

import asyncio
from pathlib import Path
import hmac
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from collections import defaultdict, deque
from time import monotonic

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .config import Settings, get_settings
from .drugsearch import DrugIndex, Unavailable
from .db import connect
from .scheduler import run_forever
from . import push as webpush_mod
from . import asr as asr_mod
from . import chat as chat_mod
from . import voice as voice_mod
from . import websearch as websearch_mod
from .services import apply_event, utcnow
from .summary import build_summary
from .thresholds import load_thresholds


class Event(BaseModel):
    event_id: str = Field(min_length=8, max_length=64)
    entity: Literal["health_measurement", "dose_log", "medication", "schedule", "sos", "greeting_pref"]
    op: Literal["UPSERT"] = "UPSERT"
    payload: dict[str, Any]


class Sub(BaseModel):
    endpoint: str = Field(max_length=2048)
    p256dh: str = Field(max_length=256)
    auth: str = Field(max_length=256)


class SyncRequest(BaseModel):
    events: list[Event] = Field(max_length=200)


class ChatRequest(BaseModel):
    """One typed question. Module level on purpose: a model declared inside create_app turns the body into a query
    parameter (see AI_PROGRESS.md §4)."""
    text: str = Field(min_length=1, max_length=300)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    conn = connect(settings.db_path)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        load_thresholds()  # fail fast on a malformed/nonsensical thresholds file
        if not settings.patient_token or not settings.caregiver_token:
            raise RuntimeError("CBM_PATIENT_TOKEN and CBM_CAREGIVER_TOKEN must be set (see .env.example)")
        task = asyncio.create_task(run_forever(conn, settings)) if settings.scheduler_enabled else None
        yield
        if task:
            task.cancel()

    app = FastAPI(title="CareBridge Mom API", version="0.1.0", lifespan=lifespan)
    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                           allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])

    hits: dict[str, deque] = defaultdict(deque)   # per-client request times
    fails: dict[str, deque] = defaultdict(deque)  # per-client failed-auth times
    app_state_limits = {"hits": hits, "fails": fails}

    def _over(q: deque, limit: int, window: float) -> bool:
        now = monotonic()
        while q and now - q[0] > window:
            q.popleft()
        return len(q) >= limit

    def auth(request: Request, authorization: str = Header(default="")) -> str:
        fwd = request.headers.get("x-forwarded-for", "")
        client = fwd.split(",")[0].strip() or (request.client.host if request.client else "?")
        if _over(fails[client], settings.rate_limit_failures, 300) or _over(hits[client], settings.rate_limit_per_minute, 60):
            raise HTTPException(status_code=429, detail="too many requests")
        hits[client].append(monotonic())
        token = authorization.removeprefix("Bearer ").strip()
        if settings.patient_token and hmac.compare_digest(token, settings.patient_token):
            conn.execute("INSERT INTO device_state(role,last_seen_utc,stale_alerted) VALUES ('PATIENT',?,0) "
                         "ON CONFLICT(role) DO UPDATE SET last_seen_utc=excluded.last_seen_utc, stale_alerted=0", (utcnow(),))
            conn.commit()
            return "PATIENT"
        if settings.caregiver_token and hmac.compare_digest(token, settings.caregiver_token):
            return "CAREGIVER"
        fails[client].append(monotonic())
        raise HTTPException(status_code=401, detail="unauthorized")

    def caregiver_only(role: str = Depends(auth)) -> str:
        if role != "CAREGIVER":
            raise HTTPException(status_code=403, detail="caregiver only")
        return role

    @app.get("/healthz")
    def healthz():
        return {"ok": True}

    @app.get("/v1/me")
    def me(role: str = Depends(auth)):
        return {"role": role, "push_configured": webpush_mod.configured(settings),
                "clinician_signoff": load_thresholds().get("clinician_signoff", False)}

    @app.get("/v1/push/public-key")
    def vapid_key(_: str = Depends(auth)):
        if not webpush_mod.configured(settings):
            raise HTTPException(503, "web push not configured")
        return {"public_key": settings.vapid_public_key}

    @app.post("/v1/push/subscribe")
    def subscribe(s: Sub, role: str = Depends(auth)):
        if role != "PATIENT":
            raise HTTPException(403, "patient device only")
        conn.execute("INSERT INTO push_subscriptions(endpoint,p256dh,auth,created_at) VALUES (?,?,?,?) "
                     "ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth",
                     (s.endpoint, s.p256dh, s.auth, utcnow()))
        conn.commit()
        return {"ok": True}

    @app.get("/v1/summary")
    def summary(days: int = 30, _: str = Depends(caregiver_only)):
        return build_summary(conn, max(1, min(days, 365)))

    if settings.drug_db_cache:
        drug_cache = settings.drug_db_cache
    elif settings.db_path == ":memory:":
        drug_cache = "/tmp/cbm-drugs.csv"
    else:
        drug_cache = str(Path(settings.db_path).parent / "drugs.csv")
    drugs = DrugIndex(settings.drug_db_url, drug_cache, settings.drug_db_max_age_days)
    app.state.drugs = drugs  # tests inject a fake fetcher here

    def _drug_call(fn, *a):
        try:
            return {"results": fn(*a), "source": "karem505/egyptian-drug-database (CC0, unverified provenance)"}
        except Unavailable:
            raise HTTPException(503, "drug_lookup_unavailable")

    @app.get("/v1/drugs/search")
    def drug_search(q: str, limit: int = 8, _: str = Depends(auth)):
        return _drug_call(lambda: app.state.drugs.search(q, limit))

    @app.get("/v1/drugs/alternatives")
    def drug_alternatives(scientific_name: str, exclude: str = "", limit: int = 12, _: str = Depends(auth)):
        return _drug_call(lambda: app.state.drugs.alternatives(scientific_name, exclude, limit))

    # ---- the voice assistant (ADR-014). Audio in, text and a template answer out; nothing is stored. ----
    app.state.asr = asr_mod.make_engine(settings)   # tests inject a fake engine here
    app.state.search = websearch_mod.make_client(settings)   # tests inject a fake search client here

    @app.get("/v1/voice/status")
    def voice_status(_: str = Depends(auth)):
        """Asked before the microphone is ever requested, so a phone that cannot use it never prompts for it."""
        return asr_mod.status(settings, app.state.asr)

    @app.post("/v1/voice/ask")
    async def voice_ask(request: Request, role: str = Depends(auth), cg: str = ""):
        """One turn: a short clip (raw audio body) or typed text (JSON), answered from the log.

        The clip is decoded in a temporary file that is deleted in the same call. Nothing here writes to the
        database and no transcript is logged: the assistant reads back, it never records.
        """
        if not settings.voice_enabled:
            raise HTTPException(503, "voice_unavailable")
        caregiver = voice_mod.caregiver_word(cg)
        ctype = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
        if ctype == "application/json":
            body = await request.json()
            text = str((body or {}).get("text") or "")
            heard, confidence, seconds, engine = text, 1.0, 0.0, "typed"
        else:
            data = await request.body()
            try:
                tr = asr_mod.transcribe_bytes(settings, app.state.asr, data, ctype)
            except asr_mod.AsrUnavailable:
                raise HTTPException(503, "voice_unavailable")
            except asr_mod.AudioRejected as exc:
                raise HTTPException(422, f"audio_rejected:{exc}")
            heard, confidence, seconds, engine = tr.text, tr.confidence, tr.seconds, tr.engine
        if (request.query_params.get("mode") or "") == "transcribe":
            # The chat only wants the words: it decides what to do with them itself (ADR-016).
            return {"ok": True, "heard": heard, "confidence": confidence, "seconds": seconds, "engine": engine}
        ctx = voice_mod.build_context(conn, now=datetime.now(timezone.utc), caregiver=caregiver,
                                      tz=settings.timezone)
        out = voice_mod.ask(heard, ctx, asr_confidence=confidence, min_confidence=settings.voice_min_confidence)
        return {"ok": True, "heard": heard, "intent": out["intent"], "reply": out["reply"],
                "confident": out["confident"], "confidence": confidence, "seconds": seconds, "engine": engine}

    # ---- the chat (ADR-016). Typed question in; an answer from the log, a search with its links, or a refusal. ----
    @app.get("/v1/assistant/status")
    def assistant_status(_: str = Depends(auth)):
        """Asked before the chat opens, so the screen can say plainly whether search works instead of failing on the
        first general question."""
        client = app.state.search
        return {"ok": True, "search_configured": client.configured(), "search_available": client.health(),
                "voice": settings.voice_enabled}

    @app.post("/v1/assistant/chat")
    def assistant_chat(body: ChatRequest, _: str = Depends(auth), cg: str = ""):
        """One turn. Synchronous on purpose: the search is a blocking HTTP call, and this way it runs in FastAPI's
        threadpool instead of stalling the event loop the scheduler and the alarm depend on."""
        ctx = voice_mod.build_context(conn, now=datetime.now(timezone.utc),
                                      caregiver=voice_mod.caregiver_word(cg), tz=settings.timezone)
        # Her medication names are one more thing a query must never carry (chat.refusal checks them).
        meds = tuple(str(r["n"] or "") for r in conn.execute(
            "SELECT COALESCE(name_ar,name_en) n FROM medications WHERE is_active=1").fetchall())
        out = chat_mod.turn(body.text, ctx, search=app.state.search, med_names=meds,
                            search_available=app.state.search.health())
        return {"ok": True, "heard": body.text.strip()[:chat_mod.MAX_QUESTION], **out}

    @app.get("/v1/thresholds")
    def thresholds(_: str = Depends(auth)):
        return load_thresholds()

    @app.post("/v1/sync/events")
    def sync(req: SyncRequest, role: str = Depends(auth)):
        results = {}
        for ev in req.events:
            try:
                results[ev.event_id] = apply_event(conn, settings, role, ev.model_dump())
            except KeyError as e:
                results[ev.event_id] = f"rejected:missing_field:{e.args[0]}"
        return {"results": results, "server_time_utc": utcnow()}

    @app.get("/v1/medications")
    def medications(_: str = Depends(auth)):
        rows = conn.execute("SELECT * FROM medications ORDER BY name_en").fetchall()
        return [dict(r) for r in rows]

    @app.get("/v1/schedules")
    def schedules(_: str = Depends(auth)):
        return [dict(r) for r in conn.execute("SELECT * FROM medication_schedules ORDER BY scheduled_time_local")]

    @app.post("/v1/medications/{medication_id}/review")
    def review(medication_id: str, decision: Literal["APPROVED", "REJECTED"], _: str = Depends(caregiver_only)):
        cur = conn.execute("UPDATE medications SET approval_status=?, updated_at=? WHERE medication_id=?",
                           (decision, utcnow(), medication_id))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "not found")
        return {"ok": True}

    @app.get("/v1/dose-logs")
    def dose_logs(since_utc: str = "1970-01-01T00:00:00+00:00", _: str = Depends(auth)):
        rows = conn.execute("SELECT * FROM dose_logs WHERE created_at>=? ORDER BY created_at", (since_utc,)).fetchall()
        return [dict(r) for r in rows]

    @app.get("/v1/measurements")
    def measurements(days: int = 7, limit: int = 100, _: str = Depends(auth)):
        """Read back what was recorded. Without this, an alert can say "open the app to review the reading"
        and the app has nowhere to look."""
        days, limit = max(1, min(days, 365)), max(1, min(limit, 500))
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        rows = conn.execute(
            # measurement_id is returned so the phone can attach the photo it took of the meter to this row
            # (the photo itself stays on the phone: docs/DECISIONS.md ADR-011).
            "SELECT measurement_id,metric_type,primary_value,secondary_value,pulse_bpm,unit,meal_context,severity_level,"
            "capture_method,measured_at_utc FROM health_measurements WHERE measured_at_utc>=? "
            "ORDER BY measured_at_utc DESC LIMIT ?", (since, limit)).fetchall()
        return [dict(r) for r in rows]

    @app.get("/v1/alerts/unacknowledged")
    def unacked(_: str = Depends(caregiver_only)):
        rows = conn.execute("SELECT * FROM caregiver_alerts WHERE acknowledged_at_utc IS NULL "
                            "ORDER BY triggered_at_utc DESC LIMIT 100").fetchall()
        return [dict(r) for r in rows]

    @app.post("/v1/alerts/{alert_id}/ack")
    def ack(alert_id: str, _: str = Depends(caregiver_only)):
        cur = conn.execute("UPDATE caregiver_alerts SET acknowledged_at_utc=? WHERE alert_id=?", (utcnow(), alert_id))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "not found")
        return {"ok": True}

    app.state.conn = conn
    app.state.limits = app_state_limits
    return app


def app_factory() -> FastAPI:  # uvicorn --factory app.main:app_factory
    return create_app()
