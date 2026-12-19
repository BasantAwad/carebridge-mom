# Software Requirements & Architecture Document (SRAD)

**Project Name:** CareBridge Mom (`رعاية ماما`)

**Version:** 2.2 (Added Recommended Open-Source AI & Agent Stack Table)

**Target Deployment:** USB-Sideloaded Android Builds (Mother's Device + Caregiver's Samsung Device) + Self-Hosted / Free Open-Source Backend

**Primary Language & Locale:** Egyptian Arabic (`ar-EG`) UI & Voice, paired with English/Arabic Medical & Hardware Data

## 1. Executive Summary & Purpose

**CareBridge Mom** is an offline-first, elderly-friendly chronic disease management and caregiver alerting ecosystem. It is specifically tailored to manage complex multi-drug regimens (hypertension, diabetes, left ventricular hypertrophy, and anti-inflammatory/musculoskeletal therapies), over-the-counter (OTC) vitamins and supplements, and home medical hardware—specifically the **Omron M2 Basic (HEM-7120-E)** automatic blood pressure monitor and the **3G Blood Glucose Meter (Model: GLM-74)**.

### 1.1 Dual-Persona Design

1. **The Mother (Patient Mode):** Interacts with an ultra-accessible, high-contrast **Egyptian Arabic (`ar-EG`)** interface featuring large tactile buttons, visual pill/box cards, voice-activated Q&A (*"أنا خدت دوا الصبح ولا لسه؟"*), instant bilingual autocomplete for adding vitamins/OTC meds, and camera-first logging for prescriptions and device screens.

2. **The Caregiver (Child / Samsung Mode):** Uses a companion dashboard on a Samsung Galaxy device to configure schedules, approve newly added OTC supplements/vitamins, validate OCR extractions, receive immediate high-priority push alerts on skipped doses or dangerous readings, and monitor longitudinal health analytics.

## 2. Engineering Realities, Constraints & Architectural Solutions

Because this application is distributed via **USB sideloading (ADB / APK)** rather than commercial app stores and relies strictly on **free and open-source** infrastructure, several real-world technical constraints must be addressed in the design:

| Technical Constraint | Real-World Impact | Architectural Solution | 
| ----- | ----- | ----- | 
| **No Zero-Infrastructure Push Across Cellular/NAT** | USB sideloading installs binaries locally; phones behind carrier NAT cannot receive direct peer-to-peer push notifications without a broker. | **Hybrid Push + Polling:** Self-hosted open-source **`ntfy`** (or Firebase Cloud Messaging free tier) via a lightweight Python/FastAPI broker, backed by a 15-minute background sync poll on the caregiver's phone. | 
| **Samsung One UI Aggressive Battery Killing** | Samsung One UI suspends sideloaded apps, delaying or killing alarms and background alerts. | Explicitly request `SCHEDULE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, and `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, paired with an in-app One UI setup checklist. | 
| **On-Device RAM/Thermal Limits for AI Models** | Running Vision-Language Models (VLMs) and Egyptian Arabic ASR/TTS simultaneously on a mid-range phone causes crashes and battery drain. | **Split Execution:** Deterministic reminders, local SQLite storage, and threshold alerts run **100% on-device offline**. Heavy OCR/VLM and voice synthesis run on a self-hosted PC/server (or free Colab/Docker node) via an offline-resilient sync queue. | 
| **Handwritten Prescription & LCD Glare Errors** | Doctors' handwriting (e.g., crossed-out items like `Nexiresura 10 mg`) and LCD screen glare on meters can cause OCR misreads. | **Mandatory Human-in-the-Loop (HITL) Confirmation:** OCR outputs always present a cropped image next to editable big-font fields before committing to the active schedule or database. | 
| **OTC Vitamins Interacting with Prescription Meds** | Unsupervised supplements (e.g., Potassium, Vitamin K, NSAIDs, or high-dose Magnesium) can interact with ACE inhibitors (`Cosempril`), Aspirin (`Elacard`), or diabetes drugs. | **Local Drug Catalog + Caregiver Approval Gate:** Bundled Egyptian Drug & Vitamin SQLite FTS5 catalog for instant offline autocomplete, paired with interaction warnings and instant caregiver notification whenever she adds a non-prescribed item. | 

## 3. Complete Feature Specifications

### 3.1 Elderly-Friendly UI & Egyptian Arabic (`ar-EG`) Experience

* **Zero-Clutter Home Screen:** Maximum of 5 primary actions on the main screen:

  1. **مواعيد الدوا دلوقتي** (Current Medications Due — big green "Taken" / red "Skip" buttons with box/pill photos).

  2. **إضافة فيتامين أو دوا** (Add Vitamin or OTC Medicine — instant bilingual search-as-you-type or voice search).

  3. **تسجيل قياس (ضغط / سكر)** (Log BP or Sugar via camera or big keypad).

  4. **اسأل المساعد الصوتي** (Hold-to-speak Egyptian Arabic AI assistant).

  5. **طوارئ / اتصل بابني** (One-tap emergency call & urgent alert to caregiver).

* **Double-Dose Prevention Guardrail:** A dedicated voice command and button (*"أنا خدت الدوا ولا لسه؟"*) queries today's `dose_logs` and responds both verbally in Egyptian Arabic and visually with a green checkmark or warning banner.

* **Accessibility Standards:** Minimum touch target of $64\text{dp} \times 64\text{dp}$, minimum body font size of $20\text{sp}$ (headers $28\text{sp}+$), high-contrast color palette (WCAG AAA compliant), RTL layout enforcement, and audio confirmation chimes on every tap.

### 3.2 OTC Medicine & Vitamin Search, Autocomplete & Safety Guardrails

* **Hybrid Local + Online Drug & Supplement Knowledge Base:**

  * **Tier 1 (100% Offline Bundled SQLite FTS5 Catalog):** Ships inside the APK with a curated index of Egyptian market medications, common vitamins, and supplements (e.g., *Vitamin D3 / Vidrop / Ossofortin*, *Vitamin B12 / Neuroton / Milga*, *Omega-3*, *Magnesium*, *Calcium*, *Zinc*, *Panadol*, plus active prescription brands). Supports instant prefix and phonetic fuzzy matching as she types in **Arabic**, **English**, or **Arabizi** (e.g., typing `"فيتا"` or `"vit"` immediately suggests matching cards with box thumbnails and standard timing).

  * **Tier 2 (Online Open-Source / Web Fallback):** If an item is not found in the local catalog while online, the backend queries open drug registries (OpenFDA / RxNorm / Wikidata) and controlled web search (DuckDuckGo / SearXNG self-hosted) to fetch the product name, active ingredient, category, and thumbnail, caching it locally for future offline use.

* **Caregiver Review & Interaction Guardrail:**

  * **Source Tagging:** Every medication in the database is explicitly labeled as `PRESCRIPTION` (from Dr. Mohamed El-Maadawy) or `OTC_SELF_ADDED` (added by Mother).

  * **Interaction Check:** Before saving an OTC vitamin/drug, the engine checks its active ingredients against her active prescription list (e.g., flagging NSAIDs against `Elacard 100 mg` / `Cosempril 5/5`, or alerting on duplicate ingredients).

  * **Pending Caregiver Approval Alert:** When Mother adds a vitamin or OTC item, it immediately appears in her schedule with a badge (*"بانتظار مراجعة ابني"* — Pending Son's Review) and sends an informational push alert to your Samsung phone so you can verify dosage, timing, or disable it remotely.

### 3.3 Open-Source AI Agent (Voice, Photo & Clinical Guardrails)

* **Voice Pipeline (Egyptian Arabic):**

  * **Speech-to-Text (STT):** Open-source Whisper (`faster-whisper` medium/large-v3) tuned with Egyptian Arabic prompt conditioning.

  * **Agent Orchestration:** Open-weights LLM (e.g., Qwen 2.5 / Llama 3.1 8B via Ollama) connected via strict **Tool Calling / Function Calling** to the deterministic SQLite/PostgreSQL database. The LLM is strictly forbidden from diagnosing or prescribing; it only queries verified schedule/catalog rows and triggers safe tools.

  * **Text-to-Speech (TTS):** Open-source Arabic TTS (e.g., Piper / Coqui XTTS / MMS-TTS Arabic) paired with large on-screen Egyptian Arabic text cards so visual confirmation is always available.

* **Photo-to-Schedule (Prescription Ingestion):**

  * Captures front and back prescription images (auto-deskewed and contrast-enhanced via OpenCV).

  * Extracts drug name, strength, dosage form, frequency, meal timing (*قبل الفطار*, *بعد الغدا*, *صباحاً ومساءً*, *قبل النوم*), and detects strikethroughs/`X` marks (flagging them as `is_active = FALSE` pending caregiver approval).

* **Photo-to-Reading (Medical Hardware Ingestion):**

  * Pre-loaded device profiles for **Omron M2 Basic (HEM-7120-E)** (extracts Systolic, Diastolic, Pulse in `mmHg`/`bpm`) and **3G GLM-74** (extracts Blood Glucose in `mg/dL`).

  * Warns if a glucose photo is taken without a meal-context tag (*صائم* Fasting vs. *فاطر* Post-prandial).

### 3.4 Recommended Open-Source AI & Agent Stack

To keep the system fast, 100% free, and immune to hallucinated dosages, **CareBridge Mom** uses a modular local agent stack rather than a single monolithic model:

| Layer | Best Free / Open-Source Choice | Why It Fits Your Mom's App |
| :--- | :--- | :--- |
| **Agent Orchestrator** | **LangGraph** (or simple FastAPI + Ollama tool calling) | Lets you enforce strict deterministic guardrails: the agent *must* query SQLite (`dose_logs`, `medications`, `drug_catalog_fts`) instead of guessing. |
| **Core Brain (LLM)** | **`Qwen 2.5 7B / 14B Instruct`** via **Ollama** | Strongest open-weights model at that size for **Arabic**, structured JSON/tool-calling, and low RAM usage (`~5 GB` for 7B). Run `14B` if your PC has `16 GB+` VRAM/RAM. |
| **Vision (Prescriptions & Meters)** | **`Qwen2.5-VL 7B`** (via Ollama) + **OpenCV** | Much better than traditional OCR (Tesseract) at reading handwritten Arabic/English prescriptions, detecting `X` crossed-out items, and reading LCD screens (**Omron M2 Basic** & **3G GLM-74**). |
| **Voice Input (Egyptian Arabic STT)** | **`faster-whisper`** (`large-v3-turbo` or `medium`) | Very fast locally, handles Egyptian Arabic (`ar-EG`) well when given an initial prompt hint in Egyptian dialect. |
| **Voice Output (Arabic TTS)** | **`Piper TTS`** (Arabic) or **`edge-tts`** (free online fallback) / **`MMS-TTS-ara`** | Lightweight, near-instant spoken replies paired with large on-screen Egyptian Arabic text cards. |
| **OTC / Drug Web Fallback** | **OpenFDA API** + self-hosted **SearXNG** | Free, no API key lock-in; caches newly found vitamins/OTC items straight into your local `drug_catalog`. |

### 3.5 Tiered Alerts, Escalations & Safety Thresholds

* **Default Configurable Thresholds (Caregiver Editable):**

  * **Blood Pressure (`Omron M2 Basic`):**

    * *Critical High (Hypertensive Crisis):* Systolic $\ge 180$ or Diastolic $\ge 120\text{ mmHg}$ $\rightarrow$ **Immediate Critical Alert**.

    * *Warning High:* Systolic $140\text{--}179$ or Diastolic $90\text{--}119\text{ mmHg}$ $\rightarrow$ **High-Priority Alert**.

    * *Warning Low (Hypotension):* Systolic $< 90$ or Diastolic $< 60\text{ mmHg}$ $\rightarrow$ **Immediate Critical Alert**.

  * **Blood Glucose (`3G GLM-74`):**

    * *Critical Low (Hypoglycemia):* $< 70\text{ mg/dL}$ $\rightarrow$ **Immediate Critical Alert + On-Screen Sugar Intake Prompt**.

    * *Critical High (Hyperglycemia):* $> 250\text{ mg/dL}$ (fasting) or $> 300\text{ mg/dL}$ (any time) $\rightarrow$ **Immediate Critical Alert**.

    * *Warning High:* $> 140\text{ mg/dL}$ (fasting) or $> 200\text{ mg/dL}$ (2h post-meal) $\rightarrow$ **Standard Caregiver Alert**.

* **Medication Escalation Flow:**

  * $T + 0\text{ min}$: Gentle voice & chime reminder on Mother's phone.

  * $T + 15\text{ min}$: Second louder reminder with pill photo.

  * $T + 30\text{ min}$ (or immediate tap on "Skip"): Status marked `MISSED`/`SKIPPED` $\rightarrow$ **Push notification sent to Caregiver's Samsung phone**.

* **Refill & Strip Countdown:** Automatically decrements pill stock on each `TAKEN` log and test strip stock on each glucose reading, alerting the caregiver when $< 5\text{ days}$ of supply remain.

### 3.6 History, Doctor Visit Mode & Caregiver Analytics

* **Doctor Visit Summary Mode:** A dedicated one-tap view (and offline PDF generator) formatted for physicians, showing active prescribed medications, self-added OTC vitamins/supplements (clearly separated), discontinued/crossed-out prescriptions, adherence percentage, and a 30-day BP/glucose summary table.

* **Caregiver Analytical Dashboard:**

  * Time-series charts (7d / 14d / 30d / 90d) for Systolic/Diastolic BP and Fasting/Post-meal Glucose.

  * Medication adherence heatmap by time-of-day (*Before Breakfast*, *After Lunch*, *Bedtime*).

  * **Health Trajectory Indicator:** Automated rolling-average comparison (current 14 days vs. prior 14 days) indicating whether BP control, glycemic stability, and adherence are improving, stable, or worsening.

## 4. System Architecture & Data Flow Diagrams

### 4.1 High-Level System Architecture

```
+-------------------------------------------------------------------+
|               MOTHER'S ANDROID DEVICE (USB APK)                   |
|  +-----------------------+   +---------------------------------+  |
|  |  Egyptian Arabic UI   |   |  Offline Deterministic Engine   |  |
|  |  - Big Buttons & RTL  |   |  - Exact Alarm Scheduler        |  |
|  |  - OTC/Vitamin Search |   |  - Local Threshold Validator    |  |
|  |  - Camera (Rx/Meters) |   |  - SQLite FTS5 Drug Autocomplete|  |
|  |  - Voice PTT & Cards  |   |  - Double-Dose Guardrail        |  |
|  +-----------+-----------+   +----------------+----------------+  |
|              |                                |                   |
|              v                                v                   |
|  +-------------------------------------------------------------+  |
|  |           Local SQLite Database + Media File Store          |  |
|  |      (Offline-First Write + Background Sync Outbox Queue)   |  |
|  +------------------------------+------------------------------+  |
+---------------------------------|---------------------------------+
                                  | HTTPS / REST + WebSocket (When Online)
                                  v
+-------------------------------------------------------------------+
|          SELF-HOSTED / FREE OPEN-SOURCE BACKEND (DOCKER)          |
|  +-----------------------+   +---------------------------------+  |
|  |   FastAPI Core API    |   |   Open-Source AI & Search Node  |  |
|  |   - Sync & Conflict   |   |   - OpenCV + PaddleOCR / VLM    |  |
|  |   - Rule & Alert Eng. |   |   - Faster-Whisper (ar-EG STT)  |  |
|  |   - Drug Lookup &     |   |   - Ollama Agent + Arabic TTS   |  |
|  |     Interaction Check |   |   - OpenFDA / SearXNG Web Lookup|  |
|  +-----------+-----------+   +----------------+----------------+  |
|              |                                |                   |
|              v                                v                   |
|  +-----------------------+   +---------------------------------+  |
|  |   PostgreSQL / SQLite |   |   Push Broker (ntfy / FCM)      |  |
|  +-----------------------+   +----------------+----------------+  |
+-----------------------------------------------|-------------------+
                                                | Push Alert + Sync
                                                v
+-------------------------------------------------------------------+
|            CAREGIVER SAMSUNG GALAXY DEVICE (USB APK)              |
|  - High-Priority Push Receiver (Bypasses Doze via Alarm Channel)  |
|  - OTC Vitamin/Supplement Approval & Interaction Review           |
|  - Longitudinal Analytics Dashboard & Trajectory Trends           |
|  - OCR Review & Schedule Editor + Audit Log Viewer                |
+-------------------------------------------------------------------+

```

### 4.2 End-to-End Alert & Offline Sync Sequence

```
Mother's Phone             Local SQLite          FastAPI Backend         ntfy / FCM         Samsung Phone
      |                         |                       |                    |                  |
      |-- Logs High BP (185/110)|                       |                    |                  |
      |------------------------>|                       |                    |                  |
      |   [1] Immediate On-Screen Warning (Offline)     |                    |                  |
      |<------------------------|                       |                    |                  |
      |   [2] Queue Outbox Event|                       |                    |                  |
      |   (If offline, retries  |                       |                    |                  |
      |    with exp. backoff)   |                       |                    |                  |
      |                         |-- POST /sync/events ->|                    |                  |
      |                         |                       |-- Evaluate Rules   |                  |
      |                         |                       |-- Trigger Alert -->|                  |
      |                         |                       |                    |-- High-Pri Push->|
      |                         |                       |<-- 200 OK ---------|                  |
      |                         |<-- Ack Synced --------|                    |   [3] Alarm +    |
      |                         |                       |                    |   Alert Card     |

```

### 4.3 OTC Vitamin / Medicine Search & Caregiver Approval Flow

```
Mother's Phone             SQLite FTS5 Catalog   FastAPI + Open Search   Caregiver Samsung
      |                           |                       |                      |
      |-- Types "فيتا" / "Vit D"->|                       |                      |
      |<-- Instant Prefix Matches-|                       |                      |
      |   (If not found locally)  |                       |                      |
      |---------------------------|--- GET /catalog/search?q=...               |
      |                           |                       |-- OpenFDA/SearXNG    |
      |<--------------------------|--- Cached Result -----|                      |
      |-- Selects & Saves Vitamin |                       |                      |
      |   (Status: PENDING_REVIEW)|                       |                      |
      |-------------------------->|-- Sync OTC Addition ->|                      |
      |                           |                       |-- Push Alert ------->|
      |                           |                       |   "Mom added Vit D3" |
      |                           |                       |<-- Approve / Edit ---|

```

## 5. Complete Database Schema (SQLite & PostgreSQL Compatible)

All tables include UUID primary keys (`TEXT` in SQLite, `UUID` in PostgreSQL), ISO-8601 UTC timestamps, and `sync_status` metadata to guarantee conflict-free offline synchronization.

### 5.1 `users` & `device_profiles`

```
CREATE TABLE users (
    user_id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('PATIENT', 'CAREGIVER')),
    preferred_locale TEXT NOT NULL DEFAULT 'ar-EG',
    phone_number TEXT,
    push_token TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE device_profiles (
    device_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id),
    device_category TEXT NOT NULL CHECK (device_category IN ('BP_MONITOR', 'GLUCOMETER')),
    brand_model TEXT NOT NULL, -- e.g., 'Omron M2 Basic (HEM-7120-E)', '3G Blood Glucose Meter (GLM-74)'
    serial_number TEXT,
    default_unit TEXT NOT NULL, -- 'mmHg' or 'mg/dL'
    strip_stock_count INTEGER DEFAULT 0,
    low_stock_threshold INTEGER DEFAULT 10,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

```

### 5.2 `drug_catalog` & `drug_catalog_fts` (Offline Autocomplete & Search Cache)

```
CREATE TABLE drug_catalog (
    catalog_id TEXT PRIMARY KEY,
    brand_name_en TEXT NOT NULL,
    brand_name_ar TEXT,
    generic_ingredient TEXT NOT NULL, -- e.g., 'Cholecalciferol (Vitamin D3)', 'Cyanocobalamin (B12)'
    category TEXT NOT NULL CHECK (category IN ('PRESCRIPTION_DRUG', 'OTC_MEDICATION', 'VITAMIN_SUPPLEMENT', 'HERBAL')),
    common_strengths TEXT, -- JSON array e.g., '["1000 IU", "5000 IU", "10000 IU"]'
    dosage_form TEXT NOT NULL DEFAULT 'TABLET',
    default_timing_ar TEXT, -- e.g., 'قرص بعد الفطار'
    default_meal_relation TEXT DEFAULT 'AFTER_BREAKFAST',
    interaction_tags TEXT, -- JSON array e.g., '["NSAID", "POTASSIUM", "BLOOD_THINNER"]'
    reference_image_url TEXT,
    local_thumbnail_path TEXT,
    source_origin TEXT NOT NULL CHECK (source_origin IN ('BUNDLED_EGYPT_DB', 'OPENFDA_API', 'WEB_SEARCH_CACHE', 'CAREGIVER_CUSTOM')),
    popularity_score INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

-- SQLite FTS5 Virtual Table for instant sub-50ms prefix & bilingual search-as-you-type
CREATE VIRTUAL TABLE drug_catalog_fts USING fts5(
    catalog_id UNINDEXED,
    brand_name_en,
    brand_name_ar,
    generic_ingredient,
    tokenize = 'unicode61 remove_diacritics 2'
);

```

### 5.3 `prescriptions` & `medications`

```
CREATE TABLE prescriptions (
    prescription_id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES users(user_id),
    doctor_name TEXT,
    clinic_phone TEXT,
    diagnosis_tags TEXT, -- JSON array e.g., '["HTN", "DM", "LVH"]'
    prescribed_date TEXT,
    front_image_path TEXT,
    back_image_path TEXT,
    ocr_raw_json TEXT,
    verification_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW'
        CHECK (verification_status IN ('PENDING_REVIEW', 'VERIFIED', 'ARCHIVED')),
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING'
);

CREATE TABLE medications (
    medication_id TEXT PRIMARY KEY,
    prescription_id TEXT REFERENCES prescriptions(prescription_id), -- NULL for OTC/Vitamins
    catalog_id TEXT REFERENCES drug_catalog(catalog_id),
    patient_id TEXT NOT NULL REFERENCES users(user_id),
    source_type TEXT NOT NULL DEFAULT 'PRESCRIPTION'
        CHECK (source_type IN ('PRESCRIPTION', 'OTC_SELF_ADDED', 'CAREGIVER_ADDED')),
    approval_status TEXT NOT NULL DEFAULT 'APPROVED'
        CHECK (approval_status IN ('APPROVED', 'PENDING_CAREGIVER_REVIEW', 'REJECTED')),
    name_en TEXT NOT NULL,
    name_ar TEXT,
    generic_ingredient TEXT,
    strength TEXT NOT NULL, -- e.g., '5/5 mg', '30 mg', '10/1000 XR', '5000 IU'
    dosage_form TEXT NOT NULL DEFAULT 'TABLET',
    dose_quantity REAL NOT NULL DEFAULT 1.0,
    instructions_ar TEXT NOT NULL, -- Exact wording e.g., 'قرص قبل الفطار'
    meal_relation TEXT NOT NULL CHECK (
        meal_relation IN ('BEFORE_BREAKFAST', 'AFTER_BREAKFAST', 'AFTER_LUNCH', 'BEFORE_SLEEP', 'WITH_FOOD', 'ANYTIME')
    ),
    interaction_warning_ar TEXT, -- Populated if OTC item conflicts with active Rx
    box_image_path TEXT,
    pill_image_path TEXT,
    current_stock INTEGER DEFAULT 30,
    low_stock_alert_days INTEGER DEFAULT 5,
    is_active INTEGER NOT NULL DEFAULT 1, -- 0 for crossed-out items like Nexiresura
    discontinued_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING'
);

```

### 5.4 `medication_schedules` & `dose_logs`

```
CREATE TABLE medication_schedules (
    schedule_id TEXT PRIMARY KEY,
    medication_id TEXT NOT NULL REFERENCES medications(medication_id),
    scheduled_time_local TEXT NOT NULL, -- 'HH:MM' 24-hour format e.g., '08:00', '14:30', '22:00'
    days_of_week TEXT NOT NULL DEFAULT '1,2,3,4,5,6,7',
    grace_period_minutes INTEGER NOT NULL DEFAULT 30,
    alarm_sound_uri TEXT,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE dose_logs (
    dose_log_id TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL REFERENCES medication_schedules(schedule_id),
    medication_id TEXT NOT NULL REFERENCES medications(medication_id),
    scheduled_datetime_utc TEXT NOT NULL,
    action_datetime_utc TEXT,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'TAKEN', 'SKIPPED', 'MISSED', 'SNOOZED')),
    logged_via TEXT NOT NULL CHECK (logged_via IN ('BIG_BUTTON', 'VOICE_AGENT', 'CAREGIVER_REMOTE', 'AUTO_TIMEOUT')),
    symptom_tag TEXT, -- e.g., 'NONE', 'DIZZY', 'HEADACHE', 'NAUSEA', 'FORGOT'
    notes_ar TEXT,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING'
);

```

### 5.5 `health_measurements` & `alert_thresholds`

```
CREATE TABLE alert_thresholds (
    threshold_id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES users(user_id),
    metric_type TEXT NOT NULL CHECK (metric_type IN ('BLOOD_PRESSURE', 'BLOOD_GLUCOSE_FASTING', 'BLOOD_GLUCOSE_POSTPRANDIAL')),
    critical_low REAL,
    warning_low REAL,
    warning_high REAL,
    critical_high REAL,
    secondary_warning_high REAL, -- Used for Diastolic BP
    secondary_critical_high REAL, -- Used for Diastolic BP
    updated_by TEXT NOT NULL REFERENCES users(user_id),
    updated_at TEXT NOT NULL
);

CREATE TABLE health_measurements (
    measurement_id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES users(user_id),
    device_id TEXT REFERENCES device_profiles(device_id),
    metric_type TEXT NOT NULL CHECK (metric_type IN ('BLOOD_PRESSURE', 'BLOOD_GLUCOSE')),
    primary_value REAL NOT NULL, -- Systolic BP or Glucose mg/dL
    secondary_value REAL, -- Diastolic BP (NULL for Glucose)
    pulse_bpm INTEGER, -- Heart rate from Omron M2 Basic
    unit TEXT NOT NULL, -- 'mmHg' or 'mg/dL'
    meal_context TEXT DEFAULT 'UNKNOWN' CHECK (meal_context IN ('FASTING', 'BEFORE_MEAL', 'AFTER_MEAL_2H', 'BEDTIME', 'UNKNOWN')),
    symptom_tag TEXT DEFAULT 'NONE',
    severity_level TEXT NOT NULL CHECK (severity_level IN ('NORMAL', 'WARNING_LOW', 'WARNING_HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH')),
    capture_method TEXT NOT NULL CHECK (capture_method IN ('CAMERA_OCR', 'VOICE', 'MANUAL')),
    photo_path TEXT,
    ocr_confidence REAL,
    measured_at_utc TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING'
);

```

### 5.6 `caregiver_alerts`, `ai_interaction_logs`, `sync_outbox` & `audit_logs`

```
CREATE TABLE caregiver_alerts (
    alert_id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES users(user_id),
    caregiver_id TEXT NOT NULL REFERENCES users(user_id),
    alert_type TEXT NOT NULL CHECK (
        alert_type IN (
            'MISSED_DOSE', 'SKIPPED_DOSE', 'CRITICAL_BP', 'WARNING_BP',
            'CRITICAL_GLUCOSE', 'WARNING_GLUCOSE', 'LOW_STOCK', 'SOS_BUTTON',
            'OTC_MED_ADDED', 'INTERACTION_WARNING'
        )
    ),
    severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    reference_id TEXT, -- Links to dose_log_id, measurement_id, or medication_id
    title_ar TEXT NOT NULL,
    body_ar TEXT NOT NULL,
    triggered_at_utc TEXT NOT NULL,
    delivered_at_utc TEXT,
    acknowledged_at_utc TEXT,
    delivery_channel TEXT DEFAULT 'PUSH_NTFY_FCM',
    sync_status TEXT NOT NULL DEFAULT 'PENDING'
);

CREATE TABLE ai_interaction_logs (
    interaction_id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES users(user_id),
    input_mode TEXT NOT NULL CHECK (input_mode IN ('VOICE_AR_EG', 'PHOTO_QUERY', 'TEXT')),
    audio_file_path TEXT,
    image_file_path TEXT,
    transcribed_text TEXT,
    agent_intent TEXT, -- e.g., 'CHECK_DOSE_TAKEN', 'ASK_MED_TIMING', 'IDENTIFY_PILL', 'SEARCH_VITAMIN'
    agent_response_ar TEXT NOT NULL,
    tts_audio_path TEXT,
    latency_ms INTEGER,
    created_at TEXT NOT NULL
);

CREATE TABLE sync_outbox (
    outbox_id TEXT PRIMARY KEY,
    entity_table TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
    payload_json TEXT NOT NULL,
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    next_retry_at_utc TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE audit_logs (
    audit_id TEXT PRIMARY KEY,
    actor_user_id TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action_type TEXT NOT NULL,
    target_table TEXT NOT NULL,
    target_id TEXT NOT NULL,
    old_value_json TEXT,
    new_value_json TEXT,
    created_at TEXT NOT NULL
);

```

## 6. Error Handling, Edge Cases & Fault Tolerance

### 6.1 Offline & Network Failure Handling

* **Idempotent Outbox Pattern:** Every local write (`dose_logs`, `health_measurements`, `medications`, `caregiver_alerts`) commits atomically to local SQLite and inserts an entry into `sync_outbox` within the same database transaction.

* **Exponential Backoff with Jitter:** Failed network syncs retry at $5\text{s} \rightarrow 15\text{s} \rightarrow 45\text{s} \rightarrow 2\text{m} \rightarrow 5\text{m}$ intervals, immediately flushing whenever Android `ConnectivityManager` broadcasts network restoration.

* **Offline Search & AI Graceful Fallback:**

  * Typing in the medicine/vitamin search box queries `drug_catalog_fts` locally first (zero latency, works offline). Online search requests debounce at $400\text{ms}$ and fail silently if offline without blocking the user from adding a custom vitamin name or photo.

  * If the mother presses the voice button while offline, an on-device keyword/intent router handles core safety queries locally (e.g., *"خدت الدوا"*, *"ميعاد"*, *"ضغط"*, *"سكر"*) using pre-recorded Egyptian Arabic audio clips and local SQLite queries, queuing non-urgent queries for later.

### 6.2 OCR & Hardware Reading Error Handling

* **Low-Confidence Rejection:** If PaddleOCR/VLM confidence on a meter LCD is $< 0.85$, or if extracted values violate physiological bounds (e.g., Systolic $< 40$ or $> 300$, Glucose $< 20$ or $> 700$), the app rejects auto-logging, highlights the cropped LCD display, and prompts with large +/- adjustment buttons or voice confirmation.

* **Glare & Blur Detection:** Before running OCR, a lightweight Laplacian variance blur check and histogram glare check warn the user in Egyptian Arabic (*"الصورة مش واضحة، قرب الكاميرا شوية"* — "Image isn't clear, move the camera a bit closer").

### 6.3 Alarm & Push Notification Reliability (Samsung One UI & Patient Device)

* **Boot & Timezone Recovery:** A `BOOT_COMPLETED` and `TIME_SET` BroadcastReceiver automatically rebuilds all pending `AlarmManager` exact alarms from SQLite whenever either phone restarts or changes timezones.

* **Dual-Channel Caregiver Alerts:** Critical alerts (`CRITICAL_BP`, `CRITICAL_GLUCOSE`, `SOS_BUTTON`) bypass Android Do Not Disturb using a dedicated `IMPORTANCE_HIGH` notification channel with custom alarm audio, while a background WorkManager job polls `/alerts/unacknowledged` every 15 minutes as a safety net if push delivery is delayed.

## 7. USB Sideloading, Testing & Debugging Playbook

### 7.1 ADB Installation & Permission Provisioning

Because sideloaded apps do not automatically receive restricted permissions on modern Android (Android 13–15+), execute the following ADB setup script immediately after USB installation on both devices:

```
# 1. Install APK via USB
adb install -r -g carebridge_mom_v1.apk

# 2. Allow Exact Alarms (Required on Android 12+ for sideloaded APKs)
adb shell appops set com.carebridge.mom SCHEDULE_EXACT_ALARM allow

# 3. Whitelist from Doze / Battery Optimization (Prevents Samsung One UI sleep killing)
adb shell dumpsys deviceidle whitelist +com.carebridge.mom

# 4. Grant Camera, Microphone & Notification permissions
adb shell pm grant com.carebridge.mom android.permission.CAMERA
adb shell pm grant com.carebridge.mom android.permission.RECORD_AUDIO
adb shell pm grant com.carebridge.mom android.permission.POST_NOTIFICATIONS

```

### 7.2 Built-In Diagnostics & Debugging Suite

To troubleshoot issues on your mother's phone without needing a laptop plugged in every time, include a hidden **Caregiver Diagnostic Screen** (unlocked by long-pressing the app version number 5 times):

1. **Alarm & Battery Health Check:** Displays live status of `SCHEDULE_EXACT_ALARM`, `isIgnoringBatteryOptimizations`, last `BOOT_COMPLETED` reschedule timestamp, and next scheduled alarm trigger.

2. **Sync Outbox Inspector:** Shows pending queued records, last HTTP response code, retry counts, and a **"Force Sync Now"** button.

3. **Simulated Alert & Threshold Tester:** Lets you trigger a test `MISSED_DOSE` or `CRITICAL_BP` alert end-to-end to verify that your Samsung Galaxy receives the push notification with sound even when the screen is locked.

4. **Local Structured Logger & Crash Vault:** Writes rotating encrypted JSON logs (`app_debug.log`, max $10\text{ MB}$) to app storage, exportable as a `.zip` bundle via local Wi-Fi share or `adb pull /sdcard/Android/data/com.carebridge.mom/files/logs/`.