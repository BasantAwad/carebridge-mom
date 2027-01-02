# Build from repo root: docker build -f backend/Dockerfile .   (docker-compose does this)
FROM python:3.12-slim
WORKDIR /srv
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# The voice assistant is an optional extra (ADR-014): build with --build-arg CBM_VOICE_DEPS=1 to include it.
# libgomp1 is CTranslate2's OpenMP runtime; without it the ASR import fails at runtime, not at build time.
ARG CBM_VOICE_DEPS=0
COPY backend/requirements-voice.txt .
RUN if [ "$CBM_VOICE_DEPS" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* && \
      pip install --no-cache-dir -r requirements-voice.txt; \
    fi
COPY backend/app ./app
COPY shared ./shared
ENV CBM_SHARED_DIR=/srv/shared
RUN useradd -m cbm && mkdir -p /data && chown cbm /data
USER cbm
EXPOSE 8000
CMD ["uvicorn", "app.main:app_factory", "--factory", "--host", "0.0.0.0", "--port", "8000"]
