# Changelog

All notable changes to **Paper Trail** (EXCEPTIONS 2026 · Path 4 · Checkpoint 1) are recorded here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: `0.<checkpoint>.<patch>`; Checkpoint 1 ships as `v0.1.0-cp1`.

## Rules for the agent and for humans
- After **every phase** in `PLAN.md` section 18: tick the planned item, then move it into Added / Changed / Fixed / Security with the phase tag, e.g. `[P1] Telemetry ingest with replay handling`.
- Each phase = one conventional commit.
- Record any deviation from `PLAN.md` under **Changed** with the reason.
- Never record Checkpoint 2/3/4 features until the official memo exists. Ideas belong in `PLAN.md` section 15.
- Simulated or estimated behaviour must be stated plainly (SIMULATED, ESTIMATE).

## [Unreleased]

### Planning history
- **Plan v2:** Firebase Auth chosen for identity (Postgres stays the database; Firestore rejected, see PLAN section 4). Wishlist triaged into tiers. Events and telemetry split into two streams. Simulation clock added. Statuses renamed to ORDER_PLACED → PACKED_AT_WAREHOUSE → IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED (+ EXCEPTION, CANCELLED; DELAYED is derived).
- **Plan v1:** initial blueprint (custom JWT, single event stream).

### Planned (tick off, then move to Added)
**Tier 0 (must)**
- [x] [P0] Repo scaffold, docker-compose (db, backend, frontend), `.env.example` (AUTH_MODE, Firebase project id, API keys)
- [x] [P0] Alembic 0001: users, locations, suppliers, vehicles, shipments, shipment_events, telemetry_points, rejected_events, alerts + indexes + immutability trigger
- [x] [P0] Seed: 9 hubs, ~12 vehicles/drivers, local demo users
- [x] [P0] `scripts/bake_routes.py` + committed `routes.json` (waypoint fallback)
- [x] [P1] State machine (PLAN 9.2) and derived display status
- [x] [P1] Hash chain + integrity verification + `rebuild_projection`
- [x] [P1] Event ingest: transaction, row lock, idempotency, late events, rejections
- [x] [P1] Telemetry ingest: dedupe, batch, replay flag, heading, snap-to-route, milestone events
- [x] [P1] Simulation clock (`clock_for(source)`)
- [ ] [P1] Tests: concurrency, duplicates, invalid transitions, late/replayed data, tamper detection (9 unit/API tests pass on SQLite; Postgres concurrency/trigger test pending Docker/PG16)
- [x] [P2] Firebase ID-token verification + role claims + `AUTH_MODE=local` fallback + RBAC
- [x] [P2] REST: shipments (with filters), events, telemetry ingest, integrity, vehicles, alerts
- [x] [P3] Broker with telemetry coalescing + `/stream/ticket` + SSE `/stream` + heartbeat + `/ping`
- [x] [P3] Stats: overview KPIs
- [ ] [P4] Simulator: persisted `sim_state`, clock controls (play/pause/step/1x-2x-5x/reset), tick loop, seed shipments, `fake_device.py`
- [x] [P5] Control tower UI: map with moving trucks and trails, ticker, shipments board + filters, detail + audit timeline, dispatch modal, alerts, ops
- [x] [P5] Firebase login in the frontend; connection pill; empty/loading/error states; SIMULATED badges
- [ ] [P6] `scripts/acceptance.py` end-to-end gate

**Tier 1 (should)**
- [ ] [P3] Health score + SLA risk % + "Why is this late?" recovery card + signal-lost/delay alerts with auto-resolve
- [ ] [P4] Dead-zone simulation with buffered replay
- [ ] [P4] Disaster injector: `i81_snowstorm`, `flat_tire`, `rush_reorder`, `judge_showcase`
- [x] [P5] Audit-log replay scrubber on shipment detail
- [ ] [P6] Marker rotation by heading; connection latency and client count
- [x] [P6] `/driver` page (real device GPS, stage taps) + QR on shipment detail (needs HTTPS)
- [x] [P6] Sustainability page: SDG 9/12/13 KPIs (carbon labelled ESTIMATE)
- [ ] [P6] Backup script (`scripts/backup.sh`)

**Tier 2 (could)**
- [ ] Smooth rAF marker interpolation · CI · deployed URL · Playwright

**Release**
- [ ] [P7] README, docs/ARCHITECTURE.md, API.md, SDG.md (emission-factor source cited), DEMO.md
- [ ] [P7] Tag `v0.1.0-cp1`, push, share repo with coordinators via the form

### Added
- [P5/P6] Built Next.js App Router frontend in `frontend/` (`overview`, `shipments`, `shipments/[id]`, `alerts`, `ops`, `sustainability`, `login`, `driver`) with dark ops theme, Leaflet corridor map (`ssr: false`), covered/remaining trails, heading-rotated truck markers, live ticker, audit replay scrubber, deterministic "Why at risk / recommended action" card, QR driver handoff, and dual-mode API + interactive in-browser mock simulation engine (`NEXT_PUBLIC_MOCK_MODE=true`).
- [P0/P1/P2/P3] Implemented `docker-compose.yml`, `.env.example`, `Makefile`, `config/*.yaml`, `scripts/bake_routes.py` (`backend/app/data/routes.json` with 72 routes), `alembic/versions/0001_initial.py` (PostgreSQL 16 DDL + immutability trigger), `seed.py`, domain services (`state_machine.py`, `hashchain.py`, `clock.py`, `geo.py`, `routes.py`, `carbon.py`, `sla_risk.py`, `health.py`, `broker.py`, `ingest_events.py`, `ingest_telemetry.py`), auth (`auth_local.py`, `auth_firebase.py`, `security.py`, `scripts/set_role.py`), and FastAPI REST + SSE routers (`/api/*`).

### Changed
- Started with the Next.js frontend (`frontend/`) ahead of backend P0–P4 against the Section 12 API contract per user request.

### Fixed
- _nothing yet_

### Security
- _nothing yet_

### Known limitations (keep honest; update as things change)
- Shipment data is SIMULATED unless entered manually or sent by a real device or API client.
- Carbon figures are estimates from placeholder factors until a source is cited in `docs/SDG.md`.
- SLA risk and health scores are transparent rules with assumed thresholds, not machine learning.
- Hash chain is tamper-evident, not tamper-proof.
- In-process broker and simulator: single API worker only.
- Statuses and thresholds are assumptions pending organiser clarification.
- Phone GPS requires an HTTPS origin.

### LATER (not in Checkpoint 1; extension points only)
- Stock-out risk, AI recovery advisor, natural-language search, webhooks/notifications, multi-line manifests, ML delay prediction, route optimisation.

## [0.1.0-cp1] - TBD
_Checkpoint 1 release notes go here at submission._
