# Phase 3 — Diner menu PWA: plan

**Approved by the owner on 2026-12-12** (written 2026-12-11; all six defaults kept; merged as
[PR #5](https://github.com/assemabdelmalak/demo/pull/5)). Work follows the task order below, one
sub-task per session, on `phase/03-diner-menu`.

## Context

Phase 2 is merged into `master` ([PR #3](https://github.com/assemabdelmalak/demo/pull/3), owner
sign-off 2026-12-12), together with the owner's Phase 3 addition, the "one category at a time"
menu layout ([PR #4](https://github.com/assemabdelmalak/demo/pull/4)). The first build session
creates `phase/03-diner-menu` from `origin/master`; Phase 3's one PR goes from it to `master`.

Phase 3 (IMPLEMENTATION_PLAN §PHASE 3, P3‑T01…T08) turns the published menu into what diners
see on their phones:
- scanning a table code or opening a restaurant's link loads the current published menu fast,
  from caches that a publish refreshes;
- the real menu page: cover and logo, open or closed status, language switch, sticky category
  tabs, the owner's chosen layout (one list, or one category at a time), dish rows with photos
  and prices in two currencies, sold-out dishes greyed out;
- the dish sheet: photo, ingredients, options with their price, and the allergen section
  exactly as ALLERGEN_SAFETY §4 says;
- live availability: an "86" in the console greys the dish out on diners' phones;
- search that understands Arabic, English and Arabizi spellings, and filters (diet, excluded
  allergens, price, spice);
- offline: after one visit the menu still opens in airplane mode;
- anonymous analytics events (what diners view and search) stored for the Phase 8 insights;
- the performance and accessibility budgets of UX §9–10, enforced in CI.

What Phase 3 does **not** do: joining a table, ordering, the table bar, waiter calls (Phase 4),
bills (Phase 5), the assistant (Phase 7). Their buttons stay out of the diner screens until then
(open question 2).

**Demo checkpoint P3** (IMPLEMENTATION_PLAN): scan a printed Beit Tayta QR with an S24 and the
menu appears fast in English; switch to Arabic and back, search "fatoush", open the dish and see
its allergens with the confirmation stamp; turn on airplane mode and keep browsing; 86 a dish in
the console and see it grey out on the phone within 2 s (open question 1).

**Carried in** (HANDOFF §10 and §11, Phase 2 decisions):
- **Category tabs and dish photos** (owner, 2026-12-11): the Phase 2 preview is a plain list with
  no pictures on purpose. P3‑T02 brings the tabs and the 84 × 84 dish thumbnails, P3‑T04 the
  full-width dish photo, and the console's Preview moves to the same layout.
- **The owner's menu layout** (PR #4): one list (default) or one category at a time, chosen by
  the owner in Settings, with no switch for diners (P3‑T02).
- **Old versions answer `410 GONE`:** the diner follows `current` instead of showing an error
  (P3‑T01).
- **`/api/revalidate`** must refuse a missing secret, compare it in constant time and accept POST
  only (security review P2, L7) (P3‑T01). Every publish logs a warning until it exists.
- **The pointer key** `menu:{rid}:pointer` is cleared at each publish but nothing reads it yet
  (P3‑T01).
- **The diner's server-side client** must send `Origin` on any write (ADR-045) (P3‑T01).
- **A required choice whose options are all sold out** is warned about nowhere (P2‑T09 list):
  decided in the dish sheet (P3‑T04, open question 3).
- **"An 86 shows on a diner page within 2 s"** could only be checked once a diner page exists
  (P2‑T09) (P3‑T09).
- **The preview's allergen rules** (AS §4) must survive the move to the real layout (P2‑T08.b).
- **Load measurements** for the public availability route, the publish lock and the snapshot
  read belong to the P10 load test; Phase 3 adds the diner routes to that list.
- **Background, still open:** the product name and web address are not final (open question 5);
  `CLIENT_IP_HEADER` must be set on the console when deploying, and Phase 3 adds the diner's
  server to that list (ADR-049).

## How this plan was checked

- Specs read for Phase 3: CLAUDE, HANDOFF (all), IMPLEMENTATION_PLAN P3 (and P4‑T01–T03,
  P4‑T11, P7‑T05 for the boundaries), UX §2–6 and §9–10, ALLERGEN_SAFETY §4, ARCHITECTURE §5–8,
  §10–11, API §3 and §5, DATA_MODEL `menu_events` and §11, AI_ARCHITECTURE B10, TESTING, the
  Phase 2 plan, DECISIONS (ADR-009, 033, 037–045), PROGRESS "Needs owner".
- The code as merged on `master` (`704ae58`): the diner app (only `/`, `/preview/[token]`,
  `/healthz` and the not-found page exist), the public module (menu versions, previews,
  availability), the snapshot schema (`MENU_SNAPSHOT_SCHEMA = 1`, no layout field yet), the money
  package (`parseMoney`, `formatMoney`; no secondary currency yet), the throttler (per user,
  participant or device, else per address), and the diner's `serverApiClient`.
- Not done this time, unlike Phase 2: an independent design review of the draft and network
  checks from the agent's container. The first build session (P3‑T01.a) checks the npm registry
  for the new dependencies' versions and sizes before adding any.

## What exists and gets reused

| Need | Reuse |
|---|---|
| Published menu | `GET /v1/public/menus/{rid}/versions/{v}` (immutable, ETag, `410` with `current`); `menuSnapshotSchema` and the pure builders in `packages/shared/src/menu/` |
| Live availability | `GET /v1/public/restaurants/{id}/availability` (10 s cache, rate included); the `menu.availability_changed`, `menu.published` and `restaurant.settings_changed` events already reach Valkey on `restaurant:{rid}:public` (ADR-042) |
| Preview | `GET /v1/public/menu-previews/{token}` and the diner page `apps/diner/src/app/preview/[token]/page.tsx` with its AS §4 grouping in `apps/diner/src/lib/preview.ts` |
| Schedules and hours | `isWithinSchedule` (`menu/schedule.ts`), `openingHoursSchema` (`opening-hours.ts`) |
| Money | `formatMoney`, `parseMoney`, `westernDigits` in `packages/shared/src/money/` (P2‑T04.a built them with P3‑T03's signatures in mind) |
| Allergens | codes and names in en, ar, fr (`allergens.ts`); the 14 allergen and 4 status icons in `packages/ui/src/components/allergen-icons.tsx` (made in P2‑T07.b to be shared with the diner) |
| Theme | `PRESETS` (Rooftop is the dark one), `resolveTheme`, `themeCssVariables`, `ThemeProvider`, `readableOn` in `packages/ui`; `Price`, `Sheet`, `Tabs`, `Chip`, `Skeleton` primitives |
| Diner plumbing | next-intl with ADR-009 locale order, `LanguageSwitch`, `serverApiClient` (request ID), public env at request time (ADR-012), Sentry lazily, `proxy.ts` |
| Images | processed variants 320/640/1280 in AVIF and WebP with a thumbhash, stored as CDN keys in the snapshot; `CDN_PUBLIC_URL` / `NEXT_PUBLIC_CDN_URL`; `thumbhash` 0.1.1 (already in the worker) |
| Realtime | the outbox and the Redis emitter (ADR-028); typed `/diner` socket factory in `packages/api-client` (`socket.io-client` 4.8.4) |
| Analytics table | `menu_events`, partitioned by month, with `ensure_menu_events_partitions()`; the `events.flush` queue name in the worker table (ARCH §5) |
| Tests | Playwright projects `mobile-en` and `mobile-ar` (360 × 780), the axe fixture, the console-error guard, Lighthouse CI (`lighthouserc.json`, warn-only today), the seed (`SEED_IDS`), `createTestDatabase`, `startPostgres` / `startValkey` |

**Not there yet:** `GET /v1/public/tables/{qrToken}`, `GET /v1/public/restaurants/{slug}`,
`POST /v1/public/devices` and the `rm_dev` cookie, any diner menu route (`/t`, `/r`, `/offline`),
`/api/revalidate`, a reader for the pointer key, a menu-layout setting, `toSecondary` and
`roundStep`, `packages/shared/search`, a service worker, the events ingest and its worker job,
and any Socket.IO server.

## Design decisions (each becomes an ADR in `docs/DECISIONS.md`)

Chosen by the project rule: safer for diners, then simpler to operate, then easier to change.
The next ADR number is 049.

1. **ADR-049 How the diner loads a menu.**
   - `/t/[qrToken]` and `/r/[slug]` are server components. They resolve the table or the
     restaurant (`GET /v1/public/tables/{qrToken}`, `GET /v1/public/restaurants/{slug}`: public
     profile, open status, `menuVersion`; the table route adds `{ id, label, area }`; 15 s
     cache), then fetch the snapshot by version with Next.js cache tag `menu:{rid}`. The session
     summary of API §3 joins the table route in P4.
   - The current version comes from `restaurants.published_menu_version_id`, kept 15 s in Valkey
     under the existing `menu:{rid}:pointer` key, which publish already clears (ADR-041).
   - **An old version is never shown as an error:** a `410` from the versions route is followed
     once to `current`; a second `410` in a row is a 503-style "try again" page, never a loop.
   - `/api/revalidate` (POST only, `x-revalidate-secret` compared in constant time, a missing
     secret refused, body `{ tag }` limited to `menu:{uuid}`) calls `revalidateTag`. The CDN
     purge of ADR-033 waits for Cloudflare (P10); the 15 s caches bound staleness until then.
   - **Error states (UX §6.8):** `TABLE_NOT_FOUND` and `TABLE_INACTIVE` both show "This QR code
     is no longer active. Please ask your server." (one page: a guesser learns nothing); a
     suspended or never-published restaurant shows "This menu isn't available right now"; a
     closed restaurant still shows the menu with "Closed now · browsing only".
   - **Rate limits and the diner's server.** The API limits public routes per device, else per
     address. Server-rendered reads come from the diner's own server, so they would all share its
     address. The diner's server therefore forwards the diner's address in `CLIENT_IP_HEADER`, as
     the console's relay does (P2‑T11.c), and the Next.js cache keeps most reads off the API.
     **Deploy note:** `CLIENT_IP_HEADER` is set on the diner as well as the console and the API.
   - The diner's `serverApiClient` sets its own `Origin` on writes (ADR-045), though Phase 3 has
     none from the server.
   - `POST /v1/public/devices` issues `rm_dev` (signed UUID, 1 year, HttpOnly, Secure,
     SameSite=Lax; API §2). The browser asks for it once; analytics (P3‑T07) and the live
     connection (P3‑T09) identify the device with it, and the throttler counts per device.
   - Without JavaScript, the menu is fully server-rendered: tabs are links, a dish opens its own
     page (`/r/[slug]/d/[dishId]`, also reached from `/t/…`).
2. **ADR-050 The menu page and the owner's layout.**
   - New column `restaurants.menu_layout` (`list` | `category`, default `list`; migration
     `0014`; `0013` went to P3‑T01.a's table lookup), edited in a "Menu layout" part of Settings, owners and managers only, with a small
     picture of each choice. It is published in the snapshot as `restaurant.menuLayout`; a
     snapshot without it (v1 everywhere today) reads as `list`, so `MENU_SNAPSHOT_SCHEMA` stays 1.
     Like every setting except the rate, it reaches diners at the next publish (ADR-037).
   - **One list:** every category on one page; the sticky tabs scroll to a category, and
     scroll-spy (IntersectionObserver) moves the underline. **One category at a time:** the tabs
     choose the category shown (`?c=<categoryId>` in the address, so the back button, a reload
     and a no-JavaScript visit all keep it); the first visible category opens. Search covers the
     whole menu in both.
   - Closed categories and dishes (schedules) and sold-out dishes follow the live availability
     answer, not the snapshot: sold-out dishes stay in place at 50 % opacity with "Not available
     today"; a category closed by its schedule shows its hours instead of its dishes.
   - The status line uses a pure `isOpenNow(openingHours, timezone, now)` in `packages/shared`
     (past-midnight closing included), shared with the console. *(Built in P3‑T01.a as
     `openStatusAt(hours, timezone, at)` in `packages/shared/src/open-status.ts`, which also
     says when it closes or next opens; the resolve routes return its answer as `openStatus`.)*
   - **Theme:** preset → CSS variables, the owner's primary colour, Rooftop as the dark preset.
     The font, corner and dark-switch fields of DM §3 stay unasked for.
   - **Images:** `<picture>` with AVIF then WebP from the snapshot's keys and `CDN_PUBLIC_URL`;
     the cover with `fetchpriority="high"`; dish thumbnails from the 320 w variant, lazy after
     the first 6; the thumbhash decoded into a blurred placeholder of the right size, so nothing
     moves when the picture arrives (CLS < 0.05). A dish without a photo has no empty box.
   - The console's **Preview** (`/preview/[token]`) renders with the same components and the
     draft's layout, with its banner, so the owner sees exactly what diners will.
3. **ADR-051 Money in two currencies.** `toSecondary(minorUsd, rate, step, mode)` and
   `roundStep(amount, step, mode)` in `packages/shared/src/money/`, integers only, with property
   tests (monotonic, rounding idempotent, never a float) and ≥ 95 % coverage. The `Price`
   component shows the base currency on top and the secondary below in `muted` 13 px, Western
   digits in both languages, LBP without decimals ("580,000 ل.ل." / "580,000 LBP"). The rate is
   the live one from the availability answer; the footer discloses it (UX §6.2).
4. **ADR-052 The dish sheet before ordering exists.**
   - The sheet (UX §6.3) is a Radix dialog opened over the menu with a history entry, so the
     phone's back gesture closes it; its title is announced; focus returns to the dish row.
   - Options can be chosen to see the live price. The rules (`min`, `max`, required groups,
     one default when `max = 1`) are one pure `validateOptionSelection` in
     `packages/shared/src/menu/`, which P4's `POST /sessions/{sid}/items` will reuse.
   - **Buttons that need later phases are left out, not greyed out** (open question 2): no
     "Join table to order" (P4), no quantity or note (P4), no "Ask about this dish" (P7). The
     bottom CTA's state machine (joined, not joined, browse-only) is built and unit-tested so P4
     and P7 only switch states on.
   - **Allergens** exactly as AS §4: the stamp "Confirmed by {restaurant} on {date}", then
     Contains, May contain, Not present (confirmed), Not confirmed; a dish never confirmed shows
     the single "not confirmed — please ask staff" line; the kitchen footer always. An option
     whose impact is not confirmed shows "Allergen impact of this option not confirmed". The
     **Call staff** button arrives with waiter calls in P4‑T11 (open question 2); until then
     the footer asks diners to tell their server.
   - **A required choice with every option sold out** (open question 3): the dish shows as "Not
     available today", like an 86'd dish, until an option is back. Computed from the snapshot
     and the live availability answer by one pure function, also used by P4's order check.
5. **ADR-053 Live availability on the diner** (open question 1).
   - The page reads the availability answer on load (and on focus, and after reconnecting), then
     listens for changes. Default: a **small public part of the realtime gateway is built now**:
     the API gains Socket.IO with the Redis adapter and the `/diner` namespace with the
     public-only handshake of API §5 (`{ deviceToken, restaurantId }`; built with the device cookie, ADR-053), which joins
     `restaurant:{rid}:public` and nothing else. The phone applies `menu.availability_changed`
     and the new rate at once, and on `menu.published` reloads to the new version. Participants,
     `session:{sid}` rooms and the `/staff` namespace (with its `Origin` check) stay in P4‑T03.
   - The socket client loads after the page is interactive and is skipped offline, so it does
     not count against the first-load JavaScript budget.
   - Before adding `socket.io` and `@socket.io/redis-adapter` to the API, the session checks the
     image size: the API image is 241 MB of 250 (HANDOFF §10). If it does not fit, the
     alternative below is used and recorded.
   - **Alternative (if the owner prefers it, or the size check fails):** no new server piece; the
     page re-reads availability every 15 s while visible. The "within 2 s" demo step then moves to
     Phase 4's checkpoint.
6. **ADR-054 Search and filters.**
   - `packages/shared/src/search/` (AI §B10): `normalizeArabic`, `normalizeLatin`,
     `arabiziToArabicHints`, a dish synonym table (fattoush, fatoush, fattouch, فتوش; kibbeh,
     kebbe, كبة; salata, salad, سلطة; …), trigram scoring with exact-token boosts. Run on the
     phone over the snapshot (a few hundred dishes); no request per keystroke and no search
     analytics until the diner stops typing.
   - Filters: diets, max price, spice, and **exclude allergens** with AS §4's grouping: dishes
     confirmed free of every chosen allergen are listed; dishes with any not-confirmed status go
     in a collapsed "Not confirmed (ask staff)" group; `contains` and `may_contain` are hidden. An
     option's unconfirmed impact counts as not confirmed for that dish.
   - Matches are highlighted in the name and description in both scripts.
7. **ADR-055 Offline (PWA).**
   - Serwist (`@serwist/next`): the app shell and the two font files precached; snapshot JSON
     stale-while-revalidate; images cache-first (200 entries, 7 days); availability network-first
     with a 3 s timeout; an `/offline` page that renders the last menu of the last restaurant
     visited.
   - **Safety:** only the current version of each restaurant is kept (a newer version or a `410`
     deletes the older copy), and a menu shown from the saved copy carries the banner "You're
     offline, showing the saved menu" with when it was saved; its allergen sections add "This
     saved menu may be out of date. Please ask staff." No allergen fact is shown offline without
     that line.
   - A per-restaurant manifest (name, theme colour, icon from the logo's PNG) and no install
     prompt.
8. **ADR-056 Analytics events.**
   - `track(event)` on the phone buffers in memory and `localStorage` and sends with
     `navigator.sendBeacon('/v1/public/events')` every 10 s and on `visibilitychange`, at most 50
     per batch. Phase 3 sends `scan` (once per device per restaurant per day), `menu_view`,
     `category_view`, `dish_view`, `search` (the normalised query only) and `filter`; the event
     types of later phases are accepted by the schema and sent by those phases.
   - The ingest route is public, needs the `rm_dev` cookie, validates with zod, checks that each
     dish and category belongs to the restaurant's current version, drops anything else, and is
     limited per device. It writes to a Valkey stream; the worker's `events.flush` job
     batch-inserts into `menu_events` every 10 s and keeps the partitions ahead
     (`ensure_menu_events_partitions()`).
   - **No personal data:** no IP address, no user agent string, no free text beyond the
     normalised search query (length-capped), the device ID only as the signed cookie's UUID.

## Tasks, in order

One sub-task per session: 16 sessions, 17 if P3‑T02.b splits. P3‑T03 (money) moves before P3‑T02 because the
dish rows need its secondary price. P3‑T09 is new: live availability on the diner, which no
IMPLEMENTATION_PLAN task names (ARCH §6.1 step 4 describes it). New migrations start at `0013` (P3‑T01.a took it; `menu_layout` is `0014`).
Every diner screen is checked in en and ar at 360 px, keyboard only, with axe.

### P3‑T01 Routing and data loading (split .a API · .b diner)

- **.a Public resolve routes and the device cookie.**
  - First: check the npm versions and production sizes of the Phase 3 dependencies (Serwist,
    Socket.IO and its Redis adapter) and record them in the ADRs.
  - `GET /v1/public/tables/{qrToken}`, `GET /v1/public/restaurants/{slug}`: public profile,
    `menuVersion` from the 15 s pointer cache, open status; `404 TABLE_NOT_FOUND`,
    `410 TABLE_INACTIVE`, `404 NOT_FOUND` for a restaurant that is not live; 15 s public cache,
    `no-store` on refusals. `POST /v1/public/devices` (`rm_dev`). Pinned in `route-policy.test.ts`,
    rows in the authz matrix, `pnpm openapi`.
  - The trusted client-address header from the diner's server (ADR-049), with the console's
    relay as the model.
  - Tests: integration (each answer and cache header, the pointer cache cleared by a publish,
    a regenerated token answers 404, an inactive table 410, another restaurant's slug unaffected,
    the device cookie signed and stable, per-device limits).
- **.b Diner routes.** `/t/[qrToken]`, `/r/[slug]`, `/r/[slug]/d/[dishId]` (a plain page for
  now; the sheet is T04), `/offline` (a placeholder until T06); the snapshot loader with the
  `menu:{rid}` tag and the `410` follow; `/api/revalidate` with the L7 rules; the error pages;
  a first server-rendered menu (categories and dishes, no styling beyond the tokens).
  - Tests: unit (loader, `410` follow, revalidate secret checks); E2E for every error state and
    for a publish reaching the page after revalidation, in en and ar; the page renders with
    JavaScript disabled.

### P3‑T03 Money formatting (before T02)

- `toSecondary`, `roundStep` (ADR-051); `Price` with the secondary line; the rate disclosure
  text.
- Tests: the two acceptance examples (USD 650 → "$6.50"; rate 89,500, step 5,000, nearest →
  "580,000 ل.ل." and "580,000 LBP"); property tests; ≥ 95 % coverage.

### P3‑T02 Menu layout and theming (split .a setting · .b menu page)

- **.a The owner's setting.** Migration `0014` (`menu_layout`), DTO and `PATCH` field, the
  Settings section, the snapshot field and its reader default, the seed (Beit Tayta stays
  `list`; the seed's second run still writes nothing), the publish diff names the change.
  - Tests: integration (the setting saved, audited, published, read back as `list` from an old
    snapshot); E2E (choose the layout in Settings in ar and en).
- **.b The menu page.** Header (cover, logo, name), status line with `isOpenNow`, language
  switch, sticky tabs with scroll-spy, both layouts, dish rows (name, two-line description, tag
  icons, price block, thumbnail), the unavailable state, the footer with the rate disclosure and
  links; theming with the Rooftop dark preset; the Preview page moves to these components. May
  split into header and tabs, then rows and footer, if it grows past a session. *(Split on
  2026-12-12: P3-T02.b built the header, status line, language switch, tabs with scroll-spy,
  both layouts, theme and images; **P3-T02.c** does the dish rows, the unavailable state, the
  footer, the Preview on these components, the restaurant's default language, the visual
  snapshots and the CLS check.)*
  - Tests: unit `isOpenNow` (past midnight, the restaurant's timezone, a day off); Playwright
    visual snapshots of both layouts in ar and en at 360 px (the reference pictures are made on
    CI's Linux machine, where the browser runs); CLS < 0.05 on font and image load; axe.

### P3‑T04 Dish sheet (split .a sheet and options · .b allergens and actions)

- **.a** The sheet over the menu (history entry, back gesture, focus, announced title), the
  deep link, the no-JavaScript dish page; photo 4:3, names in both languages, description, key
  ingredients with "can remove"; options with their rule text, price deltas and the live price;
  `validateOptionSelection` in `packages/shared/src/menu/`.
  - Tests: unit (option rules, shared with P4); E2E (Fattoush with its G1 choice; the price
    follows the options).
- **.b** The allergen section per ADR-052 and AS §4 (reusing the preview's grouping and the
  shared icons), the option impact line, the kitchen footer; the CTA state machine with its
  buttons left out (ADR-052); the "required choice sold out" rule.
  - Tests: unit (grouping, never-confirmed line, sold-out rule); E2E (Vine leaves shows "not
    confirmed"; a confirmed dish shows the stamp and the four groups in order) in en and ar.

### P3‑T09 Live availability on the diner (new)

- ADR-053: the availability read on load, focus and reconnect; the public `/diner` namespace
  (or the 15 s re-read, per open question 1); applying 86 changes, the new rate and a new
  version.
- Tests: integration (a handshake for one restaurant joins only its public room; a bad device
  token or restaurant is refused; nothing from `session:` or staff rooms reaches it); E2E (86 a
  dish through the API and see it greyed out on the page within 2 s).

### P3‑T05 Search and filters (split .a normaliser and search · .b filters)

- **.a** `packages/shared/src/search/` with ≥ 60 normaliser cases (tashkeel, alef forms,
  Arabizi digits and words, accents, synonyms); the search field in the tab row; results with
  highlighting; "nothing found" with a way back.
  - Accept: "fatoush", "فتوش", "fattouch" and "salata" all find Fattoush.
- **.b** The filter chips and sheets (diets, exclude allergens with the 14 allergens, max price,
  spice); AS §4 grouping.
  - Accept: excluding tree nuts never lists Muhammara or Kibbeh, and lists Vine leaves under
    "Not confirmed (ask staff)".
  - Tests: unit (filter rules against the seed's statuses); E2E for filters in en and ar.

### P3‑T06 PWA and offline

- Serwist with the ADR-055 caching rules, the `/offline` page, the offline banner
  (`navigator.onLine` plus a heartbeat), the saved-menu allergen line, the per-restaurant
  manifest.
- Tests: Playwright offline emulation (after one visit the menu and dish sheets open in airplane
  mode; the banner and the allergen line show); a newer version replaces the saved one; first-load
  JavaScript stays under 130 KB gzipped.

### P3‑T07 Analytics (split .a ingest and flush · .b the phone's events)

- **.a** `POST /v1/public/events` (ADR-056), the Valkey stream, the worker's `events.flush`
  (batch insert, partitions kept ahead), payload schemas in `packages/shared`.
  - Tests: integration (ingest → flush lands rows in `menu_events` within 15 s; foreign dish IDs
    dropped; no IP or user agent stored; per-device limit; a repeated batch is not counted twice).
- **.b** `track()` on the phone and the Phase 3 events wired in (scan, menu, category, dish,
  search, filter).
  - Tests: unit (buffering, batching, retry from `localStorage`); E2E (a browse produces the
    expected events).

### P3‑T08 Performance and accessibility pass

- Image priorities, route-level code splitting, `preconnect` to `api.` and `cdn.`, font
  subsetting, axe fixes, the A / A+ / A++ text-size control (kept per device).
- Lighthouse CI moves from warning to failing on `/t/[token]` with the seed: performance ≥ 90,
  LCP < 2.0 s, CLS < 0.05, TBT < 200 ms, initial JavaScript < 130 KB gzipped (UX §10).
- Accept: axe reports no serious or critical violation on any diner screen in ar and en.

### Security review of Phase 3

The new public routes (tables, restaurants, devices, events, revalidate, the `/diner`
namespace), the device cookie, the client-address header from the diner's server, what the
service worker keeps, injection through restaurant text (names, descriptions) on the diner, and
that no diner personal data reaches logs, Sentry or analytics. Report in
`docs/SECURITY_REVIEW_P3.md`.

### Docs pass, acceptance audit, Phase 3 PR, Demo checkpoint P3

- DECISIONS: ADR-049 to ADR-056.
- Specs corrected where the build deviates: API.md (new public routes, the events route, the
  `/diner` public handshake), DATA_MODEL (`menu_layout`, snapshot field), ARCHITECTURE §5–8
  (diner routes, caching, realtime), UX §6 (as built), IMPLEMENTATION_PLAN (P3‑T09, the T03/T02
  order), DEPLOYMENT (`CLIENT_IP_HEADER` on the diner), OWNER_CHECKLIST §8 P3 script.
- Acceptance audit of every P3 bullet in `docs/ACCEPTANCE_P3.md`; demo screens of the diner in
  en and ar from CI; the PR to `master` with the checklist and demo steps.

## Working method

As in Phase 2: per task implement → tests → gates (HANDOFF §6) → PROGRESS → Conventional
Commits → push after every commit → CI green; exact dependency versions at least 3 days old;
production sizes checked after adding a dependency to the API or worker; Playwright runs in CI
when the container cannot download a browser.

## Open questions (answered with defaults; say if you want a different choice)

**Owner, 2026-12-11:** all six defaults accepted ("Yes, defaults are fine"). The plan is
approved when this pull request is merged.

**Owner decisions:**

1. **The 86 on diners' phones within 2 s.** Default: build the small public part of the live
   connection now (ADR-053), so the demo step works in Phase 3; the rest of it stays in Phase 4.
   Alternative: phones check every 15 s, no new server piece, and the "within 2 s" check moves
   to Phase 4.
2. **Buttons that need later phases.** Default: left out until their phase, not shown greyed
   out: ordering (Phase 4), Call staff (Phase 4), Ask about this dish (Phase 7). The allergen
   footer asks diners to tell their server. Alternative: show them disabled with "coming soon".
3. **A dish whose required choice is all sold out.** Default: diners see the dish as "Not
   available today" until an option is back; a console warning comes with ordering (Phase 4).
4. **New dependencies.** Default: approved with this plan: `@serwist/next` and `serwist`
   (offline, diner), `thumbhash` in the diner (same version as the worker), and, with question
   1's default, `socket.io` and `@socket.io/redis-adapter` in the API.
5. **Product name and web address.** Still not final. Phase 3 needs neither: it runs on the
   configured addresses and the diner shows no product branding. They are needed before a real
   pilot and before real table tents are printed.
6. **Privacy page.** The footer links to a privacy page. Default: a short plain-language draft
   ("no account, no phone number, anonymous usage counts for the restaurant") for you to read;
   the legal texts come in P9‑T06.

**Technical defaults** (recorded in the ADRs above): money before the menu page; an old version
is followed, never shown as an error; one error page for an unknown or retired code; the layout
in the address (`?c=`) in one-category mode; buttons of later phases left out; the saved menu
always carries the "may be out of date" allergen line; search on the phone, not the server;
visual reference pictures made in CI.

## Needs owner

Nothing blocks Phase 3. Helpful but optional: answers to the questions above, two real dish
photos (the seed has two drawn placeholders), and a native-speaker look at the new Arabic
strings. When deploying: `CLIENT_IP_HEADER` on the diner, the console and the API.

## Verification

- **Local:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`;
  integration tests against the local PostgreSQL, Redis and SeaweedFS; `pnpm openapi`;
  `node scripts/check-i18n.mjs`; `pnpm db:migrate && pnpm db:seed` twice (the second run writes
  nothing).
- **CI on every push and on the PR:** every job green, including Lighthouse failing on the
  budgets from P3‑T08, the visual snapshots, the offline test, the Docker images under 250 MB,
  CodeQL on the PR.
- **Demo steps (PR body):**
  1. `pnpm dev:infra && pnpm db:migrate && pnpm db:seed && pnpm dev`.
  2. Print a Beit Tayta table code from the console (Tables) and scan it with a phone on the
     same network, or open `http://localhost:3000/t/<token>`: the menu appears in English.
  3. Tap the tabs; switch to Arabic and back.
  4. Search "fatoush", open Fattoush, choose an option and see the price change, read the
     allergens and the confirmation stamp; open Vine leaves and see "not confirmed".
  5. In Settings, choose "One category at a time", publish, and see the phone follow.
  6. In the console, 86 a dish: it greys out on the phone within 2 s.
  7. Turn on airplane mode: the menu and dish sheets still open, with the offline banner.
