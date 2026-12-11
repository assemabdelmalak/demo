# Security review of Phase 2 (2026-12-11)

An attacker's pass over everything Phase 2 built: the restaurant settings, uploads and image
processing, the menu (dishes, groups of options, ingredients, allergens), preview and publish,
live availability, tables and their QR codes and PDF, the team and the shared tablets, and the
console's device relay of P2-T11.c. It follows the plan's review item in
`docs/plans/phase-02-plan.md` and the list in HANDOFF §3. Every finding and every "held" probe
below was run against the real stack: the local PostgreSQL 16 database and Valkey built by
`infra/scripts/agent-services.sh`, with the API in-process (`app.inject`, rate limits on). The
console's relay was checked with its unit tests, which call the route handler code with real
`Request` objects. The probe script was not committed; its fixtures lived in a throwaway test
database.

Severity, as in Phase 1: **High** = breaks a documented security control with a request anyone
in the stated position can send; **Medium** = weakens a control or needs resources to exploit;
**Low** = defence in depth, an operator mistake, or a future screen's problem.

| # | Finding | Severity | State |
|---|---|---|---|
| M1 | Every tablet nobody is signed in to shared the console's one rate-limit bucket | Medium | Fixed, `c81fcc6`, `28486c4` |
| M2 | A switch without the device cookie ran argon2id and spent the device's switch limit | Medium | Fixed, `c81fcc6` |
| L1 | The relay read a body without `Content-Length` whole before checking its size | Low | Fixed, `530d374`, `a5de980` |
| L2 | The revalidation call would carry its secret through a redirect | Low | Fixed, `ec37aaa` |
| L3 | Seven routes had no row in the authorisation matrix, and nothing noticed | Low | Fixed, `9874559` |
| L4–L8 | Defence in depth and later phases | Low | Open (HANDOFF §10) |

No High finding. Nothing here let one restaurant or organisation read or change another's data.

## M1 · Every signed-out tablet shared the console's rate-limit bucket (Medium, fixed)

**What:** since P2-T11.c a tablet's members list and PIN switch reach the API through the
console's relay. The API's default limit (300 requests a minute) is counted per signed-in user,
else per device, else per address; nothing set the device for these routes, so a tablet nobody
is signed in to was counted by address, and behind the relay every tablet in every restaurant
has the console's address. HANDOFF §10 (P2-T11.c) left this to the review. The console's own
server also sent `GET /v1/me` for every anonymous page (sign-in, `/switch`) from that address.

**Request:** two registered tablets of one restaurant, both signed out, behind one address (as
behind the relay). Tablet A sends 300 × `GET /v1/staff-devices/{A}/members`, then tablet B
sends one.

**Real output before the fix:** `200 ×300`, then A `429 RATE_LIMITED` and **B
`429 RATE_LIMITED`**: one busy caller (or anyone posting junk through the relay) froze every
tablet's switch screen for a minute.

**Fix:** an `onRequest` hook in `apps/api/src/auth/auth.fastify.ts` resolves the device cookie
on `/v1/staff-devices/*` when no user is signed in (`PinSessionGate.device`); a registered,
unrevoked device becomes the rate-limit actor. A made-up or revoked cookie still counts by
address, and the routes check the cookie themselves as before. The console's `loadMe` no longer
asks the API when the visitor carries no session cookie (`hasSessionCookie`), since the answer
could only be `401`.

**Real output after:** A `200 ×300` then `429`; **B `200`**.

**Tests:** `apps/api/test/staff.int.test.ts` › "tablets before anyone signs in › are rate
limited per device, not per address" (failed before the fix: `expected 429 to be 200`);
`apps/console/src/lib/session.server.test.ts` › "does not ask the API for a visitor without a
session cookie" and `api.server.test.ts` › `hasSessionCookie`.

## M2 · An anonymous PIN switch hashed and counted (Medium, fixed)

**What:** `POST /v1/staff-devices/{id}/switch` without the device's cookie was refused with
the right answer, but only after an argon2id verification (19 MiB of memory each) and after it had
counted against the device's switch limit of 30 a minute, keyed by the device ID in the URL.
The device ID is not a secret (ADR-044 keeps it in the tablet's `localStorage`, staff see it in
the address bar), so anyone who learned it could keep that tablet's PIN pad refusing everyone,
and any caller could make the API hash on demand.

**Request** (from any machine, no cookies): 35 × `POST /v1/staff-devices/{id}/switch
{"memberId":…,"pin":"0000"}` with the console's `Origin`, then the real tablet with the right
PIN.

**Real output before the fix:** `403 ×30, 429 RATE_LIMITED ×5`, 30 argon2id runs (286 ms of
hashing), and **the tablet's own right PIN `429 RATE_LIMITED`**.

**Fix:** `apps/api/src/staff/pin-switch.service.ts` refuses a request without this device's
cookie before it hashes or counts anything, with the same `403 FORBIDDEN` as every other
refusal. Requests past that point still run exactly one argon2id verification on every path,
so timing still says nothing about members.

**Real output after:** `403 ×35`, no argon2id run (29 ms in all), and the tablet's right PIN
`200`.

**Test:** `staff.int.test.ts` › "tablets before anyone signs in › check no PIN and spend no
switch attempts for a request without the device cookie" (failed before the fix: argon2id was
called; the tablet got `429`). "refuses every failure with the same answer" still includes the
cookieless case and passes unchanged.

## L1 · The relay's size check came after reading the body (Low, fixed)

The console relay caps bodies at 4 KB. It checked `Content-Length` first, but a chunked body
names no length, so `request.arrayBuffer()` read all of it before the second check. A caller
could make the console hold a large body in memory before refusing it. **Fix:** `readCapped` in `apps/console/src/lib/device-relay.server.ts`
reads piece by piece and stops at the limit. **Test:** `device-relay.test.ts` › "refuses a
chunked body over the limit without reading it all" (an endless stream; 413 after at most a few
KB) and `readCapped`.

## L2 · The diner revalidation call followed redirects (Low, fixed)

After a publish the API posts to `{DINER_PUBLIC_URL}/api/revalidate` with the shared secret in
`x-revalidate-secret`. `fetch` follows redirects by default and keeps custom headers, so a
redirect from the diner address (a misconfigured proxy, a moved domain) would have sent the
secret on. **Fix:** `redirect: 'error'` in `apps/api/src/menu/diner-revalidator.ts`; a refused
redirect is logged like any failure and the publish never depends on it. **Test:**
`apps/api/src/menu/diner-revalidator.test.ts`.

## L3 · Gaps in the authorisation matrix (Low, fixed)

HANDOFF §9 listed the P2-T05/T06 routes as missing from `apps/api/test/authz.int.test.ts`;
their permissions were tested only in `modifier-groups.int.test.ts`. **Fix:** rows for
`GET/POST/PATCH/DELETE …/modifier-groups`, `PUT …/items/{id}/ingredients` and
`PUT …/items/{id}/modifier-groups` (staff read the groups; only owners and managers change
them; another organisation gets `404`), plus `GET /v1/health/ready`. The matrix test now also
lists every route the app serves and fails if one has no row, apart from the test-only routes
and the super-admin routes (pinned by `route-policy.test.ts` and tested in
`admin.int.test.ts`). It found `GET /v1/health/ready` on its first run.

## Low, open

- **L4 · The console relay trusts the client-IP header it receives**, like the API (Phase 1
  L4). If the console can be reached without Cloudflare, a caller picks the address the API
  counts. Since M1 this only affects requests without a registered device cookie, which are all
  refused; the firewall rule and Cloudflare Tunnel of P10 close it. The console still calls the
  API through its public address (`API_PUBLIC_URL`); an internal address in P10 gives the API the
  real client IP for everything else too.
- **L5 · The QR PDF is drawn inside the API process.** Up to 200 tents take about 1.3 s of CPU
  in the request (P2-T10.a), limited only by the 300-a-minute per-user limit; an owner or
  manager account could keep the API busy for everyone. Owners and managers only. Give the
  route a small limit of its own, or draw tents in the worker, after P10's load test measures
  it.
- **L6 · Script injection on the console would reach the tablet's cookie through the relay.**
  The device cookie is HttpOnly, but any script running on the console's host can call the
  relay with it and try PINs. The PIN limits still bound that (5 wrong in a row lock for 5
  minutes, 15 a day disable the PIN, 30 tries a minute per tablet), and script injection on the
  console would already control every signed-in user there. Accepted; keep the console free of
  `dangerouslySetInnerHTML` with user text (today only the escaped public env uses it).
- **L7 · The diner's `/api/revalidate` does not exist yet (P3).** When P3 builds it, it must
  refuse a request without the secret, compare it in constant time (`timingSafeEqual`), accept
  only POST, and touch only the tags it is given.
- **L8 · The public availability route** reads Postgres on every miss of its 15-second Valkey
  copy with only the global limit (already in HANDOFF §10, P2-T09). A restaurant ID is public, so
  the P3 load test should include it.

## Tried and held

**Tenancy inside an organisation** (one owner, two restaurants R1 and R2; every write to R1
naming something of R2's):
- New dish in R1 with R2's category → `400 VALIDATION_FAILED [categoryId: Choose a category of
  this restaurant]`; R1 dish with R2's group of options → `400 [modifierGroupIds.0: Unknown
  group of options]`; with R2's kitchen station → `400 [kitchenStationId: Unknown kitchen
  station]`; R1 table in R2's area → `400 [areaId: Unknown area]`.
- R2's table through R1's QR routes: SVG → `404 NOT_FOUND`; PDF with `tableIds=<R2's>` →
  `400 [tableIds: Unknown table]`.

**Across organisations** (B's pending upload used by A): dish image and restaurant logo → `400
[… : File not found]`; `GET /v1/assets/{id}` and `POST …/complete` → `404`. In the matrix, the two
callers from outside the organisation get `403` or `404` on every member route, as before.

**Uploads:** presign for `image/svg+xml`, `text/html` or 200 MB → `422 UPLOAD_REJECTED`. A file
name like `../../etc/passwd.jpg` is accepted but only stored as text: the object key is built
from the organisation and asset IDs. `complete` checks the stored size and type and deletes a
mismatch; the worker opens images with a pixel limit and `failOn: 'warning'`, checks the real
format, and re-encodes (which drops EXIF and anything hidden after the image).

**QR and PDF:** a table labelled `a"; x=..\/b` downloads as `inline; filename="table-a-x-b.svg"`
(`image/svg+xml`, `no-store`); the SVG holds only the code, never the label. The PDF's file name
is fixed. Its table IDs must all belong to the restaurant.

**Preview and publish:** a preview token is 43 characters (32 random bytes); the open link
answers `200` with `no-store`, `noindex, nofollow` and `no-referrer`; after cancelling, and for a
made-up token, `404 PREVIEW_EXPIRED`. The list of open links never returns tokens. A draft
restaurant's published version and availability → `404`. The snapshot marks every allergen of an
unconfirmed dish `unknown`, so diners never see a draft allergen as fact. The theme colour must
be a hex colour, and the public env is escaped before it goes into the page. The revalidation
call goes to a fixed address from the environment, never one a request names.

**Tablets and the relay:** a switch from the diner's origin → `403 FORBIDDEN` (ADR-045). The
members list answers a cross-origin `GET` (`200` with the cookie), but the API sends CORS headers
only to the console for these routes, so another site's page cannot read it, and in staging and
production the cookie lives only on the console's host (`__Host-`). The relay builds the API path
from a checked UUID (anything else `404`, the API is not called), passes a fixed list of request
headers with the browser's own `Origin`, forwards only the API's cookies, and hands back a fixed
list of response headers with `no-store`. The device ID in `localStorage` is only an ID: without
the matching cookie every call gets the same `403`.

**Authorisation:** every route declares a policy (`route-policy.test.ts`), and the matrix now
covers every route the app serves (L3). Staff may switch dishes and options on and off and read
the menu, the groups and published versions; kitchen reads none of the menu routes; only owners
and managers publish, preview, edit allergens, manage tables and tablets.
