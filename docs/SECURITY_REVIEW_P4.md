# Security review of Phase 4 (2026-12-19)

An attacker's pass over everything Phase 4 built for table sessions and group ordering: the join
and its limits, the participant token (`rm_pt`) and its binding to the phone's device cookie
(`rm_dev`), the host's controls, the diner's line, round and call routes, the staff floor, table
detail and kitchen routes against the GROUP_ORDERING §6 permissions, a table where each phone
orders on its own (ADR-067), idempotency, prices, the text diners and staff type (names, notes,
reasons) and where it ends up (staff and kitchen screens, logs, Sentry, analytics, the audit
log). It follows the security item in `docs/plans/phase-04-plan.md` and HANDOFF §3.

Every finding and every "held" probe below was run against the real stack: the local PostgreSQL
16 database and Valkey from `infra/scripts/agent-services.sh`, the API in-process (`app.inject`,
rate limits on), signed-in owners, an invited waiter (`staff`) and cook (`kitchen`), and phones
with genuine device cookies, each test on restaurants of its own in separate organisations. The
live channel's handshakes were checked against the integration tests that already drive the real
gateway (`realtime-sessions.int.test.ts`, `realtime.int.test.ts`) and by reading the gateway. The
probe script was not committed.

Severity, as in Phases 1 to 3: **High** = breaks a documented security control with a request
anyone in the stated position can send; **Medium** = weakens a control or needs resources to
exploit; **Low** = defence in depth, an operator mistake, or a later phase's problem.

| # | Finding | Severity | State |
|---|---|---|---|
| L1 | Text holding the null character (U+0000) answered `500` everywhere it is stored | Low | Fixed |
| L2 | Anyone holding a table's code can fill its 20 places and ring its calls | Low | Open (HANDOFF §10) |
| L3 | The table route shows everyone's initials at a table where each phone orders on its own | Low | Open (HANDOFF §10) |
| L4 | A removed or signed-out staff member's live screen hears the restaurant for up to 5 minutes | Low | Open (HANDOFF §10) |

**No High and no Medium finding.** No phone could read or change another table's session, no
diner could act for another person at the table beyond what GROUP_ORDERING §6 allows, no staff
member reached another restaurant, no price came from a request, and no diner name or note
reaches logs, Sentry, analytics or the audit log.

## L1 · The null character answered 500 (Low, fixed)

**What:** PostgreSQL's `text` cannot hold U+0000. The zod schemas let it through (a note is "any
text up to 140 characters"), so the insert failed at the database and the API answered
`500 INTERNAL`, logged an error and, in production, would send a Sentry event: one per request,
from anyone at a table. Nothing was stored and nothing leaked, but a diner could make the API
look broken and spend the error budget. The same held for Phase 2's owner fields (a category's
name).

**Requests:** a diner's line note `"no\u0000ice"` (add and edit), a call note from a person at the
table and from a phone that has not joined, a staff line note, a round's refusal reason and
kitchen note, a void reason, a category name; and `GET /v1/public/tables/{code}?q=a%00b`.

**Real output before the fix:** line note add `500 INTERNAL`, line note edit `500`, call note
(table route) `500`, staff line note `500`, refusal reason `500`, kitchen note `500`, category
name `500`. The query string was harmless (`200`, not used).

**Fix:** `apps/api/src/common/null-characters.ts` adds a Fastify `preValidation` hook, registered
after the analytics beacon's body parser: a request whose parsed body or query holds U+0000 in
any key or value is answered `400 VALIDATION_FAILED` ("Text must not contain the null character")
before any route runs. Raw bytes and streams (uploads) are not walked; the walk stops 64 levels
down. Every other character, including line breaks, is still the diner's own words.

**Real output after:** all eight requests above → `400 VALIDATION_FAILED`; nothing written, the
session's version unchanged.

**Tests:** `apps/api/src/common/null-characters.test.ts` (3 unit tests: strings, nested values,
keys, a parsed query, buffers, depth) and `apps/api/test/session-items.int.test.ts` › "refuses
the null character in a note, a call or a menu name with 400, not 500" (failed before the fix:
`expected 500 to be 400`).

## Low, open

- **L2 · Anyone holding a table's code can fill its 20 places and ring its calls.** This is
  SECURITY T2 (a leaked or photographed code), measured. From one address, 30 new phones a minute
  (the device limit of the Phase 3 review) joined an open table until it was full: **17 joined,
  13 `409 SESSION_FULL`**, and a real diner arriving next got `409 SESSION_FULL`. Locking the table
  does not help: people waiting for the host take a place too, so **17 waiting requests** filled a
  locked table the same way; each is turned away after 120 s but can ask again. A phone that calls
  staff without joining sits down as a silent "Guest", so calls fill places too; open calls on one
  table are bounded by the places (one per kind per person, and one per kind for the table once it
  is full): **25 phones made 63 open calls on one table** in a few seconds. Nobody reads another
  table or anyone's earlier order this way. What the fake people can do is what any person at the
  table can: add drafts and send them, which staff approve first in "diners order, staff approve"
  (and which a new restaurant cannot do at all until ordering is turned on, ADR-066). The host and
  staff can remove people. **What to do today:** staff print a new
  code for the table (Tables page, P2-T10.b), which makes the old one useless. **Later (P10, with
  the load test and real traffic):** count only people at the table toward the 20 and cap waiting
  requests apart, a per-table limit on new people a minute, and a WAF rule on the join route.
- **L3 · The table route shows everyone's initials at a private table.** `GET /v1/public/tables/
  {code}` shows the open session's count and each person's colour and first letter (never names)
  to anyone holding the code, and to each phone at a table where each phone orders on its own
  (ADR-067), where nobody otherwise sees the others. Initials and colours only; the owner's rule
  was about items. Suggest showing only the count when group ordering is off; a small change to
  the table route and the phone's table pill, for the docs pass or Phase 5.
- **L4 · Staff live screens are re-checked every 5 minutes, not evicted.** A staff socket's
  session and role are read again every 5 minutes (`RECHECK_INTERVAL_MS`); a member removed from
  the team, a role lowered, or a sign-out keeps the open floor or kitchen screen hearing the
  restaurant's events (names, lines, notes) until the next check. Every route already refuses them
  at once. Diners are evicted at once (P4-T12). Add an eviction of the user's `/staff` sockets on
  member removal, role change and sign-out (P9, with the team and admin work).

## Tried and held

**The participant token and the device:** `rm_pt` is `v1.<claims>.<HMAC-SHA256>` under its own key
and context, compared with `timingSafeEqual`, 12 hours, HttpOnly, `SameSite=Lax`. Every session
route checks the token, its device against the genuine `rm_dev` cookie, the session in the path,
and, in the session's transaction, that the person is still at the table on that device.
Real outputs: Rami's token with Lina's device cookie → `401 PARTICIPANT_TOKEN_REQUIRED`; a token
with one character changed → `401`; a token without its device cookie → `401`; Rami's token on
another restaurant's session (state and add) → `403 PARTICIPANT_NOT_ACTIVE`. After Lina left:
state, add, send, call and rename with her old token → `403 PARTICIPANT_NOT_ACTIVE`; her own
standing (`GET …/participants/me`) still answers, by design, so the phone can show "you left".

**The join and its limits:** a device cookie is needed (`401 DEVICE_REQUIRED`), five joins per
device a minute, 20 places (see L2), `browse_only` refused (tests in
`sessions-join.int.test.ts`). New phones per address stay at 30 a minute (measured: 30 minted,
then `429 ×10`).

**The host's controls:** lock, unlock and remove by someone who is not the host → `403 HOST_ONLY`.
The host approving, denying or removing a person of another session → `404 NOT_FOUND`, and that
person stays `active`.

**Lines at the table (GROUP_ORDERING §6):** Lina editing, deleting, moving or sharing Rami's
draft → `403 NOT_ITEM_OWNER`; Rami editing or deleting another session's line through his own
session's path → `404 NOT_FOUND`; moving or sharing his own line to a person of another session
→ `409 MOVE_TARGET_INVALID` / `409 SHARE_TARGET_INVALID`; editing or deleting a sent line →
`409 ITEM_NOT_DRAFT`.

**Prices never come from the phone:** an add with `unitPriceMinor` and a send with `totalMinor`
→ `400 VALIDATION_FAILED` (strict schemas); another restaurant's dish → `409 ITEM_UNAVAILABLE`;
another restaurant's option → `422 OPTION_RULES`; 21 portions → `422 QTY_RANGE`. The sent line
kept the menu's price (`unit_price_minor 400`). A staff decision with a `priceMinor` → `400`.
Price changes between add and send are re-checked at the send (E6, `session-rounds.int.test.ts`).

**A table where each phone orders on its own (ADR-067):** Lina's state shows only her own person
and none of Rami's lines; editing Rami's line → `403 NOT_ITEM_OWNER`; sharing with him or sending
for everyone → `409 GROUP_ORDERING_OFF`. Events about one person go to that person's room and
staff only (`SessionsService.publish`).

**Staff routes:** a cook (`kitchen`) on the floor, the table detail, a round decision, a guest, a
close or a void → `403 FORBIDDEN`. An owner of another organisation on this restaurant's live
floor, table, round and kitchen → `404 NOT_FOUND`; with their own restaurant in the path and this
restaurant's session, round or line → `404`; transferring their table onto this restaurant's
table → `409 TABLE_NOT_FREE` (not found under their tenant). A waiter moving a line to a person
of another restaurant → `409 MOVE_TARGET_INVALID`; deciding, voiding before preparing and moving
the party to a free table of their own restaurant → `200`, as §6 allows.

**The live channel:** the `/diner` participant handshake needs the diner's origin, a genuine
device cookie and that device's token, and refuses a token from another phone, a forged one, a
stranger's site, a person still waiting, removed or at a closed table; a participant joins only
its own session's room and its own person's room; the only thing a phone may send is
a presence ping whose arguments are ignored; sockets are dropped when the token ends and at once
when the person leaves or is removed. `/staff` needs the console's origin, a signed-in session
and membership of the restaurant's organisation, gives the kitchen only the kitchen room, and
lets a shared tablet in only with its own device cookie through the console's relay, which takes
only Engine.IO's polling parameters, 16 KB bodies and a short header list. The main namespace is
refused (Phase 3 L1). All in the realtime integration tests named above.

**Idempotency:** writes need a UUID `Idempotency-Key`; the stored answer is keyed by the caller
(the participant on session routes, the device, or the user), the method, the route and the key,
so one person's key never replays another's answer; the same key with another body or path →
`IDEMPOTENCY_MISMATCH`. A twice-sent add and send make one line and one round
(`session-items.int.test.ts`, `session-rounds.int.test.ts`, the group suite's scenario 8).
Joining takes no key (the same phone gets the same person), and calls none (a call of a kind
still waiting is answered again).

**Names and notes on staff and kitchen screens:** a display name refuses control characters and
direction overrides (`"Nour\u202E"` → `400`); every name, note and reason is rendered as React
text, and the only `dangerouslySetInnerHTML` in the apps are the escaped public env and the
diner's constant text-size script. A direction override inside a note can only reorder the note
itself: call notes and kitchen tickets are in `<bdi>`, the floor's line notes inside their own
`<q>`.

**No diner names or notes in logs, Sentry, analytics or the audit log:** the Phase 4 log lines
carry IDs only (session, participant, counts); errors are serialised to name, message and code;
request logs keep the method, a masked path (table codes masked since the Phase 3 review's L8)
and four headers. Sentry drops request bodies, cookies and query strings. The audit log records
which fields changed (`fields: ['displayName', …]`), a call's type and whether it had a note,
never the name or the note; a void keeps the staff's reason. Analytics events carry no session
or participant data. Names and notes live only in the database and in the live events to the
table and to staff.
