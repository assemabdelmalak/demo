# ARCHITECTURE — Radd Menu

## 1. Goals and constraints

- **Production-grade from day one.** Typed end to end, tested, observable, secure, and multi-tenant.
- **Scales without a rewrite.** Start on one server. Split into separate services and managed databases only when load requires it. Everything is containerised and stateless except Postgres and Valkey.
- **Flexible.** Every external dependency sits behind an interface we own:
  - AI provider (`LlmClient`)
  - storage (`ObjectStorage`)
  - email (`Mailer`)
  - WhatsApp (`WhatsAppClient`)
  - payments (`PaymentAdapter`, later)
  - POS (`PosAdapter`, later)
- **Built for Lebanon.**
  - Patchy connectivity: offline cache and CDN.
  - Shared restaurant Wi-Fi IPs: rate-limit per device or session, not per IP.
  - Two currencies.
  - Cash-heavy payments.
  - Arabic, Arabizi and French.
- **Builder reality.** One founder plus AI coding agents. One language (TypeScript) across every app keeps the agents effective and makes future hiring easy.

## 2. What the market uses (and what we take from it)

| Company | What is public about their stack | Lesson |
|---|---|---|
| **sunday** (pay-at-table, EU/US) | Job posts: React + TypeScript guest-facing frontends, Kotlin-based APIs | Guest UI in React/TS is the norm; typed backend APIs |
| **Foodics** (MENA POS leader, ~30k restaurants) | Job posts: PHP/Laravel services, newer .NET services, relational DBs, Redis caching, queue systems, REST APIs | Relational DB + Redis + queues is the proven core for restaurant ops at scale |
| **Toast, Square** (US POS) | Large JVM/React estates (public engineering material) | Event-driven order state, strong idempotency |
| **Open-source QR ordering** (FeastQR, qr-ordering-rag, TastyIgniter) | Next.js/T3, Python/FastAPI with WebSockets, Laravel | Table tokens, a realtime kitchen queue, group orders with host/split options |

**Our choice.** We use the same proven building blocks (React front ends, a relational DB, Redis-class cache and queues, WebSockets, a REST API), all in TypeScript:

- **NestJS** gives a modular, enterprise-style backend structure similar to Laravel or Spring, but in TS.
- **PostgreSQL** is the industry default and gives us RLS, JSONB, full-text/trigram search and pgvector later.
- **Docker** keeps hosting portable: Hetzner today, AWS/GCP/Kubernetes tomorrow, with no code change.

## 3. Stack decisions

| Layer | Choice | Why | Alternatives considered |
|---|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | Shared types and schemas, cached builds, one CI | Nx (heavier), separate repos (type drift) |
| Diner app | Next.js 16 App Router, React 19 | SSR/streaming for fast first paint; ISR and caching for menus; huge ecosystem; AI agents know it well | Remix/React Router 7, Astro (less suited to the app-like cart), Flutter Web (slow first load) |
| Styling | Tailwind CSS v4 + CSS variables for restaurant themes | Fast, consistent, RTL via logical properties | CSS-in-JS (runtime cost) |
| i18n | next-intl | App Router native, ICU messages, RTL `dir` handling | i18next |
| PWA / offline | Serwist (`@serwist/next`) | Maintained Workbox-based SW for Next.js | next-pwa (unmaintained) |
| Console UI | shadcn/ui (Radix) + TanStack Query/Table + dnd-kit + Recharts | Accessible primitives, we own the code, RTL-capable | MUI (heavy), Ant (styling lock-in) |
| API | NestJS 11 on Fastify | Module boundaries, DI, guards, interceptors, Socket.IO gateway, BullMQ integration, OpenAPI. Fastify for throughput. | Hono/Fastify only (less structure), tRPC (couples clients to TS, weaker for future POS partners) |
| Validation | zod (+ nestjs-zod) | One schema for API, console and diner | class-validator (duplicated types) |
| DB | PostgreSQL 17 | RLS, JSONB, partitioning, pg_trgm, pgvector later; managed options everywhere | MySQL (weaker RLS/JSONB) |
| ORM | Drizzle ORM + drizzle-kit | SQL-first, typed, light; native support for Postgres features (RLS, pgvector) | Prisma (heavier runtime, less control over SQL) |
| Cache / queue / pub-sub | Valkey 8 | Redis-compatible (BullMQ, Socket.IO adapter), BSD-licensed | Redis 8 (fine too), RabbitMQ (extra system) |
| Jobs | BullMQ | Retries, backoff, scheduling, rate limits, dashboards | pg-boss (fine; BullMQ is more battle-tested at volume) |
| Realtime | Socket.IO 4 + `@socket.io/redis-adapter` | Rooms, reconnection, connection-state recovery, horizontal scale via Redis | Raw WS (reinventing), Pusher/Ably (cost, lock-in), Centrifugo (extra Go service; good future option) |
| Auth (staff/owners) | Better Auth (self-hosted, MIT) | Organizations, roles, invitations, email OTP, phone OTP plugin, Drizzle adapter; data stays in our DB | Clerk/Auth0 (cost, data abroad), Keycloak (heavy) |
| Diner identity | Signed device cookie + participant JWT | Anonymous, no PII, no login friction | Accounts (friction kills adoption) |
| Storage | S3 API → Cloudflare R2 (prod), SeaweedFS (local; ADR-013) | Zero egress fees on R2, CDN-friendly, portable | AWS S3 (egress cost) |
| Images | sharp in worker → AVIF/WebP variants + thumbhash | Fast, cheap, no third-party dependency | Cloudflare Images (paid; possible later) |
| AI | Anthropic Claude (Haiku 5.5 / Sonnet 5.6 / Opus 5.6; models are settings, AI_ARCHITECTURE §B3) via `@anthropic-ai/sdk` behind `packages/ai` | Strong Arabic, tool use with strict schemas, structured outputs, prompt caching, vision + native PDF, batch discounts. See AI_ARCHITECTURE.md | Multi-vendor gateway (added complexity now; the interface allows it later) |
| LLM observability | Langfuse (Cloud Hobby first, self-host later; MIT core) | Traces, cost, prompt versions, eval datasets | LangSmith (closed), Phoenix |
| Email | Resend + React Email | Simple API, good deliverability, templates in React | Postmark, SES |
| WhatsApp | Meta WhatsApp Cloud API (direct) | No BSP margin; same platform as Radd receptionist | BSPs (Twilio, 360dialog) |
| Errors / APM | Sentry | Next.js + Nest SDKs, source maps, performance | Highlight, Datadog (cost) |
| Hosting | Hetzner Cloud + Coolify v4 (open source PaaS) | Very low cost, Docker-native, S3 backups, easy deploys; no lock-in | Vercel + Railway/Render + Neon (easier but 5–10× cost at scale; vendor sprawl), AWS (more ops) |
| Edge | Cloudflare (DNS, proxy/CDN, WAF, R2, Beirut PoP) | Fast static and menu delivery in Lebanon, DDoS protection, free tier | — |
| CI/CD | GitHub Actions → GHCR → Coolify webhook | Standard, cheap | — |

## 4. System diagram

```
                    ┌────────────────────────── Cloudflare (DNS, CDN, WAF, R2) ───────────────────────────┐
 Diner phone  ──►   m.<domain>  ──────────┐        cdn.<domain> (R2 public: images, QR PDFs)              │
 Staff tablet ──►   app.<domain> ───────┐ │                                                               │
 Owner phone  ──►   app.<domain>        │ │        api.<domain>  (REST /v1, Socket.IO, SSE chat)          │
                    └───────────────────┼─┼───────────────┬───────────────────────────────────────────────┘
                                        │ │               │
                         Hetzner Cloud server(s) managed by Coolify (Docker)
        ┌───────────────────────────────┼─┼───────────────┼────────────────────────────────────────────┐
        │  ┌─────────────┐   ┌──────────▼─▼──┐   ┌────────▼────────┐        ┌─────────────────────┐    │
        │  │ console      │   │ diner          │   │ api (NestJS)    │◄──────►│ Valkey               │    │
        │  │ (Next.js)    │   │ (Next.js+SW)   │   │ REST · WS · SSE │  pub/  │ cache · queues ·     │    │
        │  └──────┬───────┘   └──────┬────────┘   └───┬─────┬───────┘  sub    │ socket adapter ·     │    │
        │         └── server fetch ──┴──────────────►│     │                 │ rate limits          │    │
        │                                             │     │ enqueue         └──────────┬──────────┘    │
        │                                    ┌────────▼┐  ┌─▼──────────────┐             │               │
        │                                    │Postgres │◄─┤ worker (BullMQ)│◄────────────┘               │
        │                                    │ 17 + RLS│  │ import · images│                             │
        │                                    └────┬────┘  │ insights · mail│                             │
        │                                         │       └──┬──────┬──────┘                             │
        └─────────────────────────────────────────┼──────────┼──────┼──────────────────────────────────────┘
                     daily backups → R2 (private) ┘          │      │
                                                              ▼      ▼
                                      Anthropic API (Claude)   Resend · Meta WhatsApp Cloud API
                                      Langfuse (traces)        Sentry (errors)
```

## 5. Components

### apps/diner (Next.js) — public, cacheable, tiny

**Routes:**
- `/t/[qrToken]` — table entry: resolve, join, menu
- `/r/[slug]` — browse-only menu, e.g. from an Instagram link
- `/r/[slug]/d/[dishId]` — deep link to a dish
- `/receipt/[token]` (P5-T04.b, ADR-073)
- `/offline`

**Data:**
- Server components fetch the **immutable menu snapshot** by version. Next.js caches it with tags.
- Client components handle the cart, chat, socket and filters.

**State:** TanStack Query for server state plus a small Zustand store for session and cart state, reconciled by `sessionVersion`.

**Service worker:**
- Precache the app shell.
- Stale-while-revalidate for snapshot JSON.
- Cache-first for images, with expiry.
- Offline fallback page.

**As built in Phase 3** (ADR-049 to ADR-058):
- **Routes:** `/t/{qrToken}`, `/r/{slug}`, `/r/{slug}/d/{dishId}` (a page of its own, and a sheet over the menu through the root layout's intercepting `@sheet` slot, ADR-052), `/offline`, `/allergen-notice`, `/privacy`, `/preview/{token}`, `/r/{slug}/manifest.webmanifest`, `POST /api/revalidate`, `/healthz`. Since P5-T04.b, `/receipt/{token}` too (below).
- **Data:** every page is server-rendered and readable without JavaScript. The table and restaurant lookups are read on every visit (`no-store`; the API's 15 s pointer cache keeps them cheap); only the menu version is kept by Next under `menu:{rid}`, and a `410` is followed once (ADR-049). Live availability and the rate are read with each render (`menuAvailability`), so sold-out dishes and both currencies come from the server.
- **Client islands:** the dish sheet's choices and live price, search and filters over the page's own snapshot (`@radd/shared/search`, ADR-054), the category tabs, `LiveMenu` (a `socket.io-client` loaded after the page is interactive; on an event it asks the server for the page again, ADR-053), the analytics queue (ADR-056), the text size (ADR-058) and the offline banner. No TanStack Query or Zustand yet: there is no session or cart before P4, and the menu's first JavaScript stays under a 180 KB ceiling (ADR-057).
- **Service worker** (`apps/diner/sw/sw.ts`, the `serwist` runtime bundled with esbuild, ADR-055): keeps this build's scripts, styles and fonts and the `/offline` page; saves the rendered pages of the current version of up to 3 restaurants (menu, category pages, dish pages, the two notices); photos cache-first (200 entries, 7 days); a page waits 3 s for the network, then the saved copy, marked so every allergen section says it may be out of date.

**As built in Phase 4** (ADR-059 to ADR-068):
- **No new route.** Joining, the table bar, the Table sheet, sending, calls and the thank-you screen all live on `/t/{qrToken}`; the dish sheet (`/r/{slug}/d/{dishId}`, also `?item={id}` to change a draft) reads where the diner sits from a small store the table page writes (`lib/seat.ts`, `lib/table-order.ts`). The receipt route came with P5-T04.b: `/receipt/{token}`, rendered on the server on every visit (`no-store`, no referrer, no indexing, never saved by the service worker) and readable without JavaScript (ADR-073).
- **State:** no Zustand or TanStack Query (plan question 5). One `SessionStore` (`@radd/shared` `session-state.ts`: pure reducers per GROUP_ORDERING §9 event, the phone's own changes laid over and settled by version) fed by `useTableSession`: the state route on every connect and on a version gap, then the participant socket's events (ADR-061).
- **What loads when:** only the table's pill (`TableJoin`) and the header's **Call staff** button are in the first JavaScript; the ordering code (join sheet, Table sheet, share, send, calls) comes with `import()` on the first tap, or once the page is idle for a phone that joined before, so the menu stays under its 180 KB ceiling and a diner who only reads never downloads it (ADR-059, ADR-065).
- **What the phone keeps:** the join answer's session and participant token in `localStorage` (`radd.table.{qrToken}`) and the name and emoji (`radd.diner.name`); the token works only with the same phone's `rm_dev` cookie. Offline, ordering is off and nothing is queued.

### apps/console (Next.js) — authenticated

Route groups:
- `(owner)` — onboarding, menu, allergens, import, tables, team, AI settings, insights, settings
- `(staff)` — live floor, bills
- `(kitchen)` — KDS
- `(admin)` — super admin

Layouts are role-gated and work on phone and tablet. Built with shadcn/ui (hand-adapted for now, ADR-020).

As built in Phase 1 (ADR-030): `(auth)` holds sign-up, email verification, sign-in (password or code, then two-factor), password reset, two-factor settings, invitation acceptance and onboarding step 0. `(owner)` serves owners and managers, under `/r/{restaurant}/…` since P2-T01.a (ADR-036), the daily report at `/r/{restaurant}/reports` (P5-T05.b, ADR-074): `/` opens the restaurant used last, and an organisation without one sees "No restaurant yet". The console's server checks the role on every shell and sends a member to their own shell; super admins see `(admin)`. Shared tablets switch staff by PIN (ADR-026): the team page registers a browser as a tablet, and its `/switch` page (no sign-in) lists the members who have a PIN and shows the PIN pad (P2-T11.b, ADR-044). The tablet's three device calls go to the console's own address, which relays them to the API, so the device cookie lives on the console's host and the console's server forwards it with the session cookie when it renders pages (P2-T11.c, ADR-026 amendment).

As built in Phase 2: "Create your restaurant" (`/onboarding/restaurant`, the first step of the UX §7 wizard; since Phase 6 the settings page then leads to the import) and, under `/r/{restaurant}/`, Settings, Menu (categories, dishes with the dish drawer, groups of options, kitchen stations, and the publish bar with Preview, Publish and the versions), Allergens (the matrix), Tables (areas, tables, new codes, the print dialog) and Team (members, invitations, PINs, tablets). Insights stays a placeholder until P8.

As built in Phase 6 (ADR-076, ADR-078, ADR-079): `/r/{restaurant}/menu/import` (putting the pages together, the reading, the draft beside its photos, the summary) and `/r/{restaurant}/menu/glossary` (the owner's own words); the menu page has a section Translations. PDF.js is loaded only when a PDF is chosen.

As built in Phase 4 (ADR-060, ADR-064, ADR-065): `(staff)` holds the live floor `/floor` (orders waiting with Accept all and Review, calls, ready dishes, table tiles, the sound switch) and a table's detail `/floor/sessions/{sid}` (people, lines, add a dish for someone, a guest without a phone, move, share, void, move the party, remove, close); `(kitchen)` holds the kitchen display `/kitchen` (dark, one card per order, station filter, bump). Both read with TanStack Query and listen on `/staff` (`useStaffSocket`), reading again on every event, connect and gap. A PIN tablet reaches them through the console's own address: the console relays the floor's, the detail's and the kitchen's routes and Socket.IO's long-polling at `/socket.io` with the device cookie (ADR-026 amendment, ADR-060). Owners and managers are sent to `/r/…`, where the same floor and table detail are at `/r/{rid}/floor` (P5-T03.c, ADR-072: a default until the owner answers); `/floor` is for floor staff, the kitchen for kitchen members.

### apps/api (NestJS + Fastify)

- REST `/v1/*`. OpenAPI at `/v1/docs` in non-production environments.
- Better Auth handler mounted at `/v1/auth/*` as a raw Fastify route; its responses keep Better Auth's JSON shape (ADR-023). The same bridge resolves the session cookie for every other route and confines shared-tablet PIN sessions (ADR-026).
- Access control (ADR-024): every route declares a policy (`@Public`, `@AuthenticatedOnly`, `@RequirePermission(action)`, `@RequireSuperAdmin`); one global guard refuses undeclared routes, resolves the organisation (from `:rid` or the active one) and checks the role against `packages/shared/src/permissions.ts` (ADR-025). Tenant-scoped handlers run in one `withTenant` transaction shared by repositories, `AuditService` (ADR-031) and `OutboxService` (ADR-028).
- `/v1/admin/*` and Bull Board at `/v1/admin/queues` for super admins (ADR-027), on a separate `app_admin` pool.
- Email through `packages/mail` (`Mailer`, SMTP to Mailpit locally): auth codes are sent by the API directly, invitations through the `notify.email` queue (ADR-029).
- Socket.IO namespaces:
  - `/diner` — participant token auth
  - `/staff` — console session auth plus restaurant membership
- SSE endpoint for chat: `POST /v1/public/chat`.
- Global pieces:
  - request ID
  - pino logger
  - zod pipe
  - problem+json filter
  - throttler (Valkey storage)
  - Helmet
  - CORS and the `Origin` rule, by path (ADR-045)
  - idempotency interceptor
- As built in Phase 4: `sessions` (join, the participant token and its guard, the state route, lines, shares, rounds, calls, leave, remove, rating; `SessionsService.publish` is the one way a session change reaches its rooms), `floor` (the live floor, deciding rounds, a table's detail, staff adds, guests, move, share, void, transfer, remove, close, staff's answers to calls) and `kitchen` (the board, a dish's moves, bump, served). Every change locks the session's row, bumps its version once and writes outbox events with that version (ADR-059 to ADR-065). A Fastify hook refuses the null character in any body or query with `400` before a route runs (security review of Phase 4).

### apps/worker (NestJS standalone + BullMQ)

| Queue | Purpose | Concurrency |
|---|---|---|
| `image.process` | sharp variants, thumbhash, EXIF strip; a menu page's one private copy (ADR-076) | 4 |
| `image.logo_png` | PNG copy of a restaurant logo for the printed table tents (ADR-043) | 2 |
| `menu.publish` | declared but unused: publishing runs in the request (§6.5, ADR-041); may carry cache warm-up later | 2 |
| `import.extract` | per-page extraction via Claude; two readers and a stronger one for difficult pages (P6-T02.b, ADR-077); four attempts, 10 s apart and doubling | 3 (rate-limited per org) |
| `import.finalize` | the pages read become one draft menu (P6-T02.c, ADR-078) with its missing language filled (P6-T04.a, ADR-079) and allergens suggested (P6-T05, ADR-080) | 4 |
| `ai.translate` | fills the empty languages of a menu on demand, one job at a time for a restaurant (P6-T04.a, ADR-079) | 2 |
| `ai.allergen_suggest` | suggests allergens for dishes on demand, one job at a time for a restaurant; writes suggestions only (P6-T05, ADR-080) | 2 |
| `events.flush` | batch-insert analytics events from a Valkey stream | 1 |
| `chat.classify` | nightly: submit and poll a Message Batch | 1 |
| `insights.daily` | nightly rollups | 1 |
| `insights.weekly` | Monday report generation + delivery | 1 |
| `notify.email` / `notify.whatsapp` | outbound messages | 4 / 2 |
| `sessions.housekeeping` | abandon idle sessions with nothing sent (90 min) every 5 min; as built (P4-T12, ADR-065) the floor flags long-open tables from `openedAt` itself, so the job writes nothing for them | 1 |
| `sessions.join_timeout` | turn away a join request nobody answered in 120 s (delayed job, ADR-059) | 4 |
| `db.maintenance` | daily at 03:00 UTC: menu files and drafts past their date (ADR-076); other retention later (partitions are made by `events.flush`'s worker, ADR-056) | 1 |
| `subscriptions.reminders` | expiry reminders, downgrade after grace (daily) | 1 |
| `outbox.dispatch` | reliable domain events → sockets / integrations | 2 |

### packages

- `db` — schema, migrations, RLS SQL, `withTenant()`, repositories base, seed.
- `storage` — the `ObjectStorage` port, an S3 adapter (R2, SeaweedFS locally) and an in-memory adapter for tests (ADR-040).
- `mail` — the `Mailer` interface, the SMTP adapter and the plain auth email templates (ADR-029).
- `shared`:
  - enums
  - zod DTOs
  - `money` (format, parse, the second currency and its rounding step; ADR-051)
  - `billing` (split engine)
  - `permissions`
  - `plans`
  - `search` (Arabic normalisation, Arabizi map, synonyms, scoring and the menu filters; ADR-054)
  - `analytics` (menu event types and their rules; ADR-056)
  - `open-status` (open or closed now in the restaurant's timezone, past midnight; ADR-049)
  - `allergens` (codes + AR/EN/FR names)
  - `menu` (editing rules, schedules, availability, and the pure snapshot, AI-context, diff and stats builders used by publish and the seed; ADR-038, ADR-041)
  - `tables` (QR tokens, table URLs and the tent's fixed words; ADR-043)
  - `ordering` (Phase 4: the one order-line rule both sides run, shares and fractions, rounds, the floor, a table's detail, the kitchen display, waiter calls and the session's life; ADR-062 to ADR-065), `sessions` (the join, the views and the state DTO) and `session-state` (the phone's reducers and store, ADR-061)
  - `diets`
- `ai`:
  - `LlmClient`, Anthropic adapter, cost table
  - prompts (versioned)
  - tools
  - safety (lexicons, guards, templates)
  - context builder
  - eval runner and datasets
- `ui` — design tokens, theme presets, shared components (PriceTag, AllergenBadge, AllergenCard, DishCard, Sheet, etc.).
- `api-client` — OpenAPI-generated types (`openapi-typescript`), `openapi-fetch` client, socket event type map.
- `config` — tsconfig bases, ESLint flat config, Prettier, env zod schemas per app.

## 6. Key flows

### 6.1 Menu load (diner)

1. `GET m.<domain>/t/{qrToken}` → Next.js server calls `GET /v1/public/tables/{qrToken}`.
   - Returns: restaurant public profile, table, open-session summary, `menuVersion`.
   - Cache: 15 s at Cloudflare, keyed by token.
2. Server fetches `GET /v1/public/menus/{restaurantId}/versions/{v}`.
   - **Immutable**: `Cache-Control: public, max-age=31536000, immutable`.
   - Also cached in Next.js and Valkey.
3. HTML streams with the menu. The client hydrates small islands: search, sheets, table bar.
4. The client fetches live availability (`GET /v1/public/restaurants/{id}/availability`, 10 s TTL) and subscribes to `restaurant:{id}:public` for `menu.availability_changed`.

As built (Phase 3, ADR-049, ADR-053): the table lookup answers the restaurant's public profile from the published snapshot, the table, `menuVersion` and the open status (the open-session summary comes with P4); the diner's server reads it, the version (kept by Next under `menu:{rid}`) and the availability answer, and renders the whole page, sold-out marks and both currencies included. The phone opens the public `/diner` namespace with its `rm_dev` device cookie and `{ restaurantId }`; on `menu.availability_changed`, `menu.published` or `restaurant.settings_changed` it asks the server for the page again (250 ms debounce), and it does so after reconnecting or returning to the page.

### 6.2 Join table and group order

1. Join: `POST /v1/public/tables/{qrToken}/join`. This sets the device cookie if missing and returns `participant`, `session` and a participant token cookie.
2. The socket connects to `/diner` with the token and joins `session:{sid}`.
3. Add item: `POST /v1/public/sessions/{sid}/items` with an Idempotency-Key.
   - DB transaction: insert item and bump `session.version`.
   - The outbox writes `item.upserted`.
   - The API emits to the session room after commit.
4. Send: `POST /v1/public/sessions/{sid}/rounds`.
   - Items move to `pending_approval` (or `accepted`).
   - The API emits to the session room, `restaurant:{rid}:staff` and, if accepted, `restaurant:{rid}:kitchen`.
5. Staff accepts the round → statuses change → the kitchen bumps items → diners see live statuses.
6. Bill: `GET /v1/public/sessions/{sid}/bill` computes with `packages/shared/billing`. Staff record payments, then close: the bill is kept in `bill_snapshots` and each phone gets its own receipt link (ADR-073). The daily report adds up the bills kept that day and their payments (ADR-074).

As built (Phase 4, ADR-059 to ADR-067): the join needs the `rm_dev` cookie the table page already set (`401 DEVICE_REQUIRED` otherwise) and answers the participant token in an `rm_pt` cookie and in the body; the phone keeps the body's copy for the socket. On every connect the phone reads `GET …/state` first, then applies events one version at a time. A send re-checks and re-prices every line under the session's lock (`409 PRICE_CHANGED` asks the person to look first). Staff decide on `/floor` (`POST /v1/restaurants/{rid}/rounds/{id}/decide`), the kitchen moves dishes on `/kitchen`, the floor marks them served, and staff close the table from its detail (refused while an order waits); the bill (step 6) comes with Phase 5. With group ordering off each phone's own lines and events go to its own room `participant:{pid}`, never the table's (ADR-067).

### 6.3 AI chat

`POST /v1/public/chat` (SSE). Details are in AI_ARCHITECTURE.md §5.

In short:
1. Pre-route (lexicon).
2. Build cached context.
3. Claude Haiku 5.5 with strict tools.
4. Execute the tool loop on the server against the snapshot and DB.
5. Stream gated sentences plus UI blocks.
6. Output guard.
7. Persist.

### 6.4 Menu import

1. Console uploads the pages (presigned, kind `menu_page`; the browser turns a PDF into pictures with `pdfjs-dist`; ✅ P6-T03.a, **Menu → Import**) or a CSV file; the worker keeps one clean private copy of each and deletes the original → `POST /v1/restaurants/{rid}/imports` → `import.extract` jobs, one per page or CSV part (ADR-076).
2. The last page's job queues `import.finalize`, which merges the pages into the draft (✅ P6-T02.c, ADR-078), has the missing language translated (✅ P6-T04.a, ADR-079) and allergens suggested (✅ P6-T05, ADR-080), side by side and with no transaction open, and sets the job to `needs_review` whatever became of either.
3. Progress events go over `/staff` socket room `org:{orgId}:imports`: `import.progress`, `import.failed`, `import.ready`.
4. The owner reviews and applies. Draft items are created; allergen rows are created as suggestions only.

### 6.5 Publish

As built (P2-T08.a, ADR-041): publishing runs **in the request**, not as a `menu.publish` job. A snapshot of a few hundred dishes takes milliseconds, and the owner sees the new version number, the stats and the diff at once.

1. `POST /v1/restaurants/{rid}/menu/publish` opens its own `repeatable read` transaction (retried once on a serialisation failure), locks the restaurant row and reads the whole draft from one snapshot, so a change committed halfway can never pair old allergen rows with new ingredients, and two simultaneous publishes become the next two versions.
2. In that transaction it builds `snapshot` (diner JSON) and `ai_context_text` with the pure builders in `packages/shared/src/menu/`, hashes the content, inserts into `menu_versions`, sets the pointer (and `live` for a draft restaurant), and writes the audit entry and the `menu.published` outbox event.
3. After the commit it deletes the Valkey pointer key (before the event goes out, so a diner who refetches on it gets the new pointer), publishes the event, and calls the diner revalidate webhook (`POST {DINER_PUBLIC_URL}/api/revalidate` with `x-revalidate-secret` and the body `{ tags: ["menu:{rid}"] }`, 2 s timeout). A failure there is logged and never fails the publish: the version is already durable and the caches expire within 15 s.

The seed publishes with the same code (`publishMenuVersion` in `packages/db`). The `menu.publish` queue stays declared but unused; it may carry warm-up work later. The diner's `/api/revalidate` route (P3-T01.b, ADR-049) checks the secret in constant time and drops the tagged menu version from Next's cache; the table and restaurant lookups are not kept by Next, so a publish reaches the next page view at once.

## 7. Data and caching strategy

| Data | Source of truth | Cache | Invalidation |
|---|---|---|---|
| Published menu snapshot | `menu_versions.snapshot` | Cloudflare (immutable URL by version), Next.js tag cache, Valkey `menu:{rid}:v{n}` | New version → new URL; pointer cached 15 s |
| Current version pointer | `restaurants.published_menu_version_id` | Valkey 15 s (`menu:{rid}:pointer`, with the public profile and hours); the table and restaurant lookups `public, max-age=15` | Publish deletes the key (P2-T08); the diner's server reads the lookups `no-store` and its revalidate webhook drops the `menu:{rid}` tag (P3, ADR-049). No Cloudflare purge: 15 s is the bound |
| Saved menu on the phone | the rendered pages of the current version | the diner's service worker, up to 3 restaurants | a newer version fetches the pages again and deletes the rest; a 404 or 410 drops a page (ADR-055) |
| Menu analytics | `menu_events` | Valkey stream `analytics:menu-events`, capped at 200,000 entries (no IP address or user agent) | the worker's `events.flush` empties it every 10 s (ADR-056) |
| Menu preview (draft) | built from the draft on demand | Valkey `menu-preview:{token}`, 1 h; the restaurant's open links in `menu-previews:{rid}` | expires, or deleted at once when the link is cancelled; never cached elsewhere (`no-store`) |
| Dish and option availability (86) | `menu_items.is_available`, `modifier_options.is_available` | Valkey `avail:{rid}` (15 s), stamped with the generation in `avail:{rid}:gen`; public route 10 s | After commit the generation is bumped and the copy deleted; a copy of an older generation is ignored and rebuilt from Postgres; socket event (ADR-042) |
| Session state | Postgres | none (fetched on demand, small) | `session.version` bump on every change |
| Exchange rate | `restaurants.lbp_rate` (+ history) | inside snapshot and availability payload | Rate change publishes a lightweight `restaurant.settings_changed` event; bill locks the rate at request time |
| AI context | `menu_versions.ai_context_text` | Anthropic prompt cache (5 min or 1 h TTL) | New version = new prefix |
| Rate limits, idempotency keys, presence | Valkey | TTL keys | auto-expire |

## 8. Realtime design

**Namespaces:**
- `/diner` — auth by participant JWT (P4-T03); ✅ a public handshake by device cookie and restaurant joins only `restaurant:{rid}:public` (P3-T09, ADR-053)
- `/staff` — auth by Better Auth session cookie plus restaurant membership check

**Rooms:**
- `session:{sid}`
- `restaurant:{rid}:public` (availability)
- `restaurant:{rid}:staff`
- `restaurant:{rid}:kitchen`
- `org:{oid}:imports`

**Delivery:** at-least-once *notification*. Every session event carries `sessionVersion`. A client that sees a gap (`incoming > local + 1`) calls `GET /sessions/{sid}/state` and replaces local state.

**Reliability:**
- Transactional outbox. Every state change inserts an `outbox_events` row in the same transaction.
- The API emits immediately after commit (fast path).
- The `outbox.dispatch` worker re-emits anything not marked dispatched within 5 s (safety net). It connects as `app_worker` and reaches other tenants' events only through two definer functions granted to it alone.
- Both emit through `@socket.io/redis-emitter`; each room goes only to its own namespace, and every event carries its outbox ID so clients can drop duplicates. The gateway (`RealtimeGateway`, Redis adapter) delivers the public room since P3-T09 (ADR-053); the other rooms reach Valkey only until P4-T03 (ADR-028).
- Connection-state recovery is not available with the classic Redis adapter. The diner page re-reads on reconnect instead (ADR-053); P4-T03 relies on `sessionVersion` gaps for session rooms.

**Scale-out:**
- Valkey adapter for cross-instance broadcast.
- With more than one API instance, either use sticky sessions (needed for the long-polling fallback) or set `transports: ['websocket', 'polling']` and sticky cookies at the load balancer.

**Presence:** Valkey sorted set `presence:{sid}` scored by last heartbeat (every 25 s). Members older than 60 s are offline.

**As built in Phase 4** (ADR-060, ADR-061, ADR-067):
- `/diner` takes either `{ restaurantId }` (public, P3-T09) or `{ token }`, the participant token, which counts only with the same phone's `rm_dev` cookie; a participant socket joins `session:{sid}`, `restaurant:{rid}:public` and its own `participant:{pid}`. `/staff` reads the console's cookies like every HTTP route and joins `restaurant:{rid}:staff` (`session.read`) and `restaurant:{rid}:kitchen` (`kitchen.read`); rooms come from the handshake only. Twelve refusal codes (`REALTIME_REFUSALS`).
- No connection-state recovery: every client re-reads on every connect and on a version gap (`SessionFeed` in `@radd/api-client`, events de-duplicated by `eventId`, a gap queues later events and re-reads). A participant socket is dropped when its token expires or the person leaves, is removed or the table closes; every socket's standing is read again every 5 minutes.
- Presence is `presence:session:{sid}` (participant → last ping, 4 h expiry); `presence.ping` every 25 s, online for 60 s. A tablet's socket goes through the console's `/socket.io` relay with long-polling only (WebSockets refused there), which needs sticky sessions once the API runs more than one instance (HANDOFF §10, P10).

## 9. Multi-tenancy and boundaries

- **Tenant = organization.** An organisation has 1..n restaurants.
- Every tenant table carries `organization_id`. Restaurant-scoped tables also carry `restaurant_id`.
- **RLS:**
  - Policies compare `organization_id` with `current_org_id()`, which reads `current_setting('app.org_id', true)`.
  - `withTenant(orgId, fn)` opens a transaction and runs `set_config('app.org_id', $1, true)` (transaction-local, like `SET LOCAL`, but it accepts a parameter).
  - The API (`app_runtime`) and worker (`app_worker`) roles have no `BYPASSRLS` (ADR-021).
  - Super admin operations use a separate `app_admin` role connection, used only by the `admin` module and fully audited.
  - References between tenant tables include `organization_id`, so a crafted ID cannot cross organisations (ADR-022).
- **Public reads** (`withPublic(fn)` sets `app.public = 'on'` for the transaction) go through:
  - `menu_versions`: a policy allows reading the row a live restaurant currently publishes
  - the `public_restaurants` view: public columns of live restaurants only
  - dedicated public repositories that never touch private tables without an explicit restaurant scope
- **Before a tenant is known**, the API resolves a restaurant's organisation with the `restaurant_org(id)` function, which returns the ID and nothing else; it then checks membership and calls `withTenant`.
- **Across tenants on purpose:** slugs are unique across organisations, so the slug check calls `restaurant_slug_available(slug)`, which returns one boolean and nothing about who holds a slug (API role only, ADR-037).
- **Diner tokens** carry `rid` and `sid`. Every public session endpoint verifies the path `sid` equals the token `sid`.

## 10. Internationalisation

- **UI locales:** `en` (default, LTR), `ar` (RTL). `fr` messages are added in a later phase.
- **Locale resolution (ADR-009, "always English first"):** the `NEXT_LOCALE` cookie (set when the diner taps the language switch) → the restaurant's `default_locale` → `en`. `Accept-Language` is not used. The console and pages with no restaurant (sign-in, `/offline`, errors) use cookie → `en`.
- **Content:** `LocalizedText = { ar?: string; en?: string; fr?: string }` in JSONB, with the languages a machine wrote marked per field in `translation_meta` (ADR-079).
- **Fallback order:** requested → restaurant default → `en` → first available in the order en, ar, fr. Missing UI messages fall back to the English string at runtime; CI still fails on missing `ar` or `en` keys.
- **Numbers:** Western digits by default. Currency formats live in `packages/shared/money`.
- **Search normalisation** (`packages/shared/search`):
  - strip tashkeel and tatweel
  - unify alef forms (أ إ آ → ا), ya / alef maqsura (ى → ي), ta marbuta (ة → ه)
  - lowercase Latin and strip accents
  - map Arabizi digits (2→ء/ق, 3→ع, 5→خ, 7→ح, 8→غ, 9→ق)
  - apply a curated dish synonym list (fattoush/fattouch/فتوش, kibbeh/kebbe/كبة, …)
  - Postgres side: `unaccent` + `pg_trgm` on a generated `search_text` column

## 11. Files and images

- **Upload (ADR-040):** `POST /assets/presign` creates a `pending` asset and a presigned PUT (10 minutes) direct to R2 (SeaweedFS locally) that signs the declared `Content-Type` and `Content-Length`. Originals go to the **private** bucket at `uploads/{orgId}/{assetId}`: phone photos can carry a location. After the upload, `POST /assets/{id}/complete` reads the stored size and type back (the API never relies on the bucket enforcing the signature), deletes a mismatch, and queues `image.process`; the worker validates the magic bytes and processes. HEIC is refused at presign. Storage sits behind `ObjectStorage` in `packages/storage` (S3 adapter and an in-memory one for tests).
- **Variants (ADR-040):**
  - widths 320 / 640 / 1280, never wider than the original
  - AVIF (quality 55, effort 2) + WebP (quality 70)
  - thumbhash placeholder
  - EXIF and every other metadata stripped: only decoded pixels are re-encoded
  - at most 100 megapixels; a failed asset records why (`assets.failure_reason`)
- **Buckets:**
  - `radd-assets` (public) — served at `cdn.<domain>`, immutable keys `/{orgId}/{assetId}/{variant}.{ext}`
  - `radd-private` — upload originals (`uploads/{orgId}/{assetId}`), menu pages to import (`menu-pages/{orgId}/{assetId}.jpg`, shown through links signed for 10 minutes, deleted at their date, ADR-076) and exports (backups use their own `radd-backups` bucket, DEPLOYMENT §7)

## 12. Observability

- **Logs:** pino JSON with `requestId`, `orgId`, `restaurantId`, `sessionId`, `userId`. No PII or tokens. Coolify keeps them; ship to Loki/Grafana later.
- **Errors:** Sentry in all four apps. Release version = git SHA. Source maps uploaded in CI.
- **Health:** `/v1/health/live` (process) and `/v1/health/ready` (DB, Valkey, queue ping). Uptime monitor on these plus the diner home.
- **AI:** as built in Phase 6, the model, tokens and cost of every page are on its row (`import_job_pages`), an import's on the import, each organisation's month in `usage_counters` and the platform's in `ai_spend`; no menu text in any log. From Phase 7: a Langfuse trace per chat turn (model, tokens, cache hits, cost, latency, tool calls, guard actions) and a daily cost alert per organisation and globally.
- **Business metrics:** `daily_metrics` tables power insights and the admin dashboard.

## 13. Environments

| Env | Where | Data |
|---|---|---|
| local | Docker Compose (Postgres, Valkey, SeaweedFS, Mailpit) + `pnpm dev` | seed |
| staging | `*.staging.<domain>` on the same Coolify host (separate resources) | seed + test orgs |
| production | `m.`, `app.`, `api.`, `cdn.` `<domain>` | real |

## 14. Scaling path

| Stage | Load | Topology |
|---|---|---|
| 1 (POC/pilot) | ≤ 50 restaurants | One Hetzner server (8 vCPU / 16–32 GB), all containers via Coolify, daily backups to R2 |
| 2 | ≤ 300 restaurants | Dedicated DB server (or managed Postgres), app server with 2× api + worker, Hetzner Load Balancer with sticky cookie, Valkey on its own box |
| 3 | 300+ / multi-country | Kubernetes (k3s on Hetzner or a managed K8s/ECS), Postgres HA (Patroni or managed) + read replica for insights, Centrifugo or a dedicated realtime tier if sockets exceed ~50k, region near the Gulf (e.g. AWS me-central-1) if latency demands |

Code does not change between stages. Only env vars and deployment manifests do.

## 15. Open source we use and reference

**Direct dependencies** (all permissive licences unless noted):
- Next.js, React, NestJS, Fastify, Socket.IO + Redis adapter, BullMQ
- Drizzle ORM, PostgreSQL, Valkey, Better Auth
- next-intl, Serwist, TanStack Query/Table, shadcn/ui + Radix, Tailwind, dnd-kit, Recharts, zod
- sharp, qrcode, @react-pdf/renderer, ExcelJS, papaparse, pino
- Vitest, Playwright, Testcontainers, fast-check, axe-core
- Coolify (Apache-2.0)
- Langfuse (MIT core)

**Reference projects** (study patterns; check the licence before copying any code):

| Project | What to learn |
|---|---|
| **TastyIgniter Group Order** (MIT) | Group-order UX: host invites, host pays all or split, spending limits, reminders |
| **qr-ordering-rag** | Table-token rate limiting (diners share Wi-Fi), WebSocket kitchen queue, assistant fallback when the internet is down |
| **FeastQR** | Next.js QR-menu SaaS structure, print templates |
| **split-bill** | Atomic claim operations; reconcile per-person amounts "to the last cent"; tax and service follow the bill |
| **EatSync** | Shared cart with lock/ready status, user-wise split |
| **Docling / Marker / OpenDataLoader PDF** | Fallback PDF/table parsing if needed. Primary extraction uses Claude vision + native PDF input. |

## 16. Future integrations (interfaces defined now, implemented later)

```ts
interface PosAdapter {            // packages/shared/integrations/pos.ts
  id: 'omega' | 'bimpos' | 'foodics' | string;
  syncMenu(restaurantId: string): Promise<PosMenuSyncResult>;
  pushRound(round: AcceptedRoundDTO): Promise<{ externalOrderId: string }>;
  fetchBill?(sessionId: string): Promise<PosBill>;
}
interface PaymentAdapter {        // packages/shared/integrations/payments.ts
  id: 'areeba' | 'netcommerce' | 'whish' | string;
  createIntent(input: PaymentIntentInput): Promise<{ redirectUrl?: string; reference: string }>;
  handleWebhook(req: RawWebhook): Promise<PaymentEvent>;
}
```

Both are behind feature flags, with one implementation per provider in the `integrations` module.
