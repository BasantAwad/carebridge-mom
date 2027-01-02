# Free deployment guide (no money, no app stores)

> Steps marked `TODO(verify)` depend on third-party free tiers/docs that change. Check the current official docs before relying on them.

## 1. Frontend (free): GitHub Pages
1. Repo → Settings → Pages → Source: **GitHub Actions**.
2. The emergency number (ADR-010). It is **not** in the repo. The normal way to set it: install the app on her phone,
   open الإعدادات, type it once in «رقم الطوارئ». It is kept on that phone and the red button dials it from then on.
   Optional: add a repository secret (Settings → Secrets and variables → Actions → New repository secret, name
   `CAREGIVER_PHONE`, value in international form `+20…`) and the deploy writes the number into the app instead, so it
   does not have to be typed. Without the secret the deploy still succeeds — the log shows a warning and the home
   screen warns until the number is set. Changing it later means re-running the deploy (Actions → Deploy PWA →
   Re-run).
3. Push to `main`; `.github/workflows/pages.yml` runs web tests, generates icons, deploys.
4. URL will be `https://basantawad.github.io/carebridge-mom/`.
The site contains **code only**. No patient data ever lives on GitHub. Running the app locally? Leave the secret
alone: the committed `web/config.json` is empty, the home screen will warn until a number is set in الإعدادات on that
device, and the warning is the point.

## 2. Backend (free): your own PC/laptop
```bash
cp .env.example .env        # fill tokens with: python3 -c "import secrets;print(secrets.token_urlsafe(32))"
docker compose up -d --build   # UNTESTED in scaffold — report problems in OPEN_QUESTIONS.md
```
No Docker? Run directly: `cd backend && pip install -r requirements.txt && CBM_PATIENT_TOKEN=... CBM_CAREGIVER_TOKEN=... uvicorn app.main:app_factory --factory --port 8000`.
Keep the machine always on and set to auto-start the service after power cuts.

### Enable the voice assistant (optional, ADR-014)
The assistant is off until the speech model is installed on the machine that runs the API; until then the app says so
and never asks for the microphone.
```bash
pip install -r backend/requirements-voice.txt      # faster-whisper (MIT) + CTranslate2 + av + Silero VAD
CBM_VOICE=1 CBM_ASR_MODEL=small CBM_ASR_COMPUTE=int8  # in .env, then restart
```
With Docker: `docker compose build --build-arg CBM_VOICE_DEPS=1 api && docker compose up -d api`.
The first request downloads the weights once (a few hundred MB for `small`) and caches them; after that it works with
no internet. `GET /v1/voice/status` tells you whether the server can hear. Time one 8 s clip on the host and drop to
`base` if it is slow. Nothing but the clip goes to the server, and it is deleted in the same request.

### Enable the chat's web search (optional, ADR-016)

The chat answers from her log with no help at all. Searching the web for a general question needs one more container,
SearXNG, which is already in `docker-compose.yml` and needs no account and no key:

1. In `.env`, set `SEARXNG_SECRET` to any long random string:
   `python3 -c "import secrets;print(secrets.token_urlsafe(32))"`.
2. `docker compose up -d searxng` (or `docker compose up -d` for everything). The API finds it at
   `http://searxng:8080`, which is the default for `CBM_SEARXNG_URL`.
3. Check it: `curl -s http://localhost:8088/healthz`, then
   `curl -s 'http://localhost:8088/search?q=cairo&format=json' | head -c 200`. The second one must print JSON. A 403
   means `searxng/settings.yml` lost `json` from `search.formats`.
4. Leave `CBM_SEARXNG_URL` empty to run with search off: the chat says search is unavailable, everything else works.

Cost: RAM and CPU on the machine that already runs the API (a few hundred MB), and one more process to keep alive.
Nothing per query.

### Enable reminders to mom (Web Push, free)
`python3 tools/gen_vapid.py` → paste the three `CBM_VAPID_*` lines into `.env`, restart. On mom's phone: Settings in the app → **تفعيل تذكيرات الدوا** (iPhone: only works from the Home-Screen app). Backups: `python3 tools/backup.py data/carebridge.sqlite3 backups/` nightly via cron.

## 3. Make the API reachable over HTTPS for free (pick one) — ADR-005
Because the PWA is HTTPS, the API must be HTTPS too.
- **Tailscale Funnel (recommended)** — verified 2026-12-20 against tailscale.com docs: Personal plan is free (non-commercial, up to 6 users); Funnel is available on all plans (currently beta), gives `https://<device>.<tailnet>.ts.net` with a real certificate, needs MagicDNS + HTTPS enabled in the admin console, ports 443/8443/10000 only, bandwidth limits apply (plenty for this app). Mom's phone needs **no** Tailscale app. Steps: install Tailscale on the server PC and sign in → enable MagicDNS and HTTPS certificates in the admin console → run `tailscale funnel --bg 8000` (check `tailscale funnel --help` for your version) → use the printed URL as the server URL in the app and as `CBM_CORS_ORIGINS`-compatible API origin. Funnel makes the API **public**: keep the long random tokens secret and see AI_PROGRESS.md step 14 (rate limiting).
- **Tailscale Serve (private alternative)** — same URL but only devices logged into your tailnet can reach it; needs the Tailscale app on both phones (more battery/VPN friction for mom).
- **Cloudflare Quick Tunnel** (`cloudflared tunnel --url http://localhost:8000`) — free, no account, but the URL changes on restart. Fine for testing only.
- **Cloudflare Named Tunnel** — stable URL but requires a domain you own (costs money) → not free.
Never open router ports and never expose port 8000 directly.

## 4. Install on the phones
**Mom's iPhone** (iOS ≥ 16.4 recommended): Safari → open the Pages URL → Share → *Add to Home Screen* → open from the new icon → Settings in the app → enter server URL + **patient** token + your phone number.
**Mom's Android**: Chrome → open URL → menu → *Install app* → same setup.
**Caregiver Samsung**: install the **ntfy** app (Google Play or F-Droid), subscribe to your private topic on your ntfy server; set the app to *Unrestricted* battery use and disable "Put unused apps to sleep"; allow the topic's channel to bypass Do Not Disturb. Open the PWA with the **caregiver** token.
**Caregiver iPhone** (if applicable): ntfy iOS app; iOS cannot bypass Silent/Focus for these pushes — keep volume on. `TODO(verify)` ntfy iOS + self-hosted `upstream-base-url` steps.

## 5. First-run checklist
- [ ] `https://<api>/healthz` returns `{"ok":true}` from the phone's mobile data
- [ ] Add a test medication + schedule as caregiver; log TAKEN on mom's phone; confirm a second TAKEN of the same slot is blocked
- [ ] Enter BP 185/110 → caregiver receives a CRITICAL push within seconds (then delete test data)
- [ ] Turn off Wi-Fi on mom's phone, log a dose, turn on → it syncs
- [ ] Skip a dose slot → caregiver gets MISSED after grace period
- [ ] Physician has reviewed `docs/SAFETY.md` thresholds (**required before real use**)

## Rotating the access tokens (do this if a phone is lost or a token was shared)
1. Generate two new random tokens: `python -c "import secrets;print(secrets.token_urlsafe(32))"` (run twice). Never reuse the old ones and never commit them.
2. Put them in the server's `.env` as `CBM_PATIENT_TOKEN` and `CBM_CAREGIVER_TOKEN`, then restart the API (`docker compose restart api`, or restart uvicorn).
3. The old tokens stop working immediately; each phone shows connection errors until updated.
4. On each phone: open the app → الإعدادات → paste the new token → حفظ. Local data on the phone is kept; the outbox then syncs.
5. If the phone itself is lost, also rotate the ntfy topic (`CBM_NTFY_TOPIC` and re-subscribe the caregiver phone) because the topic name acts as a shared secret on public ntfy servers.
