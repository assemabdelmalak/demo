# Phase 2 — Restaurant setup and menu management (console): plan

Approved by the owner on 2026-12-06. Work follows the task order below, one sub-task per session.

## Context

Phase 1 is merged into `master` ([PR #2](https://github.com/assemabdelmalak/demo/pull/2), owner sign-off 2026-12-06). Branch `phase/02-restaurant-menu` was created from `origin/master` (`a96b00f`) and pushed; Phase 2's one PR goes from it to `master`.

Phase 2 (IMPLEMENTATION_PLAN §PHASE 2, P2‑T01…T11) turns the console's empty owner pages into a working tool:
- restaurant settings (profile, languages, currency and charges, ordering, theme) and the LBP rate with its history;
- photo uploads, processed into small web images;
- the menu editor: categories, dishes, sizes, options, ingredients, the quick "86" switch;
- the allergen workflow of ALLERGEN_SAFETY §3: 14 explicit statuses per dish, confirmation by a person, automatic "needs re-confirmation";
- publishing immutable menu versions (what diners will read from Phase 3), with a preview;
- live availability, without republishing;
- tables, areas and printable QR table tents;
- team management: members, roles, invitations, staff PINs, shared tablets and the PIN switch screen.

**Demo checkpoint P2:** the owner completes settings, edits the Beit Tayta menu on a phone, confirms allergens for 3 dishes, sees the "needs re-confirmation" flip after editing ingredients, prints the QR PDF, and publishes v2.

**Carried in** (HANDOFF §3 and §10): the seed publishes v1 and sets the restaurant live (P2‑T08) and adds the photos (P2‑T02); the device, PIN and switch screens (P2‑T11); the shadcn/ui decision before the first screen (P2‑T01, ADR-020); the first outbox producers (`restaurant.settings_changed` in T01, `menu.published` in T08, `menu.availability_changed` in T09); the moderate dependency advisories, reviewed early (T01.a); security-review item L3, the Origin check, before Phase 2 multiplies cookie-authenticated writes (T01.a).

## How this plan was checked

- Specs read for Phase 2: CLAUDE, HANDOFF, IMPLEMENTATION_PLAN (P2, and the neighbouring P3, P4‑T03 and P6 tasks to keep the boundaries), ALLERGEN_SAFETY (all), DATA_MODEL §3–6 and §11, API §1–4 and §7–8, UX §3, §5, §7–9, SECURITY, TESTING, ARCHITECTURE §5–11, AI_ARCHITECTURE B4, SEED_DATA, DECISIONS (ADR-007, 013, 015, 018, 019, 020, 022, 024–034), OWNER_CHECKLIST §1 and §8.
- Two read-only explorations of the code: the server side (modules, request model, repositories, schema, queues, env, tests) and the console, UI package and browser tests.
- Network checks from the agent's environment (2026-12-06): `ui.shadcn.com` is still blocked; the npm registry is reachable; GitHub release downloads are blocked (403); the Docker Hub registry API is reachable.
- An independent design review of the first draft against the specs, the code and the libraries' current docs and issue trackers. It changed the design in several places, marked **(review)** below: the allergen confirmation rule, the seed's second run, the Origin check, the preview, the publish read, the upload checks and the task order.

## What exists and gets reused

| Need | Reuse |
|---|---|
| Permissions | Every Phase 2 action already exists in `packages/shared/src/permissions.ts` (`restaurant.update`, `assets.manage`, `menu.edit`, `menu.availability`, `menu.publish`, `allergens.edit`, `allergens.confirm`, `tables.manage`, `team.role.change`, `team.remove`, `team.member.update`, `team.pin.set`, `devices.manage`). No matrix change. |
| Request model | `@RequirePermission` and `AuthzGuard` (`:rid` → organisation), `TenantTransactionInterceptor`, `BaseTenantRepository` (`packages/db/src/tenant.ts`), `@Idempotent()`, `createZodDto` with the global `ZodPipe`, `DomainError` and `ERROR_CATALOGUE` (append-only) |
| Audit and realtime | `AuditService.record`, `OutboxService.add(tx, …)` with `realtimeRooms.restaurantPublic(rid)`, `currentTenantScope().afterCommit` |
| Schema | Every Phase 2 table exists (DM §3–6): `restaurants`, `exchange_rate_history`, `assets`, `kitchen_stations`, `menu_*`, `modifier_*`, `menu_versions`, `dining_areas`, `dining_tables`; `menu_items.content_version` and `search_text`; the `public_restaurants` view and `is_published_menu_version()` (only a live restaurant's current version is publicly readable). The next migration is `0007`. |
| Restaurants API | `RestaurantsController`, `RestaurantsService`, `RestaurantsRepository` (create, list, read); `restaurantSlugSchema` and the DTOs in `packages/shared/src/dto/restaurants.ts` |
| Team API | Members list, invitations, PIN set and remove, device register, list and revoke, PIN switch (`apps/api/src/organizations`, `apps/api/src/staff`); Better Auth's mounted `organization/list-invitations` |
| Queues | `QUEUES['image.process']` is reserved (payload `z.never()` until T02 defines it), `QueueProducer`, the worker's `ReportingWorkerHost` |
| Env | `S3_*`, `CDN_PUBLIC_URL`, `NEXT_PUBLIC_CDN_URL`, `CONSOLE_PUBLIC_URL`, `DINER_PUBLIC_URL`, `DINER_REVALIDATE_SECRET` already in `packages/config/src/env/schemas.ts` and `.env.example` |
| Theme and contrast | `PRESETS`, `resolveTheme`, `themeCssVariables`, `ThemeProvider`, `contrastRatio`, `readableOn`, `AA_TEXT` in `packages/ui` |
| QR rendering | `uqr` (already used by the console for the two-factor QR code) |
| Console plumbing | `ApiProvider` / `useApiClient` (TanStack Query), `serverApiClient()`, `requireShell`, `runApi` / `FailureAlert` / `useFieldMessage`, react-hook-form with `zodResolver`, the `Field`, `Input`, `Sheet`, `Tabs`, `DropdownMenu`, `Alert`, `Chip`, `Price` primitives, `LanguageSwitch`, `scripts/check-i18n.mjs` |
| Tests | `createTestDatabase`, `createTenantFixture`, `factories.ts` (`createCategory`, `createMenuItem`, `createDiningTable`, …), `startPostgres` / `startValkey`, the `ROWS` matrix in `apps/api/test/authz.int.test.ts`, the pinned lists in `route-policy.test.ts`, e2e `fixtures.ts` (`expectAccessible`, console-error guard) and `console-helpers.ts`, the seeded accounts |
| Seed | `packages/db/src/seed/*` (`SEED_IDS`, `upsertRows`, "write only if different") |

**Not there yet:** any console data screen (every owner page is a placeholder), a restaurant in the console's context, any `useQuery` call, a mounted toast, money helpers, menu DTOs, object storage, image processing, the snapshot builder, and the diner's preview and revalidate routes.

## Design decisions (each becomes an ADR in `docs/DECISIONS.md`)

Chosen by the project rule: safer for diners, then simpler to operate, then easier to change.

1. **ADR-035 Console components (settles ADR-020).**
   - Keep hand-adapting shadcn's patterns on the `radix-ui` package with the Radd tokens; no shadcn CLI. The registry is still blocked, the Phase 1 primitives work, and nothing needs configuring or an owner action.
   - Add primitives as screens need them: Dialog, AlertDialog, Select, Switch, Checkbox, Textarea, SegmentedControl, Popover, Tooltip, Table; mount a `ToastProvider` with `useToast` in the console.
   - Icons from `lucide-react`. Drag and drop with `@dnd-kit/core` and `@dnd-kit/sortable` (keyboard sensor; translated screen-reader announcements and instructions; a touch delay so a 360 px list still scrolls). Item lists and the allergen matrix with `@tanstack/react-table` (the stack in CLAUDE §4).
   - `packages/ui/components.json` is deleted: it describes a setup that does not work. If the owner later allows `ui.shadcn.com`, components can still be pulled and adapted one at a time.
2. **ADR-036 Restaurant scope in the console.**
   - Owner pages move under `/r/[rid]/…` (menu, allergens, tables, team, settings; insights stays a placeholder there). The restaurant lives in the URL, never in a hidden cookie: two tabs cannot edit different restaurants by mistake, links can be shared, and it mirrors `/v1/restaurants/{rid}/…`.
   - `/` sends an owner or manager to the last restaurant they used (a cookie, as a hint only, checked against `GET /v1/restaurants`), or to `/onboarding/restaurant` when the organisation has none. A switcher appears in the shell when there is more than one restaurant.
   - New onboarding step 1, "Create your restaurant": name, slug with an availability check, default language, base currency. The full 6-step wizard of UX §7 needs import (P6‑T03) and waits for it.
3. **ADR-037 Restaurant settings.**
   - The slug can be changed once after creation (new column `restaurants.slug_changed_at`; `409 SLUG_LOCKED` afterwards), because shared `/r/{slug}` links break on every change. Slugs are unique across organisations, which Row Level Security hides, so the availability check uses a narrow definer function `restaurant_slug_available(slug)` for `app_runtime` only.
   - Validation: LBP rounding step ∈ {0, 1000, 5000, 10000}; tax and service 0–3000 bps; E.164 WhatsApp number; opening hours with past-midnight closing allowed; enabled languages include the default one.
   - `PUT …/exchange-rate` writes `exchange_rate_history` and the restaurant row in one transaction and emits `restaurant.settings_changed` (the first outbox producer).
   - What diners see: the profile, theme, languages, currency display, tax and service reach diners at the next publish (they are in the snapshot, DM §11; the console says "Publish to show this to diners"). The exchange rate reaches them at once (it is in the availability payload, ARCH §7).
   - Theme editor: preset picker, primary colour with `onPrimary` chosen automatically (black or white, `readableOn`) and a warning when AA contrast fails, a live mini diner mock using `ThemeProvider`. The font pair, corner style and dark switch of DM §3 are not asked for by any task and wait.
4. **ADR-038 Menu editing rules.**
   - Validation rules are pure functions in `packages/shared/src/menu/rules.ts`, used by the API (authoritative) and the console (instant feedback): name required in the restaurant's default language; price above 0 unless the dish is tagged `free` (new `item_tag` value: none exists today); variant names unique with exactly one default; modifier groups `max ≥ 1`, `max ≥ min`, at most one default option when `max = 1`. Schedules have one schema, defined in T03 and reused by T04 and T09.
   - Money: prices are typed as text and stored as integer minor units through `parse…` and `format(minor, currency, locale)` in a new `packages/shared/src/money/`, with P3‑T03's signatures so P3 extends rather than replaces it (it adds `toSecondary` and `roundStep`). Input accepts Western and Arabic-Indic digits and the Arabic decimal separator «٫». Property tests, ≥ 95% coverage.
   - Every menu write takes an `Idempotency-Key` (API §1), price and availability changes are always audited with before and after, and any diner-visible change bumps `menu_items.content_version`.
   - Deletes are soft. A category with dishes cannot be deleted (`409 CATEGORY_NOT_EMPTY`); the console offers "Move dishes to…".
   - Kitchen stations: add, rename and delete inside the station picker of the category and dish forms, because the pickers need options and no task creates them (`GET|POST|PATCH|DELETE /restaurants/{rid}/kitchen-stations`, added to API.md). **(review)**
5. **ADR-039 Allergen confirmation integrity** (ALLERGEN_SAFETY §3 and §6; stricter where it is silent, never looser). **(review)**
   - **One rule, one helper.** A pure `allergenBasisHash` (`packages/shared/src/allergens.ts`) fingerprints, in a canonical form, everything a confirmation vouches for: the descriptions in every language, the ingredients in position order with their flags, the attached modifier groups as a set, each attached option's `adds_allergens` (sorted), and the 14 statuses and notes. Deleted rows are left out; keys are sorted, so JSON read back from Postgres hashes like the seed's data. Names, price, photo, position and availability are not in it (AS §3.6).
   - Confirming stores that hash (new column `menu_items.allergens_basis_hash`) with `confirmed_at` and `confirmed_by` on the dish and its 14 rows.
   - Every write that can touch the basis (description, ingredients, groups attached or detached, an option's `adds_allergens`, deleting a group or option, statuses, notes) calls `reconcileAllergenConfirmation(tx, itemIds)` (`packages/db`) in its transaction: it locks the dishes (`FOR UPDATE`, in ID order), recomputes the hash and, where it differs, clears the confirmation on the dish and its 14 rows and sets `allergens_need_review` (AS §3.5). Saving something unchanged never invalidates, and no service can apply a different rule.
   - **Confirm:** the console shows the dish's current basis hash and `POST …/allergens/confirm` sends it back with the acknowledgement. A mismatch (someone changed the recipe or a status meanwhile) answers `409 ALLERGENS_CHANGED`, so nobody confirms what they did not see.
   - **"Explicitly set" is stored:** new column `menu_item_allergens.status_set_at`, set only for the allergens a request names (`PUT …/allergens` takes a partial body). Database checks: `status = 'unknown' OR status_set_at IS NOT NULL` and `confirmed_at IS NULL OR status_set_at IS NOT NULL`. Confirm needs all 14 set (`409 ALLERGENS_INCOMPLETE`). A new dish gets 14 rows `unknown`, not set, not confirmed.
   - **The snapshot builder** counts a dish as confirmed only when it has `confirmed_at`, is not flagged for review, has 14 rows all confirmed, and the hash still matches. Otherwise every status is `unknown`, `confirmedAt` is null and the owner's allergen notes are left out (DM §11: "already filtered"). An option whose impact is not confirmed is published with `addsAllergens: []` and `addsConfirmed: false`. So a write path that forgets the helper (import apply in P6, translation jobs, a script) still cannot publish a stale confirmation.
   - Options: changing `adds_allergens` also clears the option's own `adds_allergens_confirmed_at`; "Confirm allergen impact" is a separate action per option.
   - Suggestions: a stub source returns nothing until P6‑T05; the chips render from the `suggested_*` columns and are never pre-selected.
   - Seed: writes `status_set_at` on every status SEED_DATA lists (confirmed or not) and, for the confirmed dishes, the hash from the same helper. A test checks that the published v1 shows exactly SEED_DATA's statuses.
6. **ADR-040 Assets pipeline.**
   - New package `packages/storage` (like `packages/mail`): the `ObjectStorage` port, an S3 adapter (`@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` with `requestChecksumCalculation: 'WHEN_REQUIRED'`, ADR-013) and an in-memory adapter for tests. The API presigns and checks; the worker processes.
   - Upload: `POST /v1/assets/presign` creates a `pending` row and a presigned PUT into the **private** bucket (`uploads/{orgId}/{assetId}`), valid 10 minutes, signing `Content-Type` and `Content-Length` (`signableHeaders`), with the per-kind limits of P2‑T02. Whether R2 and SeaweedFS refuse a different length is tested, not assumed **(review)**: `POST /v1/assets/{id}/complete` always reads the stored object's size and type back, deletes a refused object, and only then queues the job. Originals are never public: phone photos can carry the location. A cleanup of abandoned `uploads/` objects is recorded as a risk for `db.maintenance`.
   - Worker `image.process`: magic bytes must match the declared type and sharp's detected format; trailing data and polyglots are refused; auto-orient, strip metadata, write 320/640/1280 AVIF and WebP to the public bucket at `{orgId}/{assetId}/{width}.{ext}` (ARCH §11), plus a PNG for logos (the QR tent PDF embeds only PNG or JPEG **(review)**), compute the thumbhash, mark `ready` (or `failed` with a reason). Safe to run twice. PDF, spreadsheet and CSV uploads (for import in P6) get the magic-byte check and become `ready` with no variants.
   - **HEIC is refused at presign** with a clear message: sharp's prebuilt binaries cannot decode it (HEVC is left out for patent reasons), and iPhone browsers send JPEG when a page asks for images. This is a recorded deviation from P2‑T02's type list **(review)**.
   - The console polls `GET /v1/assets/{id}` (every second, up to a minute); there is no socket before P4. Only a `ready` image can be attached (`409 ASSET_NOT_READY`), and a snapshot includes only ready images.
   - Local S3 for the agent: `agent-services.sh` extracts the `weed` binary of the pinned SeaweedFS image through the Docker registry API (GitHub downloads are blocked). CI's integration tests start SeaweedFS with Testcontainers (`startSeaweedfs()` beside `startPostgres`).
7. **ADR-041 Publishing.**
   - Publish runs in the request (`POST /v1/restaurants/{rid}/menu/publish`), not as a `menu.publish` job (ARCH §6.5 is changed): a snapshot of a few hundred dishes takes milliseconds, and the owner sees the version number, stats and diff at once.
   - The draft is read from one consistent snapshot (`REPEATABLE READ`; `withTenant` gains an isolation option) after locking the restaurant row, and the publish is retried once on a serialisation failure, so two simultaneous publishes become versions 2 and 3 and a change committed halfway through cannot mix old allergen rows with new ingredients **(review)**.
   - The code is split so the seed can publish without the API: pure `buildMenuSnapshot`, `buildAiContext`, `diffSnapshots` and `snapshotStats` in `packages/shared/src/menu/`; loading the draft and inserting the version in `packages/db` (`menu-snapshot-queries.ts`, `publishMenuVersion`); the API adds the audit entry, the `menu.published` event, the Valkey pointer-key deletion and the revalidate call after commit. `buildAiContext` moves to `packages/ai` in P6‑T01.
   - `snapshot_hash` covers the content without `version` and `publishedAt`: "unpublished changes" means the draft's hash differs from the published one, and the console shows it.
   - The first publish sets the restaurant `live` (a suspended restaurant stays suspended). An empty menu is refused (`409 MENU_EMPTY`); unconfirmed allergens and missing translations are warnings with counts (AS §3.9). **Owner, 2026-12-10:** a draft diners already see is refused too (`409 NOTHING_TO_PUBLISH`), and the console greys out Publish (ADR-041).
   - **Seed:** publish owns `status` and `published_menu_version_id`, so the seed's restaurant upsert stops writing them (today a second run would reset the restaurant to draft and publish again). The seed publishes v1, with a fixed ID and time, only when nothing is published or the content differs, so a second run still writes nothing **(review)**.
   - **Old versions:** `GET /v1/public/menus/{rid}/versions/{v}` serves the current version with `Cache-Control: public, max-age=31536000, immutable` and an ETag; a version's content never changes. An older version answers `410 GONE` with `{ current }` (open question 5): the database rule already allows only the current version (ADR-022, DM §5), and a corrected allergen fact should not be served again from our servers. 404 and 410 answers are `no-store`, so a cached "not found" never hides the next version at the edge. Cloudflare, browser and offline copies of an old version still exist, so the real limit is the 15 s pointer cache; obligations for later phases are recorded: P3 follows `current` from a 410, and P7 binds each chat message (not just each conversation) to the current version **(review)**.
   - **Preview (simplified, review):** "Preview" builds the draft snapshot with the same builder and stores it in Valkey for one hour under a random token; the diner's `/preview/[token]` reads it through `GET /v1/public/menu-previews/{token}` (no-store, noindex, `Referrer-Policy: no-referrer`), so the public route never reads tenant tables and no new signing secret is needed. The token path gets a logging redaction pattern in the API and the diner (ADR-019). In Phase 2 the page is a plain list with a "Preview, not published" banner; P3‑T02 gives it the real menu layout. **Owner, 2026-12-10:** any open preview link can be cancelled at once; the API lists a restaurant's open links (`GET …/menu/previews`, no tokens) and cancels one (`DELETE …/menu/previews/{id}`); at most 20 open at once (ADR-041).
   - Revalidate: after commit the API calls the diner's revalidate URL with `DINER_REVALIDATE_SECRET` (2 s timeout; a failure is logged and never fails the publish). The diner's route is P3‑T01; the 15 s pointer cache limits staleness anyway.
8. **ADR-042 Live availability.**
   - Postgres stays the truth: the "86" switch writes `is_available` (dish or option), is audited and emits `menu.availability_changed` to `restaurant:{rid}:public` through the outbox.
   - Valkey holds a rebuildable copy (`avail:{rid}`) that is deleted after each change and rebuilt from Postgres on the next read, so a Valkey hiccup can never keep an 86'd dish looking available.
   - `GET /v1/public/restaurants/{id}/availability` (public, 10 s cache) returns unavailable dishes and options, closed categories (schedules evaluated in the restaurant's timezone by a pure `isWithinSchedule`) and the LBP rate.
   - The Socket.IO gateway is P4‑T03, so T09's test receives the event through a test-only Socket.IO server on the Redis adapter. "Reflects on a diner page within 2 s" is checked once a diner page (P3) and the gateway (P4) exist.
9. **ADR-043 Tables and QR codes.**
   - `qr_token`: 12 base58 characters from `crypto.randomInt` (about 70 bits), retried on collision; seeded tokens are kept.
   - Regenerating asks for confirmation ("Old printed codes will stop working"). Deleting or deactivating a table with a live session is refused (`409 TABLE_HAS_LIVE_SESSION`).
   - `qr.svg` uses `uqr` (already in the repository; error correction M, 4-module quiet zone) instead of adding `qrcode`.
   - `qr.pdf` (A6 tent, A4 4-up) with `@react-pdf/renderer` and Readex Pro (OFL). Its 4.x line has open Arabic bugs (marks one glyph off in right-to-left runs, letters dropped at run boundaries), so T10 checks first, zoomed in, on «امسح الرمز لتصفّح القائمة والطلب» (it has a shadda) and an Arabic restaurant name with a hamza, and that the API image stays under 250 MB. If either fails, the tent is drawn as SVG, rendered to PNG by sharp in the worker (correct Arabic shaping) and wrapped into PDF pages with `pdf-lib`; the ADR records which **(review)**. The printed short URL comes from `DINER_PUBLIC_URL`.
10. **ADR-044 Team management.**
    - `PATCH /v1/members/{id}` (role, display name) and `DELETE /v1/members/{id}` through our API (Better Auth's own endpoints stay disabled), with the rules of ADR-025: owners manage managers, staff and kitchen; managers manage staff and kitchen; owners are never changed or removed this way. Removing a member ends their sessions in that organisation, PIN sessions included.
    - Pending invitations are read through Better Auth's already-mounted `organization/list-invitations`; withdrawing one needs a new `DELETE /v1/invitations/{id}` (Better Auth's cancel stays disabled) **(review)**.
    - Shared tablet: the team page registers "this browser" as a device and remembers the device ID locally. The console's `/switch` page (no sign-in needed) lists the device's staff and kitchen members who have a PIN, through a new public route `GET /v1/staff-devices/{id}/members` that requires that device's own cookie, then shows a PIN pad that calls the existing switch.
    - The team list shows initials, never `user.image`, so review item L2 (unvalidated image URLs) cannot reach a screen.
11. **ADR-045 Origin rules for cookie-authenticated requests (review item L3)** **(review)**.
    - POST, PUT, PATCH and DELETE requests that carry a cookie must send an allowed `Origin` (missing or `null` is refused), by path: `/v1/public/*` accepts the diner and console origins; every other route, the PIN switch included, only the console origin (`CONSOLE_PUBLIC_URL`, `DINER_PUBLIC_URL`).
    - Better Auth's `trustedOrigins` becomes the console origin only (today it is `TRUSTED_ORIGINS`, which includes the diner, so a script on `m.` could call its account writes as a signed-in owner).
    - CORS follows the same path rule, so the diner origin can no longer read console data (the allergen matrix, the team list) with the owner's cookie.
    - Node's `fetch` sends no `Origin`, so the console's `serverApiClient` sets its own origin on writes (the diner's does the same from P3). The P4 `/staff` socket namespace must check `Origin` too (recorded for P4‑T03).

## Tasks, in order

One sub-task per session; T05 and T06 share a session. The splits follow IMPLEMENTATION_PLAN "Size" and are recorded in PROGRESS. New migrations start at `0007`; each follows HANDOFF §7 (grants, RLS, tenant fixture, privilege matrix and definer-function list where a table or function is added).

### P2‑T01 Restaurant settings (split .a groundwork · .b API · .c screens)

- **.a Groundwork for the first screens**
  - ADR-035 primitives in `packages/ui/src/components/` with tests; `ToastProvider` in `apps/console/src/app/layout.tsx`; delete `packages/ui/components.json`; add `lucide-react`.
  - ADR-036 routing: owner pages move to `apps/console/src/app/(owner)/r/[rid]/…`; `lib/navigation.ts` links; `lib/restaurant.server.ts` (`requireRestaurant(rid)`); the root redirect (`destinationFor`); the restaurant switcher in `components/shell/`; `e2e/console.roles.spec.ts` follows the new links with the same assertions. An organisation without a restaurant sees a short "No restaurant yet" page until T01.c.
  - `apps/console/src/lib/use-idempotent-mutation.ts`: one key per attempt, kept across network retries, dropped after a final 4xx (not 408, 429 or `409 IDEMPOTENCY_IN_PROGRESS`, ADR-046) (generalises the onboarding form).
  - ADR-045: the Origin rule (Fastify `onRequest` hook in `apps/api/src/app.factory.ts`), CORS split by path, Better Auth's `trustedOrigins` (`apps/api/src/auth/auth.config.ts`), `Origin` set by `apps/console/src/lib/api.server.ts`; integration tests (each path rule, missing and `null` origins, the PIN switch, Better Auth from the diner origin refused).
  - The 18 moderate and 1 low advisories (HANDOFF §10): upgrade where a fixed version is at least 3 days old; record what remains.
  - Tests: UI component tests; console unit tests (navigation, redirect, mutation helper); API Origin and CORS tests; the role browser tests.
- **.b API**
  - `packages/shared/src/dto/restaurants.ts`: settings schemas per section, partial update, create with default language and currency, exchange rate, opening hours, theme (`RestaurantTheme` moves to shared; `packages/ui` imports it).
  - `apps/api/src/restaurants/`: `PATCH /restaurants/{rid}`, `PUT /restaurants/{rid}/exchange-rate`, `GET /restaurants/{rid}/exchange-rates`, `GET /restaurants/slug-availability?slug=`.
  - `packages/db`: repository `update`, `setExchangeRate`, `listExchangeRates`; migration `0007` (`slug_changed_at`, `restaurant_slug_available()`, the ordering-mode default if open question 2 stands).
  - Errors `SLUG_TAKEN`, `SLUG_LOCKED`; the `restaurant.settings_changed` payload schema in `packages/shared/src/realtime.ts`; `pnpm openapi`.
  - Tests: integration (each validation, rate history, the event in the outbox, slug once, availability across organisations, audit before and after), `authz.int.test.ts` rows, route-policy, the definer-function catalogue test.
- **.c Screens** — `/onboarding/restaurant` ("Create your restaurant") and the redirect to it; `(owner)/r/[rid]/settings`: Profile, Languages, Currency & charges, Ordering, Theme (preset, colour, contrast warning, mini diner mock), exchange rate with history. Logo and cover pickers arrive with T02. E2E: create a restaurant, then the settings form, in ar and en at 360 px with axe.

### P2‑T02 Assets pipeline (split .a storage and API · .b processing · .c upload screen and seed photos)

- **Quick checks first:** a 12 MP photo gives a 640 w AVIF under 150 KB; SeaweedFS's answer to a PUT whose length differs from the signed one; production install sizes (API with the S3 SDK; worker with sharp and the S3 SDK).
- **.a** `packages/storage` (new; CLAUDE §5 updated); `apps/api/src/assets/` (presign, complete, read); `packages/db/src/repositories/assets.ts`; `packages/shared/src/dto/assets.ts` (kinds, type allowlist without HEIC, limits); the `image.process` payload schema; `startSeaweedfs()` in `packages/config/src/testing/containers.ts`; local SeaweedFS in `infra/scripts/agent-services.sh`. Errors `UPLOAD_REJECTED`, `ASSET_NOT_READY`.
- **.b** `apps/worker/src/processors/image-process.processor.ts` and `apps/worker/src/images/` (variant names, magic bytes, polyglot checks, thumbhash, the logo PNG); non-image kinds; the worker reads and writes the asset row in its tenant as `app_worker`.
- **.c** Upload component (drag and drop, camera `accept="image/*" capture`, progress, preview, retry); logo and cover in settings; the dish photo field ready for T04. The seed's two placeholder photos are generated once, processed by the worker's own functions, and committed with their variants and thumbhash in `infra/seed-assets/`; the seed uploads them when storage is configured and writes the asset rows as `ready` (so its content never changes between runs), and stops printing "images pending".
- Tests: unit (variant names, limits, magic bytes); worker integration (a 12 MP image generated in the test gives the variants within size, metadata stripped, thumbhash set); security (spoofed type, oversize, wrong length, polyglot, HEIC refused); API integration (presign → PUT → complete → ready); authz rows; E2E upload (CI, with SeaweedFS).

### P2‑T03 Categories

- `packages/shared/src/dto/menu.ts` (categories, the one schedule schema); `apps/api/src/menu/` (new module: categories, kitchen stations, `GET /restaurants/{rid}/menu` draft tree, which grows with each task); `packages/db/src/repositories/menu-categories.ts`, `kitchen-stations.ts`.
- Console `(owner)/r/[rid]/menu`: category list with drag reorder (mouse, touch, keyboard, RTL), category sheet (names per language, visibility, schedule editor, station picker with add, rename and delete), delete with "Move dishes to…".
- Tests: API integration (CRUD, order persists, delete blocked, move, another organisation's IDs answer 404); E2E reorder by drag and by keyboard in ar.

### P2‑T04 Items, the menu editor (split .a rules, money and API · .b screens)

- **.a** `packages/shared/src/money/`, `packages/shared/src/menu/rules.ts`, `packages/shared/src/allergens.ts` (codes and the display names of AS §1 in en, ar and fr; `allergenBasisHash`), item DTOs; migration (`item_tag` value `free`, `status_set_at` with its checks, `allergens_basis_hash`); items CRUD, `PUT /items/{id}/variants`, item order, bulk actions (move, hide and show, 86 and un-86), `PATCH /items/{id}/availability` (database and audit; T09 adds the fast path); 14 `unknown` allergen rows on create; `reconcileAllergenConfirmation` in `packages/db/src/repositories/menu-allergens.ts`, called here on description changes and by T05–T07; `content_version` bumps.
- **.b** Item list per category (thumbnail, inline name and price, 86 switch, visibility, badges "Allergens need review" and "Missing translation", bulk bar); item drawer with tabs Basics · Prices · Visibility · Translations (Ingredients, Allergens and Options tabs arrive with T05–T07); the Translations tab warns that a description edit asks for allergen re-confirmation.
- Tests: money property tests (≥ 95% lines and branches); rule and hash unit tests (canonical form: key order, ingredient order, group set, sorted allergens); API integration (validation cases, price and availability audited, `content_version`, description invalidates, and price, photo, name, position and availability do not (AS §3.6), bulk); E2E create and edit a dish in ar at 360 px.

### P2‑T05 Modifier groups and options, and P2‑T06 Ingredients (one session)

- API: groups CRUD, options CRUD (price delta, default, availability, `adds_allergens`), `PUT /items/{id}/modifier-groups` (ordered), `POST /modifier-options/{id}/confirm-allergens`; `PUT /items/{id}/ingredients` (ordered; names per language, `is_key`, `is_removable`). Each calls the reconcile helper.
- Console: groups list under the menu; option editor with allergen chips (names from `allergens.ts`) and the separate "Confirm allergen impact"; the item drawer's Options tab (ordered attach) and Ingredients tab (sortable list).
- Tests: unit (group rules); integration (changing `adds_allergens` clears the option's confirmation and invalidates every attached dish; attaching, detaching or deleting a group or option invalidates; replacing the ingredients invalidates; an unchanged save of either does not).

### P2‑T07 Allergen workflow and matrix (split .a API and seed · .b screens)

- **.a** `PUT /items/{id}/allergens` (partial), `POST /items/{id}/allergens/confirm` (acknowledgement and basis hash), `GET /restaurants/{rid}/allergens/matrix?filter=`, `POST /restaurants/{rid}/allergens/bulk-set` (one allergen for selected dishes; never confirms); the suggestions stub; audit `allergens.update` and `allergens.confirm` with before and after; the seed writes `status_set_at` and the hash per ADR-039.
- **.b** The 14 allergen icons and 4 status icons of AS §1 in `packages/ui` (readable at 20 px, always with text, shared with the diner in P3); the Allergens tab in the item drawer (14 rows, a 4-state segmented control, suggestion chips, owner note per language), the Confirm modal with its checkbox, the "Needs re-confirmation" state; the matrix page `(owner)/r/[rid]/allergens` (sticky dish column, tap to cycle, filters, row selection with column bulk set, per-row Confirm, counters such as "38 of 52 confirmed"), keyboard and touch, RTL.
- Tests: the AS §6 rows: unit (confirm rules); integration for each invalidating change (description in any language, ingredients, groups, option impact, status and note edits), a partial `PUT` leaves the other rows unset, the stale confirm (`409 ALLERGENS_CHANGED`), the database checks; audit integration; E2E "confirm a dish, edit its ingredients → Needs re-confirmation" in en and ar at 360 px; matrix keyboard test.

### P2‑T08 Preview and publish (split .a builder, publish and seed · .b screens)

- **.a** `packages/shared/src/menu/{snapshot,ai-context,diff,stats}.ts`; `packages/db/src/menu-snapshot-queries.ts` and the isolation option of `withTenant`; `apps/api/src/menu/publish.*`; a public module for `GET /v1/public/menus/{rid}/versions/{v}` and `GET /v1/public/menu-previews/{token}` (both added to the pinned public list; the token path added to the redaction patterns); the `menu.published` event; the seed changes of ADR-041 (restaurant upsert without `status` and pointer; v1 with a fixed ID and time; "publish pending" gone). Errors `MENU_EMPTY`, `PREVIEW_EXPIRED`.
- **.b** Console publish bar ("Published v3 · unpublished changes"), Publish dialog (stats, the AS §3.9 warning, diff), versions list, Preview button; diner `apps/diner/src/app/preview/[token]/page.tsx` (plain list, banner, no-referrer).
- Tests: unit (each confirmed-only rule of ADR-039, including the hash mismatch, fewer than 14 rows and the review flag; notes dropped when unconfirmed; unconfirmed option impact published empty; no `suggested_*` keys; hidden dishes and categories left out; only ready images; tokens D1…Dn and G1…Gn in menu order; the AI context holds no status words; diff); integration (seed publish creates v1 whose statuses equal SEED_DATA; a price edit and publish create v2; v1 unchanged when read as the tenant; v1's URL answers 410 `no-store` with the current number; two simultaneous publishes get 2 and 3; idempotent replay; preview expiry; seeding twice still writes nothing); E2E publish and preview in en and ar.

### P2‑T09 Live availability

- Fast path for `PATCH /items/{id}/availability` and new `PATCH /modifier-options/{id}/availability` (Valkey copy, event); public `GET /v1/public/restaurants/{id}/availability`; `isWithinSchedule` in `packages/shared/src/menu/schedule.ts`; event payload schemas.
- Tests: unit (schedules, past midnight, timezone); integration (event received by a test Socket.IO server on the Redis adapter; Valkey copy rebuilt after loss; staff may 86, kitchen may not; audit).

### P2‑T10 Tables, areas and QR printing (split .a API and PDF · .b screens)

- **Quick check first:** ADR-043's Arabic and image-size check of `@react-pdf/renderer`, and the fallback if needed.
- **.a** Areas and tables CRUD, regenerate, `GET /tables/{id}/qr.svg`, `GET /restaurants/{rid}/tables/qr.pdf?layout=a6|a4x4&tableIds=`; the token generator in `packages/shared`; the fonts.
- **.b** `(owner)/r/[rid]/tables`: areas and tables grid, add and edit sheet, the regenerate dialog, the print dialog (layout, table selection, preview).
- Tests: unit (token format and entropy); integration (PDF valid with N pages, SVG, regenerate retires the old token, the live-session guard); E2E create a table and download the PDF.

### P2‑T11 Team management

- API (ADR-044): member role change and removal, `DELETE /v1/invitations/{id}`, `GET /v1/staff-devices/{id}/members`; route-policy and authz rows.
- Console `(owner)/r/[rid]/team`: members (initials, role, PIN status), invite, change role, remove, pending invitations; set or remove a PIN; devices (register this browser, list, revoke); the `/switch` page.
- Tests: integration (role change and removal across roles, owner protection, sessions ended, invitation withdrawn, the device members route refuses a missing or wrong cookie); E2E invite (owner invites through the screen → link in Mailpit → sign-up → staff view); E2E PIN switch on a registered device.

### Security review of Phase 2

Uploads (SECURITY §3: spoofed type, oversize, polyglot), the new public routes (versions, previews, availability, device members), the Origin and CORS rules, allergen-workflow integrity, tenancy for every new repository. Report in `docs/SECURITY_REVIEW_P2.md`.

### Docs pass, acceptance audit, Phase 2 PR, Demo checkpoint P2

- DECISIONS: ADR-035 to ADR-045.
- Specs corrected where the build deviates: API.md (new routes, partial allergen `PUT`, the confirm body, the 410 rule), DATA_MODEL (new columns and checks, `free` tag, ordering default, `snapshot_hash`, §5 old versions), ARCHITECTURE §6.5, §7, §11, ALLERGEN_SAFETY §3 (the stricter confirmation rules), IMPLEMENTATION_PLAN (P2‑T02 without HEIC, P2‑T08's old-version line), UX §7, SEED_DATA as built, CLAUDE §5 (`packages/storage`), OWNER_CHECKLIST §8 P2 script.
- Acceptance audit of every P2 bullet; demo screens in `docs/demo/phase-02/` (en and ar); the PR to `master` with the checklist and demo steps.

## Working method

- Per task: implement → tests → gates (HANDOFF §6) → PROGRESS → Conventional Commits → push → CI green. An independent review of each task's diff before moving on, as in Phases 0 and 1.
- Library APIs are checked against their current docs before use; exact versions, at least 3 days old; production install sizes checked after adding a dependency to the API or worker.
- Every screen in en and ar, at 360 px, keyboard only, with axe. New Playwright projects `phone-console` and `phone-console-ar` (360 × 780) for the Phase 2 screens.
- Docker is still missing locally: integration tests run against the local PostgreSQL 16, Redis and (from T02) SeaweedFS, and on PostgreSQL 17, Valkey 8 and SeaweedFS in CI. A Docker-dependent task is done only when CI is green.

## Open questions (answered with defaults; say if you want a different choice)

**Owner decisions** (OWNER_CHECKLIST §1 and this plan):

1. **Console components (ADR-020).** Default: hand-adapted components; you do nothing. Alternative: allow `ui.shadcn.com` in the cloud environment's network settings.
2. **Default ordering mode for new restaurants.** Default: "diners order, staff approve" (GROUP_ORDERING §2, ADR-007); the database default changes from `browse_only` to match. It has no effect until ordering exists (Phase 4).
3. **LBP display for new restaurants.** Default: rounding step 5,000, "nearest". Each restaurant can change it in settings.
4. **Product name and domain.** Needed before tents are printed for real tables, since a tent shows `m.<domain>/t/…`. Default: built with the configured diner address; print only test tents until the domain is set.
5. **Old menu versions.** Default: only the current version is served; an older link answers "gone" with the new number, so a corrected allergen fact is never served again from our servers. Alternative: keep serving old versions (a wider database rule).
6. **Free dishes.** Default: a new "free" tag allows a price of 0 (tap water, bread); every other dish needs a price above 0.
7. **Seed photos.** Default: two generated placeholder images (no licence question). Alternative: send two real dish photos.

**Technical defaults** (recorded in the ADRs above): the restaurant in the URL (ADR-036); only "Create your restaurant" in Phase 2, the full wizard with import in P6 (ADR-036); the slug changes once (ADR-037); settings reach diners at the next publish, the rate at once (ADR-037); HEIC refused (ADR-040); publish in the request (ADR-041); the preview kept in Valkey for an hour (ADR-041); team list without profile images (ADR-044).

## Needs owner

Nothing blocks Phase 2. Storage runs on local SeaweedFS; Cloudflare R2 is needed when staging exists. Helpful but optional: answers to the questions above, two real dish photos, and a native-speaker look at the new Arabic strings before pilots.

## Verification

- **Local:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`; `pnpm exec turbo run test:int --continue` against the local PostgreSQL, Redis and SeaweedFS; `pnpm openapi`; `node scripts/check-i18n.mjs`; `pnpm db:migrate && pnpm db:seed` twice (the second run writes nothing); Playwright against the running stack in en and ar, tablet and 360 px phone.
- **CI on every push and on the PR:** every job green, including `test-int` on PostgreSQL 17 with SeaweedFS, `e2e-smoke` with migrate, seed (publish included) and uploads, `openapi-drift`, the Docker images (sharp present in the worker, every image under 250 MB), CodeQL on the PR.
- **Demo steps (PR body):**
  1. `pnpm dev:infra && pnpm db:migrate && pnpm db:seed && pnpm dev`.
  2. On a phone-sized window, sign in at http://localhost:3001 as `owner@beit-tayta.test` / `DemoOwner!2026`.
  3. Settings: change the theme colour and the LBP rate; see the rate history.
  4. Menu: change Hummus's price, add a photo, 86 a dish.
  5. Allergens: confirm 3 dishes; edit Hummus's ingredients and see "Needs re-confirmation".
  6. Tables: print the QR PDF (A6 and A4) and scan a code (it opens the diner address; the diner menu itself is Phase 3).
  7. Publish: see the warnings and the diff, publish v2, open the preview.
  8. Team: invite a staff member (code in Mailpit), register this browser as a tablet, switch with PIN `1234`.
  9. Switch to Arabic and repeat one flow.
