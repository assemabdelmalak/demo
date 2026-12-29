# Phase 6 — Reading a menu from photos with AI: plan

**Approved by the owner on 2026-12-28** ("Yes to all nine"; written 2026-12-27, merged as
[PR #17](https://github.com/assemabdelmalak/demo/pull/17)). All nine defaults below are kept. Work follows the
task order below, one sub-task per session, on `phase/06-ai-import`.

## Context

Phase 5 is merged into `master` ([PR #16](https://github.com/assemabdelmalak/demo/pull/16),
2026-12-26, `94b6cff`, every check green). On 2026-12-27 the owner said "Start Phase 6 plan". The
owner's standing answers that bear on it:
- the design overhaul waits until every phase is built, so the new screens use only the shared
  components and tokens in `packages/ui`;
- "Powered by Radd" stays in the footer for now; the privacy and allergen notices are drafts the
  owner has not read yet; the product's name and web address are not final. None of them blocks
  this phase.

Phase 6 (IMPLEMENTATION_PLAN §PHASE 6, P6‑T01…T06; spec: AI_ARCHITECTURE §B1–B3, §B7, §B9;
ALLERGEN_SAFETY first) lets an owner turn a paper menu into a Radd menu:
- the owner photographs the menu (or picks a PDF or a CSV file) in the console;
- AI reads each page: categories, dishes, descriptions, sizes, options and prices, in Arabic,
  English or French, printed or handwritten;
- code, not AI, turns the printed prices into money and flags whatever looks wrong;
- AI fills in the missing language, marked as a machine translation, and suggests allergens;
- a person checks every dish beside the photo, then **Apply** adds the accepted dishes to the menu,
  hidden. Diners see nothing until the owner shows them and publishes;
- the same translation and allergen suggestions work on a menu that was typed by hand.

What Phase 6 does **not** do: the diners' AI assistant (Phase 7), dish photos cut out of the menu
photo, updating prices of dishes already on the menu (question 8), Excel files (question 3), plans
and paid quotas (Phase 9), the French words of the console, the design overhaul.

**Demo checkpoint P6** (IMPLEMENTATION_PLAN): photograph a real Lebanese menu with the S24; a
structured, translated draft with flags appears within about 2 to 3 minutes; the owner fixes two
dishes, applies, sees the allergen suggestions, confirms 3 dishes and publishes.

**Carried in** (HANDOFF §3, §10, ADRs, the code):
- **The tables exist since P1‑T02:** `import_jobs`, `import_job_pages`, `glossary_terms`,
  `usage_counters` (`import_pages`, `ai_cost_micros`), `menu_items.source_import_job_id`,
  `translation_meta`, and the `suggested_*` columns of `menu_item_allergens`. The permission
  `import.run`, the queue names, the room `org:{oid}:imports` and the AI variables in
  `.env.example` exist too. No AI code exists: `packages/ai` is not created yet.
- **Uploads refuse HEIC** (ADR-040); phones send JPEG when a page asks for images. Every uploaded
  `image` gets **public** copies (`image.process`), which a menu photo must never get (ADR-076).
- **A confirmation is cleared by a new description in any language** (ADR-039): a translated
  description must go through `reconcileAllergenConfirmation`. A translated name does not clear it.
- **`POST …/allergens/suggest` is a stub** (`NoAllergenSuggestions`); its chips in the dish drawer
  are built (P2‑T07.b).
- **The API image is 243 MB of 250.** The AI library goes in the worker only.
- **`e2e-smoke` takes 20 to 22 of its 30 minutes:** it is split before this phase adds tests.
- **French:** both `fr.json` files are empty; menu content in French is still read and kept.

## What it costs, and what it needs

All prices were read on 2026-12-27 on Anthropic's official
[pricing page](https://platform.claude.com/docs/en/about-claude/pricing), per million tokens (a token
is roughly part of a word):

| Model | Used for | Reads | Writes |
|---|---|---|---|
| Claude Sonnet 5.6 | reading pages, translating, suggesting allergens | $2 | $10 |
| Claude Opus 5.6 | reading a difficult page again | $4 | $20 |
| Claude Haiku 5.5 | a second look at the prices | $0.10 | $0.50 |

**About $1 to import a 6-page menu of 120 dishes, once.** The estimate, to be replaced by measured
figures in P6‑T06:

| Step | Assumed tokens (read / written) | Cost |
|---|---|---|
| Read 6 pages, Sonnet 5.6 | 7,800 / 6,500 a page | $0.48 |
| Check the prices of 6 pages, Haiku 5.5 | 5,800 / 1,500 a page | $0.01 |
| Read 1 difficult page again, Opus 5.6 | 7,800 / 6,500 | $0.16 |
| Translate 120 dishes, Sonnet 5.6 | 10,000 / 15,000 | $0.17 |
| Suggest allergens for 120 dishes, Sonnet 5.6 | 12,000 / 18,000 | $0.20 |
| **Total** | | **$1.03** |

- A photo counts as at most 4,784 tokens on these models
  ([vision page](https://platform.claude.com/docs/en/build-with-claude/vision)). The written tokens are
  our assumption, the model's own thinking included, which is billed as writing.
- A clean menu already in both languages costs about $0.70; one where every page is difficult about
  $1.85. The largest import allowed (30 difficult pages, 600 dishes) is about $9. Ten restaurants cost
  about $10 to $20, once. A menu that is not being imported costs nothing.
- One run of the accuracy tests on 10 sample menus (about 20 pages) costs about $2.60; the hard stop
  is `EVAL_BUDGET_USD=5`.
- The half-price batch service is not used: it can take hours while an owner waits.
- **Other companies:** the project chose Claude in October (ADR-004), behind our own interface so it
  can be changed. OpenAI's
  [price list](https://developers.openai.com/api/docs/pricing.md) shows the same $2 / $10 for its model at
  this level, so price is no reason to switch. Google's current prices could not be read from here.

**What the owner needs to create** (nobody else can; the agent buys and signs up for nothing):
1. An **Anthropic Console** account at platform.claude.com, with a payment card. This is separate
   from a claude.ai subscription. Lebanon is on Anthropic's
   [list of supported countries](https://platform.claude.com/docs/en/api/supported-regions).
2. A **monthly spend limit** in the Console (question 2).
3. An **API key**, saved by the owner as the GitHub secret `ANTHROPIC_API_KEY` (repository settings,
   Secrets and variables, Actions) and in the `.env` file of their own computer for the demo. **Never
   in a chat, a file of the repository or a pull request.**

The key is first needed in the fifth session (P6‑T06). Everything before it, and every ordinary test,
runs on a built-in stand-in for the AI, at no cost.

## What happens to the photos, and to personal data in them

| Where | What is kept | How long |
|---|---|---|
| The owner's phone | their photo | theirs |
| Radd, private storage | an upright copy without the photo's hidden data (place, time, phone); the original is deleted once that copy exists | 30 days after the import is applied, cancelled or last touched (question 5) |
| Radd, database | the words read from each page, and the draft | the same 30 days; then only counts, cost and dates stay |
| Anthropic | the photo and the answer | deleted [within 30 days](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data), longer only for misuse checks or the law; [not used for training by default](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) |

- Anthropic may process the data outside Lebanon. The import screen says, before the first photo, that
  an AI service (Anthropic) reads the pages, and asks for the menu only, with no people or papers in
  view. The owner's lawyer items (privacy notice, OWNER_CHECKLIST §5) gain the same sentence.
- The answer's format has no place for a person, a phone number or an address. The model is told to
  skip them, and lines that look like one are dropped before anything is stored.
- Only menu content is ever sent: no diner, order, bill or staff data.
- Photos are sent inside each request, not left in Anthropic's file storage.

## How mistakes are caught before a menu is published

No reading is right every time; Anthropic says itself that low-quality or rotated photos can be read
wrongly and asks for a human check. So a wrong price or allergen has to get past all of these:

1. **The model copies, code counts.** The model returns the price as it is printed; one tested
   function turns it into whole cents or pounds, and refuses what it cannot read for sure.
2. **A second reader.** Another model reads only names and prices from the same photo. Any
   disagreement is flagged with both readings.
3. **Rules in code** flag a price far from its category's others, a USD price of 1,000 or more, an LBP
   price under 1,000, a missing or zero price, two prices for one dish, a mixed currency, a
   handwritten or blurred page, and an option that costs more than its dish.
4. **A person accepts every dish** beside the photo of its page. A flagged dish is accepted one by one,
   with its price confirmed or typed again (question 6).
5. **Hidden first.** Applied dishes are hidden drafts; the owner shows them, sees the publish dialog's
   list of changes, and publishes.
6. **Allergens stay "Not confirmed, ask staff"** for diners until the owner sets all 14 for a dish and
   confirms them, as today. AI writes suggestions only, never a status, and never "not present"
   (question 7). A menu's own printed "contains nuts" is a suggestion too, marked as printed.
7. **No claim slips in as text.** A printed or translated line such as "nut-free", "gluten-free" or
   "safe for…" is flagged and left out of the description unless the owner keeps it as their own
   allergen note. Vegetarian and vegan labels are taken only when printed, never guessed, and are
   flagged for a look.

## Arabic, English and handwritten menus

- **Each language is kept as written.** Arabic stays in Arabic script, dialect spelling included. When a
  dish has both names, both are kept and paired; two columns that mirror each other are one list.
- **Numbers:** Western (123) and Arabic (١٢٣) digits, and the Arabic decimal and thousands marks, mean
  the same. "ل.ل", "LL", "LBP", "$" and "USD" set the currency.
- **Lebanese shorthand:** a menu that prints "450" for 450,000 LBP is common. The import never adds the
  zeros by itself: it asks once, for the whole menu, "Are these prices in thousands of pounds?".
- **Handwritten and chalkboard menus** are read, by the stronger model from the start once the page is
  recognised as such, and every dish on them is flagged: no "accept all" there.
- **The missing language** is filled in by AI and marked "Machine translation, check it". Lebanese dish
  names stay as they are said (Fattoush, Kibbeh nayyeh). The owner's own words are never overwritten.
- **How good it is, is measured, not promised:** Anthropic publishes Arabic scores close to English
  ones ([language page](https://platform.claude.com/docs/en/build-with-claude/multilingual-support)),
  but nothing about Arabic handwriting. P6‑T06 measures both on our samples, and real handwriting needs
  real photos from the owner.

## How this plan was checked

- Specs read: CLAUDE, HANDOFF (§0 to §12, with Phase 5's notes), PROGRESS, IMPLEMENTATION_PLAN P6,
  AI_ARCHITECTURE (parts A and B1–B3, B7, B9, B11), ALLERGEN_SAFETY, DATA_MODEL §9, API (imports,
  allergens, assets), UX §7, OWNER_CHECKLIST, the Phase 5 plan.
- The code on `master` (`94b6cff`): `packages/db/src/schema/ai.ts`, `menu.ts` and `platform.ts`,
  `packages/shared/src/queues.ts`, `dto/assets.ts`, `realtime.ts`, `permissions.ts`,
  `apps/api/src/menu/allergen-suggestions.ts`, the worker's `images/`, the allergen screens, CI's jobs,
  the worker's Dockerfile.
- Official pages read on 2026-12-27: Anthropic's models, pricing, vision, PDF, structured outputs and
  its troubleshooting, rate limits, data retention, supported regions, multilingual support, model
  retirement; its privacy center on keeping data and on training; OpenAI's pricing; the npm registry
  for versions and dates.
- Not done: no AI call was made and nothing was installed, so the cost and accuracy figures are
  estimates until P6‑T06.

**What changed since the spec was written in October** (the tasks correct the specs):
- Sonnet 5.6 and Opus 5.6 came out on 2026-12-21, at the same prices as 5.5. This plan starts on them;
  P6‑T06 compares Sonnet 5.6 with 5.5 before the choice is final. Model names stay in the environment.
- On these models thinking cannot be switched off, only lowered with `effort`; forcing a tool call is
  refused; and an answer can stop with `schema_enforcement_failed`, which must be thrown away and asked
  again.
- The answer's format accepts no number limits, so every limit is checked in our code.
- A 2,576 px photo is now read at full size (the spec says 2,000 px).

## What exists and gets reused

| Need | Reuse |
|---|---|
| Tables | `import_jobs`, `import_job_pages`, `glossary_terms`, `usage_counters`, `suggested_*`, `translation_meta` (P1‑T02), RLS and the tenant helpers |
| Uploads | presign and complete, byte checks, `ObjectStorage`, the upload component (ADR-040) |
| Pictures | sharp in the worker (upright, metadata removed) |
| Jobs | BullMQ queues with checked payloads, retries, the outbox, `/staff` rooms (ADR-028, ADR-031) |
| Menu writes | `packages/shared/src/menu/` rules, the category, item and ingredient repositories, `reconcileAllergenConfirmation` (ADR-038, ADR-039) |
| Names | `packages/shared/src/search` normaliser, for matching dishes |
| Money | `packages/shared/src/money` (integers only, ADR-051) |
| Allergens | suggestion columns, chips, the matrix (P2‑T07) |
| Publish | snapshot, the publish dialog's differences and allergen warning (ADR-041) |

**Not there yet:** `packages/ai`, any AI call, a price reader, any import route or screen, the translate
and glossary routes and screens, private page pictures, a deletion job, the accuracy tests.

## Design decisions (each becomes an ADR in `docs/DECISIONS.md`)

Chosen by the project rule: safer for diners, then simpler to operate, then easier to change. The next
ADR number is 075. Each ADR is written by the task that builds it.

1. **ADR-075 The AI layer.**
   - `packages/ai` with `LlmClient`, `AnthropicClient` (the official `@anthropic-ai/sdk`) and
     `MockLlmClient`, used by the **worker only**. The API queues a job and never waits for AI.
   - Models, effort and limits come from the environment. Defaults: `claude-sonnet-5-6` (effort
     `medium`; `low` for translation), `claude-opus-5-6` for difficult pages, `claude-haiku-5-5` for the
     second reader (`AI_MODEL_IMPORT_CHECK`, new).
   - Structured outputs (`output_config.format`), streamed. An answer counts only when its stop reason
     is `end_turn` and zod accepts it. `refusal`, `max_tokens` and `schema_enforcement_failed` are
     typed failures; one retry, then the page is marked "could not be read".
   - The SDK's own retries (2) handle busy answers; the queue's attempts handle outages. Page timeout
     120 s.
   - **Money guard:** each call reserves its highest possible cost before it starts, in one atomic
     update of a platform table `ai_spend` (month, reserved, spent), and settles with the real usage.
     Over `AI_MONTHLY_BUDGET_USD`, or if the table cannot be read, nothing is sent (`AI_DISABLED`).
     Each organisation's cost goes to `usage_counters`.
   - `AI_ENABLED=false`, a missing key or a reached limit switches off importing, translating and
     suggesting with a plain message; everything else works.
   - The stand-in (`AI_PROVIDER=mock`) is refused on staging and production. No Langfuse in this phase:
     cost, model, time and result per page are kept in our own tables, and logs never hold menu text.
2. **ADR-076 Import files stay private.**
   - Migration `0026`: a new asset kind `menu_page`, which the public picture job never touches;
     `ai_spend`; on `import_jobs` a draft version and a deletion date; what else the tasks find missing.
   - The worker checks the bytes, turns the photo upright, removes its hidden data, scales the long edge
     to at most 2,576 px, saves a JPEG in the private bucket and deletes the original. A short edge
     under 600 px is refused: "Take the photo again, closer".
   - The console shows a page through a signed link valid 10 minutes, only to `import.run`.
   - **A PDF becomes page pictures in the owner's own browser** (Mozilla's `pdfjs-dist`, loaded only on
     the import screen), so photos and PDFs share one path, each page can be shown beside its dishes,
     and no PDF is opened on our server. A locked PDF is refused with a message.
   - A CSV file is cut into parts of at most 100 rows and sent as text, its header repeated.
   - Limits: 30 pages an import, 60 pages a day for an organisation, one import at a time for a
     restaurant.
   - A daily job deletes page pictures, page results and drafts at their deletion date.
3. **ADR-077 Reading a page.**
   - One call per page, with the format of AI_ARCHITECTURE §B7.2 changed so that prices come back **as
     printed** (`price_text`) with the currency mark, plus `handwritten`, `legibility` and the exact
     words behind every allergen or diet mention.
   - `parseMenuPrice()` in `packages/shared/src/money`: digits of both scripts, separators, currency
     marks, several sizes; an unclear text gives "unclear", never a guess. Property-tested.
   - The second reader, the rules and the flags as listed above. The flags are a closed list with
     translated messages; the model's own confidence only adds a flag, never removes one.
   - The page is read again by the stronger model when it is handwritten, when over a fifth of its
     dishes are flagged as unclear, or when the first answer fails.
   - Text on a photo is data: the model has no tools, cannot reach anything, and its answer can only
     become a draft. Lengths and counts are capped in code.
4. **ADR-078 The draft, its review and Apply.**
   - Pages merge in code only: same normalised category names join; the same dish with the same price
     is one; with another price it is flagged.
   - **Currency:** when the menu's currency is not the restaurant's, the printed price stays, and a
     converted price at the restaurant's own rate is offered for the whole menu, never applied by
     itself (question 9). "In thousands" is asked the same way.
   - A dish whose name is already on the menu is marked and left out by default (question 8).
   - Edits are saved dish by dish with the draft's version, so two people cannot overwrite each other
     (`409 DRAFT_OUT_OF_DATE`).
   - `Apply` takes accepted dishes only, in one transaction under the restaurant's lock, once
     (`Idempotency-Key` and the job's status). Dishes are created hidden, linked to the import, with
     their 14 allergens unknown and not set. **Show the imported dishes** makes them visible in one
     audited step; publishing stays the usual one.
   - Only printed ingredients are written. An ingredient the model merely expects appears in a
     suggestion's reason, never as a fact.
5. **ADR-079 Translations.**
   - `ai.translate` fills empty languages only; the write checks again that the field is still empty.
     The glossary's terms are part of the request. Results are `machine` in `translation_meta`; an edit
     makes the field the owner's.
   - A translation that claims something about an allergen or a diet that its source does not say is
     refused and left empty.
   - On a dish whose allergens are confirmed, names are translated and descriptions are not, unless the
     owner chooses it after reading that it clears the confirmation of that many dishes.
6. **ADR-080 Allergen suggestions.**
   - `ai.allergen_suggest` replaces the stub: a queued job (`202`), up to 500 dishes, writing the
     `suggested_*` columns only, with a short reason. Suggested statuses are `contains` and
     `may_contain` (question 7), stricter than AI_ARCHITECTURE §B7.5.
   - A database test proves that no import, translation or suggestion can change a `status`,
     `status_set_at` or `confirmed_at`, except the clearing a changed description causes.
7. **ADR-081 Measuring accuracy.**
   - `packages/ai/evals/import/`: 10 menus with the right answer written by hand: Arabic only, both
     languages, two columns, LBP in thousands, dense small print, a tilted and shadowed photo, a PDF, a
     CSV, and two handwriting-style ones.
   - `pnpm eval:import` runs by hand only (a manual GitHub workflow), never on a push or at night, so it
     never spends by surprise.
   - Pass: 95 % of dishes found; prices right on 98 % of clean and 90 % of difficult menus (AI §B9), and
     two of our own: **no wrong price without a flag on clean menus, and at most 1 % of dishes on
     difficult ones.** A miss is reported to the owner with the figures, not hidden by a lower bar.

## Tasks, in order

One sub-task per session: **14 sessions** (12 build tasks, then the security review and the docs pass).
New migrations start at `0026`. Every screen is checked in en and ar at 360 px and tablet width,
keyboard only, with axe.

**Session order:** P6‑T01.a → P6‑T01.b → P6‑T02.a → P6‑T02.b → P6‑T06 → P6‑T02.c → P6‑T04.a → P6‑T05 →
P6‑T03.a → P6‑T03.b → P6‑T03.c → P6‑T04.b → security review of Phase 6 → docs pass, acceptance audit and
Phase 6 PR (Demo checkpoint P6).

Accuracy (P6‑T06) comes fifth, before any screen, so a weak reading is known while it is cheap to
change.

### P6‑T01 The AI layer (split .a client · .b costs and switches)

- **.a Client.** First: create `phase/06-ai-import` from `origin/master` and push it; split `e2e-smoke`
  into two parallel CI jobs, with the same tests. Then `packages/ai`: `LlmClient`, `AnthropicClient`,
  `MockLlmClient`, the stop reasons, timeouts and retries of ADR-075, checked against the current docs.
  - Accept: the same 235 smoke tests run, each part well under its time limit; a mocked call returns
    checked data; the worker's image stays under 250 MB; the API gains nothing.
  - Tests: unit (each stop reason, invalid JSON, retry and timeout with fake timers, no key).
- **.b Costs and switches.** Migration `0026` (`ai_spend`), the price table, the reservation, usage per
  organisation, `AI_ENABLED`, the per-organisation switch, the stand-in's guard.
  - Tests: unit (cost of each kind of token, a price missing for a model stops the call); integration
    (twenty calls at once never pass the limit; a crashed call's reservation is released; an unreadable
    table sends nothing).
  - As built (2026-12-28, ADR-075): a crashed call's reservation stops being held and counts as spent, since
    it may have been billed.

### P6‑T02 The import (split .a files and jobs · .b reading · .c merge and draft)

- **.a Files and jobs (API, worker).** The `menu_page` kind and its private processing, CSV parts,
  `POST /restaurants/{rid}/imports`, `GET /imports/{id}`, cancel, the signed page links, limits, the
  deletion job, audit, `pnpm openapi`, the authz matrix.
  - As built (2026-12-28, ADR-076): migration `0027`; a photo no import used is deleted after 7 days; the
    routes keep `/restaurants/{rid}` in front.
  - Tests: integration (no public copy of a page exists; hidden photo data is gone; the original is
    deleted; the 31st page and the 61st of a day are refused; another restaurant cannot read a page;
    everything is deleted at its date).
- **.b Reading a page (worker).** The prompt and format, `parseMenuPrice()`, the second reader, the
  rules and flags, the stronger model, progress events on `org:{oid}:imports`.
  - Accept: with stand-in answers, "٤٥٠٬٠٠٠ ل.ل", "450.000 LL", "$4.50" and "S 5 / L 8" become exact
    money; two readers that disagree give a flag; one failed page leaves the others usable.
  - Tests: unit and property (prices: at least 1,000 runs, never a float, never a guess); integration (a
    photo carrying an instruction changes nothing; phone numbers are not stored).
  - As built (2026-12-28, ADR-077): no migration; no confidence number from the model; owners and managers
    hear the import's news on their `/staff` connection.
- **.c Merge and draft (API, worker).** `import.finalize`: merge, currency and thousands, dishes already
  on the menu; reading and editing the draft, reading a page again, `needs_review`.
  - Tests: integration (a 3-page bilingual menu gives the expected draft; duplicates, two currencies,
    thousands; two editors; a page read again keeps the owner's edits elsewhere).
  - As built (2026-12-28, ADR-078): migration `0028`; two dishes join only when category, name, prices, description and
    extras agree; a page read again goes to the stronger model and counts as a page of the day.

### P6‑T06 Accuracy tests

- The 10 sample menus, the runner, the report in `packages/ai/evals/reports/`, the manual workflow;
  Sonnet 5.6 against 5.5, and with and without the second reader.
  - Accept: the bars of ADR-081, with real cost and time per page replacing this plan's estimates.
  - **Needs the owner's key** (about $3 to $5). Without it the task builds everything on the stand-in,
    the plan goes on, and the live run is done when the key arrives. The phase's PR is not ready before.
  - As built (2026-12-28, ADR-081): 18 pages, 343 dishes; built without the key, so **the live run is still owed**.
    By the assumed tokens it costs about $3.60 with both comparisons. GitHub shows the workflow's button only once its
    file is on `master`.

### P6‑T04.a Translation (API, worker)

- `ai.translate`, `POST …/translate`, the glossary routes, translation inside the import, ADR-079.
  - Tests: integration (the owner's text is never overwritten, also when typed while the job runs; a
    "nut-free" the source does not say is refused; a confirmed dish stays confirmed after its name is
    translated).
  - As built (2026-12-28, ADR-079): migration `0029`; a text that itself says "nut-free" is not translated by AI at
    all; one translation at a time for a restaurant; two routes more (a translation's state, translating a draft).

### P6‑T05 Allergen suggestions

- `ai.allergen_suggest` in the import and on demand; **Suggest allergens** on the allergens page and in
  the dish drawer, with the existing chips; ADR-080.
  - Tests: integration (the invariant of ADR-080, over random data); E2E (a suggestion shows its reason,
    nothing is chosen until the owner taps, diners still read "Not confirmed").
  - As built (2026-12-28, ADR-080): migration `0030` (reasons in both languages, a check that no suggestion says
    "not present", and the worker's database role can no longer write a status); one run at a time for a restaurant;
    one route more (how a run is going); on the allergens page the suggestions are a list above the table.

### P6‑T03 The import screens (split .a upload · .b review · .c apply)

- **.a Upload and progress.** **Menu → Import**: take photos or pick files, put pages in order, turn or
  remove one, PDF to pages, the note about AI and people in the photo, live progress, cancel, and what to
  do when AI is off.
  - Tests: E2E with the stand-in (three photos; a PDF; an unreadable page; a lost connection).
- **.b Review.** The page's photo (zoom) beside its dishes, on a phone one above the other; edit every
  field; flags in words; accept, leave out; **Accept the clear ones on this page**; filter "needs a
  look"; the thousands and currency questions; read a page again.
  - Tests: E2E (a flagged price cannot be accepted by the page button; a handwritten page has no such
    button; keyboard only; Arabic at 360 px).
  - As built (2026-12-29, ADR-078, P6-T03.b section): one page of the menu at a time; a dish is edited in its card's
    place; no migration, no new route.
- **.c Apply.** The API and the button, the summary ("38 dishes added, hidden"), **Show the imported
  dishes**, links to allergens and publish; the same way in after "Create your restaurant".
  - Tests: integration (applied twice adds once; a failure adds nothing; nothing reaches the published
    menu); E2E (photo to published menu, en and ar).
  - As built (2026-12-29, ADR-078, P6-T03.c section): two routes (`apply`, `show`), no migration; dishes nobody checked may
    stay behind, after a question that says so.

### P6‑T04.b Translation screens

- **Translate missing** for a dish, a category or the menu; the "Machine translation, check it" badge,
  cleared by an edit or by **Looks right**; the glossary editor; the warning before confirmations clear.
  - Tests: E2E (en and ar).
  - As built (2026-12-29, ADR-079, P6-T04.b section): one route (`translate/accept`), no migration; a section on the menu
    page lists what AI wrote, and an open drawer takes in translations that arrive meanwhile.

### Security review of Phase 6

Who can start, read and apply an import, per role and per restaurant; page pictures private, their links
short, the deletion real; files that lie about their type, huge or crafted pictures, PDFs and CSVs;
instructions hidden in a photo; formulas in CSV text; no menu text, photo or key in logs, Sentry or the
queue; the key only in the worker; the spending limit under load; the allergen invariant. Report in
`docs/SECURITY_REVIEW_P6.md`.

### Docs pass, acceptance audit, Phase 6 PR, Demo checkpoint P6

- DECISIONS: ADR-075 to ADR-081. Specs as built: AI_ARCHITECTURE (models, prices, §B7, §B9), API, DATA_MODEL,
  ARCHITECTURE §6.4 and §11, ALLERGEN_SAFETY §3, UX §7, SECURITY, DEPLOYMENT, OWNER_CHECKLIST (P6 script,
  keys, costs).
- Acceptance audit in `docs/ACCEPTANCE_P6.md`; demo screens from CI; the PR to `master` with the
  checklist and demo steps.

## Risks

- **A wrong price that looks right.** The most likely fault, worst on handwriting. Seven steps above, a
  measured bar for unflagged errors, and a person who sees the photo beside each price.
- **People press "accept" without looking.** Flags are few and say why; flagged and handwritten dishes
  have no bulk button. If the tests flag more than about one clean dish in five, the rules are tuned.
- **An allergen taken as fact.** Suggestions live in their own columns, never say "not present", are
  never pre-chosen, and a database test guards it.
- **Personal data in a photo.** Asked for up front, private, short-lived, not stored as text. A face can
  still be sent to Anthropic if the owner photographs one.
- **Cost running away.** Reserved before each call, our monthly limit, page limits, and the Console's own
  limit behind them.
- **Anthropic down, slow or changed.** The menu, orders and bills do not depend on it. An import waits
  and can be tried again; the menu can always be typed by hand.
- **New models, six days old.** Names are settings; the accuracy tests decide, and 5.5 stays available.
- **Sample menus are not real menus.** Synthetic ones flatter the result; handwriting-style fonts are not
  handwriting. The figures say so until real photos are in.
- **Image sizes.** The AI library is about 23 MB unpacked in the worker. Phase 7's chat runs in the API,
  which has 7 MB left: its plan must deal with that first.

## Working method

As in Phase 5: per task implement → tests → gates (HANDOFF §6) → PROGRESS → Conventional Commits → push
after every commit → CI green; exact dependency versions at least 3 days old; image sizes checked after
any change to dependencies. New screens use only the shared components and design tokens in
`packages/ui`. No test on a push ever calls the real AI.

## Open questions (answered with defaults; say if you want a different choice)

**Owner, 2026-12-28:** "Yes to all nine". Every default below is the decision; the alternatives are kept
for the record. A task that finds it needs something outside them asks the owner first.

1. **Which AI service.** Default: Anthropic's Claude, as the project already chose: Sonnet 5.6 reads,
   Opus 5.6 re-reads difficult pages, Haiku 5.5 checks the prices. You open the account and add the key.
   Alternative: another company, such as OpenAI at the same price level; the first sessions change.
2. **Spending limit.** Default: $20 a month for all restaurants together, set both in Radd and in your
   Anthropic Console, and 30 pages an import. At the limit only the AI features stop. Alternative:
   another amount.
3. **What can be imported.** Default: photos, PDF and CSV; for Excel the screen says to save the file as
   PDF or CSV. Alternative: Excel files too, with one more library.
4. **New libraries, and installing.** Default: two well-known free ones, Anthropic's official library (in
   the background worker) and Mozilla's PDF reader (on the import screen only); and the build sessions
   may install the project's own packages in their temporary cloud workspace, to test before pushing.
   Alternatives: no PDFs, so one library; or no installs, so the checks on GitHub stay the only test run.
5. **How long menu photos are kept.** Default: private, deleted 30 days after the import ends, in case a
   price is questioned. Alternative: deleted as soon as the dishes are applied.
6. **Checking the dishes.** Default: clear dishes can be accepted a page at a time beside the photo;
   flagged and handwritten ones only one by one. Alternative: every dish one by one.
7. **Allergen suggestions.** Default: AI may suggest only "contains" or "may contain", never "not
   present"; you still confirm every dish. Alternative: it may also suggest "not present" for simple
   dishes, as the October spec allowed.
8. **Dishes already on the menu.** Default: marked and left out, so an import never changes a dish.
   Alternative: also offer to update their prices (one more session).
9. **A menu in pounds for a restaurant that prices in dollars (or the reverse).** Default: keep the
   printed price in view and offer to convert the whole menu at the restaurant's own rate, for you to
   check. Alternative: no conversion; the prices are typed by hand.

**Technical defaults** (recorded in the ADRs above): AI in the worker only; prices parsed by code; one
call a page; no Langfuse until Phase 7; accuracy tests by hand only; missing languages filled in during
the import and marked as machine translations; imported dishes hidden; one import at a time for a
restaurant.

## Needs owner

- **Before the fifth session:** the Anthropic Console account, its card, the spend limit and the key,
  saved as described above.
- **Before the demo, helpful sooner:** photos of real menus, with the restaurant's permission: Arabic
  only, both languages, two columns, and at least two handwritten or chalkboard ones.
- A native speaker's look at a few machine translations in the demo.
- Still open from earlier phases: the privacy and allergen drafts, the product's name and web address,
  `CLIENT_IP_HEADER` at deploy.

## Verification

- **Local and CI:** as in Phase 5 (HANDOFF §6): lint, types, unit, integration, build, format, `pnpm
  openapi`, `node scripts/check-i18n.mjs`, both halves of the smoke tests, the group suite, Lighthouse,
  Docker images under 250 MB, CodeQL on the PR.
- **Accuracy:** the last `pnpm eval:import` report, with its cost, in the PR.
- **Demo steps (PR body):**
  1. Put the key in `.env`, then `pnpm dev:infra && pnpm db:migrate && pnpm db:seed && pnpm dev`.
  2. On the S24 sign in as an owner, open **Menu → Import**, photograph a real menu page by page, start.
  3. Watch the pages finish; the draft opens with its flags.
  4. Beside each photo fix two dishes, answer the currency question if asked, accept, **Apply**.
  5. Show the imported dishes, open **Allergens**, look at the suggestions, confirm three dishes.
  6. Publish, scan a table's code: the dishes are there in Arabic and English, three with confirmed
     allergens, the rest "Not confirmed, ask staff".
  7. Set `AI_ENABLED=false` and restart: importing says it is off; the menu, orders and bills work.
