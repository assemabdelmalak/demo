# Security review of Phase 3 (2026-12-12)

An attacker's pass over everything Phase 3 built for the diner: the public routes (tables,
restaurants, devices, events, the menu and its versions), the `rm_dev` device cookie, the
client-address header the diner's server forwards, the `/diner` live namespace, the diner's
`/api/revalidate` route, what the service worker keeps for offline use, restaurant text on the
diner's pages, and whether any diner personal data reaches logs, Sentry or analytics. It follows
the security item in `docs/plans/phase-03-plan.md` and HANDOFF §3. Every finding and every
"held" probe below was run against the real stack: the local PostgreSQL 16 database and Valkey
built by `infra/scripts/agent-services.sh`, with the API in-process (`app.inject` and a real
listening server for Socket.IO, rate limits on). The diner's route handlers, revalidation and
saved-menu checks were read and checked with their unit tests. The probe script was not
committed.

Severity, as in Phases 1 and 2: **High** = breaks a documented security control with a request
anyone in the stated position can send; **Medium** = weakens a control or needs resources to
exploit; **Low** = defence in depth, an operator mistake, or a future screen's problem.

| # | Finding | Severity | State |
|---|---|---|---|
| M1 | Anyone could mint new device cookies, each with a fresh rate-limit bucket | Medium | Fixed, `1862b41` |
| M2 | Analytics from many minted devices could fill Valkey and `menu_events` | Medium | Fixed, `eef6a02` |
| L1 | Socket.IO's main namespace `/` accepted anyone, from any origin | Low | Fixed, `0f6b7f4` |
| L2–L8 | Defence in depth and later phases | Low | Open (HANDOFF §10) |

No High finding. No diner personal data reaches logs, Sentry or analytics, and nothing let one
restaurant read or change another's data.

## M1 · Anyone could mint new device cookies (Medium, fixed)

**What:** `POST /v1/public/devices` without a cookie creates a `diner_devices` row and sets a
new signed `rm_dev` cookie. The API's default limit (300 requests a minute) counts a public
caller by that cookie when it is genuine, so each new cookie is a fresh 300-a-minute bucket and
a fresh analytics allowance. Minting was only limited by the address's own bucket, so one
address could hold hundreds of fresh buckets a minute and write as many rows.

**Request:** mint two cookies; spend cookie A's 300; mint again from the same address; then a
burst of 400 mints from one address with no cookie.

**Real output before the fix:** two distinct cookies; A `200 ×300` then `429`; B `200`; a mint
while A was spent `200`; **the burst minted 300 cookies** (stopped only by the address's default
bucket) and left 303 `diner_devices` rows.

**Fix:** `apps/api/src/public/new-device-limit.ts` counts new devices per client address in a
sliding window (`rl:new-device:<hashed address>`), at most `DINER_NEW_DEVICES_PER_MINUTE` (default
30) a minute. A refused mint answers `429 RATE_LIMITED` with `Retry-After`, sets no cookie and
writes nothing. Renewing a genuine cookie never counts. CI's browser tests and Lighthouse run the
API with `DINER_NEW_DEVICES_PER_MINUTE=10000`, because every test is a fresh phone from one
address.

**Real output after:** the same burst of 400 → **30 minted**, 33 rows.

**Tests:** `apps/api/test/public-resolve.int.test.ts` › "gives one address at most 30 new
devices a minute, and always renews a genuine cookie" (failed before the fix: `expected 200 to
be 429`).

## M2 · Analytics could fill Valkey and `menu_events` (Medium, fixed)

**What:** `POST /v1/public/events` allows 10 requests a minute per device, 50 events each. Every
accepted event keeps a dedupe key for 2 days and a stream entry until the worker flushes it to
`menu_events`. Valkey runs with no memory limit and `noeviction`, so it grows until the host runs
out. With M1 one address had 300 devices a minute; even after M1 the per-device limits alone did
not bound one address.

**Request:** one device sends 11 full batches; then 70 fresh cookies from one address each send
one batch of 50 `dish_view` events.

**Real output before the fix:** one device `202 ×10` then `429`: 500 events kept, 500 dedupe keys
of 152 bytes with a TTL of 172800 s and 500 stream entries (about 189 KB), roughly **219 MB per
device over two days** at full rate. **70 cookies × 50 → all 3,500 kept** (only per-device
limits applied).

**Fix:** `ANALYTICS_LIMITS.eventsPerAddressPerMinute` (3,000) in `packages/shared/src/analytics.ts`.
`MenuEventsService.ingest` adds a batch's kept events to a per-address counter
(`rl:events-address:<hashed address>`, 60 s window, one Lua call) after dropping invalid events,
so an empty or junk batch costs nothing. Over the ceiling it answers `429 RATE_LIMITED` with
`Retry-After`, and nothing is streamed. If Valkey fails it lets the batch through and logs a
warning, like the other limits.

**Real output after:** `202 ×60` then `429 ×10`, **3,000 kept**, `Retry-After: 60`.

**Tests:** `apps/api/test/events.int.test.ts` › "keeps at most 3,000 events a minute from one
address, whatever devices it holds" (failed before the fix: `expected 202 to be 429`).

## L1 · The main Socket.IO namespace accepted anyone (Low, fixed)

**What:** the gateway checks origin, cookie and restaurant on `/diner` and `/staff`, but
Socket.IO also serves the main namespace `/`, which had no check. Nothing is ever sent there, so
nothing leaked, but anyone could hold open connections (each one memory and a Redis adapter
subscription) without a cookie, from any origin. Unanswered handshakes waited 45 s.

**Real output before the fix:** `/` with no cookie → connected; `/` from `https://evil.example`
→ connected; 200 of 200 connections held. `/staff` without a session → `Invalid namespace`;
`/diner` from the evil origin → `ORIGIN_NOT_ALLOWED`.

**Fix:** `apps/api/src/realtime/diner-gateway.ts` refuses every connection to `/` with
`NAMESPACE_NOT_ALLOWED`, and the server's `connectTimeout` is 10 s.

**Real output after:** `/` refused `NAMESPACE_NOT_ALLOWED` with and without a cookie, **0 of 200**
connected; `/diner` and `/staff` unchanged.

**Tests:** `apps/api/test/realtime.int.test.ts` › "refuses every connection to the main
namespace, with or without a cookie" (failed before the fix: `expected { connected: true }`).

## Low, open

- **L2 · Valkey has no memory limit and no alert.** M2 bounds what one address writes, but many
  addresses still can, and a full Valkey stops rate limits, live updates and sessions together.
  P10: set `maxmemory`, keep `noeviction` (rate-limit and session keys must not vanish silently),
  and alert at 70%.
- **L3 · Event dedupe keys live 2 days.** The worker's flush makes duplicates harmless after a
  day; about 25 hours would halve the memory. Scan keys need the 2 days (same-day scan counting),
  so change only the event-ID keys, with the analytics retention work in P8.
- **L4 · The API and the diner's server trust `CLIENT_IP_HEADER`** (as Phase 1 and 2 L4). If
  either can be reached without Cloudflare, a caller picks the address that is counted, and now
  that also dodges the two new per-address limits. The firewall rule and Cloudflare Tunnel of P10
  close it.
- **L5 · Anyone can inflate a restaurant's anonymous analytics counts** within the limits (dish
  views, searches). They are counts, not money or orders, and the owner's reports in P8 should
  say so. Revisit if reports ever drive billing.
- **L6 · Carrier-grade NAT and the new-device limit.** Many phones can share one mobile address.
  Past 30 new phones a minute behind one address, a phone gets no device cookie: the menu still
  loads, live updates fall back to polling, and its analytics wait until it gets one. Revisit
  the number with P10's load test and real traffic; it is one setting.
- **L7 · Socket.IO's transport accepts a connection before the namespace refuses it.** L1 closes
  the namespace, but raw engine.io connections are still bounded only by the 10 s timeout and
  the host. A WAF rate rule on `/socket.io/` in P10.
- **L8 · Table codes appear unmasked in request logs** (`/v1/public/tables/{token}`). Today a code
  is printed on the table and only opens the public menu. When P4 lets a code join a table's
  order, mask it like preview and receipt tokens.

## Tried and held

**The device cookie:** `rm_dev` is `<uuid>.<HMAC-SHA256>`, compared with `timingSafeEqual`;
HttpOnly, `SameSite=Lax`, one year. A forged, truncated or re-signed cookie is treated as no
cookie (counted by address, and a mint from it is a new device under M1). A genuine cookie of a
device whose row is gone is renewed, not trusted for anything else; the cookie grants nothing
but a rate-limit bucket and an analytics identity.

**Public routes:** a table code is 12 characters; a malformed code is answered like an unknown
one (`404`), so the shape leaks nothing. A draft or suspended restaurant's menu, versions and
availability → `404`. Published menu versions are immutable and cached as such; only the
"current version" pointer is cached, for at most 15 s.

**The client address from the diner's server:** `serverApiClient` forwards only the `rm_dev`
cookie and `CLIENT_IP_HEADER` (never `X-Forwarded-For`), to a fixed API address from the
environment. The API reads the address only from `CLIENT_IP_HEADER` (see L4).

**The `/diner` namespace:** origin must be the diner's; the handshake needs a genuine cookie and
a `restaurantId` of a live restaurant; 30 connections a minute per device. The emitter only
sends to `/diner` and `/staff` rooms, and the diner payload is the published availability, the
same as the public route.

**`/api/revalidate` (Phase 2 L7):** POST only (`405` otherwise); the secret is compared as a
hash with `timingSafeEqual`; only a JSON body (`415` otherwise); tags must match `menu:<uuid>`,
at most 10 (`400` otherwise); a missing or wrong secret → `401` with nothing revalidated. The API calls it at a fixed address and does not follow redirects.

**What the service worker keeps:** only menu pages that pass `isSavablePath` (a restaurant's
menu, dish and table pages), never previews, receipts or API calls with cookies; images are
fetched with `credentials: 'omit'`. Messages to the worker are checked for the page's own
origin; saved paths are escaped before they are written into the offline page. An older
version's pages and evicted restaurants' pages are deleted.

**Restaurant text on the diner:** every dish, category, option and restaurant field is rendered
as React text. The only `dangerouslySetInnerHTML` on the diner are the escaped public env and the
constant text-size script (it holds no restaurant text; if a CSP is added later it needs a nonce
or hash). The theme colour is re-checked as a hex colour by `resolveTheme` before it reaches a
style.

**Diner personal data in logs, Sentry and analytics:** analytics records carry no IP, user
agent or cookie, only the device ID, restaurant and event; search words with more than four
digits are dropped (phone numbers, card numbers). Pino redacts cookies, authorisation, every
client-address header and `Set-Cookie`, and masks preview and receipt tokens in URLs; the Sentry
scrubbers in `packages/config/src/observability` drop cookies, query strings and request bodies,
keep only a short list of safe headers, and never send the user's IP, on both the API and the
diner.
