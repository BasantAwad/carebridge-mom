#!/usr/bin/env bash
# Fresh backend + static server + seeded data for tools/e2e_smoke.py. Run from repo root. Stops previous instances of these two servers only.
set -e
pkill -f "uvicorn app.main:app_factory" || true; pkill -f "http.server 5173" || true; sleep 1
rm -f /tmp/e2e.db*
cp shared/thresholds.default.json web/; cp shared/drug_catalog.seed.json web/drug_catalog.json
(cd backend && CBM_DB_PATH=/tmp/e2e.db CBM_PATIENT_TOKEN=ptok CBM_CAREGIVER_TOKEN=ctok CBM_CORS_ORIGINS=http://localhost:5173 CBM_SCHEDULER=off \
  nohup python3 -m uvicorn app.main:app_factory --factory --port 8000 >/tmp/api.log 2>&1 &)
(cd web && nohup python3 -m http.server 5173 >/tmp/web.log 2>&1 &)
sleep 3
H='Authorization: Bearer ctok'
curl -sf -XPOST localhost:8000/v1/sync/events -H "$H" -H 'Content-Type: application/json' -d '{"events":[{"event_id":"evt-med-0001","entity":"medication","payload":{"id":"med1","medication_id":"med1","name_en":"Test","name_ar":"دوا تجريبي","strength":"5mg","instructions_ar":"بعد الأكل","current_stock":30,"is_active":1}},{"event_id":"evt-sch-0001","entity":"schedule","payload":{"id":"sch1","medication_id":"med1","scheduled_time_local":"08:00"}}]}' >/dev/null
curl -sf -XPOST "localhost:8000/v1/medications/med1/review?decision=APPROVED" -H "$H" >/dev/null
echo "e2e fixtures ready"
