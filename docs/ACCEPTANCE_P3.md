# Phase 3 acceptance audit

Every "Do", "Accept" and "Test" line of `docs/IMPLEMENTATION_PLAN.md` §PHASE 3 (P3-T01 to P3-T08),
the task the plan added (P3-T09, live availability on the diner) and the demo checkpoint, checked
on 2026-12-12 against the code on `phase/03-diner-menu` (after the security review, `3764aab`).
The detailed design is in `docs/plans/phase-03-plan.md`; each task's session log is in HANDOFF §12.

**Result:** 77 lines. 60 met; 14 met differently, each with a recorded decision (most because
ordering and the assistant come in later phases, as the owner chose with the plan, and because
the offline copy keeps rendered pages); 3 left for later with a reason (the later phases' events,
the lazy chat and table sheets, and the scan of a printed code with a phone, which is the
owner's). Nothing needed fixing. The TTFB line was measured in this audit.

States: ✅ met · ↔ met differently (decision recorded) · ⏭ later (reason given).

## P3-T01 Routing and data loading

| Line | State | Where |
|---|---|---|
| Routes per ARCH §5 (`/t/[qrToken]`, `/r/[slug]`, `/r/[slug]/d/[dishId]`, `/offline`) | ✅ | `apps/diner/src/app/*`, ADR-049; the receipt route comes with P5 |
| `/t/[qrToken]`: the server reads `GET /public/tables/{qrToken}`, then the snapshot by version, cache tag `menu:{rid}`, revalidated by webhook | ↔ | The table and restaurant lookups are `no-store` (a Next copy could not be cleared by publish); only the version is kept under `menu:{rid}`; a `410` is followed once (ADR-049, P3-T01.b) |
| Error pages for TABLE_NOT_FOUND, TABLE_INACTIVE, suspended and closed-now (UX §6.8) | ✅ | One "This QR code is no longer active" page for unknown and switched-off codes; "This menu isn't available right now"; the status line "Closed now · browsing only"; `e2e/diner.menu.spec.ts`. Without JavaScript the `404` pages are blank (Next, HANDOFF §10) |
| `/r/[slug]` is browse-only | ✅ | No ordering exists in Phase 3; `dishCta` gives no button there (ADR-052) |
| `/api/revalidate` protected by a secret header | ✅ | `apps/diner/src/app/api/revalidate/route.ts`, constant-time check; `revalidate.test.ts`, `diner.menu.spec.ts` |
| Accept: TTFB < 300 ms from cache | ✅ | Measured on the built apps with the seed (2026-12-12, this audit): `/t/<table 1>` 30 to 48 ms over 10 requests, `/r/beit-tayta` 29 to 43 ms after the first (316 ms cold). Local, no network; production adds the CDN |
| Accept: works with JavaScript disabled for browsing; sheets fall back to dish pages | ✅ | `diner.menu.spec.ts`, `diner.dish.spec.ts`, `diner.layout.spec.ts` (`javaScriptEnabled: false`) |
| Test: E2E for all error states | ✅ | `e2e/diner.menu.spec.ts` (unknown, regenerated, deleted, switched off, too long, draft restaurant by link and by table, dish gone); API side in `apps/api/test/public-resolve.int.test.ts` |
| Plan: the public resolve routes, the device cookie, per-device limits, the client-address header | ✅ | `apps/api/src/public/*`, migration `0013`, ADR-049; new devices limited per address after the security review (M1) |

## P3-T02 Menu layout and theming

| Line | State | Where |
|---|---|---|
| Header (cover, logo, name) | ✅ | `components/menu-header.tsx`, ADR-050 |
| Status line, open or closed in the restaurant's timezone, past midnight | ✅ | `openStatusAt` (`packages/shared/src/open-status.ts`), `status-line.ts` |
| Language switch | ✅ | `components/language-switch.tsx`, only the menu's languages; the restaurant's default language applied (P3-T02.c) |
| Sticky category tabs with scroll-spy | ↔ | Section positions measured once per frame instead of an IntersectionObserver, which missed short categories (ADR-050) |
| The owner's layout: one list (default) or one category at a time, set in Settings, published, used by the menu and the Preview, links without JavaScript, search over the whole menu, no diner switch | ✅ | Migration `0014`, ADR-050; `console.settings.spec.ts`, `diner.layout.spec.ts` |
| Dish rows | ✅ | `components/dish-row.tsx`, `dish-row-view.tsx` |
| The unavailable state | ↔ | Name, description and price muted at full opacity instead of 50 % (contrast); the photo and icons fade (ADR-050, P3-T02.c) |
| Footer with the rate disclosure and links | ✅ | `components/menu-footer.tsx`; "Powered by Radd" kept by the owner (2026-12-12) |
| Theme: preset → CSS variables, primary override, dark preset | ✅ | `ThemeProvider` from the snapshot; Rooftop in `diner.layout.spec.ts` |
| Accept: pixel check in `ar` and `en` at 360 px | ✅ | `diner.rows.spec.ts` visual references (`e2e/diner.rows.spec.ts-snapshots/`, both layouts, both languages) |
| Accept: no layout shift on font load (CLS < 0.05) | ✅ | `diner.rows.spec.ts` (from the first paint); Lighthouse CLS 0 |
| Test: visual snapshots of both layouts; unit for `isOpenNow()` | ✅ | The references above; `open-status.test.ts` (`isOpenNow` became `openStatusAt`, ADR-049) |

## P3-T03 Money formatting

| Line | State | Where |
|---|---|---|
| `format`, `toSecondary`, `roundStep`, parse helpers | ✅ | `packages/shared/src/money/` (`formatMoney`, `formatPrice`, `toSecondary`, `roundStep`, `parseMoney`); pound menus use `lbpToUsd` (ADR-051) |
| Western digits by default; LBP without decimals | ✅ | `money.test.ts`, `exchange.test.ts` |
| `Price` shows the base currency on top, the secondary below | ✅ | `@radd/ui` `Price`; a missing rate shows base prices alone (ADR-051) |
| Accept: USD 650 → "$6.50" | ✅ | `exchange.test.ts` |
| Accept: rate 89,500, step 5,000 nearest → "580,000 ل.ل." and "580,000 LBP" | ✅ | `exchange.test.ts` |
| Test: unit + property tests (monotonic, idempotent rounding) | ✅ | `exchange.test.ts`, 100 % lines and branches |

## P3-T04 Dish sheet

| Line | State | Where |
|---|---|---|
| Option groups with min/max validation, live price, ingredients with "can remove" | ✅ | `validateOptionSelection` and friends in `packages/shared/src/menu/selection.ts`; `dish-choices.tsx` |
| The allergen section (AS §4) from the snapshot | ✅ | `components/dish-allergens.tsx`, ADR-052 |
| CTA state machine (joined / not joined / browse-only) | ↔ | `dishCta` covers every case (144 combinations tested); Phase 3 shows no button, as the owner chose (plan question 2), until ordering (P4) and the assistant (P7) |
| Deep link `/r/[slug]/d/[dishId]` | ✅ | The dish page; `diner.dish.spec.ts` |
| The back gesture closes the sheet (history state) | ✅ | An intercepted route over the menu (ADR-052) |
| Accept: required option groups block "Add" until satisfied | ↔ | There is no "Add" before P4; the rule it will use, `validateOptionSelection`, is unit-tested, and a dish whose required choice ran out shows "Not available today" (ADR-052) |
| Accept: unconfirmed allergens display exactly per AS | ✅ | `diner.dish.spec.ts` (Vine leaves' one line, the kafta plate's Not confirmed group, option impact) |
| Accept: a screen reader announces the sheet title | ✅ | Dialog named by the dish (`getByRole('dialog', { name })` in `diner.dish.spec.ts`) |
| Test: unit (option validation shared with the API) | ✅ | `selection.test.ts`; P4's order route will call the same validator |
| Test: E2E Fattoush with G1; Vine leaves "not confirmed" | ✅ | `diner.dish.spec.ts` in en and ar |
| Plan: option impact on each option | ↔ | Visible words ("Adds: Milk") instead of a tooltip, which a phone cannot open (ADR-052) |

## P3-T05 Search and filters

| Line | State | Where |
|---|---|---|
| `packages/shared/search` normaliser (AI §B10), on the phone over the snapshot | ✅ | `packages/shared/src/search/`, ADR-054; also works without JavaScript through `?q=` |
| Filters: diets, exclude allergens with AS §4 grouping, max price, spice | ✅ | `filters.ts`, `menu-search.tsx`; the owner's change of 2026-12-12 (a dish whose every required choice adds the allergen is listed with a note) |
| Results list with match highlighting | ↔ | Best match first rather than grouped by category (ADR-054) |
| Accept: "fatoush", "فتوش", "fattouch", "salata" find Fattoush | ✅ | `search.test.ts`, `diner.search.spec.ts` |
| Accept: excluding tree nuts never lists Muhammara or Kibbeh; Vine leaves under "Not confirmed" | ✅ | `filters.test.ts` (seed test), `diner.filters.spec.ts` |
| Test: unit (≥ 60 normaliser cases, Arabizi) | ✅ | 128 search cases in `normalize.test.ts` and `search.test.ts` |
| Test: E2E for filters | ✅ | `diner.filters.spec.ts` in en and ar |

## P3-T06 PWA and offline

| Line | State | Where |
|---|---|---|
| Serwist: precache the shell and fonts | ✅ | `apps/diner/sw/sw.ts`, built with esbuild instead of `@serwist/next` (Turbopack, ADR-055) |
| Runtime caching: snapshot JSON stale-while-revalidate | ↔ | The phone never reads the snapshot; the rendered pages of the current version are saved instead (ADR-055) |
| Images cache-first, 200 entries, 7 days | ✅ | `sw.ts` |
| API availability network-first, 3 s | ↔ | Availability is part of each page; a page waits 3 s for the network, then the saved copy (ADR-055) |
| Offline fallback that renders the last cached menu | ↔ | The saved page itself is served; the `/offline` page lists the saved menus (ADR-055) |
| Offline banner via `navigator.onLine` plus a heartbeat | ✅ | `offline-banner.tsx`, `connectivity.ts` |
| Dynamic manifest per restaurant; no install prompt | ✅ | `/r/{slug}/manifest.webmanifest`; the icon from the logo's WebP (ADR-055) |
| Accept: in airplane mode after one visit, the menu and dish sheets still work | ↔ | Work offline; a dish opens as its own page there, not in the sheet (ADR-055); `diner.offline.spec.ts` |
| Accept: ordering buttons disabled with a message | ↔ | No ordering buttons in Phase 3 (plan question 2); the allergen sections add "This saved menu may be out of date. Please ask staff." |
| Test: Playwright offline emulation | ✅ | `e2e/diner.offline.spec.ts` |

## P3-T07 Analytics client

| Line | State | Where |
|---|---|---|
| `track()`: memory and `localStorage`, beacon every 10 s and on `visibilitychange`, max 50 a batch | ✅ | `apps/diner/src/lib/analytics*.ts`, ADR-056 |
| Events: scan (once a day), menu_view, category_view, dish_view, search (normalised query only), filter | ✅ | `menu-analytics.tsx`; the API keeps one scan a day and only the normalised query |
| Events: add_to_cart, send_round, chat_open, chat_message, waiter_call, bill_view, receipt_view | ⏭ | Accepted by the schema now (`MENU_EVENT_TYPES`); sent when ordering (P4), the bill (P5) and the assistant (P7) exist |
| Ingest endpoint → Valkey stream → `events.flush` batch insert | ✅ | `POST /v1/public/events`, migration `0015`; per-address ceiling after the security review (M2) |
| Accept: events land in `menu_events` within 15 s; no PII | ✅ | `apps/worker/test/events-flush.int.test.ts`, `apps/api/test/events.int.test.ts` (no IP or user agent kept) |
| Test: integration (ingest → flush) | ✅ | The same two files; `diner.analytics.spec.ts` for the phone |

## P3-T08 Performance and accessibility pass

| Line | State | Where |
|---|---|---|
| Image priorities | ✅ | The first two dish photos `fetchpriority="high"`, the rest lazy (ADR-057) |
| Route-level code splitting (chat and table sheets lazy-loaded) | ⏭ | Neither sheet exists before P4 and P7; `socket.io-client` and Sentry's options already load after the page (ADR-057) |
| Preconnect to `api.` and `cdn.` | ✅ | `layout.tsx` |
| Font subsetting | ↔ | Not done: two per-script files already meet UX §10, and cutting glyphs would break names with é or ç (ADR-058) |
| axe fixes | ✅ | None were needed; axe on every diner screen (ADR-058) |
| Text-size control | ✅ | A / A+ / A++ kept on the phone, `text-size-control.tsx` (ADR-058) |
| Accept: Lighthouse CI thresholds pass | ↔ | Performance, TBT, CLS and accessibility fail the run and pass; LCP fails on the really slowed connection (1.5 s) and warns on the simulated one (2.1 to 3.0 s); first JavaScript has a 180 KB ceiling (173 KB) instead of 130 KB: the owner's choice of 2026-12-12 (ADR-057) |
| Accept: axe reports zero serious or critical violations in `ar` and `en` | ✅ | `expectAccessible` in every diner spec |

## P3-T09 Live availability on the diner (added by the plan)

| Line | State | Where |
|---|---|---|
| The public `/diner` namespace; 86 changes, the new rate and a new version reach an open page | ✅ | `DinerGateway`, `LiveMenu`, ADR-053; the page re-renders on the server instead of patching itself |
| Test: a handshake joins only its restaurant's public room; refusals; no session or staff events | ✅ | `apps/api/test/realtime.int.test.ts` |
| Test: an 86 through the API greys the dish out within 2 s | ✅ | `e2e/diner.live.spec.ts` (the row and an open sheet) |

## Demo checkpoint P3

| Line | State | Where |
|---|---|---|
| Scan a printed Beit Tayta code with an S24: the menu appears fast in English | ⏭ | A check by hand on the owner's phone (`OWNER_CHECKLIST.md` §8); the page itself is tested by `diner.menu.spec.ts` and Lighthouse |
| Switch to Arabic and back, search "fatoush", open the dish, see allergens with the stamp | ✅ | `diner.layout.spec.ts`, `diner.search.spec.ts`, `diner.dish.spec.ts`; pictures from `e2e/diner.demo.spec.ts` |
| Airplane mode: the menu is still browsable | ✅ | `diner.offline.spec.ts` |
| 86 a dish in the console: it greys out within 2 s | ✅ | `diner.live.spec.ts` |
| Security review of Phase 3 | ✅ | `docs/SECURITY_REVIEW_P3.md`: no High; M1, M2, L1 fixed; L2 to L8 in HANDOFF §10 |
