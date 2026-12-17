# PAPER TRAIL — Path 4 / Checkpoint 1 Blueprint (v2)
**EXCEPTIONS 2026 · Branch Wars · The Dunder Mifflin Supply Chain Disaster · Checkpoint 1: The Shipment Tracker**

> **One line:** a real-time shipment tracker with a moving-truck map, built on two data streams: a high-volume **telemetry** stream (GPS, speed, humidity) and a tamper-evident **audit event** stream (scans, status changes, incidents). It detects signal loss, explains risk in plain rules, and labels every simulated byte as SIMULATED.

**What changed from v1**
1. **Firebase decision made (section 4):** use **Firebase Auth** (+ optional Hosting). Keep **PostgreSQL + FastAPI** for data. Pure-Firebase is kept as a documented Plan B.
2. **Your feature wishlist is triaged (section 5)** into Tier 0 / 1 / 2 / Later, so the plan stays buildable.
3. **Two streams** instead of one: telemetry is split from the audit log (section 9).
4. **Simulation clock** (section 10) so pause / 5x / reset don't create fake "signal lost" alerts.
5. New entities: `vehicles`, `telemetry_points`; new fields: priority, SKU, route, speed, heading. Statuses now follow your list (ORDER_PLACED → PACKED_AT_WAREHOUSE → IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED).

---

## 0. HOW TO USE THIS FILE IN ANTIGRAVITY
1. Put `PLAN.md` and `CHANGELOG.md` in the repo root **before** the first prompt.
2. Paste the **Agent Rules** below as a workspace rule if your Antigravity version supports rules; otherwise paste as the first message. Use Planning mode if available.
3. Run **one phase at a time** (section 18). Each phase has a ready prompt.
4. After every phase: run tests, review the diff, commit, update `CHANGELOG.md`.
5. **Schedule rule (official memo item 06):** "No work is done outside the allotted schedule." Code only inside the allotted window. Ask the coordinators if planning beforehand is okay.

### Agent Rules (paste verbatim)
```
You are building "Paper Trail" for EXCEPTIONS 2026 Path 4 Checkpoint 1. PLAN.md (v2) is the single source of truth.
- Work on ONE phase at a time, only the phase I name. Do not start the next phase.
- Use ONLY the stack in PLAN.md section 14. Do NOT use Firestore, Realtime Database, Cloud Functions, Kafka, Spark, Kubernetes, microservices, blockchain, or any LLM/ML training in Checkpoint 1.
- Firebase is used for Authentication (and optionally static Hosting) only.
- Never invent Checkpoint 2/3/4 requirements. Items marked LATER in section 5 are NOT to be built; only keep the extension points in section 15.
- Anything simulated must carry source=SIMULATED end to end (DB, API, UI badge). Real phone GPS is source=DEVICE. Never call simulated data "live GPS".
- Use the simulation clock (section 10) for SIMULATED shipments; never raw now().
- Every phase ends with: tests passing, CHANGELOG.md [Unreleased] updated, one conventional commit (feat:, fix:, test:, docs:, chore:).
- If the schema or API in PLAN.md must change, STOP and explain before changing it.
- Keep business logic in backend/app/services/. API routes stay thin.
- Do not add dependencies without saying why. Never commit secrets or service-account JSON.
```

---

## 1. OFFICIAL REQUIREMENTS vs ASSUMPTIONS
| Type | Item |
|---|---|
| **Official** | Build a real-time shipment tracking system. Track every paper shipment. Status updates as they happen. Working first version. Commit to Git, push to GitHub, share repo with coordinators via the form. Built to grow: at Checkpoint 2 you walk the judges through it. No work outside the allotted schedule. |
| **Official (path context)** | Path 4: shipment visibility, inventory management, supplier reliability, distribution efficiency. SDGs 12, 13, 9. Domains: Cloud, Data Science, Networks, Agentic AI. |
| **Our own backlog (NOT official)** | The pasted feature wishlist (map, driver page, injector, dead-zone, risk scores, AI advisor, etc.). These are our ideas. Checkpoint 2 may ask for something else. |
| **Assumption** (validate) | Simulated data is OK if labelled. Live demo expected. A deployed URL is nice but not required. Team 2–4 people. AI coding agents allowed. Venue internet available. |

## 2. PROBLEM & PERSONAS
**Problem:** a paper shipment went missing; suppliers delay; customers threaten to cancel. Nobody can say where a truck is, when it was last seen, or whether the history can be trusted.

| Persona | Job to be done | Role |
|---|---|---|
| **Pam, Logistics Operator** | Dispatch shipments, record updates, acknowledge alerts | OPERATOR |
| **Michael, Regional Manager** (HQ view) | See what needs attention at a glance | VIEWER |
| **Darryl, Warehouse Dock** | Mark packed / loaded | OPERATOR |
| **Branch Receiver** | See inbound shipments, confirm delivery | OPERATOR (branch-scoped later) |
| **Angela, Auditor** | Prove what happened and that history wasn't edited | VIEWER |
| **Dwight, Admin** | Run the simulator, manage roles | ADMIN |
| **Driver / devices** | Send GPS and stage taps | DEVICE / API key |

## 3. CONCEPT & DIFFERENTIATION
Concepts considered: **A Paper Trail** (event-sourced tracker, audit chain, signal-lost detection, explainable health), B Carbon Cockpit, C Disaster Replay, D plain tracker + map. Chosen: **A**, with cheap parts of B (carbon estimate) and C (disaster injector). Time-travel scrubber is cut.

| Feature | Problem solved | Cost |
|---|---|---|
| Hash-chained audit event log | "Can we trust the history?" Reusable by every later checkpoint | Low |
| Signal-lost detection + dead-zone replay | The real disaster is a truck that *stops reporting* | Medium |
| Explainable health + SLA-risk (rules, not ML) | Operators see *why* | Low |
| Idempotent, ordered, validated ingestion (events and telemetry) | Duplicates, late and invalid data are handled and *visible* | Medium |
| Provenance labels SIMULATED / MANUAL / DEVICE / API, stamped server-side | Honesty with judges; the real phone GPS is the one "real" dot | Low |

**Honest limits:** the hash chain is tamper-*evident*, not tamper-proof; it is not a blockchain.

---

## 4. FIREBASE DECISION (ADR-001)

**Verdict: feasible, but use Firebase for authentication, not as the main database.**

### 4.1 What I verified (Dec 2026)
- **Cloud Functions can't be deployed on the no-cost Spark plan; they need Blaze** (a billing account). On Spark, exceeding a product's quota shuts that product off for the rest of the month. ([Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans))
- Firestore's Spark figures in Firebase's examples are **50,000 reads and 20,000 writes per day** (the page gives them as examples; re-check the pricing page).
- Auth limits: **100 new accounts/hour per IP address**; Tier-1 daily active users 3,000 on Spark; SMS sign-in needs Blaze. ([Auth limits](https://firebase.google.com/docs/auth/limits))
- Emulator Suite prerequisites: Node 16+ and Java 11+ (page says this for the suite; check whether Auth-only needs Java). The Python Admin SDK supports the Auth emulator from v5.0.0. ([Emulator install](https://firebase.google.com/docs/emulator-suite/install_and_configure))

### 4.2 Options
| | A. Custom JWT (v1) | **B. Hybrid: Firebase Auth + Postgres (chosen)** | C. Pure Firebase (Firestore + Rules + Functions) |
|---|---|---|---|
| Fits team skills (Python, FastAPI, SQL, Docker) | **Best** | **Best** | Weak (JS/TS functions, NoSQL modelling) |
| Real-time | SSE (build it) | SSE (build it) | **Built in** (`onSnapshot`) |
| Server logic (state machine, idempotency, hash chain) | FastAPI | FastAPI | Cloud Functions → **needs Blaze + card**, or awkward client/rules logic |
| Telemetry volume (many pings/sec) | Fine | Fine | **Quota trap** (below) |
| KPIs / filters (counts, joins, text search) | SQL | SQL | Hard: no joins, composite indexes, no text search |
| Concurrency tests | Real Postgres | Real Postgres | Emulator only |
| Auth quality | Hand-rolled | **Managed** (Google sign-in, tokens, claims) | Managed |
| Offline dev at venue | Easy | Easy (use `AUTH_MODE=local` fallback) | Needs emulators (Java) |
| "Cloud" domain credit | Low | **Good** (Firebase + deployed container) | Good |
| Risk | Low | **Low** | Medium–High |

### 4.3 Why not Firestore for the tracker (the quota trap)
My arithmetic, assuming one telemetry write per second per truck:
- 10 trucks × 3,600 s = **36,000 writes/hour** vs a 20,000/day cap → cap reached in **about 33 minutes**.
- Every listener also pays reads: 10 trucks × 1 update/s × 10 open dashboards = 100 reads/s → 50,000/day gone in **about 8 minutes**.
- Slowing to one write per 5 s is still ~7,200 writes/hour. A single rehearsal day could shut the product off on Spark.
Postgres has no per-write quota, so telemetry cost is zero.

### 4.4 Where "policies" fit
- Firestore **security rules** protect data when browsers talk to Firestore directly. In option B browsers never touch the database; **FastAPI is the policy layer** (role checks per route) and **Postgres constraints + immutability trigger** are the data policy. Rules are not needed.
- Roles live in Firebase **custom claims** (`role`: ADMIN / OPERATOR / VIEWER; optional `branch`). FastAPI verifies the ID token with `firebase-admin` and reads the claim.

### 4.5 How Firebase is used (Option B)
- **Firebase Auth** (email/password + Google sign-in). Frontend uses the Firebase JS SDK; sends `Authorization: Bearer <ID token>`.
- Backend: `get_current_user` dependency. `AUTH_MODE=local` (default in `.env.example` so `docker compose up` works on any clean clone without secrets) or `AUTH_MODE=firebase` (for deployed/Firebase demo; requires `email_verified=true` on verified tokens).
- `users.firebase_uid` upserted on first verified request; role from claim (default VIEWER). `scripts/set_role.py <email> <ROLE>` sets claims with the Admin SDK.
- **Optional:** Firebase Hosting for a static frontend if ever needed (`output: 'export'` requires avoiding dynamic `[id]` segments), whereas the primary Docker setup runs standard Next.js server supporting `/shipments/[id]` directly.
- **Secrets:** service-account JSON via env var / secret store, never committed.
- Pre-create demo accounts. Don't depend on live sign-up at the venue (the 100 accounts/hour/IP limit applies to shared Wi-Fi).

### 4.6 Flip conditions → Plan B (pure Firebase)
Switch only if: nobody can run Docker/Postgres on demo day, or the team is JS-only and wants zero backend, **and** you accept paying for Blaze. Plan B sketch: `shipments/{id}`; `shipments/{id}/events/{idempotencyKey}` (doc id = key so a duplicate create is rejected); telemetry in **Realtime Database** throttled to ≥5 s; rules read `request.auth.token.role` and validate transitions; hash chain and monitor in Cloud Functions (Blaze); KPIs via counters. You lose SQL, concurrency tests on a real DB, and most of the Python skill match. Not recommended.

---

## 5. FEATURE TRIAGE (your wishlist → tiers)
Tier 0 = must (core demo). Tier 1 = should. Tier 2 = could. LATER = do not build; keep an extension point.
**Honest warning:** Tier 0 is now about 1.5× the v1 MUST because of the moving-truck map. If time is short, launch the map with straight waypoint lines first (the "offline fallback" in your list) and upgrade to real road polylines afterwards.

| # | Feature | Tier | Notes |
|---|---|---|---|
| 1.1 | Leaflet/OSM map, 9 hubs, real road polylines + offline waypoint fallback | **0** | Polylines are baked once to static JSON (section 11.2); no runtime routing dependency |
| 1.2 | Smooth moving truck markers | **0** (updates) / **2** (rAF smooth) | Start with direct marker updates per SSE frame; add `requestAnimationFrame` smoothing if time permits |
| 1.2b | Marker rotated to heading | 1 | Server computes bearing on ingest |
| 1.3 | Covered (solid) vs remaining (dashed) trail | **0** | Slice the polyline by `route_progress_km` |
| 1.4 | Follow-vehicle camera lock | **CUT** | Replaced by Audit Replay Scrubber (1.7) |
| 1.5 | Live telemetry readout (lat/lng, speed, heading, milestone, ETA countdown) | **0** | From projection + SSE; ETA countdown uses synced `sim_time` for SIMULATED shipments |
| 1.6 | Multi-vehicle fleet view colour-coded (incl. Signal Lost) | **0** | Uses derived `display_status` |
| 1.7 | Audit-log replay scrubber on Shipment Detail | 1 | Client-side playback of `shipment_events[]` on detail map & timeline |
| 2.1 | Cargo manifest (SKU, cases, weight, truck, driver) | **0** (single SKU/shipment) | Multi-line manifest = LATER (`shipment_items`) |
| 2.2 | State machine ORDER_PLACED → … → DELIVERED + exception | **0** | DELAYED is *derived*, see 9.2 |
| 2.3 | Immutable audit timeline with channel/source | **0** | Hash-chained events |
| 2.4 | Search + multi-filter board | **0** | tracking ID, SKU, origin/dest, driver, priority, status |
| 2.5 | Dispatch modal → truck spawns and moves | **0** | Creates simulator-controlled shipment; server auto-assigns an idle vehicle |
| 3.1 | Live event ticker | **0** | SSE (not WebSocket, see 8.3) |
| 3.2 | Sim controls: play / pause / step / 1x-2x-5x / reset | **0** | Sim clock (section 10), persisted in `sim_state` |
| 3.3 | `/driver` phone page: QR → real GPS + stage taps | 1 | Needs **HTTPS** (browser geolocation requires a secure context) → deployed URL or tunnel |
| 3.4 | Disaster injector (`i81_snowstorm`, `flat_tire`, `rush_reorder`, `judge_showcase`) | 1 | `forklift_breakdown` cut; `judge_showcase` runs a 90 s scripted demo |
| 4.1 | Dead-zone simulation with buffered replay | 1 | Strongest "Networks" demo |
| 4.2 | Connection health badge, client count, latency | 1 | Heartbeat + `/ping` round trip |
| 4.3 | `/api/telemetry/ingest` external API | **0** | Batch capable |
| 5.1 | SLA / delay-risk % + "Why is this late?" & rule-based recovery suggestion | 1 | Rule-based formula (9.4) + deterministic action text (CP2 agent hook) |
| 5.2 | Humidity/temperature alert | **CUT** | Cut from CP1 to avoid arbitrary thresholds |
| 5.3 | Idle + route-deviation detection | **CUT** | Cut from CP1 to reduce spatial edge cases |
| 5.4 | Branch stock-out risk | **LATER** | Needs inventory data (likely a later checkpoint) |
| 6.1 | AI disruption recovery advisor | **LATER** | v0 could be rule-based suggestions; no LLM in CP1 |
| 6.2 | Slack/Discord/email webhooks; receipt/incident PDF with QR | **LATER** (PDF **CUT**) | Alerts table already has what a notifier needs |
| 6.3 | Natural-language control-tower search | **LATER** | Would be LLM tool-calling over `services/`; cost + hallucination risk |
| 6.4 | Role-based views (HQ / Dock / Branch) | **CUT** | Backend RBAC + Overview/Shipments/`/driver` cover all roles |

**Domain coverage (what judges will see):** **Cloud:** Firebase Auth + containerised backend + optional deployed stack. **Data Science:** health score, SLA risk, humidity/idle/deviation rules, KPI analytics. **Networks:** ingestion API, idempotency, out-of-order and batch replay, dead-zone buffering, SSE, latency/heartbeat, coalescing. **Agentic AI:** deliberately LATER; the `services/` layer is the hook.
**Honest note on ML:** training a delay model on data produced by our own simulator would only learn the simulator. Real ML needs real history. That is why CP1 uses transparent rules.

---

## 6. SDG ALIGNMENT (feature → how → KPI → formula → data)
| SDG | Feature | KPI | Calculation | Data |
|---|---|---|---|---|
| **9** | Idempotent ingestion, SSE, API keys, audit chain, dead-zone replay | **Ingest acceptance rate** | accepted / (accepted + rejected) | events, `rejected_events` |
| | | **Telemetry replay recovery** | replayed points accepted / buffered points sent | telemetry |
| | | **Audit chain verification rate** | chains that verify / total | recompute |
| **12** | Signal-lost, delay alerts | **Cases at risk (live)** | Σ quantity_cases where band=AT_RISK or signal_lost or delayed | shipments |
| | | **Early-warning lead time** | promised_at − alert.opened_at (minutes; positive = warned before breach) | alerts |
| **13** | Carbon estimate, excess-km estimate | **Est. kg CO2e** per shipment / per case / total | `weight_kg/1000 × planned_km × EF[mode]` | weight, distance, `config/emission_factors.yaml` |
| | | **Excess-km emissions (est.)** | `max(0, travelled_km − planned_km) × weight_t × EF` | telemetry distance |

**Honesty rules:** carbon is labelled **ESTIMATE** with a formula tooltip. `planned_km` = baked route distance (or haversine × 1.25 fallback). Default ROAD factor = `0.107` kg CO2e/tonne-km (verify and cite UK DESNZ/DEFRA 2024 HGV conversion factor in `docs/SDG.md` before demo day). We claim measurement, not savings. Consolidation opportunities are a LATER extension point. Simulated shipments can be filtered out of the SDG page.

---

## 7. ARCHITECTURE

### 7.1 High level
```mermaid
flowchart LR
  subgraph Clients
    UI["Next.js Control Tower (HQ / Dock / Branch views)"]
    DRV["/driver phone page (real device GPS)"]
    DEV["External scripts / IoT (fake_device.py)"]
  end
  subgraph Google["Firebase"]
    FAUTH["Firebase Auth"]
    FHOST["Hosting (optional)"]
  end
  subgraph Backend["FastAPI app (one container)"]
    API["REST API + token verify + RBAC"]
    ING["Ingest services: events (hash-chained) and telemetry (high volume)"]
    SIMENG["Simulator engine: clock, tick, scenarios, dead-zone"]
    MON["Monitor: health, SLA risk, stale, alerts"]
    BRK["Broker (coalescing)"]
    SSE["SSE stream"]
  end
  DB[("PostgreSQL")]
  UI -->|sign in| FAUTH
  DRV -->|sign in| FAUTH
  UI -->|REST + ID token| API
  SSE -.->|server push| UI
  DRV -->|telemetry + stage taps| API
  DEV -->|ingest with API key| API
  API -->|verify token| FAUTH
  API --> ING
  SIMENG --> ING
  ING --> DB
  MON --> DB
  ING --> BRK
  MON --> BRK
  BRK --> SSE
  FHOST -.->|serves static UI| UI
```

### 7.2 Components
| Component | Responsibility |
|---|---|
| Frontend (Next.js) | Map-first control tower; REST snapshots + SSE; interpolation; connection pill |
| API (FastAPI) | Token verification, RBAC, validation, thin routes |
| Event ingest service | Only writer of `shipment_events`: lock row, dedupe, state machine, hash chain, projection |
| Telemetry ingest service | Validate, dedupe on `(vehicle_id, device_seq)`, compute heading/progress/deviation, update projection, detect replays; optional milestone events |
| Simulator engine (in-process) | Sim clock, tick loop, vehicle movement along baked routes, scenarios, dead-zone buffers; calls the same ingest **services** |
| Monitor | Every 3 s: health, SLA risk, stale/signal-lost, alerts; every 60 s: telemetry pruning (by wall `received_at`) |
| Broker | In-process pub/sub; **coalesces** telemetry (latest per shipment, flushed ≤1/s) |
| PostgreSQL | Source of truth |

The in-process simulator exercises the shared `ingest_*` domain services directly; `scripts/fake_device.py`, `/driver`, and `scripts/acceptance.py` exercise the public HTTP API (`POST /api/telemetry/ingest` and `/events`).

### 7.3 Simple vs scalable
Simple (**chosen**): 1 FastAPI container + Postgres + Next.js. Scalable (not now): Redis/Postgres NOTIFY broker, multiple workers, queue ingest. Keep `publish()/subscribe()` behind an interface so the broker can be swapped; note the in-process sim and broker mean **one API worker only**.

### 7.4 Single points of failure
| SPOF | Mitigation |
|---|---|
| Single API container | Accept; `docker compose restart`; state lives in DB |
| In-memory broker / sim state | Clients refetch snapshot on reconnect; sim state is demo-only |
| Postgres | `scripts/backup.sh` (`pg_dump`) |
| Firebase Auth unreachable | `AUTH_MODE=local` fallback with seeded users |
| Monitor stops | `/healthz` shows `monitor_last_run_at`; UI warns if stale |

### 7.5 Failure, duplicate, inconsistent data
- **Duplicate event:** unique `(shipment_id, idempotency_key)` → 200 with original event, `duplicate:true`.
- **Duplicate telemetry:** unique `(shipment_id, vehicle_id, device_seq)` → counted as duplicate, ignored.
- **Invalid transition:** 409 + row in `rejected_events`.
- **Late event / replayed telemetry:** non-advancing late events (`GPS_MILESTONE`, `ARRIVED_AT_HUB`, `DEPARTED_HUB`, `NOTE`) on non-terminal shipments are accepted with `is_late=true` (`status_after=current_status`), appended in ledger order (`shipment_seq`); out-of-order transition events are rejected (`409`). Out-of-order telemetry (`recorded_at <= last_telemetry_at`) is stored with `is_replayed=true` without moving projection; buffered dead-zone catch-up (`buffered=true` and `recorded_at > last_telemetry_at`) is stored with `is_replayed=true` and advances projection in chronological order.
- **Future timestamp** (> clock + 5 min): 422.
- **Concurrent updates:** `SELECT … FOR UPDATE` on the shipment row in BOTH `ingest_events` and `ingest_telemetry`; unique `(shipment_id, shipment_seq)` as backstop.
- **Network drop:** SSE auto-reconnect; UI refetches snapshot.

---

## 8. DATA FLOWS

### 8.1 Event ingestion (audit stream)
```mermaid
sequenceDiagram
  participant C as Client (UI / driver / sim)
  participant A as API
  participant S as Event ingest service
  participant D as PostgreSQL
  participant B as Broker
  participant U as Dashboard (SSE)
  C->>A: POST /shipments/{id}/events (Idempotency-Key)
  A->>S: verify token, validate schema
  S->>D: BEGIN, SELECT shipment FOR UPDATE
  S->>D: look up idempotency key
  alt duplicate
    S-->>C: 200 duplicate=true
  else invalid transition or bad data
    S->>D: INSERT rejected_events
    S-->>C: 409 or 422 with reason
  else accepted
    S->>D: INSERT event (seq, prev_hash, event_hash) + UPDATE projection
    S->>D: COMMIT
    S->>B: publish shipment.updated
    B-->>U: SSE push
    S-->>C: 201 event
  end
```

### 8.2 Telemetry flow (high-volume stream)
1. Device/sim sends `{vehicle_code, device_seq, recorded_at, lat, lng, speed_kmh, heading?, humidity?, temp?}`; single point or a batch (≤500).
2. Server resolves vehicle → active shipment; stamps `source` from the credential (sim in-process = SIMULATED, phone JWT = DEVICE, API key = API).
3. Acquire `SELECT ... FOR UPDATE` on the active shipment row, sort batch ascending by `recorded_at`. Per point: dedupe on `(shipment_id, vehicle_id, device_seq)`; if `recorded_at <= last_telemetry_at` → store `is_replayed=true`, don't move projection; else compute bearing (if missing), snap to polyline (`route_progress_km`, `deviation_km`), mark `is_replayed=true` if `buffered=true`, update projection, add `distance_travelled_km`.
4. If progress crossed a milestone (25 / 50 / 75 %) → write a `GPS_MILESTONE` **audit event** with deterministic `idempotency_key = f"milestone:{shipment_id}:{pct}"`.
5. Publish `telemetry.updated` to the broker; the broker coalesces to ≤1 message/s per shipment.
6. Frontend updates marker position on SSE message (optional `requestAnimationFrame` smoothing in Tier 2).

### 8.3 Other flows
- **Create/dispatch:** `POST /shipments` → validate (origin ≠ destination, `promised_at` in the future of the right clock) → pick route, `tracking_code`, `planned_distance_km` → insert shipment + `ORDER_PLACED` genesis event in one transaction → if `sim_controlled`, sim spawns the vehicle → `shipment.created`.
- **Delay / signal-lost detection (async):** monitor evaluates active shipments each 15 s using the right clock → updates health/SLA risk → opens/resolves alerts (deduped by partial unique index) → publishes.
- **History:** `GET /shipments/{id}/events` ordered by `occurred_at` (ties by `shipment_seq`), late flagged.
- **Alert generation:** upsert with plain-English `explanation` + `evidence` JSON; auto-resolve when the condition clears; operator can acknowledge.

### 8.4 Protocol choice
| Option | Verdict |
|---|---|
| REST | Commands, snapshots, telemetry ingest |
| **SSE (chosen)** | One-way push (server → browser): ticker, positions, alerts. Auto-reconnect, plain HTTP. All sim controls are REST, so no bidirectional channel is needed. |
| WebSocket | Your wishlist says "WebSocket ticker". Users can't tell the difference on screen. Swap only if you later need browser → server streaming. |
| Polling | Fallback if SSE is blocked: `GET /shipments?updated_since=` |

---

## 9. DOMAIN MODEL

### 9.1 Database choice
PostgreSQL 16 (Docker). Reasons: row locks for concurrent events, partial unique indexes (alert dedupe), triggers (event immutability), JSONB payloads, SQL for KPIs. SQLite lacks concurrent writers; MySQL lacks some of the above conveniences. Firestore: see section 4.

### 9.2 State machine and derived display status
Stored `current_status`: ORDER_PLACED, PACKED_AT_WAREHOUSE, IN_TRANSIT, OUT_FOR_DELIVERY, DELIVERED, EXCEPTION, CANCELLED.
| From | Event | To |
|---|---|---|
| ORDER_PLACED | PACKED | PACKED_AT_WAREHOUSE |
| ORDER_PLACED / PACKED_AT_WAREHOUSE | CANCELLED | CANCELLED |
| PACKED_AT_WAREHOUSE | DISPATCHED (driver "Loaded") | IN_TRANSIT |
| IN_TRANSIT | OUT_FOR_DELIVERY | OUT_FOR_DELIVERY |
| IN_TRANSIT / OUT_FOR_DELIVERY | GPS_MILESTONE, ARRIVED_AT_HUB, DEPARTED_HUB | unchanged |
| OUT_FOR_DELIVERY | DELIVERED | DELIVERED |
| ORDER_PLACED … OUT_FOR_DELIVERY | EXCEPTION_RAISED (`exception_type`: DELAY, BREAKDOWN, WEATHER, WAREHOUSE_ISSUE, OTHER) | EXCEPTION (store `resume_status`) |
| EXCEPTION | EXCEPTION_RESOLVED | `resume_status` |
| EXCEPTION | CANCELLED | CANCELLED |
| any non-terminal | NOTE | unchanged |
| DELIVERED / CANCELLED | anything | **rejected: TERMINAL_STATE** |

**DELAYED is derived, not stored.** A late truck is still IN_TRANSIT; storing DELAYED would lose where it is. UI `display_status` priority: `SIGNAL_LOST` > `DELAYED` (past `promised_at` or open DELAY exception) > `current_status`. Map colours use `display_status`.
These statuses are **assumptions** (the memo defines none); keep them in `state_machine.py`.

### 9.3 Schema (Alembic migration 0001 must produce this; timestamps are `timestamptz`, IDs `uuid`)
```sql
locations(                                     -- seeded: 9 hubs (created BEFORE users)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL, name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('WAREHOUSE','HUB','BRANCH','SUPPLIER_SITE')),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  created_at timestamptz NOT NULL DEFAULT now()
);

users(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text UNIQUE NULL,              -- set when AUTH_MODE=firebase
  email text UNIQUE NOT NULL,
  password_hash text NULL,                    -- only for AUTH_MODE=local
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('ADMIN','OPERATOR','VIEWER')),
  branch_id uuid NULL REFERENCES locations(id),   -- optional, for Branch Receiver view
  created_at timestamptz NOT NULL DEFAULT now()
);

suppliers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now()); -- OPTIONAL, minimal

vehicles(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), truck_code text UNIQUE NOT NULL,   -- 'TRK-07'
  driver_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

sim_state(
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sim_now timestamptz NOT NULL, base_warp int NOT NULL DEFAULT 60,
  speed numeric(4,2) NOT NULL DEFAULT 1.0, running boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- sequence tracking_code_seq used to mint monotonic DM-2026-XXXXXX codes
shipments(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_code text UNIQUE NOT NULL,            -- 'DM-2026-000123'
  origin_id uuid NOT NULL REFERENCES locations(id),
  destination_id uuid NOT NULL REFERENCES locations(id),
  supplier_id uuid NULL REFERENCES suppliers(id),
  vehicle_id uuid NULL REFERENCES vehicles(id),
  priority text NOT NULL DEFAULT 'STANDARD' CHECK (priority IN ('STANDARD','RUSH','CRITICAL')),
  product_sku text NOT NULL,                     -- e.g. 'COPY-20LB', 'CARDSTOCK', 'GLOSSY-BROCHURE' (config list)
  quantity_cases int NOT NULL CHECK (quantity_cases > 0),
  weight_kg numeric(10,2) NOT NULL CHECK (weight_kg > 0),
  transport_mode text NOT NULL DEFAULT 'ROAD' CHECK (transport_mode IN ('ROAD','RAIL','AIR','SEA')),
  route_key text NULL,                           -- key into baked routes.json
  promised_at timestamptz NOT NULL,
  planned_distance_km numeric(10,2) NOT NULL,
  expected_ping_seconds int NOT NULL DEFAULT 30 CHECK (expected_ping_seconds > 0),  -- non-sim shipments
  data_source text NOT NULL CHECK (data_source IN ('SIMULATED','MANUAL','DEVICE','API')),
  sim_controlled boolean NOT NULL DEFAULT false,
  current_status text NOT NULL DEFAULT 'ORDER_PLACED' CHECK (current_status IN
    ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION','CANCELLED')),
  resume_status text NULL CHECK (resume_status IS NULL OR resume_status IN ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY')),
  exception_type text NULL CHECK (exception_type IS NULL OR exception_type IN ('DELAY','BREAKDOWN','WEATHER','WAREHOUSE_ISSUE','OTHER')),
  current_lat double precision NULL, current_lng double precision NULL,
  speed_kmh numeric(6,2) NULL, heading_deg numeric(5,2) NULL,
  route_progress_km numeric(10,2) NOT NULL DEFAULT 0,
  deviation_km numeric(8,3) NULL,
  distance_travelled_km numeric(10,2) NOT NULL DEFAULT 0,
  last_telemetry_at timestamptz NULL,            -- recorded_at of newest in-order point (shipment clock)
  telemetry_stale boolean NOT NULL DEFAULT false,
  signal_lost boolean NOT NULL DEFAULT false,
  last_event_at timestamptz NULL,
  last_shipment_seq int NOT NULL DEFAULT 0,
  last_event_hash text NULL,
  delivered_at timestamptz NULL,
  sla_risk_pct smallint NULL CHECK (sla_risk_pct BETWEEN 0 AND 100),
  health_score smallint NULL CHECK (health_score BETWEEN 0 AND 100),
  health_band text NULL CHECK (health_band IN ('HEALTHY','WATCH','AT_RISK')),
  health_reasons jsonb NOT NULL DEFAULT '[]',
  archived_at timestamptz NULL,                  -- demo reset archives; events are never deleted
  created_by uuid NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (origin_id <> destination_id)
);
CREATE INDEX ix_ship_status ON shipments(current_status) WHERE archived_at IS NULL;
CREATE INDEX ix_ship_health ON shipments(health_band) WHERE archived_at IS NULL;
CREATE INDEX ix_ship_priority ON shipments(priority) WHERE archived_at IS NULL;
CREATE INDEX ix_ship_vehicle ON shipments(vehicle_id) WHERE archived_at IS NULL;
CREATE INDEX ix_ship_source ON shipments(data_source, archived_at);
CREATE INDEX ix_ship_active ON shipments(last_telemetry_at)
  WHERE current_status NOT IN ('DELIVERED','CANCELLED') AND archived_at IS NULL;

shipment_events(                               -- immutable, hash-chained audit log
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  shipment_seq int NOT NULL,
  event_type text NOT NULL CHECK (event_type IN
    ('ORDER_PLACED','PACKED','DISPATCHED','GPS_MILESTONE','ARRIVED_AT_HUB','DEPARTED_HUB',
     'OUT_FOR_DELIVERY','DELIVERED','EXCEPTION_RAISED','EXCEPTION_RESOLVED','CANCELLED','NOTE')),
  channel text NOT NULL CHECK (channel IN ('WAREHOUSE_SCAN','GPS_TELEMETRY','OPERATOR','INCIDENT_REPORT','SYSTEM')),
  occurred_at timestamptz NOT NULL,              -- shipment clock (sim clock for SIMULATED)
  recorded_at timestamptz NOT NULL DEFAULT now(),-- wall clock
  lat double precision NULL, lng double precision NULL,
  location_name text NULL,                       -- hub or milestone name
  location_id uuid NULL REFERENCES locations(id),
  status_after text NOT NULL CHECK (status_after IN ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION','CANCELLED')),
  is_late boolean NOT NULL DEFAULT false,
  source text NOT NULL CHECK (source IN ('SIMULATED','MANUAL','DEVICE','API')),
  actor_id uuid NULL REFERENCES users(id),
  actor_label text NULL,
  idempotency_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  prev_hash text NOT NULL,                       -- 'GENESIS' for the first event
  event_hash text NOT NULL,
  UNIQUE (shipment_id, shipment_seq),
  UNIQUE (shipment_id, idempotency_key)
);
CREATE INDEX ix_events_ship_time ON shipment_events(shipment_id, occurred_at);
-- Trigger: RAISE on UPDATE or DELETE of shipment_events (no exceptions).

telemetry_points(                              -- high-volume, NOT hash-chained, prunable
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES shipments(id),
  vehicle_id uuid NOT NULL REFERENCES vehicles(id),
  device_seq bigint NOT NULL,
  recorded_at timestamptz NOT NULL,              -- device/sim time
  received_at timestamptz NOT NULL DEFAULT now(),
  lat double precision NOT NULL, lng double precision NOT NULL,
  speed_kmh numeric(6,2) NULL, heading_deg numeric(5,2) NULL,
  route_progress_km numeric(10,2) NULL, deviation_km numeric(8,3) NULL,
  humidity_pct numeric(5,2) NULL, temp_c numeric(5,2) NULL,
  source text NOT NULL CHECK (source IN ('SIMULATED','MANUAL','DEVICE','API')),
  is_replayed boolean NOT NULL DEFAULT false,
  UNIQUE (shipment_id, vehicle_id, device_seq)
);
CREATE INDEX ix_tele_ship_time ON telemetry_points(shipment_id, recorded_at DESC);
CREATE INDEX ix_tele_received ON telemetry_points(received_at);

rejected_events(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shipment_id uuid NULL REFERENCES shipments(id),
  attempted_event_type text NULL, attempted_payload jsonb NOT NULL,
  reason_code text NOT NULL,     -- INVALID_TRANSITION | FUTURE_TIMESTAMP | TERMINAL_STATE | VALIDATION
  reason_detail text NOT NULL, source text NOT NULL CHECK (source IN ('SIMULATED','MANUAL','DEVICE','API')),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_rejected_ship_time ON rejected_events(shipment_id, received_at DESC);

alerts(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shipment_id uuid NOT NULL REFERENCES shipments(id),
  alert_type text NOT NULL CHECK (alert_type IN
    ('DELAY_RISK','DELAYED','SIGNAL_LOST','EXCEPTION_OPEN','IDLE','ROUTE_DEVIATION','HUMIDITY','DATA_QUALITY')),
  severity text NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
  title text NOT NULL, explanation text NOT NULL, evidence jsonb NOT NULL DEFAULT '{}',
  opened_at timestamptz NOT NULL,                -- set via clock_for(shipment.data_source)
  acknowledged_by uuid NULL REFERENCES users(id), acknowledged_at timestamptz NULL,
  resolved_at timestamptz NULL, resolution text NULL CHECK (resolution IN ('AUTO','MANUAL'))
);
CREATE UNIQUE INDEX ux_alert_open ON alerts(shipment_id, alert_type) WHERE status <> 'RESOLVED';
CREATE INDEX ix_alerts_status_sev ON alerts(status, severity, opened_at DESC);
```
**ER diagram**
```mermaid
erDiagram
  USERS ||--o{ SHIPMENTS : creates
  LOCATIONS ||--o{ SHIPMENTS : origin
  LOCATIONS ||--o{ SHIPMENTS : destination
  SUPPLIERS ||--o{ SHIPMENTS : supplies
  VEHICLES ||--o{ SHIPMENTS : carries
  SHIPMENTS ||--o{ SHIPMENT_EVENTS : has
  SHIPMENTS ||--o{ TELEMETRY_POINTS : has
  VEHICLES ||--o{ TELEMETRY_POINTS : reports
  SHIPMENTS ||--o{ REJECTED_EVENTS : has
  SHIPMENTS ||--o{ ALERTS : raises
```
**Future entities (NOT created in CP1):** `orders`, `products`, `shipment_items` (multi-line manifest), `inventory_levels`, `risk_assessments` (health history), `sustainability_metrics`, `notification_channels`.

### 9.4 Rules
**Hash chain:** `event_hash = sha256(prev_hash + "|" + canonical_json({shipment_id, shipment_seq, event_type, channel, occurred_at, status_after, is_late, source, idempotency_key, lat, lng, payload}))` where `occurred_at` is UTC `%Y-%m-%dT%H:%M:%S.%fZ`, `lat`/`lng` are formatted `f"{round(v,6):.6f}"` (stored rounded), and JSON uses `sort_keys=True, separators=(",", ":")`. `GET /shipments/{id}/integrity` recomputes. `rebuild_projection(shipment_id)` must reproduce the events-derived part of the projection (status, last event) and is tested.

**SLA / delay-risk % (estimate, rule-based):**
`remaining_km = planned_km − route_progress_km`; `eff_speed = max(avg speed over last 10 points, 10 km/h)`; `projected_arrival = clock_now + remaining_km / eff_speed`; `slack_min = promised_at − projected_arrival` (an open EXCEPTION adds an assumed 30 min penalty); `scale = max(15, 0.1 × remaining_minutes)`; `risk% = 100 / (1 + exp(slack_min / scale))`. Slack 0 → 50 %; slack = +2×scale → ~12 %; slack = −2×scale → ~88 %. Corridor disruptions show up as lower speed automatically.

**Health score** (`config/health_rules.yaml`; all thresholds are **assumptions to tune**). Start 100; floor 0; terminal shipments get none.
| Rule | Deduction |
|---|---|
| SLA tier (highest matching only): risk ≥ 50 % / ≥ 80 % / past `promised_at` | −15 / −30 / −40 |
| Telemetry silent > 3× / > 6× expected interval | −20 / −40 and set `signal_lost` at 6× |
| Open EXCEPTION | −20 |
| ≥ 3 rejected events in 24 h (wall-clock `received_at`) | −5 |
Bands: ≥ 80 HEALTHY, 50–79 WATCH, < 50 AT_RISK. `priority=CRITICAL` raises alert severity by one level. `health_reasons` = list of `{rule, points, detail}` plus `recommended_action`.

**Roles:** ADMIN everything + simulator + roles; OPERATOR create shipments, post events, ack alerts; VIEWER read-only. API keys: `SIM_API_KEY`, `INGEST_API_KEY` (machine clients). Provenance `source` is derived from the credential: sim in-process → SIMULATED, user token via normal UI → MANUAL, user token on `/driver` GPS → DEVICE, API key → API. Clients cannot spoof it.

---

## 10. SIMULATION CLOCK & SIMULATOR
**Problem it solves:** with pause, 5x and reset, a plain `now()` would make paused trucks look "signal lost" and delays grow while paused.
- `SimClock(start, base_warp=60, speed)` advances `base_warp × speed` sim-seconds per wall-second; **paused = frozen**. Base 60× means a 3-hour route takes about 3 minutes; 1x / 2x / 5x multiply that.
- For `source=SIMULATED` shipments, timestamps (`recorded_at` of telemetry, `occurred_at` of events, `promised_at`, monitor decisions, future-timestamp check) use the **sim clock**. For MANUAL / DEVICE / API shipments use the wall clock. Implement as `clock_for(source)`.
- Expected telemetry interval for sim shipments = current tick length in sim seconds; stale = silence > 3× that.
- **Tick loop** (1 wall-second): each active sim vehicle advances along its baked polyline by `speed × tick_sim_seconds`, emits one telemetry point through the telemetry service, then the monitor sees it.
- **Controls** `POST /sim/control {action: play|pause|step|speed|reset, speed?}`. `step` = one tick while paused. `reset` = archive all SIMULATED shipments (`archived_at`), auto-resolve their open alerts, delete their telemetry, reseed the scenario (minting new codes from `tracking_code_seq`), reset `sim_state`.
- **Scenarios** `POST /sim/scenario {name, params}`:
  - `i81_snowstorm`: speed ×0.4 for vehicles whose route uses the I-81 corridor for N sim-minutes.
  - `flat_tire`: one vehicle stops N ticks and raises EXCEPTION (BREAKDOWN).
  - `rush_reorder`: spawns a RUSH shipment with a tight `promised_at`.
  - `judge_showcase`: resets and executes a 90 s scripted sequence (rush dispatch → snowstorm → dead-zone → restore).
  - Test scenarios: `duplicate_burst`, `out_of_order`, `invalid_transition` (data-quality demos).
- **Dead zone** `POST /sim/vehicles/{id}/signal {state: lost|restored}`: while lost the vehicle keeps moving and **buffers** points locally (no ingest); monitor flags STALE then SIGNAL_LOST; on restore the sim sends the buffered points as one batch (`buffered=true`, original timestamps, `is_replayed=true`); projection catches up chronologically.
- Default scenario seed: ~12 trucks in mixed states across the 9 hubs.

---

## 11. MAP & ROUTES
### 11.1 Hubs (seed; coordinates approximate, verify)
Scranton, NYC, Stamford, Utica, Albany, Syracuse, Rochester, Buffalo, Nashua.
### 11.2 Real road polylines without a runtime dependency
- `scripts/bake_routes.py` is run **once at dev time**: for each pair of hubs it asks a routing service (e.g., OSRM; **check its usage policy and keep it to a one-off bake**) for a road polyline and writes `backend/app/data/routes.json` (+ reverse routes derived by reversing). Commit the file.
- If routing is unreachable, the same script writes straight **waypoint** polylines (the "offline fallback") so the demo never depends on the network. Each route also carries `distance_km` and a hand-written `corridor_label` (e.g., "I-81 N"); verify highway names.
- Runtime loads `routes.json` at startup. Never call a routing API while demoing.
### 11.3 Rendering
`react-leaflet` + OSM tiles (needs internet; map falls back to a plain list if tiles fail). Truck = `L.divIcon` rotated by `heading_deg`. Interpolation: keep the last two telemetry points per shipment, animate with `requestAnimationFrame`, render about one tick behind. Trail: slice the polyline at `route_progress_km` (solid glowing / dashed remainder). Follow mode: pan to the selected marker each frame. Marker colours by `display_status`; SIMULATED badge in the legend.

---

## 12. API CONTRACT (base `/api`, JSON; errors `{"error":{"code","message","details"}}`)
| Method & path | Auth | Purpose | Success / key errors |
|---|---|---|---|
| GET `/me` | any | current user + role (upserts `users` from Firebase token) | 200 / 401 |
| POST `/auth/login` | none | **local mode only** | 200 / 401 |
| POST `/shipments` | OPERATOR+ | create / dispatch | 201 / 422 |
| GET `/shipments` | any | query: `status, display_status, health, priority, source, driver, sku, origin, destination, q, signal_lost, page, page_size, sort` | 200 |
| GET `/shipments/{id}` | any | detail: projection, SLA risk, health reasons, carbon estimate, route | 200 / 404 |
| GET `/shipments/{id}/events` | any | audit timeline | 200 |
| POST `/shipments/{id}/events` | OPERATOR+ or API key | append audit event (`Idempotency-Key`) | **201**, **200** duplicate, **409**, **422** |
| POST `/telemetry/ingest` | OPERATOR+/DEVICE token or API key | one point or batch ≤ 500 | 202 `{accepted, duplicates, replayed, rejected}` / 422 |
| GET `/shipments/{id}/integrity` | any | verify hash chain | 200 |
| GET `/vehicles` | any | vehicles + current shipment | 200 |
| GET `/alerts` · POST `/alerts/{id}/ack` · `/resolve` | any · OPERATOR+ | alerts | 200 |
| GET `/stats/overview` · `/stats/sustainability` | any | KPIs; `include_simulated` flag | 200 |
| GET `/quality/rejections` | any | rejected events | 200 |
| POST `/stream/ticket` | any | issues 30 s single-use opaque SSE ticket | 200 |
| GET `/stream` | ticket | SSE: `shipment.created`, `shipment.updated`, `telemetry.updated` (coalesced), `alert.created`, `alert.resolved`, `sim.status`, `heartbeat {server_time, sim_time, sim_running, sim_speed, clients}` every 15 s. Auth: `?ticket=...` | stream |
| GET `/ping` | none | round-trip latency probe | 200 |
| POST `/sim/control` · `/sim/scenario` · `/sim/vehicles/{id}/signal` · GET `/sim/status` | ADMIN | simulator | 200 |
| GET `/healthz` | none | liveness + `monitor_last_run_at` | 200 |

Telemetry body example:
```json
{ "vehicle_code": "TRK-07", "device_seq": 1042,
  "recorded_at": "2026-12-17T08:30:00Z",
  "lat": 41.409, "lng": -75.662, "speed_kmh": 78.5, "heading_deg": 12.0,
  "humidity_pct": 48.2, "temp_c": 21.0 }
```
Audit event body: `{event_type, channel, occurred_at, lat?, lng?, location_name?, exception_type?, note?, idempotency_key}`. OpenAPI at `/docs`; export `docs/API.md`.

---

## 13. UI / UX — "CONTROL TOWER" (map-first)
**Look:** dark ops console with paper-cream accents; dense and readable. IBM Plex Sans + JetBrains Mono. Tokens: `--bg #0B1220` · `--surface #121A2B` · `--line #24304A` · `--text #E8ECF4` · `--muted #8A97B0` · `--paper #F3EAD7` · `--healthy #2DD4A7` · `--watch #F5B94A` · `--risk #F0595A` · `--lost #9B8CFF` (pulse) · SIMULATED = hazard-stripe amber badge; DEVICE = solid teal "REAL GPS" badge. Colour is always paired with an icon/text. AA contrast.

**Global states:** Loading = skeleton. Error = inline card + Retry + code. Empty = explanation + action. Connection pill: `LIVE` / `RECONNECTING` / `OFFLINE`, with latency (ms) and connected clients. Nav: Overview, Shipments, Alerts, Sustainability, Ops (admin). Mobile: bottom tabs; tables become cards.

| Page | Components | Filters / search | Actions |
|---|---|---|---|
| **Login** | Firebase email/password + Google button, error text | – | Sign in |
| **Overview (map-first)** | KPI row: Total, In transit, Delivered, **Delayed**, **Needs attention**, **On-time %**; fleet map (status colours, trails); live ticker; Signal Lost strip | source toggle | Click KPI → filtered list; click truck → detail drawer |
| **Shipments** | Board with code, route, SKU, driver, priority, status, health pill, SLA risk %, ETA countdown, last signal, source badge | status, display status, priority, driver, SKU, origin/destination, text search | Open detail, **Dispatch** modal |
| **Shipment detail** | Header + badges; telemetry readout; "Why at risk"; map (covered solid / remaining dashed, follow toggle); audit timeline (late/duplicate/rejected markers, hash ✓); manifest + carbon ESTIMATE; QR (opens `/driver?code=…`) | – | Post event, Verify integrity, Follow |
| **Dispatch modal** | origin, destination, SKU, cases, weight, priority, promised-by | – | Submit → truck spawns (sim) |
| **Alerts** | by severity; explanation + evidence; Data Quality tab (rejected events) | type, severity, status | Ack, resolve |
| **Sustainability** (Tier 1) | SDG 9 / 12 / 13 KPI tiles with formula tooltips and ESTIMATE labels | include simulated | – |
| **Ops** (ADMIN) | Play / Pause / Step / 1x-2x-5x / Reset; scenario buttons; per-vehicle "Kill signal / Restore"; sim clock readout | – | – |
| **/driver** (Tier 1, mobile-first) | Shows shipment from `?code=`; **Start sharing GPS** (`watchPosition`, posts every 5 s, source DEVICE); buttons Loaded, Checkpoint, Delivered; connection state | – | Needs HTTPS |

**Role views (Tier 2):** HQ Control Tower = Overview. Warehouse Dock = shipments ORDER_PLACED/PACKED with Pack/Load buttons. Branch Receiver = inbound shipments for `branch_id` with Confirm Delivery. These are UI presets; the real security is the role claim.

### Wireframe: Overview
```
┌ PAPER TRAIL ────────────────────── [● LIVE 42ms · 3 clients]  Pam ▾ ┐
│ Overview │ ┌Total┐┌InTransit┐┌Delivered┐┌Delayed┐┌Attention┐┌On-time%┐
│ Shipments│ │ 12  ││  7      ││  3      ││  1    ││   2     ││ 91%    │
│ Alerts 3 │ └─────┘└─────────┘└─────────┘└───────┘└─────────┘└────────┘
│ Sustain. │ ┌──────── FLEET MAP  [SIMULATED] ────────┐ ┌ LIVE TICKER ──┐
│ Ops      │ │ ─── solid trail ▶🚚 - - - dashed remain │ │ 10:42 TRK-07  │
│          │ │   ◇ TRK-03 SIGNAL LOST (pulsing)        │ │  passed 50%   │
│          │ └─────────────────────────────────────────┘ │ 10:41 ALERT   │
│          │ ┌ NEEDS ATTENTION ────────────────────────┐ │  TRK-03 lost  │
│          │ │ DM-0009 SIGNAL LOST 3m  health 38  RUSH │ └───────────────┘
└──────────┴─└─────────────────────────────────────────┘
```
### Wireframe: Shipment detail
```
DM-2026-0009  ● IN_TRANSIT · SIGNAL LOST   Health 38 [AT RISK]  SLA risk 83%  [SIMULATED]
Scranton → Syracuse · COPY-20LB · 120 cases · TRK-03 (Driver: Ravi)  ETA 14:00 (late 32m)
┌ TELEMETRY ───────────┐ ┌ MAP: solid covered, dashed remaining, follow [ ] ┐
│ 41.409,-75.662 78km/h│ └──────────────────────────────────────────────────┘
│ I-81 N · hdg 12°     │ ┌ AUDIT TIMELINE ────────────────────────────────────┐
├ WHY AT RISK ─────────┤ │ 13:02 GPS_MILESTONE 50%  (SIMULATED) #5 ✓hash       │
│ −40 Signal lost 6×   │ │ 12:31 DISPATCHED         (WAREHOUSE_SCAN) #4        │
│ −30 SLA risk ≥ 80%   │ │ 11:10 PACKED             #3   09:00 ORDER_PLACED #1 │
└──────────────────────┘ └────────────────────────────────────────────────────┘
 Carbon (ESTIMATE): 14.2 kg   [Verify integrity ✓]   [QR for driver]
```

---

## 14. TECHNOLOGY STACK
| Layer | Choice | Phase |
|---|---|---|
| Frontend | Next.js (App Router) + TypeScript + Tailwind; static-export compatible | **Mandatory** |
| Data fetching | TanStack Query + native `EventSource` hook | Mandatory |
| Map | react-leaflet + OpenStreetMap tiles | Mandatory |
| QR | `qrcode` (generate only; phones scan with the native camera) | Tier 1 |
| Auth | **Firebase Auth** (JS SDK in frontend, `firebase-admin` in backend) + `AUTH_MODE=local` fallback (PyJWT + bcrypt) | Mandatory |
| Backend | Python 3.12, FastAPI, Pydantic v2 | Mandatory |
| ORM / migrations | SQLAlchemy 2.0 + Alembic (psycopg 3) | Mandatory |
| DB | PostgreSQL 16 | Mandatory |
| Background work | asyncio tasks in FastAPI lifespan (monitor, simulator) | Mandatory |
| Tests | pytest + httpx + real Postgres | Mandatory |
| Containers | Docker + docker-compose | Mandatory |
| Hosting | Frontend: Firebase Hosting or Vercel. Backend + Postgres: one managed host (verify free-tier limits and cold starts). Fallback: compose on laptop + screen recording | Optional (P6) |
| CI | GitHub Actions (lint + pytest) | Optional |
| Pandas/NumPy, scikit-learn | – | **Later** |
| LLM / agents | – | **Later** |
| Firestore, RTDB, Cloud Functions, Kafka, Spark, K8s | – | **Do not use in CP1** |

---

## 15. FUTURE-PROOFING (extension points, not features)
| Existing module | How later requirements extend it | Decision to make now |
|---|---|---|
| Audit event log | Inventory in/out, supplier delay stats, ML features | Keep immutable, typed, with `payload jsonb` and global `seq` |
| `suppliers` + `shipments.supplier_id` | Supplier on-time % by grouping shipments | Nullable FK, no scoring code |
| `product_sku` config list | `products`, `shipment_items`, inventory, **stock-out risk** | Keep SKU a validated string from one config file |
| Telemetry service + `telemetry_points` | Route optimisation, ML training on **real** data | Keep schema stable; prune policy configurable |
| Health rules (YAML) + `reasons[]` | Add ML risk as another rule with reasons | Pure function `health(shipment, events, telemetry, clock)` |
| `services/` with typed inputs/outputs | **Agent tools**: `get_shipment`, `list_at_risk`, `explain_health`, `suggest_recovery` for the AI advisor and NL search | Routes call services only |
| Alerts table | Webhooks/Slack/email notifiers; incident reports | Add `notifier` interface later; keep `explanation` human-readable |
| Broker interface | Redis / Postgres NOTIFY, multiple workers | `publish()/subscribe()` abstraction |
| Carbon module + YAML | Consolidation, lane analysis | Isolated `carbon.py` |
| Role claims + `users.branch_id` | Branch-scoped access | Claims `role`, optional `branch` |

Build now: Tier 0 and Tier 1. Extension point only: the rows above. Do not build: anything marked LATER in section 5.

---

## 16. SECURITY, RELIABILITY, TESTING
**Security:** Firebase ID token verification (signature, audience = project id, expiry); role from custom claims; RBAC dependency per route; CORS limited to frontend origin; Pydantic validation; API keys from env; service-account JSON never committed; structured logs with request id, no tokens in logs; rate limiting on ingest and auth-adjacent routes (optional); `/driver` requires sign-in.

**Reliability:** single-transaction writes; row lock; unique constraints; trigger blocks event updates/deletes; `scripts/backup.sh`; `/healthz`; telemetry pruning (keep 24 h, configurable).

**Test plan**
| # | Test | Type |
|---|---|---|
| 1 | Create shipment → shipment + genesis event + tracking code + route | API |
| 2 | State machine table incl. EXCEPTION resume and terminal rejects | unit + API |
| 3 | 20 concurrent events, different keys → serialized, gapless seq, chain verifies | API, real DB |
| 4 | Same idempotency key ×20 in parallel → exactly 1 event | API, real DB |
| 5 | Invalid transition → 409 + `rejected_events`; status unchanged | API |
| 6 | Late event → `is_late`; status/position unchanged | API |
| 7 | Future timestamp → 422 (uses the correct clock per source) | API |
| 8 | Hash chain verify; tampered row (trigger disabled in test) → `first_broken_seq` | unit |
| 9 | Telemetry: duplicate `device_seq` ignored; batch of 500; out-of-order → `is_replayed`, projection not moved back | API |
| 10 | Snap-to-route: progress and deviation correct on a known polyline | unit |
| 11 | Milestone crossing writes exactly one `GPS_MILESTONE` event | integration |
| 12 | SLA risk formula and health bands (edge values) | unit |
| 13 | Sim clock: paused → no stale/delay growth; 5x scales correctly; reset archives, doesn't delete events | integration |
| 14 | Dead-zone: lost → STALE → SIGNAL_LOST alert; restore → batch replayed → alert auto-resolves | integration |
| 15 | Monitor opens each alert once (no duplicates) | integration |
| 16 | SSE delivers `telemetry.updated` coalesced ≤ 1/s; event arrives < 2 s | integration |
| 17 | SSE reconnect → UI shows RECONNECTING → refetch → correct state | manual / Playwright (optional) |
| 18 | RBAC with Firebase claims (token verifier mocked) and local mode; VIEWER can't write; `/sim/*` ADMIN only | API |
| 19 | `rebuild_projection` matches live events-derived fields | unit |

**Minimum acceptance test (must pass before pushing)** `scripts/acceptance.py`: sign in (local mode) → dispatch shipment → PACKED → DISPATCHED → 5 telemetry points (marker moves, trail splits) → duplicate point and duplicate event (no new rows) → invalid DELIVERED (409) → kill signal → STALE → SIGNAL_LOST alert → restore with batch → alert auto-resolves → OUT_FOR_DELIVERY → DELIVERED → integrity valid → SSE client saw `telemetry.updated` and `shipment.updated`.

---

## 17. REPOSITORY & GIT
```
paper-trail/
├── README.md  PLAN.md  CHANGELOG.md  docker-compose.yml  .env.example  .gitignore  Makefile
├── config/            health_rules.yaml  emission_factors.yaml  skus.yaml
├── backend/
│   ├── Dockerfile  pyproject.toml  alembic.ini  alembic/versions/0001_initial.py
│   ├── app/
│   │   ├── main.py  config.py  db.py  security.py  auth_firebase.py  auth_local.py
│   │   ├── models/  schemas/
│   │   ├── api/        auth, shipments, events, telemetry, alerts, stats, stream, sim, vehicles, health
│   │   ├── services/   state_machine.py ingest_events.py ingest_telemetry.py hashchain.py
│   │   │               health.py sla_risk.py alerts.py carbon.py broker.py geo.py routes.py clock.py
│   │   ├── workers/    monitor.py
│   │   ├── simulator/  engine.py scenarios.py deadzone.py
│   │   ├── data/       routes.json
│   │   └── seed.py
│   └── tests/          unit/ api/ integration/
├── frontend/
│   ├── Dockerfile  package.json  firebase.json (optional)
│   └── src/
│       ├── app/(auth)/login
│       ├── app/(console)/{overview,shipments,shipments/[id],alerts,sustainability,ops}
│       ├── app/driver/
│       ├── components/   KpiCard HealthPill SourceBadge Timeline FleetMap TruckMarker Ticker ConnectionPill DispatchModal
│       └── lib/          api.ts sse.ts firebase.ts interpolate.ts format.ts
├── scripts/            bake_routes.py  fake_device.py  set_role.py  acceptance.py  backup.sh
├── docs/               ARCHITECTURE.md  API.md  SDG.md  DEMO.md
└── .github/workflows/ci.yml   (optional)
```
**Git:** trunk-based; `main` always runs; short `feat/<phase>-<thing>` branches; conventional commits; tag `v0.1.0-cp1`.
**Commit sequence (1 commit per phase P0–P7):** `chore(p0): scaffold, schema, seed, baked routes` → `feat(p1): domain core, state machine, hash chain, clock, telemetry + tests` → `feat(p2): auth + core REST API + RBAC + tests` → `feat(p3): sse tickets, coalescing broker, monitor, health, stats` → `feat(p4): simulator engine, scenarios, dead-zone, fake_device` → `feat(p5): control tower UI, map, detail, replay scrubber` → `feat(p6): acceptance gate, driver page, sustainability, backup` → `docs(p7): README, docs, changelog release v0.1.0-cp1`.
**README must contain:** pitch, GIF, prerequisites, `cp .env.example .env`, Firebase setup (or `AUTH_MODE=local`), `docker compose up --build`, seeded logins, how to run the sim, tests, architecture diagram, SDG KPI table, honesty notes (simulated, estimates, tamper-evident), extension points.

---

## 18. ROADMAP (re-sequenced so the UI always has real data)
Effort: S ≈ 5–10 %, M ≈ 15 %, L ≈ 25 % of total build time.
| Phase | Objective | Tasks | Depends | Acceptance | Effort |
|---|---|---|---|---|---|
| **P0 Setup** | Reproducible skeleton | repo, compose, `.env.example`, Alembic 0001 (section 9.3), seed (hubs, vehicles, users), `bake_routes.py` + committed `routes.json`, Firebase project + service account (or `AUTH_MODE=local` first) | – | Fresh clone boots; `/healthz` OK | S |
| **P1 Domain core** | Correct logic before UI | state machine, hash chain, event ingest, telemetry ingest (dedupe, replay, snap-to-route, milestones), `clock.py`, immutability trigger, tests 2–11, 19 | P0 | Tests green incl. concurrency | **L** |
| **P2 API + auth** | Expose core | Firebase verifier + local fallback + RBAC, shipments, events, telemetry, integrity, vehicles, alerts | P1 | Tests 1, 18; curl demo | M |
| **P3 Realtime + monitor** | Live push and detection | broker (coalescing), `/stream/ticket`, `/stream`, `/ping`, health + SLA risk + why-late, 3 s monitor, alerts, stats | P2 | Tests 12, 15, 16 | M |
| **P4 Simulator** | Believable, controllable data | engine, DB `sim_state`, controls, scenarios (`judge_showcase`), dead-zone, seed shipments, `fake_device.py` | P3 | Test 13, 14; all controls work | M |
| **P5 Frontend** | Control tower | tokens, login, overview map + trails, ticker, shipments board, detail + replay scrubber + why-late, dispatch, alerts, ops, states | P3, P4 | Overview updates without refresh | **L** |
| **P6 Tier 1 extras + hardening** | Wow + safety | `scripts/acceptance.py`, connection pill latency/clients, sustainability page, `/driver` page + QR, backup, optional deploy (HTTPS) | P5 | Acceptance passes | M |
| **P7 Docs + submission** | Hand-off | README, docs, screenshots, tag, push, share via form | all | Section 19 checklist | S |

**Cut line (if time runs short):** MUST = P0–P4 + P5 (map with waypoint lines is OK, board, detail, dispatch, ticker, sim controls) + `scripts/acceptance.py` + core tests + README + push. SHOULD = Why-late + recovery card, Audit Replay Scrubber, `judge_showcase`, dead-zone, 3 scenarios, connection latency/clients, sustainability page, `/driver`. COULD = rAF smooth interpolation, CI, deployed URL, Playwright.

### Antigravity prompts (prefix each with "Follow PLAN.md v2 and the Agent Rules.")
- **P0:** "Do Phase P0 only. Scaffold the structure in section 17, docker-compose (Postgres 16, FastAPI backend, Next.js frontend), `.env.example` (includes `AUTH_MODE`, Firebase project id, `SIM_API_KEY`, `INGEST_API_KEY`), Alembic migration 0001 creating exactly the schema in section 9.3 with the immutability trigger and indexes, seeds for the 9 hubs, ~12 vehicles with driver names, and 3 local users (admin/operator/viewer). Write `scripts/bake_routes.py` (OSRM one-off bake with a waypoint fallback) and commit the generated `routes.json`. Add `/healthz`."
- **P1:** "Do Phase P1 only. Implement `state_machine.py` (9.2), `hashchain.py` and event ingest (9.4, 7.5, 8.1), `clock.py` (section 10), telemetry ingest (8.2) with dedupe, replay handling, snap-to-route progress/deviation, milestone events, and `rebuild_projection`. Tests 2–11 and 19 against a real Postgres. No API routes yet."
- **P2:** "Do Phase P2 only. Implement auth: `auth_firebase.py` (verify ID token with firebase-admin, read `role` claim, upsert user by uid) and `auth_local.py`, selected by `AUTH_MODE`; RBAC dependencies; all REST endpoints in section 12 except stream, stats, sim. Thin routes. Tests 1 and 18. Add `scripts/set_role.py`."
- **P3:** "Do Phase P3 only. Broker interface + in-process implementation with telemetry coalescing, `/stream` SSE with heartbeat `{server_time, clients}`, `/ping`, `sla_risk.py` and `health.py` (9.4) reading `config/health_rules.yaml`, monitor loop in lifespan with alert upsert/auto-resolve, `/stats/overview`, `/stats/sustainability` (section 6, carbon labelled ESTIMATE). Tests 12, 15, 16."
- **P4:** "Do Phase P4 only. Simulator engine per section 10: sim clock with pause/step/speed/reset (reset archives, never deletes events), tick loop using baked routes, scenarios (i81_snowstorm, flat_tire, rush_reorder first; forklift_breakdown next), dead-zone buffering with batch replay, `/sim/*` endpoints (ADMIN), a seed of ~12 SIMULATED shipments, and `scripts/fake_device.py` posting to the public telemetry API. Tests 13, 14."
- **P5:** "Do Phase P5 only. Build the Next.js control tower per section 13 and 11.3: tokens, Firebase login, overview map with status-coloured trucks, covered/remaining trails, interpolation, ticker, shipments board with filters, detail page (telemetry readout, why-at-risk, audit timeline, manifest), dispatch modal, alerts, ops page, connection pill with latency/clients. Use TanStack Query + an EventSource hook that refetches on reconnect. Load the map with `ssr:false`. Order: overview → shipments → detail → dispatch → alerts → ops."
- **P6:** "Do Phase P6 only. `/driver` page (shipment from `?code=`, `watchPosition` posting every 5 s as DEVICE, Loaded/Checkpoint/Delivered taps), QR on the detail page, sustainability page, `scripts/acceptance.py` per section 16, backup script, and (optional) a deploy guide that serves HTTPS. Fix bugs found."
- **P7:** "Do Phase P7 only. README per section 17, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/SDG.md` (cite the emission-factor source I provide), `docs/DEMO.md` from section 19. Update `CHANGELOG.md` and prepare v0.1.0-cp1 notes."

---

## 19. DEMO & DEFINITION OF DONE
**Demo (~5 min):** (1) Overview: moving trucks, trails, ticker, SIMULATED banner. (2) Dispatch a RUSH shipment; the truck spawns and moves. (3) Press **I-81 Snowstorm**: trucks slow, SLA-risk climbs, "why at risk" explains. (4) **Kill signal** on one truck: STALE → SIGNAL LOST alert → restore: buffered points replay. (5) Send a duplicate and an invalid event: show 200 duplicate, 409, and the Data Quality tab. (6) **Verify integrity ✓**. (7) Scan the QR on a phone: the **REAL GPS** dot appears (if HTTPS is ready). (8) Sustainability page with ESTIMATE labels. (9) Close with section 15: "Checkpoint 2 plugs into this event log and these service functions."

**Definition of done = the official memo checklist**
- [ ] 01 System does what the memo asks (real-time shipment tracking).
- [ ] 02 Runs end to end as a first version (`docker compose up` → sign in → live shipments).
- [ ] 03 Work committed in Git and pushed to GitHub.
- [ ] 04 Repo shared with coordinators via the form.
- [ ] 05 Built to grow: `docs/ARCHITECTURE.md` explains the extension points (section 15).
- [ ] 06 No work done outside the allotted schedule.
- [ ] Acceptance script passes; CHANGELOG updated; tag `v0.1.0-cp1`.

## 20. RISKS
| Risk | Plan |
|---|---|
| Scope creep from the wishlist | Tiers (section 5) and the cut line; one phase per prompt |
| Map animation eats the time | Start with straight waypoint lines and 1 s jumps; add interpolation after |
| Agent drifts or over-builds | Phase prompts + tests as guardrails; review every diff |
| Phone GPS needs HTTPS | Deployed URL or a tunnel; else skip `/driver` (Tier 1) and say so |
| Firebase unreachable or Java missing for emulator | `AUTH_MODE=local` fallback; pre-create demo accounts |
| Shared venue Wi-Fi hits Auth limits (100 sign-ups/hour/IP) | Pre-create accounts; don't sign up live |
| Map tiles / routing blocked | Baked `routes.json`; tiles degrade to a list |
| Sim clock bugs (paused → stale) | Test 13; use `clock_for(source)` everywhere |
| SSE buffered by proxy | Heartbeats, `X-Accel-Buffering: no`, polling fallback |
| Free-tier cold starts | Wake backend before judging; local fallback |
| Judges doubt simulated data | Labelled everywhere; external ingest proven by `fake_device.py` and the phone |
| Hash chain seen as gimmick | Call it a tamper-evident audit log; show verify + trigger |
| Emission factor challenged | Cite source; ESTIMATE label |

## 21. FINAL DECISION
Build **Paper Trail** on FastAPI + PostgreSQL + Next.js with **Firebase Auth** for identity: audit events and telemetry as two streams, SSE for real time, a simulation clock with controllable scenarios, rule-based explainable health and SLA risk, and SDG KPIs that are measured, not claimed. Firestore is not used; Plan B is documented.

---
## APPENDIX A — QUESTIONS FOR ORGANISERS
1. Exact Checkpoint 1 time window, and judging format (live demo, repo review, both)?
2. Is simulated data acceptable if clearly labelled?
3. Are AI coding tools (Antigravity) and third-party services (Firebase, OSM tiles) allowed?
4. Is a deployed URL required, or is a runnable repo enough?
5. May we do planning before the coding window opens?
6. Team size limits? Can the repo be private and shared with coordinators' GitHub usernames? Which form?
7. Is stable internet guaranteed at the venue?
8. Is a Google Cloud / Firebase billing account permitted (only needed for Plan B)?

## APPENDIX B — ASSUMPTIONS TO VALIDATE
Status list and exception types (9.2); health, SLA and humidity thresholds; baked-route accuracy and corridor labels; hub coordinates; emission factor; base warp 60×; telemetry cadence; Firestore/Auth quotas (re-check pricing pages); hosting free tiers.

## APPENDIX C — TEN DECISIONS TO LOCK BEFORE CODING
1. Firebase for Auth only, Postgres for data — **yes**. 2. `AUTH_MODE=local` fallback — **yes**. 3. SSE, not WebSocket — **yes**. 4. Two streams (events vs telemetry) — **yes**. 5. DELAYED derived, not stored — **yes**. 6. In-process simulator with sim clock — **yes**. 7. Baked routes, no runtime routing — **yes**. 8. Hash chain on events only — **yes**. 9. Deploy for HTTPS now or later — **later (P6)**. 10. Emission factor source — **pick and cite**.

## APPENDIX D — DO NOT BUILD IN CHECKPOINT 1
Firestore / Realtime Database / Cloud Functions · Kafka / Spark / Kubernetes / microservices · LLM or agent features (advisor, NL search) · ML delay prediction · blockchain · stock-out risk · webhooks · multi-line manifests · real carrier integrations · multi-tenant orgs · email/SMS · i18n.
