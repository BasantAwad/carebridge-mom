# Build from repo root: docker build -f backend/Dockerfile .   (docker-compose does this)
FROM python:3.12-slim
WORKDIR /srv
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY shared ./shared
ENV CBM_SHARED_DIR=/srv/shared
RUN useradd -m cbm && mkdir -p /data && chown cbm /data
USER cbm
EXPOSE 8000
CMD ["uvicorn", "app.main:app_factory", "--factory", "--host", "0.0.0.0", "--port", "8000"]
