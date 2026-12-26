# Security review of Phase 5 (2026-12-24)

An attacker's pass over everything Phase 5 built for the bill: asking for it and reading it, the
split and the "I'll pay for…" notes, payments, discounts and voids, two tablets at one table,
closing and the kept bill, receipt links and their page, the printed bill, the daily report and its
file, a table where each phone orders on its own (ADR-067, ADR-070), idempotency, tenancy on every
new route and table, and where names, notes and payment references end up (live events, logs,
Sentry, analytics, the audit log). It follows "Security review of Phase 5" in
`docs/plans/phase-05-plan.md`.

**How it was done.** The project's packages were not installed in this session's container, so
the tests ran in CI alone. The code was read whole, and every question the existing tests did not answer
became a test. The tests were pushed **before any fix** (`6a53cd9`,
[CI 592](https://github.com/assemabdelmalak/demo/actions/runs/51581925020)), against CI's
PostgreSQL 17 and Valkey with the API in-process, genuine device cookies, signed-in owners, managers
and waiters, and restaurants of their own. "Real output" below is that run's. The fixes followed
(`cf5447f` to `a000c02`). No live site was touched.

Severity, as in Phases 1 to 4: **High** = breaks a documented security control with a request
anyone in the stated position can send; **Medium** = weakens a control or needs resources to
exploit; **Low** = defence in depth, an operator mistake, or a later phase's problem.

| # | Finding | Severity | State |
|---|---|---|---|
| M1 | A failed database statement wrote every value it was sent into the logs and Sentry | Medium | Fixed on this branch; **`master` has it** |
| L1 | One phone changing the split quickly used up the other phones' bill reads | Low | Fixed |
| L2 | The API's database role could rewrite a payment or a discount | Low | Fixed |
| L3 | A table label could run as a formula where files are split by semicolons | Low | Fixed |
| L4 | A card's whole number could be kept as a payment's reference | Low | Fixed |
| L5 | A name starting with an invisible character stopped a table's bill from printing | Low | Fixed |
| L6 | Anyone holding a table's code can ask for its bill, and a host can change its split | Low | Open (HANDOFF §10) |
| L7 | The worker keeps a failed job's database error, values included, in its queue | Low | Open (HANDOFF §10) |
| L8 | Closed bills keep diners' first names with no end date | Low | Open (HANDOFF §10) |

**No High finding.** No amount came from a phone, nobody was paid for beyond their due, no role did
more than GROUP_ORDERING §6 allows, no table was reached through another restaurant, no receipt
link showed another person's dishes, and a phone that orders alone learned nothing of another's bill.

**M1 is older than Phase 5** and is in `master` too: it comes from how failed statements are logged,
since Phase 1. It is fixed on `phase/05-bill` and reaches `master` with the phase's pull request.
Nothing is deployed yet, so no real person's data went into a log.

## M1 · A failed statement wrote its values into the logs and Sentry (Medium, fixed)

**What:** when a statement fails for any reason (a broken rule, a lost connection, a timeout), Drizzle's
error says `Failed query: <the SQL>` and then `params:` with **every value it was sent**. The API
and the worker log an unexpected error's message and stack, and send both to Sentry. So a payment
that failed to save would have written its reference, and a dish its note and a join its name, into
the logs and to Sentry. SECURITY §2 says that none of these is ever logged. It takes a failure,
which an attacker cannot order at will, so it is Medium.

**Real output before the fix:** a real failed insert through the logger's own serialiser held the
diner's note (`expected '{"type":"Error","message":"Failed que…' not to contain 'Rania'`), and a
payment's insert in a Sentry event ended in `params: WHISH-998877`.

**Fix** (`cf5447f`): `withoutQueryValues()` in `packages/config/src/logging` cuts everything after
`params:` and leaves the SQL, which holds no values. `serializeError()` uses it on the message, the
stack and every cause; `scrubEvent()` uses it on a Sentry event's message and exceptions.

**After:** `Failed query: insert into … values ($1, $2)` and `params: [redacted]`; the stack's
frames and the database's own reason stay, so a fault can still be found.

**Tests:** `logging.test.ts`, `observability.test.ts`, and `constraints.int.test.ts` with a real
failed statement, which also fails if Drizzle ever words its error another way.

## L1 · One phone could stop the others from reading the bill (Low, fixed)

**What:** a phone reads its bill at most 30 times a minute, and every change of the split or of an
"I'll pay for…" note makes every open Bill tab at the table read it again. The changes themselves
had only the API's general limit of 300 a minute. A host switching the split back and forth, or
anyone at the table changing their note, used up the other phones' 30 reads, and their Bill tabs then
showed an error until the minute was over. No money was affected.

**Request:** the split changed eleven times in a minute by one person. **Before the fix:** the
eleventh change was accepted. **After** (`bce9ed4`): 10 changes a person a minute, the split and the
note together; the eleventh is `429 RATE_LIMITED` with `Retry-After`. A change that changes nothing
costs nothing; other people on the same Wi-Fi and staff are not affected.

**Test:** `bill.int.test.ts` › "limits how often one person changes the split or their note, so the
others can still read".

## L2 · The API could rewrite a payment (Low, fixed)

**What:** a payment is never changed, only voided, and a discount only taken off (SECURITY T8,
ADR-072). The API's code does exactly that, but its database role was allowed to change any column
of both tables, so one mistaken statement later could have changed a recorded amount without a
trace.

**Before the fix:** `update payments set amount_minor = 1` as the API's role was accepted. **After**
(`c3fc52d`): migration `0025` lets the role set only the columns that void one (`voided_at`,
`voided_by_user_id`, `void_reason`; on a discount `voided_at`); all eleven other changes tried are
refused by the database (`42501`). Voiding and removing work as before.

**Tests:** `rls.int.test.ts` › "lets the API void a payment and take a discount off, and rewrite
neither (SECURITY T8)" and the privilege matrix.

## L3 · A table label as a formula, on computers that split files by semicolons (Low, fixed)

**What:** the daily report's file puts an apostrophe before a table's label that a spreadsheet would run as
a formula. It looked only at the label's start. A computer with French regional settings, common in
Lebanon, splits the file at semicolons instead of commas, so in a table called `A;=1+1` the part after
the semicolon starts a cell of its own and runs. Only an owner or manager names tables, so it takes one
colleague acting against another. The wide forms of `=`, `+`, `-` and `@` were not looked for either.

**Fix** (`d60da4f`): the apostrophe now goes before a formula's start after any semicolon too, and before
the wide signs: `A;=1+1` → `A;'=1+1`. Ordinary labels (`A;B-5`) are untouched. **Test:**
`report-csv.test.ts`.

## L4 · A card's whole number as a payment's reference (Low, fixed)

**What:** the reference of a card payment is free text for what the slip says. Nothing stopped a
waiter from typing the whole number of a guest's card into it, and the product must never hold
one (it would bring the card companies' security rules with it). Staff would see its last four characters,
but the database would hold it all.

**Fix** (`38b6828`): for a card payment, a text holding a number that passes the card companies' own check
is refused, with or without spaces or dashes and with an expiry after it: `400 VALIDATION_FAILED`
from the API, and on the tablet a message at the field, in English and Arabic, asking for the slip's
code instead. An approval code, a card's last four digits and the terminal's 12-digit reference are taken as
before. **Tests:** `bill.test.ts` (shared, with the numbers the card companies publish for testing)
and `table-bill.test.ts` (console).

**Left as it is:** other ways to pay are not checked, since a transfer may be numbered any way, and
about one 16-digit number in ten that is no card would be refused (the staff member then types part
of it).

## L5 · A name that stopped the whole bill from printing (Low, fixed)

**What:** a diner may be called almost anything (any script, emoji, 1 to 24 characters). The library
that draws the printed bill gives a soft hyphen (U+00AD, which nobody sees) the font of the character
before it. A name that **starts** with one has none before it, and the library fails, so **Print bill**
answered `500` for the whole table, also after it closed, for as long as that name was on it. One phone could
do this to its own table. The bill on the screen, payments and closing were not affected.

**Real output before the fix** ([CI 593](https://github.com/assemabdelmalak/demo/actions/runs/51582264855)):
`TypeError: Cannot read properties of null (reading 'unitsPerEm')`.

**Fix** (`a000c02`): `pdfText()` in `apps/api/src/common/pdf-fonts.ts` leaves soft hyphens out of
every name, label and note a PDF draws. The printed table codes have it too: there only the owner
types the names, and it is the same library.

**Tests:** `receipt-pdf.test.ts` › "draws whatever names people and dishes have", which prints a
bill for each of sixteen odd names in English and Arabic (joined emoji, invisible, combining and
right-to-left characters, unassigned code points, scripts the fonts do not have, markup), and
`qr-pdf.test.ts`.

## Low, open

- **L6 · Anyone holding a table's code can ask for its bill.** It adds to L2 of the Phase 4 review and
  SECURITY T2 (a leaked or photographed code): someone who joins from outside can now also press "Ask for
  the bill", which stops new dishes at a table that orders together until staff press **Open the
  table again**, and if they are the host, change the split until somebody pays. They cannot change what
  anyone owes in all, and staff see who asked. Where each phone orders on its own, it stops only
  their own. **Today:** the host or staff remove the person, or staff print a new code for the
  table. **P10:** together with the join limits of Phase 4's L2.
- **L7 · The worker's failed jobs keep the database's own words.** The queue keeps a failed job's error
  in Valkey and shows it on the queue board, which only the super admin can open. After M1 the logs and
  Sentry are clean; the queue's own copy is not cut. Phase 5 added no job that writes names or references.
  P9 or P10: cut it where the worker reports a failure.
- **L8 · Closed bills keep diners' first names with no end date.** Receipts stop opening 30 days after
  the close; the kept bill stays for the restaurant's books, with the names people typed. How long
  names are kept belongs with the privacy notice and P10's retention job.

**Noted, not findings:** an error logged by its name and message alone (`errorFields`, the sign-in
library's logger) prints as `[object Object]`: useless for finding a fault, but it leaks nothing.
A waiter may void a dish that was accepted and then paid for; GROUP_ORDERING §6 allows it, it is
audited, and the money given back is a figure of its own in the daily report. A payment in pounds may differ
from what is due by half a rounding step (ADR-072).

## Tried and held

"New" below marks the tests this review added that passed on the code as it was.

**Money is whole numbers and never the phone's.** New: a phone's custom amounts, a total or an amount
in a note → `400`; a phone on the payment, discount, close and reopen paths → `404`, and on the staff
paths → `401` or `403`; staff amounts of 0, -1, 0.5, 10,000,000,000, `"100"` and `null`, a person named twice, a rate,
a total or a recorder of the caller's own, a negative tip, discount or custom share → `400`. The version, the
events and the bill did not change.

**Roles (GROUP_ORDERING §6).** The authorisation matrix has a row for every bill, payment, discount,
void, receipt and report route: a waiter records payments and neither voids nor discounts nor
forces a close; the kitchen reaches none; reports are for owners and managers and never for a
tablet's PIN session.

**Tenancy.** An owner of another organisation → `404` on every route (the matrix), and Row Level
Security on every table, `payment_notes` and `bill_snapshots` included (`rls.int.test.ts`). New: a
**sister restaurant of the same organisation**, where Row Level Security lets the owner see both,
so only the route's own check stands: all 11 bill routes → `404`, nothing changed, and nothing in
the sister's report.

**Two tablets and one key.** Two payments at once for the same due: one is recorded, the other is
`409 PAYMENT_OVER_DUE`. New: one key sent twice at the same moment records one payment, and the same key
with another body is `422 IDEMPOTENCY_MISMATCH`; a payment, a discount and a forced close sent together,
in whichever order they land, leave a kept bill equal to the payments and discounts on record.

**Receipt links.** A link carries a 128-bit signature under a key of its own: a changed character, another
secret, or 30 days after the close → the same `404`. One person's link shows that person's
dishes and parts and nobody else's; no live event carries a link to anyone but its person; the
page is `noindex`, `no-store` and sends no address to other sites, and the phone's offline copy never keeps it.

**A table where each phone orders on its own.** New: after a request, two discounts, two payments, a
void and a reopening on Rami's part, Lina's phone heard only her own totals, never his ID or his
dish's, and her bill and state were as before. Totals for the table are `null` and notes empty.

**The report and its file.** No diner's name, note, reason or reference in the file; the day's edges to
the millisecond; another restaurant's money never in it.

**References, names and notes.** The reference stays in its row: staff see its last four characters
(`referenceEnding`), the audit log a yes or no (`hasReference`), and events and analytics nothing.
Phase 5's log lines carry IDs only; receipt addresses are masked in request logs. M1 was the one way out.

**Names on screens** are React text everywhere; on paper, see L5.
