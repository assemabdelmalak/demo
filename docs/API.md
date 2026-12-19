# API — Radd Menu (`https://api.<domain>/v1`)

## 1. Conventions

- **Format.** JSON, camelCase. Timestamps are ISO-8601 UTC. Money fields end in `Minor` (integers in base currency).
- **Errors.** `application/problem+json`:
  ```json
  { "type": "https://docs.<domain>/errors/ITEM_UNAVAILABLE", "title": "Item unavailable", "status": 409,
    "code": "ITEM_UNAVAILABLE", "detail": "…", "requestId": "…", "errors": [{ "path": "options[0]", "message": "…" }] }
  ```
  Codes are stable strings, defined in `packages/shared/errors.ts`.
- **Idempotency.** Every POST, PATCH and DELETE that changes session, payment or menu state requires an `Idempotency-Key` header (UUID).
  - Keys are stored in Valkey for 24 h, keyed by actor and route.
  - A repeated key returns the stored response.
  - The same key with a different body → `422 IDEMPOTENCY_MISMATCH`.
  - A missing or non-UUID key on such a route → `400 IDEMPOTENCY_KEY_REQUIRED`; a repeat while the first request is still running → `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After: 1`.
  - Replays carry `Idempotent-Replayed: true`. 2xx and deterministic 4xx outcomes are replayed; 5xx, 401, 403, 408 and 429 never are (ADR-015).
- **Pagination.** `?cursor=…&limit=…` (max 100). The response is `{ items, nextCursor }`.
- **Versioning.** Path `/v1`. Breaking changes require `/v2`.
- **OpenAPI.** Generated from the zod schemas (nestjs-zod) at build time. `pnpm openapi` emits `packages/api-client/openapi.json` and its types.
- **CORS and Origin (ADR-045).** Credentialed CORS by path: `/v1/public/*` allows the diner (`m.<domain>`) and the console (`app.<domain>`); every other route allows the console only. Every POST, PUT, PATCH or DELETE that carries a cookie must send an `Origin` allowed for its path, else `403 FORBIDDEN`; a missing or `null` `Origin` is refused. Bull Board's own routes accept the API's origin only. The origins come from `CONSOLE_PUBLIC_URL` and `DINER_PUBLIC_URL` of each environment.

## 2. Authentication

| Actor | Mechanism |
|---|---|
| Owner / manager / staff / kitchen | Better Auth session cookie `<prefix>.session_token` (prefix `radd` in production, `radd-<APP_ENV>` elsewhere, so staging never accepts a production cookie; `__Secure-` added over HTTPS). Domain is `.<domain>` (`AUTH_COOKIE_DOMAIN`; host-only on `localhost`), HttpOnly, Secure over HTTPS, SameSite=Lax. Sessions last 7 days and are refreshed at most once a day; no cookie cache, so revocation is immediate (ADR-023). CSRF: every cookie-carrying write needs an allowed `Origin` (§1, ADR-045), and Better Auth checks it again against the console origin on `/v1/auth/*`. SameSite=Lax and writes needing a JSON body or an `Idempotency-Key` header (both force a CORS preflight) remain as further layers. |
| Staff quick-switch | `POST /v1/staff-devices/{id}/switch` with `{ memberId, pin }` on a registered device (its `__Host-radd_device` cookie, ADR-026). It issues a 12 h session bound to the device, with the member's staff or kitchen permissions only. |
| Diner device | ✅ `rm_dev` cookie: `<uuid>.<HMAC-SHA256>` under `DEVICE_COOKIE_SECRET`, 1 year, `Path=/`, HttpOnly, SameSite=Lax, Secure on HTTPS, on the parent domain `AUTH_COOKIE_DOMAIN` (host-only on `localhost`). Issued by `POST /v1/public/devices` (P3-T01.a, ADR-049); a later public mutation may issue it implicitly. On `/v1/public/*` a genuine cookie makes the device the rate-limit actor; anything unsigned counts as none. |
| Diner participant | ✅ `rm_pt` cookie: `v1.<claims>.<HMAC-SHA256>` under `PARTICIPANT_TOKEN_SECRET` (not a JWT; ADR-059), 12 h, with claims `{ sid, pid, rid, oid, dev, exp }`, `Path=/`, HttpOnly, SameSite=Lax, Secure on HTTPS, on `AUTH_COOKIE_DOMAIN`. Also returned in the join response for Socket.IO auth (`auth: { token }`, P4-T03). Every `/public/sessions/{sid}/…` route needs the token for `sid` **and** the `rm_dev` cookie of the same device (`401 PARTICIPANT_TOKEN_REQUIRED`), a live session (`410 SESSION_CLOSED`) and, for most routes, an active participant (`403 PARTICIPANT_NOT_ACTIVE`). |
| Super admin | Better Auth user whose verified email is in `SUPER_ADMIN_EMAILS`, who has 2FA (TOTP) enabled, and whose session passed a TOTP or backup-code check within the last 12 hours ("remember this device" does not count). Admin routes require all three (ADR-027). |

### Better Auth endpoints — `/v1/auth/*` (exception to §1)

Better Auth (pinned 1.7.18) is mounted at `/v1/auth/*` as a raw route. Its responses keep **Better Auth's own JSON shape** (`{ code, message }` errors, its own success bodies), because its client depends on them; they are not problem+json. Every other route follows §1 (ADR-023).

- **Used by the console:** `sign-up/email`, `sign-in/email`, `sign-in/email-otp`, `email-otp/send-verification-otp` (types `sign-in`, `email-verification`), `email-otp/verify-email` (signs the user in), `email-otp/request-password-reset`, `email-otp/reset-password`, `get-session`, `sign-out`, the TOTP and backup-code endpoints (`two-factor/enable`, `disable`, `get-totp-uri`, `verify-totp`, `verify-backup-code`, `generate-backup-codes`), and the invitation answers (`organization/get-invitation`, `accept-invitation`, `reject-invitation`).
- **Also mounted** (Better Auth 1.7.18 with these plugins, minus the disabled list): `change-password`, `verify-password`, `update-user` (name and image only; server-set fields are not writable), `update-session` (server-set fields are not writable), `list-sessions`, `revoke-session`, `revoke-sessions`, `revoke-other-sessions`, `list-accounts`, `email-otp/check-verification-otp`, the organisation reads (`organization/list`, `get-organization`, `get-full-organization`, `list-members`, `get-active-member`, `get-active-member-role`, `list-invitations`, `list-user-invitations`, `check-slug`, `has-permission`) and `organization/set-active`. `delete-user` answers 404 because account deletion is not enabled. Open items from the security review: `list-sessions` returns raw tokens of the user's other sessions (L1), and `update-user` accepts any string as `image` (L2).
- **Disabled** (404): link-based reset and verification, email change, social sign-in and its account endpoints, two-factor by email or SMS code, and the organisation writes our own API wraps (`organization/create`, `update`, `delete`, `invite-member`, `cancel-invitation`, `remove-member`, `update-member-role`, `leave`). The list is `DISABLED_AUTH_PATHS` in `apps/api/src/auth/auth.config.ts`.
- **Codes:** 6 digits, valid 5 minutes, 3 attempts, stored hashed. An account with two-factor on cannot sign in by code, and `verify-email` refuses an account that is already verified or has two-factor on; both answer like a wrong code (`INVALID_OTP`).
- **Malformed IDs:** a body or query field named `id` or `…Id` that is not a UUID answers `400 INVALID_ID`.
- **PIN sessions** may call only `get-session` (never refreshed) and `sign-out`; anything else answers `403 PIN_SESSION_FORBIDDEN` (ADR-026).
- **Limits:** §8. Better Auth's own limiter (for example 3 sign-in attempts per 10 s per IP) stores in Valkey and fails closed: with Valkey down, these endpoints answer 429.

### Language header

The console sends `x-radd-locale: en|ar` on API and auth requests. The API uses it for the language of emails it sends (codes, invitations); anything else falls back to `en` (ADR-009). It never changes response bodies.

## 3. Public (diner) endpoints — `/v1/public`

| Method & path | Purpose | Notes |
|---|---|---|
| ✅ `POST /devices` | Ensure device cookie → `{ deviceId }` | P3-T01.a, ADR-049. `200`, `no-store`. A genuine `rm_dev` keeps its ID (and its `last_seen_at` is touched); anything else gets a new UUIDv7, recorded in `diner_devices`. No `Idempotency-Key`: a second call changes nothing. With a cookie, an allowed `Origin` is required (ADR-045). A new device counts against its address: past `DINER_NEW_DEVICES_PER_MINUTE` (default 30) a minute, `429 RATE_LIMITED` with `Retry-After`, no cookie and nothing written; renewing a genuine cookie never counts (security review of Phase 3, M1). |
| ✅ `GET /restaurants/{slug}` | `{ restaurant: { id, slug, name, logo, theme, timezone, locales, defaultLocale }, menuVersion, openStatus: { isOpen, closesAt, opensAt: { day, time } } \| null }` | P3-T01.a, ADR-049. The profile is the published snapshot's, so settings reach diners at the next publish. `openStatus` is on the restaurant's clock, `null` without opening hours. Slug matched in lower case. `Cache-Control: public, max-age=15`; `404 NOT_FOUND` (`no-store`) for an unknown, malformed, draft or suspended restaurant. |
| ✅ `GET /tables/{qrToken}` | The same plus `table: { id, label, area }` (`area` a localized name or `null`), `orderingMode` and `session: { id, status, isLocked, participantCount, participants: [{ color, initial }] } \| null` (no names) | P3-T01.a, ADR-049; session summary P4-T02.a, ADR-059. `no-store`. `404 NOT_FOUND` when the restaurant is not live (checked first), `410 TABLE_INACTIVE`, `404 TABLE_NOT_FOUND` (unknown, regenerated, deleted or malformed code); refusals `no-store` and without IDs. |
| ✅ `GET /menus/{restaurantId}/versions/{version}` | Immutable snapshot (DATA_MODEL §11) | P2-T08.a, ADR-041. The **current** version only: `Cache-Control: public, max-age=31536000, immutable`, ETag = `"<snapshot_hash>"`, `304` on a matching `If-None-Match`. An older version answers `410 GONE` with `current` (the number to fetch instead; the client follows it, P3); a version that does not exist, or a restaurant that is not live, `404 NOT_FOUND`. Both are `no-store`, so a cached refusal never hides the next version. Read through `withPublic`: RLS shows no other version. |
| ✅ `GET /menu-previews/{token}` | A draft kept by the console's Preview button: `{ expiresAt, snapshot, lbpRate }` (the snapshot without `version` and `publishedAt`; `lbpRate` is the restaurant's rate when the link was made, for the second price line, P3-T03, ADR-051) | P2-T08.a, ADR-041. `no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`. `404 PREVIEW_EXPIRED` after one hour; `400` for a malformed token. The token (32 random bytes, base64url) is the only credential, masked in logged paths (ADR-019). Reads Valkey only, never tenant tables. |
| ✅ `GET /restaurants/{id}/availability` | `{ version, unavailableItemIds, unavailableOptionIds, closedCategoryIds, closedItemIds, lbpRate, at }` | P2-T09, ADR-042. `Cache-Control: public, max-age=10`. Only dishes and options of the published `version`, in menu order; closed categories and dishes from their schedules now, in the restaurant's timezone. `404 NOT_FOUND` (`no-store`) when the restaurant is not live. Deviation: `version` and `closedItemIds` added. |
| ✅ `POST /tables/{qrToken}/join` | Body `{ displayName, locale, emoji? }` → `{ session, participant, token, pendingUntil }` | P4-T02.a, ADR-059. Needs `rm_dev` (`401 DEVICE_REQUIRED`); no `Idempotency-Key` (the same phone joining again changes nothing). Opens the session if none is live (one per table, E1). `201` new person, `200` this phone's person again, `202` `pending_approval` on a locked table (turned away after 120 s with no answer). `409 ORDERING_DISABLED` in `browse_only` (waiter calls go through `/tables/{qrToken}/waiter-calls`), `409 SESSION_FULL` at 20 people in or waiting. Sets `rm_pt`. `no-store`. |
| `POST /tables/{qrToken}/waiter-calls` | Waiter call without joining | Rate-limited per device |
| ✅ `GET /sessions/{sid}/state` | Full session state (see §6) | P4-T04, ADR-061. Active only (`403 PARTICIPANT_NOT_ACTIVE`, `410 SESSION_CLOSED`); one version (session row read `FOR SHARE`). Where each phone orders on its own (group ordering off, ADR-067) it holds only this person, their lines and their rounds. `no-store`. |
| ✅ `GET /sessions/{sid}/participants/me` | `{ session, participant, pendingUntil }`, whatever this phone's status | P4-T02.a |
| ✅ `PATCH /sessions/{sid}/participants/me` | `{ displayName?, emoji?, isReady?, locale? }` → `{ session, participant, pendingUntil }` | P4-T02.a. Active only. `isReady: true` where each phone orders on its own: `409 GROUP_ORDERING_OFF` (ADR-067). |
| `POST /sessions/{sid}/participants/me/leave` | Leave | |
| ✅ `POST /sessions/{sid}/participants/{pid}/approve` / `deny` | Host lets a waiting person in, or turns them away → `{ session, participant }` | P4-T02.a. Host only (`403 HOST_ONLY`); `409 NOT_PENDING`. |
| `POST /sessions/{sid}/participants/{pid}/remove` | Host removes | Rules in GROUP_ORDERING §3.4 |
| ✅ `POST /sessions/{sid}/lock` / `unlock` | Host → the session | P4-T02.a. Host only. `409 GROUP_ORDERING_OFF` where each phone orders on its own (no host, ADR-067); so do approve and deny. |
| ✅ `POST /sessions/{sid}/items` | `{ menuItemId, variantId?, quantity, optionIds[], removedIngredientIds[], note? }` → `201 { session, item }` | P4-T05.a, ADR-062. Active participant, `Idempotency-Key` required and kept on the line, so a retry after the key's record expired still returns the first line (E12). Checked and priced by `validateOrderLine` (`@radd/shared`) against the current published menu and live 86 state; the body carries no price. `409 SESSION_NOT_OPEN` (bill asked), `409 ORDERING_DISABLED` (session or restaurant `browse_only`), `422 QTY_RANGE` (1–20), `422 NOTE_TOO_LONG` (140 characters), `409 ITEM_UNAVAILABLE` (unknown, hidden, 86, or a required choice all sold out), `409 SCHEDULE_CLOSED`, `422 OPTION_RULES` with `issues[]` (size, options, left-out ingredients). Bumps the version once; `item.upserted` to the table and staff. 60 item changes a person a minute (`429 RATE_LIMITED`). `no-store`. |
| ✅ `PATCH /sessions/{sid}/items/{itemId}` | Any of `{ variantId, quantity, optionIds, removedIngredientIds, note }` (at least one) → `{ session, item }` | P4-T05.a. Own draft only: `404 NOT_FOUND` (unknown or removed), `403 NOT_ITEM_OWNER`, `409 ITEM_NOT_DRAFT`. The whole line is checked and priced again from the menu as it is now (same codes as add). The same choices again change nothing and send nothing. |
| ✅ `DELETE /sessions/{sid}/items/{itemId}` | → `200 { session, itemId }` | P4-T05.a. Own draft only (codes as edit); `409 SESSION_NOT_OPEN` once the bill is asked. Allowed in any ordering mode. `item.removed` to the table and staff. |
| ✅ `POST /sessions/{sid}/items/{itemId}/move` | `{ toParticipantId }` → `{ session, item }` | P4-T05.a. Own draft only (codes as edit); `409 MOVE_TARGET_INVALID` unless the target is active at this table; to oneself changes nothing. A shared line gains the new owner as a sharer. `409 GROUP_ORDERING_OFF` where each phone orders on its own (ADR-067). `item.upserted`. |
| ✅ `PUT /sessions/{sid}/items/{itemId}/shares` | `{ shares:[{participantId, weight}] }` (empty = unshare) → `{ session, item }` | P4-T06, ADR-062, GROUP_ORDERING §5.2. Own draft only (codes as edit; a sharer gets `403 NOT_ITEM_OWNER`, so nobody leaves a share by themselves); `409 SESSION_NOT_OPEN` once the bill is asked; `409 GROUP_ORDERING_OFF` where each phone orders on its own (ADR-067). Weights 1–20, each person once, at most 20 (`400` otherwise); the owner must be in the split (`422 SHARE_OWNER_REQUIRED`); every sharer active at this table (`409 SHARE_TARGET_INVALID` with `participantIds`). The owner alone means unshared. Stored reduced and sorted (2 and 2 is 1 and 1): the same split again changes nothing and sends nothing. `item.upserted` with the split; audited `session_item.share`. |
| ✅ `POST /sessions/{sid}/rounds` | `{ mode:'mine'|'all_ready', confirmPriceChanges?: boolean }` → `201 { session, round, items }` | P4-T08.a, ADR-063. Active participant, `Idempotency-Key` required and kept on the round, so a retry returns the same round even after the key's record expired (E11). `mine`: the sender's own drafts (a shared line goes with its owner); `all_ready`: host only (`403 HOST_ONLY`), the drafts of every active person marked ready, never someone not ready. Every line is checked again by `validateOrderLine`; any failure blocks the send with its code (`409 ITEM_UNAVAILABLE`, `409 SCHEDULE_CLOSED`, `422 OPTION_RULES`…) plus `itemIds` and `items: [{ itemId, code }]` (E5). A changed price re-prices the line, saves it with `priceChangedFromMinor` and the flag `price_changed` (`item.upserted` to the table) and answers `409 PRICE_CHANGED` with `changes: [{ itemId, participantId, name, fromMinor, toMinor }]` and `sessionVersion`; send again with `confirmPriceChanges: true` (E6). `409 NOTHING_TO_SEND`, `409 GROUP_ORDERING_OFF` (`all_ready` where each phone orders on its own, ADR-067), `409 ORDERING_DISABLED` (`staff_entry`, `browse_only` or ordering turned off), `409 SESSION_NOT_OPEN`, `410 SESSION_CLOSED`. `diner_with_approval` → `pending_approval`; `diner_direct` → `accepted`. Bumps the version once: `round.submitted { round, items }` to the table and staff (and the kitchen when accepted) and `participant.updated` for each sender no longer ready. One send per person every 10 s (`429 RATE_LIMITED`), counted only when a round is made. Audited `order_round.submit`. `no-store`. |
| `POST /sessions/{sid}/waiter-calls` | `{ type, note? }` | 1 per type per participant per 60 s |
| `POST /sessions/{sid}/bill-request` | Request bill | |
| `GET /sessions/{sid}/bill?mode=by_person|equal` | Computed bill | |
| `POST /sessions/{sid}/payment-notes` | `{ payForParticipantIds[], methodHint? }` | Informational for staff |
| `POST /sessions/{sid}/feedback` | `{ rating 1–5, comment? }` | After close |
| `GET /receipts/{token}` | Per-person receipt | Signed token, 30 days |
| `POST /chat` | SSE chat (AI_ARCHITECTURE B5.4). Body `{ restaurantId, conversationId?, sessionId?, message, locale }` | Device cookie required. Participant token optional. |
| `POST /chat/messages/{id}/feedback` | `{ value: 1 | -1 }` | |
| ✅ `POST /events` | Batch analytics `{ restaurantId, events: [{ id, type, occurredAt, locale?, … }] }` (1 to 50) → `202 { accepted }` | P3-T07.a, ADR-056. Needs the genuine `rm_dev` cookie, else `401 DEVICE_REQUIRED`; a signed-in session is not a device. `no-store`. Takes `application/json` or a beacon's `text/plain` body (parsed as JSON); no `Idempotency-Key` (a beacon sends no headers): each event's own `id` makes a resent batch count once, and `scan` counts once per device, restaurant and local day. The envelope is strict (`400` otherwise); each event is checked alone and dropped when it is malformed, names a dish or category that is not in the current published version, is older than 24 h or more than 5 min ahead. Per type: `scan`, `menu_view`; `category_view { categoryId }`; `dish_view { dishId }`; `search { query, results }` (the query kept normalised, at most 8 words and 64 characters, words with more than 4 digits dropped); `filter { diets, avoid, maxPrice, maxSpice }` (fixed lists only); later phases' types (`add_to_cart`, `send_round`, …) take an optional `dishId`. A restaurant that is not live answers `202 { accepted: 0 }`. `429 RATE_LIMITED` with `Retry-After` past 10 requests / device / min, or past 3,000 kept events / address / min whatever devices it holds (security review of Phase 3, M2; dropped events cost nothing, and a refused batch is not kept); `503` when Valkey is down (the phone sends again). Kept events go to a Valkey stream with no IP address or user agent; the worker's `events.flush` stores them in `menu_events` every 10 s. |

## 4. Console endpoints — `/v1` (authenticated)

Every route declares its access policy: a permission action from `packages/shared/src/permissions.ts`, "any signed-in user" or public. A route without one is refused (ADR-024).
- Routes under `/restaurants/{rid}` act in the restaurant's organisation: the caller must be a member of it. A restaurant that does not exist, is deleted or belongs to an organisation the caller is not in answers `404 NOT_FOUND`, so IDs cannot be probed.
- Other routes act in the session's active organisation: `404 NOT_FOUND` without one, `403 NOT_A_MEMBER` when the caller no longer belongs to it.
- A role without the action gets `403 FORBIDDEN`; a mutation in a suspended organisation gets `403 ORG_SUSPENDED`. Services check the same rules again with the target (`assertCan`).

**Built in Phases 1 and 2.** The routes below marked ✅ exist; their exact request and response schemas are in `packages/api-client/openapi.json` (`pnpm openapi`). Unmarked routes arrive with their phase.

Error codes added in Phase 1 (`packages/shared/src/errors.ts`): `EMAIL_NOT_VERIFIED` (403), `NOT_A_MEMBER` (403), `ORG_SUSPENDED` (403), `ORG_LIMIT_REACHED` (409), `ALREADY_A_MEMBER` (409), `TWO_FACTOR_REQUIRED` (403), `DEVICE_REVOKED` (403), `PIN_LOCKED` (429, with `retryAfter` and `pinDisabled`). Better Auth's `PIN_SESSION_FORBIDDEN` and `INVALID_ID` appear only under `/v1/auth/*`.

Error codes added in Phase 2: `MENU_EMPTY` (409; publishing a menu with no visible dish), `NOTHING_TO_PUBLISH` (409; publishing a draft diners already see), `PREVIEW_EXPIRED` (404; a preview link past its hour or cancelled) and `PREVIEW_LIMIT` (409; a 21st open preview link), ADR-041. `SLUG_TAKEN` (409; the slug is in use by any restaurant, in any organisation, deleted ones included) and `SLUG_LOCKED` (409; the slug has already been changed once), ADR-037. `UPLOAD_REJECTED` (422, with a `reason`: `type_not_allowed`, `heic_not_supported`, `too_large`, `not_uploaded`, `type_mismatch` or `size_mismatch`) and `ASSET_NOT_READY` (409; attaching an asset that is not processed yet), ADR-040. `CATEGORY_NOT_EMPTY` (409, with `itemCount`; deleting a category that still has dishes without `moveItemsTo`) and `ORDER_OUT_OF_DATE` (409; a new order that does not list exactly the live categories, or a category's live dishes), ADR-038. `ALLERGENS_OUT_OF_DATE` (409; confirming an option's allergen impact when its list changed since the screen showed it), `ALLERGENS_CHANGED` (409; confirming a dish whose recipe, options or statuses changed since the screen showed it) and `ALLERGENS_INCOMPLETE` (409; confirming before all 14 allergens are set), ADR-039. `TABLE_LABEL_TAKEN` (409; another live table of the restaurant has the label) and `TABLE_HAS_LIVE_SESSION` (409; deleting or switching off a table with an open session), ADR-043.

Error codes added in Phase 3: `DEVICE_REQUIRED` (401; `POST /v1/public/events` without a genuine `rm_dev` cookie), ADR-056.

Error codes added in Phase 4 by P4-T05.a (ADR-062): `OPTION_RULES` (422, with `issues[]`), `SCHEDULE_CLOSED` (409), `QTY_RANGE` (422), `NOTE_TOO_LONG` (422), `SESSION_NOT_OPEN` (409; the bill was asked for), `NOT_ITEM_OWNER` (403), `ITEM_NOT_DRAFT` (409) and `MOVE_TARGET_INVALID` (409). `ITEM_UNAVAILABLE` and `ORDERING_DISABLED` serve too.

**Organisation and restaurants**
- ✅ `GET /me` → `{ user, session, isSuperAdmin, memberships }`. Any signed-in user, PIN sessions included. `isSuperAdmin` uses the same rule as the admin guard (ADR-027), so the console shows the admin area exactly when the API would allow it.
- ✅ `GET /organizations/current` (`org.read`)
- ✅ `POST /organizations` with `{ name }` (onboarding step 0; any verified signed-in user, not a PIN session; `Idempotency-Key`). The creator becomes owner and the new organisation becomes the session's active one. `403 EMAIL_NOT_VERIFIED`; `409 ORG_LIMIT_REACHED` at 3 owned organisations. The slug is derived from the name.
- ✅ `PATCH /organizations/current` with `{ name }` (`org.update`)
- ✅ `GET /restaurants` (`restaurant.read`, cursor pagination)
- ✅ `POST /restaurants` with `{ name, slug, defaultLocale?, baseCurrency? }` (`restaurant.create`, `Idempotency-Key`): a draft with English and Arabic plus the default language enabled. `409 SLUG_TAKEN`.
- ✅ `GET /restaurants/slug-availability?slug=` → `{ slug, available }` (`restaurant.create`): whether the slug is free in every organisation, never whose it is (ADR-037).
- ✅ `GET /restaurants/{rid}` (`restaurant.read`): every setting the console edits, the current `lbpRate` and `slugChangedAt`, and `logo` and `cover` as image views (`assetId`, `width`, `height`, `thumbhash`, and each prepared size with its public URL; P2-T02.c). An image that was deleted or is no longer ready shows as `null`.
- ✅ `PATCH /restaurants/{rid}` with any settings (`restaurant.update`, `Idempotency-Key`): profile (name, slug, description, address, city, phone, WhatsApp, Instagram, timezone, opening hours), languages, currency and charges, ordering, theme, the menu layout (`menuLayout`: `list` or `category`, ADR-050), and the logo and cover (`logoAssetId`, `coverAssetId`: an asset ID, or `null` to remove). Rules in ADR-037; a rule that spans fields is checked on the merged settings. Only changed values are written and audited. Diners see the change at the next publish, so no event is sent. `400 VALIDATION_FAILED`; `409 SLUG_TAKEN`; `409 SLUG_LOCKED` after the one slug change. A logo or cover must be a processed image of the organisation: one still processing or that failed gives `409 ASSET_NOT_READY`; one that is missing, deleted, of another organisation or not an image gives `400 VALIDATION_FAILED` on that field (ADR-040).
- ✅ `PUT /restaurants/{rid}/exchange-rate` with `{ lbpRate }` (`restaurant.update`, `Idempotency-Key`; 1 to 10,000,000 LBP per USD) → the history entry. Updates the restaurant, writes `exchange_rate_history` and emits `restaurant.settings_changed`, in one transaction; diners get the rate at once.
- ✅ `GET /restaurants/{rid}/exchange-rates` (`restaurant.read`, cursor pagination, newest first) → `{ items: [{ id, lbpRate, effectiveAt, setByUserId }], nextCursor }`
- `GET|PUT /restaurants/{rid}/faq`
- `GET|PUT /restaurants/{rid}/glossary`
- `GET|PATCH /restaurants/{rid}/ai-settings`

**Assets** (ADR-040; all need `assets.manage`, i.e. owner or manager, in the active organisation)
- ✅ `POST /assets/presign` with `{ kind, mime, bytes, filename }` (`Idempotency-Key`) → `201 { assetId, uploadUrl, method: 'PUT', headers, expiresAt }`. Creates a `pending` asset. The link is valid for 10 minutes and only for a PUT of exactly the declared type and size, sent with `headers`. Kinds: `image` (JPEG, PNG, WebP; 10 MB), `pdf` (20 MB), `spreadsheet` (XLSX or `text/csv`; 5 MB). `422 UPLOAD_REJECTED` with `type_not_allowed`, `heic_not_supported` or `too_large`.
- ✅ `POST /assets/{id}/complete` (`Idempotency-Key`) → `200` the asset. Checks the stored file's size and type and queues `image.process`; safe to repeat. `422 UPLOAD_REJECTED` with `not_uploaded`, or `size_mismatch` / `type_mismatch` (the stored file is deleted; upload again).
- ✅ `GET /assets/{id}` → `{ id, kind, status: 'pending'|'ready'|'failed', mime, bytes, width, height, thumbhash, variants: [{ format, width, url }], failureReason, originalFilename, createdAt }`; the console polls it after `complete`. The worker makes `variants` (AVIF and WebP at 320, 640 and 1280 px, never wider than the original) and sets `failureReason` when it fails a file: `missing`, `size_mismatch`, `type_mismatch` (the bytes are not the declared type), `too_large` (over the size limit or 100 megapixels), `unreadable` (corrupt or cut short) or `processing_failed` (it gave up after retries; upload again). Another organisation's asset answers `404 NOT_FOUND`.

**Menu** (ADR-038; reads need `menu.read`, writes `menu.edit` (owner or manager) and an `Idempotency-Key`; every write is audited)
- ✅ `GET /restaurants/{rid}/menu` — the editable draft: `{ restaurantId, defaultLocale, enabledLocales, baseCurrency, categories, items, kitchenStations }`, categories in menu order with `itemCount`, `items` every live dish of a live category (by category in menu order, then position), stations with `categoryCount` and `itemCount`, and `modifierGroups`, the restaurant's groups of options (P2-T05).
- ✅ `POST /restaurants/{rid}/categories` with `{ name, isVisible?, availabilitySchedule?, kitchenStationId? }` → `201` the category, at the end. `name` needs the restaurant's default language (`400` on `name.<locale>`); `availabilitySchedule` is `null` (always offered) or 1 to 14 windows `{ days: 0–6 (0 = Sunday), from: 'HH:MM', to: 'HH:MM' }`, an end before the start running past midnight; the station must be one of the restaurant's.
- ✅ `PATCH /restaurants/{rid}/categories/{id}` with any of those fields (at least one); a name replaces the whole name. An unchanged save writes nothing.
- ✅ `DELETE /restaurants/{rid}/categories/{id}[?moveItemsTo={categoryId}]` → `204`. Soft delete. A category with dishes needs `moveItemsTo`, another live category of the restaurant (`400` otherwise), which takes its live dishes at its end in their order; without it `409 CATEGORY_NOT_EMPTY` with `itemCount`.
- ✅ `PUT /restaurants/{rid}/categories/order` with `{ ids[] }` (every live category exactly once) → the categories in their new order. `409 ORDER_OUT_OF_DATE` when the list is not exactly the live categories.
- ✅ `GET /restaurants/{rid}/kitchen-stations` → `{ items: [{ id, name, position, categoryCount, itemCount }] }`
- ✅ `POST /restaurants/{rid}/kitchen-stations` with `{ name }` (up to 40 characters, any one language) → `201` the station; `PATCH /restaurants/{rid}/kitchen-stations/{id}` with `{ name }` renames it.
- ✅ `DELETE /restaurants/{rid}/kitchen-stations/{id}` → `204`. Clears the station from the restaurant's categories and dishes, then deletes it.
- ✅ `POST /restaurants/{rid}/items` with `{ categoryId, name, basePriceMinor?, description?, imageAssetId?, isAvailable?, isVisible?, availabilitySchedule?, spiceLevel? (0–3), calories?, prepMinutes?, dietTags?, itemTags?, kitchenStationId?, variants?[] }` → `201` the dish, at the end of its category, with 14 allergens `unknown` and unconfirmed. A dish (ADR-038): `{ id, restaurantId, categoryId, name, description, position, basePriceMinor, variants: [{ id, name, priceMinor, position, isDefault }], imageAssetId, image, isAvailable, isVisible, availabilitySchedule, spiceLevel, calories, prepMinutes, dietTags, itemTags, kitchenStationId, allergensConfirmedAt, allergensNeedReview, contentVersion, createdAt, updatedAt }`. Prices are integer minor units of the restaurant's `baseCurrency`. `400` when: the name lacks the default language; a price is 0 (or, tagged `free`, not 0) or above $100,000 / 1,000,000,000 LBP; sizes lack a default-language name, share a name, or have no single default; the category, station or photo is not the restaurant's (a photo not yet processed answers `409 ASSET_NOT_READY`). With `variants`, the base price defaults to 0 and is ignored.
- ✅ `GET /restaurants/{rid}/items/{id}` (`menu.read`) → the dish.
- ✅ `PATCH /restaurants/{rid}/items/{id}` with any of those fields (at least one) → the dish. Text replaces the whole field. `variants` (each kept size with its `id`) replaces the sizes in the same save, and the price rule is checked on the dish as it will be, so a dish with sizes can become a free one in one save (P2-T04.b). A new `categoryId` puts the dish at that category's end. A new `description` clears the allergen confirmation (ADR-039). An unchanged save writes nothing.
- ✅ `DELETE /restaurants/{rid}/items/{id}` → `204`. Soft delete.
- ✅ `PUT /restaurants/{rid}/items/{id}/variants` with `{ variants: [{ id?, name, priceMinor, isDefault }] }` (up to 20, in menu order) → the dish. Replaces the list: a size with its `id` is kept, one without is new, one left out is soft-deleted; an empty list means one price. `400` on `variants.N.id` for a size that is not the dish's.
- ✅ `PATCH /restaurants/{rid}/items/{id}/availability` with `{ isAvailable }` (`menu.availability`: owner, manager and staff) → the dish. The 86 switch (P2-T09, ADR-042): audited, sends `menu.availability_changed` and retires the cached availability, with no publish. Switching to the current state changes nothing.
- ✅ `PATCH /restaurants/{rid}/modifier-options/{id}/availability` with `{ isAvailable }` (`menu.availability`) → the option's group. The same switch for an extra (`menu.modifier_option.availability`). Bulk `86`/`un86`, a dish save that changes `isAvailable` and a group save that switches options send the event too.
- ✅ `PUT /restaurants/{rid}/categories/{id}/items/order` with `{ ids[] }` (every live dish of the category exactly once) → `{ items }` in the new order. `409 ORDER_OUT_OF_DATE` when the list is not exactly those dishes.
- ✅ `POST /restaurants/{rid}/items/bulk` with `{ ids[] (1–500), action: 'hide'|'show'|'86'|'un86'|'move', categoryId? }` (`categoryId` with `move` only) → `200 { items }`. Every ID must be a live dish of the restaurant (`400` on `ids.N`). `move` puts the dishes at the end of `categoryId` in the order given; one already there stays.
- Deviation (ADR-038): the dish routes keep `/restaurants/{rid}` in front, like the rest of the menu, where this list first had `/items/{id}/…`. The routes below follow the same pattern.
- ✅ Dishes carry `ingredients` (`[{ id, name, position, isKey, isRemovable }]`, in order) and `modifierGroupIds` (in the order diners see the groups); both are also accepted by the dish `POST` and `PATCH`, so the dish drawer saves everything in one request (P2-T05, P2-T06).
- ✅ `PUT /restaurants/{rid}/items/{id}/ingredients` with `{ ingredients: [{ id?, name, isKey, isRemovable }] }` (up to 50, in order) → the dish. Replaces the list: one with its `id` is kept (a diner's "no onions" names it), one without is new, one left out is removed. Names need the default language and differ in every language.
- ✅ `PUT /restaurants/{rid}/items/{id}/modifier-groups` with `{ groupIds[] }` (up to 20 live groups of the restaurant, each once, in the order diners see them) → the dish.
- ✅ `GET /restaurants/{rid}/modifier-groups` (`menu.read`) → `{ items: [{ id, name, minSelect, maxSelect, position, options: [{ id, name, priceDeltaMinor, position, isDefault, isAvailable, addsAllergens, addsAllergensConfirmedAt }], itemCount, … }] }`.
- ✅ `POST /restaurants/{rid}/modifier-groups` with `{ name, minSelect? (default 0), maxSelect? (default 1), options: [{ name, priceDeltaMinor (≥ 0), isDefault, isAvailable, addsAllergens }] }` → `201` the group, at the end. Rules (`modifierGroupIssues`): `max ≥ 1`, `min ≤ max` (`min_above_max`), at least `max(1, min)` options (`too_few_options`), no more defaults than `max` (`too_many_defaults`), option names in the default language and different, each extra price within the currency's limit.
- ✅ `PATCH /restaurants/{rid}/modifier-groups/{id}` with any of `name`, `minSelect`, `maxSelect`, `options` (at least one) → the group. `options` replaces the list as the ingredients do: kept by `id`, new without, left out soft-deleted. The rules are checked on the group as it will be.
- ✅ `DELETE /restaurants/{rid}/modifier-groups/{id}` → `204`. Soft-deletes the group and its options and takes it off its dishes.
- ✅ `POST /restaurants/{rid}/modifier-options/{id}/confirm-allergens` with `{ addsAllergens }` (`allergens.confirm`) → `200` the group. The body is the list the owner saw; if the option's list is different now, `409 ALLERGENS_OUT_OF_DATE`. Confirming an option already confirmed changes nothing.
- Changing an option's `addsAllergens` needs `allergens.edit` as well as `menu.edit`, and clears that option's confirmation. Any change to a dish's description, ingredients or groups, or to the options of a group it has, clears the dish's allergen confirmation when it changes what that confirmation vouched for (ADR-039), with a `menu.item.allergens_invalidated` audit entry per dish.
- Deviation (ADR-038): options are edited with their group, in one save, not through `POST|PATCH|DELETE /modifier-groups/{gid}/options[/{id}]`; and the confirm route keeps `/restaurants/{rid}` in front like the rest of the menu.
- ✅ Allergens (P2-T07.a, ADR-039): owners and managers only. Reading needs `allergens.edit` (staff and kitchen never read the drafts), confirming `allergens.confirm`. A dish's allergens: `{ itemId, categoryId, name, allergens: [{ allergen, status, statusSetAt, notes, confirmedAt, suggestion: { status, source, reason, confidence } | null }] (the 14, in ALLERGEN_SAFETY §1 order), allSet, confirmed, allergensConfirmedAt, allergensNeedReview, allergensLastConfirmedAt, contentVersion, basisHash }`. `allSet` means all 14 were chosen explicitly; `confirmed` means the confirmation stands (confirmed, not flagged, 14 rows confirmed, fingerprint unchanged), which is exactly when diners will see the statuses after the next publish. `allergensLastConfirmedAt` (P2-T07.b) is the last confirmation, kept when a change clears it: set while `confirmed` is false means "needs re-confirmation"; the dish view carries it too. Every status or note save moves the dish's `contentVersion`.
- ✅ `GET /restaurants/{rid}/items/{id}/allergens` → the dish's allergens.
- ✅ `PUT /restaurants/{rid}/items/{id}/allergens` with `{ statuses?: { [code]: status }, notes?: { [code]: { en?, ar?, fr? } | null } }` (at least one entry; notes up to 300 characters) → the dish's allergens. Partial: only the allergens named change. A status sent counts as chosen, `unknown` included; `null` removes a note. Never confirms; a change clears a standing confirmation (audited as `allergens.update`).
- ✅ `POST /restaurants/{rid}/items/{id}/allergens/confirm` with `{ acknowledgement: true, basisHash }` (the `basisHash` the screen showed) → `200` the dish's allergens, confirmed. `409 ALLERGENS_CHANGED` when the dish changed since (recipe, options, statuses or notes); `409 ALLERGENS_INCOMPLETE` with `missing: [code]` while a status was never chosen. Audited as `allergens.confirm` with the 14 statuses before and after. Confirming a standing confirmation changes nothing. The options on the dish are confirmed on their own (`…/modifier-options/{id}/confirm-allergens`); a dish can be confirmed before them.
- ✅ `GET /restaurants/{rid}/allergens/matrix[?filter=needs_confirmation|confirmed|has_unknown]` → `{ items: [dish's allergens], counts: { dishes, confirmed, needsConfirmation, hasUnknown } }`: every live dish in menu order, filtered; the counts cover every dish.
- ✅ `POST /restaurants/{rid}/allergens/bulk-set` with `{ itemIds[] (1–500), allergen, status }` → `200 { items }` in menu order. One allergen on the selected dishes; never confirms. Every ID must be a live dish of the restaurant (`400` on `itemIds.N`).
- ✅ `POST /restaurants/{rid}/allergens/suggest` with `{ itemIds[] (1–500) }` → `200 { items }`. Stores suggestions in `suggestion`, never in `status`. A stub that suggests nothing until P6-T05 (AI suggestions).
- Deviation (ADR-039): there is no per-dish `POST /items/{id}/allergens/suggest` (the list route takes one ID too), and the suggest route answers at once; P6-T05 decides whether AI suggestions become a job.
- `POST /restaurants/{rid}/translate` with `{ itemIds?[], categoryIds?[], targetLocales[] }` (AI, async)
- ✅ Preview and publish (P2-T08.a, ADR-041). A version: `{ id, version, snapshotHash, stats: { items, categories, unconfirmedAllergenItems, missingTranslations }, publishedAt, publishedByUserId, current }`. A diff: `{ layout: { from, to } | null, added: [{ id, name }], removed: [{ id, name }], priceChanges: [{ id, name, variantId, variantName, from, to }] }` in menu order; `layout` names a new menu layout (ADR-050) and is null when it stays, and before the first publish.
- ✅ `POST /restaurants/{rid}/menu/publish` (`menu.publish`: owner or manager, `Idempotency-Key`) → `200 { version, previousVersion, stats, diff }`. Runs in the request, in its own `repeatable read` transaction (ARCHITECTURE §6.5); The first publish makes a draft restaurant `live`; a suspended one stays suspended. `409 MENU_EMPTY` when no visible dish is left in a visible category; `409 NOTHING_TO_PUBLISH` (with the current version in `detail`) when the draft is what diners already see, the owner's decision of 2026-12-10, so of two simultaneous publishes of one change the second is refused. Dishes whose allergen confirmation does not stand publish as "Not confirmed — ask staff", and missing translations are published as they are: both are warnings, counted in `stats` (ALLERGEN_SAFETY §3.9). Audited as `menu.publish`; emits `menu.published { version }` on the public and staff rooms. After the commit the cached pointer is cleared and the diner is asked to revalidate; neither can fail the publish.
- ✅ `GET /restaurants/{rid}/menu/draft` (`menu.read`) → `{ restaurantStatus, current: version | null, draft: { snapshotHash, stats, diff, requiredChoiceSoldOut }, unpublishedChanges }`: what publishing now would change, for the publish bar and dialog (P2-T08.b). `unpublishedChanges` compares content hashes, so a change undone leaves nothing to publish. `requiredChoiceSoldOut` (P4-T09.c, ADR-052) lists `{ id, name, groups: [{ id, name }] }` for each dish of the draft that diners cannot order now because a required group has fewer options switched on than it needs (dishes switched off themselves are left out); an 86 is live state, so it never makes `unpublishedChanges` true. Deviation: this replaces the planned `GET …/menu/preview-snapshot`; the preview itself is the next route.
- ✅ `POST /restaurants/{rid}/menu/previews` (`menu.edit`, `Idempotency-Key`) → `201 { id, token, createdAt, expiresAt, createdByUserId }`. Builds the draft as it would publish now and keeps it in Valkey for one hour; the diner's `/preview/{token}` page reads it through `GET /v1/public/menu-previews/{token}`. Publishes nothing. The token is in this answer only. At most 20 open links per restaurant (`409 PREVIEW_LIMIT`). Audited as `menu.preview.create`.
- ✅ `GET /restaurants/{rid}/menu/previews` (`menu.edit`) → `{ items: [{ id, createdAt, expiresAt, createdByUserId }] }`: the open links, newest first, without their tokens.
- ✅ `DELETE /restaurants/{rid}/menu/previews/{id}` (`menu.edit`, `Idempotency-Key`) → `204`. Cancels the link at once: its draft is deleted, so the link answers `404 PREVIEW_EXPIRED`. Also `204` for a link already expired or cancelled (nothing audited then). Audited as `menu.preview.cancel`. The owner's decision of 2026-12-10: a preview link can always be cancelled.
- ✅ `GET /restaurants/{rid}/menu/versions[?cursor=&limit=]` (`menu.read`, cursor pagination, newest first; the cursor is a version number) → `{ items: [version], nextCursor }`.
- `GET /restaurants/{rid}/menu/export?format=json|csv`

**Imports**
- `POST /restaurants/{rid}/imports` with `{ assetIds[], options }`
- `GET /imports/{id}`
- `PATCH /imports/{id}/draft` (save edits)
- `POST /imports/{id}/pages/{pageId}/retry`
- `POST /imports/{id}/apply`
- `POST /imports/{id}/cancel`

**Tables** (P2-T10.a, ADR-043; every route `tables.manage`: owner or manager; writes take an `Idempotency-Key`)
- ✅ `GET /restaurants/{rid}/tables` → `{ areas: [{ id, name, position, tableCount }], tables: [{ id, areaId, label, seats, qrToken, isActive, position, hasLiveSession, createdAt, updatedAt }] }`: areas in order, tables by area, then position and label.
- ✅ `POST /restaurants/{rid}/areas` with `{ name }` (localized, at most 40 characters) → `201` area, at the end. `PATCH /restaurants/{rid}/areas/{id}` renames. `DELETE /restaurants/{rid}/areas/{id}` → `204`; its tables stay, without an area.
- ✅ `POST /restaurants/{rid}/tables` with `{ label (1–20), seats? (1–99), areaId?, isActive? }` → `201` table with a new token. `PATCH /restaurants/{rid}/tables/{id}` changes any of those. `409 TABLE_LABEL_TAKEN` when another live table of the restaurant has the label; `400` on `areaId` for an area that is not the restaurant's. Deactivating a table whose session is open or waiting for its bill is `409 TABLE_HAS_LIVE_SESSION`, and so is `DELETE /restaurants/{rid}/tables/{id}` (→ `204` otherwise). Audited without the token.
- ✅ `POST /restaurants/{rid}/tables/{id}/regenerate-qr` → `200` table with a new token; codes already printed stop working at once.
- ✅ `GET /restaurants/{rid}/tables/{id}/qr.svg` → `image/svg+xml`, `no-store`: the code for `{DINER_PUBLIC_URL}/t/{token}`, error correction M, 4-module quiet zone.
- ✅ `GET /restaurants/{rid}/tables/qr.pdf?layout=a6|a4x4&tableIds=a,b` → `application/pdf`, `attachment; filename="tables-qr-{layout}.pdf"`, `no-store`. `a6` (default) is one tent per page, `a4x4` four per A4 page. Without `tableIds`, every active table in floor order; with it, those tables (at most 200, inactive ones too); an unknown or deleted table is `400` on `tableIds`; no table to print is `409 CONFLICT`. The logo prints once its PNG copy exists (queued when the logo is attached).
- Deviation (ADR-043): the table routes keep `/restaurants/{rid}` in front (planned as `/tables/{id}/…`), and the floor list is added.
- Deviation (ADR-064): the floor's routes keep `/restaurants/{rid}` in front too. A shared tablet's PIN session calls them through the console's own address, which relays exactly these four (ADR-026), and the eight of a table's detail (P4-T09.b).

**Staff and floor**
- ✅ `GET /restaurants/{rid}/live` — tables with session summaries, pending rounds, open calls, bill requests. As built (P4-T09.a, ADR-064): `{ at, areas, tables: [{ id, label, areaId, seats, session: { id, status, version, orderingMode, groupOrdering, isLocked, openedAt, billRequestedAt, participantCount, waitingCount, pendingRoundCount, oldestPendingAt, openCallCount } | null }], pendingRounds: [{ round, sessionId, sessionVersion, tableId, tableLabel, groupOrdering, people, items }] }`, oldest round first; a pending line whose dish or option is switched off now has the flag `unavailable`. `session.read`; `no-store`.
- ✅ `GET /sessions/{sid}` — staff view of the full state. As built (P4-T09.b, ADR-064): `GET /restaurants/{rid}/sessions/{sid}` → `{ at, table: { id, label }, session (the state's session with `billRequestedAt`), participants, items, rounds, freeTables: [{ id, label }] }`; `session.read`; `no-store`. With it, ✅ `GET /restaurants/{rid}/live/menu` → `{ menu: <published snapshot> | null, unavailable: { itemIds, optionIds } }` for the dish picker.
- `POST /sessions/{sid}/participants` with `{ displayName }` (guest without phone). As built (P4-T09.b): ✅ `POST /restaurants/{rid}/sessions/{sid}/guests` → `201 { session, participant }` (`addedByStaff`, no device, never host; `409 SESSION_FULL`); `session.guest.create`.
- `POST /sessions/{sid}/participants/{pid}/remove`
- `POST /sessions/{sid}/participants/merge` with `{ fromId, intoId }`
- `POST /sessions/{sid}/items` with `{ participantId, …, hold?: boolean }`. As built (P4-T09.b): ✅ `POST /restaurants/{rid}/sessions/{sid}/items` with `{ participantId, menuItemId, variantId?, quantity, optionIds, removedIngredientIds, note? }` → `201 { session, round, item }`: checked like a diner's line (actor staff), accepted at once in a round of its own and sent to the kitchen; no `hold` yet; the key is kept on the line; `session.item.manage`.
- `PATCH /session-items/{id}` (qty / options / note while pending). As built (P4-T09.a): ✅ `PATCH /restaurants/{rid}/session-items/{id}` with `{ quantity }` only (1–20), while the line is `pending_approval` (`409 ITEM_NOT_PENDING`), and ✅ `POST /restaurants/{rid}/session-items/{id}/remove` (`409 ROUND_LAST_LINE` for a round's last pending line); `round.decide`.
- ✅ `POST /session-items/{id}/move` and ✅ `PUT /session-items/{id}/shares`. As built (P4-T09.b): `POST /restaurants/{rid}/session-items/{id}/move` `{ toParticipantId }` and `PUT /restaurants/{rid}/session-items/{id}/shares` `{ shares }` → `200 { session, item }` for any line still on the order (`409 ITEM_NOT_LIVE`, `MOVE_TARGET_INVALID`, `SHARE_TARGET_INVALID`; sharing at a table of phones on their own `409 GROUP_ORDERING_OFF`); `session.item.manage`.
- ✅ `POST /session-items/{id}/void` with `{ reason }`. As built (P4-T09.b): `POST /restaurants/{rid}/session-items/{id}/void` → `200 { session, item }` (`voidedReason` on the line); an `accepted` line with `item.void.before_preparing`, a started one only with `item.void.any` (`403 VOID_NEEDS_MANAGER`), anything else `409 ITEM_NOT_VOIDABLE`.
- ✅ `POST /rounds/{id}/decide` with `{ decisions:[{itemId, accept:boolean, reason?}], kitchenNote? }`. As built (P4-T09.a, ADR-064): `POST /restaurants/{rid}/rounds/{id}/decide` → `200 { session, round, items }`; one decision for every pending line (`409 ROUND_OUT_OF_DATE` with `itemIds` otherwise), a reason (1–140) for each refused one, `409 ROUND_ALREADY_DECIDED`, `410 SESSION_CLOSED`; `round.decided` to the table (the sender only at a table of phones on their own), staff and, when anything was accepted, the kitchen.
- `PATCH /session-items/{id}/status` with `{ status:'preparing'|'ready'|'served' }`
- `POST /waiter-calls/{id}/ack`
- `POST /waiter-calls/{id}/resolve`
- ✅ `POST /sessions/{sid}/transfer` with `{ toTableId }`. As built (P4-T09.b): `POST /restaurants/{rid}/sessions/{sid}/transfer` with `{ tableId }` → `200 { session, table }`; a table switched off, gone or with a live session is `409 TABLE_NOT_FREE`; `session.transferred` to the session and staff; `session.transfer`.
- `POST /sessions/{sid}/merge` with `{ otherSessionId }` (manager)
- `POST /sessions/{sid}/reopen` (staff for a `bill_requested` session; manager for a closed one, GROUP_ORDERING §3.1 and E10)

**Bills and payments**
- `GET /sessions/{sid}/bill?mode=`
- `PUT /sessions/{sid}/split-mode` with `{ mode, customAmounts? }`
- `POST /sessions/{sid}/discounts` (manager)
- `DELETE /discounts/{id}` (manager)
- `POST /sessions/{sid}/payments` with `{ method, allocations[], tipMinor, tendered[], changeGiven[], externalReference? }`
- `POST /payments/{id}/void` with `{ reason }` (manager)
- `POST /sessions/{sid}/close` with `{ force?: boolean, reason? }`
- `GET /sessions/{sid}/receipt.pdf`
- `GET /restaurants/{rid}/reports/daily?date=` (+ `.csv`)

**Kitchen**
- ✅ `GET /restaurants/{rid}/kitchen?stationId=` — accepted, preparing and ready items grouped by round and table. As built (P4-T10, ADR-064): `kitchen.read` → `{ at, stations: [{ id, name }], tickets: [{ roundId, roundNumber, sessionId, tableId, tableLabel, acceptedAt, kitchenNote, lines: [{ id, participantId, name, variantName, quantity, optionsSnapshot, removedIngredients, note, status, statusChangedAt, personName, personColor, kitchenStationId }] }] }`, live tables only, oldest accepted first (`acceptedAt` is staff's yes, or the send where nobody approves); no prices; with `stationId`, that station's lines only. `no-store`.
- ✅ `POST /restaurants/{rid}/session-items/{id}/kitchen-status` with `{ from, to }` (`accepted`, `preparing`, `ready`; `kitchen.bump`; `Idempotency-Key`) → `200 { session, item }`: the kitchen's tap, forwards or back one step. `409 ITEM_STATUS_CHANGED` with `currentStatus` when the line is no longer `from` (nothing changes); `409 ITEM_NOT_IN_KITCHEN`; `410 SESSION_CLOSED`. Audited `session_item.kitchen_status`.
- ✅ `POST /restaurants/{rid}/rounds/{id}/bump` with `{ stationId? }` (`kitchen.bump`) → `200 { session, items }`: the round's lines still `accepted` or `preparing` (that station's, if named) become `ready`, one version; `409 NOTHING_TO_BUMP`. Audited `order_round.bump`.
- ✅ `POST /restaurants/{rid}/session-items/{id}/served` (`kitchen.bump`, floor staff too) → `200 { session, item }`: a `ready` line is served (`409 ITEM_NOT_READY` with `currentStatus` otherwise). Audited `session_item.serve`.
- Each change: `item.upserted` to the table (the person's room at a table of phones on their own), staff and the kitchen. `GET …/live` (the floor) gains `readyLines`: `[{ item, sessionId, tableId, tableLabel, roundNumber, personName, readyAt }]`, oldest ready first.

**Insights**
- `GET /restaurants/{rid}/insights/overview?from&to`
- `GET /restaurants/{rid}/insights/dishes?from&to`
- `GET /restaurants/{rid}/insights/questions?from&to` — topics, gaps
- `GET /restaurants/{rid}/insights/reports`
- `GET /restaurants/{rid}/conversations?filter=flagged|allergen|unanswered&cursor=`
- `GET /conversations/{id}`
- `POST /restaurants/{rid}/assistant/test` — owner test chat (SSE), uses draft or published (`?menu=draft|published`)

**Team**
- ✅ `GET /organizations/current/members` (`team.read`, cursor pagination). Never includes PIN hashes; says `hasPin` and `pinDisabled` (P2-T11).
- ✅ `POST /invitations` with `{ email, role: 'manager'|'staff'|'kitchen' }` (`team.invite.staff`; inviting a manager also needs `team.invite.manager`, owner only; `Idempotency-Key`). Wraps Better Auth's invitation; the email goes through the `notify.email` queue in the inviter's language (`x-radd-locale`). Valid 7 days; inviting the same address again replaces the earlier invitation. `409 ALREADY_A_MEMBER`; `403 ORG_SUSPENDED`. The invitee accepts on the console (`/accept-invitation/{id}`) with the invited, verified address.
- ✅ `PATCH /members/{id}` with `{ role?, displayName? }` (at least one; `role` is `manager`, `staff` or `kitchen`, never `owner`; `displayName` 1–60 characters or `null` to clear). Needs `team.member.update` on the target and, for a new role, `team.role.change` (owners manage managers, staff and kitchen; managers staff and kitchen; nobody changes an owner or themselves). Returns `{ role, displayName, hasPin, pinDisabled }`. A role change ends the member's PIN sessions in this organisation; a member made manager loses their PIN (ADR-044).
- ✅ `PUT /members/{id}/pin` with `{ pin }` and ✅ `DELETE /members/{id}/pin` (`team.pin.set`; only for staff and kitchen members the caller manages; `204`). 4–6 digits; weak patterns (`0000`, `1234`, `1212`) are refused. A new PIN clears a lock and re-enables a disabled PIN.
- ✅ `DELETE /members/{id}` (`team.remove`, the same rules; `204`): removes the member and ends their sessions in this organisation, PIN sessions included; sessions in other organisations stay (ADR-044).
- ✅ `DELETE /invitations/{id}` (`team.invite.staff`; a manager's invitation needs `team.invite.manager`, owner only; `204`): withdraws a pending invitation, so its link stops working. Unknown, another organisation's, or no longer pending: `404`. Pending invitations are read through Better Auth's `organization/list-invitations` (ADR-044).
- ✅ `GET /staff-devices/{id}/members` (public; needs the device's own cookie, otherwise the same `403 FORBIDDEN` as a refused switch; `403 DEVICE_REVOKED`) → `{ device: { id, name, restaurantId }, members: [{ id, name, role, pinDisabled }] }`: the organisation's staff and kitchen members with a PIN, by the name staff screens show. No email or user ID. For the console's `/switch` page (ADR-044).
- ✅ `POST /restaurants/{rid}/staff-devices` with `{ name }` (`devices.manage`, `Idempotency-Key`): registers the calling browser as a shared tablet. The device token is set in a host-only HttpOnly cookie on `Path=/` (`__Host-radd_device` over HTTPS, `radd_device` over HTTP) and never appears in the body; a replay returns the device without setting a cookie. The console calls this route, the members list and the switch through its own address, which relays them here, so the browser keeps the cookie on the console's host (ADR-026, amended in P2-T11.c).
- ✅ `GET /restaurants/{rid}/staff-devices` (`devices.manage`, cursor pagination; revoked devices included)
- ✅ `DELETE /staff-devices/{id}` (`devices.manage`): revokes the device and ends every session opened on it. Returns the device.
- ✅ `POST /staff-devices/{id}/switch` with `{ memberId, pin }` (public; needs the device's own cookie) → `{ memberId, organizationId, restaurantId, expiresAt }` and a session cookie. Signs out whoever used the tablet before. Every refusal is the same `403 FORBIDDEN`, except `403 DEVICE_REVOKED`, `429 PIN_LOCKED` (5 failures in a row lock for 5 min; 15 in a day disable the PIN, `pinDisabled: true`), `429 RATE_LIMITED` (30 attempts per device per minute) and `503` when Valkey is down (ADR-026). A request without this device's cookie is refused before any PIN is checked or counted, so it cannot use up the device's 30. With a registered device cookie and no signed-in user, this route and the members list count against the device's own 300-a-minute limit, not the caller's address (security review of Phase 2).

**Notifications**
- `GET|PUT /me/notification-optins`
- `POST /me/notification-optins/whatsapp/verify` (OTP via WhatsApp template)

**Subscription (owner view)**
- `GET /organizations/current/subscription`
- `GET /organizations/current/usage`

## 5. Admin endpoints — `/v1/admin` (super admin + 2FA)

Everyone who is not a super admin gets `403 FORBIDDEN`, the same answer as any forbidden route; an allowlisted admin without a TOTP check on this session in the last 12 hours gets `403 TWO_FACTOR_REQUIRED` (ADR-027). Admin routes use the `app_admin` database pool and audit every change as `super_admin`.

- ✅ `GET /orgs?search=` (cursor pagination) → `{ id, name, slug, plan, status, memberCount, createdAt }`
- ✅ `GET /orgs/{id}`
- ✅ `PATCH /orgs/{id}` with `{ status?: 'active'|'suspended', plan? }`
- ✅ `/queues` — Bull Board (raw Fastify routes behind the same rule; changes need the API's own `Origin` and are audited)
- `POST /orgs/{id}/subscription-payments`
- `GET /usage?period=`
- `GET|PUT /feature-flags`
- `POST /orgs/{id}/impersonate` — read-only session for 30 min, audited
- `PUT /system/ai` with `{ enabled, monthlyBudgetUsd }`

## 6. Session state DTO (`GET /public/sessions/{sid}/state`)

```jsonc
{
  "session": { "id","status","version","isLocked","hostParticipantId","orderingMode","splitMode","lbpRateSnapshot","openedAt" },
  "me": { "participantId": "…" },
  "participants": [ { "id","displayName","color","emoji","role","status","isReady","online","joinedAt","addedByStaff": false } ],
  "items": [ { "id","participantId","menuItemId","variantId","quantity","optionIds","removedIngredientIds","note",
               "unitPriceMinor","optionsPriceMinor","lineTotalMinor","name","optionsSnapshot","status","roundId",
               "shares":[{"participantId","weight"}],"flags":["unavailable"|"price_changed"],
               "priceChangedFromMinor","rejectionReason" } ],
  "rounds": [ { "id","number","status","submittedAt","decidedAt","rejectionReason" } ],
  "waiterCalls": [ { "id","type","status","createdAt" } ],
  "billSummary": { "totalMinor","paidMinor","dueMinor","currency" }
}
```

✅ P4-T04, ADR-061 (`sessionStateSchema`). `participants` lists everyone but people removed or turned away, in joining order; `online` is a ping in the last 60 s. `items` leaves out removed lines, ordered by ID. `billSummary` is `null` until Phase 5. `flags` carries `price_changed` while a line waits for its new price to be confirmed (P4-T08.a, with `priceChangedFromMinor`); `unavailable` is worked out on the phone from the live sold-out sets (P4-T05.b). Each line also has `rejectionReason` (staff's reason for that line, P4-T09.a).

## 7. Socket.IO

- **Connection.** Endpoint `wss://api.<domain>/socket.io`.
- **Namespaces:**
  - `/diner`, two handshake shapes, both with the genuine `rm_dev` device cookie sent by the browser and an `Origin` (when sent) that is the diner's:
    - ✅ `{ restaurantId }` for public availability (P3-T09, ADR-053). Checks, in order: `Origin`, the device cookie, the auth shape, 30 connections / device / min, a live restaurant. Joins `restaurant:{rid}:public` only.
    - ✅ `{ token }`, the participant token from the join answer (P4-T03.a, ADR-060). Checks, in order: `Origin`, the device cookie, the auth shape, a genuine unexpired token given to this same device, the same 30 / device / min, and the person's standing now. Joins `session:{sid}` and `restaurant:{rid}:public`. Someone still waiting for the host's yes is refused (`PARTICIPANT_PENDING`) and connects once let in. The socket is dropped when the token expires, and the person's standing is read again every 5 minutes.
  - ✅ `/staff` — `{ restaurantId }` with the console's cookies (P4-T03.a, ADR-060). Checks, in order: `Origin` (when sent) is the console's, the auth shape, a signed-in member read as on every HTTP route (a shared tablet's PIN session only with its device cookie), 30 connections / member / min, membership of the restaurant's organisation (a PIN session: only its device's), and a role that sees the floor or the kitchen. Joins `restaurant:{rid}:staff` with `session.read` and `restaurant:{rid}:kitchen` with `kitchen.read`; a kitchen member gets the kitchen room only. Re-checked every 5 minutes. A tablet with a PIN session connects through the console's own address, `https://app.<domain>/socket.io` with `transports: ['polling']` and `addTrailingSlash: false`, which relays long-polling only.
  - A refusal's `data.code` is one of `REALTIME_REFUSALS`: `ORIGIN_NOT_ALLOWED`, `DEVICE_REQUIRED`, `HANDSHAKE_INVALID`, `RESTAURANT_NOT_FOUND` (on `/staff`: also not a member), `RATE_LIMITED`, `UNAVAILABLE`, `PARTICIPANT_TOKEN_REQUIRED`, `PARTICIPANT_PENDING`, `PARTICIPANT_NOT_ACTIVE`, `SESSION_CLOSED`, `UNAUTHENTICATED`, `FORBIDDEN`. A socket the server drops sees the disconnect reason `io server disconnect` and re-reads over REST to learn why.
  - The main namespace `/` refuses every connection with `NAMESPACE_NOT_ALLOWED`, and a handshake not finished in 10 s is dropped (security review of Phase 3, L1).
- **Client → server messages:**
  - ✅ `presence.ping` every 25 s, from a participant's socket only; a participant is online for 60 s after their last ping (Valkey `presence:session:{sid}`, `SessionPresence`).
  - Nothing else. Rooms come from the handshake, never from a message (`staff.subscribe` is dropped, ADR-060).
  - All mutations go through REST.
- **Server → client events:**
  - Session events are listed in GROUP_ORDERING §9.
  - Staff room adds `round.submitted` (✅ P4-T08.a, also to the table; to the kitchen room too when the round goes straight there), `waiter_call.created`, `bill.requested`, `session.opened`, `session.flagged`.
  - Kitchen room adds `kitchen.item_added`, `kitchen.item_updated`. As built (P4-T10, ADR-064): no events of their own; the kitchen room gets `round.submitted` (sent straight to the kitchen), `round.decided` (anything accepted), `item.upserted` for a line the kitchen has or just had (a kitchen move, served, a void, a staff move) and `session.transferred`, and the display reads the board again on each.
  - Public room adds `menu.availability_changed { itemIds, optionIds, available }` (✅ P2-T09, also on the staff room; at most 100 IDs per event, ADR-042), `menu.published { version }` (✅ P2-T08.a, also on the staff room), `restaurant.settings_changed { restaurantId, fields: ['lbpRate'], lbpRate }` (also on the staff room; sent today only when the exchange rate changes, ADR-037). Payload schemas are registered in `REALTIME_EVENT_PAYLOADS` (`packages/shared/src/realtime.ts`).
  - Imports room adds `import.progress { importId, stage, pagesDone, pagesTotal }`, `import.ready`, `import.failed`.
- **Event envelope** (`realtimeEnvelopeSchema`, `packages/shared/src/realtime.ts`):
  ```
  { "eventId": "...", "type": "...", "aggregate": { "type": "...", "id": "..." }, "occurredAt": "...", "payload": {...} }
  ```
  `eventId` is the outbox row's ID, for dropping duplicates. Session events carry `sessionVersion`, the session's version after the change (P4-T02.a, ADR-059). Types are in `packages/api-client/src/events.ts` (`DinerServerEvents`, `DinerClientEvents`, `StaffServerEvents`; ADR-053, ADR-060).

## 8. Rate limits (Valkey sliding window; keyed by device, participant or user — never IP alone)

| Scope | Limit |
|---|---|
| Join | ✅ 5 / device / min (P4-T02.a) |
| Item mutations | 60 / participant / min |
| Round send | ✅ 1 / participant / 10 s, counted only when a round is made (P4-T08.a) |
| Waiter call | 1 / type / participant / 60 s |
| Chat | 20 / device / 10 min; 120 / session / h; org monthly quota |
| Events ingest | 10 requests / device / min; 3,000 kept events / address / min (security review of Phase 3) |
| New diner devices (`POST /v1/public/devices` without a genuine cookie) | 30 / address / min, `DINER_NEW_DEVICES_PER_MINUTE` (security review of Phase 3) |
| Diner socket connections (`/diner`, public) | 30 / device / min (ADR-053) |
| Console writes | 300 / user / min |
| PIN switch (`POST /staff-devices/{id}/switch`) | 30 / device / min, only with that device's own cookie (ADR-026) |
| A shared tablet nobody is signed in to | its own 300 / device / min, keyed by its registered device cookie (security review of Phase 2) |
| Auth (login / OTP) | Better Auth defaults plus 10 / IP / 15 min for OTP send (IP is acceptable here); per address (ADR-034): 5 code emails / h, and 10 wrong passwords in a row pause password sign-in for 15 min (even the right password answers 429) |

Implementation notes (ADR-016):
- Every route shares one default bucket of 300 requests per actor per minute. Scoped limits above are named throttlers with their own keys.
- The actor is the user, participant or device set by auth before the throttler runs; only requests with no identity fall back to the client IP. The client IP comes from `CLIENT_IP_HEADER` (`cf-connecting-ip` behind Cloudflare), never from `X-Forwarded-For`, and IPv6 addresses are grouped by /64.
- A limit of 0 blocks the endpoint. If Valkey is unreachable the limiter allows the request (fails open); idempotency fails closed instead.

Cloudflare WAF adds coarse per-IP protection with generous thresholds: 600 req/min per IP on `/v1/public/*`, because a whole restaurant can share one IP.
