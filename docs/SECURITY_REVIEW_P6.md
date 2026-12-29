# Security review of Phase 6 (2026-12-29)

An attacker's pass over everything Phase 6 built for reading a menu with AI: the files owners upload, the
private pictures of their pages and the links to them, starting, reading, changing and applying an import,
text on a menu that tries to instruct the model, translating and the glossary, allergen suggestions, what is
sent to Anthropic and where its key lives, the monthly spending limit, tenancy and roles on every new route,
and where a menu's words end up (logs, Sentry, the queue, Valkey, the audit log). It follows "Security review of
Phase 6" in `docs/plans/phase-06-plan.md`.

**How it was done.** The code was read whole. What the existing tests did not answer became a test or a
measurement against the built packages in this session's container (PostgreSQL 16 and Redis). Each fix has
a test that was seen to fail on the code as it was. The rewritten functions
(CSV, prices, joining pages) were run beside the old ones on more than 5,000 random inputs each and gave the same
answers. CI then ran everything on PostgreSQL 17, Valkey and the file store. No live site was touched and **no real
AI call was made.** Times below are from this container; they show the growth, not a server's exact figure.

Severity, as in Phases 1 to 5: **High** = breaks a documented security control with a request
anyone in the stated position can send; **Medium** = weakens a control or needs resources to
exploit; **Low** = defence in depth, an operator mistake, or a later phase's problem.

| # | Finding | Severity | State |
|---|---|---|---|
| H1 | One crafted CSV menu could hold up the worker, and live orders with it, for over an hour | High | Fixed |
| M1 | A very long menu held up the worker while its pages were joined | Medium | Fixed |
| M2 | Every change of a draft left a whole copy of it in Valkey for a day, with no limit on added dishes | Medium | Fixed |
| M3 | A full glossary made translating a long menu hold up the worker | Medium | Fixed |
| L1 | The queue kept a failed job's database values (L7 of the Phase 5 review) | Low | Fixed; **`master` has it** |
| L2 | A menu's own text could close the tag that marks it as data | Low | Fixed |
| L3 | A printed "gluten-free" in a heading or beside a size was not flagged | Low | Fixed |
| L4 | Half a character in an answer made a page fail after it was paid for | Low | Fixed |

**H1 and M1 to M3 were never on `master`:** they came with Phase 6 and were fixed on its branch before its pull
request. Nothing is deployed yet. Nobody reached another restaurant's import, page, draft or suggestion, no
allergen was set or confirmed by anything but a person, and the key and a menu's pictures stayed where they belong.

**Why time counts here.** The worker does one thing at a time in one process, and that process also passes on the
live events of every restaurant's tables and kitchen. Code that thinks for a minute without a pause stops all
of them for a minute. H1, M1 and M3 are three ways to make it do so.

## H1 · One CSV menu could stop the worker (High, fixed)

**What:** the CSV reader looked at the whole cell read so far each time it met a quotation mark. A cell that starts
with a letter and goes on with nothing but quotation marks made the work grow with the square of its length. Any
owner or manager may upload a CSV file of up to 5 MB.

**Before:** 200 KB of such text took 6.4 s; by that growth a 5 MB file would take over an hour.
**After** (`17adb4c`): 18 ms for 200 KB. The reader counts what it has seen instead of looking again; ordinary
files of 5 MB take 0.3 to 0.6 s.

**Test:** `csv.test.ts` (time, and the odd uses of quotation marks that must read as before).

## M1 · Joining the pages of a long menu (Medium, fixed)

**What:** each dish was compared in full with every other to find the ones printed twice, and the middle price of
the menu was worked out again for every dish. An import may hold 30 pages or a long CSV file.

**Before:** 2.2 s for 500 dishes, 8.2 s for 1,000, 74 s for 3,000. **After** (`da24e4f`): 0.1 s, 0.12 s and 0.73 s.
Only dishes that share a printed name are compared, which was always the first condition, and the middle price is
worked out once.

**Test:** `merge.test.ts` › ten pages of 100 dishes.

## M2 · Copies of drafts in Valkey (Medium, fixed)

**What:** the answer to every write is kept for 24 hours, so that a request sent twice is made once (ADR-015). A
change of an import's draft answers with the whole draft, so every tap kept another copy. The API's general limit
allows 300 changes a minute, and dishes could be added without end, which made each copy larger. Valkey also
holds the queues, limits and locks, and is set never to throw anything away: when it is full, writes fail, for every
restaurant. The copies also held the menu's words longer than the draft itself could live after a cancel.

**Before:** the menu's words were in Valkey after one change; a draft of 3,000 dishes is about 1.7 MB a change, and one
change took 1.2 s of the API's time. **After** (`81d2756`): only the fact that the change was made is kept, and a
request sent twice answers with the draft as it is now, still made once. At most **1,000 dishes** in a draft when they
are added by hand (`400` on `change.name`); what a menu prints is never cut. One change takes 0.07 s at 1,000 dishes.

**Tests:** `imports.int.test.ts` › a change sent twice is made once, and none of its words is in Valkey; the limit.

## M3 · A glossary of 200 terms (Medium, fixed)

**What:** before translating, every text is looked up in the owner's glossary. Each term was prepared again for
every text and for every request.

**Before:** 3,000 texts with 200 long terms took 25 s without a pause. **After** (`ab83e50`): 0.25 s. The terms are
prepared once; the first of two matching entries still wins.

**Tests:** `translate-texts.test.ts` › a long menu with a full glossary; which entry wins.

## L1 · A failed job's values in the queue (Low, fixed)

**What:** open since the Phase 5 review (L7). When a database statement fails, Drizzle's error holds every value it
was sent. Logs and Sentry were cleaned then; the queue's own copy, kept for 7 days and shown on the super admin's
queue board, was not. Phase 6 writes whole menus from jobs, so it now held a menu's words.

**Fix** (`bdf1605`): every processor cuts the values out of the error's message and stack before the queue
sees it (`cutQueryValues` in `packages/config/src/logging`). The SQL and the reason stay.

**Tests:** `reporting-worker-host.test.ts`, and `import-queue.int.test.ts` with a job that fails in a real queue. It reaches
`master` with the phase's pull request.

## L2 · Text that closes its own tag (Low, fixed)

**What:** a CSV menu goes to the model between `<page>` tags, and the model is told that what stands between them is
data. A cell holding `</page>` ended the data early, and what followed could pass for our own words. The model has no tools
and can only fill the fields of a menu, so the most an owner gained was a wrong reading of their own menu.

**Fix** (`f965339`): a tag of that name inside the menu's text is written with another sign. Translating and
suggesting already did so. **Test:** `read-menu-page.test.ts`.

## L3 · Promises printed in a heading (Low, fixed)

**What:** a printed "nut-free" beside a dish is taken out, kept as the menu's words and flagged (ALLERGEN_SAFETY §3).
"Gluten-free pizzas" as a **heading**, or "GF" beside a size, was not looked at, so its dishes could be accepted together
without a word. It never set an allergen.

**Fix** (`f965339`): such a heading flags every dish under it, and such a size its dish.
**Test:** `imported-page.test.ts`.

## L4 · Half a character (Low, fixed)

**What:** some characters are stored in two halves. An answer holding one half alone cannot be saved by PostgreSQL:
the page failed after it was read, and was read, and paid for, again.

**Fix** (`f965339`): lone halves are removed like other invisible characters. **Test:** `clean-text.test.ts`.

## Tried and held

**Tenancy and roles.** Every route of the import, translating and suggesting has its row in the authorisation matrix:
owners and managers only, never the kitchen, a waiter or a tablet's PIN session, `404` for another organisation's
restaurant, and Row Level Security under every new table (`rls.int.test.ts`). A run is looked up with its restaurant, so
the state of another's translation is `404`.

**Files that lie and files that are huge.** The bytes decide, not the name: SVG named PNG is refused, an empty JPEG
is "unreadable", and a picture over the limit is refused before it is drawn. A PNG of 10,000 × 10,000 took 0.4 s, a progressive
JPEG 0.8 s, four at once 0.9 s and about 525 MB of memory. A PDF is drawn in the owner's own browser and never reaches the
server. `pnpm audit`: six moderate, all in development tools.

**Private pictures.** They lie in the private bucket only, with no place or camera data; a link is for one picture and
10 minutes; the original goes once the clean copy is made, and everything goes at the import's date, in a
job that a repeat upload does not escape.

**Instructions hidden in a menu.** The models have no tools, and an answer can only fill a menu's fields. Whatever a page
says, prices are worked out by our own code from the printed text, a claim is never an allergen's status, and a person
accepts each flagged dish. Addresses and phone numbers are taken out before anything is stored.

**The allergen promise.** The worker's database role cannot set a status or a note (it may only take a confirmation away), and the database
refuses "not present" as a suggestion. What diners see (the published snapshot) holds no suggestion and nothing of an import.

**The key and the spending.** The key is in the worker's environment alone; the API and the browser never see it. The
highest price of a call is set aside in the database before it is sent, so calls side by side cannot pass the
month's limit together. The paid accuracy run starts by hand only, and CI fails if that changes.

**Slow patterns.** Every search pattern over a menu's text was given hostile text of 3,000 characters: each under 0.1 s.
Comparing two readings of a page of 400 dishes takes 0.7 s, about 3 s at the very worst; one page cannot print that many,
so it stays as it is.
*Added in the docs pass, 2026-12-29:* GitHub's code scan of the pull request (CodeQL 119) names five patterns in `packages/ai` that may
run slowly, and a temporary file of the script that draws the sample menus. Two of the five read only the stand-in's own test requests. The other
three were given the longest hostile text they can meet: 0.13 s for a whole part of a CSV file (20,000 characters), at most 0.02 s for a
text of 3,000. The script runs by hand on a developer's machine. So nothing was changed.

**Logs, Sentry, audit log, events.** IDs, counts, costs and reasons only; a menu's words are in none of them. L1 and M2 were
the two ways out.
