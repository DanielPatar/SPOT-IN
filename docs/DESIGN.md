# Spot-In — Design Document

| | |
|---|---|
| **Product** | Spot-In — web marketplace connecting event organizers with malls, venues and open spaces in **DKI Jakarta**, with event pages, free registration and public event discovery |
| **Implements** | [`docs/PRD.md`](PRD.md) **v1.3** (2 Dec 2026). The PRD is the source of truth; if this document and the PRD disagree, the PRD wins |
| **Code described** | `main` after `aec0ea0` plus branch `fitur/jakarta-wib-pembayaran` (Jakarta city/kecamatan dropdowns, WIB only, checkout-style payment page, `INV-` receipts) |
| **Live** | <https://spot-in-kapsel.vercel.app> — Vercel (`hnd1`, Tokyo) + Supabase PostgreSQL (`ap-northeast-1`, Tokyo) |
| **Status** | Living document. Builds 1–3 merged; D1–D7 pass in Playwright; post-course additions (catalog, redesign, open registration, Jelajah acara, Nego harga, Jakarta-only) built |
| **Date** | 2 December 2026 |
| **Replaces** | The two 6 November documents: the technical design (old `docs/DESIGN.md`) and the architecture review (`docs/DESIGN-v2.md`, now in [`docs/archive/DESIGN-v2.md`](archive/DESIGN-v2.md)). Their content is merged here and brought up to date |
| **Related** | [`AGENTS.md`](../AGENTS.md), [`docs/features.json`](features.json), [`docs/ops/database.md`](ops/database.md), [`docs/ops/public-launch.md`](ops/public-launch.md), [`docs/pilot-deletion.md`](pilot-deletion.md), [`docs/demo-video-plan.md`](demo-video-plan.md) (in the project space) |

This document describes **how** the PRD is built: product scope as built, the business workflow, the
architecture and deployment, the data model, state machines, money and payments, time, permissions,
security, the UI and brand system, integrations, financial risks and the testing approach. Line references
of the form `path:line` in sections copied from the November architecture review point at the code as it
was on 6 November; file names are still valid, line numbers may have moved. ⚠️ marks carried over from
that review flag points the product owner has not yet confirmed.

---

## Contents

1. [Product overview and objectives](#1-product-overview-and-objectives)
2. [What changed since the November design](#2-what-changed-since-the-november-design)
3. [Business workflow](#3-business-workflow)
4. [Architecture and deployment](#4-architecture-and-deployment)
5. [Data model](#5-data-model)
6. [State machines](#6-state-machines)
7. [Money handling](#7-money-handling)
8. [Payments: checkout page and simulator](#8-payments-checkout-page-and-simulator)
9. [Location and time: DKI Jakarta, WIB](#9-location-and-time-dki-jakarta-wib)
10. [Catalog, event discovery and price negotiation](#10-catalog-event-discovery-and-price-negotiation)
11. [Permissions model](#11-permissions-model)
12. [Localization](#12-localization)
13. [Generated documents (PDF)](#13-generated-documents-pdf)
14. [Security and privacy](#14-security-and-privacy)
15. [UI and brand system](#15-ui-and-brand-system)
16. [External connections and integrations](#16-external-connections-and-integrations)
17. [Financial risks and mitigation](#17-financial-risks-and-mitigation)
18. [Testing strategy](#18-testing-strategy)
19. [Build status](#19-build-status)
20. [Review checklist](#20-review-checklist)
21. [Risks, known gaps and open questions](#21-risks-known-gaps-and-open-questions)
22. [Appendix: code map](#appendix-code-map)

---

## 1. Product overview and objectives

- **What it is:** a responsive web marketplace in Bahasa Indonesia. **Venue operators** (malls, halls,
  outdoor sites in DKI Jakarta) list spaces with specs, a map pin, rate cards and an availability calendar.
  **Event organizers** search, shortlist and send one enquiry to several venues, negotiate versioned quotes
  (including a proposed price, "Nego harga"), accept one, click-accept a pilot agreement and pay a deposit and
  balance on a checkout-style page that runs in **test mode**. A confirmed booking can get an **event page**
  where **attendees** register for free and get a QR pass; the organizer checks them in. **Visitors** browse
  live events by area on a map ("Jelajah acara") when the organizer opts the page in. After the event a
  72-hour post-event window runs and a **simulated release** settles the money in a double-entry ledger. A
  **catalog** of DKI open spaces with floor plans and budget tiers helps organizers who are still exploring.
  A single **Spot-In Admin** role (TOTP 2FA) verifies operators, approves listings, resolves problems and
  edits settings.
- **Problem solved:** booking event space runs on WhatsApp, PDFs and phone calls; organizers can't compare
  availability and prices, venues waste time on low-quality enquiries and manual quoting, and event
  registration is disconnected from the booking (PRD §1.1).
- **Context:** a student course project (Group 4 Kapsel), now open to the public in production
  (`REGISTRATION_MODE=open`). **Pilot mode is still always on**: no real money (the server refuses to start
  with a live payment key), every booking is a non-binding practice booking, every PDF carries a PILOT
  watermark, event pages are `noindex`, and no ID, tax, bank or card data is collected (`AGENTS.md`).
- **Market:** DKI Jakarta only. Cities are the five administrative cities plus Kepulauan Seribu; areas are
  kecamatan; every time is WIB (PRD v1.3 §1.5).

| ID | Objective (PRD §3.1) | How the design supports it |
|---|---|---|
| PG1 | Enquiry → quote → revision → acceptance → agreement → deposit → **Confirmed** → balance, without leaving Spot-In | §3 workflow, §4.2 sequences, §6 booking state machine |
| PG2 | One enquiry to several venues, quotes compared side by side | Enquiry fan-out (≤ 5 per send, ≤ 10 open per event), comparison PDF |
| PG3 | Confirmed booking → event page → registration → QR pass → check-in | Event-page sequence (§4.2), §10.2 discovery |
| PG4 | ≥ 1 real venue sends a real quote | Operational, not provable in code |
| PG5 | No sensitive personal data; every user accepted the pilot notice | No such columns, `scripts/pii-scan.ts`, `consent_records`, §8.4 no card/bank inputs |
| PG6 | Fees, PPN, deposit/balance, hold, release and refunds reconcile to the Rupiah | Integer-Rupiah math, append-only ledger, `reconcile()` (§7, §17) |

---

## 2. What changed since the November design

| Area | November (PRD v1.2) | Now (PRD v1.3) | Where in code |
|---|---|---|---|
| Builds | Build 1 merged, Build 2 on a branch, Build 3 planned | Builds 1–3 merged (PR #4, #6); D1–D7 pass | `e2e/d1-d2`, `d3-d4`, `d5-d7` |
| Hosting | Not chosen (Q21) | Vercel Hobby (`hnd1`) + Supabase (`ap-northeast-1`), S3-compatible Supabase Storage, Vercel Cron daily + `/api/cron/tick` | `vercel.json`, `docs/ops/database.md` |
| Access | Invite-only | `REGISTRATION_MODE=open` in production | `src/lib/config.ts`, `docs/ops/public-launch.md` |
| Location | WIB/WITA/WIT per property, free-text city | DKI city + kecamatan dropdowns, WIB only | `src/lib/jakarta.ts`, `src/components/JakartaCitySelect.tsx`, `src/server/listings.ts`, `src/server/orgs.ts` |
| Payments UI | Radio list of "uji" methods and three simulate buttons | Checkout page: bank VA + copy + how-to-pay, QRIS image, e-wallet, saved test card, "Saya sudah membayar" | `src/app/pemesanan/[id]/bayar/[requestId]/page.tsx`, `src/components/PayMethodPicker.tsx`, `src/adapters/payments.ts` |
| Receipt numbers | `PILOT-XXXX-00001` | `INV-XXXX-YYYYMM-00001`, credit notes `CN-…` | `receiptNumber()` in `src/server/bookings.ts` |
| Discovery | Unlisted event pages only | Opt-in "Jelajah acara" (`EVENT_DISCOVERY=on`, `event_pages.listed`) | `src/app/jelajah`, `listedEvents()` |
| Negotiation | Revision comments | Optional proposed total + deal-stage indicator | `requestRevision()` in `src/server/quotes.ts`, messages `deal.*` |
| Catalog | — | `catalog_venues` with floor plans, photos, budget tiers | `db/migrations/007`, `008`, `src/server/catalog.ts`, `/katalog` |
| Look | Green design system from `docs/mockups` | Peerspace-style, purple brand, pin logo | `src/app/globals.css`, `src/components/HeroStage.tsx` |
| Sign-in | Email + password, magic link | Plus optional Google sign-in | `src/server/google.ts` |
| Photos | Venue uploads only | Uploads resized in the browser (≤ 4 MB), optional illustrative stock photos labelled "Foto ilustrasi" | `spaces.demo_photo_url`, `scripts/demo-photos.ts` |

---

## 3. Business workflow

**Intent:** turn a fragmented, chat-based process into one auditable loop — *find a space → agree a price →
commit (agreement + deposit) → prepare (documents, balance, event page) → run the event → settle* — where
every deadline is enforced by the system on the application clock and every Rupiah is traceable in a
ledger. In the pilot the loop is a realistic rehearsal: money and agreements are simulated, so venues and
organizers can practise the flow without legal or financial risk (PRD §1.2, decision #12).

Step ownership below follows the role matrix in PRD §4.3 and `src/lib/permissions.ts:10-38`; ⚠️ owner to
confirm the business intent wording.

```mermaid
flowchart TD
    subgraph admin["Spot-In Admin (TOTP 2FA)"]
      a1(["Start: invite pilot user"])
      a2{"Operator verified and space approved?"}
      a3["Resolve reported problem: release as is or adjust"]
    end
    subgraph venue["Venue operator: Owner / Staff / Viewer"]
      v1["Sign up, property with map pin, spaces, rate cards, required documents"]
      v2["Submit spaces for review"]
      v3["Read enquiry, place tentative hold"]
      v4["Draft quote"]
      v5{"Staff author and total at or above approval threshold?"}
      v6["Owner approves quote"]
      v7["Accept pilot agreement (second)"]
      v8["Review required documents"]
    end
    subgraph org["Organizer: Owner / Member"]
      o1["Search, shortlist, send enquiry to up to 5 spaces"]
      o2{"Quote acceptable?"}
      o3["Request revision"]
      o4["Accept quote and pilot terms"]
      o5["Accept pilot agreement (first)"]
      o6["Pay deposit (sandbox)"]
      o7["Upload documents, pay balance (sandbox)"]
      o8["Publish unlisted event page, check attendees in"]
    end
    subgraph sys["Spot-In system: jobs on the app clock"]
      s1["Booking created, booking hold on the dates"]
      s2{"Agreement by both and deposit paid before the deadline?"}
      s3["Confirmed: hold becomes booked"]
      s4(["Lapsed: dates released, payments refunded (simulated)"])
      s5["Event end: 72 h post-event window"]
      s6{"Problem open?"}
      s7(["Settled: simulated release to venue payable"])
    end
    subgraph att["Attendee: event-page link only"]
      t1["Register, confirm by email link"]
      t2(["QR pass, checked in at the event"])
    end

    a1 --> v1 --> v2 --> a2
    a2 -->|no, with reason| v1
    a2 -->|yes, spaces searchable| o1
    o1 --> v3 --> v4 --> v5
    v5 -->|yes| v6 --> o2
    v5 -->|no| o2
    o2 -->|no| o3 --> v4
    o2 -->|yes| o4 --> s1 --> o5 --> v7 --> o6 --> s2
    s2 -->|yes| s3
    s2 -->|no| s4
    s3 --> o7 --> v8 --> s5
    s3 --> o8 --> t1 --> t2 --> s5
    s5 --> s6
    s6 -->|yes| a3 --> s7
    s6 -->|no| s7
```

Not drawn (to keep the main path readable): cancellation by the organizer (Owner) or the venue (Owner) at
any point between Confirmed and the event, and the venue's no-show record on an event day — see sequence B8.
Backup quotes on held dates — see B5.

---

## 4. Architecture and deployment

**Production deployment (Dec 2026).** The app runs on **Vercel** (project on the team member's personal
account, deployed from the personal mirror `DanielPatar/SPOT-IN` of the private org repo; function region
`hnd1`, Tokyo). The database is **Supabase PostgreSQL** in `ap-northeast-1` (Tokyo) through the session
pooler with `sslmode=require`; files go to Supabase Storage through its S3-compatible endpoint
(`STORAGE_DRIVER=s3`). Scheduled jobs run through `/api/cron/tick` (Vercel Cron daily, optional external
scheduler every 5 minutes). Email goes through SMTP (`EMAIL_DRIVER=smtp`). The diagrams below were drawn for
a single Node server in November; on Vercel the same components run as serverless functions and the
in-process ticker is replaced by the cron route.

### 4.1 Component and deployment diagrams

**Component view.** One Next.js 16 application (App Router, React 19, server actions, TypeScript strict)
running in one Node 22 process, backed by one PostgreSQL 16 database with PostGIS, pg_trgm, btree_gist,
citext and unaccent. There is no separate API service, queue broker or search engine: background work is a
`jobs` table polled on the application clock, and search is SQL. Data access is raw SQL through
[postgres.js](https://github.com/porsager/postgres) (`src/lib/db.ts`); the schema is five hand-written SQL
migrations (`db/migrations/001`–`005`, applied by `scripts/migrate.ts`). Every external call goes through
`src/adapters/*` (rule in `AGENTS.md`).

```mermaid
flowchart LR
    browser(["Browser<br/>organizer, venue member, attendee, Admin"])

    subgraph app["Next.js 16 app - one Node 22 process"]
      pages["Pages and layouts<br/>src/app (Bahasa Indonesia slugs)"]
      actions["Server actions<br/>src/web/actions/*"]
      routes["Route handlers<br/>src/app/api/*"]
      services["Domain services<br/>src/server/*.ts<br/>accounts, orgs, listings, calendar, search,<br/>enquiries, messaging, quotes, bookings,<br/>lifecycle, event-pages, ledger, admin"]
      core["Platform core - src/lib<br/>config + pilot guard, app clock, money,<br/>business days, permissions, jobs, audit,<br/>rate limit, masking, PDF"]
      adapters["Adapters - src/adapters<br/>payments, email, storage, scanner, geocoder"]
      ticker["Job ticker<br/>src/instrumentation.ts, every 30 s"]
    end

    db[("PostgreSQL 16<br/>PostGIS, pg_trgm, btree_gist")]
    store[("File storage<br/>local disk or S3-compatible")]
    clam["ClamAV clamd<br/>TCP 3310"]
    smtp["SMTP email provider"]
    nomi["Nominatim geocoder"]
    google["Google OAuth / OIDC"]
    tiles["OSM tile server"]
    sim["Payment simulator<br/>in-process"]
    cron["External scheduler<br/>optional"]
    uptime["Uptime monitor"]

    browser -->|"HTTPS: pages, server actions (forms)"| pages
    browser -->|"HTTPS GET: files, PDFs, CSV, messages poll"| routes
    browser -->|"map tiles, direct from browser"| tiles
    pages --> services
    actions --> services
    routes --> services
    ticker -->|"tick(): claim due jobs"| services
    cron -->|"POST /api/cron/tick, Bearer APP_SECRET"| routes
    uptime -->|"GET /api/health"| routes
    services --> core
    services -->|"SQL over TCP (postgres.js pool, max 10)"| db
    core --> db
    services --> adapters
    adapters -->|"put/get objects, SigV4"| store
    adapters -->|"INSTREAM scan on upload"| clam
    adapters -->|"send mail after outbox insert"| smtp
    adapters -->|"geocode once on property save"| nomi
    services -->|"code exchange + userinfo"| google
    adapters -->|"createCharge"| sim
    sim -.->|"HMAC-signed callback, handled in-process"| services
```

| Component | Responsibility | Evidence |
|---|---|---|
| Pages (`src/app`) | Server-rendered screens for venue (`/venue/*`), organizer (`/acara/*`, `/enquiry/*`, `/pemesanan/*`), attendee (`/e/[slug]`, `/kartu/*`), admin (`/admin/*`) | `src/app/**/page.tsx` |
| Server actions (`src/web/actions`) | Parse forms, resolve the session (`actor()`), call one service, map errors to catalog messages | `src/web/action.ts:12-29` |
| Route handlers (`src/app/api`) | File/PDF/CSV downloads, Google OAuth, payment webhook, cron tick, health | 15 `route.ts` files |
| Domain services (`src/server`) | All business rules and permission checks; framework-free; covered by Vitest integration tests on a real DB | `tests/*.test.ts` |
| Platform core (`src/lib`) | Pilot guard, app clock, integer-Rupiah math, business days, role tables, job queue, audit, rate limiter | `src/lib/*.ts` |
| Adapters (`src/adapters`) | Only place that talks to external systems; drivers switch by env (`EMAIL_DRIVER`, `STORAGE_DRIVER`, `SCANNER_DRIVER`, `GEOCODER_DRIVER`) | `src/lib/config.ts:14-30` |

**Deployment & access boundary.** ⚠️ No hosting provider, region, network layout or TLS terminator is chosen
yet (PRD §15.3 **Q21**; README describes only local and CI runs; `docker-compose.yml` is for development).
The diagram shows what the code requires; the zone placement of the database, storage and ClamAV is an
assumption to confirm.

```mermaid
flowchart TB
    att["Attendee<br/>no org role, from any network"]
    orgu["Organizer Owner / Member<br/>from any network"]
    ven["Venue Owner / Staff / Viewer<br/>from any network"]
    adm["Spot-In Admin<br/>from any network"]
    ops["Hosting scheduler / uptime monitor"]
    prov["Payment provider<br/>not connected yet, Q22"]

    subgraph public["Public Internet - publicly accessible (host and TLS: Q21, not chosen)"]
      web["Next.js app over HTTPS<br/>all pages, server actions, /api/*"]
      hook["/api/payments/webhook<br/>no session, HMAC header"]
      tick["/api/cron/tick<br/>no session, Bearer APP_SECRET"]
      health["/api/health<br/>no auth"]
    end

    subgraph private["Private to the app - assumed, confirm with Q21"]
      pg[("PostgreSQL 16 + PostGIS")]
      obj[("S3-compatible bucket")]
      av["ClamAV clamd"]
    end

    subgraph saas["Third-party services - public internet"]
      g["Google accounts"]
      n["Nominatim"]
      m["SMTP provider"]
      osm["OSM tiles"]
    end

    att -->|"event-page link, email magic link or verified account"| web
    orgu -->|"email + password, magic link, or Google sign-in"| web
    ven -->|"email + password, magic link, or Google sign-in"| web
    adm -->|"same login + TOTP 2FA required for /admin"| web
    prov -.->|"HMAC-signed callback"| hook
    ops --> tick
    ops --> health
    web --> pg
    web --> obj
    web --> av
    web --> g
    web --> n
    web --> m
    att -.->|"browser loads tiles"| osm
    orgu -.-> osm
    ven -.-> osm
```

| Entry point | Who | Login method (from code) | Gate |
|---|---|---|---|
| All pages and server actions | Organizer, venue member, attendee | Email + password (argon2), email magic link, optional Google sign-in (consumer Google accounts, OIDC `openid email profile`); session cookie `spotin_session` (httpOnly, SameSite=Lax, `secure` when `APP_URL` is https, 30-day max age, idle revoke after `session_idle_days` = 30) | Invite-only sign-up (`pilot_invites` or `ADMIN_EMAILS`); verified email required for enquiry, quote, accept, pay, register (`src/server/access.ts:42-46`); role checks per action (`src/lib/permissions.ts`) |
| `/e/[slug]` (event page), `/kartu/[token]` (pass), `/s/[token]` (shared shortlist) | Anyone with the link | None to view; registering creates a quick-attendee account confirmed through an emailed link | Unguessable random slug/token; `noindex`, `robots.txt` disallows `/` |
| `/admin/*` | Spot-In Admin | Same login **plus** TOTP enrolled and passed in this session (`src/web/session.ts:36-41`) | `is_admin` flag (set when the sign-up email is in `ADMIN_EMAILS`); no network restriction ⚠️ |
| `/api/payments/webhook` | Payment provider (today: never called; the simulator calls the handler in-process) | HMAC-SHA256 `x-callback-signature` keyed with `APP_SECRET` | Signature check, dedupe on `(provider, event_id)` |
| `/api/cron/tick` | External scheduler (optional; the in-process ticker also runs) | `Authorization: Bearer $APP_SECRET`, constant-time compare | — |
| `/api/health` | Uptime monitor | None | Returns env name and pilot flag |
| `/dev/mail` | Developers | Session | 404 in `pilot` |

⚠️ **Login-method compliance gap.** The skill's standard requires **Apps Gateway SSO** or **Company Google
OAuth** on every entry point. Spot-In uses email/password, magic links and consumer Google sign-in for
external users, and the same methods (+ TOTP) for its Admin. For a public marketplace whose users are
outside the company this may be intended, but it is a deviation that needs an explicit decision (open
question 3).

### 4.2 Sequence diagrams and system boundaries

Conventions: `box` = system boundary (blue = Spot-In, yellow = external). **Green `rect` = financial-asset
flow** (payment, refund, ledger posting, settlement). `alt` = role-based or state-based differences. All
times come from the application clock (`src/lib/clock.ts`). Major use cases follow the PRD demo script D1–D7
(PRD §13.1) — ⚠️ owner to confirm that these are the "major" flows.

**B1. Venue onboarding and listing review (D1)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Admin as Spot-In Admin
      actor Owner as Venue Owner
    end
    box rgb(210,230,255) Spot-In
      participant App as Next.js actions and services
      participant DB as PostgreSQL
    end
    box rgb(255,245,205) External
      participant Mail as Email adapter (outbox, SMTP)
      participant Geo as Nominatim
      participant AV as ClamAV
    end

    Admin->>App: invitePilotUser(email, roleHint)
    Note over App: requireAdminPage - is_admin and TOTP passed in this session
    App->>DB: insert pilot_invites, auth_tokens, audit_log
    App->>Mail: invitation email
    Owner->>App: signUp(invited email, password, pilot notice, 18+)
    App->>DB: users, consent_records (terms, privacy, pilot_notice)
    App->>Mail: verification link
    Owner->>App: createOrganization(venue_operator) and saveProperty(address, pin)
    App->>Geo: geocode once on save (1 req/s, cached in geocode_cache)
    App->>DB: properties.geo (pin is the source of truth)
    Owner->>App: createSpace, setRateCard, addSpacePhotos
    App->>AV: scan each upload, then resize to WebP
    App->>DB: spaces, rate_cards, add_ons, files
    Owner->>App: submitForVerification, submitSpace
    App->>DB: organizations.verification_status = pending, spaces.status = in_review
    Admin->>App: verifyOrganization(method, note) then approveSpace
    alt operator verified and pin present
      App->>DB: spaces.status = published, audit_log
      App-->>Owner: notification and email "space approved"
    else not verified or no pin
      App-->>Admin: error listings.operatorNotVerified or listings.pinRequired
    end
```

**B2. Search, shortlist, enquiry fan-out and tentative hold (D2)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Org as Organizer (Owner or Member)
      actor Staff as Venue Owner or Staff
      actor Anyone as Anyone with a share link
    end
    box rgb(210,230,255) Spot-In
      participant App as Next.js actions and services
      participant DB as PostgreSQL
      participant Jobs as jobs table
    end

    Org->>App: searchSpaces(q, dates, filters, near me)
    App->>DB: one SQL query - filters, availability anti-join on calendar_entries, PostGIS distance, trigram + full-text on search_doc, synonyms
    App-->>Org: list and map results
    Org->>App: createShortlist, addToShortlist, createShareLink
    Anyone->>App: GET /s/[token] (view only, logged out)
    Org->>App: sendEnquiries(event, up to 5 spaces, answers)
    Note over App: requireVerified, rate limit 30 per hour, advisory lock per org - max 10 open per event, 20 new per day
    App->>DB: enquiries (one open per event and space), threads, response_deadline_at = 2 business days
    App->>Jobs: enquiry.reminder (24 h and 4 h before), enquiry.expire
    Staff->>App: markViewed, postMessage (contacts masked before confirmation)
    Staff->>App: placeTentativeHold(enquiry, days 1 to 14)
    alt dates free (exclusion constraint calendar_no_overlap)
      App->>DB: calendar_entries kind = tentative_hold, expires_at
      App->>Jobs: hold.expire, hold.expiring
    else overlap
      App-->>Staff: calendar.holdConflict
    end
    alt role = Viewer
      Note over Staff,App: Viewer can read enquiries but respond, hold and quote return a permission error
    end
```

**B3. Quote, approval threshold, revision and acceptance (D3)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Staff as Venue Staff
      actor VOwner as Venue Owner
      actor Org as Organizer
    end
    box rgb(210,230,255) Spot-In
      participant Q as quotes.ts
      participant B as bookings.ts
      participant DB as PostgreSQL
      participant Jobs as jobs table
    end

    Staff->>Q: draftQuote(enquiry) - prefilled from rate card and mandatory add-ons
    Staff->>Q: updateDraft(lines, schedule, validity)
    Note over Q: quoteTotals - integer Rupiah, half-up per line, pricing_snapshot frozen
    Staff->>Q: submitQuote
    alt Staff author and venueTotal at or above approval_threshold
      Q->>DB: quotes.status = pending_approval
      Q-->>VOwner: approval needed
      VOwner->>Q: approveQuote (or returnQuote with comment)
    else Owner author or below threshold
      Note over Q: sent directly
    end
    Q->>DB: in one transaction - lock quote, supersede previous version, status = sent, is_backup if dates held by others
    Q->>Jobs: quote.expire at valid_until
    Org->>Q: requestRevision(general and per-line comments)
    Staff->>Q: v2 draft, submit - organizer sees the line diff
    Org->>Q: comparison PDF across venues (GET /api/documents/compare)
    Org->>B: acceptQuote(v2, acceptPilotTerms)
    rect rgb(216,245,216)
      B->>DB: BEGIN, SELECT quote FOR UPDATE (must be sent)
      B->>DB: release own tentative hold, insert booking (reference BK-nnnn)
      B->>DB: insert booking_hold ranges - exclusion constraint makes concurrent acceptances fail
      B->>DB: payment_requests (deposit + Spot-In fee, or one full payment), agreements = generating, COMMIT
    end
    alt overlap error
      B-->>Org: quotes.datesJustTaken, venue notified
    else committed
      B->>Jobs: booking.deposit_deadline, payment reminders (D-3, D-1, D-0), booking.balance_issue
      B-->>Org: booking workspace, agreement PDF generated
    end
```

**B4. Pilot agreement, sandbox deposit, webhook and confirmation (D4, D5 balance)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Org as Organizer (Owner or Member)
      actor Ven as Venue Owner or Staff
    end
    box rgb(210,230,255) Spot-In
      participant B as bookings.ts
      participant L as ledger.ts
      participant DB as PostgreSQL
      participant Jobs as jobs table
    end
    box rgb(255,245,205) Payment provider (simulator today)
      participant Pay as Payment adapter
    end

    Org->>B: acceptAgreement(tick, typed full name)
    B->>DB: agreements.status = accepted_by_organizer, acceptances JSON, audit_log
    Ven->>B: acceptAgreement(tick, typed full name)
    B->>DB: agreements.status = accepted_by_both, PDF regenerated with acceptance page
    Org->>B: startPayment(request, method test_va / test_qris / test_ewallet / test_card)
    rect rgb(216,245,216)
      B->>Pay: createCharge(reference, amount, method, expiresAt)
      Pay-->>B: providerRef SIM-uuid, test instructions
      B->>DB: payments status = pending
      Org->>B: simulatePayment(paid) - test mode only
      B->>Pay: build callback, HMAC-SHA256 with APP_SECRET
      Pay-->>B: handleCallback(payload, signature)
      B->>DB: insert payment_webhooks ON CONFLICT (provider, event_id) DO NOTHING
      alt signature bad
        B-->>Pay: rejected (401 on the HTTP route)
      else duplicate event id
        B-->>Pay: duplicate, nothing applied
      else new event
        B->>DB: BEGIN, UPDATE payments SET paid WHERE status IN (pending, expired)
        B->>DB: payment_requests = paid
        B->>L: post(held <- organizer_paid, amount)
        B->>DB: receipt INV-XXXX-YYYYMM-nnnnn (counter upsert), COMMIT
      end
    end
    B->>DB: maybeConfirm - BEGIN, SELECT booking FOR UPDATE
    alt agreement accepted_by_both and deposit or full paid
      B->>DB: status = confirmed (balance_due or fully_paid), booking_hold becomes booked
      B->>Jobs: cancel deposit_deadline, schedule readiness D-7 and D-3, event_start, event_end
      B-->>Org: booking confirmed, competing enquiries and backup quotes told
    else still missing a step
      Note over B: stays pending_agreement_and_deposit
    end
    Jobs->>B: booking.balance_issue (7 days before balance due)
    B->>DB: payment_requests kind = balance (ON CONFLICT DO NOTHING), status = balance_due
    Note over Org,B: the balance is paid with the same startPayment and callback path, then status = fully_paid
```

**B5. Lapse and backup quote on held dates (D4)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Sari as Organizer B (backup holder)
      actor Rina as Organizer A
    end
    box rgb(210,230,255) Spot-In
      participant Q as quotes.ts
      participant B as bookings.ts
      participant DB as PostgreSQL
      participant Jobs as jobs table
    end

    Note over Rina,DB: Rina accepted - booking_hold on the dates, deposit not yet paid
    Q->>DB: venue sends Sari a quote - conflicts() finds the hold, is_backup = true
    Q-->>Sari: "Dates currently on hold", Accept disabled (acceptBlocker = quotes.datesHeld)
    alt Rina's booking confirms
      B->>DB: expireBackupsForBooking - backup quote expired, reason dates_booked
      B-->>Sari: quote_dates_booked
    else deposit deadline passes (demo clock +4 days)
      Jobs->>B: booking.deposit_deadline
      rect rgb(216,245,216)
        B->>DB: BEGIN, UPDATE bookings SET lapsed WHERE status = pending_agreement_and_deposit
        B->>DB: release calendar entries, void agreement, cancel open requests, expire pending payments
        B->>DB: refundAllPaid - ledger refunds <- held, credit notes, COMMIT
      end
      B->>Q: onHoldsReleased(space, ranges)
      Q->>DB: extend backup valid_until to at least 2 business days after release
      Q-->>Sari: quote_backup_acceptable - first acceptance wins atomically (B3)
    end
    opt deposit arrives after the lapse
      B->>DB: try to re-insert booked ranges
      alt dates still free
        B->>DB: booking back to balance_due, confirmed_at set
      else taken
        rect rgb(216,245,216)
          B->>DB: refundAllPaid (late deposit), notify both sides
        end
      end
    end
```

**B6. Event page, registration, pass and check-in (D5)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Org as Organizer (Owner or Member)
      actor Att as Attendee
    end
    box rgb(210,230,255) Spot-In
      participant EP as event-pages.ts
      participant DB as PostgreSQL
      participant Jobs as jobs table
    end
    box rgb(255,245,205) External
      participant Mail as Email
    end

    Org->>EP: saveEventPage(event, sessions per booked day, capacity, up to 3 questions)
    Note over EP: needs a confirmed booking of the same org, capacity at most space max_capacity, sessions inside booked hours, ID-number questions rejected
    Org->>EP: publishEventPage (cover required)
    EP->>DB: event_pages.status = live, random slug, noindex
    EP->>Jobs: event_page.close at last session start, event_page.end
    Att->>EP: register(slug, session, name, email, 18+, pilot notice)
    Note over EP: rate limit 10 per hour per page and IP
    EP->>DB: BEGIN, free expired pending seats, UPDATE event_sessions SET taken = taken + 1 WHERE taken < capacity
    EP->>DB: insert registration status = pending (unique per session and email), COMMIT
    alt logged-in verified user with the same email
      EP->>DB: confirmRegistration - pass with 192-bit token, number P-nnnn-nnnn
    else new or unverified email
      EP->>Mail: quick-attendee link (verifies email, confirms registration)
      EP->>Jobs: registration.expire after 2 h
      Att->>EP: click link - confirmRegistration
    end
    EP-->>Att: pass_issued email with link /kartu/token (QR)
    Org->>EP: open /kartu/token from the QR, or the attendee list
    alt viewer is a member of the organizer org
      EP->>DB: UPDATE passes SET checked_in WHERE status = issued, check_in_log
      Org->>EP: undoCheckIn within 5 minutes (logged)
    else holder
      EP-->>Att: full pass
    else anyone else
      EP-->>Att: first name and event title only
    end
    alt role = Owner
      Org->>EP: attendee CSV export (org audit logged)
    else role = Member
      Note over Org,EP: export returns permission error
    end
```

**B7. Post-event window, problem report and simulated release (D6)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor Side as Organizer or venue member
      actor Admin as Spot-In Admin
    end
    box rgb(210,230,255) Spot-In
      participant LC as lifecycle.ts
      participant L as ledger.ts
      participant DB as PostgreSQL
      participant Jobs as jobs table
    end

    Jobs->>LC: booking.event_start - status in_progress
    Jobs->>LC: booking.event_end
    LC->>DB: status = post_event_window, window end = event end + 72 h
    LC->>Jobs: booking.release at 10:00 property time, next business day after the window
    opt problem reported inside the window
      Side->>LC: reportProblem(description, up to 5 photos)
      LC->>DB: booking_problems status = open
      LC-->>Admin: problem_reported
    end
    Jobs->>LC: booking.release
    alt open problem exists
      LC->>DB: status = on_hold
      Admin->>LC: resolveProblem(release_as_is or adjusted amount, note)
      LC->>DB: booking_problems resolved, then releaseJob runs if it was due
    end
    rect rgb(216,245,216)
      LC->>DB: BEGIN, UPDATE bookings SET settled, settlement JSON WHERE status IN (post_event_window, on_hold)
      LC->>L: refundAmount(adjustment) if adjusted - refunds <- held, credit note
      LC->>L: venue_payable <- held (venue kept minus commission)
      LC->>L: spotin_commission <- held (10% of ex-PPN amount kept)
      LC->>L: spotin_fee <- held (organizer fee paid), audit_log, COMMIT
    end
    LC->>DB: settlement statement PDF (watermarked), CSV from ledger rows
    LC-->>Side: booking_released with simulated venue payable
```

**B8. Cancellation by organizer or venue, and no-show (D7)**

```mermaid
sequenceDiagram
    box rgb(235,235,235) Users
      actor OOwner as Organizer Owner
      actor VOwner as Venue Owner
    end
    box rgb(210,230,255) Spot-In
      participant LC as lifecycle.ts
      participant L as ledger.ts
      participant EP as event-pages.ts
      participant DB as PostgreSQL
    end

    alt organizer cancels (Owner only, booking confirmed, balance_due or fully_paid)
      OOwner->>LC: organizerCancellationFigures - shown on screen
      Note over LC: tier from policy_snapshot by days before first day, retained = (100% - tier) x venue total, refund = max(0, venue paid - retained), fee refunded only within 24 h of confirmation and at least 14 days out
      OOwner->>LC: cancelByOrganizer(reason, expectedRefund)
      alt figures changed since shown
        LC-->>OOwner: cancel.figuresChanged
      else same figures
        rect rgb(216,245,216)
          LC->>DB: BEGIN, booking cancelled_by_organizer, release dates, cancel open requests
          LC->>L: refunds <- held (refund), credit notes
          LC->>L: venue_payable, spotin_commission, spotin_fee <- held, COMMIT
        end
      end
    else venue cancels (Owner only, also before confirmation)
      VOwner->>LC: cancelByVenue(reason)
      rect rgb(216,245,216)
        LC->>DB: BEGIN, booking cancelled_by_venue, void agreement if not accepted by both
        LC->>L: refundAllPaid - everything including the Spot-In fee, COMMIT
      end
    else venue records no-show (Owner, on an event day)
      VOwner->>LC: recordNoShow - treated as organizer cancellation that day, expectedRefund check skipped
    end
    LC->>EP: cancelPagesForBooking - page cancelled, registrants notified
    LC->>DB: onHoldsReleased - backup quotes on the dates become acceptable
    alt role = Organizer Member or Venue Staff / Viewer
      Note over OOwner,LC: booking.cancel permission is Owner only, others get a permission error
    end
```

### 4.3 Queue and data storage for transactions

All transactional state lives in **one PostgreSQL database**. There is no message broker: the "queue" is
the `jobs` table, claimed with `FOR UPDATE SKIP LOCKED` and run when `run_at <= ` the application clock
(`src/lib/jobs.ts:37-66`). Money exists only as **integer Rupiah rows** — no real funds move in the pilot
(`src/adapters/payments.ts:5-11`).

```mermaid
flowchart LR
    subgraph writers["Writers (all in the Next.js process)"]
      act["Server actions<br/>organizer / venue / admin"]
      hook["Webhook handler<br/>handleCallback"]
      jobsrv["Job handlers<br/>src/server/jobs.ts"]
    end

    subgraph pg["PostgreSQL - single source of truth"]
      cal[("calendar_entries<br/>EXCLUDE no overlap")]
      bk[("bookings<br/>status machine")]
      pr[("payment_requests<br/>UNIQUE booking, kind")]
      pay[("payments<br/>UNIQUE provider_ref")]
      wh[("payment_webhooks<br/>UNIQUE provider, event_id")]
      rc[("receipts + receipt_counters")]
      led[("ledger_entries<br/>append-only trigger")]
      jq{{"jobs<br/>UNIQUE unique_key"}}
      aud[("audit_log<br/>append-only trigger")]
    end

    act -->|"acceptQuote: booking + booking_hold + requests, one tx"| bk
    act --> cal
    act -->|"startPayment: pending charge"| pay
    hook -->|"insert raw callback, dedupe"| wh
    hook -->|"paid: payment + request + ledger + receipt, one tx"| led
    hook --> rc
    hook --> pr
    act -->|"cancellation: status + refunds + ledger, one tx"| led
    jobsrv -->|"lapse, release: guarded UPDATE + ledger, one tx"| led
    jobsrv --> bk
    act -->|"schedule deadlines (upsert by unique_key)"| jq
    jq -->|"tick every 30 s or /api/cron/tick"| jobsrv
    act --> aud
    jobsrv --> aud
    jobsrv -->|"failure: retry after 60 s, failed after 3 attempts"| jq
```

**Ledger accounts.** Each `ledger_entries` row moves `amount` from `credit_account` to `debit_account`
(`src/server/ledger.ts:4-24`). Arrows below point from the credited to the debited account:

```mermaid
flowchart LR
    paid["organizer_paid<br/>sandbox money in"]
    held["held<br/>Spot-In holds it"]
    vp["venue_payable<br/>simulated payout"]
    com["spotin_commission"]
    fee["spotin_fee"]
    ref["refunds<br/>simulated, with credit notes"]

    paid -->|"payment paid"| held
    held -->|"release or cancellation: venue kept minus commission"| vp
    held -->|"10% of ex-PPN amount the venue keeps"| com
    held -->|"organizer fee kept"| fee
    held -->|"lapse, cancellation, problem adjustment, late deposit on taken dates"| ref
```

**Booking state machine as implemented** (`src/server/bookings.ts`, `src/server/lifecycle.ts`):

```mermaid
stateDiagram-v2
    [*] --> pending_agreement_and_deposit: acceptQuote
    pending_agreement_and_deposit --> confirmed: agreement by both and deposit paid
    pending_agreement_and_deposit --> balance_due: confirmed with balance already issued
    pending_agreement_and_deposit --> fully_paid: confirmed with full payment
    pending_agreement_and_deposit --> lapsed: deposit_deadline job
    pending_agreement_and_deposit --> cancelled_by_venue: venue Owner
    lapsed --> balance_due: late deposit, dates still free
    confirmed --> balance_due: balance_issue job
    balance_due --> fully_paid: balance paid
    confirmed --> in_progress: event_start job
    balance_due --> in_progress: event_start job
    fully_paid --> in_progress: event_start job
    in_progress --> post_event_window: event_end job
    post_event_window --> settled: release job, no open problem
    post_event_window --> on_hold: release job, problem open
    on_hold --> settled: Admin resolves, release runs
    confirmed --> cancelled_by_organizer: organizer Owner
    balance_due --> cancelled_by_organizer: organizer Owner
    fully_paid --> cancelled_by_organizer: organizer Owner
    in_progress --> cancelled_by_organizer: venue records no-show
    confirmed --> cancelled_by_venue: venue Owner
    balance_due --> cancelled_by_venue: venue Owner
    fully_paid --> cancelled_by_venue: venue Owner
    settled --> [*]
    lapsed --> [*]
    cancelled_by_organizer --> [*]
    cancelled_by_venue --> [*]
```

Differences from PRD §9.2 (AGENTS.md: "if code and PRD disagree, the PRD wins"): the code goes
`on_hold → settled` directly (PRD: `on_hold ⇄ post_event_window`); `event_end` also moves bookings that
never reached `in_progress`; a `lapsed` booking can come back on a late deposit (PRD §12.1 describes this);
registrations have a `pending` state the PRD machine lacks; payments never use the `created` state; and an
`expired` payment can still become `paid` (`src/server/bookings.ts:235`). ⚠️ owner to decide whether the PRD
or the code changes (open question 12).

- **Transaction ownership** (inferred from code — ⚠️ owner to confirm; there is one deployable, so
  "ownership" means the module that writes the rows):

| Data | Owning module (writer) | Other writers |
|---|---|---|
| `calendar_entries` | `calendar.ts` (blocks, tentative holds) | `bookings.ts` (booking hold, booked, lapse), `lifecycle.ts` (cancellation release) |
| `quotes` | `quotes.ts` | `bookings.ts` (accepted) |
| `bookings` | `bookings.ts` (create → confirmed, lapse, balance) | `lifecycle.ts` (in_progress → settled, cancellations, at-risk) |
| `payment_requests`, `payments`, `payment_webhooks`, `receipts` | `bookings.ts` | `lifecycle.ts` (refunds, cancellation) |
| `ledger_entries` | `ledger.ts#post` | called only from `bookings.ts` and `lifecycle.ts` |
| `event_sessions.taken`, `registrations`, `passes` | `event-pages.ts` | — |
| `jobs` | `lib/jobs.ts` | every module schedules/cancels by `unique_key` prefix |

- **Upstream systems with access:** only the Next.js process (one DB role from `DATABASE_URL`) reads or
  writes these tables. Views over the data: organizer and venue members of the booking see its workspace,
  receipts, statement and `reconcile()` result (`src/server/bookings.ts:463-486`); the Admin sees the sandbox
  ledger with reconciliation per booking (`src/app/admin/buku-besar/page.tsx`). No reporting replica, export
  job or BI tool exists in the code. ⚠️ Who has direct production DB access (FR-M38-06 "named team members,
  logged") is not in the repo.
- **Data movement:** no data leaves PostgreSQL except generated PDFs (to file storage), emails (to the SMTP
  provider) and user downloads. The payment provider only receives reference, amount, method and expiry.
- **Failure & recovery:**

| Failure | What happens | Recovery | Evidence |
|---|---|---|---|
| Crash inside a money transaction (accept, payment, lapse, cancel, release) | PostgreSQL rolls back the whole transaction | Re-run the action or the job; guarded `UPDATE … WHERE status …` makes payment, lapse and release safe to repeat | `bookings.ts:54-86, 234-242, 342-352`, `lifecycle.ts:257-268` |
| Crash after the transaction, before notifications / PDF | State is correct, a notification or PDF is missing | Agreement PDF retried by job (3 attempts, then Admin alert); receipt and statement PDFs are only logged ⚠️ | `bookings.ts:114-133, 245-251`, `lifecycle.ts:270-276` |
| Job handler throws | Job set back to `pending`, retried after 60 s; `failed` after 3 attempts | ⚠️ No alert or dashboard for `failed` jobs | `lib/jobs.ts:56-62` |
| Process dies while a job is `running` | Row stays `running` forever — never retried | ⚠️ No reaper; a missed `booking.deposit_deadline` or `booking.release` would never fire | `lib/jobs.ts:43-55` |
| Webhook stored but processing throws | Raw row kept with `processed_at` null; a provider retry is answered `duplicate` and not processed | ⚠️ No re-processing of unprocessed webhooks | `bookings.ts:212-229` |
| SMTP failure | `email_outbox.status = failed` | ⚠️ No resend; in-app notification still exists | `adapters/email.ts:27-33` |
| Database loss | — | ⚠️ PRD §8 requires a daily backup kept 7 days and one tested restore; not in the repo (depends on Q21) | — |
| Reconciliation mismatch | Shown on the booking workspace and the Admin ledger page | Manual; ⚠️ PRD §8 alert on reconciliation failure not implemented | `ledger.ts:41-61` |

---

## 5. Data model

Conventions: UUID primary keys, `timestamptz` instants, integer Rupiah, append-only ledger and audit tables,
hand-written SQL migrations `db/migrations/001`–`008` applied by `scripts/migrate.ts`. Since v1.3 every
property's `timezone` is `Asia/Jakarta` and `city`/`area` hold canonical DKI city and kecamatan names (§9).

### 5.0 Tables added after November

| Migration | Change | Purpose |
|---|---|---|
| `006_review_fixes.sql` | Fixes from the architecture review (concurrency and money safety) | §17 |
| `007_catalog.sql` | `catalog_venues` (slug, name, region, category, area, max pax, power, loading dock, facilities, hours, transit, `budget_level` 1–4, budget note, contacts, source URL, `floorplan_path`) + region and trigram indexes | M40 catalog (§10.1) |
| `008_discovery_and_photos.sql` | `catalog_venues.photo_url/photo_credit/photo_page`; `event_pages.listed boolean default false`; `spaces.demo_photo_url` | Catalog photos, Jelajah acara opt-in, illustrative photos |

The detailed per-table schema below comes from the November review (migrations 001–005) and is still
accurate for those tables, except: `properties.timezone` is now always `Asia/Jakarta`, and receipt numbers
are `INV-…`/`CN-…`.

### Schema overview

57 tables in five migrations: `001_core.sql` (Build 1, 37 tables), `002_reference_data.sql` (holiday
calendar 2026–2027 from the SKB 3 Menteri lists, search synonyms), `003_search_doc.sql` (search text +
triggers + indexes), `004_quotes_bookings_payments.sql` (Build 2, 10 tables) and
`005_event_and_after.sql` (Build 3, 10 tables + booking columns). Conventions:

- Keys are random UUIDs (`gen_random_uuid()`); append-only logs use `bigserial`.
- Money is `bigint` integer Rupiah; rates are basis points (`*_bps`). Arithmetic is half-up per line
  (`src/lib/money.ts`).
- Timestamps are `timestamptz` written from the **application clock**, except the `default now()` columns
  of `settings`, `jobs.created_at` and `geocode_cache`.
- Database-enforced invariants: `calendar_no_overlap` EXCLUDE constraint (`001_core.sql:361`), append-only
  triggers on `audit_log`, `org_audit_log` and `ledger_entries`, `check (taken <= capacity)` on
  `event_sessions`, partial unique indexes for one open enquiry per (event, space), one open invite per
  email and one active registration per (session, email).
- Field descriptions below are inferred from code and comments — ⚠️ owner to confirm. Ownership per table
  group is the module named in each group.

**Identity, organizations and listings**

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : has
    USERS ||--o{ CONSENT_RECORDS : gives
    USERS ||--o{ AUTH_TOKENS : receives
    USERS ||--o{ MEMBERSHIPS : holds
    ORGANIZATIONS ||--o{ MEMBERSHIPS : has
    ORGANIZATIONS ||--o{ ORG_INVITES : sends
    ORGANIZATIONS ||--o{ ORG_AUDIT_LOG : logs
    ORGANIZATIONS ||--o| PROPERTIES : "operates (one)"
    ORGANIZATIONS ||--o| TAX_SETTINGS : has
    PROPERTIES ||--o{ SPACES : contains
    PROPERTIES ||--o{ ADD_ONS : offers
    SPACES ||--o| RATE_CARDS : "priced by"
    SPACES ||--o{ RATE_SEASONS : "season prices"
    SPACES ||--o{ CALENDAR_ENTRIES : "blocks and holds"
    SPACES ||--o{ QUOTE_TEMPLATES : has
    ORGANIZATIONS ||--o{ SHORTLISTS : keeps
    SHORTLISTS ||--o{ SHORTLIST_ITEMS : lists
    SPACES ||--o{ SHORTLIST_ITEMS : "listed in"
    SHORTLISTS ||--o{ SHARE_LINKS : "shared by"
    USERS {
        uuid id PK
        citext email UK
        text password_hash
        boolean is_admin
    }
    ORGANIZATIONS {
        uuid id PK
        text kind
        text verification_status
        bigint approval_threshold
    }
    MEMBERSHIPS {
        uuid user_id PK
        uuid org_id PK
        text role
    }
    PROPERTIES {
        uuid id PK
        uuid operator_id FK
        geography geo
        text timezone
    }
    SPACES {
        uuid id PK
        uuid property_id FK
        text status
        text cancellation_policy
    }
    CALENDAR_ENTRIES {
        uuid id PK
        uuid space_id FK
        tstzrange during
        text kind
        timestamptz released_at
    }
```

**Enquiries, quotes, bookings and money**

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ EVENTS : organizes
    EVENTS ||--o{ EVENT_FILES : attaches
    EVENTS ||--o{ ENQUIRIES : "sent as"
    SPACES ||--o{ ENQUIRIES : receives
    ENQUIRIES ||--|| THREADS : "discussed in"
    THREADS ||--o{ MESSAGES : contains
    THREADS ||--o{ THREAD_READS : "read by"
    ENQUIRIES ||--o{ QUOTES : "versions"
    QUOTES ||--o| BOOKINGS : "accepted as"
    BOOKINGS ||--|| AGREEMENTS : has
    BOOKINGS ||--o{ PAYMENT_REQUESTS : "deposit, balance or full"
    PAYMENT_REQUESTS ||--o{ PAYMENTS : "paid by"
    PAYMENTS ||--o{ RECEIPTS : "receipt and credit notes"
    BOOKINGS ||--o{ LEDGER_ENTRIES : "money moves"
    BOOKINGS ||--o{ CALENDAR_ENTRIES : "booking hold or booked"
    BOOKINGS ||--o{ BOOKING_DOCUMENTS : checklist
    BOOKING_DOCUMENTS ||--o{ BOOKING_DOCUMENT_VERSIONS : uploads
    BOOKINGS ||--o{ BOOKING_PROBLEMS : "reported"
    BOOKINGS {
        uuid id PK
        text reference UK
        uuid quote_id FK
        text status
        timestamptz deposit_due_at
        jsonb settlement
    }
    QUOTES {
        uuid id PK
        uuid enquiry_id FK
        int version
        text status
        jsonb totals
        jsonb pricing_snapshot
    }
    PAYMENT_REQUESTS {
        uuid id PK
        uuid booking_id FK
        text kind
        bigint amount
    }
    PAYMENTS {
        uuid id PK
        uuid request_id FK
        text provider_ref UK
        text status
        bigint refunded_amount
    }
    LEDGER_ENTRIES {
        bigint id PK
        uuid booking_id FK
        text debit_account
        text credit_account
        bigint amount
    }
    PAYMENT_WEBHOOKS {
        bigint id PK
        text provider
        text event_id
        boolean signature_ok
    }
```

**Event pages, registration and passes**

```mermaid
erDiagram
    EVENTS ||--o| EVENT_PAGES : "promoted by"
    BOOKINGS ||--o{ EVENT_PAGES : "basis for"
    EVENT_PAGES ||--o{ EVENT_SESSIONS : "one per booked day"
    EVENT_PAGES ||--o| PASS_COUNTERS : numbers
    EVENT_SESSIONS ||--o{ REGISTRATIONS : takes
    USERS ||--o{ REGISTRATIONS : registers
    REGISTRATIONS ||--o| PASSES : issues
    PASSES ||--o{ CHECK_IN_LOG : logs
    EVENT_PAGES {
        uuid id PK
        uuid event_id FK
        uuid booking_id FK
        text slug UK
        text status
    }
    EVENT_SESSIONS {
        uuid id PK
        uuid page_id FK
        int capacity
        int taken
    }
    REGISTRATIONS {
        uuid id PK
        uuid session_id FK
        citext email
        text status
    }
    PASSES {
        uuid id PK
        uuid registration_id FK
        text token UK
        text status
    }
```

Tables with no FK relationships drawn: `settings`, `holiday_calendar`, `audit_log`, `jobs`, `rate_limits`,
`geocode_cache`, `search_synonyms`, `pilot_invites`, `files`, `saved_replies`, `reports`, `notifications`,
`email_outbox`, `receipt_counters`, `contact_messages` (several reference `users` or `organizations`; see
the field tables).

### Platform and operations tables

Settings, holiday calendar, audit, job queue, rate limiting and caches (`001_core.sql`, `002_reference_data.sql`). Owned by the platform core (`src/lib`).

**Table: `settings`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `key` | text | no | PK | Setting name (see `src/lib/settings.ts` DEFAULT_SETTINGS; also `demo_clock_offset_ms`) |
| `value` | jsonb | no | — | JSON value; overrides the code default |
| `changed_by` | uuid | yes | — | Admin who last changed it (no FK) |
| `changed_at` | timestamptz | no | — | Last change time (database clock) |

**Table: `holiday_calendar`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `date` | date | no | PK | Holiday date (Indonesia, SKB 3 Menteri list; Admin-editable) |
| `name` | text | no | — | Holiday name |
| `kind` | text | no | — | National holiday or cuti bersama; both are non-business days. One of: national, cuti_bersama |
| `year` | int | generated | — | Derived year, for the Admin listing |

**Table: `audit_log`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `scope` | text | no | — | Who acted: admin, system (jobs) or user. One of: admin, system, user |
| `actor_id` | uuid | yes | — | Acting user (null for system); no FK so rows survive deletion |
| `action` | text | no | — | Event name, e.g. `booking.confirmed`, `quote.accepted` |
| `entity` | text | no | — | Entity type, e.g. booking, event_page, user |
| `entity_id` | text | yes | — | Entity id as text |
| `before` | jsonb | yes | — | State before the change (JSON) |
| `after` | jsonb | yes | — | State or figures after the change (JSON) |
| `ip` | text | yes | — | Client IP when known |
| `at` | timestamptz | no | — | Application-clock time of the event. Table is append-only (trigger) |

**Table: `jobs`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `kind` | text | no | — | Handler name, e.g. `booking.deposit_deadline`, `booking.release` (`src/server/jobs.ts`) |
| `run_at` | timestamptz | no | — | Due time on the application clock |
| `payload` | jsonb | no | — | Handler arguments (ids) |
| `unique_key` | text | yes | UNIQUE | Idempotent scheduling key, e.g. `booking:<id>:release`; re-scheduling upserts |
| `status` | text | no | — | Lifecycle of the job row. One of: pending, running, done, failed, cancelled |
| `attempts` | int | no | — | Number of claims; after 3 failures the job is `failed` |
| `last_error` | text | yes | — | Last handler error text |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `done_at` | timestamptz | yes | — | When the handler finished |

**Table: `rate_limits`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `key` | text | no | PK | Limiter key, e.g. `register:<page>:<ip>`, `enquiry-send:<user>` |
| `window_start` | timestamptz | no | PK | Start of the fixed window |
| `count` | int | no | — | Hits in the window |

**Table: `geocode_cache`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `query` | text | no | PK | Normalised address query |
| `lat` | double precision | yes | — | Latitude (null = no result, cached) |
| `lon` | double precision | yes | — | Longitude |
| `display_name` | text | yes | — | Nominatim display name |
| `fetched_at` | timestamptz | no | — | When Nominatim was called |

**Table: `search_synonyms`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `term` | text | no | PK | Search term, e.g. `jaksel` |
| `expansion` | text | no | — | Expansion, e.g. `jakarta selatan` |

### Identity, consent and sessions (M1, M38)

Owned by `src/server/accounts.ts` and `src/server/admin.ts` (pilot invites). No column exists for ID documents, NIK, NPWP, NIB, bank or card numbers (FR-M38-04).

**Table: `users`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `name` | text | no | — | Full name; also the name typed to accept the agreement |
| `email` | citext | no | UNIQUE | Login identity, case-insensitive, unique |
| `email_verified_at` | timestamptz | yes | — | Set by the verification link, magic link or Google; required for enquiry, quote, accept, pay, register |
| `password_hash` | text | yes | — | argon2 hash; null for magic-link/Google-only users |
| `google_sub` | text | yes | UNIQUE | Google account subject id |
| `phone` | text | yes | — | Optional, unverified; shown to the other party only after confirmation |
| `photo_file_id` | uuid | yes | — | Avatar file (no FK) |
| `totp_secret` | text | yes | — | TOTP secret for 2FA (stored as given; ⚠️ not encrypted at rest) |
| `totp_enabled_at` | timestamptz | yes | — | 2FA enrolled (required for Admin pages) |
| `is_admin` | boolean | no | — | Spot-In Admin flag (set at sign-up when the email is in `ADMIN_EMAILS`) |
| `is_18_plus_confirmed` | boolean | no | — | 18+ self-confirmation at sign-up/registration |
| `intents` | text[] | no | — | `find` and/or `list` chosen after sign-up |
| `intent_chosen_at` | timestamptz | yes | — | When the intent was chosen |
| `is_quick_attendee` | boolean | no | — | Account created by an event registration |
| `notification_prefs` | jsonb | no | — | Optional-email preferences |
| `email_bounced_at` | timestamptz | yes | — | Last bounce recorded (FR-M21-07) |
| `status` | text | no | — | Account state. One of: active, suspended, deleted |
| `suspended_reason` | text | yes | — | Admin reason |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `last_active_at` | timestamptz | yes | — | Last session activity |
| `deletion_requested_at` | timestamptz | yes | — | Self-service deletion requested |
| `deleted_at` | timestamptz | yes | — | Anonymised |

**Table: `consent_records`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `user_id` | uuid | no | FK→users | Consenting user |
| `document` | text | no | — | Which document was accepted. One of: terms, privacy, pilot_notice |
| `version` | text | no | — | Document version (settings `*_version`) |
| `accepted_at` | timestamptz | no | — | Acceptance time |
| `ip` | text | yes | — | Client IP |

**Table: `pilot_invites`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `email` | citext | no | — | Invited email (one open invite per email) |
| `invited_by` | uuid | yes | FK→users | Admin |
| `role_hint` | text | no | — | Which side the person is expected to use. One of: venue, organizer, both |
| `status` | text | no | — | Invite state. One of: pending, accepted, revoked |
| `expires_at` | timestamptz | no | — | Expiry |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `accepted_at` | timestamptz | yes | — | Sign-up time |

**Table: `sessions`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `token_hash` | text | no | UNIQUE | SHA-256 of the cookie token (`spotin_session`) |
| `user_id` | uuid | no | FK→users | Owner of the session |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `last_seen_at` | timestamptz | no | — | Refreshed at most once a minute; idle sessions beyond `session_idle_days` are revoked |
| `user_agent` | text | yes | — | Browser user agent |
| `ip` | text | yes | — | Client IP |
| `two_factor_passed` | boolean | no | — | TOTP passed in this session (Admin pages require it) |
| `context` | text | yes | — | Current side (venue/organizer) for users in both. One of: venue, organizer |
| `revoked_at` | timestamptz | yes | — | Logout, revoke, password reset or idle |

**Table: `auth_tokens`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `purpose` | text | no | — | What the one-time token is for. One of: verify_email, magic_link, password_reset, pilot_invite, org_invite |
| `token_hash` | text | no | UNIQUE | SHA-256 of the emailed token |
| `user_id` | uuid | yes | FK→users | Target user when known |
| `email` | citext | yes | — | Target email (invites) |
| `data` | jsonb | no | — | Context, e.g. `{registrationId, redirect}` |
| `expires_at` | timestamptz | no | — | Expiry |
| `used_at` | timestamptz | yes | — | Single use |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `files`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `storage_key` | text | no | UNIQUE | Object key in local/S3 storage (`<purpose>/<xx>/<uuid>`) |
| `filename` | text | no | — | Sanitised original name |
| `mime` | text | no | — | Sniffed type; images are re-encoded to WebP |
| `size_bytes` | int | no | — | Stored size |
| `purpose` | text | no | — | Upload purpose; drives size/type rules. One of: space_photo, property_photo, logo, avatar, proposal, message_attachment |
| `scan_status` | text | no | — | Virus-scan result; only `clean` files are stored and served. One of: clean, infected, error |
| `uploaded_by` | uuid | yes | FK→users | Uploader |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

### Organizations and roles (M2, M3)

Owned by `src/server/orgs.ts`; verification fields written by `src/server/admin.ts`.

**Table: `organizations`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `kind` | text | no | — | Venue operator or organizer organization. One of: venue_operator, organizer |
| `display_name` | text | no | — | Public name |
| `legal_name` | text | yes | — | Free text only (no NPWP/NIB) |
| `logo_file_id` | uuid | yes | FK→files | Logo |
| `city` | text | yes | — | City |
| `contact_email` | citext | yes | — | Contact email |
| `contact_phone` | text | yes | — | Contact phone |
| `is_individual` | boolean | no | — | Operator is a person, not a company |
| `verification_status` | text | no | — | Manual "Verified by Spot-In" state |
| `verification_submitted_at` | timestamptz | yes | — | Submitted for verification |
| `verified_by_spotin_at` | timestamptz | yes | — | When the Admin verified |
| `verification_method` | text | yes | — | call / chat / meeting |
| `verification_note` | text | yes | — | Admin note |
| `verification_reason` | text | yes | — | Rejection reason |
| `approval_threshold` | bigint | yes | — | Rupiah; Staff quotes at or above it need Owner approval |
| `status` | text | no | — | Suspension state. One of: active, suspended |
| `suspended_reason` | text | yes | — | Admin reason |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `memberships`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `user_id` | uuid | no | PK, FK→users | Member |
| `org_id` | uuid | no | PK, FK→organizations | Organization |
| `org_kind` | text | no | — | Copy of the org kind; UNIQUE(user_id, org_kind) = at most one venue and one organizer org per user. One of: venue_operator, organizer |
| `role` | text | no | — | Venue: owner/staff/viewer; organizer: owner/member (checked) |
| `created_at` | timestamptz | no | — | Joined |

**Table: `org_invites`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `org_id` | uuid | no | FK→organizations | Inviting organization |
| `email` | citext | no | — | Invitee |
| `role` | text | no | — | Role on acceptance |
| `token_hash` | text | no | UNIQUE | SHA-256 of the emailed token |
| `invited_by` | uuid | yes | FK→users | Inviting Owner |
| `expires_at` | timestamptz | no | — | 7-day expiry |
| `accepted_at` | timestamptz | yes | — | Accepted |
| `revoked_at` | timestamptz | yes | — | Revoked |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `org_audit_log`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `org_id` | uuid | no | FK→organizations | Organization |
| `actor_id` | uuid | yes | — | Acting user |
| `action` | text | no | — | Membership, role, threshold changes, attendee exports |
| `details` | jsonb | no | — | Details (JSON) |
| `at` | timestamptz | no | — | Time. Append-only (trigger) |

### Listings, pricing and calendar (M4–M6)

Owned by `src/server/listings.ts` and `src/server/calendar.ts`; the calendar is also written by quotes/bookings/lifecycle when holds convert, lapse or are cancelled.

**Table: `properties`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `operator_id` | uuid | no | FK→organizations, UNIQUE | Venue operator; UNIQUE = one property per operator |
| `name` | text | no | — | Property name |
| `type` | text | no | — | Property type. One of: mall, hall, convention_centre, outdoor_site, other |
| `address_text` | text | no | — | Typed address |
| `city` | text | no | — | City (search filter) |
| `area` | text | yes | — | Area/district |
| `geo` | geography(Point, 4326) | yes | — | Map pin (PostGIS point); required to submit; GiST-indexed for distance |
| `timezone` | text | no | — | All deadlines are computed in it. Since v1.3 always `Asia/Jakarta` (WIB); the CHECK still allows Asia/Makassar and Asia/Jayapura |
| `operating_hours` | jsonb | no | — | Per weekday open/close |
| `parking_notes` | text | yes | — | Free text |
| `loading_notes` | text | yes | — | Free text |
| `house_rules` | text | yes | — | Free text |
| `photos` | jsonb | no | — | `[{fileId, caption}]` |
| `required_docs` | jsonb | no | — | Checklist template copied to each confirmed booking |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |

**Table: `spaces`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `property_id` | uuid | no | FK→properties | Parent property |
| `name` | text | no | — | Space name |
| `type` | text | no | — | Space type. One of: atrium, booth, popup_unit, event_hall, function_room, outdoor_area, other |
| `level_text` | text | yes | — | Floor/level |
| `area_m2` | numeric(10, 2) | yes | — | Area |
| `ceiling_height_m` | numeric(6, 2) | yes | — | Ceiling height |
| `capacities` | jsonb | no | — | Capacity per layout |
| `max_capacity` | int | generated | — | Derived max of layouts; caps event-page session capacity |
| `power_kva` | int | yes | — | Available power |
| `environment` | text | no | — | Indoor/outdoor/covered. One of: indoor, outdoor, covered |
| `wifi` | boolean | no | — | Wi-Fi available |
| `accessibility_notes` | text | yes | — | Free text |
| `permitted_activities` | text[] | no | — | Allowed activities |
| `prohibited_categories` | text | yes | — | Free text |
| `min_days` | int | no | — | Minimum booking days |
| `max_days` | int | yes | — | Maximum booking days |
| `media` | jsonb | no | — | Up to 15 photos |
| `video_url` | text | yes | — | Video link |
| `enquiry_questions` | jsonb | no | — | Up to 5 questions for organizers |
| `cancellation_policy` | text | no | — | Policy copied into each quote. One of: flexible, moderate, strict |
| `buffer_hours` | int | no | — | Gap required between bookings |
| `status` | text | no | — | Listing review state (Admin approves `in_review`). One of: draft, in_review, published, unpublished, suspended |
| `review_reason` | text | yes | — | Admin rejection reason |
| `submitted_at` | timestamptz | yes | — | Submitted for review |
| `published_at` | timestamptz | yes | — | Published |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |
| `search_doc` | text | no | — | Unaccented lower-case search text maintained by triggers (003) |
| `search_tsv` | tsvector | generated | — | Full-text vector of `search_doc` |

**Table: `rate_cards`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `space_id` | uuid | no | PK, FK→spaces | Space (one rate card per space) |
| `unit` | text | no | — | Pricing unit. One of: hour, half_day, day |
| `weekday_price` | bigint | no | — | Integer Rupiah |
| `weekend_price` | bigint | yes | — | Integer Rupiah |
| `min_units` | int | no | — | Minimum units |
| `min_spend` | bigint | yes | — | Minimum spend (Rupiah) |
| `show_full_rate_card` | boolean | no | — | Show full card publicly or only the from-price |
| `from_price` | bigint | no | — | Headline "from" price (always required) |

**Table: `rate_seasons`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `space_id` | uuid | no | FK→spaces | Space |
| `name` | text | no | — | Season name |
| `start_date` | date | no | — | First day |
| `end_date` | date | no | — | Last day |
| `price` | bigint | no | — | Seasonal price (Rupiah) |

**Table: `add_ons`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `property_id` | uuid | no | FK→properties | Property |
| `name` | text | no | — | Add-on name |
| `unit` | text | no | — | Charging unit. One of: per_day, per_kva_day, per_person, per_item |
| `price` | bigint | no | — | Integer Rupiah |
| `taxable` | boolean | no | — | Subject to PPN |
| `mandatory` | boolean | no | — | Prefilled into every quote |

**Table: `tax_settings`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `operator_id` | uuid | no | PK, FK→organizations | Venue operator |
| `is_pkp` | boolean | no | — | Venue charges PPN |
| `service_charge_bps` | int | no | — | Service charge in basis points |

**Table: `calendar_entries`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `space_id` | uuid | no | FK→spaces | Space |
| `during` | tstzrange | no | — | Time range; EXCLUDE constraint `calendar_no_overlap` forbids overlapping active entries per space |
| `kind` | text | no | — | Block, tentative hold, booking hold or booked. One of: block, tentative_hold, booking_hold, booked |
| `enquiry_id` | uuid | yes | — | Enquiry that placed a hold (no FK) |
| `booking_id` | uuid | yes | FK→bookings | Booking (FK added in 004) |
| `series_id` | uuid | yes | — | Weekly recurring block series |
| `reason` | text | yes | — | Private venue note |
| `expires_at` | timestamptz | yes | — | Hold expiry (tentative hold, booking hold = deposit deadline) |
| `released_at` | timestamptz | yes | — | Set when released; releases the slot for the constraint |
| `release_reason` | text | yes | — | expired, released, converted_to_booking_hold, lapsed, cancelled … |
| `created_by` | uuid | yes | FK→users | Actor |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

### Search, shortlists, events, enquiries and messaging (M7–M10)

Owned by `src/server/search.ts`, `src/server/enquiries.ts` and `src/server/messaging.ts`.

**Table: `shortlists`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `org_id` | uuid | no | FK→organizations | Organizer org |
| `name` | text | no | — | Name |
| `created_by` | uuid | yes | FK→users | Creator |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `shortlist_items`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `shortlist_id` | uuid | no | PK, FK→shortlists | Shortlist |
| `space_id` | uuid | no | PK, FK→spaces | Space |
| `note` | text | yes | — | Organizer note |
| `added_at` | timestamptz | no | — | Added |

**Table: `share_links`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `shortlist_id` | uuid | no | FK→shortlists | Shortlist |
| `token` | text | no | UNIQUE | Random view-only token (`/s/<token>`) |
| `created_by` | uuid | yes | FK→users | Creator |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `revoked_at` | timestamptz | yes | — | Revoked |

**Table: `events`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `organizer_org_id` | uuid | no | FK→organizations | Organizer org |
| `name` | text | no | — | Event name |
| `type` | text | no | — | Event type |
| `brand` | text | yes | — | Brand |
| `category` | text | no | — | Category |
| `description` | text | yes | — | Description |
| `expected_attendance` | int | no | — | Expected attendance |
| `days` | jsonb | no | — | Requested days with local start/end times |
| `budget_min` | bigint | yes | — | Budget (Rupiah) |
| `budget_max` | bigint | yes | — | Budget (Rupiah) |
| `required_facilities` | text[] | no | — | Facilities |
| `created_by` | uuid | yes | FK→users | Creator |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |

**Table: `event_files`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `event_id` | uuid | no | PK, FK→events | Event |
| `file_id` | uuid | no | PK, FK→files | Proposal file |

**Table: `enquiries`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `event_id` | uuid | no | FK→events | Event |
| `space_id` | uuid | no | FK→spaces | Space; one open enquiry per (event, space) (partial unique index) |
| `status` | text | no | — | Enquiry state machine (PRD §9.2). One of: submitted, viewed, info_requested, responded, quoted, accepted, declined, expired, withdrawn, lost |
| `answers` | jsonb | no | — | Answers to the space questions |
| `warnings` | text[] | no | — | Pre-submit warnings shown |
| `response_deadline_at` | timestamptz | no | — | 2 business days, property time zone |
| `first_response_at` | timestamptz | yes | — | First venue response |
| `viewed_at` | timestamptz | yes | — | First viewed by venue |
| `assigned_member_id` | uuid | yes | FK→users | Venue member |
| `internal_notes` | text | yes | — | Venue-only notes |
| `decline_reason` | text | yes | — | Decline reason. One of: dates_unavailable, capacity, proposal_not_suitable, other |
| `decline_note` | text | yes | — | Free text |
| `lost_reason` | text | yes | — | Why marked lost |
| `closed_at` | timestamptz | yes | — | Closed |
| `created_by` | uuid | yes | FK→users | Creator |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |

**Table: `threads`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `enquiry_id` | uuid | no | FK→enquiries, UNIQUE | One thread per enquiry |
| `booking_id` | uuid | yes | FK→bookings | Booking once accepted (FK added in 004) |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `last_message_at` | timestamptz | yes | — | Inbox sort |
| `last_message_org_kind` | text | yes | — | Unreplied filter |
| `masked_count` | int | no | — | Masked contact details counter |

**Table: `messages`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `thread_id` | uuid | no | FK→threads | Thread |
| `sender_id` | uuid | yes | FK→users | Sender |
| `sender_org_kind` | text | no | — | Side or system. One of: venue_operator, organizer, system |
| `kind` | text | no | — | Text or system message. One of: text, system |
| `body` | text | no | — | Original text (Admin only) |
| `display_body` | text | no | — | Masked text shown to the other side before confirmation |
| `was_masked` | boolean | no | — | Masking applied |
| `attachments` | jsonb | no | — | Attachment file refs |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `edited_at` | timestamptz | yes | — | Edited (10-minute window) |
| `deleted_at` | timestamptz | yes | — | Soft delete |

**Table: `thread_reads`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `thread_id` | uuid | no | PK, FK→threads | Thread |
| `org_id` | uuid | no | PK, FK→organizations | Reading org |
| `last_read_at` | timestamptz | no | — | Unread tracking |

**Table: `saved_replies`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `org_id` | uuid | no | FK→organizations | Venue org |
| `title` | text | no | — | Title |
| `body` | text | no | — | Text |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

### Quotes, bookings and agreements (M12, M13, M17)

Owned by `src/server/quotes.ts`, `src/server/bookings.ts` and `src/server/lifecycle.ts`. `bookings` gains its Build 3 columns in `005_event_and_after.sql`.

**Table: `quotes`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `enquiry_id` | uuid | no | FK→enquiries | Enquiry; UNIQUE(enquiry_id, version) |
| `version` | int | no | — | 1, 2, … per enquiry |
| `status` | text | no | — | Quote state machine (PRD §9.2). One of: draft, pending_approval, approved, sent, superseded, accepted, declined, expired, withdrawn |
| `is_backup` | boolean | no | — | Sent while another party holds the dates; Accept disabled until released |
| `lines` | jsonb | no | — | Line items (Rupiah, half-up per line) |
| `totals` | jsonb | no | — | rentalAndAddOns, serviceCharge, ppn, venueTotal, organizerFee, organizerTotal |
| `pricing_snapshot` | jsonb | no | — | Fee, commission, PPN and service-charge settings frozen at creation |
| `payment_schedule` | jsonb | no | — | split/full, deposit %, deposit days, balance days before |
| `cancellation_policy` | text | no | — | Policy name |
| `policy_snapshot` | jsonb | no | — | Refund tiers frozen at creation |
| `validity_days` | int | no | — | Validity (1–60 days) |
| `valid_until` | timestamptz | yes | — | Expiry; `quote.expire` job |
| `inclusions` | text | yes | — | Free text |
| `exclusions` | text | yes | — | Free text |
| `special_terms` | text | yes | — | Free text |
| `event_changed` | boolean | no | — | Event edited after sending; Accept disabled |
| `revision_comments` | jsonb | yes | — | Organizer revision request |
| `decline_reason` | text | yes | — | Organizer reason |
| `expire_reason` | text | yes | — | validity / dates_booked |
| `approval_by` | uuid | yes | FK→users | Owner who approved |
| `approval_at` | timestamptz | yes | — | Approval time |
| `approval_comment` | text | yes | — | Return comment |
| `created_by` | uuid | yes | FK→users | Venue member |
| `sent_at` | timestamptz | yes | — | Sent |
| `decided_at` | timestamptz | yes | — | Accepted/declined/expired |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |

**Table: `quote_templates`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `space_id` | uuid | no | FK→spaces | Space |
| `name` | text | no | — | Template name |
| `lines` | jsonb | no | — | Line items |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `bookings`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `reference` | text | no | UNIQUE | Human reference `BK-0001` (counter in `receipt_counters`) |
| `quote_id` | uuid | no | FK→quotes, UNIQUE | Accepted quote; UNIQUE = one booking per quote |
| `enquiry_id` | uuid | no | FK→enquiries | Enquiry |
| `event_id` | uuid | no | FK→events | Event |
| `space_id` | uuid | no | FK→spaces | Space |
| `organizer_org_id` | uuid | no | FK→organizations | Organizer side |
| `operator_id` | uuid | no | FK→organizations | Venue side |
| `days` | jsonb | no | — | Booked days |
| `status` | text | no | — | Booking state machine (PRD §9.2). One of: pending_agreement_and_deposit, confirmed, balance_due, fully_paid, in_progress, post_event_window, on_hold, settled, lapsed, cancelled_by_organizer, cancelled_by_venue |
| `deposit_due_at` | timestamptz | no | — | Deposit/agreement deadline (lapse job) |
| `balance_due_at` | timestamptz | yes | — | Balance due |
| `balance_request_at` | timestamptz | yes | — | When the balance request is issued |
| `balance_extended` | boolean | no | — | Owner used the one-time extension |
| `pilot_terms_accepted_at` | timestamptz | no | — | Pilot terms ticked at acceptance |
| `accepted_by` | uuid | yes | FK→users | Organizer member who accepted |
| `confirmed_at` | timestamptz | yes | — | Agreement by both + deposit paid |
| `lapsed_at` | timestamptz | yes | — | Lapsed |
| `cancelled_at` | timestamptz | yes | — | Cancelled |
| `event_start_at` | timestamptz | no | — | Start of first range |
| `event_end_at` | timestamptz | no | — | End of last range |
| `post_event_window_ends_at` | timestamptz | yes | — | End of the 72 h window |
| `release_scheduled_at` | timestamptz | yes | — | 10:00 property time, next business day after the window |
| `at_risk` | boolean | no | — | Venue flag |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |
| `cancelled_by` | uuid | yes | FK→users | Cancelling user (005) |
| `cancel_reason` | text | yes | — | Reason (005) |
| `cancellation` | jsonb | yes | — | Figures shown and executed (005) |
| `no_show` | boolean | no | — | Organizer no-show (005) |
| `released_at` | timestamptz | yes | — | Simulated release time (005) |
| `settlement` | jsonb | yes | — | Settlement figures (005) |
| `settlement_file_id` | uuid | yes | FK→files | Settlement statement PDF (005) |
| `at_risk_reason` | text | yes | — | Reason (005) |

**Table: `agreements`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `booking_id` | uuid | no | FK→bookings, UNIQUE | One agreement per booking |
| `status` | text | no | — | Agreement state machine. One of: generating, generated, accepted_by_organizer, accepted_by_both, voided |
| `file_id` | uuid | yes | FK→files | Latest generated PDF |
| `sha256` | text | yes | — | Hash of the PDF |
| `acceptances` | jsonb | no | — | `[{side, userId, typedName, at, ip}]` click-to-accept records |
| `attempts` | int | no | — | PDF generation attempts (alert after 3) |
| `last_error` | text | yes | — | Last generation error |
| `generated_at` | timestamptz | yes | — | Last generated |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `booking_documents`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `booking_id` | uuid | no | FK→bookings | Booking |
| `name` | text | no | — | Document name (from property required_docs) |
| `mandatory` | boolean | no | — | Mandatory |
| `due_at` | timestamptz | no | — | Event start − dueOffsetDays |
| `status` | text | no | — | Compliance-item state. One of: not_started, submitted, changes_requested, approved, waived |
| `reviewer_comment` | text | yes | — | Venue comment |
| `reviewed_by` | uuid | yes | FK→users | Venue reviewer |
| `reviewed_at` | timestamptz | yes | — | Reviewed |
| `position` | int | no | — | Order |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |

**Table: `booking_document_versions`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `document_id` | uuid | no | FK→booking_documents | Checklist item |
| `version` | int | no | — | Version number |
| `file_id` | uuid | no | FK→files | Uploaded file |
| `uploaded_by` | uuid | yes | FK→users | Organizer member |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `booking_problems`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `booking_id` | uuid | no | FK→bookings | Booking |
| `reported_by` | uuid | yes | FK→users | Reporter |
| `side` | text | no | — | Reporting side. One of: organizer, venue |
| `description` | text | no | — | Text (≤ 4000 chars) |
| `photos` | jsonb | no | — | Up to 5 photo file ids |
| `status` | text | no | — | Open problems put the release on hold. One of: open, resolved |
| `outcome` | text | yes | — | Admin decision. One of: release_as_is, adjusted |
| `adjustment` | bigint | yes | — | Simulated amount moved from venue payable back to the organizer |
| `resolution_note` | text | yes | — | Admin note |
| `resolved_by` | uuid | yes | FK→users | Admin |
| `resolved_at` | timestamptz | yes | — | Resolved |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

### Money: payment requests, payments, receipts and ledger (M14–M16)

Owned by `src/server/bookings.ts` (payments, receipts, refunds on lapse/venue cancellation) and `src/server/lifecycle.ts` (release, organizer cancellation, adjustments). All amounts are `bigint` integer Rupiah.

**Table: `payment_requests`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `booking_id` | uuid | no | FK→bookings | Booking; UNIQUE(booking_id, kind) |
| `kind` | text | no | — | Deposit, balance or one full payment. One of: deposit, balance, full |
| `amount` | bigint | no | — | Amount due (Rupiah) = venue_part + fee_part |
| `venue_part` | bigint | no | — | Venue share |
| `fee_part` | bigint | no | — | Spot-In fee share (deposit/full only) |
| `due_at` | timestamptz | no | — | Due |
| `issued_at` | timestamptz | no | — | Issued |
| `status` | text | no | — | Request state. One of: open, paid, expired, cancelled |
| `paid_at` | timestamptz | yes | — | Paid |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `payments`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `request_id` | uuid | no | FK→payment_requests | Payment request |
| `booking_id` | uuid | no | FK→bookings | Booking |
| `provider` | text | no | — | `simulator` today |
| `provider_ref` | text | no | UNIQUE | Provider charge id (`SIM-<uuid>`); UNIQUE |
| `method` | text | no | — | Test method. One of: test_va, test_qris, test_ewallet, test_card |
| `amount` | bigint | no | — | Charged amount (copied from the request) |
| `status` | text | no | — | Payment state. One of: created, pending, paid, expired, failed, refunded |
| `instructions` | jsonb | no | — | Test VA number / QR string etc. |
| `failure_reason` | text | yes | — | Provider reason |
| `expires_at` | timestamptz | yes | — | min(24 h, due date) |
| `paid_at` | timestamptz | yes | — | Paid |
| `refunded_amount` | bigint | no | — | Simulated refunds so far |
| `created_by` | uuid | yes | FK→users | Organizer member |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `payment_webhooks`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `provider` | text | no | — | Provider |
| `event_id` | text | no | — | Provider event id; UNIQUE(provider, event_id) = dedupe |
| `payload` | jsonb | no | — | Raw callback |
| `signature_ok` | boolean | no | — | HMAC verified |
| `processed_at` | timestamptz | yes | — | Processed |
| `received_at` | timestamptz | no | — | Received |

**Table: `receipt_counters`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `issuer_key` | text | no | PK | `booking` or `receipt:<operator id>` |
| `last_number` | int | no | — | Last number issued (upsert in the same transaction) |

**Table: `receipts`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `number` | text | no | UNIQUE | `INV-XXXX-YYYYMM-00001` (receipt) or `CN-XXXX-YYYYMM-00001` (credit note), sequential per issuer; `PILOT-…` on rows created before v1.3 |
| `kind` | text | no | — | Receipt or credit note. One of: receipt, credit_note |
| `issuer_org_id` | uuid | no | FK→organizations | Venue operator |
| `booking_id` | uuid | no | FK→bookings | Booking |
| `payment_id` | uuid | yes | FK→payments | Payment |
| `refers_to` | uuid | yes | FK→receipts | Original receipt (credit notes) |
| `lines` | jsonb | no | — | Venue, PPN and fee lines |
| `amount` | bigint | no | — | Total |
| `file_id` | uuid | yes | FK→files | PDF |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `ledger_entries`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `booking_id` | uuid | no | FK→bookings | Booking (every entry belongs to one booking) |
| `debit_account` | text | no | — | Account receiving `amount` |
| `credit_account` | text | no | — | Account giving `amount` (≠ debit) |
| `amount` | bigint | no | — | Positive integer Rupiah |
| `ref_type` | text | no | — | payment, refund, release, cancellation |
| `ref_id` | text | yes | — | Payment id where relevant |
| `memo` | text | yes | — | Reason. Table is append-only (trigger) |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

### Event pages, registration, passes and check-in (M28–M32)

Owned by `src/server/event-pages.ts`.

**Table: `event_pages`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `event_id` | uuid | no | FK→events, UNIQUE | One page per event |
| `booking_id` | uuid | no | FK→bookings | The confirmed booking it is built on |
| `organizer_org_id` | uuid | no | FK→organizations | Organizer |
| `slug` | text | no | UNIQUE | Random unguessable slug (`/e/<slug>`); unlisted |
| `title` | text | no | — | Title |
| `summary` | text | no | — | ≤ 160 chars |
| `description` | text | no | — | Description |
| `cover_file_id` | uuid | yes | FK→files | Cover image (required to publish) |
| `category` | text | no | — | Category |
| `age_note` | text | yes | — | Age note |
| `questions` | jsonb | no | — | ≤ 3 questions; ID-number questions are rejected |
| `close_mode` | text | no | — | Auto close at session start or manual. One of: session_start, manual |
| `status` | text | no | — | Event page state machine. One of: draft, live, registration_closed, ended, cancelled, removed |
| `manually_closed` | boolean | no | — | Organizer closed registration |
| `published_at` | timestamptz | yes | — | Published |
| `removed_reason` | text | yes | — | Admin removal reason |
| `created_by` | uuid | yes | FK→users | Creator |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `updated_at` | timestamptz | no | — | Last change (application clock) |

**Table: `event_sessions`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `page_id` | uuid | no | FK→event_pages | Page; one session per booked day |
| `day` | date | no | — | Local date |
| `starts_at` | timestamptz | no | — | Start (inside booked hours) |
| `ends_at` | timestamptz | no | — | End |
| `capacity` | int | no | — | ≤ space max_capacity |
| `taken` | int | no | — | Seats taken incl. pending; CHECK taken ≤ capacity |

**Table: `registrations`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `session_id` | uuid | no | FK→event_sessions | Session |
| `page_id` | uuid | no | FK→event_pages | Page |
| `user_id` | uuid | no | FK→users | Attendee (quick attendee account if new) |
| `email` | citext | no | — | Email; one active registration per (session, email) |
| `name` | text | no | — | Name |
| `answers` | jsonb | no | — | Answers |
| `status` | text | no | — | pending until the email link is clicked. One of: pending, confirmed, cancelled |
| `pending_expires_at` | timestamptz | yes | — | Pending seat hold expiry |
| `ip` | text | yes | — | Client IP (rate limit) |
| `cancelled_at` | timestamptz | yes | — | Cancelled |
| `cancel_message` | text | yes | — | Organizer message |
| `cancelled_by` | text | yes | — | Who cancelled. One of: attendee, organizer, system |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `confirmed_at` | timestamptz | yes | — | Confirmed |

**Table: `pass_counters`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `page_id` | uuid | no | PK, FK→event_pages | Page |
| `last_number` | int | no | — | Last pass number |

**Table: `passes`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `registration_id` | uuid | no | FK→registrations, UNIQUE | One pass per registration |
| `token` | text | no | UNIQUE | Random 192-bit token in the QR / `/kartu/<token>` |
| `number` | text | no | — | `P-<booking>-<n>` |
| `status` | text | no | — | Pass state. One of: issued, checked_in, cancelled, voided |
| `checked_in_at` | timestamptz | yes | — | Check-in time |
| `checked_in_by` | uuid | yes | FK→users | Organizer member |
| `issued_at` | timestamptz | no | — | Issued |

**Table: `check_in_log`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | bigserial | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `pass_id` | uuid | no | FK→passes | Pass |
| `action` | text | no | — | Check-in or undo (≤ 5 min). One of: check_in, undo |
| `actor_id` | uuid | yes | FK→users | Organizer member |
| `at` | timestamptz | no | — | Time |

### Notifications, email, reports and support (M21, M26, M36)

Owned by `src/server/notify.ts`, `src/adapters/email.ts`, `src/server/messaging.ts` / `event-pages.ts` (reports) and `src/server/contact.ts`.

**Table: `notifications`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `user_id` | uuid | no | FK→users | Recipient |
| `event` | text | no | — | Catalog event key (`notify.<event>`) |
| `title` | text | no | — | Rendered title |
| `body` | text | yes | — | Rendered body |
| `link` | text | yes | — | Deep link |
| `transactional` | boolean | no | — | Cannot be turned off |
| `read_at` | timestamptz | yes | — | Read |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `email_outbox`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `to_email` | citext | no | — | Recipient |
| `subject` | text | no | — | Subject |
| `text_body` | text | no | — | Plain text body |
| `html_body` | text | yes | — | HTML body |
| `category` | text | no | — | Notification event |
| `status` | text | no | — | Delivery state (outbox driver marks `sent` without sending). One of: queued, sent, failed, bounced, skipped |
| `error` | text | yes | — | SMTP error |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |
| `sent_at` | timestamptz | yes | — | Sent |

**Table: `reports`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `subject_type` | text | no | — | Reported thing. One of: space, event_page, message |
| `subject_id` | uuid | no | — | Its id |
| `reporter_id` | uuid | yes | FK→users | Reporter (may be anonymous) |
| `reason` | text | no | — | Reason |
| `text` | text | yes | — | Details |
| `status` | text | no | — | Admin decision state. One of: open, dismissed, actioned |
| `decision` | text | yes | — | Decision note |
| `decided_by` | uuid | yes | FK→users | Admin |
| `decided_at` | timestamptz | yes | — | Decision time |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |

**Table: `contact_messages`**

| Field | Type | Nullable | Key | Description |
|---|---|---|---|---|
| `id` | uuid | no | PK | Primary key (random UUID; bigserial for append-only logs) |
| `user_id` | uuid | yes | FK→users | Sender |
| `subject_type` | text | yes | — | Optional subject. One of: booking, enquiry, event_page |
| `subject_id` | uuid | yes | — | Subject id |
| `text` | text | no | — | Message to the team |
| `created_at` | timestamptz | no | — | When the row was created (application clock) |


---

## 6. State machines

State names in the database match PRD §9.2. Transitions are guarded in SQL (`update … where status = '<expected>'` or `select … for update`), so a stale request can't move a record twice.

### 6.1 Enquiry (Build 1)

```mermaid
stateDiagram-v2
  [*] --> submitted
  submitted --> viewed: venue opens
  submitted --> info_requested
  viewed --> info_requested: venue asks
  info_requested --> responded: organizer replies
  responded --> info_requested
  submitted --> quoted: quote sent
  viewed --> quoted
  responded --> quoted
  info_requested --> quoted
  quoted --> accepted: quote accepted (Build 2)
  submitted --> declined: reason required
  viewed --> declined
  responded --> declined
  submitted --> expired: 2 business days, no reply
  viewed --> expired
  quoted --> withdrawn: organizer (from any open state)
  quoted --> lost: organizer marks Lost (from any open state)
  accepted --> [*]
  declined --> [*]
  expired --> [*]
  withdrawn --> [*]
  lost --> [*]
```

- "Open" states are `submitted`, `viewed`, `info_requested`, `responded` and `quoted`. The organizer can withdraw an enquiry or mark it Lost from any open state; both release the enquiry's tentative hold and cancel its jobs (FR-M9-10).
- The response deadline is 2 business days in the property's time zone (§7.2), with reminder jobs at 24 h and 4 h before and an `enquiry.expire` job at the deadline (FR-M9-07). Any venue reply records `first_response_at` for response-time statistics.
- Limits: 5 spaces per send, 10 open enquiries per event, 20 new enquiries per organization per day (FR-M9-03); a user can't enquire to their own operator's space (§12.6).

### 6.2 Quote

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> pending_approval: venue total ≥ threshold and sender not Owner
  pending_approval --> draft: Owner returns (comment required)
  pending_approval --> approved: Owner approves
  approved --> sent: sent immediately
  draft --> sent: below threshold, or sender is Owner
  sent --> superseded: newer version sent
  sent --> accepted: organizer accepts (atomic)
  sent --> declined: organizer declines (reason required)
  sent --> expired: valid_until passed / dates booked
  accepted --> [*]
  declined --> [*]
  expired --> [*]
  superseded --> [*]
```

- **Versions.** A revision is a new row with `version + 1`, copied from the latest version and keeping line IDs so the diff can match lines (FR-M12-07). Sending a version supersedes the previous sent one in the same transaction, so only the latest can be accepted. Organizers never see `draft`, `pending_approval` or `approved` rows.
- **Backup flag.** `is_backup` is set at send time if another party's tentative or booking hold overlaps (§3.2).
- **Event changed.** Editing the event sets `event_changed = true` on its sent quotes; `acceptBlocker()` refuses them until the venue re-sends (FR-M9-09).
- **Expiry.** `quote.expire` runs at `valid_until`; backup quotes may have had `valid_until` extended. `expire_reason` is `validity` or `dates_booked`.
- `withdrawn` is allowed by the schema (PRD §9.2) but no venue action produces it yet.

### 6.3 Booking

```mermaid
stateDiagram-v2
  [*] --> pending_agreement_and_deposit: quote accepted
  pending_agreement_and_deposit --> confirmed: agreement accepted_by_both AND deposit paid
  pending_agreement_and_deposit --> fully_paid: same, with one full payment
  pending_agreement_and_deposit --> lapsed: deposit deadline passed
  lapsed --> balance_due: late deposit, dates still free (§12.1)
  confirmed --> balance_due: balance request issued
  balance_due --> fully_paid: balance paid
  fully_paid --> in_progress: first event day
  in_progress --> post_event_window: last day ends
  post_event_window --> on_hold: problem reported
  on_hold --> post_event_window: Admin resolves
  post_event_window --> settled: simulated release
  confirmed --> cancelled_by_organizer:
  confirmed --> cancelled_by_venue:
  balance_due --> cancelled_by_organizer
  balance_due --> cancelled_by_venue
  fully_paid --> cancelled_by_organizer
  fully_paid --> cancelled_by_venue
```

- **Confirmed** means both agreement acceptances **and** the deposit (or full payment) are in (PRD §11.2). `maybeConfirm()` runs after each agreement acceptance and each successful payment, locks the booking row and checks both conditions; on success it turns `booking_hold` entries into `booked`.
- On confirmation, contact phones become visible in the booking workspace (FR-M1-05) and message masking stops for the thread (FR-M10-03).
- A missed balance does **not** lapse the booking: the `booking.balance_missed` job notifies the venue Owner, who can extend once by up to 3 days (`extendBalance()`) or cancel under the organizer policy (FR-M14-06).
- Cancellations, the post-event window, problem holds and the simulated release are implemented in `src/server/lifecycle.ts` (Build 3, D5–D7).

### 6.4 Other machines

| Machine | States (as stored) | Build |
|---|---|---|
| Calendar entry | active (`released_at is null`) → released with reason `expired` / `released` / `converted_to_booking_hold` / `lapsed`; `booking_hold` → `booked` (kind change on confirmation) | 1–2 |
| Agreement | `generating` → `generated` → `accepted_by_organizer` → `accepted_by_both`; any → `voided` (lapse) | 2 |
| Payment request | `open` → `paid` / `expired` / `cancelled` | 2 |
| Payment | `pending` → `paid` / `expired` / `failed`; `paid` → `refunded` (simulated) | 2 |
| Space | `draft` → `in_review` → `published` ⇄ `unpublished`; `suspended` (Admin) | 1 |
| Organization verification | `unsubmitted` → `pending` → `verified` / `rejected` | 1 |
| Compliance item, event page, registration, pass | as PRD §9.2 | 3 |

`generating` is an implementation state not in PRD §9.2: the booking row and agreement row are created in the acceptance transaction, and the PDF is rendered right after it. If rendering fails it is retried every minute by an `agreement.generate` job; after 3 failures the Admins are emailed (§12.3).

---

## 7. Money handling

### 7.1 Integer Rupiah and rounding

`src/lib/money.ts`:

- Every amount is a JavaScript safe integer (`assertRupiah`) and a `bigint` in the database. The DB driver returns `bigint` columns as JS `BigInt`; `num()` converts them back (safe below 2^53).
- Rates are basis points. `pct(amount, bps)` = `mulDivHalfUp(amount, bps, 10 000)`.
- `mulDivHalfUp(a, b, c)` computes `round(a × b / c)` **half-up** using `BigInt` arithmetic, so there is no floating-point error.
- Each line is rounded once; totals are sums of rounded lines (PRD §11.2).
- Display: `formatRupiah()` → "Rp 25.000.000" (FR-M25-02); input parsing accepts "25.000.000", "Rp 25.000.000" and "25000000".

### 7.2 Quote totals

`quoteTotals(lines, pricingSnapshot)` in `src/lib/quote-math.ts`:

| Figure | Rule in code |
|---|---|
| Line amount | `round(unitPrice × quantity)` (quantity to 2 decimals) − line discount, never below 0 |
| Rental + add-ons | sum of line amounts |
| Service charge | `pct(rental + add-ons, serviceChargeBps)` from the operator's tax settings |
| PPN | only if the operator is PKP: `(taxable lines + service charge) × ppnRateBps × DPP numerator / (10 000 × DPP denominator)`, half-up. Default 12% on DPP 11/12 = effective 11% (PRD §11.4) |
| Venue total | rental + add-ons + service charge + PPN |
| Spot-In fee | `pct(rental + add-ons, feeBps)` clamped to [min, max]; 0 if there is nothing to rent. Default 3%, min Rp 50.000, max Rp 2.500.000 (PRD §11.1) |
| Organizer total | venue total + Spot-In fee |

Commission (default 10%) is stored in the pricing snapshot and charged at release or on a cancellation where the venue keeps money (`lifecycle.ts`).

The **pricing snapshot** (PKP flag, service charge, PPN rate and DPP rule, fee rate and caps, commission) is copied into the quote when the draft is created, and the cancellation policy tiers are copied into `policy_snapshot`. Admin changes apply only to quotes created afterwards (FR-M24-03, AC-M24/M25/M26-2 is tested).

**Worked example** (PRD §11.2, AC-M12-1, covered by `tests/unit-core.test.ts` and `tests/build2.test.ts`): rental 3 × Rp 25.000.000 + electricity 40 × 3 × Rp 50.000 = 81.000.000; PPN 8.910.000; venue total 89.910.000; fee 2.430.000; organizer total 92.340.000; deposit 47.385.000; balance 44.955.000.

### 7.3 Payment schedule rules

`paymentPlan()` and `validateSchedule()` in `src/lib/quote-math.ts` (FR-M12-02, FR-M15-09):

| Rule | Implementation |
|---|---|
| Deposit % | ≥ admin minimum (default 20%), < 100%; default 50% |
| Deposit due | N days after acceptance (1–7, default 3), at **23:59 property time** |
| Deposit amount | `pct(venue total, deposit %)` + the whole Spot-In fee |
| Balance due | N days before the first event day (≥ 3, default 14), at 23:59 property time |
| Balance amount | venue total − venue part of the deposit (no fee) |
| Balance request issued | 00:00 property time, 7 days before the balance due date; immediately if that moment has passed (AC-M15/M16-2, -3) |
| One full payment | if the quote says "full", or acceptance is at/after the balance due date, or the deposit due date would fall on/after it. Due at the deposit due date. |

Only the deposit (or full) request is created at acceptance; the balance request is created by the `booking.balance_issue` job. Payment reminders are scheduled 3 days and 1 day before the due date and on the due date (12 hours before the 23:59 deadline) (FR-M14-05).

### 7.4 Double-entry ledger

`src/server/ledger.ts` (FR-M16-07):

- Each row moves `amount` (> 0) from `credit_account` to `debit_account` for one booking. Rows are **append-only** (database trigger). A balance per account is the sum of debits minus credits; across all accounts it is always zero.
- Accounts: `organizer_paid` (source of sandbox money), `held`, `refunds`, `venue_payable`, `spotin_commission`, `spotin_fee`.

| Event | Entry | Status |
|---|---|---|
| Payment succeeded | debit `held`, credit `organizer_paid`, amount = payment | Build 2 |
| Lapse refund / late deposit refund | debit `refunds`, credit `held`, amount = paid − already refunded | Build 2 |
| Simulated release | debit `venue_payable` / `spotin_commission` / `spotin_fee`, credit `held` | Build 3 |
| Policy-based cancellation refund | debit `refunds`, credit `held`; retained part to `venue_payable` with commission on the ex-PPN share kept (PRD §11.3) | Build 3 |

### 7.5 Reconciliation

`reconcile(bookingId)` (FR-M24-05, AC-M24/M25/M26-3) compares independent sources and returns a list of problems:

| Check | Problem code |
|---|---|
| Ledger inflow (credits to `organizer_paid`) = sum of paid payments | `ledger_inflow_vs_payments` |
| Ledger refunds = sum of `payments.refunded_amount` | `ledger_refunds_vs_payments` |
| Receipts − credit notes = paid − refunded | `receipts_vs_payments` |
| Paid ≤ the accepted quote's organizer total | `paid_above_quote` |
| Sum of all account balances = 0 | `ledger_unbalanced` |

The Admin ledger page (`/admin/buku-besar`) lists bookings with their reconciliation result; the booking workspace shows it too. A test alters ledger rows directly in the database and asserts the booking is flagged.

### 7.6 Receipts

On each successful payment one receipt is issued in the same transaction (FR-M15-01, -02): number `INV-<issuer prefix>-<YYYYMM in WIB>-<5-digit sequence>` from a per-issuer counter (credit notes `CN-…`, same counter); lines are the venue part split into ex-PPN amount and PPN (PPN pro-rated from the quote with half-up rounding), plus a separate "Biaya layanan Spot-In" line when the payment includes the fee. The PDF is titled as a pilot receipt, not a tax invoice. A refund creates a **credit note** pointing to the original receipt; receipts are never deleted.

---

## 8. Payments: checkout page and simulator

### 8.1 What the organizer sees

`/pemesanan/[id]/bayar/[requestId]` (FR-M14-01, PRD v1.3) is laid out like an Indonesian payment gateway:

1. **Summary card:** amount, booking reference (`BK-nnnn`), Spot-In fee line when included, due time in WIB.
2. **Method picker** (`PayMethodPicker`, client component): four method cards — Virtual account, QRIS,
   Dompet digital, Kartu kredit/debit — then a bank grid (BCA, BNI, BRI, Mandiri, Permata) or wallet grid
   (GoPay, OVO, DANA, ShopeePay). The form posts `method` and `channel`; nothing else is typed.
3. **Instructions panel** for the pending charge:
   - VA: bank name, 14-digit VA grouped in fours (16 digits would trip the card-number scan of `pii-scan`) with a **Salin** button, "transfer exactly Rp…", and
     collapsible how-to-pay steps for ATM, m-banking and internet banking.
   - QRIS: a QR image rendered server-side with `qrcode` from the simulator's QRIS-like string.
   - E-wallet: a QR plus "open {wallet} and approve the notification".
   - Card: a saved test card (brand + last four digits) with a 3-D Secure note; no card fields.
4. **Confirm:** in test mode, **Saya sudah membayar** (or **Bayar Rp…** for card) sends the simulator's
   signed `paid` callback. "Gagal" and "Kedaluwarsa" sit under a collapsed **Opsi mode uji**. A small line
   says "Mode uji: tidak ada uang nyata yang ditarik."
5. **Success screen** once the request is paid: tick, amount, receipt number (`INV-…`), booking reference,
   method and bank/wallet, paid-at time, **Unduh kuitansi** and back to the booking.

Switching method or bank expires the previous pending charge (one open charge per request); choosing the
same method and bank again reuses the pending charge.

```mermaid
sequenceDiagram
  actor O as Organizer
  participant P as Pay page
  participant B as bookings.ts
  participant S as Simulator adapter
  participant DB as PostgreSQL
  O->>P: choose VA · BNI, Lanjutkan pembayaran
  P->>B: startPayment(requestId, test_va, bni)
  B->>DB: expire other pending charges of this request
  B->>S: createCharge(ref, amount, method, channel)
  S-->>B: SIM-ref, {channel: bni, vaNumber: 8808…}
  B->>DB: insert payments (pending, instructions)
  P-->>O: VA number + Salin + steps
  O->>P: Saya sudah membayar (test mode)
  P->>B: simulatePayment(paid)
  B->>B: handleCallback(signed payload) → paymentSucceeded
  B->>DB: tx: payment paid, request paid, ledger held ← organizer_paid, receipt INV-…
  P-->>O: success screen + Unduh kuitansi
```

### 8.2 Adapter

`src/adapters/payments.ts` keeps the provider interface (`createCharge`) and the four method ids already
allowed by the database CHECK (`test_va`, `test_qris`, `test_ewallet`, `test_card`), so no migration is
needed. `CHANNELS` lists the banks and wallets per method; `validChannel()` falls back to the first one.
The simulator's VA numbers use bank-style prefixes (BCA `39010`, BNI `8808`, BRI `26215`, Mandiri `88908`,
Permata `8215`) so the page looks real; the numbers are random and route nowhere. The channel is stored in
`payments.instructions.channel`.

### 8.3 Real provider later

A Xendit (or Midtrans) test-mode driver would implement the same `createCharge` and map `channel` to the
provider's bank code. The webhook route already stores raw payloads and dedupes on `(provider, event_id)`;
Xendit authenticates callbacks with `x-callback-token`, so the route needs a provider-specific verifier when
that driver is added (§16).

### 8.4 Guardrails

- No input for card number, CVV, PIN or bank account anywhere (FR-M14-14, FR-M38-04); `npm run pii-scan`
  still scans for card-like numbers.
- The server refuses live keys (`XENDIT_SECRET_KEY` must be empty or `xnd_development_…`).
- The simulate actions check that the payment belongs to a booking the user can see; they are only shown
  when `isTestMode()` is true.

---

## 9. Location and time: DKI Jakarta, WIB

### 9.1 City and kecamatan lists

`src/lib/jakarta.ts` holds `JAKARTA_AREAS`: the six DKI cities and their 44 kecamatan (Jakarta Pusat 8,
Utara 6, Barat 8, Selatan 10, Timur 10, Kepulauan Seribu 2). `jakartaCity()` and `jakartaArea()` return
the canonical spelling for any case or spacing, or `null`.

- **Forms:** `JakartaCitySelect` renders the city dropdown and, with `withArea`, a dependent kecamatan
  dropdown that resets when the city changes. Used on `/venue/properti` (city + kecamatan, required city),
  `/venue/pengaturan`, `/organizer/tim` and `/mulai` (organization city, optional). If a stored value is
  outside DKI (older data), the form shows "Tersimpan: … Pilih ulang kota di DKI Jakarta."
- **Server:** `saveProperty()` rejects a non-DKI city (`listings.cityNotJakarta`) or a kecamatan from another
  city (`listings.areaNotInCity`) and stores canonical names. `createOrganization()` /
  `updateOrganization()` apply the same city rule when a city is given.
- **Search:** every "Di mana?" dropdown (home, `/cari` filters, `/jelajah`) offers **Jakarta** (all of DKI)
  and the six DKI cities (`src/lib/regions.ts`: `REGIONS = ["Jakarta"]`, `SEARCH_CITIES`). The region
  matches `city ilike '%Jakarta%'` or any DKI city, so Kepulauan Seribu is included. The home "cities" tiles
  show only DKI cities that have published spaces.

### 9.2 WIB only

Every new or saved property gets `timezone = 'Asia/Jakarta'`; the form has no time-zone field and shows
"Semua jam di Spot-In memakai WIB (Jakarta)." `src/lib/time.ts` keeps WITA/WIT support and its unit tests,
so other cities can return without touching deadline code. Existing rows with another zone keep it until
the property is saved again.

### 9.3 Application clock, business days and jobs

- **Application clock** (`src/lib/clock.ts`): `now()` is system time plus an offset stored in settings. The
  offset only moves forward and only in `demo`/`test` (FR-M38-10); the e2e suite pins the app to
  6 Nov 2026 so demo dates never expire.
- **Business days** (`src/lib/business-days.ts`): Monday–Friday not in `holiday_calendar` (national
  holidays and cuti bersama), evaluated in WIB. `businessDayDeadline(start, n, tz, holidays)` ends at 23:59
  of the Nth business day; `nextBusinessDayAt()` drives release at 10:00; `businessHoursBetween()` counts
  09:00–17:00 for response-time statistics.
- **Jobs** (`src/lib/jobs.ts`): a `jobs` table keyed by a unique `key`, run on the application clock.
  A long-lived server ticks every 30 s (`src/instrumentation.ts`). On Vercel the in-process ticker is off
  (`DISABLE_JOB_TICKER=1`); Vercel Cron (Hobby) calls `/api/cron/tick` once a day, and for 5-minute runs an
  external scheduler such as cron-job.org calls the same route with `Authorization: Bearer $CRON_SECRET`
  (`docs/ops/database.md`).

---

## 10. Catalog, event discovery and price negotiation

### 10.1 Venue catalog (M40)

`catalog_venues` (migrations 007–008) is a read-only directory imported from
`data/katalog/openspace-dki.csv` by `npm run catalog:import`: name, region (DKI city), category, area and
capacity, power, loading dock, facilities, opening hours, transit, **budget level 1–4** with a note,
contacts, source URL, **floor plan** (`/denah/<slug>.webp`) and a credited photo (`/katalog-foto/…`).
`/katalog` lists and filters it; `/katalog/[slug]` shows the floor plan and the operator's own contact.
Search shows catalog venues of the searched area under the results. Catalog venues are never bookable.

### 10.2 Jelajah acara (event discovery)

With `EVENT_DISCOVERY=on`, an organizer can tick "Tampilkan acara ini di halaman Jelajah acara" on a live page
(`event_pages.listed`). `/jelajah` lists listed pages with at least one session not yet ended, filtered by
keyword, region and "sedang berlangsung / segera", with a map. Pages stay `noindex`, out of sitemaps and
without structured data, and keep the pilot label (FR-M28-05, -17).

### 10.3 Nego harga

`requestRevision()` accepts an optional `proposedTotal` (whole Rupiah) next to the general and per-line
comments and stores it in `quotes.revision_comments`. The venue sees it on the quote builder and answers
with a new version or in the thread. Both sides see a deal-stage strip (Permintaan → Diskusi → Penawaran →
Nego harga → Sepakat) with a "next step" hint per side (`deal.*` messages).

---


## 11. Permissions model

### 11.1 Roles

From PRD §4.3, coded in `src/lib/permissions.ts` as two fixed tables:

| Permission key | Venue roles | Organizer roles |
|---|---|---|
| `org.manage` | Owner | Owner |
| `venue.threshold` | Owner | — |
| `listing.edit`, `calendar.edit`, `enquiry.respond`, `quote.send`, `documents.review`, `saved_replies.edit` | Owner, Staff | — |
| `quote.approve`, `booking.cancel` | Owner | Owner (`booking.cancel`) |
| `enquiry.view`, `booking.view` | Owner, Staff, Viewer | Owner, Member |
| `shortlist.edit`, `event.edit`, `enquiry.send`, `message.send`, `quote.accept`, `documents.upload`, `event_page.edit` | — | Owner, Member |
| `attendees.export` | — | Owner |

The database backs this up: a membership's role must belong to its org kind (CHECK), and a user can be in at most one org of each kind. A **Spot-In Admin** is `users.is_admin`; admin pages also require TOTP enrolment and a 2FA-passed session (`requireAdminPage()`, FR-M1-03, FR-M24-12).

### 11.2 Server-side checks

- Every service function receives an `Actor` (user ID + IP) and calls `requirePermission()` / `requireOrgPermission()` / `requireAdmin()` itself; pages and actions never decide access (FR-M2-14).
- Records are loaded **through** the actor's organization (e.g. `quoteForVenue` joins quote → enquiry → space → property and compares `operator_id`; `bookingFor` resolves the side from the actor's memberships). A record of another organization, a non-UUID ID and a missing record all raise the same `PermissionError`, shown as "Anda tidak punya akses …", so existence is never revealed (AC-M2-1).
- `requireVerified()` gates enquiry, quote, accept, pay and register on a verified email (FR-M1-02).
- Suspended organizations get `errors.orgSuspended`; unverified operators can't publish or send quotes (FR-M3-03).
- The acting user's role is read from the database on every call, so a role change takes effect on the next request.
- Quote-specific rules: the venue sees all versions; the organizer only sent or later states. Agreement acceptance on the venue side needs `quote.send` (Owner or Staff); balance extension needs Owner (`booking.cancel`).

---

## 12. Localization (i18n catalog)

PRD FR-M25-01/02/05:

- **One catalog**, `messages/id.json` (Bahasa Indonesia), used by next-intl on pages and by `t()` in `src/lib/i18n.ts` for server code (emails, notifications, PDFs, error messages). Services throw `AppError("<catalog key>", values)`; the web layer translates.
- **Lint rule.** ESLint `react/jsx-no-literals` (with a short allow-list of symbols such as "Rp", "m²", "·") fails the build on literal text in JSX (`eslint.config.mjs`).
- **Catalog tests.** `tests/pilot-and-catalog.test.ts` checks that every static key used in `src` exists, that every value of each dynamic key family exists (e.g. notification events, statuses), and that there is a single catalog file. In tests, a missing key throws.
- **Formatting.** "Rp 25.000.000", "12 Des 2026", and times with a WIB label (`src/lib/time.ts`; WITA/WIT labels remain supported for older rows).
- **English later.** Adding `messages/en.json` and a locale switch is the Phase 2 path; no code strings need to move for UI text.

Known gap: the lint rule covers JSX only. A few server-side strings are still literals — the receipt line labels in `src/server/bookings.ts` — and should move to the catalog before Build 2 is merged.

---

## 13. Generated documents (PDF)

`src/lib/pdf.ts` and `src/server/documents.ts` (FR-M38-01):

- One renderer, `renderPdf(spec)`, takes a document spec of blocks (heading, text, key-value, table, money rows, spacer) and draws A4 pages with `pdf-lib` and the standard Helvetica fonts (characters outside WinAnsi are mapped, e.g. "≥" → ">=").
- **Watermark by construction.** After layout, every page gets a large diagonal "PILOT" watermark, a "PILOT" badge in the top corner and a footer note with page numbers. There is no code path that renders a page without them. PDF metadata also carries "(PILOT)" in the title and "PILOT, not binding" keywords.
- The renderer returns the bytes and their **SHA-256**. For agreements, the hash is stored in `agreements.sha256` so a downloaded file can be checked (FR-M13-07).
- Documents built on it today: quote (FR-M12-09), pilot agreement "Sample agreement (pilot)" with the acceptance record on the last page (FR-M13-02/07/10), receipt and credit note (FR-M15-01), quote comparison (FR-M8-05).
- Built in Build 3: per-booking statement and CSV (`/api/documents/statement`, FR-M15-07) and the settlement statement at release (FR-M16-09, `lifecycle.ts`).
- Generated files are stored through the storage adapter as `files` rows with purpose `generated_pdf` and served only to the two parties of the booking (`/api/documents/*` re-checks access through the services).
- AC-M38-1 asks for a test that generates every document type and finds none without the watermark; the Build 2 tests check the quote and agreement PDFs. Extending the check to every type is listed in §15.

The **pilot banner** ("Mode pilot – pemesanan latihan, tidak mengikat, tanpa pembayaran nyata") is rendered by `BookingFlowBanner` only on booking-flow pages (`/pemesanan/…`, enquiry send and compare), as FR-M38-01 asks; the site-wide top banner was removed in the redesign.

---

## 14. Security and privacy

### 14.1 Authentication and sessions

- Passwords hashed with **argon2** (PRD §8). Email magic links and password reset use single-use tokens; tokens and session IDs are random 256-bit values stored only as SHA-256 hashes.
- Session cookie `spotin_session`: `HttpOnly`, `SameSite=Lax`, `Secure` when served over HTTPS, 30-day max age; idle sessions expire after the configured period (default 30 days); sessions can be listed and revoked (FR-M1-04).
- Google sign-in via OAuth; only invited emails can create accounts (FR-M1-11).
- Admin 2FA with TOTP; the TOTP check is rate-limited.
- **Rate limits** (fixed window in PostgreSQL, `src/lib/rate-limit.ts`): sign-up per IP, login per email and per IP, magic link and reset per email, TOTP per user, messages and reports per user, enquiry sends per user. Registration limits (10 per IP per hour per event page, FR-M30-10) come with Build 3.

### 14.2 Data rule (no ID, bank or card data)

- **No fields exist** for ID documents, selfies, NIK, NPWP, NIB, deeds, bank accounts or card numbers (comment at the top of `001_core.sql`; FR-M38-04, AC-M2-2). Phones are optional, unverified contact fields.
- `npm run pii-scan` (`scripts/pii-scan.ts`) fails if any column name matches the blocked list (nik, ktp, npwp, nib, passport, selfie, deed, akta, iban, bank_account, account_number, card_number, cvv) and scans text columns for 16-digit NIK-like or card-like numbers. It runs in CI against the e2e database and before the demo.
- Payment methods are test methods only; the simulator shows a test card *hint*, and no card or VA data entered by a user is stored.
- Registration questions that ask for ID numbers or sensitive data are refused (FR-M30-02).

### 14.3 Pilot guard

`assertPilotSafe()` runs when config is first loaded and throws, so the server **refuses to start**, if `PILOT_MODE` is not on, or if `XENDIT_SECRET_KEY` is set and does not start with `xnd_development_` (FR-M14-13, FR-M38-07, unit-tested). Seed scripts refuse the `pilot` environment; demo and pilot data live in separate databases (FR-M38-06).

### 14.4 Payment webhooks: signatures and idempotency

`POST /api/payments/webhook` → `handleCallback()` (PRD §10, §12.4):

1. **Verify** the `x-callback-signature` header: HMAC-SHA256 (keyed with `APP_SECRET`) over the JSON payload, compared in constant time. Invalid → HTTP 401.
2. **Store raw** in `payment_webhooks` with `signature_ok`, before any processing.
3. **Idempotency:** `unique (provider, event_id)` with `on conflict do nothing`; a second delivery of the same event returns `duplicate` and changes nothing (AC-M14-1 tests a duplicate callback).
4. **Process** inside a transaction: the payment update is guarded by `status in ('pending', 'expired')`, so even a different event for an already-paid payment can't post twice.
5. Mark `processed_at`.

In the pilot the simulator is the only sender: the tester presses "simulate paid / failed / expired" on the payment page and the simulator builds a signed callback that goes through the same handler.

### 14.5 Files

Uploads are type- and size-checked (10 MB; PDF/JPG/PNG, plus DOCX/XLSX for messages), virus-scanned before storage, photos converted to WebP, and served only through `/api/files/[id]?exp=…&sig=…` (HMAC-signed, expiring, `nosniff`, private cache) and only when the scan result is clean (PRD §8).

### 14.6 Unlisted and not indexed

- The root layout sets `robots: { index: false, follow: false }` for every page, and shortlist share pages set it again; there is no sitemap and no structured data. Event pages will be reachable only by link with a random token, excluded from search and any list (FR-M28-05).
- Pass QR codes will encode a URL with a ≥ 128-bit random token (FR-M31-02).

### 14.7 Privacy (UU PDP) and audit

- Consent records (terms, privacy, pilot notice) with version and time at sign-up; 18+ confirmation (FR-M1-09, FR-M38-03/09). The pilot notice names the hosting provider and country from admin settings (still placeholders until Q21 is answered).
- Data export as JSON (`/api/akun/ekspor`) and in-app account deletion (FR-M38-05); a documented, tested deletion job for the pilot end date (`docs/pilot-deletion.md`).
- Contact masking in message text until confirmation; the original is kept for the Admin only (FR-M10-03).
- Append-only `audit_log` (admin, system and user actions with before/after) and `org_audit_log`. Booking acceptance, agreement acceptances, confirmation and lapse are audited and shown as the booking timeline (FR-M17-01, Build 3 for the full workspace).
- CI runs `npm audit --audit-level=high` and gitleaks on every push (PRD §8). The OWASP Top 10 self-check and the restore test are still to be documented (AC-NFR-2/3).

---

## 15. UI and brand system

### 15.1 Direction

Peerspace-inspired: white canvas, large photography, near-black type, one bold purple for actions. The
older green system in `docs/mockups` is kept only as a record of the v1.2 state inventory (empty, loading,
error and permission states), which the app still follows.

### 15.2 Tokens (`src/app/globals.css`)

| Token | Value | Use | Contrast on white |
|---|---|---|---|
| `--brand` | `#5b2bd8` | Primary buttons, links, focus ring, selected states | 7.5:1 |
| `--brand-hover` | `#4a1fbf` | Hover | — |
| `--brand-soft` | `#efe9fd` | Selected backgrounds, positive notices | brand on it 6.6:1 |
| `--brand-deep` | `#21104f` | Hero gradient, saved-card visual | — |
| `--ink` | `#141414` | Body text | 18.6:1 |
| `--muted` | `#5f6168` | Secondary text | 6.3:1 |
| `--accent-warm` / `--accent-ink` | `#e0892d` / `#8a4b0f` | Waiting states (never text in the light tone) | 2.6:1 / 6.79:1 |
| `--danger` | `#b42318` | Errors | 6.57:1 |
| `--field` | `#8a8c93` | Form borders | 3.4:1 (SC 1.4.11) |

Typography: **Plus Jakarta Sans** (variable, `@fontsource-variable`). Components: Tailwind CSS 4 +
shadcn/ui on Radix, mapped onto the tokens above; shared building blocks in `src/components/kit.tsx`
(`PageTitle`, `Panel`, `Notice`, `Status`, `MoneyRow`, `Facts`, `BookingProgress`, …).

### 15.3 Brand

- **Logo:** purple location pin left of the "Spot-In" wordmark in the UI font (`Logo` in `kit.tsx`); tab
  icon `src/app/icon.svg` and `apple-icon.png`.
- **Mascot:** Spotin, a purple pin (#D89CF0 / #A322C3) with a face and round hands, used in the demo video;
  only eyes and hands animate.
- **Tagline:** "Temukan tempatnya, wujudkan acaranya!"

### 15.4 Layout and key screens

- **Navbar:** transparent over the home hero, solid elsewhere; role switch between organizer and venue with
  a slide animation; notifications and account menu.
- **Home:** interactive hero (`HeroStage`) with the search bar **Apa** (event types incl. "Apa saja") /
  **Di mana** (Jakarta + DKI cities) / **Kapan** (dates), then sections with two-way scroll animations
  (`ScrollFx`): public/pilot note, event "moments", catalog highlights, why Spot-In, DKI city tiles, host
  call-to-action.
- **Search `/cari`:** compact filter bar (pills with popovers: dates, price, attendance, more filters — the
  last holds keyword, city, type, power, activities and sort), list and map, catalog venues of the area
  under the results.
- **Space, catalog and event pages:** large photo header, facts grid, map, sticky action card.
- **Booking workspace and payment:** progress strip (`BookingProgress`), panels per step, checkout-style
  payment page (§8).
- **Forms:** labels above fields, dropdowns for fixed lists (city, kecamatan, types), inline errors at the
  top of the form (`Form`), no toasts.

### 15.5 Accessibility

WCAG 2.1 AA targets (PRD §8): contrast as in §15.2, every control labelled (dropdowns also carry
`aria-label`), keyboard reachable, visible focus ring in brand purple, skip link, `axe` checks in the e2e
run. Mobile-first for organizer, attendee and payment screens; venue dashboards target laptops.

---

## 16. External connections and integrations

No `docs/DEPENDENCIES.md` exists yet; this table is built from `src/adapters/*`, `src/server/google.ts`,
`src/app/api/*`, `.env.example` and `docker-compose.yml`. *Why* and *when* are from code and PRD §10;
Hosting is settled (Vercel + Supabase, Tokyo); the payment provider is still the simulator (Q22).

| Integration | Direction | What (data) | Why (purpose) | Where (host / endpoint / zone) | When (trigger / frequency) | How (protocol + auth) |
|---|---|---|---|---|---|---|
| Payment provider — **simulator** (active) | in-process | Charge: booking reference + kind, amount, method, expiry → `SIM-` ref and test instructions; callback: event id, ref, status, amount | Sandbox deposit/balance (FR-M14-12/13) | Inside the app (`src/adapters/payments.ts`) | Organizer starts a payment; tester clicks paid/failed/expired | Function call; callback HMAC-SHA256 (`APP_SECRET`) verified by `handleCallback` |
| Payment provider — **Xendit test mode** (not implemented) | outbound + inbound | Same as above | PRD §10 target for the pilot | ⚠️ none in code; `XENDIT_SECRET_KEY` only gates the pilot guard (`config.ts:43-48`) | — | ⚠️ Xendit authenticates callbacks with an `x-callback-token`, not the HMAC header the route checks (UNVERIFIABLE until built) |
| Payment webhook route | inbound | JSON `CallbackPayload` | Provider callbacks | `POST /api/payments/webhook` (public) | Per provider event | HTTPS; `x-callback-signature` HMAC-SHA256 with `APP_SECRET`, constant-time compare; raw payload stored; dedupe on `(provider, event_id)` |
| SMTP email provider | outbound | Recipient, subject, text/HTML body (names, booking refs, links; no ID or bank data) | Verification, magic links, invites, notifications, passes | `SMTP_URL` (⚠️ provider not chosen, Q21) | Each notification, inline after the outbox insert | SMTP via nodemailer, credentials in `SMTP_URL`; `EMAIL_DRIVER=outbox` stores only (dev/test/demo) |
| Email bounces | inbound | Bounced address | Flag users with bad email (FR-M21-07) | ⚠️ `recordBounce()` exists but no route or job calls it | — | — |
| S3-compatible object storage | outbound | Uploaded files (photos, proposals, attachments, compliance documents, problem photos, covers) and generated PDFs | File storage | `S3_ENDPOINT` / `S3_BUCKET` (MinIO in dev; ⚠️ provider Q21); `local` driver writes to disk | Upload, PDF generation, download | HTTPS REST with hand-rolled SigV4 (`S3_ACCESS_KEY`/`S3_SECRET_KEY`); users only reach files through `/api/files/[id]` signed, expiring URLs (HMAC, 1 h) |
| ClamAV (clamd) | outbound | Full file bytes | Virus scan before storing (NFR security) | `CLAMD_HOST:CLAMD_PORT` (3310); `eicar` driver in dev/test checks only the EICAR string | Every upload | Raw TCP `zINSTREAM`, no auth — must stay on a private network ⚠️; timeout 30 s → upload refused |
| Nominatim (OpenStreetMap) | outbound | Typed address + area + city, `countrycodes=id` | Coordinates for a property | `NOMINATIM_URL` (default public `nominatim.openstreetmap.org`) | Once per property save; ≤ 1 req/s per process; cached in `geocode_cache` | HTTPS GET, `User-Agent` from config, no key; 8 s timeout; failure → pin only |
| OSM tile server | outbound from the **browser** | Tile requests (reveal map area viewed and client IP to the tile host) | Maps on search, space, property, event pages and pin picker | `MAP_TILE_URL` (default `tile.openstreetmap.org`) | Map views | HTTPS GET from Leaflet, no key; attribution shown. ⚠️ OSM's public tiles have a usage policy — confirm provider (PRD §10 says a free tile tier) |
| Google OAuth / OIDC | outbound + inbound redirect | Auth code → access token → `sub`, email, `email_verified`, name | Optional sign-in (FR-M1-01) | `accounts.google.com`, `oauth2.googleapis.com`, `openidconnect.googleapis.com`; callback `/api/auth/google/callback` | User clicks "Masuk dengan Google" | OAuth 2.0 code flow, `state` cookie checked (constant time), `GOOGLE_CLIENT_ID`/`SECRET`; only existing or invited emails; hidden when not configured |
| External scheduler | inbound | Empty POST | Run due jobs on hosts where the in-process ticker is not enough | `POST /api/cron/tick` | ⚠️ frequency not set (README: "hosts can also call") | `Authorization: Bearer $APP_SECRET` |
| Uptime monitor | inbound | Health JSON (`ok`, `env`, `pilotMode`) | Availability alert (PRD §8) | `GET /api/health` | ⚠️ monitor not chosen | No auth |
| Browser geolocation | browser only | Coordinates (with permission) | "Near me" search | Client side | User click | Browser permission; city filter fallback |
| WhatsApp share link | outbound link only | Event title + URL in a `wa.me` link | Share event pages | `https://wa.me/?text=…` | User click | No API, no data sent by the server |
| **Vercel** (hosting) | inbound HTTPS | All app traffic; serverless functions | Run the Next.js app | `spot-in-kapsel.vercel.app`, region `hnd1` (Tokyo) | Always | HTTPS; env vars in Vercel project settings |
| **Supabase PostgreSQL** | outbound | All application data | Primary database | `ap-northeast-1` (Tokyo), session pooler | Every request | TLS (`sslmode=require`), credentials in `DATABASE_URL` |
| **Supabase Storage** (S3 API) | outbound | Uploaded files and generated PDFs | File storage in production | Supabase S3 endpoint (`S3_ENDPOINT`) | Upload, PDF generation, download | SigV4 with `S3_ACCESS_KEY`/`S3_SECRET_KEY` |
| **Vercel Cron / external scheduler** | inbound | Empty request | Run due jobs | `GET /api/cron/tick` | Daily (Vercel Hobby); every 5 min if an external scheduler is set | `Authorization: Bearer $CRON_SECRET` |
| GitHub Actions CI | build time only | Source code | Lint, typecheck, tests, e2e, `pii-scan`, `npm audit`, gitleaks | GitHub-hosted runners | Push to `main`, every PR | GitHub; no runtime connection |

---

## 17. Financial risks and mitigation

**Financial surface exists:** quotes and totals (`src/lib/quote-math.ts`), payment requests and sandbox
payments (`src/server/bookings.ts`), receipts and credit notes, a double-entry ledger
(`src/server/ledger.ts`), cancellations, refunds, problem adjustments and settlement
(`src/server/lifecycle.ts`). In the pilot **no real money moves** (pilot guard refuses live keys,
`src/lib/config.ts:38-49`, CONFIRMED), so every risk below is a **correctness and readiness** risk for the
sandbox ledger and for Phase 2, when real money arrives. Each claim is tagged against the code.

### Race Conditions

| # | Risk | Guarantee & evidence | Tag |
|---|---|---|---|
| R1 | Two organizers accept quotes for the same dates at the same moment (double booking) | Booking-hold insert is inside the acceptance transaction and guarded by the `calendar_no_overlap` EXCLUDE constraint; the loser gets `quotes.datesJustTaken` (`001_core.sql:361`, `bookings.ts:54-93`). Tested: `tests/build2.test.ts:164-178` | CONFIRMED |
| R2 | Two members accept the same quote twice | `SELECT … FOR UPDATE` on the quote inside the transaction and `bookings.quote_id UNIQUE` (`bookings.ts:55-56`, `004:50`) | CONFIRMED |
| R3 | Concurrent tentative holds on the same dates | Same EXCLUDE constraint inside a transaction (`calendar.ts:200-213`); tested `tests/venue-side.test.ts:165-175` | CONFIRMED |
| R4 | Confirmation evaluated twice (agreement and payment finishing together) | `maybeConfirm` locks the booking `FOR UPDATE` and only acts on `pending_agreement_and_deposit` (`bookings.ts:286-301`) | CONFIRMED |
| R5 | Two members accept the agreement at the same time | `SELECT … FOR UPDATE` is issued on the pool **outside a transaction**, so the lock is released at once; the status check and the update are not atomic and the last write wins on `acceptances` (`bookings.ts:156-163`) | CONTRADICTED (the code intends a lock it does not get) |
| R6 | Organizer starts payment twice (double click, or a second method) → two pending charges for one request, both can be paid | Reuse only when a pending charge with the **same method** exists, checked outside a transaction; no unique constraint on open payments per request. `paymentSucceeded` guards per payment, not per request, so a second paid charge posts a second ledger inflow and a second receipt (`bookings.ts:186-193, 235-240`). `reconcile()` would then report `paid_above_quote` | CONTRADICTED (duplicate payment per request is possible) |
| R7 | Organizer and venue cancel at the same time, or a cancel is double-submitted | Status is checked before the transaction; `closeBooking` updates without a `WHERE status …` guard, so both transactions can post refunds and ledger entries (`lifecycle.ts:403-410, 430-448, 454-467`) | CONTRADICTED (no idempotency guard) |
| R8 | Release job and problem resolution run together | Release uses `UPDATE … WHERE status IN ('post_event_window','on_hold') RETURNING` inside the transaction, so it posts once (`lifecycle.ts:257-259`). `resolveProblem` updates the problem without `AND status = 'open'` (`lifecycle.ts:199-206`), so a double resolve can record two adjustments | CONFIRMED for release / CONTRADICTED for resolve |
| R9 | Registrations exceed capacity | `UPDATE event_sessions SET taken = taken + 1 WHERE taken < capacity` + `CHECK (taken <= capacity)` (`event-pages.ts:296-305`, `005:95`); tested `tests/build3.test.ts:302-307`. Attendee and organizer cancelling the same registration together can decrement `taken` twice (no status guard in `cancelRegistrationTx`, `event-pages.ts:399-403, 423-431`) | CONFIRMED / minor gap |
| R10 | Enquiry limits bypassed by parallel sends | `pg_advisory_xact_lock` per organizer org inside the transaction (`enquiries.ts:198-201`) | CONFIRMED |

**Consistency model:** PostgreSQL default isolation (READ COMMITTED — no isolation level is set in
`src/lib/db.ts`), with correctness relying on row locks, conditional updates and constraints. ⚠️ Owner to
confirm whether R5–R8 are accepted for the pilot or fixed before PR #6 merges (open question 6).

### Failure Models

- **Idempotency:**
  - Webhooks: raw insert `ON CONFLICT (provider, event_id) DO NOTHING`; duplicates return `duplicate`
    (`bookings.ts:212-217`, `004:139`); tested `tests/build2.test.ts:215-228` — CONFIRMED.
  - Payment success: `UPDATE payments … WHERE status IN ('pending','expired') RETURNING` — applying the same
    payment twice is a no-op (`bookings.ts:235-236`) — CONFIRMED.
  - Lapse and release: guarded `UPDATE … WHERE status …` (`bookings.ts:343`, `lifecycle.ts:258`) — CONFIRMED.
  - Balance request: `ON CONFLICT (booking_id, kind) DO NOTHING` (`bookings.ts:417-421`) — CONFIRMED.
  - Jobs: scheduling upserts on `unique_key`; handlers check state first, so a re-run is harmless
    (`lib/jobs.ts:25-29`). Note the upsert also **re-arms a job that already ran** (`status = 'pending'`) —
    safe today only because handlers are state-guarded.
  - Cancellation and problem resolution: **not idempotent** (R7, R8) — CONTRADICTED.
  - Webhook processing is **not atomic with the dedupe insert**: if processing fails after the insert, the
    retry is treated as a duplicate and the payment is never applied (`bookings.ts:212-229`) — gap.
  - The callback `amount` is not compared with the stored payment amount (`bookings.ts:218-220`) —
    acceptable for the simulator, ⚠️ required before a real provider.
- **Retry:** jobs retry after 60 s up to 3 attempts, then `failed` (`lib/jobs.ts:56-62`); agreement PDF
  generation retries by job and alerts Admins after 3 failures (`bookings.ts:128-131`) — CONFIRMED. No
  retry for emails, receipt/statement PDFs or unprocessed webhooks; no reaper for jobs stuck in `running` —
  ⚠️ gaps.
- **Compensation / rollback:** every money mutation runs in one database transaction (accept, payment,
  lapse, cancellation, release) — CONFIRMED. Business compensation is **append-only**: refunds are new
  `refunds <- held` entries plus credit notes that reference the original receipt; ledger rows can never be
  updated or deleted (trigger `ledger_append_only`, `004:176`) — CONFIRMED. A late deposit on taken dates is
  refunded automatically (`bookings.ts:385-404`) — CONFIRMED.
- **Recovery strategy:** reconciliation per booking — ledger inflow = paid payments, ledger refunds =
  refunded, receipts − credit notes = paid − refunded, paid ≤ quote total (`ledger.ts:41-61`) — CONFIRMED,
  shown to both sides and on the Admin ledger page. Note: the `ledger_unbalanced` check (sum of all account
  balances = 0) **can never fail**, because each row adds `+amount` and `−amount`; it gives no protection.
  ⚠️ No automated alert on reconciliation failure (PRD §8 asks for one).

### Duplicate Transaction Detection

- **Detection mechanism:**
  - Provider events: `UNIQUE (provider, event_id)` on `payment_webhooks` — CONFIRMED.
  - Provider charges: `UNIQUE provider_ref` on `payments` — CONFIRMED.
  - Booking per quote: `UNIQUE quote_id` — CONFIRMED.
  - One request per kind per booking: `UNIQUE (booking_id, kind)` — CONFIRMED.
  - Double booking of dates: EXCLUDE constraint — CONFIRMED.
  - One registration per (session, email), one pass per registration — CONFIRMED.
  - Ledger: **no uniqueness** on `(ref_type, ref_id)`; duplicates are prevented only by the callers'
    guards — R6 and R7 show where that fails — CONTRADICTED for "a payment is recorded once" across
    charges.
- **Transaction identifiers:** booking reference `BK-nnnn` and receipt numbers `INV-XXXX-YYYYMM-nnnnn` from
  `receipt_counters` upserted inside the same transaction (gap-free per issuer) — CONFIRMED; provider
  reference `SIM-<uuid>`; provider event id `evt-<uuid>`; pass number `P-<booking>-<n>`; ledger rows carry
  `ref_type` + `ref_id` (payment id). There is no request-level idempotency key on server actions
  (⚠️ consider one for `startPayment` and cancellations).

### API Security

There is **no `docs/SECURITY.md`** to cross-reference yet (⚠️ run `project-documenter`). Design-review
summary from code:

- **Authentication / login:** email + password (argon2, `@node-rs/argon2`), email magic link, optional
  Google OAuth (consumer accounts, `state` cookie verified); 256-bit random session token stored as SHA-256;
  httpOnly SameSite=Lax cookie, `secure` on https; idle revocation; password reset revokes all sessions.
  Admin pages require TOTP enrolled and passed per session. ⚠️ **Not Apps Gateway SSO or Company Google
  OAuth** — compliance gap to decide (open question 3).
- **Authorization model:** role tables per org kind (`src/lib/permissions.ts:10-38`) checked server-side
  in every service; records outside the user's orgs raise a non-revealing `PermissionError`; booking access
  only for the two orgs on it (`bookings.ts:135-144`). ⚠️ **Gap:** `resolveProblemAction` uses the normal
  session and `requireAdmin()`, which checks `is_admin` but **not** TOTP, so an admin session that has not
  passed 2FA can resolve problems and record money adjustments (`src/web/actions/after.ts:75-81`,
  `src/server/access.ts:48-51`). Other admin actions go through `requireAdminPage()` — CONFIRMED.
- **Machine endpoints:** webhook HMAC + dedupe; cron Bearer `APP_SECRET`; signed, expiring file URLs.
  `APP_SECRET` is one key for cookies-adjacent HMACs, file URLs, webhook signatures and the cron token
  (domain-separated by prefix) ⚠️ consider separate secrets before Phase 2.
- **Abuse controls:** PostgreSQL fixed-window rate limits on sign-up, login, magic link, password reset,
  TOTP, messages, reports, enquiries, registration and contact (`src/lib/rate-limit.ts`); IP-based limits
  trust the first `X-Forwarded-For` value (`src/web/session.ts:15-18`) — ⚠️ only safe behind a proxy that
  overwrites it. No rate limit on `/api/payments/webhook`.
- **Encryption & sensitive data:** HTTPS is required by PRD §8 but depends on the host (Q21, UNVERIFIABLE);
  encryption at rest depends on the DB/storage provider (UNVERIFIABLE); `users.totp_secret` is stored in
  plain text (⚠️). Data rule: no columns for ID, NIK, NPWP, NIB, bank or card numbers, checked by
  `npm run pii-scan` in CI; contact details masked in messages before confirmation; phones revealed only
  after confirmation; attendee CSV export Owner-only and logged; uploads virus-scanned, type-sniffed and
  served only by signed URL. Security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy` (`next.config.ts:9-20`); ⚠️ no Content-Security-Policy.
- **Compliance:** UU PDP pilot measures — consent records with versions, pilot notice naming host and
  country (settings `pilot_hosting_provider` / `_country` still "(diisi sebelum pilot)"), data export
  (`/api/akun/ekspor`), account deletion, pilot deletion job and runbook ([`docs/pilot-deletion.md`](pilot-deletion.md)).
  Open: PSE registration (Q19), supervisor review of the pilot terms (Q25). CI runs `npm audit` and gitleaks.

---

## 18. Testing strategy

| Level | Tool | What it covers |
|---|---|---|
| Unit | Vitest (`tests/unit-core.test.ts`) | Business days (PRD example, holidays, time zones, release past a holiday), formatting, half-up money and the worked example, quote math and payment plan edge cases (balance issued immediately, full payment inside the balance window), masking string table (AC-M9/M10-5), permission matrix vs PRD tables, pilot guard. |
| Integration | Vitest on a real PostGIS database (`spotin_test`) | Service functions end to end with real SQL: accounts and orgs, listings and verification, calendar and concurrent holds, search (typo, synonyms, availability, distance), enquiries and deadlines on the app clock, messaging, admin, catalog completeness, PII scan, deletion job. Also `tests/build2.test.ts` (incl. payment channels and `INV-` numbers), `build3.test.ts`, `organizer-side`, `venue-side` (Jakarta-only city/kecamatan, WIB), `public-registration`, `catalog-import`, `maps-link`, `storage-url`: AC-M12-1…5, AC-M2-4, AC-M6-2 (two simultaneous acceptances), AC-M13-1, AC-M14-1/2, AC-M15/M16-1/2, reconciliation tamper test, fee change, event-changed quotes, comparison. |
| End to end | Playwright + axe (`e2e/`) | Demo scripts against a production build and the demo seed. All seven scenarios run in CI: **D1** venue onboarding (now picking city and kecamatan from dropdowns), **D2** search and enquiry, **D3** quote → approval → revision → comparison PDF → accept, **D4** backup quote, agreement, deposit on the checkout page, confirmed, lapse via demo clock, **D5** documents, balance (QRIS), event page, registrations, check-in, **D6** post-event window and release, **D7** cancellations. The suite pins the app clock to 6 Nov 2026. |
| Data safety | `npm run pii-scan` | Runs in CI on the e2e database after D1/D2. |
| Performance | `npm run perf:search` | p50/p95 on the 5,000-space seed. |

Rules (`AGENTS.md`, PRD §13): a requirement is **done** only when all its acceptance criteria pass through a demo step or an automated test; only then are `status: "done"` and `passes: true` set in `features.json`. Tests name the AC IDs they cover. Time-dependent tests move the app clock instead of sleeping.

---

## 19. Build status

| Milestone | Scope | Status |
|---|---|---|
| **Build 1 — listings and enquiries** | M1–M10, M24 basics, M25, M38 invite-only and consent | Done (PR #1); D1, D2 pass |
| **Build 2 — quote to confirmed** | M12 incl. backup quotes, M13, M14, M15/M16, M21, watermarks, demo clock | Done (PR #4); D3, D4 pass |
| **Build 3 — event and after** | M17, M18, M28/M30/M31/M32/M36, M22, M26, post-event window and release | Done (PR #6); D5–D7 pass |
| **Review fixes** | Concurrency and money-safety findings from the November architecture review | Done (PR #9, migration 006) |
| **Hosting** | Supabase + Vercel, cron route, open registration | Done (PR #11, #12); live |
| **UI v2 and additions** | Peerspace redesign, home search flow, catalog with floor plans and photos, Jelajah acara, Nego harga, Google sign-in, Maps-link pin, photo resizing | Done on `main` (27 Nov) |
| **Jakarta + WIB + checkout** | City/kecamatan dropdowns, WIB only, checkout-style payment page, `INV-` receipts | Branch `fitur/jakarta-wib-pembayaran`; unit/integration tests and D1–D7 pass |

Requirement status per FR is in `docs/features.json` (PRD v1.3: 204 entries). M40 catalog and M41 UI are
`in_progress` until they have automated checks beyond the catalog-import unit test.

---

## 20. Review checklist

Status mirror: ticked only where the content exists in this document.

### Architecture
- [x] Product overview provided
- [x] Objectives / goals stated (from PRD §3.1; owner confirmation pending)
- [x] Business workflow diagram included
- [x] Component diagram included
- [x] Deployment diagram included (access/trust boundary: who, from where, network-only vs public, login) — zones for DB/storage/ClamAV are assumptions until Q21
- [x] Sequence diagrams included for major use cases (B1–B8, demo scenarios D1–D7)
- [x] System boundaries clearly defined
- [x] Role-based access differences shown where they exist
- [x] All Mermaid diagrams parse locally (mmdc 11.16.0)

### Data & Integrations
- [x] Database schema documented (fields, types, descriptions) — descriptions inferred, owner confirmation pending
- [x] Transaction flow documented
- [x] Queue / data-store architecture documented
- [ ] Transaction ownership defined — inferred per module; not owner-confirmed
- [x] External connections documented (direction, purpose, protocol, auth)
- [x] Upstream / downstream dependencies listed

### Financial Risk Assessment
- [x] Race conditions identified
- [x] Failure models documented (idempotency / retry / compensation)
- [x] Duplicate-transaction prevention documented
- [ ] Recovery strategy documented — reconciliation exists; backups, stuck-job and webhook re-processing, and alerting are open

### Security
- [ ] API security reviewed (cross-referenced to SECURITY.md) — summary written from code; `docs/SECURITY.md` does not exist
- [x] Authentication documented
- [x] Authorization documented
- [x] Sensitive-data handling documented

**Outstanding work:** owner confirmation of ownership and descriptions; a `docs/SECURITY.md`; a recovery plan
(backups, stuck jobs, webhook re-processing, alerts); decisions on the open questions below.

---

## 21. Risks, known gaps and open questions

### 21.1 Technical risks

| Risk | Mitigation |
|---|---|
| Vercel Hobby cron runs once a day, so deadline jobs can run late | External scheduler every 5 minutes on `/api/cron/tick` (`docs/ops/database.md`) |
| Supabase free tier pauses an idle project | Keep the uptime monitor on `/api/health`; check before the demo |
| Free-tier quotas (OSM tiles, Nominatim, email) | Geocode once on save and cache; pin is the source of truth; check quotas before the demo |
| Users read the checkout page as a real payment | "Mode uji" line on the payment page, PILOT watermark and "bukan faktur pajak" on every receipt PDF, booking-flow banner, pilot notice at sign-up |
| Two copies of the code (org repo and personal mirror for Vercel) drift apart | Push to both after every merge; the org repo is the source of truth |

### 21.2 Known gaps

1. Properties saved before v1.3 can still hold a non-DKI city or another time zone until they are saved again; a one-off data fix can normalise them.
2. Receipts issued before v1.3 keep `PILOT-…` numbers; new ones use `INV-…`. Both are valid in reconciliation.
3. No Xendit/Midtrans test-mode driver yet; the simulator is the only provider (§8.3).
4. M40 catalog and M41 UI have no automated acceptance tests beyond the catalog import and the axe checks.
5. Email bounces: `recordBounce()` exists but nothing calls it (§16).

### 21.3 Open questions

| # | Question | Owner |
|---|---|---|
| Q27 | With open registration in production, is PSE Lingkup Privat registration needed? | Course supervisor |
| Q22 | Get Xendit (or Midtrans) test-mode access, or stay on the simulator? | Team (Eng) |
| Q23 | Pilot deletion date and who runs the deletion job | Team |

Open questions from the November review that are now settled: hosting (Supabase + Vercel, Tokyo), registration
mode (open), event discovery (opt-in), time zones (WIB only), search area (Jakarta only, former Q26).

---

## Appendix: code map

| Path | What |
|---|---|
| `src/app/` | Pages (App Router): `/` home, `/cari` search, `/ruang/[id]` space, `/katalog` catalog, `/jelajah` events, `/acara` organizer events, `/enquiry`, `/pemesanan/[id]` booking workspace and `/bayar` payment, `/e/[slug]` event pages, `/kartu` passes, `/venue/*` venue dashboard, `/organizer/*`, `/admin/*`, auth pages (`/daftar`, `/masuk`, `/verifikasi`, …), `/api/*` (documents, files, payments webhook, cron tick, health, Google callback) |
| `src/components/` | UI: `kit.tsx` building blocks, `ui/*` shadcn components, `HeroStage`, `FilterPopovers`, `MapPicker`, `JakartaCitySelect`, `PayMethodPicker`, `BookingFlowBanner`, `Form` |
| `src/server/` | Services: `accounts`, `orgs`, `admin`, `listings`, `calendar`, `search`, `catalog`, `enquiries`, `quotes`, `bookings`, `ledger`, `lifecycle`, `documents`, `event-pages`, `dashboards`, `notify`, `google` |
| `src/lib/` | Config and pilot guard, DB, clock, business days, `time.ts`, `jakarta.ts`, `regions.ts`, money and quote math, permissions, i18n, PDF, jobs, audit, rate limits |
| `src/adapters/` | `payments.ts` (simulator + channels), `email.ts`, `storage.ts` (local / S3), `scanner.ts` (ClamAV / EICAR), `geocoder.ts` (Nominatim / fake) |
| `src/web/` | Server actions, session helpers |
| `db/migrations/` | `001`–`008` |
| `messages/id.json` | Every UI string (Bahasa Indonesia) |
| `scripts/` | migrate, seed, seed-perf, perf-search, tick, pii-scan, pilot-delete, import-catalog, demo-photos, local-db.sh |
| `tests/`, `e2e/` | Vitest integration/unit; Playwright D1–D7 |
| `data/katalog/`, `public/denah/`, `public/katalog-foto/` | Catalog source CSV, floor plans, credited photos |
