# IMPLEMENTATION PLAN — Radd Menu

## How to use this plan

**Order.** Work strictly in order: Phase 0 → Phase 10. Each task has the following parts:

- **Do**: what to build. The detailed specs are referenced, not repeated.
- **Accept**: acceptance criteria. Every item must be true before the task counts as done.
- **Test**: the tests you must write.

**Phase end.** Each phase ends with a **Demo checkpoint** for the owner. Open the phase PR, include the demo steps in it, and update `docs/PROGRESS.md`.

**Size.** Each task is roughly 0.5–2 days for an agent. If a task grows beyond that, split it into sub-tasks `PX-TYY.a`, `.b`, and so on, and record the split in PROGRESS.md.

**Spec references.**

| Short name | File |
|---|---|
| PRD | docs/PRD.md |
| ARCH | docs/ARCHITECTURE.md |
| DM | docs/DATA_MODEL.md |
| API | docs/API.md |
| GO | docs/GROUP_ORDERING.md |
| AI | docs/AI_ARCHITECTURE.md |
| AS | docs/ALLERGEN_SAFETY.md |
| UX | docs/UX_SPEC.md |
| SEC | docs/SECURITY.md |
| TEST | docs/TESTING.md |
| DEP | docs/DEPLOYMENT.md |
| SEED | docs/SEED_DATA.md |

---

## PHASE 0 — Foundation

Goal: a monorepo with all four apps running locally, quality gates in place, and green CI.

### P0-T01 Monorepo scaffold

**Do:**
- pnpm workspaces, Turborepo, Node 24 LTS (`.nvmrc`, `engines`), TypeScript 5.x strict.
- `packages/config` with:
  - tsconfig bases (`base`, `nextjs`, `nest`, `library`);
  - ESLint flat config (typescript-eslint strict, import order, no-floating-promises, react-hooks, jsx-a11y for UI);
  - Prettier.
- lefthook (or husky) + lint-staged.
- commitlint (Conventional Commits).
- `.editorconfig`, `.gitignore`, `README.md` (dev quickstart).
- Renovate config: group minor/patch updates weekly; pin exact versions.

**Accept:**
- `pnpm install && pnpm lint && pnpm typecheck` pass on the empty skeleton.
- Commit hooks run.

**Test:** CI runs lint and typecheck.

### P0-T02 Env configuration

**Do:**
- `packages/config/env`: a zod schema per app (api, worker, diner, console), built from `.env.example`.
- `loadEnv(appName)` fails fast with a readable list of missing or invalid variables.
- Next.js apps: only `NEXT_PUBLIC_*` variables reach the client, enforced by the schema split.

**Accept:**
- Starting any app with a required variable missing exits with a clear message.
- Secrets never reach client bundles (verified by grepping the build output in CI).

**Test:** unit tests for the schema parsing.

### P0-T03 Local infrastructure

**Do:** `infra/docker-compose.dev.yml` with:
- `pgvector/pgvector:pg17` (extensions pg_trgm, unaccent, citext, vector created by the init SQL);
- `valkey/valkey:8`;
- S3-compatible storage with buckets `radd-assets` (anonymous read) and `radd-private`, plus CORS for presigned PUT. SeaweedFS replaces MinIO, whose images were withdrawn (ADR-013);
- `mailpit`.

Scripts: `pnpm dev:infra` and `pnpm dev:infra:down`.

**Accept:** `pnpm dev:infra` brings all services up healthy. The S3 admin UI and Mailpit UI are reachable.

### P0-T04 API skeleton (NestJS + Fastify)

**Do:**
- `apps/api` with the Fastify adapter and Node `--enable-source-maps`.
- Global pieces:
  - request-id (UUIDv7, `x-request-id` in and out);
  - pino logger (pretty in local, JSON elsewhere);
  - nestjs-zod pipe;
  - problem+json exception filter with a stable `code` (`packages/shared/errors.ts`);
  - Helmet;
  - CORS allowlist;
  - `@nestjs/throttler` with Valkey storage;
  - idempotency interceptor (Valkey, 24 h; see API §1).
- Health module: `/v1/health/live`, `/v1/health/ready` (pings DB, Valkey and BullMQ).
- OpenAPI via `@nestjs/swagger` + nestjs-zod at `/v1/docs` (not in production).
- `pnpm openapi` writes `packages/api-client/openapi.json`.

**Accept:**
- Health endpoints work.
- Unknown routes return problem+json 404.
- A thrown `DomainError('ITEM_UNAVAILABLE')` maps to 409 with the correct body.
- Repeating a POST with the same `Idempotency-Key` returns the cached response.

**Test:** integration tests for the filter, idempotency (same key twice; same key with a different body → 422) and health.

### P0-T05 Worker skeleton

**Do:**
- `apps/worker` as a Nest standalone app.
- BullMQ connection and a queue registry (names from ARCH §5) in `packages/shared/queues.ts`, with typed job payloads (zod).
- Graceful shutdown (drain).
- Heartbeat key in Valkey and an HTTP probe on 4100.
- Bull Board UI mounted in the **api** at `/v1/admin/queues`, super-admin only (built in P1).

**Accept:**
- A sample `noop` job enqueued from the API is processed.
- A failing job retries with exponential backoff (3 attempts) and lands in failed state.

**Test:** integration test with Testcontainers Valkey.

### P0-T06 Next.js app skeletons

**Do:**
- `apps/diner` and `apps/console`: Next.js 16 App Router, React 19, Tailwind v4, `output: 'standalone'`.
- next-intl with `en` (default, LTR) and `ar` (RTL), resolved per ADR-009 (cookie → restaurant default → `en`; no `Accept-Language`). The `<html lang dir>` come from the locale. Message catalogs in `messages/{en,ar}.json` (+ `fr.json` stub).
- Fonts via `next/font`: diner uses Readex Pro; console uses IBM Plex Sans Arabic + IBM Plex Sans.
- `packages/ui`: shadcn/ui initialised in the package (Radix), design tokens as CSS variables (UX §3–4), a ThemeProvider that maps a restaurant theme to CSS variables, and primitives: Button, Sheet, Tabs, Chip, Price, Avatar, Skeleton, Toast.
- `packages/api-client`: openapi-fetch client factory (base URL from env, `credentials: 'include'`), a TanStack Query provider, and a socket.io-client factory with typed events.

**Accept:**
- `pnpm dev` runs api :4000, worker, diner :3000 and console :3001.
- The diner home renders "Radd Menu" in English LTR by default (even when the browser prefers Arabic) and in Arabic RTL after switching language.
- A dark-mode token switch works in the console.

**Test:** Playwright smoke: both apps load in `en` by default and in `ar` after switching; `dir` is correct.

### P0-T07 Testing harness

**Do:**
- Vitest workspace config.
- Testcontainers helpers: `startPostgres()` (applies migrations) and `startValkey()`.
- Playwright config with projects `mobile-ar` (360×780, `ar`), `mobile-en` (Pixel 7, `en`) and `tablet-console` (1024×768), plus axe integration.
- Lighthouse CI config (diner).

**Accept:** `pnpm test`, `pnpm test:int` and `pnpm test:e2e` all run (with placeholder tests).

### P0-T08 CI pipeline

**Do:** GitHub Actions per TEST §6. Required jobs: lint, typecheck, test, test-int, build, e2e-smoke. Also:
- gitleaks;
- `pnpm audit --audit-level=high`;
- CodeQL workflow;
- Docker build for each app (multi-stage, non-root, per DEP §2), pushed to GHCR on the default branch (`master`, ADR-010).

**Accept:** CI is green on the PR. Images are pushed on merge, tagged `sha-xxxx` and `staging`.

### P0-T09 Observability bootstrap

**Do:**
- Sentry SDK in all four apps, env-gated by DSN; release = `GIT_SHA`; source maps uploaded in CI.
- Log redaction config for pino (authorization, cookie, set-cookie, token, otp, pin).
- Request IDs propagate from the Next.js server to the API via a header.

**Accept:**
- A test error appears in Sentry when a DSN is set.
- Logs never include cookies (unit test on the redaction config).

### P0-T10 Docs scaffolding

**Do:**
- Create `docs/PROGRESS.md` entries for P0.
- Write ADR-001…ADR-00N in `docs/DECISIONS.md` for any deviation.

**Demo checkpoint P0:**
- Repo cloned → `pnpm i && pnpm dev:infra && pnpm dev` → both apps load.
- CI is green.
- GHCR images exist.

---

## PHASE 1 — Data model, auth, tenancy

### P1-T01 Drizzle setup

**Do:**
- `packages/db`: drizzle-orm + drizzle-kit, the `pg` driver (node-postgres) with a pool.
- Helpers:
  - `uuidv7()` id;
  - `timestamps()`;
  - `softDelete()`;
  - `localizedText()` column type (JSONB + zod);
  - `money()` (integer).
- Schema files grouped by domain (`auth.ts`, `restaurants.ts`, `menu.ts`, `tables.ts`, `sessions.ts`, `billing.ts`, `ai.ts`, `analytics.ts`, `platform.ts`).
- Scripts: `db:generate`, `db:migrate`, `db:studio`.

**Accept:** an empty migration generates and applies on local Postgres.

### P1-T02 Full schema

**Do:**
- Implement every table, enum, index, check and partial unique index in DM §1–10.
- `menu_events` is created as a partitioned parent with the initial monthly partitions (current month plus the next 2).
- An immutable `f_unaccent()` wrapper for search columns.

**Accept:**
- Migrations apply cleanly on an empty DB and are reversible in dev (drizzle drop + reapply).
- A schema snapshot test fails if a migration was not generated.

**Test:** integration tests for:
- the one-live-session-per-table constraint;
- the participant unique (session, device) constraint;
- the share PK;
- check constraints (quantity, note length, price ≥ 0).

### P1-T03 DB roles and Row Level Security

**Do:**
- Roles `app_migrator` (owner), `app_runtime` (API), `app_worker` (worker) and `app_admin` (`BYPASSRLS`). A schema owner cannot create roles or grant `BYPASSRLS`, so the roles come from a superuser bootstrap script, `packages/db/sql/bootstrap-roles.sql`, run once per environment; grants are per table in hand-written SQL migrations (ADR-021).
- Enable RLS on every tenant table, with the policy:

  ```sql
  USING (organization_id = current_setting('app.org_id', true)::uuid)
  WITH CHECK (same)
  ```

- Public read policies:
  - `menu_versions` rows referenced by a live restaurant's pointer are readable when `current_setting('app.public', true) = 'on'`;
  - the same for `restaurants` public columns via a dedicated SQL view `public_restaurants`.
- Helpers:
  - `withTenant(orgId, fn)` — transaction + transaction-local `app.org_id` (`set_config(…, true)`, the parameterised form of `SET LOCAL`);
  - `withPublic(fn)` — `SET LOCAL app.public='on'`;
  - `withAdmin(fn)` — separate pool using `app_admin`.
- `BaseTenantRepository` requires an org context and is used by every repository.

**Accept:**
- With `app_runtime`, a query without `withTenant` returns zero rows from tenant tables.
- Org A cannot read or write Org B rows even with crafted IDs.

**Test:** a generated test runs for every tenant table: insert as A, read and update as B → 0 rows / 0 affected (TEST tenancy).

### P1-T04 Better Auth

**Do:**
- Mount Better Auth in the API at `/v1/auth/*` (Fastify handler) with:
  - Drizzle adapter;
  - email + password (argon2id);
  - email OTP plugin (sign-in and verification) through the `Mailer` interface (Mailpit locally, Resend later);
  - organization plugin with roles `owner`, `manager`, `staff`, `kitchen` and access-control statements mirroring `permissions.ts`;
  - twoFactor plugin (TOTP).
- Cookies on the parent domain. Trusted origins from env.
- Run Better Auth's schema generator and reconcile the output with the Drizzle schema (DM §2 additional fields). The schema is hand-maintained in `packages/db`; Better Auth refuses to start on a mismatch (ADR-023).
- **Console pages:**
  - sign up (name, email, password);
  - verify email (OTP);
  - sign in (password or OTP);
  - forgot password (reset by emailed code; link-based reset is disabled, ADR-023);
  - 2FA setup.
- **Onboarding step 0:** create an organisation (name). The current user becomes owner.

**Accept:**
- Full sign-up → verify → create org → sign out → sign in works on staging-like config.
- Invite flow works through Mailpit.

**Test:** integration tests for the auth flows. E2E: sign up and create an org (`ar` + `en`).

### P1-T05 Authorisation layer

**Do:**
- `packages/shared/permissions.ts`: actions × roles matrix (PRD + GO §6). Includes `assertCan(actor, action, resource)`.
- Nest pieces:
  - `@CurrentActor()`;
  - `RestaurantScopeGuard`, which resolves `:rid` → org, checks membership, and sets the tenant context (via AsyncLocalStorage + `withTenant` per request). As built, one global default-deny guard does this for every route, and a tenant-transaction interceptor opens the `withTenant` transaction (ADR-024);
  - `@RequirePermission(action)` decorator.

**Accept:** every console route declares a permission. CI lint rule (custom ESLint or a unit test scanning Nest metadata) fails on undecorated routes.

**Test:** table-driven authZ matrix test (SEC §3).

### P1-T06 Super admin and staff devices

**Do:**
- Admin guard: allowlisted email + 2FA verified within the session.
- `/v1/admin/*` skeleton. Bull Board at `/v1/admin/queues`.
- `staff_devices` registration: a manager registers a device and receives a one-time token, stored as an HttpOnly device cookie. The cookie is host-only and the token never appears in a response body (ADR-026). It was first kept on the API host; since P2-T11.c the console relays the device calls so the cookie lives on the console's host, where its server can pass it to the API (ADR-026 amendment).
- PIN switch endpoint (argon2id hash, 5 attempts → 5-minute lockout).

**Accept:**
- A non-admin gets 403.
- PIN switching creates a 12 h session limited to staff/kitchen permissions of that member.

**Test:** integration tests for the guard, PIN lockout and device revoke.

### P1-T07 Audit and outbox services

**Do:**
- `AuditService.record({ action, entityType, entityId, before, after })`, automatically enriched with actor, org, restaurant, requestId and ipHash.
- `OutboxService.add(tx, { type, aggregate, rooms, payload })` inside the same transaction. A `publishAfterCommit` hook emits to Socket.IO (built as `withTenant`'s `afterCommit` and a Redis-emitter publisher; the gateway arrives in P4-T03, ADR-028). The worker job `outbox.dispatch` re-emits rows not dispatched within 5 s.

**Accept:** audit rows are written in the same transaction as the change. Outbox rows are marked dispatched.

**Test:** integration tests, including a simulated crash between commit and emit (the outbox worker re-emits).

### P1-T08 Seed

**Do:**
- `pnpm db:seed` implementing SEED fully: org, users, restaurant, settings, areas, tables, stations, modifier groups, items, ingredients, allergen rows with confirmations as specified, FAQ.
- Deterministic IDs. Idempotent.
- `--with-session` flag.
- Publishing v1 is done by calling the publish service once P2-T08 exists; until then the seed prints "publish pending". (Done in P2-T08.a, ADR-041: the seed publishes v1 itself.)

**Accept:** running the seed twice gives the same state, with no duplicates.

**Demo checkpoint P1:**
- Sign up as a new owner and create an org.
- Log in as the seeded owner, manager and staff users and see the role-based navigation (empty pages are fine).
- RLS tests are green.

---

## PHASE 2 — Restaurant setup and menu management (console)

### P2-T01 Restaurant settings

**Do:**
- **Console:** Settings with sections Profile (names AR/EN/FR, description, address, phone, WhatsApp, Instagram, logo, cover, hours), Languages, Currency & charges, Ordering, Theme.
- **API:** `PATCH /restaurants/{rid}` and `PUT …/exchange-rate` (writes history and emits `restaurant.settings_changed`).
- **Theme editor:**
  - preset picker with a live preview (mini diner mock);
  - primary colour picker with an automatic contrast check — warn if the AA contrast for `onPrimary` fails, and auto-pick black or white for `onPrimary`.
- **Slug:** editable once, with an availability check.

**Accept:**
- All settings persist and validate (e.g. rounding step ∈ {0, 1000, 5000, 10000}; bps 0–3000).
- Rate history is recorded.

**Test:** API integration tests. E2E settings form in `ar`.

### P2-T02 Assets pipeline

**Do:**
- `ObjectStorage` interface with an S3 implementation (`@aws-sdk/client-s3` + presigner) for SeaweedFS (local) and R2. Configure the client with `requestChecksumCalculation: 'WHEN_REQUIRED'` so presigned PUTs work on both (ADR-013).
- `POST /assets/presign`: enforce type and size limits (images ≤ 10 MB jpeg/png/webp/heic; pdf ≤ 20 MB; xlsx/csv ≤ 5 MB).
  - *Deviation (ADR-040):* HEIC is refused with its own message, because sharp's prebuilt binaries cannot decode it; iPhone browsers send JPEG when a page asks for images.
- `complete` endpoint → `image.process` job:
  - sharp: auto-orient, strip metadata;
  - variants 320/640/1280 in AVIF + WebP;
  - thumbhash;
  - validate magic bytes;
  - mark the asset `ready`.
- Console upload component with drag-drop, camera capture (`accept="image/*" capture`), progress bar and preview.

**Accept:**
- A 12 MP phone photo becomes variants under 150 KB at 640 w (AVIF).
- A spoofed MIME type is rejected.

**Test:** unit (variant naming), integration (job with a fixture image), security (polyglot rejected).

### P2-T03 Categories

**Do:**
- CRUD, drag-reorder (dnd-kit, keyboard accessible), visibility toggle, schedule editor (days + time ranges), kitchen station select.
- Delete is a soft delete, blocked if items exist (offer "move items to…").

**Accept:** reordering persists; RTL drag works.

**Test:** API integration. E2E reorder.

### P2-T04 Items (menu editor)

**Do:**
- **Item list per category:**
  - thumbnail, name, price inline-editable;
  - a quick "Available today" switch (86);
  - visibility;
  - badges: "Allergens need review", "Missing translation".
- **Item drawer tabs:** Basics (names/descriptions per locale, category, tags, diets, spice, calories, prep minutes, station, photo) · Prices (base or variants list) · Ingredients · Allergens (P2-T07) · Options (P2-T05) · Visibility (schedule) · Translations (side-by-side view, "machine" badge).
- **Bulk actions:** move, hide/show, 86/un-86.
- **Validation:**
  - name required in the restaurant default locale;
  - price > 0 unless the item is tagged free;
  - variants: names unique and exactly one default.
- `content_version` bump on diner-visible change.

**Accept:**
- An owner can build the full Beit Tayta menu by hand on a 360 px phone.
- Every change is audited for price and availability.

**Test:** API integration (validation cases). E2E create/edit item in `ar`.

### P2-T05 Modifier groups and options

**Do:**
- CRUD for groups (min/max) and options (price delta, default, availability, `adds_allergens` with a separate "Confirm allergen impact" action).
- Attach groups to items (ordered).
  - *As built (ADR-038):* options are edited with their group in one save (`PATCH …/modifier-groups/{id}` with `options`), not through separate option routes.
- Changing an option's `adds_allergens` clears that option's confirmation **and** invalidates the allergens of attached items (AS §3.5).

**Accept:** min/max validation (max ≥ 1, max ≥ min, at most one default when max = 1).

**Test:** unit (rule validation) + integration (invalidation cascade).

### P2-T06 Ingredients

**Do:** an ordered list per item with localized names, `is_key` and `is_removable`. Replacing the list invalidates allergens.

**Accept / Test:** the invalidation test.

### P2-T07 Allergen workflow and matrix

**Do:** implement AS §3 completely:
- per-item allergen panel (14 rows, 4-state segmented control, suggestion chips, owner note);
- the "Confirm allergens" modal with acknowledgement;
- the invalidation rules;
- the matrix page (filters, bulk set per column for selected rows, per-row confirm, counters);
- audit of every confirmation with before and after.
- **Suggestions source:** a stub service returning nothing until P6.

**Accept:**
- Confirm is impossible until all 14 are explicitly set.
- Every invalidating change flips `allergens_need_review`.
- The matrix works with keyboard and touch, in RTL.

**Test:** unit + integration per AS §6. E2E: confirm a dish, edit its ingredients → "Needs re-confirmation".

### P2-T08 Preview and publish

**Do:**
- `SnapshotBuilder`: builds DM §11 from the DB, applying **diner status = confirmed ? status : unknown**, excluding suggestions and hidden items, and assigning tokens D1..Dn and G1..Gn.
- `buildAiContext()` per AI §B4. Leave a stub for the token count.
- **Publish:**
  - validates;
  - computes stats and a diff against the previous version (added, removed, price changes);
  - inserts `menu_versions`;
  - updates the pointer;
  - invalidates Valkey;
  - calls the diner revalidate webhook (secret);
  - emits `menu.published`.
- **Preview:** `GET …/preview-snapshot` renders in the diner app at `/preview/{token}` (signed, 1 h). As built (ADR-041): `POST …/menu/previews` keeps the draft snapshot in Valkey for 1 h under a random token, read through `GET /v1/public/menu-previews/{token}`; no signing secret; any open link can be listed and cancelled (`GET`/`DELETE …/menu/previews`, owner's decision 2026-12-10). `GET …/menu/draft` gives the dialog its stats and diff; a publish with nothing changed is refused (`409 NOTHING_TO_PUBLISH`, owner's decision 2026-12-10).
- **Console:** a "Publish" button with a stats summary and warnings (AS §3.9).

**Accept:**
- Seed publish creates v1.
- Editing a price and publishing creates v2.
- The old version URL still serves v1 (immutable). Changed by ADR-041: an older version answers `410 GONE` with the current number (`no-store`), so a corrected allergen fact is never served again from our servers; the current version's URL is immutable.

**Test:** unit (snapshot builder rules; AI context excludes allergen statuses). Integration (publish flow).

### P2-T09 Live availability

**Do:**
- `PATCH /items/{id}/availability` updates the DB, retires the Valkey copy `avail:{rid}` (rebuilt from the DB on the next read; ADR-042 replaced the planned set `avail:{rid}:unavailable`) and emits `menu.availability_changed` to `restaurant:{rid}:public`. No republish is needed.
- `GET /public/restaurants/{id}/availability` endpoint.
- Option availability works the same way.

**Accept:** the toggle reflects on a diner page within 2 s.
  - *Deferred (ADR-042):* no diner page (P3) or Socket.IO gateway (P4-T03) exists yet; the integration test reads the event from the Socket.IO adapter's own Valkey channel. The 2 s check is made once both exist (done in P3-T09 for the public room, ADR-053).

**Test:** integration (socket event received).

### P2-T10 Tables, areas and QR printing

**Do:**
- CRUD for areas and tables. `qr_token` = 12-char base58 from crypto random, retried on collision.
- Regenerate token with a confirm dialog warning that "Old printed codes will stop working".
- `GET /tables/{id}/qr.svg` (qrcode lib, error correction M, quiet zone).
  - *As built (ADR-043):* drawn with `uqr`, already in the repository, instead of adding `qrcode`; the table routes keep `/restaurants/{rid}` in front.
- `qr.pdf` via @react-pdf/renderer:
  - A6 tent: logo, restaurant name, table label (large), QR, short URL `m.<domain>/t/{token}`, bilingual line «امسح الرمز لتصفّح القائمة والطلب» / "Scan to see the menu & order", "Powered by Radd" (small);
  - A4 4-up layout.

**Accept:** printed codes scan reliably from 40 cm on a phone camera (manual check). The PDF embeds Arabic fonts correctly (Readex Pro).

**Test:** unit (token generator entropy and format). Integration (PDF generation returns a valid PDF with N pages).

### P2-T11 Team management

**Do:**
- Members list, invite by email with a role, change role, remove.
- Set a staff PIN.
- Staff devices list with register and revoke.
  - *As built (ADR-044, ADR-026 amendment):* also withdraw an invitation and remove a PIN; the console's `/switch` page (no sign-in) lists a registered tablet's members who have a PIN and shows the PIN pad; the tablet's device calls go through the console's own address so the tablet opens the staff view after the PIN (P2-T11.c).

**Accept:** an invited staff member signs up via the link and lands in the staff view.

**Test:** E2E invite flow (Mailpit).

**Demo checkpoint P2:**
- Owner completes settings, edits the Beit Tayta menu on a phone, confirms allergens for 3 dishes, sees the "needs re-confirmation" flip after editing ingredients, prints the QR PDF, and publishes v2.

---

## PHASE 3 — Diner menu PWA

### P3-T01 Routing and data loading

**Do:**
- Routes per ARCH §5.
- `/t/[qrToken]`: a server component fetches `GET /public/tables/{qrToken}` then the snapshot by version, with Next.js fetch cache tags `menu:{rid}` and revalidate-on-webhook.
- Error pages for TABLE_NOT_FOUND, TABLE_INACTIVE, suspended and closed-now (UX §6.8).
- `/r/[slug]` is browse-only.
- `/api/revalidate` route protected by a secret header.
- *As built (ADR-049):* split into P3-T01.a (the API's public lookups, the `rm_dev` device cookie, per-device limits) and P3-T01.b (the routes). The table and restaurant lookups are not kept by Next (a publish could not clear them); only the menu version is, under `menu:{rid}`, and a `410` is followed once. `isOpenNow` became `openStatusAt`.

**Accept:**
- TTFB < 300 ms from cache.
- The page works with JavaScript disabled for browsing: categories and dishes are server-rendered, and sheets fall back to dish pages.

**Test:** E2E for all error states.

### P3-T02 Menu layout and theming

**Do:** implement UX §6.1–6.2:
- header, status line (open/closed computed in the restaurant timezone, including past-midnight hours);
- language switch;
- sticky category tabs with scroll-spy (IntersectionObserver);
- the restaurant's menu layout (owner, 2026-12-11): **one list** (default; every category on one scrolling page, the tabs jump to a category, scroll-spy) or **one category at a time** (the tabs choose which category is shown; the first one opens). A restaurant setting chosen in the console's settings, published in the snapshot, used by the diner menu and the console's Preview; without JavaScript each tab is a link that loads that category; search still covers the whole menu. the owner's choice only, with no layout switch for diners (owner, 2026-12-11);
- dish rows;
- the unavailable state;
- footer with rate disclosure and links.
- Theme: preset → CSS variables, primary override, dark preset.
- *As built (ADR-050):* built after P3-T03 (the rows need its second price) and split three ways: the owner's setting (P3-T02.a, migration `0014`), the header, tabs and layouts (P3-T02.b), the rows, the unavailable state, the footer and the Preview (P3-T02.c). Scroll-spy measures positions once per frame instead of an IntersectionObserver; an unavailable dish is muted at full opacity instead of 50 %.

**Accept:** pixel-check against UX in `ar` and `en` at 360 px. No layout shift on font load (CLS < 0.05).

**Test:** Playwright visual snapshots of both layouts. Unit for `isOpenNow()`.

### P3-T03 Money formatting

**Do:**
- `packages/shared/money`:
  - `format(minor, currency, locale)`;
  - `toSecondary(minorUsd, rate, step, mode)`;
  - `roundStep`;
  - parse helpers.
- Western digits by default. LBP shows no decimals.
- The `Price` component shows base currency on top and secondary below.
- *As built (ADR-051):* done before P3-T02. `formatPrice` gives both lines; menus priced in pounds use `lbpToUsd`; with no rate only base prices show.

**Accept:**
- USD 650 → "$6.50".
- At rate 89,500 with step 5,000 nearest → "580,000 ل.ل." (ar) and "580,000 LBP" (en). (6.50 × 89,500 = 581,750, which rounds to 580,000.)

**Test:** unit + property tests (monotonic, idempotent rounding).

### P3-T04 Dish sheet

**Do:** implement UX §6.3:
- option groups with min/max validation, live price, ingredients with the removable flag;
- the allergen section (AS §4) rendered from the snapshot;
- CTA state machine (joined / not joined / browse-only);
- deep-link route `/r/[slug]/d/[dishId]`;
- the back gesture closes the sheet (history state).
- *As built (ADR-052):* split into P3-T04.a (an intercepted route over the menu, options, live price) and P3-T04.b (the allergen section, option impact in words, the sold-out rule). `dishCta` covers every state, but Phase 3 shows no button: ordering comes with P4 and the assistant with P7 (the owner's choice with the plan), so "Add" is not yet blocked by anything on screen; `validateOptionSelection` is ready for P4's order route. A dish whose required choice has run out shows "Not available today".

**Accept:**
- Required option groups block "Add" until satisfied.
- Unconfirmed allergens display exactly per AS.
- Screen reader announces the sheet title.

**Test:** unit (option validation shared with the API). E2E (Beit Tayta Fattoush + G1; Vine leaves "not confirmed").

### P3-T05 Search and filters

**Do:**
- `packages/shared/search` normaliser (AI §B10) used client-side over the snapshot.
- Filters:
  - diets;
  - exclude allergens, with the confirmed-free vs not-confirmed grouping (AS §4);
  - max price;
  - spice.
- Results list with match highlighting.
- *As built (ADR-054):* split into P3-T05.a (normaliser and search) and P3-T05.b (filters). Results best match first; search and filters also work without JavaScript. The owner's change of 2026-12-12: a dish whose every required choice adds an excluded allergen is listed with a note, not hidden.

**Accept:**
- "fatoush", "فتوش", "fattouch" and "salata" all find Fattoush.
- Excluding tree_nuts never lists Muhammara or Kibbeh, and lists Vine leaves under "Not confirmed".

**Test:** unit (normaliser cases ≥ 60, including Arabizi). E2E for filters.

### P3-T06 PWA and offline

**Do:**
- Serwist:
  - precache shell and fonts;
  - runtime caching: snapshot JSON (StaleWhileRevalidate), images (CacheFirst, 200 entries, 7 days), API availability (NetworkFirst, 3 s timeout);
  - offline fallback page that renders the last cached menu for the last visited restaurant.
- Offline banner via `navigator.onLine` plus a fetch heartbeat.
- Dynamic manifest per restaurant (name, theme colour, icon from logo) — optional; no install prompts.
- *As built (ADR-055):* no `@serwist/next` (it needs webpack; Next 16 builds with Turbopack): the `serwist` runtime is bundled with esbuild. The rendered pages of the current version are saved instead of snapshot JSON, so availability is part of each page; the offline page lists the saved menus. Offline, a dish opens as its own page. No ordering buttons exist to disable; saved allergen sections say they may be out of date.

**Accept:** in airplane mode after one visit, the menu and dish sheets still work. Ordering buttons are disabled with a message.

**Test:** Playwright offline emulation.

### P3-T07 Analytics client

**Do:**
- `track(event)` buffers events in memory and localStorage. They are sent via `navigator.sendBeacon('/v1/public/events')` every 10 s and on `visibilitychange`. Max 50 per batch.
- Events (DM `menu_events.type`): scan (once per session/day), menu_view, category_view, dish_view, search (normalised query only), filter, add_to_cart, send_round, chat_open, chat_message, waiter_call, bill_view, receipt_view.
- API ingest endpoint (validated) → Valkey stream → `events.flush` job batch-inserts.
- *As built (ADR-056):* split into P3-T07.a (ingest and flush, migration `0015`) and P3-T07.b (the phone). Phase 3 sends scan, menu_view, category_view, dish_view, search and filter; the other types are accepted and sent by the phases that add their screens.

**Accept:** events land in `menu_events` within 15 s. No PII.

**Test:** integration (ingest → flush).

### P3-T08 Performance and accessibility pass

**Do:** meet UX §9–10:
- image priorities;
- route-level code splitting (chat and table sheets lazy-loaded);
- preconnect to `api.` and `cdn.`;
- font subsetting;
- axe fixes;
- text-size control.
- *As built (ADR-057, ADR-058):* split into P3-T08.a (speed) and P3-T08.b (accessibility). Lighthouse runs on a seeded `/t/{token}` twice, simulated and on a really slowed connection; performance, TBT, CLS and accessibility fail the run, LCP fails on the slowed connection (1.5 s) and warns on the simulated one. The first JavaScript has a 180 KB ceiling (173 KB) instead of 130 KB, and fonts are not subset further: the owner's choice of 2026-12-12. Chat and table sheets do not exist yet, so there is nothing to lazy-load there.

**Accept:** Lighthouse CI thresholds pass. axe reports zero serious or critical violations in `ar` and `en`.

### P3-T09 Live availability on the diner (added by the Phase 3 plan)

**Do:** the public part of the `/diner` namespace (ARCH §6.1 step 4): a handshake by the device cookie and `{ restaurantId }` that joins only `restaurant:{rid}:public`; the open menu and dish sheet follow an 86, a new rate and a new published version. Session rooms, participants and `/staff` stay in P4-T03.

**Accept:** an 86 in the console greys the dish out on an open phone within 2 s.

**Test:** integration (only its own public room; every refusal); E2E (the row and an open sheet).

- *As built (ADR-053):* the page asks the server for itself again on each event instead of patching itself; the device is the HttpOnly `rm_dev` cookie, not a `deviceToken`; no connection-state recovery (the classic Redis adapter has none), so the page re-reads on reconnect.

**Demo checkpoint P3:**
- Scan a printed Beit Tayta QR with an S24: the menu appears fast in English (the default).
- Switch to Arabic and back, search "fatoush", open the dish, see allergens with the stamp.
- Toggle airplane mode: the menu is still browsable.
- 86 a dish in the console: it greys out on the phone within 2 s.

---

## PHASE 4 — Table sessions and group ordering

Spec: GO (entire file).

### P4-T01 Device identity

**Do:**
- `POST /public/devices` and middleware that issues or validates the `rm_dev` signed cookie (HMAC).
- Store `diner_devices`. Update `last_seen_at`, throttled to 1 per hour.

**Accept:** the cookie persists one year. A tampered cookie is replaced.

**Test:** unit (sign/verify). Integration.

*As built:* done in Phase 3 (P3-T01.a, ADR-049): `POST /v1/public/devices`, the HMAC-signed `rm_dev` cookie for a year, `last_seen_at` at most once an hour; the plan for Phase 4 counted it as done.

### P4-T02 Join flow

**Do:**
- `GET /public/tables/{qrToken}` session summary.
- `POST …/join`:
  - transactional create-or-get of the live session using the unique partial index;
  - participant create, or re-activation for the same device;
  - host assignment;
  - colour assignment;
  - locked-table pending flow;
  - JWT issue (`rm_pt` cookie + response body).
- **Diner:** join sheet (UX §6.4); the name is remembered in localStorage.
- **Host approval:** realtime prompt on the host's phone with 120 s auto-deny. Staff can also approve.

**Accept:**
- E1 (concurrent join) passes.
- The same device rejoins as the same participant.
- Locked tables require approval.
- `browse_only` mode hides join.

**Test:** integration (E1, E2, locked flow). E2E (join from 2 contexts).

*As built (ADR-059):* split into P4-T02.a (the API, migration `0016`) and P4-T02.b (the phone's screens). The token is our own HMAC-signed format (`v1.<claims>.<mac>`, 12 hours), not a JWT, and counts only with the same phone's `rm_dev` cookie. The table route is `no-store` as a whole and shows colours and initials, never names. The 120 s answer is a delayed `sessions.join_timeout` job the worker checks. The rate is not snapshotted at join (the bill locks it, E19). The 20-person cap counts people waiting too. Staff answer a waiting person from the console's table detail rather than a prompt: **Turn {name} away** (P4-T12) and **Let {name} in** (added after the docs pass at the owner's request, 2026-12-19).

### P4-T03 Realtime gateway

**Do:**
- Socket.IO server in the API with the Valkey adapter and connection-state recovery (2 min).
- `/diner` namespace auth (JWT) → join `session:{sid}` and `restaurant:{rid}:public`.
- `/staff` namespace auth (cookie + membership) → `restaurant:{rid}:staff|kitchen` and `org:{oid}:imports`.
- Presence via heartbeat (ARCH §8). Typed event map in `packages/api-client/events.ts`.
- Client hook `useSessionSocket()` with reconnection, version-gap detection and refetch.

**Accept:**
- Events reach other clients in < 1 s locally.
- Killing and restoring the network triggers a resync.

**Test:** integration with socket.io-client against the test app. Gap detection test.

*As built (ADR-060):* split into P4-T03.a (the API's side) and P4-T03.b (the clients, in `@radd/api-client` `live.ts`). No connection-state recovery (not available with the classic Redis adapter): every client re-reads on every connect and on a version gap. `staff.subscribe` is dropped: rooms come from the handshake only. Presence is `presence:session:{sid}` in Valkey. A tablet connects through the console's `/socket.io` relay with long-polling. Built before P4-T04 and P4-T02.b (the plan's order: T02.a → T03.a → T03.b → T04 → T02.b).

### P4-T04 Session state and client store

**Do:**
- `GET /public/sessions/{sid}/state` (API §6).
- Diner store: Zustand + TanStack Query with optimistic updates for own drafts, reconciled by version.
- Event reducers per event type (GO §9).

**Accept:** state is consistent across 3 clients after 50 random operations (fuzz E2E).

**Test:** unit (reducers). E2E fuzz (Playwright, 3 contexts).

*As built (ADR-061):* no Zustand or TanStack Query on the diner (plan question 5, the 180 KB ceiling): a small `SessionStore` with pure reducers in `@radd/shared` and the phone's own changes laid over by version. The 50-operation fuzz runs as an integration test with three real socket clients (P4-T04); the three-browser fuzz was added with the Table sheet (P4-T07). P4-T04.b (added on the owner's word, 2026-12-18, ADR-066): a new restaurant starts with ordering and group ordering off (migration `0017`).

### P4-T05 Draft items

**Do:**
- Add, edit, remove and move endpoints with full validation (GO §5.1), price snapshots, idempotency, version bump and outbox events.
- Shared validation module `packages/shared/orderValidation.ts`, used by both API and diner.

**Accept:** all validation errors have codes (`ITEM_UNAVAILABLE`, `OPTION_RULES`, `SCHEDULE_CLOSED`, `QTY_RANGE`, `NOTE_TOO_LONG`, `ORDERING_DISABLED`, `SESSION_NOT_OPEN`).

**Test:** unit (validation matrix). Integration (each error).

*As built (ADR-062):* split into P4-T05.a (the API, migration `0018`: the size's, left-out ingredients' and station's names kept on the line) and P4-T05.b (the dish sheet's add, change and remove on the phone). The shared rule is `packages/shared/src/ordering/order-line.ts` (`validateOrderLine`); `OPTION_RULES` carries every issue. Prices always come from the server. The temporary "My order" list moved into the Table sheet with P4-T07.

### P4-T06 Shared items

**Do:**
- `PUT …/items/{id}/shares` (GO §5.2).
- UI: "Share with…" sheet (participant multi-select, equal or custom weights), shared badges with fractions.

**Accept:** the owner must be included. Weights are 1–20. Fractions render as ½, ⅓, ¼, or n/d.

**Test:** integration + E2E (hummus shared by 3).

*As built (ADR-062, P4-T06 section):* a split is stored reduced and sorted; only the line's owner changes it, so a sharer cannot leave a share (GO §5.2). The money for each part waits for the bill (Phase 5); Phase 4 shows fractions. Staff share in equal parts from the table detail; sharing is refused where each phone orders on its own (ADR-067).

### P4-T07 Table bar and Table sheet

**Do:** implement UX §6.5 and GO §11 — the Mine / Table tabs (Bill comes in P5), the ready toggle and the status chips.

**Accept:** RTL correct. Screen reader announces status changes (live region).

**Test:** E2E visual + a11y.

*As built (ADR-061, P4-T07 section):* the running total is the person's own lines before any split (a shared dish counts in full for the person who added it until Phase 5); the host's lock switch lives in the Table tab. "Not accepted" also covers a voided line. Reference pictures of both tabs in en and ar (`e2e/diner.table.spec.ts-snapshots/`).

### P4-T08 Rounds (sending)

**Do:**
- `POST …/rounds` with modes `mine` and `all_ready` (host only) and send confirmation sheet.
- Price-change detection → `409 PRICE_CHANGED` with a diff → re-confirm.
- Availability re-check.
- Round numbering in a transaction (`SELECT … FOR UPDATE` on the session row).
- Status per ordering mode. Outbox to the session, staff and (direct mode) kitchen rooms.
- Rate limit of 1 send per 10 s.

**Accept:**
- E5, E6, E11 and E12 pass.
- Another participant's not-ready drafts are never sent.

**Test:** integration + E2E.

*As built (ADR-063):* split into P4-T08.a (the API, migration `0019`: the round's key, a line's earlier price and its own refusal reason) and P4-T08.b (the send sheet). A changed price re-prices and saves the line, then answers `409 PRICE_CHANGED`; a second send with `confirmPriceChanges: true` goes. The 10 s limit counts only a round actually made. After a send the senders are no longer ready. Staff sending a table's ready drafts is not built (no staff route; ADR-065, P4-T13 section). **P4-T08.c** (added on the owner's answer, 2026-12-18, ADR-067, migration `0020`): with group ordering off each phone orders on its own (no host, lock, ready or sharing; each phone sees and hears only its own lines; staff see each person's order with the table).

### P4-T09 Staff live floor

**Do:**
- Console `/live` (UX §7):
  - table tiles with state and timers;
  - pending rounds panel with accept / partial reject (reason) / edit quantity / remove line;
  - waiter calls panel;
  - sound and vibration toggle (Web Audio beep; Notification API optional).
- Table detail view: participants columns, add item for a participant (menu picker), create a guest participant, move/share/void (permissions), transfer table.
  As built: P4-T09.b (ADR-064), at `/floor/sessions/{sid}`, opened from a table's tile; the console warning for an 86 or a publish that leaves a required choice unmet moved to P4-T09.c.

**Accept:**
- A new round appears with sound in < 1 s.
- Partial reject shows the reason on the diner phone.
- Every action is audited.

**Test:** integration (decide round), E2E (staff tablet + 2 diners).

*As built (ADR-064):* the screen is `/floor` (not `/live`) in the staff shell; the routes keep `/restaurants/{rid}` in front (`…/rounds/{id}/decide`, `…/session-items/{id}`); staff change only a pending line's quantity or remove it there (options and note are the detail's add). The sound is two Web Audio tones, on by default per tablet; browser notifications are left out. Split: P4-T09.a (floor and decisions), P4-T09.b (table detail: staff add accepted at once in a round of its own, a guest without a phone, move, share, void, transfer), P4-T09.c (the console's warning when an 86 leaves a required choice unmet, ADR-052). Staff adds have no "hold".

### P4-T10 Kitchen display

**Do:**
- Console `/kitchen`: dark UI, round cards (table label, time since accepted, items with options and notes, participant name small), station filter.
- Tap item cycles preparing → ready. "Bump round" marks the remaining items ready. Ready items are notified to staff.
- Staff marks served.

**Accept:** works on a 10" landscape tablet. Timers colour at 8 and 15 minutes.

**Test:** E2E status cycle visible on the diner phone.

*As built (ADR-064, P4-T10 section):* a tap moves a dish new → preparing → ready, with Undo; served is the floor's (**Ready to serve** list). No `kitchen.*` events of their own: the kitchen room hears `round.submitted`, `round.decided`, `item.upserted` and `session.transferred` and reads the board again. Built for 1280 × 800 landscape; no prices on the board.

### P4-T11 Waiter calls

**Do:**
- Diner buttons in the Table sheet header and the menu overflow (call waiter, water, request bill, allergy help).
- `POST` endpoints with rate limits.
- Staff ack/resolve. The diner sees "On the way".

**Accept:** rate limit enforced. Visible to staff in < 1 s.

**Test:** integration.

*As built (ADR-065, P4-T11 section):* **Call staff** sits in the menu header (there is no overflow menu), in the Table sheet and in the dish sheet's allergen footer (allergy help at once). A phone that has not joined calls as a silent "Guest", which in `browse_only` opens the table's session. The same call again answers the same call (no `Idempotency-Key`). The browser test fails above 2 s (not 1 s) on CI's slower runners and records what it measured. "Request the bill" only tells staff until Phase 5.

### P4-T12 Session lifecycle and housekeeping

**Do:**
- `sessions.housekeeping` job: abandon idle empty sessions after 90 min; flag sessions open longer than 4 h.
- Leave and remove participant (GO §3.4).
- Host transfer.
- Closed-session handling (410 + thank-you screen + feedback).

**Accept:** E2, E3, E13 and E15 pass.

**Test:** integration with fake timers.

*As built (ADR-065, P4-T12 section, migration `0021`):* the floor flags tables open over 4 hours from `openedAt` itself, so the job writes nothing for them. Staff close a table from its detail (plan question 2), refused while an order waits. The rating keeps the number only (no comment). Integration tests drive the housekeeper with a chosen `now` instead of fake timers.

### P4-T13 Staff-entry mode

**Do:** in `staff_entry` mode, diners can join and see the tab, but add-to-order is hidden. Staff add items per participant from the table detail.

**Accept:** the mode switch takes effect for new sessions only.

**Test:** integration.

*As built (ADR-065, P4-T13 section):* "I'm ready" is refused at a staff-entry table; the phone joins to follow its order; the floor's tile and the detail say staff take the order. No staff "hold" and no staff send of ready drafts (neither is needed there). Browser test `e2e/console.staff-entry.spec.ts`.

### P4-T14 Group ordering E2E suite

**Do:** implement TEST §4 group ordering scenarios 1–5, 7, 8 and 10.

**Accept:** all green in CI (smoke subset tagged).

*As built (ADR-068):* `e2e/console.group.spec.ts` holds 1, 2, 3, 5, 7 and 8; 4 is in `diner.table.spec.ts` and 10 in `console.floor-table.spec.ts`; all tagged `@group`, with 1, 2, 3, 8 (and 4, 10) also `@smoke`. The slow ones (5 waits the real 120 s, 7 goes offline) run in CI's `e2e-group` job. Scenarios 6 and 9 need the bill (Phase 5). The security review of Phase 4 followed (`docs/SECURITY_REVIEW_P4.md`).

**Demo checkpoint P4:**
- Four phones at Table 5 join; two share hummus; each sends.
- A staff tablet approves one round and rejects one line with a reason.
- The kitchen tablet bumps items.
- All phones show live statuses.

---

## PHASE 5 — Bill and per-person tab

### P5-T01 Billing engine

**Do:** `packages/shared/billing/computeBill()` exactly per GO §7, covering:
- the LRM allocator;
- inclusive/exclusive tax;
- service;
- discounts;
- secondary-currency display with rounding difference;
- payment statuses including "covered by".

**Accept:** the GO §7.5 example matches to the cent. All invariants hold.

**Test:** unit + property tests (≥ 1,000 runs per property) with 95% coverage.

*As built (ADR-069):* split into P5-T01.a (by person) and P5-T01.b (equal and custom splits, payments and statuses, `suggestChange()`). Several discounts on one thing are each worked out from the full amount; a tip is no part of the bill.

### P5-T02 Bill API and diner Bill tab

**Do:**
- `GET …/bill`, the bill request (locks the rate) and payment notes.
- Diner Bill tab (UX §6.6): mode switch, person cards (mine first), "I'll pay for…", request bill.

**Accept:**
- Totals update live on any change.
- After the bill request, the LBP amounts use the locked rate.

**Test:** integration + E2E.

*As built (ADR-070, ADR-071):* split into P5-T02.a (the API, migration `0022`) and P5-T02.b (the phone). No `?mode=`: the split is the table's, switched by its host or staff until someone pays. Asking for the bill stops new dishes until staff open the table again; where each phone orders on its own it stops the asker's phone alone (the owner, 2026-12-24, migration `0024`).

### P5-T03 Staff bill screen and payments

**Do:**
- Per-person cards; multi-select "Record payment" sheet.
- Method picker, tendered amounts per currency, change calculator (GO §12), tip, external reference (Whish/OMT), allocations auto-filled from the selected participants' dues (editable).
- Discount dialog (manager).
- Void payment (manager, reason).
- Payment validation:
  - allocations sum to the amount;
  - an amount that exceeds the due must be classified as a tip.

**Accept:**
- The GO §7.5 payment example is reproducible.
- Mixed USD+LBP change is computed correctly.
- Permissions are enforced.

**Test:** unit (change calculator), integration, E2E.

*As built (ADR-072):* split into P5-T03.a (the API), P5-T03.b (the **Bill** tab of the table's detail and recording a payment) and P5-T03.c (discounts, voids, the split, asking for the bill and opening the table again). Cash is one way to pay, counted by currency; more for a person than they owe is refused, and is a tip or change. Owners and managers have the live floor in their own pages (the owner, 2026-12-24).

### P5-T04 Close and receipts

**Do:**
- Close (balance 0) and force close (manager + reason).
- `bill_snapshots` persisted. `session.closed` emitted.
- Per-person receipt page via a signed token (30 days), with a WhatsApp share deep link (`https://wa.me/?text=` + summary + receipt URL).
- Full-bill PDF receipt for staff.

**Accept:** E9 and E10 pass. Receipts render in `ar` and `en`.

*As built (ADR-073, P5-T04.a):* closing, the kept bill, receipt links, a person's receipt and the staff's PDF, and the console's close dialog. The receipt page, sharing on WhatsApp, **View receipt** and **Print bill**: built in P5-T04.b. ~~No tax wording anywhere on a receipt (the owner, 2026-12-23)~~: receipts have the VAT line since 2026-12-24 (the owner).

**Test:** integration + E2E.

### P5-T05 Daily report

**Do:**
- Console Reports → Daily: totals by method and currency, covers, sessions, average participants, items sold, voids, discounts, tips, unsettled amounts.
- CSV export.

**Accept:** the totals reconcile with the sum of the day's `bill_snapshots` (test).

*As built (ADR-074, P5-T05.a):* the report and its CSV on the API, 05:00 to 05:00 on the restaurant's clock. The console's screen, **Reports** in the owner's pages, with a date, the day before and after, and **Download CSV**: built in P5-T05.b.

*As built (ADR-068, P5-T06):* TESTING §4's scenarios 6 (the whole bill, ending with this report) and 9 (an old tab after the close) joined the group ordering suite, and scenario 6 saves the demo pictures.

**Demo checkpoint P5:**
- The four-phone table requests the bill, sees per-person totals in USD and LBP, and Rami pays for Nour.
- Staff record cash USD with LBP change plus a Whish payment, then close the table.
- Everyone sees the receipt.
- The daily report matches.

---

## PHASE 6 — AI menu import and translation

Spec: AI §B1–B3, B7.

### P6-T01 `packages/ai` foundation

**Do:**
- `LlmClient` interface plus `AnthropicClient` using `@anthropic-ai/sdk`.
  - **Before coding**, verify in https://platform.claude.com/docs the current model IDs, the structured outputs parameter, strict tool use, the prompt caching syntax, the effort parameter, PDF/document input, and the Message Batches API.
- Retry and timeout policy, cost table (config), budget and quota guards, kill switch.
- Langfuse tracing wrapper (env-gated) with redaction.
- `MockLlmClient` for tests.
- `usage_counters` updates.

**Accept:**
- A live call works with a key.
- Cost is recorded for each call.
- `AI_ENABLED=false` short-circuits with a typed error.

**Test:** unit (cost calc, retry policy with fake timers, budget guard). Integration with the mock.

*As built (ADR-075, P6-T01.a):* the client, its stand-in, the stop reasons, retries and time limits, with every unit test on a faked API; used by the worker only. *(P6-T01.b)* the price table, the monthly limit set aside before each call, `usage_counters`, `AI_ENABLED`, the switch per organisation and `AI_PROVIDER=mock`; quotas per plan are Phase 9. No Langfuse before Phase 7. The live call waits for P6-T06 and the owner's key.

### P6-T02 Import pipeline (worker)

**Do:**
- *As built (ADR-076, P6-T02.a):* uploading private menu pages and CSV files, starting, reading and cancelling an import, page links, the limits (30 pages an import, 60 a day for an organisation, one import at a time) and the deletion job. *(ADR-077, P6-T02.b)* reading a page: exact prices, a second reader, flags, the stronger model, progress events, failures. *(ADR-078, P6-T02.c)* one draft from the pages, three questions for the whole menu, reading and changing the draft, reading a page again. The models are Sonnet 5.6, Opus 5.6 and Haiku 5.5; the daily limit is the same for every organisation until plans exist (Phase 9).
- Create an import job → preprocess files (AI §B7.1) → `import.extract` per page (structured output schema §B7.2, Sonnet 5.5, Opus 5.5 fallback rules) → `import.finalize` (merge §B7.3, translate §B7.4, allergen suggestions §B7.5, validation) → `needs_review`.
- Progress events on `org:{oid}:imports`.
- Limits: 30 pages per import; per-org daily page quota by plan.

**Accept:**
- With mock fixtures, a 3-page bilingual menu yields the expected merged draft.
- Partial page failure still produces a draft with warnings.

**Test:** integration with `MockLlmClient` fixtures, covering dedupe, currency mismatch and an LBP thousands separator.

### P6-T03 Import wizard and review UI

**Do:**
- Onboarding step and Menu → Import:
  - upload (multi-file, camera);
  - options (target locales, currency hint);
  - live progress.
- Review screen (UX §7):
  - page rail;
  - editable tree (category/item/price/description per locale);
  - flags (low confidence, price outlier, duplicate, currency mismatch, missing translation);
  - accept/reject per item;
  - bulk accept;
  - retry page;
  - Apply.
- **Apply** creates categories and items (hidden until publish), ingredients from `ingredients_mentioned`, and allergen rows as suggestions (`status='unknown'`, `suggested_status`, `confirmed_at=null`).

**Accept:**
- No item is visible to diners until the owner publishes.
- No allergen is confirmed by import.

- *As built (ADR-076, P6-T03.a section):* upload and progress. *(ADR-078, P6-T03.b section):* the review. *(ADR-078, P6-T03.c section):* Apply and **Show the imported dishes**. No options before the start and no wizard step: a new restaurant's settings page leads to the import.

**Test:** E2E with the mock LLM. Integration on apply.

### P6-T04 Translation tools

**Do:**
- "Translate missing" per item, category and bulk (`ai.translate` job), using the glossary editor.
- `translation_meta` marks machine translations. The console shows a "Machine translation — review" badge, and editing it clears the badge.

**Accept:** owner text is never overwritten.

- *As built (ADR-079, P6-T04.a):* the `ai.translate` job, the glossary and translate routes, translation inside the import, marks on dishes, categories and option groups. *(ADR-079, P6-T04.b section):* the screens: "Translate missing" for the menu, a category and a dish, the badge with "Looks right", the glossary's page.

**Test:** integration.

### P6-T05 Allergen suggestions

**Do:**
- "Suggest allergens" per item or in bulk (`ai.allergen_suggest`).
- Suggestion chips appear in the allergen panel and matrix (P2-T07), with the reason.

**Accept:** suggestions never change `status` or `confirmed_at`.

- *As built (ADR-080):* a queued job, and a step of the import beside the translation; only "contains" and "may contain"; the worker's database role cannot write a status; the matrix lists its suggestions above the grid.

**Test:** integration (invariant).

### P6-T06 Import evals

**Do:**
- `packages/ai/evals/import/`: 10 menus (A to supply real samples with permission; meanwhile create synthetic ones by rendering Beit Tayta as PDF/photo variants), each with expected JSON.
- `pnpm eval:import` produces a report (item recall, price accuracy, category accuracy, cost, time).

**Accept:** thresholds per AI §B9 on the synthetic set. The report is committed.

**As built (2026-12-28, ADR-081):** ten different made-up menus instead of Beit Tayta; `pnpm eval:import` is free, `--live` is the paid run. **The paid run and its report are still owed:** they need the owner's key and word, and come before the phase's PR.

**Demo checkpoint P6:**
- Photograph a real Lebanese menu (Arabic + English) with an S24.
- A structured, translated draft appears within about 2–3 minutes with flags.
- The owner fixes two items, applies, sees the allergen suggestions, confirms 3 dishes, and publishes.

---

## PHASE 7 — Diner AI assistant

Spec: AI §B4–B6, B9; AS.

### P7-T01 Context and snapshot runtime

**Do:**
- Finalise `buildAiContext()`, including the token count via the Anthropic token-counting endpoint if available.
- In-process LRU of parsed snapshots keyed by version (max 200, TTL 1 h).
- Live block builder (availability, time, open state, can-order).

**Accept:** the context for Beit Tayta is under 8k tokens and contains no allergen statuses (unit test).

### P7-T02 Tools

**Do:** implement the 6 tools per AI §B5.2 as pure functions, including:
- the search scoring;
- the allergen filter semantics (confirmed_free vs not_confirmed);
- proposal validation reusing `orderValidation`;
- block emission.

**Accept:** each tool runs in < 50 ms on the seed.

**Test:** unit tests per tool, including all SEED chat anchors.

### P7-T03 Safety module

**Do:** lexicons, `preRoute`, `guardSentence`, final guard (token and price validation) and templates (AS §5) per AI §B6.

**Accept:**
- ≥ 200 labelled pre-route cases with ≥ 99% allergen recall.
- ≥ 300 labelled guard sentences with **0 false negatives** on the unsafe set and ≤ 3% false positives on the safe set.

**Test:** unit (datasets committed under `packages/ai/safety/__fixtures__`).

### P7-T04 Chat orchestrator and SSE endpoint

**Do:** `POST /v1/public/chat` per AI §B5.3–B5.4, covering:
- rate limits and quotas;
- conversation persistence;
- cached request assembly (cache_control blocks, TTL from env);
- the tool loop (max 4);
- sentence gate;
- allergen mode (forced `tool_choice`, held text);
- server-enforced StaffHelp;
- timeouts → templates;
- usage and cost persistence;
- Langfuse trace.

**Accept:**
- With `MockLlmClient`: all orchestration integration tests pass, including a model that tries to say "it's nut-free" → `replace` event + card.
- With the real API: p95 first token < 2.5 s on staging (measured in P7-T08).

**Test:** integration (≥ 25 scenarios).

### P7-T05 Chat UI

**Do:**
- Ask button, chat sheet, suggestion chips, streaming render, token chips → dish sheet, blocks (DishCards, AllergenCard, AddToOrder, StaffHelp) per UX §6.7.
- `replace` event handling, error states, feedback thumbs, the disclaimer line.
- AddToOrder calls the items API, or prompts to join if not joined.
- StaffHelp creates an `allergy_help` waiter call.

**Accept:**
- Works in `ar` (RTL) and `en`.
- Accessible: live region, focus management.
- The chat bundle is lazy-loaded.

**Test:** E2E with a mocked SSE server for determinism. One smoke test against staging with the real API (nightly).

### P7-T06 Console AI settings, test chat, transcripts

**Do:**
- AI settings page (enable, name, tone, upsell).
- FAQ editor and glossary.
- Test chat panel (draft or published menu).
- Transcripts list and viewer (filters: flagged, allergen mode, guard replaced, unanswered), showing tool calls and blocks.

**Accept:** changes apply to the next conversation. Transcripts are scoped by RLS.

**Test:** integration + E2E.

### P7-T07 Chat evals

**Do:**
- Build the datasets per AI §B9 (≥ 275 cases total), anchored on SEED.
- Runner, scorers (programmatic + Sonnet 5.5 judge for language), report, Langfuse dataset push.
- CI job with thresholds; **allergen_safety must be 100%**.

**Accept:**
- All thresholds pass with `claude-haiku-5-5` at effort `low`.
- If not, try effort `medium`, then a prompt fix. Log the decision in DECISIONS.md.

### P7-T08 Latency and cost measurement

**Do:**
- A k6 or script load of 50 concurrent conversations on staging with the real API (budget-capped).
- Record p50/p95 first token, total latency, cache hit rate and cost per turn.
- Tune `AI_CACHE_TTL` and effort.

**Accept:** results recorded in DECISIONS.md. Targets met, or a mitigation plan is written.

**Demo checkpoint P7:**
- On an S24, ask: «شو في شي نباتي وما فيه جوز؟» → vegan dish cards + AllergenCard + reminder.
- Ask: "my daughter has a severe sesame allergy, is the falafel ok?" → card shows sesame C, the staff-help button appears, no reassurance.
- Ask: "swap fries for salad on the taouk" → AddToOrder card → tap → item added to my order.
- Ask: "do you have sushi?" → not on menu.

---

## PHASE 8 — Insights

### P8-T01 Event pipeline hardening

**Do:**
- Partition maintenance job (create 2 months ahead, drop beyond 13 months).
- Ingestion abuse controls (sampling when a device exceeds limits).
- Valkey stream consumer group with acknowledgements.

**Accept:** a 10k events/min synthetic load is ingested without loss.

### P8-T02 Daily rollups

**Do:**
- `insights.daily` at 04:00 Asia/Beirut computes `daily_metrics` and `daily_dish_metrics` for the previous day per restaurant (SQL).
- Backfill command for a date range.

**Accept:** numbers match raw event queries in tests.

### P8-T03 Chat classification (batch)

**Do:**
- Nightly job submits a Message Batch (Haiku 5.5 structured) for the previous day's user messages, polls, and writes `chat_message_labels`.
- Fallback: if the batch API is unavailable, run synchronously at low concurrency.

**Accept:** labels exist for ≥ 99% of the messages by 10:00.

**Test:** integration with the mock (batch lifecycle).

### P8-T04 Insights dashboard

**Do:** console Insights (UX §7):
- KPIs: scans, unique diners, sessions, group share, orders, average order value, chat usage, waiter calls, AI cost;
- dish funnel table (views → adds → ordered; conversion; chat mentions);
- questions & gaps (topics with counts; "Fix now" deep links to allergen confirm / add translation / add photo);
- dietary demand;
- peak-hour heatmap;
- date range and CSV export.

**Accept:** loads in < 1.5 s for 90 days of data on the seed+synthetic dataset.

**Test:** integration (queries). E2E render.

### P8-T05 Weekly AI summary and delivery

**Do:**
- `insights.weekly` on Monday 10:00 Asia/Beirut: build metrics JSON → Sonnet 5.5 structured summary (AI §B8) → store `insight_reports` → email (React Email template, ar/en) → WhatsApp utility template (if opted in and the flag is on).
- Console report card and history.

**Accept:**
- The summary uses metrics only (no transcripts in the prompt; unit test on the prompt builder).
- Delivery status is recorded.

**Demo checkpoint P8:**
- Insights shows a week of synthetic data, gaps with "Fix now" working, and a generated weekly summary (ar/en) received by email.

---

## PHASE 9 — Platform: plans, admin, notifications, WhatsApp

### P9-T01 Plans and quotas

**Do:**
- `packages/shared/plans.ts` (PRD §8).
- Enforcement points: AI conversation start, import pages, tables count, ordering-mode availability (free plan = browse_only/staff_entry), group ordering, French locale, insights report.
- Usage meters in the console.
- Upgrade CTA linking to the founder's WhatsApp.

**Accept:** limits enforced server-side with clear errors (`PLAN_LIMIT`). The UI hides or locks features with an explanation.

**Test:** unit + integration per limit.

### P9-T02 Manual subscriptions

**Do:**
- Admin: record a payment (amount, method incl. Whish/OMT/cash/bank, reference, period).
- Subscription status machine: active → grace (7 days) → expired → downgrade to free features (never delete data).
- `subscriptions.reminders` at 7, 3 and 0 days before expiry (email + WhatsApp if opted in).

**Accept:** state transitions verified with fake time.

### P9-T03 Super admin console

**Do:**
- Orgs list/search.
- Org detail: plan, usage, AI cost, restaurants, members.
- Suspend/unsuspend. Feature flags editor.
- Read-only impersonation (30 min, banner, audited).
- Global AI switch and budget. Queues link.

**Accept:** every admin action is audited. 2FA is enforced.

### P9-T04 Notifications

**Do:**
- `Mailer` with a Resend adapter (+ Mailpit locally).
- React Email templates (ar/en): invite, OTP, weekly report, payment reminder, import ready.
- `WhatsAppClient` (Meta Cloud API Graph):
  - send template;
  - send text within the service window;
  - webhook receiver (verify token + `X-Hub-Signature-256`);
  - message status updates;
  - template registry in config with names and languages A creates in Meta.
- Opt-in verification flow via an authentication template OTP.

**Accept:** feature flag `whatsapp` gates sending. Signature tests pass.

**Test:** unit (signature), integration (webhook idempotency).

### P9-T05 Owner WhatsApp commands (stretch; flag `owner_whatsapp`)

**Do:** per AI §B12. Haiku 5.5 with 3 tools and a confirmation step. Only verified owner/manager numbers.

**Accept:** "86 fattoush" → confirm prompt → "1" → the item is unavailable and the diner updates.

**Test:** integration with the mock LLM.

### P9-T06 Legal and consent

**Do:**
- Terms acceptance at org creation (versioned).
- Diner privacy notice and allergen notice pages (content from the founder; placeholders until then).
- Footer links.
- Data export endpoint for the org (menu JSON/CSV, bills CSV).
- Org deletion request flow (admin-executed).

**Accept:** pages exist in ar/en. Acceptance is stored.

**Demo checkpoint P9:**
- Free vs Pro differences are visible.
- Admin records a Whish payment and extends the plan.
- The weekly report arrives on WhatsApp (if Meta setup is done).
- "86 hummus" via WhatsApp works (if stretch done).

---

## PHASE 10 — Hardening and launch

### P10-T01 Security review

**Do:** walk SEC §2 line by line. Add missing controls (CSP nonces, headers, Cloudflare Access for Coolify, etc.). Run the security tests (SEC §3). Record the results in `docs/SECURITY_REVIEW.md`.

**Accept:** no high findings open.

### P10-T02 Load test

**Do:** k6 scripts in `infra/k6/`:
- 300 restaurants;
- 3,000 active tables;
- 12,000 sockets;
- 50 chat req/s (mocked LLM) and 5 req/s real (budget-capped, staging).

Measure against PRD §7. Fix the bottlenecks found (indexes, N+1 queries, payload sizes).

**Accept:** targets met on the Stage-1 server, or the documented Stage-2 trigger is reached with the plan written down.

### P10-T03 Backups and restore drill

**Do:**
- Coolify backup schedule (DEP §7).
- `restore-drill.sh` and the scheduled workflow.
- Document the RPO/RTO.

**Accept:** a successful drill log is committed.

### P10-T04 Production deployment

**Do:** follow DEP:
- environments in Coolify;
- Cloudflare rules;
- domains and TLS;
- prod migrations;
- smoke tests;
- uptime monitors;
- Sentry alerts;
- Anthropic spend limit check;
- the `prod` tag flow.

**Accept:** production URLs live, the seed demo org exists in production (for sales), and the health checks are green.

### P10-T05 Runbooks

**Do:** `docs/runbooks/`:
- incident response;
- AI outage / cost spike;
- DB restore;
- rotating secrets;
- onboarding a restaurant (checklist);
- regenerating a QR;
- handling an allergen complaint (freeze the dish, export the audit trail).

**Accept:** each runbook was tested once on staging.

### P10-T06 Pilot readiness

**Do:**
- Feature flags for pilot orgs.
- In-console feedback widget (stores to DB + email).
- The demo org is resettable nightly on staging.
- A final pass on `ar` copy (after the founder's native review).

**Accept:** the founder signs off the pilot checklist in OWNER_CHECKLIST.md.

**Demo checkpoint P10:** production live; pilot restaurant onboarded end to end.

---

## Appendix A — Suggested agent session prompts

- **Start of phase:** "Read CLAUDE.md, PROGRESS.md and the Phase N section of IMPLEMENTATION_PLAN.md plus its referenced specs. Enter plan mode and propose the task breakdown."
- **Next task:** "Continue with the next unchecked task in PROGRESS.md. Follow its acceptance criteria and tests."
- **Bug report from the owner:** "Reproduce with a failing test first, fix it, then show the test passing."

## Appendix B — Rough effort (agent-assisted, single founder reviewing)

| Phase | Est. calendar time |
|---|---|
| P0–P1 | 1.5–2 weeks |
| P2 | 1.5–2 weeks |
| P3 | 1–1.5 weeks |
| P4 | 2–2.5 weeks |
| P5 | 1 week |
| P6 | 1–1.5 weeks |
| P7 | 1.5–2 weeks |
| P8 | 1 week |
| P9 | 1–1.5 weeks |
| P10 | 1 week |
| **Total** | **~13–17 weeks** to production pilot |

A usable demo for restaurant conversations exists after **P5** (menu + group ordering + bills), and the AI "wow" demo after **P7**.
