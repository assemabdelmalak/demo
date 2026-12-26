# Phase 5 — Bill and per-person tab: plan

**Approved by the owner on 2026-12-23** (written the same day; defaults kept except question 4:
"for 4 there is no need to word anything for the tax", so receipts carry no tax wording; **changed by
the owner on 2026-12-24: receipts and the printed bill have the VAT line**, see question 4; merged as [PR #13](https://github.com/assemabdelmalak/demo/pull/13)). Work follows the task order below,
one sub-task per session, on `phase/05-bill`. No building starts before it. Work then follows the task order below, one sub-task per
session, on `phase/05-bill`.

## Context

Phase 4 is merged into `master` ([PR #10](https://github.com/assemabdelmalak/demo/pull/10),
2026-12-22, `ceb103c`). On 2026-12-23 the owner said go for this plan. The owner's standing
answers that bear on it:
- ordering is off by default until a restaurant turns it on (ADR-066), so a restaurant that never
  turns it on never has a bill on a phone;
- with group ordering off, each phone orders on its own (ADR-067), so each phone's bill must stay
  private too;
- the design overhaul waits until every phase is built (the owner, 2026-12-19: "as for the
  overhaul we will leave it till the end"), so Phase 5 builds on the current design with only the
  shared components and tokens in `packages/ui`, and plans no restyling.

Phase 5 (IMPLEMENTATION_PLAN §PHASE 5, P5‑T01…T05; spec: GROUP_ORDERING §7, §8 and §12, "GO")
turns a table's order into a bill that each person can read and pay:
- the **billing engine** works out each person's part in whole cents: their own dishes, their
  exact part of shared dishes, discounts, service and VAT, with every person's amount adding up
  exactly to the bill, and each amount shown in LBP too;
- a diner taps **Ask for the bill**: the table's LBP rate is locked, staff are alerted, and the
  phone's **Bill** tab shows one card per person (mine first), by person or split equally;
- a diner can say **I'll pay for…** (a note for staff, not a payment);
- staff record payments for one person or several: cash in USD, LBP or both with a **change
  calculator**, card, Whish, OMT, a tip, a reference; a manager applies discounts and voids
  payments;
- staff close the table once every balance is 0 (a manager can force it with a reason); the bill
  is kept as a snapshot, every phone gets its **receipt** link with a WhatsApp share, and staff
  can print a PDF of the whole bill;
- the owner's **daily report** shows the day's money by method and currency, and exports a CSV.

What Phase 5 does **not** do: online payments inside the app (PRD: later, behind a
`PaymentAdapter`), VAT invoices or any tax wording on receipts (the owner, question 4), merging two sessions and reopening a
closed one (manager tools, later), the design overhaul, the AI import (Phase 6).

**Demo checkpoint P5** (IMPLEMENTATION_PLAN): the four-phone table asks for the bill, sees each
person's total in USD and LBP, and Rami pays for Nour; staff record cash USD with LBP change plus
a Whish payment, then close the table; everyone sees their receipt; the daily report matches.

**Carried in** (HANDOFF §3 notes from Phase 4, §10, ADRs 059 to 068):
- **The tables already exist.** `discounts`, `payments` (allocations, tip, tendered, change given,
  rate used, external reference) and `bill_snapshots` came with P1‑T02;
  `table_sessions` has `lbp_rate_snapshot`, `split_mode`, `bill_requested_at`, `closed_by_user_id`,
  `close_reason` and `force_closed`. The permissions are in `packages/shared/permissions.ts`
  (`bill.request`, `bill.split`, `discount.apply`, `payment.record`, `payment.void`,
  `session.close`, `session.force_close`, `session.reopen.bill_requested`, `reports.read`).
  `RECEIPT_TOKEN_SECRET` is in the env schema, and request logs already hide `/receipts/` paths.
  Missing: somewhere to keep "I'll pay for…" notes and custom split amounts (migration `0022`).
- **Money helpers exist** (ADR-051): `roundStep`, `toSecondary` and `lbpToUsd` in
  `packages/shared/src/money/exchange.ts`, integer only. The engine reuses them for LBP display;
  it does not copy them.
- **Closing a table** (ADR-065, P4‑T12): `POST /restaurants/{rid}/sessions/{sid}/close` refuses
  only while a round waits (`409 ROUNDS_PENDING`). Phase 5 adds "every balance is 0"
  (`session.close`) and the manager's force close (`session.force_close`, `forceClosed`,
  `closeReason`). `session.closed` already carries `receiptUrls`, empty until now.
- **"The bill" is only a waiter call today** (Phase 4 question 3, `request_bill`). Phase 5's
  `POST …/bill-request` resolves the table's open bill calls (open question 1).
- **The rate is not snapshotted at join** (ADR-059 note): `lbp_rate_snapshot` stays empty until
  the bill is asked for (GO E19).
- **A private table's bill is by person** (ADR-067): check `groupOrdering` before offering an even
  split, and keep each person's bill to their own lines. Events for such a table go to the
  person's room (`participant:{pid}`) and staff, never the session's room.
- **Shared dishes have no money per part yet** (ADR-062, P4‑T06, P4‑T07): the table bar and the
  Table tab count a shared dish in full for its owner and say so; the staff detail rounds each
  part down, so a column can be a cent under. The engine's exact parts replace both.
- **Billable lines** are accepted, preparing, ready and served (P4‑T10 made `served` reachable).
- **`billSummary` in `GET …/state` is `null`** until bills exist (ADR-061).
- **TESTING §4 scenarios 6 (the bill) and 9 (a closed session's old tab)** join the group suite
  with `@group` (ADR-068).
- **Not met in Phase 4** (`docs/ACCEPTANCE_P4.md`): the offline banner on a table page could say
  "Ordering will be back when you reconnect." P5‑T02.b touches that page and adds it (en, ar, fr).
- **Staff on tablets go through the console** (P2‑T11.c, ADR-060): every new staff route and the
  `/staff` socket events are relayed for PIN sessions, as the floor's are.
- **The API image is 243 MB of 250.** Phase 5 adds no API dependency. The staff PDF reuses
  `@react-pdf/renderer` 4.9.2 and the Readex Pro fonts (Latin and Arabic) that the table-tent PDF
  already registers (`apps/api/src/tables/qr-pdf.ts`).
- **The menu's first JavaScript** stays under the 180 KB ceiling (ADR-057): the Bill tab loads
  with the rest of the ordering code, only at a table (ADR-061).
- **Analytics** `bill_view` and `receipt_view` are accepted by the schema since P3‑T07.a (ADR-056)
  and are sent from Phase 5.
- **Background, still open:** the product name and web address (needed before real table tents
  and before receipt links are shared); `CLIENT_IP_HEADER` on the diner, the console and the API
  at deploy; L3 (a private table's initials on the table route) only if the owner asks.
- **[PR #12](https://github.com/assemabdelmalak/demo/pull/12)** (open, ChatGPT's es-toolkit
  security pin) changes only `pnpm-workspace.yaml` and `pnpm-lock.yaml`. It touches no bill,
  payment or session code, so nothing in this plan depends on it. Whichever merges second takes
  the other's lockfile from `master` first.

## How this plan was checked

- Specs read: CLAUDE, HANDOFF (§2–4, §3 notes from Phase 4, §10, §11), IMPLEMENTATION_PLAN P5,
  GROUP_ORDERING §1–3 and §6–12, DATA_MODEL §4 (restaurant money settings), §6 (sessions) and §8
  (billing), API §3 and §6–8 (sessions, bills, receipts, reports), UX §6.5, §6.6 and §7,
  TESTING §4, PRD D11–D13, R7, R13, S5, S6, the Phase 4 plan.
- The code on `master` (`ceb103c`): `packages/db/src/schema/billing.ts` and `sessions.ts`,
  `packages/shared/src/money/`, `permissions.ts`, the env schema, the logging redaction, the
  console's `(staff)/bills` placeholder page, `apps/api/src/tables/qr-pdf.ts`.
- PR #12's two changed files.
- Not done: network checks from the agent's container. A task that wants a dependency checks its
  version and size first and asks the owner (open question 6).

## What exists and gets reused

| Need | Reuse |
|---|---|
| Money | `roundStep`, `toSecondary`, `lbpToUsd`, `formatPrice`, `Price` (ADR-051); integers only |
| Bill tables | `discounts`, `payments`, `bill_snapshots`, `table_sessions` bill columns (P1‑T02), RLS and the tenant helpers |
| Sessions | the session state route, `sessionVersion`, the outbox, the session store and its reducers (ADR-060, ADR-061), the participant token and device check (ADR-059) |
| Shares | `normalizeShares`, `shareFraction`, `partOfLine` (ADR-062) |
| Staff | table detail `/floor/sessions/{sid}` (ADR-064), the floor tiles and their badges, the console relay for PIN tablets (P2‑T11.c), `assertCan` |
| Close | the close route and the thank-you screen (ADR-065) |
| Calls | `request_bill` waiter calls and their resolve (ADR-065) |
| PDF | `@react-pdf/renderer` and the registered fonts (ADR-043) |
| Idempotency | the API's `Idempotency-Key` handling |
| Tests | `createTestDatabase`, fast-check, Playwright projects `mobile-en` / `mobile-ar` and `tablet-console` / `tablet-console-ar`, `e2e/console.group.spec.ts` and its helpers, the axe fixture |

**Not there yet:** `packages/shared/billing`, any bill, payment, discount, receipt or report
route, the Bill tab on the phone, the staff bill screen, the change calculator, receipt tokens,
the daily report screen.

## Design decisions (each becomes an ADR in `docs/DECISIONS.md`)

Chosen by the project rule: safer for diners, then simpler to operate, then easier to change. The
next ADR number is 069. Each ADR is written by the task that builds it.

1. **ADR-069 The billing engine.**
   - `packages/shared/src/billing/` with one pure function, `computeBill(input)`, exactly as GO
     §7.1–7.4: billable lines only; item discounts; shares by weight with the largest remainder
     method (LRM, ties by `joinedAt` then `id`); participant and bill discounts; service; VAT
     inclusive (shown, not added) or exclusive (added); payments and each person's status
     (`unpaid`, `partial`, `paid`, `covered_by:{payerId}`); LBP display per person and for the
     bill with the "LBP rounding difference" line; the LBP-base case (E18) shown in USD.
   - Every amount is an integer; products go through `bigint` as in ADR-051. The same function
     runs on the API (the authority) and on the phone and console (instant previews).
   - The change calculator (GO §12) is a second pure function, `suggestChange(due, tendered,
     rate, step)`: USD notes first, the rest in LBP rounded to the restaurant's step.
   - Output: per person `{ items[], subtotal, service, tax, total, paid, due, status, lbp }`, the
     bill's `{ subtotal, service, tax, total, paid, due, lbpTotal, lbpRoundingDifference }`, and
     `splitMode`.
2. **ADR-070 Asking for the bill and reading it.**
   - `POST /v1/public/sessions/{sid}/bill-request` (any participant) and the staff route: the
     session moves `open → bill_requested`, `lbp_rate_snapshot` takes the restaurant's current
     rate, the table's open `request_bill` calls are resolved, staff get `bill.requested` and a
     sound, phones get `session.updated`. Diners then add and send nothing
     (`409 SESSION_NOT_OPEN`, as today); staff can reopen it (`bill_requested → open`, the rate
     unlocked, GO §3.1) for a late dessert.
   - `GET /v1/public/sessions/{sid}/bill` and the staff `GET /restaurants/{rid}/sessions/{sid}/bill`
     answer `computeBill()`'s output built from the database, never from the phone.
     `billSummary` in the state route is filled from the same output.
   - **Split mode** is the session's (`split_mode`): by person (default) or equal, switched by the
     host or staff (open question 2); custom is staff only and its amounts must add up to the
     bill (`422 CUSTOM_SPLIT_TOTAL`). A split can no longer change once a payment is recorded,
     unless the payments are voided.
   - **A private table** (`groupOrdering` false, ADR-067): the phone's bill holds only the caller's
     card, there is no equal split and no "I'll pay for…", and `bill.updated` goes to each
     person's room with their own summary. Staff see every card.
   - Any billable change (send accepted, void, move, share change, discount, payment) bumps the
     version and sends `bill.updated` (totals only), so every open bill re-reads.
   - Diner bill routes: 30 reads a person a minute; 2 bill requests a person a minute.
3. **ADR-071 "I'll pay for…" notes.**
   - Migration `0022`: `payment_notes` (session, payer participant, `for_participant_ids[]`,
     `method_hint` from the payment methods, `created_at`, `withdrawn_at`), tenant-owned with RLS.
     One live note per payer; a new one replaces it. It is a note for staff, never a payment.
   - `POST /sessions/{sid}/payment-notes` and `DELETE …/payment-notes/mine`. Staff see "Rami will
     pay for Rami and Nour · Whish" on the bill screen, and the record-payment sheet pre-selects
     those people.
   - Copy follows GO §11: "Covered by Rami", never "Rami paid for you".
4. **ADR-072 Payments, discounts and voids.**
   - `POST /restaurants/{rid}/sessions/{sid}/payments` (`payment.record`, `Idempotency-Key`):
     method, allocations per person (pre-filled from the selected people's dues, editable),
     tendered amounts per currency, change given, tip, external reference. Checked under
     `select … for update` on the session row: allocations add up to the amount; no person's
     allocation is more than their due (anything above the dues must be classed as tip or change,
     never kept as credit, GO §8); tendered minus change equals amount plus tip at the rate used.
   - **The rate used** is the locked rate once the bill was asked for, otherwise the restaurant's
     current rate, stored on the payment (`lbp_rate_used`) (open question 5).
   - **Cash** is one method in the sheet: the stored method is `cash_usd` or `cash_lbp` by what was
     tendered, and the report counts cash by currency from tendered minus change, so a mixed USD
     and LBP payment counts correctly in each drawer.
   - `POST /payments/{id}/void` (`payment.void`, manager, reason); not after close (E10).
   - `POST /sessions/{sid}/discounts` and `DELETE /discounts/{id}` (`discount.apply`, manager,
     reason): item, person or bill; percent (basis points) or amount.
   - Every write bumps the version, sends `bill.updated` and `payment.recorded` /
     `payment.voided` (no external reference in any event), and is audited (`payment.record`,
     `payment.void`, `discount.apply`, `discount.remove`). External references are masked in logs.
5. **ADR-073 Closing, snapshots and receipts.**
   - Close (`session.close`) now needs every person's due to be 0 as well as no waiting round
     (`409 BALANCE_DUE` with the amounts). Force close (`session.force_close`, manager, reason)
     closes with money owed; the report shows it as unsettled.
   - On close, in the same transaction: `computeBill()`'s output is written to `bill_snapshots`
     (immutable), and `session.closed` carries one receipt link per person.
   - **Receipt links:** an HMAC token signed with `RECEIPT_TOKEN_SECRET` naming session and
     participant, valid 30 days, no new library. `GET /v1/public/receipts/{token}` answers that
     person's part only: their lines and shared parts, subtotal, service, total in USD and LBP, how it was settled ("Paid" or "Covered by Rami"), the restaurant, table and date.
     Nobody else's dishes. Before close it is worked out live and marked "The table is still
     open"; after close it reads the snapshot (open question 3).
   - The diner's receipt page `/receipt/{token}` (en, ar) with **Share on WhatsApp**
     (`https://wa.me/?text=` with a short summary and the link).
   - **No tax wording on receipts** (the owner, 2026-12-23, question 4): the receipt page, the
     receipt API answer, the WhatsApp summary and the staff PDF carry no tax disclaimer and no
     "incl. VAT" line. Where a restaurant's VAT is added on top of prices (exclusive), the added
     amount is folded into the total as the engine computes it, so the receipt still adds up.
     The Bill tab keeps its VAT line as GROUP_ORDERING §8 says.
   - The staff's PDF of the whole bill, `GET /restaurants/{rid}/sessions/{sid}/receipt.pdf`, with
     the existing PDF library and fonts.
6. **ADR-074 The daily report.**
   - `GET /restaurants/{rid}/reports/daily?date=` (`reports.read`) and `.csv`: totals by method
     and by currency (cash per currency from tendered minus change), covers (people), sessions,
     average people per table, dishes sold, voids, discounts, tips, unsettled (force-closed)
     amounts, and the LBP rate(s) used.
   - Built from the day's `bill_snapshots` and payments, so its totals reconcile with them (test).
   - **The day** runs from 05:00 to 05:00 in the restaurant's timezone, so a late night counts with
     the evening it started (open question 7).
   - The CSV has one row per payment and a totals block; amounts in minor units with a currency
     column; no diner names in the CSV.

## Tasks, in order

One sub-task per session: **14 sessions** (12 build tasks, then the security review and the docs
pass). New migrations start at `0022`. Every diner screen is checked in en and ar at 360 px,
keyboard only, with axe; every staff screen in en and ar at phone and tablet width.

**Session order:** P5‑T01.a → P5‑T01.b → P5‑T02.a → P5‑T02.b → P5‑T03.a → P5‑T03.b → P5‑T03.c →
P5‑T04.a → P5‑T04.b → P5‑T05.a → P5‑T05.b → P5‑T06 → security review of Phase 5 → docs pass,
acceptance audit and Phase 5 PR (Demo checkpoint P5).

### P5‑T01 Billing engine (split .a by person · .b splits, payments and change)

- **.a By person.** First: create `phase/05-bill` from `origin/master` and push it.
  `packages/shared/src/billing/` with `computeBill()` by person per GO §7.2 and ADR-069: LRM,
  item, person and bill discounts, service, VAT inclusive and exclusive, LBP per person and for
  the bill with the rounding difference, E17 (free bread) and E18 (LBP base).
  - Accept: GO §7.5 to the cent (Rami 1504, Nour 1779, Karim 2162; SV 495; VAT 540; LBP
    1,345,000 / 1,590,000 / 1,935,000, bill 4,875,000, difference 5,000). Every invariant of GO
    §7.2 holds.
  - Tests: unit; property tests with fast-check, at least 1,000 runs each, over 1–20 people,
    0–60 lines, random shares and discounts, VAT either way, service 0–20 %; LBP rounding nearest
    and up, steps 0 / 1,000 / 5,000 / 10,000; coverage at least 95 %.
- **.b Splits, payments and change.** Equal split (people with something billable, or everyone
  when "include everyone" is on), custom split with its total check, payments and statuses
  (`partial`, `paid`, `covered_by`), voided payments ignored, `suggestChange()`.
  - Accept: GO §7.5's equal split ($18.15 each) and payment example (Rami pays 3283 for himself
    and Nour with $40; change 717 offered as $7 and 15,000 LBP; Nour "Covered by Rami");
    mixed USD and LBP change correct.
  - Tests: unit and property (sums exact, no negatives, the order of input changes nothing; a
    void restores the dues); coverage at least 95 %.

### P5‑T02 Asking for the bill and reading it (split .a API · .b phone)

- **.a API.** Migration `0022` (`payment_notes`; `table_sessions.custom_split jsonb null` and
  `split_include_everyone boolean not null default false`), RLS and tenant helpers; the bill request (public and staff) per
  ADR-070 with the rate lock and the bill calls resolved; staff reopen of a bill request; the
  bill read routes; split mode (host or staff); payment notes (ADR-071); `billSummary` in the
  state route; `bill.updated` on every billable change; private tables per ADR-067; rate limits;
  `pnpm openapi`, the authz matrix, `route-policy.test.ts`.
  - Tests: integration (the rate locks at the request and unlocks at a reopen, E19; a diner add
    after the request is refused; a staff add after a reopen is billed; a private table's phone
    sees only its own card and never another person's amount, in the answer and in events;
    the equal split refused at a private table; a split change refused after a payment; notes
    replace each other).
- **.b Phone.** The **Bill** tab in the Table sheet (UX §6.6, GO §11): the mode switch for the
  host, person cards (mine first, then join order) with lines and fractions, subtotal, service,
  "incl. VAT", total in USD with LBP under it, the status chip; **I'll pay for…** (multi-select
  sheet, optional method hint); **Ask for the bill** (with "You can't add dishes after this,
  staff can reopen it"); "New items added since your payment" (E9). The table bar's running total
  and the Table tab's subtotals now use the engine's exact parts. The offline banner line on a
  table page. `bill_view`.
  - Tests: unit (card building from the bill answer); E2E (two phones: a shared hummus shows the
    exact parts; ask for the bill; "I'll pay for…" appears on staff's screen) in en and ar; axe;
    first JavaScript still under 180 KB.

### P5‑T03 Payments (split .a API · .b record payment · .c discounts, voids, custom split)

- **.a API.** Record payment, void payment, apply and remove discounts, set custom amounts, per
  ADR-072, with the row lock, idempotency, version bump, events and audit; masked references.
  - Tests: integration (partial, covering others, overpay refused unless tip, tendered and change
    that do not add up refused, two staff recording at once give one consistent result, a void
    recomputes, waiter cannot discount or void (`403`), no external reference in any event,
    E9 after a payment, E10 no void after close).
- **.b Staff bill screen and record payment.** A **Bill** tab on table detail: the same cards
  plus "I'll pay for…" notes and payment hints; **Record payment** for one or several people
  (multi-select, allocations pre-filled and editable), the method picker (Cash, Card, Whish, OMT,
  Bank transfer, Other), tendered amounts per currency, the change calculator's suggestions,
  the change actually handed over, tip, reference; the floor tile's "Bill asked" badge and sound.
  - Tests: E2E (record cash USD with LBP change for two people, then a card for the third; dues
    reach 0) at tablet and phone width, en and ar.
- **.c Discounts, voids, custom split.** The manager's discount dialog (line, person, bill;
  percent or amount; reason), removing a discount, the manager's **Void payment** with a reason,
  the custom split editor with the live "left to assign" line that blocks saving until it is 0,
  reopening a bill request.
  - Tests: E2E (a manager discounts a line and every phone's bill changes; a waiter sees no
    discount or void button; a custom split that does not add up cannot be saved).

### P5‑T04 Close and receipts (split .a API · .b receipt page and PDF)

- **.a API.** Close with every balance 0, force close (manager, reason), the bill snapshot in the
  same transaction, `session.closed` with each person's receipt link, receipt tokens and
  `GET /v1/public/receipts/{token}` per ADR-073 (live before close, snapshot after), 30-day
  expiry, the staff PDF route.
  - Tests: integration (close refused with a balance, `409 BALANCE_DUE`; force close by a manager
    with a reason, refused for a waiter; the snapshot is written once and never changes; a
    receipt shows only its own person; an expired or tampered token gives `404`; a payment void
    after close is refused, E10).
- **.b Receipt page and PDF.** The diner's `/receipt/{token}` in en and ar (RTL), **Share on
  WhatsApp**, no tax wording (question 4); **View receipt** on the Bill tab once the person's
  part is paid and on the thank-you screen; the staff's **Print bill** (PDF) on the bill screen;
  `receipt_view`.
  - Tests: E2E (receipt renders in en and ar; the share link carries the summary and the URL;
    the receipt shows no tax wording); a PDF test that checks Arabic and English text is
    present and no tax wording is.

### P5‑T05 Daily report (split .a API · .b screen)

- **.a API.** The daily report and its CSV per ADR-074, reading snapshots and payments by the
  restaurant's business day.
  - Tests: integration (the report reconciles with the sum of the day's snapshots and payments;
    a mixed cash payment counts in both currencies; a force-closed table shows as unsettled; a
    table closed at 01:30 counts with the evening before; another restaurant's money never
    appears).
- **.b Screen.** Console **Reports → Daily** (`reports.read`): a date picker, the totals in cards
  and tables, **Download CSV**.
  - Tests: E2E (the screen's totals match the API's) in en and ar at phone and tablet width.

### P5‑T06 The bill in the group suite

- TESTING §4 scenario 6 (ask for the bill, the rate locks, "I'll pay for…", mixed cash for two
  and a card for the third, dues 0, close, receipts, the daily report) and scenario 9 (an old
  tab after close gets `410` and the thank-you screen), tagged `@group`, 9 also `@smoke`; demo
  pictures of the Bill tab, the staff bill screen, the receipt and the report into
  `demo-screens/phase-05/`.
- Accept: all green in CI.

### Security review of Phase 5

Money handled only in integers; amounts never taken from the phone; payments, discounts and voids
against GO §6 per role (waiter, manager, owner, kitchen, a member of another restaurant); the row
lock against two staff recording at once; idempotency on every money write; receipt tokens
(tampering, expiry, one person's token never showing another's lines); a private table's bill
never leaking another person's amount; external references kept out of logs, events, Sentry and
analytics; the CSV free of diner names; tenancy on every new route and on `payment_notes`. Report
in `docs/SECURITY_REVIEW_P5.md`.

### Docs pass, acceptance audit, Phase 5 PR, Demo checkpoint P5

- DECISIONS: ADR-069 to ADR-074.
- Specs corrected where the build deviates: API.md (bill, payment, discount, receipt and report
  routes, events), GROUP_ORDERING §7, §8 and §12 (as built), DATA_MODEL (`0022`), UX §6.6 and §7
  (as built), OWNER_CHECKLIST §8 P5 script.
- Acceptance audit in `docs/ACCEPTANCE_P5.md`; demo screens from CI; the PR to `master` with the
  checklist and demo steps.

## Risks

- **Money rounding.** A one-cent error is the most visible fault this phase can have. The engine
  is pure, property-tested at 1,000+ runs per property, and the only place money is divided;
  screens never add up amounts themselves.
- **Two staff on one bill.** Two tablets recording a payment for the same person at once could
  pay a due twice. Every money write locks the session row and re-checks dues inside the lock.
- **Privacy at a private table.** A bill answer or a `bill.updated` event that carries the whole
  table's figures would show one diner what another spent. Covered by ADR-070 and its tests, and
  checked again in the security review.
- **Receipt links are bearer links.** Anyone holding one sees that person's part for 30 days. They
  carry no other person's lines, are hidden in logs, and are only shown to their owner.
- **Exchange rate.** A rate changed mid-meal must not change a bill already asked for (E19); a
  payment keeps the rate it used, so a later rate change never rewrites an old payment.
- **Cash drawers.** Mixed-currency cash must count in the right drawer; the report reads tendered
  and change per currency, not the method alone.
- **API image size** (243 of 250 MB): no new API dependency; the PDF reuses what is there.
- **Scope creep into the design overhaul.** New screens use only shared components and tokens,
  so the overhaul can restyle them later in one place.
- **Receipts and tax.** The owner chose no tax wording on receipts (question 4). Whether a
  restaurant must also issue a VAT invoice is the restaurant's matter; Phase 5 adds none.

## Working method

As in Phase 4: per task implement → tests → gates (HANDOFF §6) → PROGRESS → Conventional Commits
→ push after every commit → CI green; exact dependency versions at least 3 days old; the API
image size checked after any change to the API's dependencies; Playwright runs in CI when the
container cannot download a browser. Staff screens and the Bill tab use only the shared
components and design tokens in `packages/ui`, with no one-off colours, fonts or sizes.

## Open questions (answered with defaults; say if you want a different choice)

**Owner, 2026-12-23:** "yes" to the defaults, except question 4 (no tax wording on receipts).
The plan is approved when this pull request is merged.

**Owner decisions:**

1. **"Ask for the bill" on the phone.** Default: the button now really asks for the bill: the
   rate locks, staff are alerted, and diners at that table can't add or send more dishes until
   staff reopen it (a late dessert is one tap for staff). Alternative: it stays a waiter call, and
   only staff ask for the bill from their screen.
2. **Who switches to "Split equally" on the phone.** Default: the host (and staff); everyone sees
   the same split, and it can't change once someone has paid. Alternative: anyone at the table.
   At a table where each phone orders on its own, there is no equal split.
3. **When a diner gets their receipt.** Default: as soon as their own part is paid ("View
   receipt" on the Bill tab), marked "The table is still open" until staff close it, then final.
   Alternative: only after the table is closed, from the thank-you screen.
4. **Receipts and tax wording.** ~~Default: receipts and the staff PDF say "This is not a tax
   invoice"~~. **The owner, 2026-12-23:** "for 4 there is no need to word anything for the tax".
   So receipts, the WhatsApp summary and the staff PDF carry no tax disclaimer and no tax line;
   no VAT invoice is built. **Changed by the owner on 2026-12-24:** the VAT line is back on
   receipts and the staff PDF, as on the Bill tab (ADR-073); every "no tax wording" above is
   replaced by it. Still no disclaimer and no VAT invoice.
5. **Paying before the bill is asked for.** Default: staff can record a payment at any time (a
   café that is paid at the counter); it uses the restaurant's current rate and keeps it.
   Alternative: payments only after the bill is asked for.
6. **New dependencies.** Default: none. The engine is our own code, receipt links use the same
   signing as the participant token, and the staff PDF reuses the table-tent PDF library and
   fonts. A task that finds it needs a library asks you first.
7. **When the daily report's day ends.** Default: at 5 AM in the restaurant's timezone, so a table
   closed at 1:30 AM counts with the evening before. Alternative: at midnight.

**Technical defaults** (recorded in the ADRs above): one pure engine shared by API, phone and
console; the change calculator in the same package; cash recorded as one method and counted by
currency from tendered minus change; `payment_notes` as a small table of its own; custom split
amounts and "include everyone" on the session; every money write under the session row lock;
receipt tokens signed with `RECEIPT_TOKEN_SECRET`; the report built from snapshots and payments;
merging sessions and reopening a closed session left for a later manager tool.

## Needs owner

Nothing blocks Phase 5. Helpful but optional: answers to the questions above, a native-speaker
look at the new Arabic strings (bill and receipt words matter), and four phones (or browser
windows) and a tablet for the demo. Still open from earlier phases: the product name and web
address (before real tents and shared receipt links), the privacy and allergen drafts, and
`CLIENT_IP_HEADER` on the diner, the console and the API at deploy.

## Verification

- **Local:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`;
  integration tests against the local PostgreSQL, Redis and SeaweedFS; `pnpm openapi`;
  `node scripts/check-i18n.mjs`; `pnpm db:migrate && pnpm db:seed --with-session` twice (the
  second run writes nothing).
- **CI on every push and on the PR:** every job green, including the group suite with scenarios 6
  and 9, Lighthouse and the 180 KB first-JavaScript ceiling on `/t/{token}`, the visual
  snapshots, the Docker images under 250 MB, CodeQL on the PR.
- **Demo steps (PR body):**
  1. `pnpm dev:infra && pnpm db:migrate && pnpm db:seed && pnpm dev`.
  2. Four phones (or browser windows) join Table 5 as Rami, Nour, Karim and Maya; they share a
     hummus and send their orders; staff accept them.
  3. Rami taps **Ask for the bill**: every phone's Bill tab shows each person's total in USD and
     LBP, adding up to the bill; Rami taps **I'll pay for…** and picks Nour.
  4. On the staff tablet, open the table's Bill tab: Rami's note is there. Record $40 cash for
     Rami and Nour, hand back the suggested change in USD and LBP, then record a Whish payment for
     Karim and cash LBP for Maya.
  5. Nour's card says "Covered by Rami". Every balance is 0; **Close table**.
  6. Every phone shows the thank-you screen with **View receipt**; open one in Arabic and share
     it on WhatsApp; print the staff PDF.
  7. Open **Reports → Daily**: the totals by method and currency match the table, and the CSV
     downloads.
