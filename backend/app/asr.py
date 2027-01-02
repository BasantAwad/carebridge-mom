"""Speech to text, on the owner's own server, CPU only.

Why the server and not the phone: ADR-012/ADR-014. The platform's recogniser is Apple's (Siri/Dictation), it decides
whether a sentence is transcribed on-device or in Apple's cloud, and this app promises that health data stays on the
family phones and the owner's server. So the phone records a short clip and this module turns it into text.

Engine: faster-whisper (MIT) on CTranslate2, int8, CPU. It is an **optional** dependency: when it is not installed,
`status()` says so and the app tells her the assistant is not switched on instead of asking for the microphone and
then failing (OPEN_QUESTIONS.md: "the microphone must never be requested by a page that cannot use it").

Voice activity detection comes with it: faster-whisper's `vad_filter` runs Silero VAD (MIT) over the clip before
decoding, so silence and room noise never reach the model and a clip that is only noise comes back empty instead of
as invented words.
"""
from __future__ import annotations

import math
import os
import tempfile
from dataclasses import dataclass

#: A spoken sentence, not a recording. The app stops at 8 s; this is the server's own ceiling.
MAX_AUDIO_BYTES = 3_000_000

#: Biases the decoder towards how this family actually speaks. Whisper takes the prompt as text, so this is a hint,
#: not a rule; the intent router is what decides what was meant.
EGYPTIAN_HINT = "كلام قصير بالعامية المصرية بين أم وابنتها عن مواعيد الدوا والقياسات."

_SUFFIX = {"audio/mp4": ".m4a", "audio/m4a": ".m4a", "audio/x-m4a": ".m4a", "audio/webm": ".webm",
           "audio/ogg": ".ogg", "audio/wav": ".wav", "audio/wave": ".wav", "audio/mpeg": ".mp3"}


class AsrUnavailable(RuntimeError):
    """No engine, no model, or the model could not be loaded. Never a reason to guess a transcript."""


class AudioRejected(ValueError):
    """The clip itself is unusable (too long, empty, undecodable)."""


@dataclass(frozen=True)
class Transcript:
    text: str
    confidence: float      # 0..1, from the decoder's own log-probabilities
    seconds: float         # length of the audio that was actually decoded
    engine: str


def suffix_for(content_type: str) -> str:
    return _SUFFIX.get((content_type or "").split(";")[0].strip().lower(), ".bin")


class WhisperEngine:
    """Lazy faster-whisper wrapper. One model per (name, compute type) per process, loaded on first use."""

    name = "faster-whisper"

    def __init__(self, model: str = "small", compute_type: str = "int8", language: str = "ar", download_root: str = ""):
        self.model_name, self.compute_type, self.language, self.download_root = model, compute_type, language, download_root
        self._model = None

    # -- availability -------------------------------------------------------------------------------------
    def importable(self) -> tuple[bool, str]:
        try:
            import faster_whisper  # noqa: F401
        except Exception as exc:  # ImportError, or a broken install (missing libsndfile etc.)
            return False, f"faster-whisper not installed ({type(exc).__name__})"
        return True, "ok"

    def load(self):
        if self._model is not None:
            return self._model
        ok, why = self.importable()
        if not ok:
            raise AsrUnavailable(why)
        try:
            from faster_whisper import WhisperModel
            kw = {"device": "cpu", "compute_type": self.compute_type}
            if self.download_root:
                kw["download_root"] = self.download_root
            self._model = WhisperModel(self.model_name, **kw)
        except Exception as exc:  # no network on first run, no disk, unsupported compute type
            raise AsrUnavailable(f"model {self.model_name!r} could not be loaded ({type(exc).__name__})") from exc
        return self._model

    # -- transcription ------------------------------------------------------------------------------------
    def transcribe(self, path: str, *, max_seconds: float) -> Transcript:
        model = self.load()
        try:
            segments, info = model.transcribe(
                path,
                language=self.language,
                beam_size=1,                     # a question, not a document: latency beats a marginal word
                best_of=1,
                temperature=0.0,
                condition_on_previous_text=False,
                vad_filter=True,                 # Silero VAD: silence never reaches the decoder
                vad_parameters={"min_silence_duration_ms": 400, "speech_pad_ms": 200},
                initial_prompt=EGYPTIAN_HINT,
            )
            duration = float(getattr(info, "duration", 0.0) or 0.0)
            if duration > max_seconds:
                raise AudioRejected("too_long")
            parts, weighted, total = [], 0.0, 0.0
            for seg in segments:                 # a generator: this is where the work happens
                parts.append(seg.text)
                w = max(0.0, float(seg.end) - float(seg.start))
                weighted += math.exp(float(seg.avg_logprob)) * w
                total += w
        except AudioRejected:
            raise
        except Exception as exc:                 # undecodable container, corrupt clip
            raise AudioRejected(f"undecodable ({type(exc).__name__})") from exc
        text = " ".join(" ".join(parts).split())
        confidence = (weighted / total) if total > 0 else 0.0
        return Transcript(text=text, confidence=round(min(max(confidence, 0.0), 1.0), 3),
                          seconds=round(duration, 2), engine=f"{self.name}:{self.model_name}:{self.compute_type}")


def make_engine(settings) -> WhisperEngine:
    return WhisperEngine(model=settings.asr_model, compute_type=settings.asr_compute_type,
                         download_root=settings.asr_download_root)


def status(settings, engine=None) -> dict:
    """What the app asks before it ever requests the microphone. Cheap: never loads the model."""
    engine = engine or make_engine(settings)
    ok, why = engine.importable()
    enabled = bool(settings.voice_enabled)
    return {
        "enabled": enabled,
        "available": bool(enabled and ok),
        "engine": engine.name,
        "model": getattr(engine, "model_name", settings.asr_model),
        "compute_type": getattr(engine, "compute_type", settings.asr_compute_type),
        "max_seconds": settings.voice_max_seconds,
        "reason": "ok" if ok else why,
    }


def transcribe_bytes(settings, engine, data: bytes, content_type: str) -> Transcript:
    """Decode a clip in a temporary file that is removed whatever happens. The audio is never stored or logged."""
    if not data:
        raise AudioRejected("empty")
    if len(data) > MAX_AUDIO_BYTES:
        raise AudioRejected("too_large")
    fd, path = tempfile.mkstemp(prefix="cbm-voice-", suffix=suffix_for(content_type))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        return engine.transcribe(path, max_seconds=settings.voice_max_seconds)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
