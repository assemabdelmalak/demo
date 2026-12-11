# Phase 2 acceptance audit

Every "Do", "Accept" and "Test" line of `docs/IMPLEMENTATION_PLAN.md` §PHASE 2 (P2-T01 to P2-T11)
and the demo checkpoint, checked on 2026-12-11 against the code on `phase/02-restaurant-menu`
(after the security review, `6eb5e4d`). The detailed design is in `docs/plans/phase-02-plan.md`;
each task's session log is in HANDOFF §12.

**Result:** 70 lines. 60 met; 7 met differently, each with a recorded decision; 3 left for later
with a reason (one needs the diner page and the gateway, one is a check by hand on the owner's
phone, one needs machine translation). Nothing needed fixing.

States: ✅ met · ↔ met differently (decision recorded) · ⏭ later (reason given).

## P2-T01 Restaurant settings

| Line | State | Where |
|---|---|---|
| Settings sections Profile (with logo, cover, hours), Languages, Currency & charges, Ordering, Theme | ✅ | `apps/console/src/components/settings/*`, ADR-047; logo and cover in P2-T02.c |
| `PATCH /restaurants/{rid}`, `PUT …/exchange-rate` with history and `restaurant.settings_changed` | ✅ | `apps/api/src/restaurants/*`, ADR-037; event in `test/restaurants.int.test.ts` |
| Theme: presets, live mini diner, colour with automatic `onPrimary` and an AA warning | ✅ | `components/settings/theme-section.tsx`, `packages/ui/src/theme` |
| Slug editable once, with an availability check | ✅ | `SLUG_LOCKED`, `restaurant_slug_available()` (migration 0007), ADR-037; shown as "Menu link", ADR-048 |
| Accept: settings persist and validate (rounding step, bps 0–3000) | ✅ | `packages/shared/src/dto/restaurants.test.ts`, `restaurants.int.test.ts` |
| Accept: rate history recorded | ✅ | `GET …/exchange-rates`, `restaurants.int.test.ts` |
| Test: API integration; E2E settings in `ar` | ✅ | `restaurants.int.test.ts`; `e2e/console.settings.spec.ts` (phone-console and phone-console-ar) |

## P2-T02 Assets pipeline

| Line | State | Where |
|---|---|---|
| `ObjectStorage` with an S3 implementation, `requestChecksumCalculation: 'WHEN_REQUIRED'` | ✅ | `packages/storage`, ADR-040 |
| Presign with type and size limits | ↔ | HEIC refused with its own message (sharp cannot decode it), ADR-040 |
| `complete` → `image.process`: orient, strip, 320/640/1280 AVIF and WebP, thumbhash, magic bytes, `ready` | ✅ | `apps/worker/src/images/*`, `image-process.processor.ts` |
| Upload component: drag and drop, camera, progress, preview | ✅ | `apps/console/src/components/uploads/*`, `e2e/console.uploads.spec.ts` |
| Accept: a 12 MP photo gives a 640 w AVIF under 150 KB | ✅ | `apps/worker/test/image-process.int.test.ts` ("publishes a 12 MP phone photo") |
| Accept: a spoofed type is refused | ✅ | the same file, and `apps/api/test/assets.int.test.ts` |
| Test: unit (variant names), integration (fixture image), security (polyglot) | ✅ | `apps/worker/src/images/*.test.ts`, the worker integration test |

## P2-T03 Categories

| Line | State | Where |
|---|---|---|
| CRUD, drag reorder with keyboard, visibility, schedule editor, station picker | ↔ | Stations are managed in their own section of the menu page, not inside the picker (ADR-038, owner item 8) |
| Soft delete, blocked while dishes exist, "move dishes to…" | ✅ | `CATEGORY_NOT_EMPTY`, `moveItemsTo`; `test/menu.int.test.ts` |
| Accept: reordering persists; RTL drag works | ✅ | `e2e/console.menu.spec.ts` (drag, keyboard and menu, in Arabic too) |
| Test: API integration; E2E reorder | ✅ | the same two files |

## P2-T04 Items

| Line | State | Where |
|---|---|---|
| Dish list: thumbnail, inline name and price, 86 switch, visibility, the two badges | ✅ | `components/menu/dish-list.tsx`, ADR-038 |
| Drawer tabs Basics · Prices · Ingredients · Allergens · Options · Visibility · Translations | ✅ | `components/menu/dish-sheet.tsx` |
| Translations tab's "machine" badge | ⏭ | Nothing is machine-translated before P6-T04 (translation); the badge comes with it |
| Bulk move, hide and show, 86 and un-86 | ✅ | `POST …/items/bulk`, `test/menu-items.int.test.ts`, `e2e/console.dishes.spec.ts` |
| Validation: name in the default language, price > 0 unless `free`, sizes unique with one default | ✅ | `packages/shared/src/menu/rules.ts` and its tests |
| `content_version` bumps on diner-visible changes | ✅ | `test/menu-items.int.test.ts` |
| Accept: build the Beit Tayta menu by hand at 360 px | ✅ | `e2e/console.dishes.spec.ts` at 360 px in both languages |
| Accept: price and availability changes audited | ✅ | `test/menu-items.int.test.ts`, `test/availability.int.test.ts` |
| Test: API validation cases; E2E create and edit a dish in `ar` | ✅ | the same files |

## P2-T05 Modifier groups and options

| Line | State | Where |
|---|---|---|
| Groups (min, max) and options (extra price, default, availability, `adds_allergens`, separate "Confirm allergen impact") | ↔ | Options are saved with their group, not through their own routes (ADR-038); extra prices never below 0 (migration 0010) |
| Attach groups to dishes, in order | ✅ | `PUT …/items/{id}/modifier-groups` |
| A changed `adds_allergens` clears the option's confirmation and every attached dish's | ✅ | `test/modifier-groups.int.test.ts` |
| Accept: max ≥ 1, max ≥ min, at most one default when max = 1 | ✅ | `modifierGroupIssues` in `packages/shared/src/menu/rules.ts` and its tests |
| Test: unit and integration | ✅ | the same files; `e2e/console.options.spec.ts` |

## P2-T06 Ingredients

| Line | State | Where |
|---|---|---|
| Ordered list with names per language, `is_key`, `is_removable`; replacing it invalidates allergens | ✅ | `PUT …/items/{id}/ingredients`, `components/menu/dish-ingredients.tsx` |
| Test: the invalidation test (and an unchanged save that does not) | ✅ | `test/menu-items.int.test.ts`, `test/menu-allergens.int.test.ts` |

## P2-T07 Allergen workflow and matrix

| Line | State | Where |
|---|---|---|
| Dish panel: 14 rows, 4-state control, suggestion chips, owner note | ✅ | `components/allergens/dish-allergens.tsx`; suggestions are a stub until P6-T05, as planned |
| Confirm modal with the acknowledgement | ✅ | `confirm-allergens-dialog.tsx` |
| The invalidation rules | ↔ | Stricter than ALLERGEN_SAFETY §3.5: a fingerprint of everything confirmed; status and note edits invalidate too (ADR-039, ALLERGEN_SAFETY §3 "As built") |
| Matrix: filters, bulk set per column, per-row confirm, counters | ✅ | `allergen-matrix.tsx`, `GET …/allergens/matrix`, `POST …/allergens/bulk-set` |
| Every confirmation audited with before and after | ✅ | `test/menu-allergens.int.test.ts` |
| Suggestions: a stub that returns nothing until P6 | ✅ | `apps/api/src/menu/allergen-suggestions.ts` |
| Accept: Confirm impossible until all 14 are set | ✅ | `ALLERGENS_INCOMPLETE`, database checks on `status_set_at` |
| Accept: every invalidating change sets `allergens_need_review` | ✅ | `test/menu-allergens.int.test.ts`, `test/modifier-groups.int.test.ts` |
| Accept: the matrix works with keyboard and touch, in RTL | ✅ | `e2e/console.allergens.spec.ts` (keyboard moves, both languages); grid logic in `lib/allergens.test.ts` |
| Test: unit and integration per ALLERGEN_SAFETY §6; E2E confirm, edit ingredients, "Needs re-confirmation" | ✅ | the same files |

## P2-T08 Preview and publish

| Line | State | Where |
|---|---|---|
| Snapshot builder: confirmed statuses only, no suggestions, no hidden dishes, tokens D1…Dn and G1…Gn | ✅ | `packages/shared/src/menu/snapshot.ts` and its tests |
| `buildAiContext()` with a stub token count | ✅ | `packages/shared/src/menu/ai-context.ts` (no status words, tested) |
| Publish: validate, stats and diff, insert, pointer, Valkey, revalidate, `menu.published` | ↔ | In the request rather than a `menu.publish` job; an unchanged draft is refused, `NOTHING_TO_PUBLISH` (ADR-041) |
| Preview at `/preview/{token}` for one hour | ↔ | Kept in Valkey under a random token, no signing secret; open links can be listed and cancelled (ADR-041) |
| Console Publish button with stats and the ALLERGEN_SAFETY §3.9 warning | ✅ | `components/publish/*`, `e2e/console.publish.spec.ts` |
| Accept: the seed publishes v1; a price edit and publish make v2 | ✅ | `test/publish.int.test.ts`, `test/seed.int.test.ts` |
| Accept: the old version's URL | ↔ | Answers `410 GONE` with the current number instead of serving v1, so a corrected allergen fact is never served again (ADR-041, owner question 5) |
| Test: unit (builder rules, AI context without statuses); integration (publish flow) | ✅ | the same files |

## P2-T09 Live availability

| Line | State | Where |
|---|---|---|
| The 86 switch updates the database, retires the Valkey copy and emits `menu.availability_changed` | ✅ | `apps/api/src/availability/live-availability.ts`, ADR-042 |
| `GET /public/restaurants/{id}/availability` | ✅ | `apps/api/src/public/public-menu.controller.ts` |
| Options work the same way | ✅ | `PATCH …/modifier-options/{id}/availability` |
| Accept: the toggle shows on a diner page within 2 s | ⏭ | Needs the diner menu (P3) and the Socket.IO gateway (P4-T03); recorded in IMPLEMENTATION_PLAN and ADR-042 |
| Test: the socket event is received | ✅ | `test/availability.int.test.ts` reads it on the Socket.IO adapter's own channel (no test server without an approved install, ADR-042) |

## P2-T10 Tables, areas and QR printing

| Line | State | Where |
|---|---|---|
| Areas and tables; 12-character base58 tokens, retried on collision | ✅ | `packages/shared/src/tables.ts`, `apps/api/src/tables/*` |
| New code with the "Old printed codes will stop working" warning | ✅ | `components/tables/table-dialogs.tsx`, `e2e/console.tables.spec.ts` |
| `qr.svg` with error correction M and a quiet zone | ✅ | drawn with `uqr` rather than `qrcode` (ADR-043) |
| `qr.pdf`: A6 tent (logo, name, label, code, short URL, the two lines, "Powered by Radd") and A4 four-up | ✅ | `apps/api/src/tables/qr-pdf.ts`, ADR-043 (Arabic check passed) |
| Accept: printed codes scan from 40 cm | ⏭ | A check by hand on the owner's phone (OWNER_CHECKLIST §8, P2 step 4); print only test tents until the web address is final |
| Accept: the PDF embeds Readex Pro and shows Arabic correctly | ✅ | `test/tables.int.test.ts`; the check of ADR-043 |
| Test: token format and entropy; a valid PDF with N pages | ✅ | `packages/shared/src/tables.test.ts`, `test/tables.int.test.ts` |

## P2-T11 Team management

| Line | State | Where |
|---|---|---|
| Members, invite with a role, change role, remove | ✅ | `apps/api/src/organizations/members.*`, `components/team/*`, ADR-044 |
| Set a staff PIN | ✅ | `PUT|DELETE /members/{id}/pin` |
| Devices: list, register, revoke | ✅ | `components/team/device-dialogs.tsx`; the `/switch` page (P2-T11.b, P2-T11.c) |
| Accept: an invited staff member signs up from the link and lands in the staff view | ✅ | `e2e/console.team.spec.ts` (mail catcher link, sign-up, staff view; then a PIN switch on the same browser) |
| Test: E2E invite flow | ✅ | the same file |

## Demo checkpoint P2

| Line | State | Where |
|---|---|---|
| Complete settings, edit the menu on a phone, confirm 3 dishes, see the re-confirmation flip, print the QR PDF, publish v2 | ✅ | Each step has its browser test above; the owner's own run is OWNER_CHECKLIST §8 P2, and pictures of each page are in `docs/demo/phase-02/` |
