# Phase 5 acceptance audit

Every "Do", "Accept" and "Test" line of `docs/IMPLEMENTATION_PLAN.md` §PHASE 5 (P5-T01 to P5-T05),
P5-T06, the owner's answers of 2026-12-23 and 2026-12-24, the lines of the approved plan
(`docs/plans/phase-05-plan.md`) and of GROUP_ORDERING §7, §8 and §12 that the implementation plan does not
have, and the demo checkpoint, checked on 2026-12-24 against the code on `phase/05-bill` (after the
security review, `11c3ab6`). The design is in ADR-069 to ADR-074; each task's session log is in HANDOFF §12.

**How it was done.** The code and the tests were read, and the results are those of CI on the security review's
last code ([CI 594](https://github.com/assemabdelmalak/demo/actions/runs/51583362318)). The project's packages
were not installed in the session's container, so nothing was run there.

**Result:** 93 lines. 80 met; 8 met differently, each with a recorded decision; 5 not met or later, with
a reason: opening a closed table again and putting two tables together (the plan left both for a later
manager's tool), the French words (no French exists in the product yet), and the runs only the owner can make:
real phones, a real receipt printer. Nothing needed fixing in the code. The audit corrected a few places where
the specs said more than was built (GROUP_ORDERING §8, §10 and UX_SPEC §8).

States: ✅ met · ↔ met differently (decision recorded) · ⏭ not met or later (reason given).

## P5-T01 Billing engine

| Line | State | Where |
|---|---|---|
| `computeBill()` in `packages/shared/billing`, exactly per GO §7 | ✅ | `compute-bill.ts` (ADR-069), a pure function used by the API, the phone and the console |
| The largest remainder allocator | ✅ | `allocate.ts`, the only place money is divided; `allocate.test.ts` |
| Tax inside the prices or on top of them | ✅ | Each person's tax follows what they are taxed on; `compute-bill.test.ts` "service and tax" |
| Service | ✅ | Same tests |
| Discounts on a dish, a person or the bill | ✅ | Two on the same thing are each worked out from the full amount, so their order never matters (ADR-069) |
| The second currency with the rounding difference | ✅ | Pounds beside dollars, and dollars beside pounds for a restaurant that prices in pounds (E18) |
| Payment statuses, "covered by" included | ✅ | `unpaid`, `partial`, `paid`, `covered_by` with who paid |
| Equal and custom splits (GO §7.3, §7.4) | ✅ | P5-T01.b; custom amounts count only while they come to the bill |
| Accept: GO §7.5 to the cent | ✅ | $15.04, $17.79, $21.62 of $54.45, their pounds, the 5,000 LBP difference; also in a browser, `console.group-bill.spec.ts` |
| Accept: all invariants hold | ✅ | "every table (GO §7.2 invariants)" |
| Test: unit and property, at least 1,000 runs each | ✅ | 1,000 random tables a property, 2,000 for the arithmetic and the cash |
| Test: 95 % coverage | ✅ | Billing at 100 % of lines and 98 % of branches in CI 594; CI fails under 95 % |

## P5-T02 Bill API and the phone's Bill tab

| Line | State | Where |
|---|---|---|
| `GET …/bill` | ↔ | No `?mode=`: the split is the table's own, and a screen previews with the same engine (ADR-070) |
| The bill request locks the rate | ✅ | E19; `bill.int.test.ts` "locks the LBP rate when the bill is asked for…" |
| Payment notes | ✅ | ADR-071; one standing note a person, never a payment |
| Bill tab: the mode switch | ✅ | The host switches, the others read it; by person or equally |
| Bill tab: a card for each person, mine first | ✅ | `table-bill.test.ts` (diner); `diner.bill.spec.ts` |
| "I'll pay for…" | ✅ | Several people and a way to pay; every phone and staff see it |
| Request the bill | ✅ | **Ask for the bill** asks first; the call sheet's **Request the bill** opens the tab |
| Accept: totals update live on any change | ✅ | `bill.updated` on every change that touches the bill; `diner.bill.spec.ts` |
| Accept: pounds at the locked rate after the request | ✅ | `console.group-bill.spec.ts`: a new rate a moment later changes no phone, not even one that loads again |
| Test: integration and E2E | ✅ | `bill.int.test.ts`; `diner.bill.spec.ts` (en, ar, 360 px, axe) |

## P5-T03 Staff bill screen and payments

| Line | State | Where |
|---|---|---|
| A card for each person | ✅ | The **Bill** tab of the table's detail (P5-T03.b) |
| Record a payment for one or several people | ✅ | From a card, a note or the table |
| The method picker | ✅ | Cash, Card, Whish, OMT, Bank transfer, Another way. Cash is one way to pay, counted by currency (ADR-072) |
| What was handed over, in each currency | ✅ | **Exact amount** fills in what the bill shows |
| The change calculator (GO §12) | ✅ | `suggestChange()`; staff may type what they really give back |
| A tip | ✅ | Its own field, or **Keep it all as a tip** |
| A reference (Whish, OMT) | ✅ | Staff see its last four characters again; a card's whole number is refused (security review, L4) |
| Amounts filled in from what each person owes, and editable | ✅ | An amount nobody typed follows the bill |
| Discount dialog (manager) | ✅ | The bill, a person or a dish; percent or amount; a reason (P5-T03.c) |
| Void a payment (manager, reason) | ✅ | The payment stays in the list, struck through |
| Validation: the parts come to the payment | ✅ | A payment's amount is the sum of its parts; the cash must come to it and the tip (`422 CASH_MISMATCH`) |
| Validation: more than is due is a tip | ↔ | Or change; more for a person than they owe is refused with what they owe (`409 PAYMENT_OVER_DUE`), never kept as credit (GO §8) |
| Accept: GO §7.5's payment example | ✅ | $40 for $32.83 gives $7 and 15,000 LBP, Nour covered by Rami: `table-bill.test.ts` (console), `change.test.ts` |
| Accept: change for dollars and pounds together | ✅ | `change.test.ts`; `console.group-bill.spec.ts` ($30 and 300,000 LBP, 45,000 LBP back) |
| Accept: permissions are enforced | ✅ | `authz.int.test.ts`; a waiter has no discount or void button (`console.bill.spec.ts`) and gets `403` |
| Test: unit, integration, E2E | ✅ | As above; `console.bill.spec.ts`, `console.bill-changes.spec.ts` (en, ar, tablet and phone width) |

## P5-T04 Close and receipts

| Line | State | Where |
|---|---|---|
| Close with nothing left to pay | ✅ | `409 BALANCE_DUE` with who owes what |
| Force close (manager and reason) | ✅ | `403` for a waiter; audited; the report shows it as left unpaid |
| `bill_snapshots` kept | ✅ | In the closing transaction, with every name a receipt prints; the API's role cannot change one |
| `session.closed` sent | ✅ | To each person's own room, with their own receipt's link and nobody else's (ADR-073) |
| A receipt page for each person by a signed link, 30 days | ↔ | `/receipt/{token}`; the 30 days count from the close, not from when the link was made (ADR-073) |
| Share on WhatsApp by a `wa.me` link | ✅ | The summary and the link; nothing is sent by the app. The test reads the link and never opens it |
| The whole bill as a PDF for staff | ✅ | **Print bill**, 80 mm wide, open or closed; `receipt-pdf.test.ts` |
| Accept: E9 | ✅ | "New items added since your payment", said by the server, so also on a phone opened later |
| Accept: E10 | ✅ | No payment, void or discount after the close (`410`). Opening a closed table again: see below |
| Accept: receipts in `ar` and `en` | ✅ | `diner.receipt.spec.ts`; the PDF in both languages |
| Test: integration and E2E | ✅ | `bill.int.test.ts` (closing and receipts); `diner.receipt.spec.ts`, `console.floor-table.spec.ts` |

## P5-T05 Daily report

| Line | State | Where |
|---|---|---|
| Console Reports → Daily | ✅ | **Reports** in the owner's pages, any day, en and ar (P5-T05.b) |
| Totals by method and currency | ✅ | Each way to pay, and what each drawer gained in dollars and pounds |
| Covers, sessions, average people, dishes sold | ✅ | A table closed with nothing on it is not counted (ADR-074) |
| Voids, discounts, tips, unsettled amounts | ✅ | Voids are in no total and stand on their own |
| CSV export | ✅ | **Download CSV**: a row a payment, then the totals; no diner's name, note or reference |
| Accept: it reconciles with the day's `bill_snapshots` | ✅ | `bill.int.test.ts` "adds up a day's tables with their payments, and agrees with what was kept" |

## P5-T06 The bill in the group suite

| Line | State | Where |
|---|---|---|
| TESTING §4 scenario 6 (the whole bill) | ✅ | `console.group-bill.spec.ts` (en, ar), every amount to the cent |
| TESTING §4 scenario 9 (an old tab after the close) | ✅ | `console.group.spec.ts` (`@smoke`); it found a phone that slept through the close, fixed (ADR-061) |
| Demo pictures of the Bill tab, the staff bill, the receipt and the report | ✅ | 12 screens in each language, CI's `demo-screens-bill` file |
| Accept: all green in CI | ✅ | CI 594: `e2e-smoke` 235, `e2e-group` 6 |

## The owner's answers

| Line | State | Where |
|---|---|---|
| Asking for the bill stops new dishes until staff open the table again (question 1) | ✅ | The words say so before a phone asks |
| The host or staff switch to an equal split, until someone pays (question 2) | ✅ | `409 SPLIT_LOCKED` |
| A receipt as soon as one's own part is paid (question 3) | ✅ | Marked as still open until the table closes |
| The VAT line on receipts and on the bill screens (2026-12-24, in place of question 4) | ✅ | On the phone's receipt and the printed bill, inside the prices or on top; the receipt's sums come to its total over random bills (`receipt.test.ts`, shared) |
| Payments before the bill is asked for (question 5) | ✅ | At the restaurant's rate then, kept on the payment |
| No new dependency (question 6) | ✅ | No package was added; the lockfile is `master`'s |
| The report's day ends at 5 AM (question 7) | ✅ | `report.test.ts`, `bill.int.test.ts`, to the millisecond |
| Owners and managers have the live floor (2026-12-24) | ✅ | `/r/{rid}/floor`; `console.bill-changes.spec.ts`, `console.roles.spec.ts` |
| A shared receipt opens in the restaurant's own language on a phone that never chose one (2026-12-24) | ✅ | A phone's own choice still wins; `diner.receipt.spec.ts` |
| Where each phone orders on its own, asking stops that phone alone (2026-12-24) | ✅ | Migration `0024` (ADR-070); `bill.int.test.ts`, `diner.bill.spec.ts` |

## Lines of the plan and GROUP_ORDERING not in the implementation plan

| Line | State | Where |
|---|---|---|
| Staff open the table again after the bill was asked for; the rate unlocks | ✅ | **Open the table again** (E19) |
| Staff set a custom split; saving waits until nothing is left to share out | ✅ | `console.bill-changes.spec.ts`; `422 CUSTOM_SPLIT_TOTAL` |
| "Close table" is enabled once every balance is 0 (GO §8) | ↔ | The button is always there and says who still owes how much, with the way to the bill (ADR-073) |
| Staff print or share the receipt (GO §8) | ↔ | Staff print; sharing is the diner's, from their own receipt, so staff never handle a person's link |
| A table where each phone orders on its own keeps each bill private | ✅ | Answers, live events and receipts; the security review tried it again |
| Limits: 30 reads and 2 requests a person a minute | ✅ | And 10 changes of the split or a note (security review, L1) |
| Two tablets at one table | ✅ | The session's row is locked; the second is refused with what is still due |
| References never in logs, events, Sentry or analytics | ✅ | The security review closed the one way out (M1), also for `master` once this merges |
| The table bar and the Table tab count a shared dish by exact parts | ✅ | `runningTotals`; `diner.bill.spec.ts` ($3.01 and $3.00 of $6.01) |
| The offline banner says that ordering comes back (left over from Phase 4) | ✅ | At a table where diners order (P5-T02.b) |
| The words in English, Arabic and French | ⏭ | English and Arabic are complete. The French catalogues are empty for the whole product: French comes later (CLAUDE §1) |
| `bill_view` and `receipt_view` in the menu's figures | ↔ | Both sent; a shared link opened by somebody else is not counted (ADR-073) |
| The menu's first JavaScript under 180 KB; the API's image under 250 MB | ✅ | `FIRST_LOAD_JS_CEILING` in the browser tests; the Docker job |
| Tablets go through the console for the bill, payments and printing | ✅ | `device-relay.test.ts`; `console.bill.spec.ts` works on a shared tablet with a PIN |
| Opening a closed table again with an adjustment (E10, manager) | ⏭ | Not built: the plan left it for a later manager's tool. A closed table stays closed; staff cannot correct its payments |
| Putting two tables' sessions together (E14) | ⏭ | Not built, for the same reason. Staff can move a party to a free table and dishes between people |

## Demo checkpoint P5

| Line | State | Where |
|---|---|---|
| The four-phone table asks for the bill and sees each person's total in USD and LBP | ↔ | Run in CI with three phones, GO §7.5's own people and amounts (`console.group-bill.spec.ts`); four phones are the owner's script |
| Rami pays for Nour | ✅ | The note, then "Covered by Rami" on every phone |
| Staff record cash in USD with LBP change | ✅ | `console.bill.spec.ts` ($20 for two); with pounds handed over too in `console.group-bill.spec.ts` |
| Staff record a Whish payment | ↔ | Through the API in the integration and phone tests; on the staff screen the browser tests tap Card, the same form with a reference. Tapping Whish is in the owner's script |
| Staff close the table and everyone sees their receipt | ✅ | Three phones, each its own receipt, final, with nobody else's dishes |
| The daily report matches | ✅ | The same money in the report, by way to pay and by drawer |
| The owner's run with real phones | ⏭ | By hand (`OWNER_CHECKLIST.md` §8, P5) |
| A bill printed on a real receipt printer | ⏭ | By hand: the PDF is made and checked, no printer has been tried |
