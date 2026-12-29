# DATA MODEL — Radd Menu (PostgreSQL 17, Drizzle ORM)

## 0. Conventions

- **Primary keys.** `id uuid` holding a UUIDv7 generated in the app, unless noted.
- **Timestamps.** `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`. The `set_updated_at()` trigger updates `updated_at` on every table that has the column, so raw SQL and bulk updates keep it current too.
- **Soft delete.** `deleted_at timestamptz null` where noted. Default queries exclude deleted rows.
- **Tenant columns.** Every tenant table has `organization_id uuid not null` and `restaurant_id uuid` where restaurant-scoped. RLS is enabled on all of them.
- **Money.**
  - `*_minor integer`: minor units of the restaurant's **base currency**. USD → cents. LBP → whole pounds.
  - Use `bigint` for any aggregate.
  - Currency codes: `'USD' | 'LBP'`.
- **Localized text.** `LocalizedText` is JSONB `{ "ar"?: string, "en"?: string, "fr"?: string }`, validated by zod: at least one key, each value trimmed and 1..N characters.
- **Enums.** Defined as Postgres enums via Drizzle `pgEnum`, and mirrored in `packages/shared/enums.ts`.
- **Naming.** Every foreign key is indexed. Composite indexes are listed below.
- **Tenant foreign keys (ADR-022).** A reference from one tenant table to another is a composite key on `(organization_id, <column>)` → `(organization_id, id)`, and every referenced tenant table has `UNIQUE (organization_id, id)`. Postgres checks foreign keys without applying RLS, so a single-column key would let a crafted ID attach a row to another organisation's parent. The table listings below show the plain column for brevity. References to `user` and `organization` are ordinary single-column keys.
- **Checks.** Besides the checks listed below, enumerated text columns, basis-point rates and counts carry `CHECK` constraints (for example `restaurants.slug`, `lbp_rounding_mode`, `assets.status`, `discounts.value`).
- **Extensions.** `pg_trgm`, `unaccent`, `citext`. (`vector` is installed but not used in v1.)

---

## 1. Enums

```
locale                : 'ar' | 'en' | 'fr'
currency              : 'USD' | 'LBP'
member_role           : 'owner' | 'manager' | 'staff' | 'kitchen'
restaurant_status     : 'draft' | 'live' | 'suspended'
ordering_mode         : 'browse_only' | 'staff_entry' | 'diner_with_approval' | 'diner_direct'
allergen_code         : 'gluten' | 'crustaceans' | 'eggs' | 'fish' | 'peanuts' | 'soybeans' | 'milk'
                        | 'tree_nuts' | 'celery' | 'mustard' | 'sesame' | 'sulphites' | 'lupin' | 'molluscs'
allergen_status       : 'contains' | 'may_contain' | 'free' | 'unknown'
suggestion_source     : 'ai' | 'import_text' | 'owner'
diet_tag              : 'vegetarian' | 'vegan' | 'pescatarian' | 'halal' | 'alcohol' | 'contains_pork'
item_tag              : 'new' | 'chef_pick' | 'popular' | 'signature' | 'seasonal' | 'free'   -- 'free': every price exactly 0 (ADR-038, migration 0009)
asset_kind            : 'image' | 'pdf' | 'spreadsheet' | 'export' | 'other' | 'menu_page'
import_status         : 'queued' | 'processing' | 'needs_review' | 'applying' | 'applied' | 'failed' | 'cancelled'
session_status        : 'open' | 'bill_requested' | 'closed' | 'abandoned'
participant_role      : 'host' | 'guest'
participant_status    : 'active' | 'left' | 'removed' | 'pending_approval'
session_item_status   : 'draft' | 'pending_approval' | 'accepted' | 'preparing' | 'ready' | 'served'
                        | 'rejected' | 'voided' | 'removed'
round_status          : 'pending_approval' | 'accepted' | 'partially_accepted' | 'rejected'
waiter_call_type      : 'call_waiter' | 'request_bill' | 'water' | 'allergy_help' | 'other'
waiter_call_status    : 'open' | 'acknowledged' | 'resolved' | 'cancelled'
payment_method        : 'cash_usd' | 'cash_lbp' | 'card' | 'whish' | 'omt' | 'bank_transfer' | 'other'
discount_scope        : 'item' | 'participant' | 'bill'
discount_type         : 'percent' | 'amount'
split_mode            : 'by_person' | 'equal' | 'custom'
chat_role             : 'user' | 'assistant'
chat_intent           : 'ingredients' | 'allergen' | 'diet' | 'recommendation' | 'price' | 'substitution'
                        | 'availability' | 'restaurant_info' | 'ordering_help' | 'off_topic' | 'other'
answer_status         : 'answered' | 'deferred_to_staff' | 'data_missing' | 'refused' | 'error'
plan_code             : 'free' | 'pro' | 'bundle'
subscription_status   : 'active' | 'grace' | 'expired' | 'suspended'
actor_type            : 'user' | 'staff_device' | 'diner' | 'system' | 'super_admin'
```

---

## 2. Auth and organisation

### Better Auth core tables

Better Auth generates `user`, `session`, `account`, `verification`, `organization`, `member`, `invitation`, and `two_factor` for its two-factor plugin. Keep its generated schema and extend it through its `additionalFields` support. These tables are global; they have no RLS. Primary keys are `uuid` holding UUIDv7, like every other table (ADR-023).

**`session` additional fields** (server-set only; clients cannot write them):
- `active_organization_id uuid null` (Better Auth's organization plugin)
- `staff_device_id uuid null → staff_devices.id` and `pin_session boolean not null default false` (ADR-026)
- `two_factor_verified_at timestamptz null` (ADR-027)

**`user` additional field:** `two_factor_enabled boolean not null default false` (two-factor plugin).

**`organization` additional fields:**
- `country text default 'LB'`
- `plan plan_code not null default 'free'`
- `status text not null default 'active'` (`active` | `suspended`)
- `terms_version_accepted text`
- `terms_accepted_at timestamptz`

**`member` additional fields:**
- `pin_hash text null` (argon2id with a server-side pepper). Used for staff quick-switch on shared devices (ADR-026).
- `pin_disabled_at timestamptz null`: set after 15 failed PINs in a day; the PIN stays unusable until a manager sets a new one, which clears it.
- `display_name text null`

`pin_hash` and `pin_disabled_at` are columns of the table but are **not declared to Better Auth** (only `display_name` is), so none of Better Auth's member reads can return them; only our own queries in `packages/db` read or write them (security review of Phase 1, F2).

`member.role` uses the `member_role` values.

### `staff_devices`

Shared tablets registered by a manager.

```
id, organization_id, restaurant_id, name text, token_hash text unique, registered_by_user_id,
last_seen_at, revoked_at, created_at
```

---

## 3. Restaurants

### `restaurants`

```
id                         uuid pk
organization_id            uuid not null → organization.id
slug                       citext unique not null            -- [a-z0-9-]{3,48}
slug_changed_at            timestamptz null                  -- set by the one slug change (ADR-037)
name                       jsonb LocalizedText not null
description                jsonb LocalizedText null
address                    jsonb LocalizedText null
city                       text null
phone                      text null
whatsapp_number            text null                         -- E.164
instagram_handle           text null
logo_asset_id              uuid null → assets.id
cover_asset_id             uuid null → assets.id
theme                      jsonb not null default '{"preset":"zaatar"}'
                           -- { preset, primaryColor? } (ADR-037: `restaurantThemeSchema`; fontPair?,
                           --   cornerStyle?: 'soft'|'sharp' and dark?: boolean wait for a task that needs them)
menu_layout                text not null default 'list'      -- 'list' | 'category' (ADR-050, migration 0014):
                           --   every category on one page, or one at a time; the owner chooses
timezone                   text not null default 'Asia/Beirut'
default_locale             locale not null default 'en'      -- ADR-009
enabled_locales            locale[] not null default '{en,ar}'
base_currency              currency not null default 'USD'
show_secondary_currency    boolean not null default true    -- LBP when base is USD (and vice versa)
lbp_rate                   integer not null default 89500    -- LBP per 1 USD
lbp_rounding_step          integer not null default 5000     -- 0 = no rounding; the API allows 0, 1000, 5000, 10000
lbp_rounding_mode          text not null default 'nearest'   -- 'nearest' | 'up'
tax_rate_bps               integer not null default 1100     -- 11.00%
tax_inclusive              boolean not null default true
tax_applies_to_service     boolean not null default true
service_charge_bps         integer not null default 0        -- the API allows 0–3000 for tax and service
service_charge_label       jsonb LocalizedText null
ordering_mode              ordering_mode not null default 'browse_only'  -- 0007, GROUP_ORDERING §2; default since 0017 (ADR-066)
group_ordering_enabled     boolean not null default false               -- default since 0017 (ADR-066)
require_staff_approval     boolean not null default true
lock_new_joiners_default   boolean not null default false
ai_assistant_enabled       boolean not null default true
ai_settings                jsonb not null default '{}'
                           -- { assistantName?: LocalizedText, tone: 'friendly'|'formal', upsell: boolean,
                           --   showDisclaimerAlways: true }
opening_hours              jsonb not null default '[]'
                           -- [{ day: 0-6, open: "12:00", close: "23:30" }], close < open means past midnight;
                           -- at most 28, no overlaps, stored sorted (`openingHoursSchema`, ADR-037)
status                     restaurant_status not null default 'draft'
published_menu_version_id  uuid null → menu_versions.id
created_at, updated_at, deleted_at
INDEX (organization_id)
```

Slugs are unique across organisations, which RLS hides from a tenant, so the availability check calls `restaurant_slug_available(slug)` (migration `0007`): a `SECURITY DEFINER` function that answers one boolean, never whose slug it is, executable by `app_runtime` only (ADR-037).

### `exchange_rate_history`

```
id, organization_id, restaurant_id, lbp_rate integer not null, effective_at timestamptz not null,
set_by_user_id, created_at
INDEX (restaurant_id, effective_at desc)
```

### `restaurant_faq`

Owner-provided facts the assistant may use.

```
id, organization_id, restaurant_id, question jsonb LocalizedText, answer jsonb LocalizedText,
position int, is_active boolean default true, created_at, updated_at
```

### `glossary_terms`

Translation glossary.

```
id, organization_id, restaurant_id, term jsonb LocalizedText, notes text, created_at
```

---

## 4. Assets

### `assets`

```
id, organization_id, kind asset_kind, bucket text, storage_key text unique, mime text, bytes integer,
width integer null, height integer null, thumbhash text null,
variants jsonb not null default '[]'   -- [{ format:'avif'|'webp', width, key, bytes }]
status text not null default 'pending' -- pending | ready | failed
failure_reason text null               -- set exactly when status = 'failed' (ADR-040): missing | size_mismatch |
                                       -- type_mismatch | too_large | unreadable | processing_failed | too_small
page_count integer null                -- pages an import reads from it: 1 for a menu page, a CSV file's parts (ADR-076)
original_filename text, uploaded_by_user_id null, created_at, deleted_at
```

---

## 5. Menu

### `kitchen_stations`

```
id, organization_id, restaurant_id, name jsonb LocalizedText, position int, created_at
-- Deleted for good: a delete first clears kitchen_station_id on the restaurant's categories and items (ADR-038)
```

### `menu_categories`

```
id, organization_id, restaurant_id, name jsonb LocalizedText not null, description jsonb null,
position integer not null, is_visible boolean default true,
availability_schedule jsonb null      -- null = always; [{ days:[0..6], from:"07:00", to:"11:30" }]
                                      -- 1–14 windows, each day once, from ≠ to; to < from runs past midnight (ADR-038)
kitchen_station_id uuid null, translation_meta jsonb default '{}',
created_at, updated_at, deleted_at
INDEX (restaurant_id, position)
```

### `menu_items`

```
id                      uuid pk
organization_id, restaurant_id
category_id             uuid not null → menu_categories.id
name                    jsonb LocalizedText not null
description             jsonb LocalizedText null
position                integer not null
base_price_minor        integer not null check (>= 0)   -- used when no variants; > 0 unless tagged 'free', then 0 (service rule, ADR-038)
image_asset_id          uuid null
is_available            boolean not null default true   -- "86" toggle
is_visible              boolean not null default true
availability_schedule   jsonb null
spice_level             smallint null check (0..3)
calories                integer null
diet_tags               diet_tag[] not null default '{}'
item_tags               item_tag[] not null default '{}'
prep_minutes            smallint null
kitchen_station_id      uuid null
translation_meta        jsonb default '{}'              -- { name:{ar:'machine'}, variants:{…} }: no mark = the owner's (ADR-079)
allergens_confirmed_at  timestamptz null   -- denormalised: all 14 explicitly set & confirmed
allergens_confirmed_by  uuid null
allergens_need_review   boolean not null default true   -- true when invalidated by changes
allergens_basis_hash    text null          -- fingerprint of what the confirmation vouches for (ADR-039); null unless confirmed (check)
allergens_last_confirmed_at timestamptz null -- the last confirmation, kept when a change clears it: "needs re-confirmation" vs never confirmed (ADR-039, migration 0011); set whenever allergens_confirmed_at is (check)
search_text             text generated always as (lower(unaccent(coalesce(name->>'ar','')||' '||coalesce(name->>'en','')||' '||coalesce(name->>'fr','')))) stored
source_import_job_id    uuid null
content_version         integer not null default 1      -- bump on any diner-visible change (not the kitchen station, not the order within a category; ADR-038)
created_at, updated_at, deleted_at
INDEX (restaurant_id, category_id, position)
INDEX gin (search_text gin_trgm_ops)
```

> **Note.** Postgres requires functions in generated columns to be IMMUTABLE. `unaccent` is not. Wrap it in an immutable SQL function `f_unaccent(text)`, or compute `search_text` in the app on write.

### `menu_item_variants`

Sizes and portions.

```
id, organization_id, restaurant_id, item_id → menu_items.id,
name jsonb LocalizedText not null, price_minor integer not null check (>=0),
position int, is_default boolean default false, created_at, updated_at, deleted_at
```

Rule: if an item has variants, the diner must pick one (the default is preselected) and `base_price_minor` is ignored.

### `menu_item_ingredients`

```
id, organization_id, restaurant_id, item_id, name jsonb LocalizedText not null,
position int, is_key boolean default true,       -- shown on dish page
is_removable boolean default false,              -- "no onions" allowed as a free modification
created_at, updated_at
```

### `menu_item_allergens`

The core of allergen safety.

```
item_id              uuid → menu_items.id
allergen             allergen_code
organization_id, restaurant_id
status               allergen_status not null default 'unknown'   -- the OWNER-SET status
status_set_at        timestamptz null      -- when the owner explicitly set it (ADR-039, migration 0009)
confirmed_at         timestamptz null      -- set when owner confirms (null ⇒ diners see 'unknown')
confirmed_by_user_id uuid null
suggested_status     allergen_status null  -- AI / import suggestion, contains or may_contain only, never shown to diners
suggestion_source    suggestion_source null
suggestion_reason    jsonb LocalizedText null  -- short evidence, e.g. "The description names tahini" (migration 0030)
suggestion_confidence real null            -- unused by AI (ADR-080)
notes                jsonb LocalizedText null  -- optional owner note shown to diners
updated_at
PRIMARY KEY (item_id, allergen)
CHECK (status = 'unknown' OR status_set_at IS NOT NULL)          -- a set status says when
CHECK (confirmed_at IS NULL OR status_set_at IS NOT NULL)         -- only a set status is confirmed
CHECK (a suggestion is 'contains' or 'may_contain', and has a source exactly when it has a status)   -- migration 0030
```

A confirmation is cleared, on the dish and its 14 rows, by `reconcileAllergenConfirmation` whenever its basis changes (ADR-039).

**Invariant (enforced in service and tested):** what diners see is computed as

```
diner_status = (confirmed_at IS NOT NULL) ? status : 'unknown'
```

### `modifier_groups`

```
id, organization_id, restaurant_id, name jsonb LocalizedText, min_select smallint default 0,
max_select smallint default 1, position int,
translation_meta jsonb not null default '{}',   -- name, options (ADR-079, migration 0029)
created_at, updated_at, deleted_at
CHECK (max_select >= min_select AND max_select >= 1)
```

### `modifier_options`

```
id, organization_id, restaurant_id, group_id → modifier_groups.id, name jsonb LocalizedText,
price_delta_minor integer not null default 0, is_default boolean default false,
is_available boolean default true, position int,
adds_allergens allergen_code[] not null default '{}',   -- e.g. "add halloumi" adds milk
adds_allergens_confirmed_at timestamptz null,           -- unconfirmed ⇒ treat option as "unknown impact"
created_at, updated_at, deleted_at
CHECK (price_delta_minor >= 0)                          -- migration 0010; no option lowers a price (ADR-038)
```

### `menu_item_modifier_groups`

```
item_id, group_id, organization_id, restaurant_id, position, PRIMARY KEY (item_id, group_id)
```

### `menu_versions`

Published, immutable snapshots.

```
id, organization_id, restaurant_id, version integer not null,
snapshot jsonb not null,              -- see §10
snapshot_hash text not null,          -- sha256 of canonical JSON
ai_context_text text not null,        -- compact text for LLM (see AI_ARCHITECTURE.md §4)
ai_context_tokens integer null,
stats jsonb not null,                 -- { items, categories, unconfirmedAllergenItems, missingTranslations }
published_by_user_id, published_at timestamptz not null
UNIQUE (restaurant_id, version)
```

RLS allows public read of the row referenced by a live restaurant's `published_menu_version_id`, inside `withPublic()` only (`app.public = 'on'`, ADR-022). There is no separate database role for public reads. Published versions are immutable: the application roles may insert and read them, never update or delete.

As built (P2-T08.a, ADR-041): `snapshot_hash` is the sha256 of the canonical JSON of the snapshot **without** `version` and `publishedAt`, so two versions with the same content have the same hash, and "unpublished changes" means the draft's hash differs from the published one's. Only the current version is readable publicly; an older version's public URL answers `410 GONE` with the current number, so a corrected allergen fact is never served again from our servers (API §3). Publishing owns `restaurants.status` and `published_menu_version_id`: the first publish sets a draft restaurant `live`; a suspended one stays suspended.

Diners cannot read `menu_items` or `modifier_options`, so the public availability route (ADR-042) calls `public_unavailable_menu_ids(restaurant_id)` (migration `0012`): a `SECURITY DEFINER` function that returns only the IDs of a live restaurant's dishes and options switched off ("86"), answers only inside `withPublic()`, and is executable by `app_runtime` only.

---

## 6. Tables and QR

### `dining_areas`

```
id, organization_id, restaurant_id, name jsonb LocalizedText, position int, created_at, deleted_at
```

### `dining_tables`

```
id, organization_id, restaurant_id, area_id null, label text not null,   -- "12", "T3", "Bar 2"
seats smallint null, qr_token text unique not null,  -- base58, 12 chars, random (not sequential)
is_active boolean default true, position int, created_at, updated_at, deleted_at
UNIQUE (restaurant_id, label) WHERE deleted_at IS NULL
```

---

## 7. Sessions, participants, items, rounds

### `diner_devices`

```
id uuid pk (value stored in signed cookie), first_seen_at, last_seen_at,
preferred_locale locale null, last_display_name text null, ua_hash text null
```

This table is global and holds no PII.

### `table_sessions`

```
id, organization_id, restaurant_id, table_id → dining_tables.id,
status session_status not null default 'open',
version integer not null default 1,           -- bump on EVERY change in this session
host_participant_id uuid null,
is_locked boolean not null default false,     -- new joiners need host/staff approval
ordering_mode_snapshot ordering_mode not null,
group_ordering_snapshot boolean not null default true, -- the restaurant's group ordering at open; off: each phone on its own (ADR-067, migration 0020)
lbp_rate_snapshot integer null,               -- locked when bill requested, cleared when staff reopen it (ADR-070)
split_mode split_mode not null default 'by_person',
split_include_everyone boolean not null default false, -- equal split: also people who had nothing (migration 0022)
custom_split jsonb null,                      -- custom split: {participantId: minor units}, set by staff (migration 0022)
opened_at timestamptz not null default now(), bill_requested_at null, closed_at null,  -- each phone on its own and open: the earliest person's ask still waiting (ADR-070)
closed_by_user_id null, close_reason text null, force_closed boolean default false,
feedback jsonb null,                          -- [{participantId, rating 1-5}]; no comment kept yet (P4-T12, ADR-065)
merged_into_session_id uuid null,
created_at, updated_at
UNIQUE (table_id) WHERE status IN ('open','bill_requested')    -- one live session per table
INDEX (restaurant_id, status)
```

The worker's `sessions.housekeeping` job finds tables to let go across organisations through `worker_idle_table_sessions(idle_before, max_sessions)` (migration `0021`, P4-T12, ADR-065): a `SECURITY DEFINER` function with a pinned `search_path` that returns only organisation and session IDs of open sessions with no change since `idle_before` (`updated_at`) and no sent line on the order, at most 500, executable by `app_worker` only. The worker then checks and ends each one in that organisation's own transaction, after locking its row (`abandoned`, `close_reason = 'idle'`).

### `session_participants`

```
id, organization_id, restaurant_id, session_id → table_sessions.id,
device_id uuid null → diner_devices.id   -- null for staff-created guests
display_name text not null (1..24 chars), color text not null, emoji text null,
role participant_role not null default 'guest',
status participant_status not null default 'active',
is_ready boolean not null default false,
locale locale not null default 'en',      -- join always sends the diner's UI locale; staff-created guests get restaurants.default_locale
created_by_staff_user_id uuid null,
bill_requested_at null,                   -- this person asked for their own bill, where each phone orders on its own (ADR-070, migration 0024)
joined_at, last_seen_at, left_at null
UNIQUE (session_id, device_id) WHERE device_id IS NOT NULL
```

### `order_rounds`

```
id, organization_id, restaurant_id, session_id, number integer not null,
status round_status not null, submitted_by_participant_id null, submitted_by_user_id null,
submitted_at, decided_by_user_id null, decided_at null, rejection_reason text null,
kitchen_note text null,
client_mutation_id text null                  -- the sender's Idempotency-Key (P4-T08.a, E11)
UNIQUE (session_id, number)
UNIQUE (submitted_by_participant_id, client_mutation_id) WHERE client_mutation_id IS NOT NULL
```

### `session_items`

Covers both cart drafts and ordered items.

```
id, organization_id, restaurant_id, session_id,
participant_id uuid not null → session_participants.id      -- OWNER of the item
round_id uuid null → order_rounds.id                       -- null while draft
menu_item_id uuid not null, variant_id uuid null,
quantity smallint not null check (1..20),
option_ids uuid[] not null default '{}',
removed_ingredient_ids uuid[] not null default '{}',
note text null check (char_length(note) <= 140),
-- price snapshots taken at add time; re-validated at send time
unit_price_minor integer not null,
options_price_minor integer not null default 0,
line_total_minor integer not null,          -- (unit + options) * qty   (before discounts)
name_snapshot jsonb LocalizedText not null,
options_snapshot jsonb not null default '[]',
variant_name_snapshot jsonb LocalizedText null,          -- the size's name as it was (P4-T05.a, migration 0018)
removed_ingredients_snapshot jsonb not null default '[]', -- [{ingredientId, name}] as they were (0018)
kitchen_station_id uuid null,                -- no foreign key: a deleted station leaves the line readable (0018, ADR-062)
kitchen_station_name_snapshot jsonb null,    -- coalesce(dish's station, category's station) at add (0018)
price_changed_from_minor integer null,       -- total before a send re-priced it, until confirmed (P4-T08.a, E6)
status session_item_status not null default 'draft',
status_changed_at timestamptz,
rejection_reason text null,                  -- staff's reason for this line (E7, P4-T09.a)
voided_reason text null, voided_by_user_id null,
added_by_user_id uuid null,                 -- staff who added it, if any
client_mutation_id text null,                -- the add's Idempotency-Key (E12, P4-T05.a)
created_at, updated_at
UNIQUE (participant_id, client_mutation_id) WHERE client_mutation_id IS NOT NULL   -- 0018
INDEX (session_id, status)
INDEX (restaurant_id, status) WHERE status IN ('accepted','preparing','ready')   -- kitchen
```

### `session_item_shares`

Shared dishes.

```
session_item_id → session_items.id, participant_id → session_participants.id,
weight smallint not null default 1 check (1..20),
organization_id, restaurant_id, created_at
PRIMARY KEY (session_item_id, participant_id)
```

**Rule:** no share rows means 100% belongs to the owner. When shares exist, they define the full split and the owner must be one of the sharers.

### `waiter_calls`

```
id, organization_id, restaurant_id, session_id, participant_id null, type waiter_call_type,
status waiter_call_status default 'open', note text null (≤140),
acknowledged_by_user_id null, acknowledged_at null, resolved_at null, created_at
```

---

## 8. Billing and payments

### `discounts`

```
id, organization_id, restaurant_id, session_id, scope discount_scope, target_id uuid null,
type discount_type, value integer not null,  -- percent in bps (1000 = 10%) or amount in minor
reason text not null, applied_by_user_id, created_at, voided_at null
```

### `payments`

```
id, organization_id, restaurant_id, session_id,
method payment_method not null,
amount_minor integer not null check (> 0),         -- amount applied to the bill, base currency
allocations jsonb not null,                        -- [{ participantId, amountMinor, partMinor }] sums to amount_minor;
                                                   -- partMinor: what they were asked for then (E9, ADR-072)
tip_minor integer not null default 0,
tendered jsonb null,     -- [{ currency:'USD', amount: 2000 }, { currency:'LBP', amount: 500000 }] (minor units)
change_given jsonb null, -- [{ currency:'LBP', amount: 90000 }]
lbp_rate_used integer null,
payer_participant_id uuid null,
external_reference text null,                       -- Whish/OMT ref (masked in logs)
recorded_by_user_id uuid not null, recorded_at timestamptz not null,
voided_at null, voided_by_user_id null, void_reason text null
INDEX (session_id) INDEX (restaurant_id, recorded_at)
```

The API may insert and read `payments` and `discounts`, and update only the columns that void one (`voided_at`, `voided_by_user_id`, `void_reason`; on a discount `voided_at`), since migration `0025` (SECURITY T8, security review of Phase 5).

### `payment_notes`

"I'll pay for…" (migration `0022`, P5-T02.a, ADR-071): a note for staff, never a payment.

```
id, organization_id, restaurant_id, session_id → table_sessions.id,
payer_participant_id uuid not null → session_participants.id,
for_participant_ids uuid[] not null CHECK (1 to 20 of them),
method_hint payment_method null,
created_at, withdrawn_at timestamptz null
INDEX (session_id)  UNIQUE (payer_participant_id) WHERE withdrawn_at IS NULL    -- one standing note per payer
```

The API adds and withdraws notes and never deletes one; the worker only reads them.

### `bill_snapshots`

Written on close; immutable.

```
id, organization_id, restaurant_id, session_id unique,
data jsonb not null,           -- full computeBill() output incl. per-person breakdown
total_minor bigint, currency currency, lbp_rate integer, closed_at
```

`data` is `billDocumentSchema` (`@radd/shared`, P5-T04.a, ADR-073), `v: 1`: the bill, the names receipts print (restaurant, table, people, dishes with size and choices), the LBP rate, the service rate, when the table opened and closed, and the counted payments by method and amount. No payment reference, tip or cash. Every session staff close has one row, written in the closing transaction; one let go by the worker has none. The API and the worker may insert and read, never update or delete. The daily report reads a restaurant's rows by `closed_at` (index on both since migration `0023`, ADR-074).

---

## 9. AI, chat and insights

### `import_jobs`

```
id, organization_id, restaurant_id, status import_status, source_asset_ids uuid[] not null,
options jsonb not null,         -- { sourceLocales?:[], targetLocales:['ar','en'], currencyHint?:'USD'|'LBP' }
progress jsonb not null default '{}',   -- { pagesTotal, pagesDone, stage }
draft jsonb null,               -- merged ImportedMenu (editable in review)
warnings jsonb not null default '[]',
error jsonb null,
usage jsonb not null default '{}',      -- { inputTokens, outputTokens, cacheReadTokens, costMicros, models:[] }
created_by_user_id, created_at, updated_at, applied_at null,
draft_version integer not null default 0,
delete_files_at timestamptz not null default now() + 30 days,   -- moved on whenever the import is touched
files_deleted_at timestamptz null
UNIQUE (restaurant_id) WHERE status in ('queued','processing','needs_review','applying')   -- one open import
```

As built (P6-T02.a, ADR-076, migration `0027`): at `delete_files_at` the worker's daily `db.maintenance` deletes the files, clears `draft`, `warnings`, `error` and the pages' `result` and `error`, soft-deletes the assets without their file names and sets `files_deleted_at`; an open import becomes `cancelled`. Files of kind `menu_page`, `pdf` or `spreadsheet` in no import go 7 days after their upload. The worker finds both across organisations with `worker_imports_past_keeping(integer)` and `worker_unused_menu_files(timestamptz, integer)`, which return IDs only.

### `import_job_pages`

```
id, organization_id, restaurant_id, import_job_id, asset_id, page_index int, status text, result jsonb null, error jsonb null,
model text, usage jsonb, attempts smallint default 0, updated_at,
retries smallint not null default 0   -- times the owner had it read again; each counts as a page of the day
UNIQUE (asset_id, page_index)   -- a file belongs to one import; page_index is the part of that file
CHECK status in ('queued','processing','done','failed')
```

As built (P6-T02.b, ADR-077, no migration): `result` is `importedPageSchema` (`packages/shared/src/imports/page.ts`); `error` is `{ reason, detail? }` with a reason of `IMPORT_PAGE_FAILURES` (on `import_jobs`: `IMPORT_FAILURES`); `usage` adds up every AI call about the page, `{ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costMicros, costUnknown, calls: [{ feature, model, ms, costMicros, failure? … }] }`, and holds no word of the menu. `import_jobs.progress.stage` is `reading` or `merging`.

As built (P6-T02.c, ADR-078, migration `0028`: `retries`): `import_jobs.draft` is `importDraftSchema` (`packages/shared/src/imports/draft.ts`): the printed prices, the owner's answers, the dishes with their flags and decisions. `draft_version` is 1 for the first draft and goes up with every change and every page read again. A page whose second reading failed keeps the `result` of the first. `warnings` stays empty: the flags are in the draft and in the pages' results.

As built (P6-T04.a, ADR-079, migration `0029`: `modifier_groups.translation_meta`): `import_jobs.progress.stage` can also be `translating`. The draft keeps `translationMeta` for each dish and category, and `translationFailure`. The cost of translating is added to `import_jobs.usage`; the menu's own translations are only in the month's spending (ADR-075).

As built (P6-T05, ADR-080, migration `0030`): `import_jobs.progress.stage` can also be `suggesting` (translating done, suggesting not). A draft dish keeps `suggestions` (null: AI did not look at it, or its words changed since) and the draft `suggestionFailure`. On `menu_item_allergens` the worker's role may only change the `suggested_*` columns, `confirmed_at` and `confirmed_by_user_id`.

### `chat_conversations`

```
id, organization_id, restaurant_id, session_id null, participant_id null, device_id uuid not null,
locale locale, menu_version_id uuid not null, started_at, last_message_at,
message_count integer default 0, flagged boolean default false, flag_reason text null
INDEX (restaurant_id, started_at desc)
```

### `chat_messages`

```
id, organization_id, restaurant_id, conversation_id, role chat_role, content text,
ui_blocks jsonb not null default '[]',      -- dish cards, allergen cards, proposals (ids only)
tool_calls jsonb not null default '[]',     -- [{name, input, resultSummary, ms}]
safety jsonb not null default '{}',         -- { allergenMode, severity, lexiconHits, guardActions[], templateUsed }
model text null, input_tokens int, output_tokens int, cache_read_tokens int, cache_write_tokens int,
cost_micros integer, latency_first_token_ms int, latency_total_ms int,
feedback smallint null,                     -- +1 / -1 from diner
trace_id text null, created_at
INDEX (conversation_id, created_at)
```

### `chat_message_labels`

Nightly classification.

```
message_id pk → chat_messages.id, organization_id, restaurant_id,
intent chat_intent, dish_ids uuid[], allergens allergen_code[], diets diet_tag[],
answer_status answer_status, topic_key text null,   -- normalized cluster key, e.g. "is_X_gluten_free"
model text, classified_at
```

### `menu_events`

Analytics, partitioned by month on `occurred_at`.

```
id bigint generated always as identity, organization_id, restaurant_id,
session_id uuid null, device_id uuid null, type text not null,
-- scan | menu_view | category_view | dish_view | search | filter | add_to_cart | send_round |
-- chat_open | chat_message | waiter_call | bill_view | receipt_view
dish_id uuid null, category_id uuid null, payload jsonb null, locale locale null,
occurred_at timestamptz not null
PRIMARY KEY (id, occurred_at)  PARTITION BY RANGE (occurred_at)
INDEX (restaurant_id, occurred_at)
```

### `daily_metrics`

Rollups by restaurant and day.

```
restaurant_id, day date, organization_id,
scans int, unique_devices int, sessions int, group_sessions int, orders int, items_ordered int,
revenue_minor bigint, avg_participants numeric(4,2), chat_conversations int, chat_messages int,
waiter_calls int, ai_cost_micros bigint,
PRIMARY KEY (restaurant_id, day)
```

### `daily_dish_metrics`

```
restaurant_id, day, dish_id, organization_id, views int, adds int, ordered_qty int, chat_mentions int,
recommended int, PRIMARY KEY (restaurant_id, day, dish_id)
```

### `insight_reports`

```
id, organization_id, restaurant_id, period_start date, period_end date, metrics jsonb,
summary jsonb not null,      -- { headline:{ar,en}, body:{ar,en}, recommendations:[{type, dishIds, text:{ar,en}}] }
model text, generated_at, delivered jsonb default '[]'   -- [{channel:'email'|'whatsapp', at, status}]
```

---

## 10. Platform

### `subscriptions`

```
organization_id pk, plan plan_code, status subscription_status, current_period_start date,
current_period_end date, grace_until date null, notes text, updated_at
```

### `subscription_payments`

```
id, organization_id, amount_minor integer, currency currency, method payment_method,
reference text null, period_start date, period_end date, recorded_by_user_id, recorded_at, note text
```

### `usage_counters`

```
organization_id, period text ('YYYY-MM'), ai_conversations int, ai_messages int, ai_cost_micros bigint,
import_pages int, whatsapp_messages int, PRIMARY KEY (organization_id, period)
```

AI adds its cost here in the transaction that settles it in `ai_spend` (ADR-075). Before a call, the organisation's own limit is checked against this and its rows in `ai_spend_holds`.

### `ai_spend`

```
month text PRIMARY KEY ('YYYY-MM', UTC), reserved_micros bigint, spent_micros bigint
```

What AI has cost all organisations together, in millionths of a dollar. Not a tenant table: the budget is the platform's. Only the worker reads and writes it.

### `ai_spend_holds`

```
id, organization_id, month text → ai_spend, feature text, model text, max_cost_micros bigint,
created_at, expires_at
```

One row for each AI call that is running: the most it can cost. `ai_spend.reserved_micros` is the sum of the month's rows. A row past `expires_at` belongs to a worker that died, and the next call counts it as spent.

### `feature_flags`

```
id, key text, organization_id uuid null (null = global default), enabled boolean,
UNIQUE NULLS NOT DISTINCT (key, organization_id)
```

A primary key cannot contain a nullable column, so the pair is a unique constraint and the row has its own `id`. Keys and defaults: `FEATURE_FLAG_DEFAULTS` in `@radd/shared` (`ai`: every AI feature of the organisation, on by default). An organisation's own row wins over the global one.

### `audit_logs`

```
id bigint identity pk, organization_id null, restaurant_id null, actor_type actor_type,
actor_id text null, action text not null,     -- e.g. 'allergens.confirm', 'payment.void', 'price.update'
entity_type text, entity_id text, before jsonb null, after jsonb null, ip_hash text null,
request_id text null, created_at
INDEX (organization_id, created_at desc), INDEX (entity_type, entity_id)
```

### `outbox_events`

```
id bigint identity pk, organization_id, aggregate_type text, aggregate_id uuid, type text,
payload jsonb, room text[], created_at, dispatched_at null
INDEX (dispatched_at) WHERE dispatched_at IS NULL
```

Since migration `0016` (P4-T02.a, ADR-059) `app_worker` may `INSERT` here too, so jobs such as the join request's 120 s timeout and the idle-table housekeeping write their own events; RLS still keeps each insert to the job's organisation.

### `notification_optins`

```
id, organization_id, user_id, channel text ('email'|'whatsapp'), address text, verified_at,
topics text[], created_at, revoked_at
```

### `idempotency_keys`

Valkey is the primary store. This Postgres fallback is optional and **is not created** (ADR-015); the shape is kept here in case it is needed later.

```
key text pk, scope text, response jsonb, status_code int, created_at  -- TTL 24h via cleanup job
```

---

## 11. Published snapshot shape (`menu_versions.snapshot`)

```jsonc
{
  "schema": 1,
  "restaurant": { "id": "…", "slug": "beit-tayta", "name": {"ar":"…","en":"…"}, "description": {…}, "address": {…},
                  "city": "Beirut", "phone": "…", "whatsappNumber": "…", "instagramHandle": "…",
                  "logo": { "width": 800, "height": 800, "thumbhash": "…", "variants": [ { "format": "webp", "width": 320, "key": "…" } ] },
                  "cover": null, "theme": {…}, "menuLayout": "category", // only when not 'list' (ADR-050)
                  "timezone": "Asia/Beirut",
                  "locales": ["en","ar"], "defaultLocale": "en",
                  "currency": { "base": "USD", "showSecondary": true, "rounding": {"step":5000,"mode":"nearest"} },
                  "service": { "bps": 1000, "label": {…} }, "tax": { "bps": 1100, "inclusive": true, "appliesToService": true },
                  "orderingMode": "diner_with_approval", "groupOrdering": true, "openingHours": […] },
  "categories": [ { "id": "…", "name": {…}, "description": {…}, "schedule": null, "itemIds": ["…"] } ],
  "items": {
    "<itemId>": {
      "id": "…", "token": "D12",                      // short stable token per version for AI/UI
      "categoryId": "…", "name": {…}, "description": {…}, "image": { "width": …, "height": …, "thumbhash": "…", "variants": […] },
      "price": 650, "variants": [ { "id": "…", "name": {…}, "price": 650, "default": true } ],
      "spice": 1, "calories": null, "diets": ["vegan"], "tags": ["popular"],
      "ingredients": [ { "id": "…", "name": {…}, "key": true, "removable": true } ],
      "modifierGroupIds": ["…"],
      "allergens": {                                    // ALREADY FILTERED: unconfirmed ⇒ "unknown"
        "confirmedAt": "2026-10-12T09:30:00Z",          // null if never fully confirmed
        "statuses": { "gluten": "contains", "sesame": "free", "milk": "unknown", … all 14 },
        "notes": { "sesame": {"en":"…"} }                // per allergen; empty unless confirmed
      },
      "schedule": null
    }
  },
  "modifierGroups": { "<groupId>": { "id": "…", "token": "G2", "name": {…}, "min": 0, "max": 1,
                      "options": [ { "id": "…", "name": {…}, "delta": 300, "default": false, "addsAllergens": ["milk"], "addsConfirmed": true } ] } },
  "faq": [ { "q": {…}, "a": {…} } ],
  "publishedAt": "…", "version": 7
}
```

**As built (P2-T08.a, ADR-041).** The schema is `menuSnapshotSchema` in `packages/shared/src/menu/snapshot.ts`; `buildMenuSnapshot` builds it from the draft, the same function for the API and the seed. Deviations from the first sketch above:
- **Live facts are left out**: the exchange rate (`lbpRate`) and the assistant switch (`ai`). The rate changes at once (ADR-037) and the assistant has a kill switch (P7); both are read live (`/availability`, P3), so neither needs a new version. So is "sold out" (P2-T09).
- **Images are CDN keys, not URLs**, with their width and height, so a new CDN host needs no new version.
- **Allergen notes are per allergen** (`{ [code]: LocalizedText }`) and only while the confirmation stands; a dish whose confirmation does not stand (ADR-039: confirmed, not flagged, all 14 rows confirmed, fingerprint unchanged) publishes all 14 as `unknown` and no notes.
- An option publishes `addsAllergens` only when its impact is confirmed (`addsConfirmed`); otherwise an empty list.
- Ingredients carry `key`; dishes carry `categoryId`; groups get `G1…Gn` tokens in the order dishes first use them.
- Hidden categories and dishes, empty categories, and groups no published dish uses are left out. Suggestions, positions, stations and every other working field never appear.

**Token assignment.** `D1..Dn` are assigned in menu order at publish. They are stable within a version only. The AI and UI use tokens; the server maps tokens to IDs.
