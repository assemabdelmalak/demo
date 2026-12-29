# Phase 6 acceptance audit

Every "Do", "Accept" and "Test" line of `docs/IMPLEMENTATION_PLAN.md` §PHASE 6 (P6-T01 to P6-T06), the owner's
nine answers of 2026-12-28, the lines of the approved plan (`docs/plans/phase-06-plan.md`) that the implementation
plan does not have, and the demo checkpoint, checked on 2026-12-29 against the code on `phase/06-ai-import` (after the
security review, `ab83e50`). The design is in ADR-075 to ADR-081; each task's session log is in HANDOFF §12.

**How it was done.** The code and the tests were read, and the results are those of CI on the security review's last
code ([CI 669](https://github.com/assemabdelmalak/demo/actions/runs/52456348607)). The simulated accuracy run was made
again in this session. **No real AI call has been made in the whole phase:** every test uses a stand-in that gives
scripted answers. So this audit says that what was asked for is built and holds together. It does not say how well AI
reads, translates or finds allergens.

**Result:** 88 lines. 67 met; 11 met differently, each with a recorded decision; 10 not met or later, with a
reason. **One of these is owed before the phase is merged: the paid accuracy run.** The audit found nothing to fix in the
code. The audit corrected places where the specs still said what was planned in October (AI_ARCHITECTURE part A, §B7.4
and §B9, ARCHITECTURE §4 and §12, UX_SPEC §7, SECURITY §2, PRD R2).

States: ✅ met · ↔ met differently (decision recorded) · ⏭ not met or later (reason given).

## P6-T01 The AI layer

| Line | State | Where |
|---|---|---|
| `LlmClient` and a client on `@anthropic-ai/sdk` | ✅ | `packages/ai/src/client/`, used by the worker only (ADR-075) |
| Current model names, answer format, effort and picture input checked in the official documentation first | ✅ | Plan, "How this plan was checked"; what had changed since October is listed there |
| Strict tools, prompt caching and the batch service | ⏭ | No Phase 6 job uses them; Phase 7 (chat) and Phase 8 (insights) check them when they need them |
| Retries and time limits | ✅ | `anthropic.test.ts`, on a faked service and clock |
| The price table and the budget guard | ✅ | The most a call can cost is set aside before it is sent; `prices.test.ts`, `budgeted-transport.test.ts` |
| Quotas for each plan | ⏭ | Plans are Phase 9. Until then: 30 pages an import, 60 a day for an organisation |
| The kill switch | ✅ | `AI_ENABLED=false`, and a switch for each organisation (SQL until Phase 9) |
| Langfuse tracing | ⏭ | Phase 7 (the approved plan). Cost, model and result of each page are in our own tables |
| `MockLlmClient` | ↔ | The stand-in is a transport under the same rules as the real one (ADR-075) |
| `usage_counters` updated | ✅ | In the same transaction as the month's total; `ai-spend.int.test.ts` |
| Accept: a live call works with a key | ⏭ | Waits for the paid accuracy run and the owner's key |
| Accept: the cost of each call is recorded | ✅ | Thrown-away attempts included; unknown cost counts in full |
| Accept: `AI_ENABLED=false` gives a typed error | ✅ | `AiDisabledError` with its reason |
| Test: cost, retries, budget guard; integration on the stand-in | ✅ | Twenty calls at once under a $1 limit: `ai-spend.int.test.ts` |

## P6-T02 The import

| Line | State | Where |
|---|---|---|
| A job for the import, its files prepared | ✅ | One private clean copy of each photo, the original deleted; CSV in parts of 100 rows (ADR-076) |
| Reading each page, with a stronger model for difficult ones | ✅ | `readMenuPage()`: Sonnet 5.6, Haiku 5.5 as the second reader, Opus 5.6 again (ADR-077) |
| Merge, translate, suggest allergens, check, then `needs_review` | ✅ | `import.finalize` (ADR-078 to ADR-080); the draft opens whatever becomes of the last two |
| Progress on `org:{oid}:imports` | ✅ | `import.progress`, `import.failed`, `import.ready`, to owners and managers |
| 30 pages an import | ✅ | `imports.int.test.ts` "takes 30 pages and refuses one more" |
| A daily page limit by plan | ↔ | 60 pages in 24 hours for every organisation; by plan in Phase 9 (ADR-076) |
| Accept: a 3-page bilingual menu gives the expected draft | ✅ | `import-extract.int.test.ts` "makes one menu of three pages in two languages" |
| Accept: some pages failing still gives a draft with warnings | ✅ | "leaves the other pages usable when one cannot be read" |
| Test: a dish printed twice, another currency, pounds with thousands marks | ✅ | `merge.test.ts`, `draft.test.ts`, `menu-price.test.ts` |

## P6-T03 The import screens

| Line | State | Where |
|---|---|---|
| Menu → Import | ✅ | `/r/{rid}/menu/import` |
| An onboarding step | ↔ | The wizard of UX §7 does not exist: the settings page of a new restaurant offers **Import a menu** at the top (ADR-078, P6-T03.c) |
| Several files at once, and the camera | ✅ | **Take a photo**, **Choose files**, or dropped; order, turn, remove |
| Options before the start (languages, currency) | ↔ | Nothing is asked before: both languages always, and the draft asks about the currency only when the menu does not say (ADR-076, P6-T03.a) |
| Live progress | ✅ | Page by page; goes on without the phone, and catches up after a lost connection |
| The page rail | ↔ | The pages as numbers with how many dishes wait: small pictures would load every private photo (ADR-078, P6-T03.b) |
| Editable categories, dishes, prices, descriptions for each language | ✅ | In place, beside the photo |
| Flags: a price out of line, a dish twice, a missing name, a page hard to read | ✅ | A closed list set by code, in words in both languages (ADR-077) |
| Flags: low confidence, another currency | ↔ | No confidence number: the two readers and the rules decide. The currency is one question for the whole menu (ADR-077, ADR-078) |
| Accept or leave out each dish; several at once | ✅ | **Accept the clear dishes on this page**; never a flagged or handwritten one |
| Read a page again | ✅ | With the stronger model; work on the other pages stays |
| Apply: categories and dishes, hidden | ✅ | One transaction, once; `imports.int.test.ts` "adds them once, however often…" |
| Apply: ingredients | ↔ | Printed ones only: what the model expects is never written as a fact (ADR-078) |
| Apply: allergens as suggestions only | ✅ | 14 rows a dish, unknown, not chosen, not confirmed |
| Accept: diners see no dish before the owner publishes | ✅ | `console.import-apply.spec.ts`; the published menu is compared before and after |
| Accept: an import confirms no allergen | ✅ | Same tests; the diner reads "Not confirmed" |
| Test: E2E on the stand-in, integration on Apply | ✅ | `console.import`, `.import-review`, `.import-apply`, in English, Arabic and on a tablet |

## P6-T04 Translation

| Line | State | Where |
|---|---|---|
| Translate missing for a dish, a category and the menu | ✅ | `console.translations.spec.ts` |
| The glossary | ✅ | **Your own words**, at most 200 terms |
| "Machine translation, check it", cleared by an edit | ✅ | Also by **Looks right**, for the words that were read |
| Accept: the owner's text is never overwritten | ✅ | Also when it is typed while the job runs: `menu-translate.int.test.ts` |
| Test: integration | ✅ | `menu-translate.int.test.ts`, `translation.int.test.ts` |

## P6-T05 Allergen suggestions

| Line | State | Where |
|---|---|---|
| For a dish or for many | ✅ | Up to 500 dishes a run; one run at a time for a restaurant |
| Chips with the reason, in the panel and the matrix | ↔ | In the dish drawer beside each allergen; above the matrix as a list, since its cells have no room for a reason (ADR-080) |
| Accept: a suggestion never changes a status or a confirmation | ✅ | The worker's database role cannot write a status |
| Test: integration (the invariant) | ✅ | Over random dishes and answers: `allergen-suggest.int.test.ts` |

## P6-T06 Accuracy tests

| Line | State | Where |
|---|---|---|
| Ten menus with their right answers | ✅ | 18 pages, 343 dishes, 101 of them difficult (ADR-081) |
| Real samples from the owner | ⏭ | Not received; they are read from a folder outside the public repository (`--menus`) |
| Drawn from Beit Tayta | ↔ | Ten different made-up menus test more (ADR-081) |
| `pnpm eval:import` and its report | ✅ | Dishes found, prices, headings, cost, time, every mistake by name |
| Accept: the limits are met | ⏭ | **Owed before the merge.** The simulated run passes (343 of 343), which says only that our own code turns a perfect copy into the right menu |
| Accept: the report is in the repository | ⏭ | With the paid run |

## The owner's nine answers (2026-12-28)

| Line | State | Where |
|---|---|---|
| 1. Claude: Sonnet reads, Opus reads difficult pages again, Haiku checks the prices | ✅ | `.env.example`, `routes.test.ts` |
| 2. $20 a month for all restaurants, in Radd | ✅ | `AI_MONTHLY_BUDGET_USD=20`. The same limit in the Anthropic Console is the owner's to set |
| At most $5 of it for one restaurant's account (the owner, 2026-12-29) | ✅ | `AI_MONTHLY_BUDGET_PER_ORG_USD=5`; `ai-spend.int.test.ts` |
| 2. 30 pages an import | ✅ | As above |
| 3. Photos, PDF and CSV; Excel saved as one of them | ✅ | An Excel file is refused with what to do |
| 4. Two libraries, and no other | ✅ | `@anthropic-ai/sdk` in the worker, `pdfjs-dist` on the import screen |
| 5. Photos private, deleted 30 days after the import | ✅ | `menu-files.int.test.ts`; up to 31, since the job runs once a day |
| 6. Clear dishes a page at a time, flagged and handwritten ones one by one | ✅ | Refused by the API too, not only by the screen |
| 7. AI suggests "contains" and "may contain", never "not present" | ✅ | The answer has no such value, and the database refuses one |
| 8. A dish the menu has already is marked and left out | ✅ | Also when it came onto the menu after the draft was made |
| 9. Another currency: the printed price stays, converting is offered | ✅ | At the restaurant's own rate, for the whole menu, and it can be taken back |

## Lines of the plan not in the implementation plan

| Line | State | Where |
|---|---|---|
| What happens to the photos is said before the first one | ✅ | Anthropic, outside Lebanon, only the menu in view, 30 days |
| Only menu content is sent, never a diner, an order, a bill or staff | ✅ | The requests take a page, or a dish's own words |
| Phone numbers and addresses are not stored | ✅ | `imported-page.test.ts`. A person's name or a number in words is not recognised (HANDOFF §10) |
| Prices are worked out by code, never guessed | ✅ | `menu-price.test.ts`, thousands of random prices, both scripts |
| "450" for 450,000 is asked once, zeros are never added alone | ✅ | `draft.test.ts` |
| A printed or translated "nut-free" never slips in | ✅ | Taken out and flagged; also from a heading or beside a size since the security review |
| A confirmed dish: names translated, descriptions only after a question | ✅ | The question says how many dishes will need confirming again |
| Two people cannot overwrite each other's draft | ✅ | `409 DRAFT_OUT_OF_DATE` |
| A crashed call's reservation is given back | ↔ | It stops being held but counts as spent, since it may have been billed (ADR-075) |
| A claim the original does not make is refused in a translation | ↔ | Stricter: a text that says "nut-free" itself is not sent to AI at all (ADR-079) |
| The stand-in is refused on staging and production | ✅ | The API and the worker do not start |
| An instruction printed on a menu changes nothing | ✅ | `import-extract.int.test.ts`, and one accuracy sample |
| A locked PDF is refused with a message | ✅ | `pdf-pages.test.ts`, on the library itself |
| No push and no night run ever calls the real AI | ✅ | `check-ci-guards.mjs` |
| Every screen in English and Arabic, 360 px and tablet, keyboard, axe | ✅ | The four browser test files |
| Images under 250 MB | ✅ | API 248, worker 228, console 219, diner 207 |
| The console's words in French | ⏭ | Left out by the plan. Dishes printed in French are read and kept |

## Demo checkpoint P6

| Line | State | Where |
|---|---|---|
| Photograph a real Lebanese menu with an S24 | ⏭ | By hand, with the owner's key (`OWNER_CHECKLIST.md` §8, P6) |
| A draft within about 2 to 3 minutes | ⏭ | Not measured: the stand-in answers at once. The paid run measures the time of a page |
| Translated, with its flags | ✅ | On the stand-in: `console.import-review.spec.ts` |
| The owner corrects two dishes and applies | ✅ | `console.import-review.spec.ts`, `console.import-apply.spec.ts` |
| Sees the allergen suggestions and confirms dishes | ✅ | `console.allergens.spec.ts` |
| Publishes, and a diner reads the dishes in both languages | ✅ | `console.import-apply.spec.ts` |
