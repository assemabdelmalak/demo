# Phase 4 — Table sessions and group ordering: plan

**Approved by the owner on 2026-12-18** (written 2026-12-17; all six defaults kept; merged as
[PR #9](https://github.com/assemabdelmalak/demo/pull/9)). Work follows the task order below, one
sub-task per session, on `phase/04-table-sessions`.

## Context

Phase 3 is merged into `master` ([PR #6](https://github.com/assemabdelmalak/demo/pull/6), owner
sign-off 2026-12-17). At the merge the owner said the whole UI, theme, fonts and design need an
overhaul; on the same evening the owner asked for this Phase 4 plan. When the overhaul happens is
open question 1 below. The first build session creates `phase/04-table-sessions` from
`origin/master`; Phase 4's one PR goes from it to `master`.

Phase 4 (IMPLEMENTATION_PLAN §PHASE 4, P4‑T01…T14; spec: GROUP_ORDERING, "GO") turns the menu
into a table that orders together:
- a diner at a table taps **Join table**, types a name, and is in the table's live session; the
  same phone always comes back as the same person; the first person is the host; a locked table
  needs the host's or staff's yes;
- each person adds dishes to **their own** list, with options, quantity, "no onions" and a note,
  and can share a dish with others at the table (hummus for three, ⅓ each);
- the **table bar** and **Table sheet** (Mine | Table) show everyone's items and live statuses;
  "I'm ready", "Send my order", and for the host "Send everyone's ready orders";
- the restaurant decides: in the default mode every round waits for staff on the **live floor**,
  who accept it, or reject a line with a reason the diner sees;
- the **kitchen display** shows accepted rounds by station; items go preparing → ready, staff
  mark them served, and every phone follows within a second;
- **waiter calls** (call waiter, water, the bill, allergy help) from the menu and the Table
  sheet, with "On the way" on the phone;
- the session's life: leaving, removing someone, the host moving on, idle tables tidied up, and a
  thank-you screen when the table is closed;
- **staff-entry mode**: the waiter takes the order on a tablet, diners still see their own tab.

What Phase 4 does **not** do: the bill, per-person totals with service and tax, payments and
receipts (Phase 5), the assistant (Phase 7). The table bar shows each person's running total of
their dishes before service and tax, labelled so.

**Demo checkpoint P4** (IMPLEMENTATION_PLAN): four phones at Beit Tayta's Table 5 join; two share
hummus; each sends; a staff tablet accepts one round and rejects one line with a reason; the
kitchen tablet bumps items; every phone shows the live statuses.

**Carried in** (HANDOFF §10 and §11, Phase 2 and 3 decisions):
- **P4‑T01 is already built.** The device cookie `rm_dev` and `diner_devices` came with P3‑T01.a
  (ADR-049). Left over: `last_seen_at` is written on every `POST /devices`, not at most once an
  hour; P4‑T02.a fixes that and adds the device check that session routes need.
- **The bottom button of the dish sheet** (`dishCta`, ADR-052, 144 cases tested) always gets "no
  table" in Phase 3. P4 passes the diner's real seat and join state, or a seated diner would see
  "Join table to order".
- **`validateOptionSelection` and the "required choice sold out" rule** (ADR-052) were written for
  P4's add and send checks; the order validator reuses them rather than copying them.
- **The console warning for a required choice that can no longer be met** (an 86 that leaves a
  required group with too few options; P2‑T09 list, ADR-052): comes with ordering, on the 86
  switch and in the publish dialog (P4‑T09.b).
- **Order lines must keep names as they were.** Deleting a kitchen station (ADR-038) and removing
  an ingredient (P2‑T06) are hard deletes, so a ticket keeps the station's ID and name and a line
  keeps the removed ingredients' names (P4‑T05.a).
- **The table row lock** (P2‑T10.a): the join takes `select … for update` on `dining_tables`
  before it opens a session, so a table deleted or switched off at that moment cannot get one.
- **The realtime gateway** (P2‑T09, ADR-028, ADR-053): uses `@socket.io/redis-adapter` with the
  emitter's defaults (key `socket.io`, MessagePack); connection-state recovery stays off (the
  classic adapter does not support it), so phones re-read the state on reconnect; P4‑T03 adds a
  test through the real gateway, not only the adapter's channel.
- **The `/staff` socket handshake checks `Origin`** (ADR-045), and **a tablet's browser calls
  go through the console** (P2‑T11.c): the device cookie is only on the console's host, so the
  live floor, the kitchen display and the `/staff` socket of a PIN session are relayed through the
  console, or the API ignores the PIN session.
- **`require_staff_approval`** is hidden in the console and keeps its stored value (ADR-047);
  Phase 4 decides it adds nothing to the ordering mode (ADR-065).
- **Security review of Phase 3, L8:** table codes appear unmasked in request logs; P4‑T02.a masks
  them, now that a code lets a phone join a table's order.
- **Analytics events of this phase** (`add_to_cart`, `send_round`, `waiter_call`) are accepted by
  the schema since P3‑T07.a (ADR-056) and are sent from P4.
- **The menu's first JavaScript** stays under the 180 KB ceiling (ADR-057): everything for
  ordering loads after the menu is interactive, and only at a table.
- **Every diner spec is tagged `@smoke`**; any local browser test or Lighthouse run starts the API
  with `DINER_NEW_DEVICES_PER_MINUTE=10000` (HANDOFF §3 notes).
- **Background, still open:** the product name and web address (needed before real table tents);
  `CLIENT_IP_HEADER` on the diner, the console and the API at deploy; the API image is 243 MB of
  250, so Phase 4 adds no API dependency unless its size is checked first.

## How this plan was checked

- Specs read: CLAUDE, HANDOFF (§2–4, §10, §11), IMPLEMENTATION_PLAN P4 (and P5‑T01–T02 for the
  boundary), GROUP_ORDERING (all), API §3, §6–8, UX §6.4–6.8 and §7, TESTING §4 (group ordering),
  ACCEPTANCE_P3 (the "later" lines), PROGRESS "Needs owner" and "Carried into later phases", the
  Phase 3 plan.
- The code on `master` (`27aff9f`) and the open docs PR #7: the session tables exist since P1‑T02
  (`table_sessions` with its one-live-session index and `version`, `session_participants` with
  one row per device, `order_rounds`, `session_items` with `client_mutation_id`,
  `session_item_shares`, `waiter_calls`); `PARTICIPANT_TOKEN_SECRET` is in the env schema but
  nothing uses it; the API has `socket.io` 4.8.4 and `@socket.io/redis-adapter` 8.3.0 with only
  the public `/diner` handshake; the console's `/floor`, `/bills` and `/kitchen` are placeholders;
  the console already has TanStack Query, the diner does not.
- Not done: network checks from the agent's container. A task that wants a dependency checks its
  version and size first and asks the owner (open question 5).

## What exists and gets reused

| Need | Reuse |
|---|---|
| Tables and sessions | the P1 schema in `packages/db/src/schema/sessions.ts` and `tables.ts`, RLS and the tenant helpers; the enums for session, participant, item, round and call states; the seed's `--with-session` tables 5 and 9 |
| Table and restaurant lookup | `GET /v1/public/tables/{qrToken}` (ADR-049), the device cookie and its throttler key |
| Option and availability rules | `validateOptionSelection`, the sold-out rule and `dishCta` (ADR-052); the availability answer and its events (ADR-042, ADR-053) |
| Money | `formatPrice`, `toSecondary`, `Price` (ADR-051); money in integers only |
| Realtime | the outbox and Redis emitter (ADR-028), the Socket.IO server and the public `/diner` namespace (ADR-053), `REALTIME_EVENT_PAYLOADS` and the typed events in `packages/api-client` |
| Staff on tablets | PIN switch and the console relay for a tablet's calls (ADR-026, P2‑T11.c); roles and `packages/shared/permissions.ts` |
| Idempotency | the API's `Idempotency-Key` handling (`apps/api/src/idempotency`) |
| Diner UI | the dish sheet, `Sheet`, `Tabs`, `Chip`, `Price`, the theme tokens, next-intl messages, the analytics `track()` |
| Tests | Playwright `mobile-en` / `mobile-ar`, the axe fixture, `createTestDatabase`, `startPostgres` / `startValkey`, the socket test client |

**Not there yet:** any session route, the participant token, the `/diner` participant handshake
and the `/staff` namespace, session events with `sessionVersion`, the diner's session store, the
order validator, rounds, the live floor, table detail, kitchen display, waiter calls, the
`sessions.housekeeping` job.

## Design decisions (each becomes an ADR in `docs/DECISIONS.md`)

Chosen by the project rule: safer for diners, then simpler to operate, then easier to change. The
next ADR number is 059. Each ADR is written by the task that builds it.

1. **ADR-059 Joining a table.**
   - `GET /v1/public/tables/{qrToken}` gains `session: { id, status, isLocked, participantCount,
     participants: [{ color, initial }] } | null` (no names before joining) and stays `no-store`
     for that part; the restaurant part keeps its 15 s cache.
   - `POST /v1/public/tables/{qrToken}/join` in one transaction: lock the table row
     (`select … for update`), get or create the live session through the one-live-session index
     (`insert … on conflict`, E1), then create the participant, or bring back this device's one
     (same name unless edited); the first active participant is host; a colour from GO's 12 that
     no one at the table has; a locked table gives `202` with `status: 'pending_approval'`;
     `browse_only` gives `409 ORDERING_DISABLED`; at most 20 active people (`409 SESSION_FULL`);
     5 joins / device / minute. The session snapshots the ordering mode and the exchange rate.
   - **The participant token:** an HMAC-signed token (`PARTICIPANT_TOKEN_SECRET`, no new library)
     naming session, participant and device, sent as the `rm_pt` cookie (HttpOnly, Secure,
     SameSite=Lax, ends with the session) and in the answer for the socket handshake. Every
     session route checks it **and** that the `rm_dev` cookie is the same device, so a copied
     token is no use on another phone. A closed session's token answers `410 SESSION_CLOSED`.
   - **Pending joiners:** the host and staff see an approve or deny prompt; with no answer the
     worker denies it after 120 s (a delayed job), and the phone shows "Ask your table to let
     you in".
   - The display name (1–24 characters, emoji allowed) is kept on the phone (`localStorage`) and
     in the participant row only; `diner_devices.last_display_name` stays empty (open question 4).
   - Table codes are masked in request logs, like preview tokens (security review P3, L8).
2. **ADR-060 The live session channel.**
   - `/diner` accepts a second handshake, `{ token }` (the participant token) with the device
     cookie, which joins `session:{sid}` and `restaurant:{rid}:public`; the public handshake of
     ADR-053 stays as it is for diners who only browse.
   - `/staff` (cookie session or a tablet's PIN session, a membership of the restaurant, an
     allowed `Origin`) joins `restaurant:{rid}:staff` and, for kitchen roles,
     `restaurant:{rid}:kitchen`. **A tablet connects through the console's host** (the console
     relays the Socket.IO path as it relays REST, P2‑T11.c), so its device cookie is seen.
   - Every session event carries `sessionVersion`, which each change of the session bumps by one
     in the same transaction as its outbox row. A phone applies `localVersion + 1`, ignores older,
     and re-reads `GET /sessions/{sid}/state` on a gap or a reconnect (GO §9). Presence is a
     25-second `presence.ping`; a participant is "online" for 60 s after one, kept in Valkey.
   - Events reach other clients in under 1 s locally; one integration test goes through the real
     gateway, not only the adapter's channel.
3. **ADR-061 The diner's session store.**
   - A small store of our own (`useSyncExternalStore` and pure reducers per GO §9 event) instead
     of Zustand and TanStack Query (IMPLEMENTATION_PLAN's text), because the diner has neither
     and the menu's first JavaScript is at 173 KB of a 180 KB ceiling (ADR-057).
   - Everything for ordering (store, socket hook, table bar, sheets) is loaded with `import()`
     only on a table page, after the menu is interactive; the `/r/{slug}` menu and the first paint
     of `/t/{token}` do not grow. Optimistic updates for the diner's own drafts, reconciled by
     version.
   - Offline (ADR-055): ordering is off with the banner "Ordering will be back when you
     reconnect" (UX §6.8); nothing is queued offline.
4. **ADR-062 Order lines.**
   - One validator, `packages/shared/src/ordering/` (`validateOrderLine`), used by the API on add
     and on send and by the phone before it asks: visible and available now (live availability,
     schedules in the restaurant's timezone), options by `validateOptionSelection`, removed
     ingredients belong to the dish, quantity 1–20, note ≤ 140, session `open`, mode allows it.
     Error codes: `ITEM_UNAVAILABLE`, `OPTION_RULES`, `SCHEDULE_CLOSED`, `QTY_RANGE`,
     `NOTE_TOO_LONG`, `ORDERING_DISABLED`, `SESSION_NOT_OPEN`.
   - Prices are copied into the line when it is added (unit, options, line total, integers) from
     the current published version, never from the phone.
   - **Lines keep names as they were** (migration `0016`): the dish name, each option's and
     removed ingredient's name in every language, and the kitchen station's ID and name, so a
     deleted station or ingredient never breaks an open ticket (ADR-038 risk).
   - Every write takes an `Idempotency-Key` (E11, E12) and bumps the session version.
   - Sharing (GO §5.2): the owner is always in; integer weights 1–20; fractions shown as ½, ⅓,
     ¼ or n/d; only the owner while draft, or staff; a sharer cannot leave a share alone.
5. **ADR-063 Rounds and the staff decision.**
   - `POST /sessions/{sid}/rounds` with `mine` or `all_ready` (host or staff only): numbered under
     `select … for update` on the session row; every line validated again; a changed price gives
     `409 PRICE_CHANGED` with the differences and needs `confirmPriceChanges` (E6); an 86'd line
     blocks the send (E5); a participant who is not ready is never sent by someone else; 1 send
     per participant per 10 s; empty sends refused.
   - By the session's mode: `diner_with_approval` → `pending_approval` and the staff room;
     `diner_direct` → `accepted` and the kitchen room too; `staff_entry` → staff only.
   - Staff accept all, accept some (`partially_accepted`, each rejected line with its reason
     shown on the diner's line), or reject all; they can change a pending line's quantity or
     remove it. An 86 flags pending rounds that contain the dish, with the reason filled in.
     Every decision is audited.
6. **ADR-064 Staff screens: live floor, table detail, kitchen display.**
   - `/floor` (UX §7): table tiles by state with timers and badges (pending rounds, calls, long
     open); a side panel of pending rounds and calls; a sound for a new round or call (Web Audio,
     on by default with a switch kept per tablet); browser notifications are left out. Works in
     portrait on a phone and on a tablet.
   - Table detail: one column per participant with items and statuses; add an item for anyone
     (menu picker using the same validator), a guest without a phone ("added by staff"), move,
     share and void (GO §6 permissions, reasons, audit), transfer to a free table.
   - `/kitchen`: dark, large type, cards by round (table, time since accepted, items with
     options, removed ingredients and notes, the person's name small), a station filter; tap an
     item to move preparing → ready, "Bump round" for the rest; timers turn amber at 8 and red at
     15 minutes; ready items alert the floor; staff mark served. Built for a 10" landscape tablet.
   - All three use the console's existing TanStack Query and the `/staff` socket, with a
     re-read on every reconnect.
7. **ADR-065 Waiter calls and the session's life.**
   - Calls: call waiter, water, the bill, allergy help, from the menu header and the Table sheet;
     without joining, a call joins the phone silently as "Guest" (GO §4); 1 per type per person
     per 60 s; staff acknowledge ("On the way" on the phone) and resolve. In Phase 4 "the bill"
     only alerts staff (open question 3).
   - The dish sheet's allergen footer gains **Call staff** with the allergy-help call, as Phase 3
     promised (ADR-052).
   - `sessions.housekeeping` (worker, every 5 min): sessions idle 90 minutes with nothing sent
     are `abandoned`; sessions open over 4 hours are flagged on the floor. Leave and remove
     follow GO §3.4; the host moves to the earliest-joined active person (E2).
   - **Closing before bills exist** (open question 2): staff close a table from table detail;
     phones get `session.closed` and a thank-you screen with a 1–5 rating; old tabs get
     `410 SESSION_CLOSED` (E15). Phase 5 adds "every person's balance is 0" to that button.
   - `require_staff_approval` adds nothing: the ordering mode already says whether staff
     approve. The column stays unused; a later migration can drop it.
   - **Staff-entry mode:** diners can join and see their items, the add buttons are hidden, and
     staff add items per person from table detail. A mode change applies to new sessions only.

## Tasks, in order

One sub-task per session: **20 sessions** (18 build tasks, then the security review and the docs
pass). P4‑T01 is already done. P4‑T03 and P4‑T04 come before the join screens because the host's
approve prompt and the table bar need the live channel and the store. New migrations start at
`0016`. Every diner screen is checked in en and ar at 360 px, keyboard only, with axe; every staff
screen in en and ar at phone and tablet width.

**Session order:** P4‑T02.a → P4‑T03.a → P4‑T03.b → P4‑T04 → P4‑T02.b → P4‑T05.a → P4‑T05.b →
P4‑T06 → P4‑T07 → P4‑T08.a → P4‑T08.b → P4‑T09.a → P4‑T09.b → P4‑T10 → P4‑T11 → P4‑T12 →
P4‑T13 → P4‑T14 → security review of Phase 4 → docs pass, acceptance audit and Phase 4 PR
(Demo checkpoint P4).

### P4‑T01 Device identity (done in Phase 3)

Built in P3‑T01.a (ADR-049): `POST /v1/public/devices`, the signed `rm_dev` cookie (one year, a
tampered cookie replaced), `diner_devices`. The hourly `last_seen_at` limit goes to P4‑T02.a.

### P4‑T02 Join flow (split .a API · .b diner)

- **.a API.** First: create `phase/04-table-sessions` from `origin/master` and push it.
  - The participant token and its guard (ADR-059); `last_seen_at` written at most once an hour;
    the session summary on the table route; `POST …/join` with the table lock, E1, the same
    device coming back, host, colour, locked and pending, `browse_only`, the 20-person cap;
    `PATCH …/participants/me`; approve and deny; lock and unlock; the 120 s auto-deny job; table
    codes masked in logs; rate limits; `pnpm openapi`, the authz matrix, `route-policy.test.ts`.
  - Tests: integration (E1 with two parallel joins, E13 a closed session gives a new one, the same
    device rejoins, locked → pending → approved and → denied after 120 s with fake timers, a
    token from another device refused, `browse_only` refused, the cap, the limits).
- **.b Diner** (after P4‑T04). The table pill on `/t/{token}` ("Table 5 · 3 people" with their
  colours); the join sheet (UX §6.4, name kept on the phone, emoji optional); the pending screen;
  the host's approve prompt; `dishCta` fed with the real seat and join state; ordering code loaded
  only at a table (ADR-061).
  - Tests: unit (the CTA with real states); E2E (join from two browser contexts in en and ar; a
    locked table and the host's approval); first JavaScript still under 180 KB.

### P4‑T03 Realtime gateway (split .a server · .b clients)

- **.a Server.** The `/diner` participant handshake; the `/staff` namespace with `Origin`,
  session and membership checks; the console relaying the Socket.IO path for tablets;
  `sessionVersion` on session events; presence; the typed event map for session, staff and
  kitchen rooms in `packages/api-client`.
  - Tests: integration through the real gateway (a participant joins only its session's room;
    another session's events never arrive; a staff member of another restaurant is refused; a
    tablet's PIN session works through the console; events in under 1 s).
- **.b Clients.** `useSessionSocket()` for the diner (reconnect, gap detection, re-read) and
  `useStaffSocket()` for the console, both re-reading on reconnect.
  - Tests: unit (gap detection); integration (drop the connection, change things, reconnect:
    the state matches).

### P4‑T04 Session state and the diner's store

- `GET /sessions/{sid}/state` (API §6); the store and the reducers of ADR-061; optimistic own
  drafts reconciled by version.
- Tests: unit (every reducer, gaps, old events ignored); E2E fuzz (3 browser contexts, 50 random
  operations, the same state everywhere).

### P4‑T05 Draft items (split .a API · .b diner)

- **.a API.** `packages/shared/src/ordering/` (ADR-062) reusing ADR-052's rules; migration `0016`
  (names kept on lines, the station on lines); add, edit, remove and move with idempotency,
  version bump and outbox events.
  - Tests: unit (the validation matrix, every code); integration (each error, E12 a duplicate add
    is one item, a deleted station or ingredient leaves the line readable).
- **.b Diner.** The dish sheet's quantity, "no …" ingredients, note and **Add to my order**; edit
  and remove own drafts; the "No longer available" flag on a draft after an 86; `add_to_cart`.
  - Tests: E2E (add Fattoush with its choice, edit it, remove it) in en and ar.

### P4‑T06 Shared items

- `PUT …/items/{id}/shares` (ADR-062); the "Share with…" sheet (people, equal or custom portions);
  shared badges with fractions.
- Tests: unit (fraction text); integration (owner always in, weights 1–20, only while draft);
  E2E (hummus shared by 3).

### P4‑T07 Table bar and Table sheet

- UX §6.5 and GO §11: the bar (avatars, table, my item count, my running total before service and
  tax), the sheet with **Mine** and **Table** (Bill comes in Phase 5), the ready toggle, the six
  status chips, a live region announcing status changes.
- Tests: E2E (RTL correct, statuses announced), axe, visual snapshots in en and ar.

### P4‑T08 Rounds (split .a API · .b diner)

- **.a API.** `POST …/rounds` per ADR-063 (modes, price check, availability check, numbering
  under the row lock, by ordering mode, rooms, rate limit, idempotency).
  - Tests: integration (E5, E6, E11, E12; not-ready drafts never sent; the three modes).
- **.b Diner.** The send confirmation sheet (items, options, notes, total in both currencies,
  warnings to resolve first), "Send my order" and the host's "Send everyone's ready orders",
  the price-change re-confirm, the rejected line's reason; `send_round`.
  - Tests: E2E (send, a price change re-confirmed, a rejected line shows its reason).

### P4‑T09 Staff live floor (split .a floor and decisions · .b table detail)

- **.a** `/floor`: tiles, pending rounds (accept, accept some with a reason per line, reject,
  change a quantity, remove a line), calls panel placeholder for T11, the sound switch; the
  decide-round API with audit; 86 flags on pending rounds.
  - Tests: integration (each decision, audit rows, the 86 flag); E2E (a staff tablet and two
    diners: a new round appears with sound in under 1 s; a partial reject reaches the phone).
- **.b** Table detail: participants' columns, add an item for someone, a guest without a phone,
  move, share, void with reason (GO §6), transfer to a free table (E14 first part; merging two
  sessions waits for a manager tool later); the console warning when an 86 or a publish leaves a
  required choice that can no longer be met.
  - Tests: integration (permissions per role, E16 a staff guest, every action audited); E2E
    (staff add for a guest, then move an item).

### P4‑T10 Kitchen display

- `/kitchen` per ADR-064: rounds by time accepted, station filter, tap to cycle, bump round,
  timers at 8 and 15 minutes, ready alerts to the floor, served from the floor.
- Tests: E2E (a status change on the kitchen tablet shows on the diner's phone), checked at
  1280 × 800 landscape, en and ar.

### P4‑T11 Waiter calls

- Public and session call routes with their limits; the buttons in the menu header and the Table
  sheet; **Call staff** in the allergen footer; the silent "Guest" join; staff acknowledge and
  resolve on the floor; "On the way" on the phone; `waiter_call`.
- Tests: integration (limits, a call without joining, ack and resolve); E2E (a call reaches the
  floor in under 1 s).

### P4‑T12 Session lifecycle and housekeeping

- `sessions.housekeeping`; leave and remove (GO §3.4); host transfer (E2); staff close
  (open question 2); `410 SESSION_CLOSED`, the thank-you screen and the rating; the floor's
  "Long-open table" flag.
- Tests: integration with fake timers (E2, E3, E13, E15; idle 90 minutes; 4 hours flagged).

### P4‑T13 Staff-entry mode

- ADR-065: diners join and see their items, add buttons hidden, staff add per person; the mode
  snapshot on new sessions only.
- Tests: integration (a mode change leaves live sessions as they were); E2E (staff add, the diner
  sees it).

### P4‑T14 Group ordering E2E suite

- TESTING §4 group ordering scenarios 1–5, 7, 8 and 10 (6 and 9 need the bill: Phase 5), with a
  smoke subset tagged `@smoke` for every pull request.
- Accept: all green in CI.

### Security review of Phase 4

The join and its limits, the participant token and device binding, the `/diner` and `/staff`
handshakes (a phone reading another table's session, a staff member of another restaurant, a
tablet without its cookie), the session routes against the GO §6 permissions, idempotency,
prices never taken from the phone, names and notes rendered safely on staff and kitchen screens,
no diner names in logs, Sentry or analytics. Report in `docs/SECURITY_REVIEW_P4.md`.

### Docs pass, acceptance audit, Phase 4 PR, Demo checkpoint P4

- DECISIONS: ADR-059 to ADR-065.
- Specs corrected where the build deviates: API.md (session routes, the two handshakes, events),
  GROUP_ORDERING (as built), DATA_MODEL (`0016`), ARCHITECTURE §8 (realtime), UX §6.4–6.5 and §7
  (as built), IMPLEMENTATION_PLAN (P4‑T01 done in P3, the T03/T04 order), OWNER_CHECKLIST §8 P4
  script.
- Acceptance audit in `docs/ACCEPTANCE_P4.md`; demo screens of the diner and staff screens in en
  and ar from CI; the PR to `master` with the checklist and demo steps.

## Working method

As in Phase 3: per task implement → tests → gates (HANDOFF §6) → PROGRESS → Conventional Commits
→ push after every commit → CI green; exact dependency versions at least 3 days old; the API
image size checked after any change to the API's dependencies; Playwright runs in CI when the
container cannot download a browser. Staff and kitchen screens use only the shared components
and design tokens in `packages/ui`, with no one-off colours, fonts or sizes, so the design
overhaul can change them in one place (open question 1).

## Open questions (answered with defaults; say if you want a different choice)

**Owner, 2026-12-18:** plan approved with all six defaults ("Go ahead plan approved"). The plan
is approved when this pull request is merged.

**Owner decisions:**

1. **The design overhaul and Phase 4.** Default: build Phase 4 now on the current design, using
   only the shared components and tokens, and plan the overhaul as its own short phase once you
   describe what you want (it then restyles Phase 2, 3 and 4 screens together). Alternative:
   pause Phase 4 after this plan and do the overhaul first, so the new staff and kitchen screens
   are built in the new look from the start.
2. **Closing a table before bills exist.** Default: in Phase 4, staff (waiter and up) can close a
   table from table detail, audited; Phase 5 then requires every person's balance to be 0, and
   only a manager can close with money still owed. Alternative: tables close only by the
   90-minute idle rule until Phase 5 (but tables with sent items would then stay open).
3. **"The bill" button in Phase 4.** Default: it is a waiter call that tells staff "Table 5 asks
   for the bill"; the exchange rate lock and the Bill tab come with Phase 5. Alternative: leave
   the bill button out until Phase 5.
4. **Diners' names.** Default: the name a diner types is kept on their phone and in that table's
   session only, never on the device record, and the privacy draft gains one line saying the
   name is shown to the table and the staff. Please read that line with the other drafts.
5. **New dependencies.** Default: none. The diner uses a small store of its own instead of
   Zustand and TanStack Query, to stay under the 180 KB first-load ceiling; the sound uses the
   browser's built-in audio. A task that finds it needs a library asks you first.
6. **New tables are open to join.** Default: anyone with the table's code can join, the host can
   lock the table, and every round waits for staff in the default mode (as GROUP_ORDERING says).
   Alternative: tables start locked, so every new joiner needs the host's or staff's yes.

**Technical defaults** (recorded in the ADRs above): P4‑T01 counted as done in Phase 3; one signed
participant token tied to the device cookie, no JWT library; tablets reach the live channel
through the console; a re-read on every reconnect instead of connection-state recovery; ordering
code loaded only at a table; lines keep the names they were ordered with; `require_staff_approval`
unused; merging two sessions left for later; TESTING §4 scenarios 6 and 9 in Phase 5.

## Needs owner

Nothing blocks Phase 4. Helpful but optional: answers to the questions above, a native-speaker
look at the new Arabic strings, and four phones (or browser windows) for the demo. Still open from
earlier phases: the product name and web address (before real tents), the privacy and allergen
drafts, and `CLIENT_IP_HEADER` on the diner, the console and the API at deploy.

## Verification

- **Local:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`;
  integration tests against the local PostgreSQL, Redis and SeaweedFS; `pnpm openapi`;
  `node scripts/check-i18n.mjs`; `pnpm db:migrate && pnpm db:seed --with-session` twice (the
  second run writes nothing).
- **CI on every push and on the PR:** every job green, including the group-ordering smoke tests,
  Lighthouse and the 180 KB first-JavaScript ceiling on `/t/{token}`, the visual snapshots, the
  Docker images under 250 MB, CodeQL on the PR.
- **Demo steps (PR body):**
  1. `pnpm dev:infra && pnpm db:migrate && pnpm db:seed && pnpm dev`.
  2. Open Table 5's code on four phones (or four browser windows): each taps Join table and types
     a name; the first is the host.
  3. Two of them add Hummus and share it; everyone adds a dish; each taps "Send my order" (or the
     host sends everyone's ready orders).
  4. On a staff tablet (`/floor`), accept one round, and in the other reject one line with a
     reason: the phone shows the reason on that line.
  5. On the kitchen tablet (`/kitchen`), tap items to preparing and ready, then bump a round.
  6. Every phone shows the statuses change within a second; a waiter call shows "On the way".
  7. Close the table from table detail: every phone shows the thank-you screen.
