# Phase 4 acceptance audit

Every "Do", "Accept" and "Test" line of `docs/IMPLEMENTATION_PLAN.md` §PHASE 4 (P4-T01 to P4-T14),
the tasks added on the way (P4-T04.b and P4-T08.c on the owner's answers, P4-T09.c split from
P4-T09.b), the few lines of the approved plan that the implementation plan does not have, and the
demo checkpoint, checked on 2026-12-19 against the code on `phase/04-table-sessions` (after the
security review, `621f97f`). The detailed design is in `docs/plans/phase-04-plan.md` and ADR-059 to
ADR-068; each task's session log is in HANDOFF §12.

**Result:** 101 lines. 83 met; 15 met differently, each with a recorded decision (most from the
plan's own defaults: our own token instead of a JWT, our own small store instead of Zustand, a
re-read on every reconnect instead of connection-state recovery, the floor at `/floor`); 3 not
met or later with a reason. The audit first found one gap in Phase 4 itself: **staff could not
let a waiting person in** at a locked table (only turn them away). The owner asked for it the
same day and it was added to the Phase 4 branch (ADR-059, staff section), so that line is now
met. The other three: the offline banner does not yet say that ordering comes back on
reconnecting, the imports room waits for Phase 6, and the run with real phones is the owner's by
hand. Nothing else needed fixing.

States: ✅ met · ↔ met differently (decision recorded) · ⏭ not met or later (reason given).

## P4-T01 Device identity

| Line | State | Where |
|---|---|---|
| `POST /public/devices` and the signed `rm_dev` cookie (HMAC); `diner_devices` | ✅ | Built in Phase 3 (P3-T01.a, ADR-049); the Phase 4 plan counted it as done |
| `last_seen_at` throttled to once an hour | ✅ | P4-T02.a; `sessions-join.int.test.ts` "writes a device's last_seen_at at most once an hour" |
| Accept: the cookie persists a year; a tampered cookie is replaced | ✅ | ADR-049; `apps/api/test/public-resolve.int.test.ts` |
| Test: unit (sign/verify), integration | ✅ | Phase 3's device tests |

## P4-T02 Join flow

| Line | State | Where |
|---|---|---|
| `GET /public/tables/{qrToken}` session summary | ✅ | `session: { id, status, isLocked, participantCount, participants: [{ color, initial }] }`, no names, `no-store` (ADR-059) |
| `POST …/join`: one transaction, create-or-get through the unique partial index | ✅ | `sessions.service.ts`: the table row locked, `insert … on conflict do nothing` (E1) |
| Participant create, or the same device brought back | ✅ | E13; `sessions-join.int.test.ts` |
| Host and colour assignment | ✅ | The first active person; a colour from the 12 nobody at the table has |
| Locked-table pending flow | ✅ | `202 pending_approval`; the 120 s answer by the worker's `sessions.join_timeout` (`session-join-timeout.int.test.ts`) |
| JWT issue (`rm_pt` cookie and body) | ↔ | Our own HMAC token (`v1.<claims>.<mac>`, 12 h) in the `rm_pt` cookie and the body, valid only with the same phone's `rm_dev` (ADR-059; the plan's default, no new library) |
| Diner: join sheet (UX §6.4); the name kept in localStorage | ✅ | `table-join.tsx`, `table-ordering.tsx` (`radd.diner.name`), P4-T02.b |
| Host approval: a live prompt on the host's phone, 120 s auto-deny | ✅ | **Let in** / **Not now** under the host's pill; the worker turns the person away after 120 s |
| Staff can also approve | ✅ | **Added after this audit** (the owner, 2026-12-19): **Let {name} in** beside **Turn {name} away** in the table's detail, `POST …/sessions/{sid}/participants/{pid}/approve` (`session.lock`), ADR-059 staff section; `session-lifecycle.int.test.ts`, `console.group.spec.ts` scenario 5b. The audit had found it missing |
| Accept: E1 (concurrent join) | ✅ | `sessions-join.int.test.ts` "puts two phones scanning at once in one session"; browser: `console.group.spec.ts` scenario 2 |
| Accept: the same device rejoins as the same participant | ✅ | `sessions-join.int.test.ts` (E13) |
| Accept: locked tables require approval | ✅ | `sessions-join.int.test.ts`; `diner.join.spec.ts`; `console.group.spec.ts` scenario 5 |
| Accept: `browse_only` hides join | ✅ | No pill, `409 ORDERING_DISABLED` on the route; `dish-cta.test.ts` |
| Test: integration (E1, E2, locked flow); E2E join from two contexts | ✅ | `sessions-join.int.test.ts`, `session-lifecycle.int.test.ts` (E2); `e2e/diner.join.spec.ts` (en, ar) |

## P4-T03 Realtime gateway

| Line | State | Where |
|---|---|---|
| Socket.IO with the Valkey adapter | ✅ | `RealtimeGateway`, Redis adapter (ADR-053, ADR-060) |
| Connection-state recovery (2 min) | ↔ | Not available with the classic Redis adapter: every client re-reads `GET …/state` on every connect and on a version gap (ADR-060, the plan's technical default) |
| `/diner` auth by token → `session:{sid}` and `restaurant:{rid}:public` | ↔ | Our participant token with the device cookie, not a JWT; also `participant:{pid}` for a table of phones on their own (ADR-060, ADR-067) |
| `/staff` auth (cookie and membership) → staff, kitchen rooms | ✅ | ADR-060; a PIN tablet only with its device cookie, through the console's `/socket.io` relay |
| `/staff` → `org:{oid}:imports` | ⏭ | No imports exist yet; the room comes with menu import (Phase 6) |
| Presence via heartbeat | ✅ | `presence.ping` every 25 s, online for 60 s, `presence:session:{sid}` in Valkey |
| Typed event map in `packages/api-client` | ✅ | `events.ts` (`DinerServerEvents`, `StaffServerEvents`) |
| `useSessionSocket()` with reconnection, gap detection and refetch | ✅ | `@radd/api-client` `live.ts` (`SessionFeed`, `openSessionChannel`), the diner's hook loads it with `import()` |
| Accept: events reach other clients in < 1 s locally | ✅ | `realtime-sessions.int.test.ts` "joins its own session room and hears the table, within a second" |
| Accept: killing and restoring the network triggers a resync | ✅ | `realtime-sessions.int.test.ts` (re-read after a lost connection); browser: `console.group.spec.ts` scenario 7 |
| Test: integration with socket.io-client; gap detection | ✅ | `realtime-sessions.int.test.ts`; `live.test.ts` (21) |

## P4-T04 Session state and client store

| Line | State | Where |
|---|---|---|
| `GET /public/sessions/{sid}/state` (API §6) | ✅ | Read at one version under `FOR SHARE`; API §6 updated in this docs pass to the schema as built |
| Diner store: Zustand + TanStack Query, optimistic own drafts reconciled by version | ↔ | A small `SessionStore` with `useSyncExternalStore` instead (the 180 KB ceiling; plan question 5, ADR-061); own changes laid over and settled by version |
| Event reducers per event type (GO §9) | ✅ | `packages/shared/src/session-state.ts` |
| Accept: consistent across 3 clients after 50 random operations | ↔ | The 50-change fuzz runs as an integration test with three real socket clients and stores (`realtime-sessions.int.test.ts`); a seeded three-browser fuzz (nine changes) is in `diner.table.spec.ts` (ADR-061) |
| Test: unit (reducers); E2E fuzz | ↔ | `session-state.test.ts` (18, one a property test over 200 random runs); the fuzz as above |
| Added: P4-T04.b ordering and group ordering off for a new restaurant (the owner, 2026-12-18) | ✅ | Migration `0017`, ADR-066; `sessions-join.int.test.ts` |

## P4-T05 Draft items

| Line | State | Where |
|---|---|---|
| Add, edit, remove and move, full validation (GO §5.1), price snapshots, idempotency, version bump, outbox | ✅ | `session-items.service.ts`, ADR-062; names, station and left-out ingredients kept on the line (migration `0018`) |
| Shared validation module used by API and diner | ✅ | `packages/shared/src/ordering/order-line.ts` (`validateOrderLine`); the phone runs it before asking (P4-T05.b) |
| Accept: every error has a code (`ITEM_UNAVAILABLE`, `OPTION_RULES`, `SCHEDULE_CLOSED`, `QTY_RANGE`, `NOTE_TOO_LONG`, `ORDERING_DISABLED`, `SESSION_NOT_OPEN`) | ✅ | `order-line.test.ts` (every code in the catalogue) |
| Test: unit validation matrix; integration for each error | ✅ | `order-line.test.ts` (31), `session-items.int.test.ts` (7); browser `diner.draft.spec.ts` |

## P4-T06 Shared items

| Line | State | Where |
|---|---|---|
| `PUT …/items/{id}/shares` (GO §5.2) | ✅ | ADR-062 (P4-T06); stored reduced and sorted |
| "Share with…" sheet (multi-select, equal or custom weights); shared badges with fractions | ✅ | `share-sheet`, "Shared · your part ⅓", "Shared with you" |
| Accept: the owner must be included; weights 1–20; ½, ⅓, ¼ or n/d | ✅ | `shares.test.ts` (31, a property test for fractions) |
| Test: integration + E2E (hummus shared by 3) | ✅ | `session-item-shares.int.test.ts` (6); `diner.share.spec.ts` (en, ar) |

## P4-T07 Table bar and Table sheet

| Line | State | Where |
|---|---|---|
| UX §6.5 and GO §11: Mine / Table tabs (Bill in P5), the ready toggle, status chips | ✅ | `table-bar.tsx`, `table-sheet` (ADR-061); six chips in `@radd/ui` `StatusChip` |
| Accept: RTL correct | ✅ | Reference pictures of both tabs in ar (`e2e/diner.table.spec.ts-snapshots/`) |
| Accept: the screen reader announces status changes (live region) | ✅ | One live region (`announcements`, `table-sheet.test.ts`) |
| Test: E2E visual + a11y | ✅ | `diner.table.spec.ts` with axe, two and three phones, en and ar |

## P4-T08 Rounds (sending)

| Line | State | Where |
|---|---|---|
| `POST …/rounds` with `mine` and `all_ready` (host only), the send confirmation sheet | ✅ | ADR-063; `send-sheet.tsx` (P4-T08.b) |
| Price change → `409 PRICE_CHANGED` with a diff → re-confirm | ✅ | The line is re-priced and saved first; `confirmPriceChanges: true` sends (E6) |
| Availability re-check | ✅ | Every line through `validateOrderLine` again; one failing line blocks the send and is named (E5) |
| Round numbering in a transaction (`SELECT … FOR UPDATE`) | ✅ | Three concurrent sends numbered 1 to 3 (`session-rounds.int.test.ts`) |
| Status per ordering mode; outbox to session, staff and (direct) kitchen rooms | ✅ | `sentStatus`; `round.submitted` |
| Rate limit 1 send per 10 s | ✅ | Counted only when a round is made (ADR-063) |
| Accept: E5, E6, E11, E12 | ✅ | `session-rounds.int.test.ts` (E5, E6, E11), `session-items.int.test.ts` (E12); browser: `diner.table.spec.ts` "sending" (E6), `console.group.spec.ts` scenarios 3 (E5) and 8 (E11, E12) |
| Accept: another participant's not-ready drafts are never sent | ✅ | `roundOwners`; `session-rounds.int.test.ts` |
| Test: integration + E2E | ✅ | As above |
| Added: P4-T08.c group ordering off, each phone on its own (the owner, 2026-12-18) | ✅ | Migration `0020`, ADR-067; `session-rounds.int.test.ts` (+4), `diner.table.spec.ts` |

## P4-T09 Staff live floor

| Line | State | Where |
|---|---|---|
| Console `/live` (UX §7) | ↔ | At `/floor` in the staff shell (ADR-064) |
| Table tiles with state and timers | ✅ | Tiles by area: call, order waiting, bill asked, seated, free; minutes; "Long-open table" after 4 h |
| Pending rounds panel: accept / partial reject with reason / edit quantity / remove line | ✅ | **Accept all**, **Review**, a line's quantity and remove (never the round's last line); `floor.int.test.ts` (9) |
| Waiter calls panel | ✅ | Built in P4-T11 |
| Sound and vibration toggle (Web Audio beep; Notification API optional) | ↔ | Two Web Audio tones, on by default, switched per tablet; no vibration or browser notifications (plan default, ADR-064) |
| Table detail: participants, add an item for someone, a guest, move / share / void, transfer table | ✅ | `/floor/sessions/{sid}`, P4-T09.b (ADR-064); one card per person; staff adds are accepted at once in a round of their own (no "hold") |
| Accept: a new round appears with sound in < 1 s | ↔ | Tested in a browser with a 2 s bound (CI runners are slower; the time is recorded), `console.floor.spec.ts` |
| Accept: a partial reject shows the reason on the diner's phone | ✅ | `console.floor.spec.ts`; `console.group.spec.ts` scenario 1 |
| Accept: every action is audited | ✅ | `order_round.decide`, `session_item.*`, `session_participant.add_guest`, `session.transfer`; checked in the integration tests |
| Test: integration (decide round), E2E (staff tablet + 2 diners) | ✅ | `floor.int.test.ts`, `table-detail.int.test.ts`; `console.floor.spec.ts`, `console.floor-table.spec.ts` (tablet-console, en and ar) |
| Added: P4-T09.c the warning when an 86 leaves a required choice unmet | ✅ | ADR-052 (P4-T09.c section): the group drawer and the publish dialog; `console.options.spec.ts` |

## P4-T10 Kitchen display

| Line | State | Where |
|---|---|---|
| `/kitchen`: dark, round cards (table, time since accepted, items with options and notes, the person's name), station filter | ✅ | ADR-064 (P4-T10); station kept per tablet; no prices on the board |
| Tap cycles preparing → ready; "Bump round" for the rest; ready items notified to staff | ✅ | New → preparing → ready with Undo; **Bump order**; the floor's **Ready to serve** list rings |
| Staff mark served | ✅ | From the floor (`…/served`) |
| Accept: works on a 10" landscape tablet; timers at 8 and 15 minutes | ✅ | Built for 1280 × 800 (`kitchen-tablet` projects); `kitchen.test.ts` |
| Test: E2E status cycle visible on the diner phone | ✅ | `console.kitchen.spec.ts` (en, ar); `console.group.spec.ts` scenario 1 |

## P4-T11 Waiter calls

| Line | State | Where |
|---|---|---|
| Diner buttons in the Table sheet header and the menu overflow (waiter, water, bill, allergy help) | ↔ | **Call staff** in the menu header (there is no overflow menu), the Table sheet and the dish sheet's allergen footer (ADR-065) |
| `POST` endpoints with rate limits | ✅ | Per person and, without joining, per device; one per kind a minute |
| Staff acknowledge and resolve; the diner sees "On the way" | ✅ | **On my way** and **Done** on the floor |
| Accept: rate limit enforced | ✅ | `waiter-calls.int.test.ts` |
| Accept: visible to staff in < 1 s | ↔ | Browser bound 2 s on CI, as the floor's (ADR-065); the event itself is the same path as the < 1 s integration test |
| Test: integration | ✅ | `waiter-calls.int.test.ts` (7) |

## P4-T12 Session lifecycle and housekeeping

| Line | State | Where |
|---|---|---|
| `sessions.housekeeping`: abandon idle empty sessions after 90 min | ✅ | Every 5 min, migration `0021` (`worker_idle_table_sessions`), `sessions-housekeeping.int.test.ts` |
| Flag sessions open longer than 4 h | ↔ | The floor works it out from `openedAt`; the job writes nothing (ADR-065) |
| Leave and remove participant (GO §3.4) | ✅ | The phone's **Leave the table**, the host's and staff's remove |
| Host transfer | ✅ | `nextHost`: the earliest-joined active person with a phone (E2) |
| Closed-session handling (410, thank-you screen, feedback) | ↔ | All three; the rating keeps the number only, no comment (ADR-065) |
| Accept: E2, E3, E13, E15 | ✅ | `session-lifecycle.int.test.ts` |
| Test: integration with fake timers | ↔ | The housekeeper runs with a chosen `now` (`SessionsHousekeeper.run(now)`) instead of fake timers |

## P4-T13 Staff-entry mode

| Line | State | Where |
|---|---|---|
| Diners join and see the tab, add-to-order hidden; staff add per participant from the detail | ✅ | ADR-065 (P4-T13): "I'm ready" refused too; the floor's tile and the detail say staff take the order |
| Accept: the mode switch affects new sessions only | ✅ | `ordering_mode_snapshot`; `table-detail.int.test.ts` "keeps the mode a session opened in…" |
| Test: integration | ✅ | As above; browser `console.staff-entry.spec.ts` (en, ar) |

## P4-T14 Group ordering E2E suite

| Line | State | Where |
|---|---|---|
| TESTING §4 scenarios 1–5, 7, 8 and 10 | ✅ | `console.group.spec.ts` (1, 2, 3, 5, 7, 8), `diner.table.spec.ts` (4), `console.floor-table.spec.ts` (10); 6 and 9 need the bill (Phase 5) (ADR-068) |
| Accept: all green in CI, a smoke subset tagged | ✅ | `@group` on all, `@smoke` on 1, 2, 3, 8, 4, 10; the rest in CI's `e2e-group` job |

## Lines of the approved plan not in the implementation plan

| Line | State | Where |
|---|---|---|
| Offline: ordering off with "Ordering will be back when you reconnect" (UX §6.8, plan ADR-061) | ⏭ | Nothing is queued offline and a send says "Your phone seems offline…", but the offline banner still has Phase 3's words. A small change for the next diner task (HANDOFF §3) |
| Table codes masked in logs (security review P3, L8) | ✅ | `/public/tables/[redacted]`, `/t/[redacted]` (ADR-059) |
| Staff screens use only the shared components and tokens (for the design overhaul) | ✅ | `packages/ui` tokens; the kitchen uses the console's dark set |
| `require_staff_approval` unused | ✅ | Hidden in the console (ADR-047); the ordering mode decides |

## Demo checkpoint P4

| Line | State | Where |
|---|---|---|
| Four phones at Table 5 join; two share hummus; each sends | ↔ | Run in CI with three phones on a restaurant of the test's own (`console.group.spec.ts` scenario 1: a hummus shared by three, two sends), whose pictures are the demo screens; four phones at Beit Tayta's table 5 are the owner's script (`OWNER_CHECKLIST.md` §8) |
| A staff tablet approves one round and rejects one line with a reason | ✅ | Scenario 1; `console.floor.spec.ts` |
| The kitchen tablet bumps items | ✅ | Scenario 1; `console.kitchen.spec.ts` |
| All phones show live statuses | ✅ | Scenario 1 compares every phone's Table tab at each step |
| The owner's run with real phones | ⏭ | By hand (`OWNER_CHECKLIST.md` §8) |
| Security review of Phase 4 | ✅ | `docs/SECURITY_REVIEW_P4.md`: no High or Medium; L1 fixed; L2 to L4 in HANDOFF §10 |
