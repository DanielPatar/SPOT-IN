# Spot-In

Web marketplace connecting event organizers with malls, venues and space owners in **DKI Jakarta** (all times WIB).
This repository is the **course pilot MVP** described in [`docs/PRD.md`](docs/PRD.md) (v1.3); how it is built is in [`docs/DESIGN.md`](docs/DESIGN.md). Rules for
contributors and coding agents are in [`AGENTS.md`](AGENTS.md); requirement status lives in
[`docs/features.json`](docs/features.json).

**Status: Builds 1–3 in place** (PRD §14). All seven demo scenarios pass end to end in Playwright:
D1 venue onboarding, D2 search and enquiry, D3 quotes and revisions, D4 backup quote, agreement and
sandbox deposit, D5 documents, balance, event page and QR check-in, D6 post-event window and release,
D7 cancellations. Per-requirement status is in `docs/features.json`.

Also built (PRD v1.3, see [`docs/DESIGN.md`](docs/DESIGN.md)):

- **Venue catalog** (`/katalog`): DKI Jakarta open spaces with floor plans (denah) and a budget-tier
  estimate, imported from `data/katalog/openspace-dki.csv`; catalog venues also show up in area search.
- **Event discovery** (`/jelajah`): live event pages that organizers opt in, by area, with a map.
  Off by default (`EVENT_DISCOVERY`).
- **Google sign-in**: optional, shown only when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are set.

Production: <https://spot-in-kapsel.vercel.app> (Vercel + Supabase, see [Deployment](#deployment)).

## Stack

- Next.js 16 (App Router, server actions) + TypeScript strict
- PostgreSQL 16 with PostGIS, pg_trgm, btree_gist — data, availability, distance and fuzzy search (no separate search engine)
- SQL migrations in `db/migrations`, queries with [postgres.js](https://github.com/porsager/postgres)
- Bahasa Indonesia only, every string in `messages/id.json` (next-intl); ESLint fails on literal JSX strings
- Leaflet + OpenStreetMap tiles; Nominatim geocoding once on save
- Tailwind CSS 4 + Radix UI components, Plus Jakarta Sans
- Payments through an adapter: the built-in sandbox simulator (a Xendit test-mode adapter is planned; live keys are refused)
- Vitest (unit + integration on a real database) and Playwright + axe (end to end, accessibility)

## Run it locally

Requirements: Node 22, PostgreSQL 16 with PostGIS (or Docker).

```bash
npm install
cp .env.example .env              # defaults work for local development
./scripts/local-db.sh             # or: docker compose up -d postgres
npm run db:migrate
npm run db:seed                   # demo actors and venues (refuses to run in the pilot environment)
npm run catalog:import            # optional: DKI open-space catalog
npm run demo:photos               # optional: stock photos for listings without real photos (--clear removes)
npm run dev                       # http://localhost:3000
```

Seeded logins (password `spotin-demo-2026`): `admin@spot-in.test` (TOTP secret
`JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`, add it to an authenticator app), `rina@spot-in.test`,
`sari@spot-in.test`, `venue.selatan@spot-in.test`, `venue.barat@spot-in.test`, `venue.kemang@spot-in.test`. `budi@spot-in.test` is invited but not signed up, ready for D1.
Emails are written to the outbox; read them at `/dev/mail` (not available in the pilot environment).

## Tests and checks

```bash
npm run lint && npm run typecheck
npm test                  # unit + integration (needs the spotin_test database)
npm run build && npm run e2e   # D1–D7 in Chromium against the demo seed (spotin_e2e database)
npm run pii-scan          # FR-M38-04: no blocked fields or NIK/card-like numbers
npm run db:seed:perf && npm run perf:search   # 5,000 spaces / 50,000 calendar entries; prints p50/p95
```

## Environments and pilot safety

- `APP_ENV`: `development`, `test`, `demo`, `pilot`. The demo clock (FR-M38-10) exists only in `demo`/`test`.
- The server refuses to start when `PILOT_MODE` is not `on` or a non-test payment key is configured (FR-M38-07).
- `REGISTRATION_MODE`: `invite` (default) limits sign-up to the Admin's invite list; `open` lets anyone sign up.
  Pilot safeguards stay on either way. Production checklist: [`docs/ops/public-launch.md`](docs/ops/public-launch.md).
- Seed scripts refuse the `pilot` environment; demo and pilot data live in separate databases (FR-M38-06).
- Scheduled work (deadlines, holds, reminders, daily admin email) runs from a PostgreSQL job table on the
  application clock. A long-lived Node server ticks every 30 s; hosts can also call `POST /api/cron/tick`
  with `Authorization: Bearer $APP_SECRET`. On Vercel, see [Deployment](#deployment).
- Pilot data deletion: see [`docs/pilot-deletion.md`](docs/pilot-deletion.md).

## Deployment

- **App:** Vercel, region `hnd1` (Tokyo), live at <https://spot-in-kapsel.vercel.app>.
- **Database:** Supabase PostgreSQL, region `ap-northeast-1` (Tokyo). Setup, connection strings and
  pooler notes: [`docs/ops/database.md`](docs/ops/database.md).
- **Jobs:** the in-process ticker cannot run on serverless, so set `DISABLE_JOB_TICKER=1`. `vercel.json`
  calls `GET /api/cron/tick` once a day (23:00 UTC); set `CRON_SECRET` so Vercel sends it as the bearer token.
- **Secrets** (`DATABASE_URL`, `APP_SECRET`, `SMTP_URL`, `CRON_SECRET`, S3 and Google keys) live in the
  Vercel project settings, never in the repo. Opening sign-up: [`docs/ops/public-launch.md`](docs/ops/public-launch.md).
- **CI** (`.github/workflows/ci.yml`): lint, typecheck, unit/integration, build, e2e, PII scan, `npm audit`, gitleaks.

## Code map

| Path | What |
|---|---|
| `src/lib` | Config and pilot guard, app clock, business days, time zones, money, permissions, masking, pricing, jobs |
| `src/adapters` | Email, storage, virus scan, geocoder, payments — every external call goes through these |
| `src/server` | Domain services (one file per module group); framework-free and covered by integration tests |
| `src/web` | Session, server actions and view helpers |
| `src/app` | Pages and API routes (Bahasa Indonesia slugs) |
| `src/components` | Shared UI components (`ui/` holds the base kit) |
| `src/i18n`, `messages` | next-intl setup and the `id.json` message catalog |
| `db/migrations` | Schema, reference data (holiday calendar from the SKB lists, search synonyms), search index |
| `scripts` | Migrate, seed, catalog import, job tick, PII scan, perf and pilot-deletion tools |
| `data/katalog` | Open-space catalog CSV; floor-plan files go in `public/denah/<slug>.*` |
| `tests`, `e2e` | Vitest integration tests; Playwright D1–D7 |
| `docs` | PRD, review, design docs, ops runbooks, mockups |
