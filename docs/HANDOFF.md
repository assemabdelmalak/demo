# HANDOFF — the one file to read first

This is the central record of the project: what is done, what is next, how to set up, the rules,
the risks and what only the owner can do. Any session, on any day, starts here and can continue
where the last one stopped with no chat history.

**One task per session.** Read this file, do the one task at the top of §3 "Next up", update this
file and `docs/PROGRESS.md`, commit, push, stop. If something here is wrong, fix it in the same
commit as your work.

---

## 0. For the owner: what to paste into a new session

Open a new Claude Code session on the repository and paste this. It works for every task; the
session finds its task in §3.

> Read docs/HANDOFF.md and follow it. Do the first task in its "Next up" list and nothing else.
> You may push to the branch named in HANDOFF §4 ("Branches") as well as to your own session
> branch. When the gates pass and CI is green, update docs/HANDOFF.md (status, session log, next
> up, risks) and docs/PROGRESS.md, push, and give me a short plain-language report: what works
> now, the test numbers, and anything I need to decide.

The second sentence matters: cloud sessions are only allowed to push to their own `claude/…`
branch unless you say otherwise. Without it, the session leaves its work on its own branch and
the next session must pick it up from there (§4 explains how).

Per-task prompts with more detail are in `docs/sessions/` (one file per task); the prompt above is
enough on its own.

---

## 1. The project in one paragraph

**Radd Menu** is a multi-tenant SaaS for restaurants in Lebanon: diners scan a table QR code and
get a fast bilingual menu (English default, Arabic first-class), can ask an AI assistant, order
together and see a per-person tab; restaurants import menus with AI, confirm allergen facts
(the AI never composes them), and run orders from staff and kitchen screens. Rules and stack:
`CLAUDE.md`. What and why: `docs/PRD.md`. The build plan (11 phases, task IDs like `P4-T07`):
`docs/IMPLEMENTATION_PLAN.md`.

---

## 2. Where we are

### All phases

| Phase | Name | State |
|---|---|---|
| P0 | Foundation | ✅ merged to `master` ([PR #1](https://github.com/assemabdelmalak/demo/pull/1)), owner sign-off 2026-11-10 |
| P1 | Data model, auth, tenancy | ✅ merged to `master` ([PR #2](https://github.com/assemabdelmalak/demo/pull/2)), owner sign-off 2026-12-06 |
| P2 | Restaurant setup and menu management (console) | ✅ merged to `master` ([PR #3](https://github.com/assemabdelmalak/demo/pull/3)), owner sign-off 2026-12-12; the owner's Phase 3 layout addition merged too ([PR #4](https://github.com/assemabdelmalak/demo/pull/4)) |
| P3 | Diner menu PWA | ✅ merged to `master` ([PR #6](https://github.com/assemabdelmalak/demo/pull/6)), owner sign-off 2026-12-17; the owner noted at the merge that the whole UI, theme, fonts and design need an overhaul (§3, §11) |
| P4 | Table sessions and group ordering | ✅ merged to `master` ([PR #10](https://github.com/assemabdelmalak/demo/pull/10), `ceb103c`), owner sign-off 2026-12-22 |
| P5 | Bill and per-person tab | ✅ merged to `master` ([PR #16](https://github.com/assemabdelmalak/demo/pull/16), `94b6cff`), owner sign-off 2026-12-26 ("Also merge radd"); plan `docs/plans/phase-05-plan.md`, security review `docs/SECURITY_REVIEW_P5.md`, acceptance audit `docs/ACCEPTANCE_P5.md` |
| **P6** | **AI menu import and translation** | **🟨 built, waiting for the owner: [PR #18](https://github.com/assemabdelmalak/demo/pull/18) from `phase/06-ai-import` to `master`, not merged. All 14 sessions are done; the acceptance audit is `docs/ACCEPTANCE_P6.md`, the security review `docs/SECURITY_REVIEW_P6.md`. The paid accuracy run is owed before the merge (§3). Plan `docs/plans/phase-06-plan.md`, approved 2026-12-28 ([PR #17](https://github.com/assemabdelmalak/demo/pull/17)), all nine defaults kept** |
| P7 | Diner AI assistant | ⬜ |
| P8 | Insights | ⬜ |
| P9 | Platform: plans, admin, notifications, WhatsApp | ⬜ |
| P10 | Hardening and launch | ⬜ |

### Phase 6 tasks

The owner approved the plan in `docs/plans/phase-06-plan.md` on 2026-12-28 (all nine defaults); its
design decisions (ADR-075 to ADR-081) are binding. Each ADR is written into `docs/DECISIONS.md` by the
task that builds it. One sub-task per session.

| Task | State | Notes |
|---|---|---|
| P6-T01.a The AI client | ✅ CI green ([CI 619](https://github.com/assemabdelmalak/demo/actions/runs/52359228433), [Docker 557](https://github.com/assemabdelmalak/demo/actions/runs/52359228405)) | Done 2026-12-28, see §12; ADR-075; no migration; new dependency `@anthropic-ai/sdk` 1.25.0 (worker only); no real AI call yet |
| P6-T01.b Costs and switches | ✅ CI green ([CI 622](https://github.com/assemabdelmalak/demo/actions/runs/52364304557), [Docker 560](https://github.com/assemabdelmalak/demo/actions/runs/52364304489), [Lighthouse 207](https://github.com/assemabdelmalak/demo/actions/runs/52364304532)) | Done 2026-12-28, see §12; ADR-075 (P6-T01.b section); migration `0026`; no new dependency, no API route change; no real AI call yet |
| P6-T02.a Import files and jobs | ✅ CI green ([CI 625](https://github.com/assemabdelmalak/demo/actions/runs/52370560916), [Docker 563](https://github.com/assemabdelmalak/demo/actions/runs/52370560897), [Lighthouse 209](https://github.com/assemabdelmalak/demo/actions/runs/52370561593)) | Done 2026-12-28, see §12; ADR-076; migration `0027`; no new dependency, no screen yet; no AI call |
| P6-T02.b Reading a page | ✅ CI green ([CI 628](https://github.com/assemabdelmalak/demo/actions/runs/52377915413), [Docker 566](https://github.com/assemabdelmalak/demo/actions/runs/52377915472), [Lighthouse 211](https://github.com/assemabdelmalak/demo/actions/runs/52377915491)) | Done 2026-12-28, see §12; ADR-077; no migration; no new library; no screen yet; no real AI call yet |
| P6-T06 Accuracy tests | ✅ built, CI green ([CI 633](https://github.com/assemabdelmalak/demo/actions/runs/52384798852), [Docker 571](https://github.com/assemabdelmalak/demo/actions/runs/52384798847)); **the paid run is owed** | Done 2026-12-28 on the simulated reader, see §12; ADR-081; no migration, no new library, no API change; no real AI call yet |
| P6-T02.c Merge and draft | ✅ CI green ([CI 637](https://github.com/assemabdelmalak/demo/actions/runs/52393347919), [Docker 575](https://github.com/assemabdelmalak/demo/actions/runs/52393348012), [Lighthouse 214](https://github.com/assemabdelmalak/demo/actions/runs/52393347918)) | Done 2026-12-28, see §12; ADR-078; migration `0028`; no new library; no screen yet; no real AI call yet |
| P6-T04.a Translation (API, worker) | ✅ CI green ([CI 640](https://github.com/assemabdelmalak/demo/actions/runs/52401945902), [Docker 578](https://github.com/assemabdelmalak/demo/actions/runs/52401945894), [Lighthouse 216](https://github.com/assemabdelmalak/demo/actions/runs/52401945838)) | Done 2026-12-28, see §12; ADR-079; migration `0029`; no new library; no screen yet; no real AI call yet |
| P6-T05 Allergen suggestions | ✅ CI green ([CI 644](https://github.com/assemabdelmalak/demo/actions/runs/52410880979), [Docker 582](https://github.com/assemabdelmalak/demo/actions/runs/52410881050), [Lighthouse 218](https://github.com/assemabdelmalak/demo/actions/runs/52408272481)) | Done 2026-12-28, see §12; ADR-080; migration `0030`; no new library; the first screens that use AI; no real AI call yet |
| P6-T03.a Upload and progress | ✅ CI green ([CI 648](https://github.com/assemabdelmalak/demo/actions/runs/52419352822), [Docker 586](https://github.com/assemabdelmalak/demo/actions/runs/52419352811), [Lighthouse 220](https://github.com/assemabdelmalak/demo/actions/runs/52416377565)) | Done 2026-12-29, see §12; ADR-076 (P6-T03.a section); no migration; new dependency `pdfjs-dist` 6.5.438 (console only); one new read route; no real AI call yet |
| P6-T03.b Review | ✅ CI green ([CI 653](https://github.com/assemabdelmalak/demo/actions/runs/52430844633), [Docker 591](https://github.com/assemabdelmalak/demo/actions/runs/52430844671), [Lighthouse 222](https://github.com/assemabdelmalak/demo/actions/runs/52424678090)) | Done 2026-12-29, see §12; ADR-078 (P6-T03.b section); no migration, no new dependency, no API route change; no real AI call yet |
| P6-T03.c Apply | ✅ CI green ([CI 658](https://github.com/assemabdelmalak/demo/actions/runs/52442377136), [Docker 596](https://github.com/assemabdelmalak/demo/actions/runs/52442377031), [Lighthouse 224](https://github.com/assemabdelmalak/demo/actions/runs/52435507715)) | Done 2026-12-29, see §12; ADR-078 (P6-T03.c section); no migration, no new dependency; two new routes; no real AI call yet |
| P6-T04.b Translation screens | ✅ CI green ([CI 663](https://github.com/assemabdelmalak/demo/actions/runs/52448343772), [Docker 601](https://github.com/assemabdelmalak/demo/actions/runs/52448343842), [Lighthouse 226](https://github.com/assemabdelmalak/demo/actions/runs/52446608520)) | Done 2026-12-29, see §12; ADR-079 (P6-T04.b section); no migration, no new dependency; one new route; no real AI call yet |
| Security review of Phase 6 | ✅ CI green ([CI 669](https://github.com/assemabdelmalak/demo/actions/runs/52456348607), [Docker 607](https://github.com/assemabdelmalak/demo/actions/runs/52456348608), [Lighthouse 228](https://github.com/assemabdelmalak/demo/actions/runs/52456348628)) | Done 2026-12-29, see §12; report `docs/SECURITY_REVIEW_P6.md`; one High, three Medium and four Low found and fixed; no migration, no new dependency; no real AI call |
| Docs pass, acceptance audit, Phase 6 PR | ✅ CI green ([CI 675](https://github.com/assemabdelmalak/demo/actions/runs/52462671804), [Docker 613](https://github.com/assemabdelmalak/demo/actions/runs/52462671853), [CodeQL 119](https://github.com/assemabdelmalak/demo/actions/runs/52462671809)) | Done 2026-12-29, see §12; audit `docs/ACCEPTANCE_P6.md`; [PR #18](https://github.com/assemabdelmalak/demo/pull/18), not merged; the console's browser tests in two parts; one small fix in the console |
| An AI limit for each restaurant (the owner, 2026-12-29) | ✅ CI green ([CI 692](https://github.com/assemabdelmalak/demo/actions/runs/52500042058), [Docker 629](https://github.com/assemabdelmalak/demo/actions/runs/52500042034)) | Done 2026-12-29, see §12; ADR-075 (its last section); at most $5 of the $20 a month for one organisation; one new setting, no migration, no new dependency |

### Phase 5 tasks

The owner approved the plan in `docs/plans/phase-05-plan.md` on 2026-12-23 (the defaults, except
the tax wording on receipts: they have the VAT line since 2026-12-24); its design decisions (ADR-069 to ADR-074) are binding. Each ADR is
written into `docs/DECISIONS.md` by the task that builds it. One sub-task per session.

| Task | State | Notes |
|---|---|---|
| P5-T01.a The billing engine, by person | ✅ CI green ([CI 529](https://github.com/assemabdelmalak/demo/actions/runs/51468352138), [Docker 472](https://github.com/assemabdelmalak/demo/actions/runs/51468352155), [Lighthouse 171](https://github.com/assemabdelmalak/demo/actions/runs/51468352102)) | Done 2026-12-24, see §12; ADR-069; no migration, no new dependency, no screen yet |
| P5-T01.b Splits, payments and change | ✅ CI green ([CI 538](https://github.com/assemabdelmalak/demo/actions/runs/51476258666), [Docker 481](https://github.com/assemabdelmalak/demo/actions/runs/51476258471), [Lighthouse 177](https://github.com/assemabdelmalak/demo/actions/runs/51476258463)) | Done 2026-12-24, see §12; ADR-069 (P5-T01.b section); no migration, no new dependency, no screen yet |
| P5-T02.a Asking for the bill and reading it (API) | ✅ CI green ([CI 542](https://github.com/assemabdelmalak/demo/actions/runs/51487062005), [Docker 485](https://github.com/assemabdelmalak/demo/actions/runs/51487062019), [Lighthouse 179](https://github.com/assemabdelmalak/demo/actions/runs/51485473059)) | Done 2026-12-24, see §12; ADR-070, ADR-071; migration `0022`; no new dependency, no screen yet |
| P5-T02.b The phone's Bill tab | ✅ CI green ([CI 546](https://github.com/assemabdelmalak/demo/actions/runs/51495260839), [Docker 489](https://github.com/assemabdelmalak/demo/actions/runs/51495260841), [Lighthouse 182](https://github.com/assemabdelmalak/demo/actions/runs/51495260796)) | Done 2026-12-24, see §12; ADR-070 (the phone); no migration, no new dependency, no API change |
| P5-T03.a Payments, voids and discounts (API) | ✅ CI green ([CI 551](https://github.com/assemabdelmalak/demo/actions/runs/51504504592), [Docker 494](https://github.com/assemabdelmalak/demo/actions/runs/51504504645), [Lighthouse 184](https://github.com/assemabdelmalak/demo/actions/runs/51500530950)) | Done 2026-12-24, see §12; ADR-072; no migration, no new dependency, no staff screen yet |
| P5-T03.b The staff bill screen and recording a payment | ✅ CI green ([CI 556](https://github.com/assemabdelmalak/demo/actions/runs/51514882576), [Docker 499](https://github.com/assemabdelmalak/demo/actions/runs/51514882641), [Lighthouse 186](https://github.com/assemabdelmalak/demo/actions/runs/51509225520)) | Done 2026-12-24, see §12; ADR-072 (P5-T03.b section); no migration, no new dependency, no API route change |
| P5-T03.c Discounts, voids, the split, reopening | ✅ CI green ([CI 561](https://github.com/assemabdelmalak/demo/actions/runs/51526598732), [Docker 504](https://github.com/assemabdelmalak/demo/actions/runs/51526598704)) | Done 2026-12-24, see §12; ADR-072 (P5-T03.c section); no migration, no new dependency, no API route change; the floor for owners and managers is the owner's choice since 2026-12-24 |
| P5-T04.a Closing, the kept bill and receipts (API) | ✅ CI green ([CI 565](https://github.com/assemabdelmalak/demo/actions/runs/51534633577), [Docker 508](https://github.com/assemabdelmalak/demo/actions/runs/51534633492), [Lighthouse 188](https://github.com/assemabdelmalak/demo/actions/runs/51532541636)) | Done 2026-12-24, see §12; ADR-073; no migration, no new dependency; the console's close dialog came with it |
| P5-T04.b The receipt page, sharing and printing | ✅ CI green ([CI 569](https://github.com/assemabdelmalak/demo/actions/runs/51542669992), [Docker 511](https://github.com/assemabdelmalak/demo/actions/runs/51542670022), [Lighthouse 190](https://github.com/assemabdelmalak/demo/actions/runs/51542670045)) | Done 2026-12-24, see §12; ADR-073 (P5-T04.b section); no migration, no new dependency, no API change |
| The owner's answers of 2026-12-24: the VAT line on receipts, one phone's own bill | ✅ CI green ([CI 580](https://github.com/assemabdelmalak/demo/actions/runs/51562648252), [Docker 522](https://github.com/assemabdelmalak/demo/actions/runs/51562648220), [Lighthouse 196](https://github.com/assemabdelmalak/demo/actions/runs/51562648237)) | Done 2026-12-24 beside P5-T05.b, see §12; ADR-070 and ADR-073 (their 2026-12-24 sections); migration `0024`; no new dependency |
| P5-T05.a The daily report and its file (API) | ✅ CI green ([CI 576](https://github.com/assemabdelmalak/demo/actions/runs/51556414085), [Docker 518](https://github.com/assemabdelmalak/demo/actions/runs/51556413907), [Lighthouse 194](https://github.com/assemabdelmalak/demo/actions/runs/51556413882)) | Done 2026-12-24, see §12; ADR-074; migration `0023` (an index); no new dependency, no screen yet |
| P5-T05.b The daily report's screen | ✅ CI green ([CI 584](https://github.com/assemabdelmalak/demo/actions/runs/51566703373), [Docker 526](https://github.com/assemabdelmalak/demo/actions/runs/51566703375), [Lighthouse 198](https://github.com/assemabdelmalak/demo/actions/runs/51566703398)) | Done 2026-12-24, see §12; ADR-074 (the screen); no migration, no new dependency, no API change |
| P5-T06 The bill in the group suite | ✅ CI green ([CI 589](https://github.com/assemabdelmalak/demo/actions/runs/51577163355), [Docker 531](https://github.com/assemabdelmalak/demo/actions/runs/51577163337), [Lighthouse 200](https://github.com/assemabdelmalak/demo/actions/runs/51577163294)) | Done 2026-12-24, see §12; ADR-068 (P5-T06 section), ADR-061 (P5-T06 fix); no migration, no new dependency, no API change |
| Security review of Phase 5 | ✅ CI green ([CI 594](https://github.com/assemabdelmalak/demo/actions/runs/51583362318), [Docker 536](https://github.com/assemabdelmalak/demo/actions/runs/51583362285), [Lighthouse 204](https://github.com/assemabdelmalak/demo/actions/runs/51583362157)) | Done 2026-12-24, see §12; report `docs/SECURITY_REVIEW_P5.md`; no High; one Medium (older than Phase 5, also on `master`) and five Low fixed; migration `0025` (column rights); no new dependency |
| Docs pass, acceptance audit, Phase 5 PR | ✅ CI green ([CI 600](https://github.com/assemabdelmalak/demo/actions/runs/51588287007), [Docker 542](https://github.com/assemabdelmalak/demo/actions/runs/51588286857), [CodeQL 109](https://github.com/assemabdelmalak/demo/actions/runs/51588286910)) | Done 2026-12-24, see §12; audit `docs/ACCEPTANCE_P5.md`; [PR #16](https://github.com/assemabdelmalak/demo/pull/16) merged 2026-12-26; no app change |

### Phase 4 tasks

The owner approved the plan in `docs/plans/phase-04-plan.md` on 2026-12-18 (all six defaults);
its design decisions (ADR-059 to ADR-065) are binding. Each ADR is written into
`docs/DECISIONS.md` by the task that builds it. One sub-task per session.

| Task | State | Notes |
|---|---|---|
| P4-T02.a Join flow: the API | ✅ CI green ([CI 380](https://github.com/assemabdelmalak/demo/actions/runs/50329619092), [Docker 328](https://github.com/assemabdelmalak/demo/actions/runs/50329619122), [Lighthouse 117](https://github.com/assemabdelmalak/demo/actions/runs/50329618950)) | Done 2026-12-18, see §12; ADR-059; migration `0016` (the worker may append outbox events) |
| P4-T03.a The live session channel: the API's side | ✅ CI green ([CI 384](https://github.com/assemabdelmalak/demo/actions/runs/50339325234), [Docker 332](https://github.com/assemabdelmalak/demo/actions/runs/50339325201), [Lighthouse 119](https://github.com/assemabdelmalak/demo/actions/runs/50339325305)) | Done 2026-12-18, see §12; ADR-060; no migration |
| P4-T03.b The live session channel: the clients | ✅ CI green ([CI 388](https://github.com/assemabdelmalak/demo/actions/runs/50345901454), [Docker 335](https://github.com/assemabdelmalak/demo/actions/runs/50345898737), [Lighthouse 121](https://github.com/assemabdelmalak/demo/actions/runs/50345900042)) | Done 2026-12-18, see §12; ADR-060 (P4-T03.b section); hooks written, not yet mounted |
| P4-T04 The session state route and the diner's session store | ✅ CI green ([CI 392](https://github.com/assemabdelmalak/demo/actions/runs/50355541933), [Docker 340](https://github.com/assemabdelmalak/demo/actions/runs/50355541937), [Lighthouse 122](https://github.com/assemabdelmalak/demo/actions/runs/50355541792)) | Done 2026-12-18, see §12; ADR-061; no migration; `useTableSession` mounted by P4-T02.b |
| P4-T02.b The join flow: the phone's screens | ✅ CI green ([CI 398](https://github.com/assemabdelmalak/demo/actions/runs/50365621636), [Docker 346](https://github.com/assemabdelmalak/demo/actions/runs/50365621584), [Lighthouse 125](https://github.com/assemabdelmalak/demo/actions/runs/50365621528)) | Done 2026-12-18, see §12; ADR-059 (P4-T02.b section); no migration, no new dependency |
| P4-T04.b Ordering off by default (the owner, 2026-12-18) | ✅ CI green ([CI 402](https://github.com/assemabdelmalak/demo/actions/runs/50373554222), [Docker 350](https://github.com/assemabdelmalak/demo/actions/runs/50373554174), [Lighthouse 126](https://github.com/assemabdelmalak/demo/actions/runs/50373527811)) | Done 2026-12-18, see §12; ADR-066; migration `0017` (column defaults only) |
| P4-T05.a Draft items: the API | ✅ CI green ([CI 405](https://github.com/assemabdelmalak/demo/actions/runs/50380398506), [Docker 353](https://github.com/assemabdelmalak/demo/actions/runs/50380398503), [Lighthouse 128](https://github.com/assemabdelmalak/demo/actions/runs/50380398575)) | Done 2026-12-18, see §12; ADR-062; migration `0018` (names and station kept on lines) |
| P4-T05.b Draft items: the phone | ✅ CI green ([CI 409](https://github.com/assemabdelmalak/demo/actions/runs/50386627410), [Docker 357](https://github.com/assemabdelmalak/demo/actions/runs/50386627435), [Lighthouse 131](https://github.com/assemabdelmalak/demo/actions/runs/50386627486)) | Done 2026-12-18, see §12; ADR-062 (P4-T05.b section); no migration, no new dependency |
| P4-T06 Shared items | ✅ CI green ([CI 413](https://github.com/assemabdelmalak/demo/actions/runs/50397651167), [Docker 361](https://github.com/assemabdelmalak/demo/actions/runs/50397651577), [Lighthouse 133](https://github.com/assemabdelmalak/demo/actions/runs/50397651245)) | Done 2026-12-18, see §12; ADR-062 (P4-T06 section); no migration, no new dependency |
| P4-T07 The table bar and the Table sheet | ✅ CI green ([CI 417](https://github.com/assemabdelmalak/demo/actions/runs/50406466335), [Docker 365](https://github.com/assemabdelmalak/demo/actions/runs/50406466287), [Lighthouse 136](https://github.com/assemabdelmalak/demo/actions/runs/50406466285)) | Done 2026-12-18, see §12; ADR-061 (P4-T07 section); no migration, no new dependency, no API change |
| P4-T08.a Rounds: the API | ✅ CI green ([CI 420](https://github.com/assemabdelmalak/demo/actions/runs/50411361035), [Docker 368](https://github.com/assemabdelmalak/demo/actions/runs/50411361073), [Lighthouse 138](https://github.com/assemabdelmalak/demo/actions/runs/50411360962)) | Done 2026-12-18, see §12; ADR-063; migration `0019` (round's key, a line's earlier price and own refusal reason); no new dependency |
| P4-T08.b Rounds: the phone | ✅ CI green ([CI 425](https://github.com/assemabdelmalak/demo/actions/runs/50420716754), [Docker 373](https://github.com/assemabdelmalak/demo/actions/runs/50420716734), [Lighthouse 140](https://github.com/assemabdelmalak/demo/actions/runs/50415409585)) | Done 2026-12-19, see §12; ADR-063 (P4-T08.b section); no migration, no new dependency, no API change |
| P4-T08.c Group ordering off: each phone orders on its own | ✅ CI green ([CI 429](https://github.com/assemabdelmalak/demo/actions/runs/50424808940), [Docker 377](https://github.com/assemabdelmalak/demo/actions/runs/50424808922), [Lighthouse 142](https://github.com/assemabdelmalak/demo/actions/runs/50424808931)) | Done 2026-12-19, see §12; ADR-067; migration `0020` (the session keeps the group ordering it opened with); no new dependency |
| P4-T09.a Staff live floor: the floor and decisions | ✅ CI green ([CI 433](https://github.com/assemabdelmalak/demo/actions/runs/50432368439), [Docker 381](https://github.com/assemabdelmalak/demo/actions/runs/50432368352), [Lighthouse 144](https://github.com/assemabdelmalak/demo/actions/runs/50429775141)) | Done 2026-12-19, see §12; ADR-064; no migration, no new dependency |
| P4-T09.b Staff table detail | ✅ CI green ([CI 438](https://github.com/assemabdelmalak/demo/actions/runs/50438511990), [Docker 386](https://github.com/assemabdelmalak/demo/actions/runs/50438511912), [Lighthouse 146](https://github.com/assemabdelmalak/demo/actions/runs/50435492354)) | Done 2026-12-19, see §12; ADR-064 (P4-T09.b section); no migration, no new dependency. Split: the 86 and publish warning is P4-T09.c |
| P4-T09.c The warning for a required choice that can no longer be met | ✅ CI green ([CI 442](https://github.com/assemabdelmalak/demo/actions/runs/50441691146), [Docker 390](https://github.com/assemabdelmalak/demo/actions/runs/50441691158), [Lighthouse 149](https://github.com/assemabdelmalak/demo/actions/runs/50441691166)) | Done 2026-12-19, see §12; ADR-052 (P4-T09.c section); no migration, no new dependency |
| P4-T10 Kitchen display | ✅ CI green ([CI 446](https://github.com/assemabdelmalak/demo/actions/runs/50446901799), [Docker 394](https://github.com/assemabdelmalak/demo/actions/runs/50446901804), [Lighthouse 150](https://github.com/assemabdelmalak/demo/actions/runs/50445307596)) | Done 2026-12-19, see §12; ADR-064 (P4-T10 section); no migration, no new dependency |
| P4-T11 Waiter calls | ✅ CI green ([CI 451](https://github.com/assemabdelmalak/demo/actions/runs/50452324429), [Docker 399](https://github.com/assemabdelmalak/demo/actions/runs/50452324478), [Lighthouse 153](https://github.com/assemabdelmalak/demo/actions/runs/50450733177)) | Done 2026-12-19, see §12; ADR-065 (P4-T11 section); no migration, no new dependency |
| P4-T12 The session's life: leave, remove, close, idle tables, thank-you screen | ✅ CI green ([CI 458](https://github.com/assemabdelmalak/demo/actions/runs/50460476381), [Docker 405](https://github.com/assemabdelmalak/demo/actions/runs/50460476427), [Lighthouse 156](https://github.com/assemabdelmalak/demo/actions/runs/50457303104)) | Done 2026-12-19, see §12; ADR-065 (P4-T12 section); migration `0021` (a worker-only function, no table change), no new dependency |
| P4-T13 Staff-entry mode | ✅ CI green ([CI 461](https://github.com/assemabdelmalak/demo/actions/runs/50463340113), [Docker 408](https://github.com/assemabdelmalak/demo/actions/runs/50463340108), [Lighthouse 158](https://github.com/assemabdelmalak/demo/actions/runs/50463340110)) | Done 2026-12-19, see §12; ADR-065 (P4-T13 section); no migration, no new dependency |
| P4-T14 Group ordering E2E suite | ✅ CI green ([CI 466](https://github.com/assemabdelmalak/demo/actions/runs/50470199193), [Docker 413](https://github.com/assemabdelmalak/demo/actions/runs/50470199197)) | Done 2026-12-19, see §12; ADR-068; tests and CI only (new job `e2e-group`), no app change |
| Security review of Phase 4 | ✅ CI green ([CI 470](https://github.com/assemabdelmalak/demo/actions/runs/50473539079), [Docker 417](https://github.com/assemabdelmalak/demo/actions/runs/50473539069), [Lighthouse 160](https://github.com/assemabdelmalak/demo/actions/runs/50473539056)) | Done 2026-12-19, see §12; report `docs/SECURITY_REVIEW_P4.md`; no High or Medium; L1 fixed; no migration, no dependency |
| Docs pass, acceptance audit, Phase 4 PR | ✅ CI green ([CI 475](https://github.com/assemabdelmalak/demo/actions/runs/50476839939), [Docker 422](https://github.com/assemabdelmalak/demo/actions/runs/50476839967), [CodeQL 77](https://github.com/assemabdelmalak/demo/actions/runs/50476839910)) | Done 2026-12-19, see §12; audit `docs/ACCEPTANCE_P4.md`; [PR #10](https://github.com/assemabdelmalak/demo/pull/10) waits for the owner |
| Staff let in a waiting person (the owner, 2026-12-19) | ✅ CI green ([CI 489](https://github.com/assemabdelmalak/demo/actions/runs/50509260080), [Docker 436](https://github.com/assemabdelmalak/demo/actions/runs/50509260088), [CodeQL 82](https://github.com/assemabdelmalak/demo/actions/runs/50509260154)) | Done 2026-12-19, see §12; ADR-059 (staff section); no migration, no dependency; in PR #10 |
| Tablets over plain HTTP (the owner, 2026-12-21) | ✅ CI green ([CI 499](https://github.com/assemabdelmalak/demo/actions/runs/50817353899), [Docker 444](https://github.com/assemabdelmalak/demo/actions/runs/50817353920), [CodeQL 87](https://github.com/assemabdelmalak/demo/actions/runs/50817353867), [Lighthouse 167](https://github.com/assemabdelmalak/demo/actions/runs/50817332269)) | Done 2026-12-21, see §12; console `requestKey()`; in PR #10 |

### Phase 3 tasks

The owner approved the plan in `docs/plans/phase-03-plan.md` on 2026-12-12 (all six defaults);
its design decisions (ADR-049 to ADR-056) are binding. Each ADR is written into
`docs/DECISIONS.md` by the task that builds it. One sub-task per session.

| Task | State | Notes |
|---|---|---|
| P3-T01.a Public resolve routes and the device cookie | ✅ CI green ([CI 259](https://github.com/assemabdelmalak/demo/actions/runs/48898101010), [Docker 214](https://github.com/assemabdelmalak/demo/actions/runs/48898100952), [Lighthouse 66](https://github.com/assemabdelmalak/demo/actions/runs/48898100994)) | Done 2026-12-12, see §12; ADR-049; migration `0013` |
| P3-T01.b Diner routes | ✅ CI green ([CI 265](https://github.com/assemabdelmalak/demo/actions/runs/48905907379), [Docker 219](https://github.com/assemabdelmalak/demo/actions/runs/48905907421), [Lighthouse 68](https://github.com/assemabdelmalak/demo/actions/runs/48904361458)) | Done 2026-12-12, see §12; ADR-049 (P3-T01.b section); no migration |
| P3-T03 Money formatting | ✅ CI green ([CI 268](https://github.com/assemabdelmalak/demo/actions/runs/48909420686), [Docker 223](https://github.com/assemabdelmalak/demo/actions/runs/48909420691), [Lighthouse 69](https://github.com/assemabdelmalak/demo/actions/runs/48909420690)) | Done 2026-12-12, see §12; ADR-051; no migration |
| P3-T02.a The owner's layout setting | ✅ CI green ([CI 272](https://github.com/assemabdelmalak/demo/actions/runs/48912901066), [Docker 227](https://github.com/assemabdelmalak/demo/actions/runs/48912901265), [Lighthouse 71](https://github.com/assemabdelmalak/demo/actions/runs/48912901081)) | Done 2026-12-12, see §12; ADR-050 (setting part); migration `0014` |
| P3-T02.b The menu page: header, tabs, both layouts, theme | ✅ CI green ([CI 280](https://github.com/assemabdelmalak/demo/actions/runs/48921814087), [Docker 235](https://github.com/assemabdelmalak/demo/actions/runs/48921814089), [Lighthouse 75](https://github.com/assemabdelmalak/demo/actions/runs/48921814110)) | Done 2026-12-12, see §12; ADR-050 (P3-T02.b section); no migration. Split: the rest is P3-T02.c |
| P3-T02.c The menu page: dish rows, unavailable state, footer, Preview | ✅ CI green ([CI 285](https://github.com/assemabdelmalak/demo/actions/runs/48927616438), [Docker 240](https://github.com/assemabdelmalak/demo/actions/runs/48927616449), [Lighthouse 78](https://github.com/assemabdelmalak/demo/actions/runs/48926360526)) | Done 2026-12-12, see §12; ADR-050 (P3-T02.c section); no migration |
| P3-T04.a The dish sheet and its options | ✅ CI green ([CI 289](https://github.com/assemabdelmalak/demo/actions/runs/48976552241), [Docker 244](https://github.com/assemabdelmalak/demo/actions/runs/48976552247), [Lighthouse 80](https://github.com/assemabdelmalak/demo/actions/runs/48975292715)) | Done 2026-12-12, see §12; ADR-052 (P3-T04.a section); no migration |
| P3-T04.b The allergen section, CTA states, sold-out rule | ✅ CI green ([CI 292](https://github.com/assemabdelmalak/demo/actions/runs/48979154563), [Docker 247](https://github.com/assemabdelmalak/demo/actions/runs/48979154588), [Lighthouse 82](https://github.com/assemabdelmalak/demo/actions/runs/48979154649)) | Done 2026-12-12, see §12; ADR-052 (P3-T04.b section); no migration |
| P3-T09 Live availability on the diner | ✅ CI green ([CI 298](https://github.com/assemabdelmalak/demo/actions/runs/48984557149), [Docker 253](https://github.com/assemabdelmalak/demo/actions/runs/48984557292), [Lighthouse 85](https://github.com/assemabdelmalak/demo/actions/runs/48982526329)) | Done 2026-12-12, see §12; ADR-053; no migration |
| P3-T05.a Search: the normaliser and the search field | ✅ CI green ([CI 301](https://github.com/assemabdelmalak/demo/actions/runs/48987696232), [Docker 256](https://github.com/assemabdelmalak/demo/actions/runs/48987696140), [Lighthouse 86](https://github.com/assemabdelmalak/demo/actions/runs/48987696151)) | Done 2026-12-12, see §12; ADR-054 (P3-T05.a section); no migration |
| P3-T05.b Filters | ✅ CI green ([CI 307](https://github.com/assemabdelmalak/demo/actions/runs/48993557388), [Docker 261](https://github.com/assemabdelmalak/demo/actions/runs/48993557438), [Lighthouse 88](https://github.com/assemabdelmalak/demo/actions/runs/48992030824)) | Done 2026-12-12, see §12; ADR-054 (P3-T05.b section); no migration |
| P3-T06 PWA and offline | ✅ CI green ([CI 313](https://github.com/assemabdelmalak/demo/actions/runs/48999604966), [Docker 267](https://github.com/assemabdelmalak/demo/actions/runs/48999605093), [Lighthouse 92](https://github.com/assemabdelmalak/demo/actions/runs/48999605141)) | Done 2026-12-12, see §12; ADR-055; no migration |
| Allergen filter: the owner's change to ADR-054 | ✅ CI green ([CI 316](https://github.com/assemabdelmalak/demo/actions/runs/49002582904), [Docker 270](https://github.com/assemabdelmalak/demo/actions/runs/49002582922), [Lighthouse 93](https://github.com/assemabdelmalak/demo/actions/runs/49002582868)) | Done 2026-12-12, see §12; a dish whose every required choice adds an excluded allergen is listed with a note; no migration |
| P3-T07.a Analytics ingest and flush | ✅ CI green ([CI 319](https://github.com/assemabdelmalak/demo/actions/runs/49006324618), [Docker 273](https://github.com/assemabdelmalak/demo/actions/runs/49006324670), [Lighthouse 95](https://github.com/assemabdelmalak/demo/actions/runs/49006324712)) | Done 2026-12-12, see §12; ADR-056 (P3-T07.a); migration `0015` |
| P3-T07.b The phone's events | ✅ CI green ([CI 324](https://github.com/assemabdelmalak/demo/actions/runs/49012140530), [Docker 278](https://github.com/assemabdelmalak/demo/actions/runs/49012140594), [Lighthouse 98](https://github.com/assemabdelmalak/demo/actions/runs/49010644255)) | Done 2026-12-12, see §12; ADR-056 (P3-T07.b); no migration |
| P3-T08.a Speed: first JavaScript, preconnect, photo priority, Lighthouse on a table page | ✅ CI green ([CI 330](https://github.com/assemabdelmalak/demo/actions/runs/49017272024), [Docker 284](https://github.com/assemabdelmalak/demo/actions/runs/49017272031), [Lighthouse 103](https://github.com/assemabdelmalak/demo/actions/runs/49017272062)) | Done 2026-12-12, see §12; ADR-057; no migration. Two budgets (130 KB, LCP 2.0 s) left to the owner (§11) |
| P3-T08.b Accessibility: axe on every diner screen, text size A / A+ / A++ | ✅ CI green ([CI 339](https://github.com/assemabdelmalak/demo/actions/runs/49027292995), [Docker 293](https://github.com/assemabdelmalak/demo/actions/runs/49027292988), [Lighthouse 108](https://github.com/assemabdelmalak/demo/actions/runs/49024162577)) | Done 2026-12-12, see §12; ADR-058; no migration |
| Security review of Phase 3 | ✅ CI green ([CI 342](https://github.com/assemabdelmalak/demo/actions/runs/49030614909), [Docker 296](https://github.com/assemabdelmalak/demo/actions/runs/49030614925), [Lighthouse 110](https://github.com/assemabdelmalak/demo/actions/runs/49030614952)) | Done 2026-12-12, see §12; report `docs/SECURITY_REVIEW_P3.md`; ADR-049, ADR-053, ADR-056 amended; no migration |
| Docs pass, acceptance audit, Phase 3 PR | ✅ CI green ([CI 350](https://github.com/assemabdelmalak/demo/actions/runs/49035816041), [Docker 304](https://github.com/assemabdelmalak/demo/actions/runs/49035815997), [CodeQL 57](https://github.com/assemabdelmalak/demo/actions/runs/49035816034)) | Done 2026-12-12, see §12; audit `docs/ACCEPTANCE_P3.md`; [PR #6](https://github.com/assemabdelmalak/demo/pull/6) merged into `master` 2026-12-17 |

### Phase 2 tasks

The owner approved the plan in `docs/plans/phase-02-plan.md` on 2026-12-06; its design decisions
(ADR-035 to ADR-045) are binding. Each ADR is written into `docs/DECISIONS.md` by the task that
builds it. One sub-task per session; T05 and T06 share a session.

| Task | State | Notes |
|---|---|---|
| Phase 2 plan | ✅ approved 2026-12-06 | `docs/plans/phase-02-plan.md` |
| P2-T01.a Groundwork: console components, `/r/[rid]` routing, Origin rule, advisories | ✅ CI green ([CI 127](https://github.com/assemabdelmalak/demo/actions/runs/47865237198), [Docker 86](https://github.com/assemabdelmalak/demo/actions/runs/47865237528)) | Done 2026-12-07, see §12; ADR-035, ADR-036, ADR-045, ADR-046 |
| P2-T01.b Restaurant settings API | ✅ CI green ([CI 132](https://github.com/assemabdelmalak/demo/actions/runs/48118791958), [Docker 90](https://github.com/assemabdelmalak/demo/actions/runs/48118791844)) | Done 2026-12-08, see §12; ADR-037; migration `0007` |
| P2-T01.c Onboarding "Create your restaurant" and settings screens | ✅ CI green ([CI 135](https://github.com/assemabdelmalak/demo/actions/runs/48162032536), [Docker 93](https://github.com/assemabdelmalak/demo/actions/runs/48162032560)) | Done 2026-12-08, see §12; ADR-047 |
| P2-T02.a Storage package and assets API | ✅ CI green ([CI 139](https://github.com/assemabdelmalak/demo/actions/runs/48214261622), [Docker 97](https://github.com/assemabdelmalak/demo/actions/runs/48214261612)) | Done 2026-12-09, see §12; ADR-040. The slug is now called "Menu link" (ADR-048) |
| P2-T02.b Image processing in the worker | ✅ CI green ([CI 142](https://github.com/assemabdelmalak/demo/actions/runs/48287651289), [Docker 100](https://github.com/assemabdelmalak/demo/actions/runs/48287651266)) | Done 2026-12-09, see §12; ADR-040 (processing section); migration `0008` |
| P2-T02.c Upload component and seed photos | ✅ CI green ([CI 145](https://github.com/assemabdelmalak/demo/actions/runs/48296381156), [Docker 103](https://github.com/assemabdelmalak/demo/actions/runs/48296380986)) | Done 2026-12-09, see §12; ADR-040 (T02.c section) |
| P2-T03 Categories and kitchen stations | ✅ CI green ([CI 152](https://github.com/assemabdelmalak/demo/actions/runs/48313892265), [Docker 109](https://github.com/assemabdelmalak/demo/actions/runs/48313892193)) | Done 2026-12-09, see §12; ADR-038 (T03 section); stations got their own section (review) |
| P2-T04.a Money, menu rules, items API | ✅ CI green ([CI 155](https://github.com/assemabdelmalak/demo/actions/runs/48360449234), [Docker 112](https://github.com/assemabdelmalak/demo/actions/runs/48360449171), [Lighthouse 36](https://github.com/assemabdelmalak/demo/actions/runs/48360449342)) | Done 2026-12-09, see §12; ADR-038 (T04 section), ADR-039; migration `0009` |
| P2-T04.b Item list and item drawer | ✅ CI green ([CI 159](https://github.com/assemabdelmalak/demo/actions/runs/48377573066), [Docker 116](https://github.com/assemabdelmalak/demo/actions/runs/48377573072), [Lighthouse 38](https://github.com/assemabdelmalak/demo/actions/runs/48375768785)) | Done 2026-12-09, see §12; ADR-038 (T04.b section); the owner may still pick the other dish layout (PROGRESS) |
| P2-T05 + P2-T06 Modifier groups, options, ingredients | ✅ CI green ([CI 165](https://github.com/assemabdelmalak/demo/actions/runs/48429243647), [Docker 122](https://github.com/assemabdelmalak/demo/actions/runs/48429243670), [Lighthouse 41](https://github.com/assemabdelmalak/demo/actions/runs/48429243777)) | Done 2026-12-09, see §12; ADR-038 (T05 and T06 section); migration `0010` |
| P2-T07.a Allergen API and seed | ✅ CI green ([CI 171](https://github.com/assemabdelmalak/demo/actions/runs/48438287487), [Docker 128](https://github.com/assemabdelmalak/demo/actions/runs/48438287449), [Lighthouse 43](https://github.com/assemabdelmalak/demo/actions/runs/48437670903)) | Done 2026-12-10, see §12; ADR-039 (P2-T07.a section); no migration |
| P2-T07.b Allergen tab, confirm modal, matrix | ✅ CI green ([CI 176](https://github.com/assemabdelmalak/demo/actions/runs/48502819321), [Docker 133](https://github.com/assemabdelmalak/demo/actions/runs/48502819288)) | Done 2026-12-10, see §12; ADR-039 (P2-T07.b section); migration `0011` |
| P2-T08.a Snapshot builder, publish, public versions and preview, seed publishes v1 | ✅ CI green ([CI 191](https://github.com/assemabdelmalak/demo/actions/runs/48574935394), [Docker 148](https://github.com/assemabdelmalak/demo/actions/runs/48574935753)) | Done 2026-12-10, see §12; ADR-041 |
| P2-T08.b Publish bar and dialog, versions, diner preview page | ✅ CI green ([CI 197](https://github.com/assemabdelmalak/demo/actions/runs/48634190661), [Docker 153](https://github.com/assemabdelmalak/demo/actions/runs/48634190639)) | Done 2026-12-10, see §12; ADR-041 (P2-T08.b section) |
| P2-T09 Live availability | ✅ CI green ([CI 200](https://github.com/assemabdelmalak/demo/actions/runs/48639691541), [Docker 156](https://github.com/assemabdelmalak/demo/actions/runs/48639692019)) | Done 2026-12-10, see §12; ADR-042; migration `0012` |
| P2-T10.a Tables, areas, QR SVG and PDF | ✅ CI green ([CI 206](https://github.com/assemabdelmalak/demo/actions/runs/48648229448), [Docker 162](https://github.com/assemabdelmalak/demo/actions/runs/48648229422)) | Done 2026-12-10, see §12; ADR-043; no migration |
| P2-T10.b Tables screens and print dialog | ✅ CI green ([CI 210](https://github.com/assemabdelmalak/demo/actions/runs/48657278045), [Docker 166](https://github.com/assemabdelmalak/demo/actions/runs/48657277875)) | Done 2026-12-10, see §12; ADR-043 (P2-T10.b section); no migration |
| P2-T11.a Team API: role change, removal, withdraw an invitation, a tablet's members | ✅ CI green ([CI 213](https://github.com/assemabdelmalak/demo/actions/runs/48661886148), [Docker 169](https://github.com/assemabdelmalak/demo/actions/runs/48661886433)) | Done 2026-12-10, see §12; ADR-044; no migration |
| P2-T11.b Team screens, devices and the `/switch` page | ✅ CI green ([CI 220](https://github.com/assemabdelmalak/demo/actions/runs/48674175959), [Docker 176](https://github.com/assemabdelmalak/demo/actions/runs/48674175977)) | Done 2026-12-10, see §12; ADR-044 (screens section); no migration |
| P2-T11.c Staff view after a PIN switch (the console must see the tablet's cookie) | ✅ CI green ([CI 224](https://github.com/assemabdelmalak/demo/actions/runs/48678438673), [Docker 180](https://github.com/assemabdelmalak/demo/actions/runs/48678438116)) | Done 2026-12-11, see §12; ADR-026 amendment (option 1); no migration |
| Security review of Phase 2 | ✅ CI green ([CI 231](https://github.com/assemabdelmalak/demo/actions/runs/48682835916), [Docker 187](https://github.com/assemabdelmalak/demo/actions/runs/48682835907)) | Done 2026-12-11, see §12; report `docs/SECURITY_REVIEW_P2.md`; no migration |
| Docs pass, acceptance audit, Phase 2 PR, Demo checkpoint P2 | ✅ CI green ([CI 236](https://github.com/assemabdelmalak/demo/actions/runs/48687817950), Docker green; CodeQL fix: [CI 239](https://github.com/assemabdelmalak/demo/actions/runs/48689679236), [Docker 195](https://github.com/assemabdelmalak/demo/actions/runs/48689679174) and [CodeQL 44](https://github.com/assemabdelmalak/demo/actions/runs/48689679265) green, no alerts) | Done 2026-12-11, see §12; audit `docs/ACCEPTANCE_P2.md`; [PR #3](https://github.com/assemabdelmalak/demo/pull/3) waits for the owner |

### Phase 1 tasks

The owner approved the plan in `docs/plans/phase-01-plan.md` on 2026-11-11; its design decisions
(ADR-021 to ADR-030) are binding.

| Task | State | Notes |
|---|---|---|
| P1-T01 Drizzle setup | ✅ CI green | `packages/db` |
| P1-T02 Full schema | ✅ CI green | 52 tables; ADR-022 |
| P1-T03 Roles and RLS | ✅ CI green (CI 41, Docker 23) | ADR-021; tenancy suite `packages/db/src/rls.int.test.ts` |
| P1-T04 Better Auth (.a server, .b console, .c orgs + invites) | ✅ CI green | ADR-023, ADR-029, ADR-030 |
| P1-T05 Authorisation layer | ✅ CI green ([CI 52](https://github.com/assemabdelmalak/demo/actions/runs/43926461166)) | ADR-024, ADR-025 |
| P1-T06 Super admin, staff devices, PIN | ✅ CI green ([CI 62](https://github.com/assemabdelmalak/demo/actions/runs/45254520210), [Docker 34](https://github.com/assemabdelmalak/demo/actions/runs/45254520229)) | Done 2026-11-23, see §12 |
| P1-T07 Audit and outbox | ✅ CI green ([CI 68](https://github.com/assemabdelmalak/demo/actions/runs/45630173651), [Docker 38](https://github.com/assemabdelmalak/demo/actions/runs/45630173552)) | Done 2026-11-25, see §12 |
| P1-T08 Seed Beit Tayta | ✅ CI green ([CI 72](https://github.com/assemabdelmalak/demo/actions/runs/45739297307), [Docker 42](https://github.com/assemabdelmalak/demo/actions/runs/45739297263)) | Done 2026-11-26, see §12; ADR-033 |
| Security review of Phase 1 | ✅ CI green ([CI 78](https://github.com/assemabdelmalak/demo/actions/runs/45838997014), [Docker 47](https://github.com/assemabdelmalak/demo/actions/runs/45838996851)) | Done 2026-11-26, see §12; report `docs/SECURITY_REVIEW_P1.md` |
| Docs pass, Phase 1 PR, demo checkpoint | ✅ CI green ([CI 97](https://github.com/assemabdelmalak/demo/actions/runs/45857596317), [Docker 66](https://github.com/assemabdelmalak/demo/actions/runs/45857596246), [CodeQL 24](https://github.com/assemabdelmalak/demo/actions/runs/45857606988)) | Done 2026-11-26, see §12; [PR #2](https://github.com/assemabdelmalak/demo/pull/2) waits for the owner |

**Last verified numbers (2026-12-29, the docs pass of Phase 6, all in CI):** lint, typecheck, format and build pass. Unit
tests: 3364. Integration: 712 (the two PostgreSQL-17 checks in config fail in a local container by
design). Playwright, in CI only: e2e-smoke 258 (diner 142, console-menu 40, console-service 76) and e2e-group 6
(scenarios 5, 6 and 7, en and ar), and the demo screens on pull requests. Images: API 248 MB of 250, worker 228, console
219, diner 207. Latest migration `0030`.

---

## 3. Next up (in this order, one per session)

Use the universal prompt in §0; Phase 6 tasks have no per-task prompt file. Details for each task
are in `docs/plans/phase-06-plan.md` (approved 2026-12-28, all nine defaults kept).

1. **Owner: the paid accuracy run, then review and merge [PR #18](https://github.com/assemabdelmalak/demo/pull/18)** (Phase 6). The run is in the box
   below and starts on the owner's word only. A session that runs it commits its report to `phase/06-ai-import`, corrects the
   estimates in the specs and the pull request, and tells the owner the figures. Do not merge: the owner does.
   **After the merge and the owner's go: the Phase 7 plan** (the diner's AI assistant), as a pull request of its own. It has to
   make room in the API's image first (2 MB left, §10).
   ~~The docs pass of Phase 6, its acceptance audit and the phase's PR to `master`~~: done 2026-12-29 (`docs/ACCEPTANCE_P6.md`).
   ~~The security review of Phase 6~~: done 2026-12-29 (`docs/SECURITY_REVIEW_P6.md`).
   ~~P6-T04.b~~ (**Translate missing**, checking what AI wrote, the owner's own words): done 2026-12-29 (ADR-079,
   P6-T04.b section).
   ~~P6-T03.c~~ (adding the accepted dishes to the menu, showing them): done 2026-12-29 (ADR-078, P6-T03.c section).
   ~~P6-T03.b~~ (checking the draft beside its photos): done 2026-12-29 (ADR-078, P6-T03.b section).
   ~~P6-T03.a~~ (**Menu → Import**: upload and progress): done 2026-12-29 (ADR-076, P6-T03.a section).
   ~~P6-T05~~ (suggesting allergens in the import, on the allergens page and in the dish drawer): done 2026-12-28
   (ADR-080).
   ~~P6-T04.a~~ (translating a menu and an import, the glossary, checks on every answer): done 2026-12-28 (ADR-079).
   ~~P6-T02.c~~ (one draft from the pages, the questions, reading and changing the draft, reading a page again): done
   2026-12-28 (ADR-078).
   ~~P6-T06~~ (accuracy tests): built 2026-12-28 on the simulated reader (ADR-081). **Owed: its paid run**, see the
   box below.
   ~~P6-T02.b~~ (reading a page: exact prices, two readers, flags, the stronger model, progress): done 2026-12-28
   (ADR-077).
   ~~P6-T02.a~~ (private menu files, starting and cancelling an import, page links, limits, the deletion job):
   done 2026-12-28 (ADR-076).
   ~~P6-T01.b~~ (the $20 monthly limit, prices, switches): done 2026-12-28 (ADR-075, P6-T01.b section).
   ~~P6-T01.a~~ (the AI client and its stand-in, `e2e-smoke` in two halves): done 2026-12-28 (ADR-075); it
   created `phase/06-ai-import`. ~~Owner: approve the Phase 6 plan~~: approved 2026-12-28 ("Yes to all nine"), [PR #17](https://github.com/assemabdelmalak/demo/pull/17).
   ~~Owner: review and merge PR #16~~ (Phase 5): merged into `master` on 2026-12-26 (`94b6cff`); the
   owner said "Start Phase 6 plan" on 2026-12-27.
   ~~The docs pass of Phase 5, its acceptance audit and the phase's PR to `master`~~: done 2026-12-24
   (`docs/ACCEPTANCE_P5.md`). ~~The security
   review of Phase 5~~: done 2026-12-24 (`docs/SECURITY_REVIEW_P5.md`). ~~P5-T06~~ (the bill in
   the group suite, with the demo pictures of Phase 5): done 2026-12-24 (ADR-068). ~~P5-T05.b~~ (the daily report's screen, **Reports** in the owner's
   pages): done 2026-12-24 (ADR-074, the screen). ~~P5-T05.a~~ (the daily report and its
   CSV: the API): done 2026-12-24 (ADR-074). ~~P5-T04.b~~ (the receipt page with
   Share on WhatsApp, **View receipt** on the phone, **Print bill** for staff): done 2026-12-24
   (ADR-073, P5-T04.b section). ~~P5-T04.a~~ (closing with every balance 0, force close, the bill
   snapshot, receipt links and the PDF: the API, with the console's close dialog): done 2026-12-24
   (ADR-073). ~~P5-T03.c~~ (discounts, voids, the custom split,
   opening the table again): done 2026-12-24 (ADR-072, P5-T03.c section). ~~P5-T03.b~~ (the staff bill screen and recording a payment): done 2026-12-24 (ADR-072,
   P5-T03.b section). ~~P5-T03.a~~
   (payments, voids and discounts: the API): done 2026-12-24 (ADR-072). ~~P5-T02.b~~
   (the phone's Bill tab): done 2026-12-24 (ADR-070, the phone). ~~P5-T02.a~~ (asking for the
   bill and reading it: the API, migration `0022`): done 2026-12-24 (ADR-070, ADR-071).
   ~~P5-T01.b~~ (equal and custom splits, payments and statuses,
   change): done 2026-12-24; `packages/shared/src/billing` is complete.
   ~~P5-T01.a~~ (the billing engine, by person): done 2026-12-24 (ADR-069); it created
   `phase/05-bill`. ~~Owner: approve the Phase 5 plan~~: approved and merged
   ([PR #13](https://github.com/assemabdelmalak/demo/pull/13), 2026-12-23). ~~Owner: review and merge PR #10~~ (Phase 4): merged into
   `master` on 2026-12-22 (`ceb103c`).
   > **Owed before the Phase 6 PR: the paid accuracy run (P6-T06).** About $3.60, never over $5. It needs the owner's
   > key and the owner's word for that run: a key on GitHub is not that word. Never start it on your own, and never
   > ask for the key in a chat.
   >
   > 1. **On GitHub:** the secret `ANTHROPIC_API_KEY` is in place, and `.github/workflows/eval-import.yml` is on
   >    `master` since [PR #19](https://github.com/assemabdelmalak/demo/pull/19), 2026-12-29, so GitHub shows its "Run workflow" button.
   >    Then Actions → **Import accuracy** → **Run workflow** → branch `phase/06-ai-import` → `live`. A session may start
   >    it with `gh api -X POST repos/assemabdelmalak/demo/actions/workflows/eval-import.yml/dispatches -f
   >    ref=phase/06-ai-import -f 'inputs[reader]=live'`, on the owner's word only.
   > 2. **Or on the owner's computer,** with the key in `.env`: `pnpm eval:import --live --answers eval-answers.jsonl`.
   >
   > Afterwards: commit the report to `packages/ai/evals/reports/` (it is in the job's log and summary); put the
   > measured cost and time into the plan and AI_ARCHITECTURE; decide between Sonnet 5.6 and 5.5; and tell the owner the
   > figures, misses included. To tune a rule, take the answers from the log and judge them again for free with
   > `--answers`. A missed bar goes to the owner; it is never lowered to pass.
2. ~~**Owner: PR #11**~~ (ChatGPT's diner keys over plain HTTP): reviewed 2026-12-19, merged by
   the owner into the phase branch on 2026-12-20. The console's same gap is fixed too (the owner,
   2026-12-21: "Fix tablets first"; §10).
3. **Optional, only if the owner asks:** **L3**, the table route shows only the number of people
   where each phone orders on its own. (The other option, staff **Let in**, is done: the owner said
   yes on 2026-12-19 and it is on the phase branch, ADR-059 staff section.)
4. ~~**After the merge and the owner's go: the Phase 5 plan**~~: the owner said go on
   2026-12-23; written as `docs/plans/phase-05-plan.md` (14 sessions, ADR-069 to ADR-074 to be
   written by the tasks that build them), approved and merged 2026-12-23 (item 1). Its "Carried in" list
   gathers the notes below that Phase 5 needs.
5. **After every phase (P10 included): the design overhaul**, once the owner describes it (the
   owner, 2026-12-19: "as for the overhaul we will leave it till the end").

**Owner, 2026-12-18 (ordering off by default):** "No ordering is off by default unless we
explicitly turn it on". ~~P4-T04.b~~ **done** (ADR-066): migration `0017` makes a new restaurant
start as a menu only (`browse_only`) with group ordering off; the owner turns them on in the
console's ordering settings, effective at the next scan. Existing restaurants and the demo seed
keep ordering on.

**Owner, 2026-12-18 (ordering on, group ordering off):** asked what a table should do when a
restaurant turns ordering on but leaves group ordering off, the owner answered: "Each phone on its
own". As passed on with the answer: each diner orders privately, nobody at the table sees the
others' items, no dish is split, and staff see separate orders, each marked with the table
number. ~~Today a table with group ordering off still behaves as one group.~~ **Built in
P4-T08.c (ADR-067, 2026-12-19)** as suggested below. **P4-T08.c** (new,
after the rounds, before the staff screens of P4-T09.a, so they are built knowing it) builds it
when `group_ordering_enabled` is false. A suggestion for that session, to settle in its ADR: keep
one live session per table (E1), so the table code, the staff floor and the bill stay as they
are, and change what each phone sees and does: each person's own items only (no Table tab in the
Table sheet, no shared items from P4-T06), each phone sends its own round with only its own
items and needs no one else's "ready", no host, lock or approval at the join, and staff see each
round with the table number and the person's name. Tests: two phones at one table with group
ordering off never see each other's items, and staff get two separate orders for that table.
P4-T05.a to P4-T08.b: keep the per-person choices easy to switch on the flag; nothing to build for
it before P4-T08.c.

**Owner, 2026-12-18:** approved the Phase 4 plan with all six defaults. So Phase 4 is built first
on the current design, using only the shared components and tokens, and the design overhaul gets
its own plan once the owner describes it.

**Earlier items and notes:**

0. **Notes from the docs pass of Phase 6 for the next tasks:**
   - **A new browser test file** goes into one of the three `specs` patterns of `e2e-smoke` in `ci.yml`; `lint` fails until it does.
   - **Demo pictures of a phase:** `demoShot(page, DEMO_PHASE, 'name')` in the test that already opens the screen; CI uploads them on
     pull requests. `photo()` in `e2e/import-helpers.ts` draws a menu when it is given `lines`.
   - **The first real drafts** (the paid run, the owner's demo) are read in full before Phase 7 uses the same models: prices nobody
     flagged first, then allergens nobody suggested, then the wording of translations.

0. **Notes from the security review of Phase 6 (`docs/SECURITY_REVIEW_P6.md`) for the next tasks:**
   - ~~**Docs pass:**~~ (done) list the review in the PR's checklist and in `ACCEPTANCE_P6.md`. The specs the fixes touch are already corrected
     (SECURITY T11, §2 and §3; API §1 and the draft route; ADR-015, ADR-076 to ADR-079). Its L1 (values in the queue) is on
     `master` until the PR merges: say so in the PR.
   - ~~**One point was put to the owner in this session's report**~~: answered 2026-12-29 ("Yes to both"): each restaurant's account may
     use at most $5 of the $20 a month for AI. Built the same day (ADR-075, its last section).
   - **A new step that goes over a whole menu** (Phase 7's chat, Phase 8's insights) is written so that its time grows with the
     menu and not with its square, with a timed test: the worker also passes on every restaurant's live events.
   - **A route whose answer is large** uses `@Idempotent({ readAgain: true })` (ADR-015), so that Valkey keeps no copy of it.

0. **Notes from P6-T04.b (translating from the menu page, ADR-079) for the next tasks:**
   - **Security review:** `translate/accept` takes words from the request only to compare them; nothing of them is written. The
     glossary's words and notes go to the model as the owner typed them: look at them as at any other text that could try to
     instruct it. `clearConfirmations: true` is refused to nobody who may edit the menu; the question is the console's.
   - ~~**Docs pass, demo steps:**~~ (done, `OWNER_CHECKLIST.md` §8, P6) the menu page's **Translations** section: **Translate missing**, **Looks right**, **Edit**, then
     **Your own words**. After an import only gaps the import left are missing, so type a dish in one language first.
   - **A drawer that stays open while its dish changes on the server** follows it now (`useRebasedForm`), for dishes,
     categories and groups. A new drawer that edits something AI or a second person can change should use it too.
   - **Anything new that AI runs for the console** can use `followRun`.
   - ~~**Before the Phase 6 PR, split the console's browser tests:**~~ (done) they took 24 of their 30 minutes, and a pull request takes
     demo pictures in the same job on top. Give them a third part in `ci.yml` (`specs`) first (§10).

0. **Notes from P6-T03.c (adding the dishes, ADR-078) for the next tasks:**
   - ~~**P6-T04.b:**~~ (done) imported dishes, categories and groups carry `translationMeta` on the menu now, so a menu with machine
     translations is one import away in a browser test: `e2e/console.import-apply.spec.ts` goes from a photo to the menu.
     Hummus' description there is a machine translation in Arabic. The group **Extras** has names in three languages and no
     mark: people wrote them.
   - **Many audit entries at once:** `AuditService.recordAll`, one statement for all of them.
   - **Security review:** `apply` trusts nothing of the request but a version and a number; what is written comes from the
     draft in the database. Look at who can call `show` and at the reasons of suggestions, which now stand in
     `menu_item_allergens` after the draft is deleted (the printed words, or AI's).
   - ~~**Docs pass, demo steps:**~~ (done) after **Apply** come **Show the imported dishes**, **Check allergens**, and **Go to the menu to
     publish**. A new restaurant's settings page has **Import a menu** at the top.

0. **Notes from P6-T03.b (checking the draft, ADR-078) for the next tasks:**
   - ~~**P6-T03.c**~~ (the button, allergens, a category without a name): done.
   - ~~**P6-T04.b:** the mark on the menu~~: done; `MachineMark` is in `components/translation/` now.
   - **Other pages for a browser test:** a CSV file with `stand-in: handwritten` or `stand-in: pounds` in it (prices like
     "895" without a currency). Dishes of the same menu on two pages become one, so do not mix those with a photo of the
     ordinary page unless that is meant. Helpers: `e2e/import-helpers.ts`.
   - **Do not run the API's and the worker's integration tests at the same time** in one container: they share the queue, and
     the worker's takes the API's jobs (`authz.int.test.ts` fails on allergen suggestions then).

0. **Notes from P6-T03.a (upload and progress, ADR-076) for the next tasks:**
   - ~~**P6-T03.b**~~ (where it starts, what shows while a page is read again): done, ADR-078.
   - **A page that fails in a browser test:** a CSV file with `stand-in: unreadable` in it (`STAND_IN_UNREADABLE`). A photo
     cannot fail there.
   - **The picture of a page** comes through its signed link: see `keptPicture` in
     `e2e/console.import.spec.ts`. The console has no `img-src` rule yet (P10-T01), so it needs no change to show it.
   - ~~**P6-T03.c:** the same way in after "Create your restaurant"~~: done, `FirstMenu` on the settings page.
   - **Security review:** PDF.js opens a file the owner chose, in their browser; its scripts never run. Look at its
     advisories then, and at every update (Renovate proposes them).

0. **Notes from P6-T05 (allergen suggestions, ADR-080) for the next tasks:**
   - ~~**P6-T03.a:**~~ (done) the stage can also be `suggesting`, after `translating`. CI's `e2e-smoke` now runs its worker with
     `AI_PROVIDER=mock`, so a browser test can import a page; `e2e-group` does not. Start yours the same way (§6).
   - **P6-T03.b:** a draft dish has `suggestions`: a list, or null when AI did not look at it; `suggestions.missing` and
     `.failure` of the draft say how many and why, with words in `suggestionFailure.*`. Show them together with the printed
     `allergens` as "to check after the import"; nothing of either is a status, and accepting a dish accepts no allergen.
   - ~~**P6-T03.c, Apply:**~~ (done) write both to `suggested_*` of the new dish: a printed one with source `import_text`, AI's with
     `ai`; where both name an allergen, the stricter status wins, and the printed one when they are equal. Every row stays
     `unknown`, not chosen, not confirmed. The API's role writes them: the worker's cannot add rows. A row's suggestion can
     only be `contains` or `may_contain` (a check).
   - **The console's pieces** to use again: `SuggestionChip`, `SuggestionList`, `useSuggestions` (starts a run and follows
     it) in `components/allergens/`. A translation is followed the same way (`followRun`).
   - **A new job that writes allergens** gets nothing by itself: the worker's rights on `menu_item_allergens` are four
     columns' worth, and the privilege test in `rls.int.test.ts` fails when they grow.

0. **Notes from P6-T04.a (translation, ADR-079) for the next tasks:**
   - ~~**P6-T05**~~ (done, ADR-080)**, in the import:** `import.finalize` now has steps: merge and keep the draft, ask a model with no transaction
     open, write under the lock when version and stage are still the same. Suggestions fit in as one more step, or beside
     the translation, with the same rule: the draft opens whatever happens. A new stage goes in `IMPORT_STAGES`.
   - ~~**P6-T05**~~**, on demand:** copy the shape of `POST …/translate`: the queue's `deduplication` for one job at a time, the job's
     own result read by `GET`, nothing in a new table. `Asker` (`packages/ai/src/client/ask.ts`) asks and keeps the bill;
     `assertAiOn` (`apps/api/src/ai/ai-switch.ts`) is the switch; `allergens.suggest` is the one feature the stand-in does
     not answer yet (`packages/ai/src/client/configured.ts`; `budgeted-transport.test.ts` uses that, change it there).
   - **P6-T03.b:** `translation.missing` and `.failure` say what to show above the draft; words for each failure are in the
     console's messages (`translationFailure.*`, en and ar). `translationMeta` on a dish or category marks a language as the
     machine's. The button is `POST …/draft/translate`; the import is `processing` with stage `translating` until
     `import.ready` arrives.
   - ~~**P6-T03.c, Apply:**~~ (done) copy `translationMeta` to the menu: `name`, `description`, `variants` (the labels of the prices) and
     `ingredients` to the dish, `options` to its group.
   - ~~**P6-T04.b:**~~ (done) count the confirmed dishes first (`confirmedDishes` of a run without `clearConfirmations`) and say the
     number before sending `true`. "Looks right" (clearing a mark without an edit) needs a route. When the original changes
     after a translation, offer to translate again: today the old translation stays, marked.

0. **Notes from P6-T02.c (merge and draft, ADR-078) for the next tasks:**
   - ~~**P6-T04.a**~~ (where it goes, what to fill): done, ADR-079.
   - ~~**P6-T05:**~~ (now P6-T03.c) `allergens` of a draft dish are printed mentions with their words: source `import_text`.
   - **P6-T03.a:** listen for `import.ready`; `failure` can now be `no_dishes` or `internal`, with words in both languages.
   - **P6-T03.b:** `GET` and `PATCH …/draft` hold everything the review shows. `draftDishIssues` says what a dish lacks, and
     the console can call it. Send `checked: true` only from a tap beside the flags. After `409 DRAFT_OUT_OF_DATE` read the
     draft again. While a page is read again the draft shows and cannot be changed. `questions` replace the page flags
     `currency_unknown` and `maybe_thousands`.
   - ~~**P6-T03.c, Apply:**~~ (done) call `settleDraft` with the restaurant as it is then, and look again whether a name came onto the
     menu meanwhile. One price is the dish's own price: decide what becomes of its label ("kg"). `spicy` becomes a spice
     level. `claims` are for the owner's note, never a status.

0. **Notes from P6-T06 (accuracy tests, ADR-081) for the next tasks:**
   - **Run `pnpm eval:import` after any change to prices, flags or prompts.** It is free, takes seconds, and shows a rule
     that starts to flag right dishes. Today only handwriting and "450" for 450,000 pounds are flagged on a perfect
     copy: 18 of 242 clean dishes.
   - ~~**P6-T02.c**~~: every sample goes through the merge in `packages/ai/src/evals/merge.test.ts`.
   - **P6-T03.a:** when the browser turns PDFs into pictures, draw one real PDF through it and compare it with
     `pdf-cafe`.
   - **Prices of extras have no second reader** (the check prompt leaves them out), so a wrong one is flagged only when
     it is dearer than its dish. The paid run counts them. If it finds any, ask the second reader for extras too.
   - **What to look at first in the paid run:** that the service takes the format of `menuPageAnswer` (the first page
     goes alone and stops the run otherwise); whether Arabic digits come back as printed; the dishes flagged
     `seen_once` (limit `SAME_NAME` in `compare-readings.ts`); the crossed-out prices of `handwritten-notebook`.

0. **Notes from P6-T02.b (reading a page, ADR-077) for the next tasks:**
   - ~~**P6-T02.c**~~ (where it starts, what it gets, reading a page again): done, ADR-078.
   - ~~**P6-T05:**~~ (now P6-T03.c) a dish's `allergens` are printed statements: source `import_text`. `claims` go to nobody's status.
   - **P6-T03.a and .b:** the words for every flag and failure are in the console's messages (`imports.*`, en and
     ar); a test fails when a flag has none. `useStaffSocket`'s connection hears `import.progress` and
     `import.failed` for owners and managers. With `AI_PROVIDER=mock` every page reads as the same small menu of 8
     dishes, one with two different readings (`packages/ai/src/import/stand-in.ts`).
   - **Phase 7:** `packages/ai/src/safety/lexicon.ts` has the allergen words without Arabizi.

0. **Notes from P6-T02.a (import files and jobs, ADR-076) for the next tasks:**
   - ~~**P6-T02.b, the job**~~ (done): `import.extract` jobs `{ organizationId, importId, pageId }` are queued already, with ID
     `import-page-{pageId}`. They are queued just before the API commits: a job that finds no page must throw, so
     that the queue tries again. Skip a page whose import is not `queued` or `processing` (cancelled, or its files
     deleted). Pages go `queued` → `processing` → `done` or `failed` (a check on the column).
   - **P6-T02.b, the input:** a `menu_page` file is one private JPEG at `assets.storage_key` (`width`, `height`,
     never over 7 MB). A CSV page is `csvParts(decodeCsv(bytes))[page_index]` of its file: use exactly these two
     functions, since the worker counted the pages with them.
   - **P6-T02.b and .c:** move `import_jobs.delete_files_at` on (30 days, `IMPORT_KEEP_DAYS`) whenever the import is
     touched. `markFilesDeleted` clears `result`, `error`, `draft` and `warnings`: a new column that holds anything
     read from the menu must be cleared there too, and in `menu-files.int.test.ts`.
   - **P6-T02.b:** `AI_DISABLED` at the start covers only the switches. `no_key` and `limit_reached` are found by the
     job, which must end the import with the reason.
   - `409 IMPORT_IN_PROGRESS` names the open import (`importId`).
   - **P6-T03.a:** upload with kind `menu_page` (`fileRejection('menu_page', …)` checks before sending); a file that
     failed as `too_small` has its words already (`tooSmall`, en and ar). There is no list of imports: add
     `GET …/imports` if the page needs to find the open one by itself.
   - **P6-T03.b:** the page's picture comes from `…/pages/{pageId}/link`; ask again when it has expired. The
     console's `img-src` must allow the storage address (`S3_ENDPOINT`'s public name).
   - **A field named `status` in an error is overwritten** by the HTTP status: that is why the errors say
     `fileStatus` and `importStatus`. The older `ASSET_NOT_READY` of dish photos has this fault (§10).

0. **Notes from P6-T01.b (costs and switches, ADR-075) for the next tasks:**
   - **`LLM_CLIENT` is always a client** now, never null. A request needs `organizationId`. When AI may not be
     used, a call throws `AiDisabledError` (`code` `AI_DISABLED`, `reason`, `temporary`); an `LlmError` means
     that a call was tried.
   - **The screens:** the API cannot see the worker's reasons. An import is refused at the start when
     `AI_ENABLED=false` or the organisation's flag is off (P6-T02.a); the API does not look at the key, which only
     the worker needs. `ai_spend` is closed to its role: grant `SELECT` in the task that
     shows "limit reached", or let the job say so.
   - **P6-T02.b:** on `AiDisabledError` stop the import and say why; it is not a page that "could not be read".
     Only `spend_unknown` is worth another try by the queue. `costMicros(model, usage)` gives a page's cost for
     `import_job_pages.usage`. The stand-in's answers for `AI_PROVIDER=mock` go in `STAND_IN_ANSWERS`
     (`packages/ai/src/client/configured.ts`): it is empty, so every call fails there until then.
   - **The paid accuracy run** is outside this limit, with a limit of its own (`EVAL_BUDGET_USD`). Compare its cost with
     the bill in the Anthropic Console.
   - **A new or renamed model** needs its prices in `packages/ai/src/cost/prices.ts` first, or AI answers
     `no_price`.

0. **Notes from P6-T01.a (the AI client, ADR-075) for the next tasks:**
   - **How a job asks:** inject `LLM_CLIENT` (`apps/worker/src/ai/ai.module.ts`), then
     `llm.createStructured({ ...aiRoute(env, 'import.read'), organizationId, system, content }, zodSchema)`. A new kind of
     job is a new entry in `AI_FEATURES` and `aiRoute()`.
   - **An answer's schema:** no records, no optional fields (use `.nullable()`), nothing that contains
     itself; `answerSchema()` throws otherwise, in tests too. Put lengths, ranges and counts in the zod
     schema: they are checked when the answer arrives, not by the provider.
   - **In a test:** `new StructuredLlmClient(new MockTransport({ 'import.read': () => ({ data }) }))`,
     passed as `llm` to `WorkerModule.register`; `{ fail: 'refusal' }` and the like for the bad days.
     `transport.calls` has every attempt.
   - ~~**P6-T01.b, the money guard**~~: done in P6-T01.b.
   - **P6-T02.b:** log an `LlmError`'s `failure`, `reason` and `requestId`, never the answer. `temporary`
     says whether to let the queue try again; every other failure marks the page "could not be read".
   - **A new browser test** is named `e2e/console.*` or `e2e/diner.*`; CI refuses a spec file that is in
     neither half of `e2e-smoke`.

0. **Notes from the Phase 5 docs pass for the Phase 6 plan:**
   - ~~**Split `e2e-smoke` first** (§10): it takes about 20 to 22 of its 30 minutes~~: done in P6-T01.a.
   - **Left out of Phase 5 on purpose, for a later manager's tool:** opening a closed table again with an
     adjustment (GROUP_ORDERING E10) and putting two tables' sessions together (E14).
   - **French:** both `fr.json` catalogues are empty; no phase has a task for the words yet.

0. **Notes from the security review of Phase 5 (`docs/SECURITY_REVIEW_P5.md`) for the next tasks:**
   - **No High finding.** M1 (a failed database statement wrote its values into the logs and Sentry) is
     older than Phase 5 and is on `master` until the phase's PR merges: say so in the PR.
   - ~~**Docs pass:** list the review in the PR's checklist and in `ACCEPTANCE_P5.md`~~: done; L6 to L8 are open in §10.
     The specs the fixes touch are already corrected (SECURITY, API §8, DATA_MODEL, ADR-070, ADR-072 to
     ADR-074).
   - **A new column of `payments` or `discounts` the API must change** needs its own `GRANT UPDATE (…)`:
     since `0025` the API may set only what voids one.
   - **A person's own words in a PDF** go through `pdfText()` (`apps/api/src/common/pdf-fonts.ts`).
   - ~~**P9 or P10:** L7 (failed jobs' errors in the queue)~~: closed 2026-12-29; **P10:** L6 with the join limits, and
     L8 (how long names are kept) with the privacy notice and the retention job.

0. **Notes from P5-T06 (the bill in the group suite, ADR-068) for the next tasks:**
   - **Where things are:** scenario 6 is `e2e/console.group-bill.spec.ts` (`@group`, CI's `e2e-group`
     job, a restaurant of its own); scenario 9 is in `e2e/console.group.spec.ts` (`@group @smoke`).
     What both files use is in `e2e/group-helpers.ts`: `phone`, `addDish`, `shareWith`, `newMember`,
     `openTableDetail`, `closeTable`, `demoShot(page, phase, name)`.
   - **Security review:** the live connection refuses a phone that is no longer at the table before it
     can read anything; `connectionEnded()` in `apps/diner/src/lib/table-session.ts` ends the phone's
     view on those three codes only. The refusal itself did not change.
   - Phase 5's pictures (12 screens, en and ar) are the `demo-screens-bill` file of the PR's CI run,
     beside `demo-screens` (earlier phases).
   - **New browser tests:** `expectAccessible()` now waits for the page's title. A test that closes a
     table right after a payment allows a `410` on the staff page.

0. **Notes from P5-T05.b (the daily report's screen, ADR-074) for the next tasks:**
   - **Where things are:** `apps/console/src/lib/daily-report.ts` (`reportDay`, `neighbourDays`,
     `reportHref`, `reportCsvUrl`, `salesRows`, `usedDrawers`, `voidedRows`), `reports.server.ts`,
     `components/reports/` (`report-day-bar.tsx`, `daily-report-figures.tsx`), the page
     `app/(owner)/r/[rid]/reports/`; messages under `reports`.
   - ~~**P5-T06:** the report's picture for the owner~~: done in P5-T06. Every figure of the page has a
     `data-figure` or `data-row`.
   - **Security review:** the page adds no route to the API; the console asks as the signed-in
     person, and the file is a plain link to the API.

0. **Notes from P5-T05.a (the daily report, ADR-074) for the next tasks:**
   - **Where things are:** `packages/shared/src/billing/daily-report.ts` (`dailyReport`,
     `paymentChoiceOf`, `cashKept`; exported from `@radd/shared`, not from `@radd/shared/billing`),
     `packages/shared/src/ordering/report.ts` (`dailyReportSchema`, `businessDayOf`,
     `businessDayRange`, `localDateTime`), `packages/db/src/report-queries.ts`; API
     `apps/api/src/billing/reports.controller.ts`, `reports.service.ts`, `report-csv.ts`.
   - ~~**P5-T05.b (the screen)**~~: done in P5-T05.b.
   - **A test that reads the report** needs a restaurant of its own: every table closed today is in it.

0. **Notes from P5-T04.b (the receipt page, ADR-073) for the next tasks:**
   - **Where things are:** `apps/diner/src/lib/receipt.ts` (`receiptView`, `whatsAppShareUrl`),
     `receipt-data.server.ts`, `my-receipt.ts`, `components/receipt-link.tsx`,
     `app/receipt/[token]/`; messages under `receipt` and `table.receipt`. Console
     `components/table-detail/print-bill.tsx`, `billPrintUrl` in `lib/table-bill.ts`, relay
     `app/v1/restaurants/[rid]/sessions/[sid]/receipt.pdf`.
   - ~~**If the owner wants an "Other charges" line**~~: not needed. The VAT line is on receipts (the
     owner, 2026-12-24): `receiptSums()` and `receiptPrint()` (`apps/api/src/billing/receipt-pdf.ts`).
   - **P5-T05.b:** the report's CSV can go the way of **Print bill**: a plain link to the API. Reports
     are in the owner shell, so no tablet relay is needed.
   - ~~**P5-T06:** the receipt's picture for the owner~~: done in P5-T06.

0. **Notes from P5-T04.a (closing and receipts, ADR-073) for the next tasks:**
   - **Where things are:** `packages/shared/src/ordering/receipt.ts` (`billDocumentSchema`,
     `receiptOf`, `receiptSchema`, `receiptsExpired`), `closeSessionBodySchema` in `lifecycle.ts`,
     `receiptUrl()` in `tables.ts`; `packages/db/src/receipt-queries.ts`; API
     `apps/api/src/billing/receipts.service.ts`, `receipt-token.ts` (`ReceiptLinks`),
     `receipt-pdf.ts`, `public-receipts.controller.ts`, `close` in
     `floor/table-detail.service.ts`; console `components/table-detail/close-dialog.tsx`,
     `readClose` in `lib/bill-changes.ts`.
   - ~~**P5-T04.b:** the page, the phone's link and Print bill~~: done in P5-T04.b.
   - ~~**P5-T05.a (the report):** closed tables are the rows of `bill_snapshots`~~: done in P5-T05.a.
   - **Tests that close a table** now pay first or send `{ force: true, reason }`; the route needs a
     JSON body, `{}` at least.

0. **Notes from P5-T03.c (discounts, voids and the split, ADR-072) for the next tasks:**
   - ~~**Waiting for the owner:** may owners and managers open the live floor?~~ Yes (the owner,
     2026-12-24). It is at `/r/{rid}/floor`.
   - **Where things are:** `apps/console/src/lib/bill-changes.ts` (`billPowers`, `readDiscount`,
     `readSplit`), `components/table-detail/bill-change-dialogs.tsx`, `use-bill-save.ts` (send a
     change, say it is done or why not), `use-discount-words.ts`, the hooks built on
     `useBillChange` in `use-table-api.ts`; messages under `floor.discount`, `floor.voidPayment`
     and `floor.split`. The floor's own links: `floorLinks()` in `lib/navigation.ts`.
   - ~~**P5-T04.a and .b:** a force close is a manager's too: add it to `BillPowers`, and a reason
     field on **Close table**~~: done in P5-T04.a.
   - **P5-T05.b:** Reports go in the owner shell; the restaurant's floor is there now.
   - **Browser tests:** `e2e/phone-helpers.ts` holds the phone that joins a table (`phone`,
     `joinTable`, `sessionOf`).

0. **Notes from P5-T03.b (the staff bill screen, ADR-072) for the next tasks:**
   - **Where things are:** `apps/console/src/lib/table-bill.ts` (the cards, `draftForPerson`,
     `draftFromNote`, `draftForAll`, `readPayment`, `keepAsTip`),
     `components/table-detail/bill-panel.tsx`, `record-payment-dialog.tsx`, `use-bill-money.ts`,
     `useTableBill` and `useRecordPayment` in `use-table-api.ts`; messages under `floor.bill` and
     `floor.pay`.
   - ~~**P5-T03.c, first:** a way onto the floor for owners and managers, and the role on the bill
     panel~~: done in P5-T03.c.
   - ~~**P5-T03.c:** buttons to ask for the bill and open the table again, and the split's editor~~:
     done in P5-T03.c.
   - ~~**P5-T04.a (closing):** **Close table** does not look at what is due yet~~: done in P5-T04.a.
   - ~~**P5-T04.b:** **Print bill** goes on the panel's top row~~: done in P5-T04.b.
   - ~~**P5-T06:** scenario 6~~: done in P5-T06.

0. **Notes from P5-T03.a (payments, voids and discounts, ADR-072) for the next tasks:**
   - **Where things are:** `apps/api/src/billing/payments.service.ts` and
     `staff-payments.controller.ts`; requests, `staffPaymentSchema`, `staffDiscountSchema` and
     `owesAgain` in `packages/shared/src/ordering/bill.ts`; `cashDifference` in
     `packages/shared/src/billing/change.ts`; queries `packages/db/src/payment-queries.ts`.
   - ~~**P5-T03.b:** recording a payment, the console's relay, the floor's events~~: done in
     P5-T03.b.
   - ~~**P5-T03.c:** show the discounts in force before a manager adds another~~: done in P5-T03.c.
   - ~~**P5-T04.a (closing):** `session.close` still closes a table with money owed~~: done in P5-T04.a.
   - ~~**P5-T05.a (the report):** count cash from `tendered` less `change_given` by currency~~: done in
     P5-T05.a.

0. **Notes from P5-T02.b (the phone's Bill tab, ADR-070) for the next tasks:**
   - **Where things are:** `apps/diner/src/lib/table-bill.ts` (`billCalls`, `TableBillStore`,
     `billCards`, `billMoney`), `lib/use-table-bill.ts`, `components/bill-tab.tsx`,
     `components/pay-for-sheet.tsx`, `components/confirming.tsx` (the ask-in-place step, also used by
     leave and remove); `runningTotals` and `billAsked` in `lib/table-sheet.ts`. Messages under
     `table.bill`.
   - ~~**P5-T03.a (payments):** a real payment in `e2e/diner.bill.spec.ts`, and a sure "New items
     added since your payment" (E9)~~: both done in P5-T03.a.
   - ~~**P5-T03.b (the staff bill screen):** "I'll pay for…" appears on staff's screen~~: checked in
     `e2e/console.bill.spec.ts`.
   - ~~**P5-T04.b (receipts):** **View receipt** on my card and on `ThankYouView`~~: done in P5-T04.b.
   - **P5-T06:** the reference pictures `table-bill`, `table-mine` and `table-table` show the sheet
     with its Bill tab; a change to the sheet makes them again (§6, "Visual references").

0. **Notes from P5-T02.a (asking for the bill and reading it, ADR-070, ADR-071) for the next
   tasks:**
   - **P5-T02.b (the phone):** `GET …/bill` answers `tableBillSchema`; every write answers the same,
     so put it straight in the cache. The state's `billSummary` and `bill.updated` give the total
     without a read; an open Bill tab reads again on `bill.updated` and when someone joins, leaves
     or is renamed. Lines hold `itemId`, never a name: names come from the state's `items`. There is
     no `?mode=`: preview another split with `computeBill()`, as `split` and `money` give its input.
   - **What the phone's words must say:** asking for the bill stops new dishes for the whole table
     until staff reopen it; where each phone orders on its own, for the asker's phone alone (the
     owner, 2026-12-24). `409 NOTHING_TO_BILL` before
     anything is sent, `409 SPLIT_LOCKED` once somebody paid, `429` after two asks in a minute.
     `409 SESSION_NOT_OPEN` on an add or a send now happens in ordinary use: say the bill was asked
     for, and hide the add buttons while `session.status` is `bill_requested`.
   - **Where each phone orders on its own** `totals` is null, `people` is `[me]` and `notes` is
     empty: show that one card, no split switch and no "I'll pay for…".
   - **The waiter call "Request the bill"** still only tells staff; the Bill tab's button is the real
     one. P5-T02.b decides which the call sheet shows (suggestion: the same button).
   - ~~**P5-T03.a (payments):** its events in `changesBill`, and a leaver in an equal split~~: done
     in P5-T03.a.
   - ~~**P5-T03.b (the staff bill screen):** the console's relay and the floor's sound~~: done in
     P5-T03.b.
   - ~~**P5-T04.a (closing):** "every balance is 0" goes in there~~: done in P5-T04.a.

0. **Notes from P5-T01.b (splits, payments and change, ADR-069) for the next tasks:**
   - **P5-T02.a** passes the session's `split_mode`, `split_include_everyone` (`includeEveryone`)
     and `custom_split` (`customAmounts`, participant ID to minor units), and every payment with
     `payer_participant_id` as `payerId` and `voided` from `voided_at`. Refuse a custom split with
     `422 CUSTOM_SPLIT_TOTAL` when `computeBill()` with those amounts answers a `customLeftMinor`
     other than 0. The answer's `splitMode` is the one in force: `by_person` while a stored custom
     split no longer adds up. A split changes only while no payment that counts exists (ADR-070).
   - **Amounts to show:** `totalMinor` is what a person is asked for, `ownTotalMinor` what they
     had. In an equal or custom split show the breakdown against `ownTotalMinor`. `dueMinor` is
     what is left, `overpaidMinor` what staff owe back; never work out either on a screen. Someone
     who had nothing is `paid` with a total of 0: P5-T02.b shows no chip for them.
   - **"Covered by"** names everyone in `coveredByIds` (usually one person).
   - **P5-T03.a:** `suggestChange()` decides whether cash covers a payment (`enough`): "tendered
     minus change equals amount plus tip" has to allow what LBP rounding takes off, or paying the
     pounds the bill shows would be refused. Pass the amount plus the tip as `dueMinor`. For two
     people, show the pounds of their dues added up, not the two cards' pounds added up: they can
     differ by a step.
   - **P5-T03.b and .c:** `options` are suggestions, the best first (`[]` when there is no change
     to give); staff enter what they really hand over. The custom split editor runs `computeBill()`
     with the amounts being typed and shows `customLeftMinor` as "left to assign".
   - ~~**P5-T04.a:** close needs the bill's `dueMinor` at 0; settle what a table with an
     `overpaidMinor` above 0 does~~: done in P5-T04.a (staff are told whom to give it back to first).

0. **Notes from P5-T01.a (the billing engine, ADR-069) for the next tasks:**
   - **P5-T02.a** passes every line, person and discount of the session as the database has them
     (removed discounts left out) and never filters lines first; `secondary` is `null` when the
     restaurant hides the other currency. The engine throws a `RangeError` on data no valid
     session holds: let it be a `500` with an alert, never catch it and show a guess.
     A private table's phone gets its own entry of `people` and nothing else: the bill's own
     figures (`lines`, totals) are the whole table's.
   - **Screens** show the engine's amounts as they are. A card adds up as `itemsMinor` −
     `discountMinor` = `subtotalMinor`, + `serviceMinor` (+ `taxMinor` when `taxInclusive` is
     false) = `totalMinor`. `shareFraction(weight, totalWeight)` gives a part's "⅓". On the phone
     import from `@radd/shared/billing`, only in code that loads at a table (ADR-057, ADR-061).

0. **Notes from the Phase 4 docs pass (2026-12-19) for the next tasks:**
   - **Not met in Phase 4** (`docs/ACCEPTANCE_P4.md`): ~~staff cannot let a waiting person in~~
     (added the same day: **Let {name} in** in the table's detail, ADR-059 staff section); the offline banner does not say that ordering comes back on
     reconnecting (UX §6.8): a table page could add "Ordering will be back when you reconnect."
     (en, ar, fr) the next time a diner task touches it, but not on `/r/{slug}`, where nobody
     orders; the `org:{oid}:imports` room comes with Phase 6.
   - **Demo pictures** for Phase 4 come from `e2e/console.group.spec.ts` scenario 1 (`demoShot`,
     to `demo-screens/phase-04/<project>/`, outside `test-results/`, which the next Playwright
     run in the same job empties); CI uploads them with the `demo-screens` artifact on pull
     requests. A picture that fails is noted on the test, never a failure.
   - **Phase 5 starts from** the notes "P5 (bill)" under P4-T12 below, ADR-067's "check
     `groupOrdering` before offering an even split", TESTING §4 scenarios 6 and 9 (with
     `@group`), the rate locked at the bill (ADR-059), the money of a shared part (ADR-062,
     P4-T06), `receiptUrls` on `session.closed`, and "every balance is 0" plus the manager's
     force close on **Close table** (ADR-065).

0. **Notes from the security review of Phase 4 (`docs/SECURITY_REVIEW_P4.md`) for the next
   tasks:**
   - **No High or Medium finding.** L1 fixed: a body or query holding U+0000 is refused with
     `400 VALIDATION_FAILED` by a Fastify hook (`apps/api/src/common/null-characters.ts`), before
     any route; it used to reach PostgreSQL and answer `500`. API.md's error section can say so in
     the docs pass (SECURITY.md already does).
   - **Docs pass:** list the review in the PR's checklist; L2 to L4 are open in §10. L3 (a private
     table's initials on the table route) is a small change if the owner wants it before the PR.
   - **P10:** L2 (anyone holding a table's code can fill its places and ring its calls; today's
     remedy is printing a new code) goes with the load test and the WAF.
   - **P9:** L4 (evict a removed or signed-out staff member's live screens at once).

0. **Notes from P4-T14 (the group ordering suite, ADR-068) for the next tasks:**
   - **Where things are:** `e2e/console.group.spec.ts` (tablet-console and tablet-console-ar)
     holds scenarios 1, 2, 3, 5, 7 and 8 of TESTING §4; 4 is `diner.table.spec.ts`'s
     "sending: …" and 10 is `console.floor-table.spec.ts`. Every one is tagged `@group`; 1, 2,
     3 and 8 (and 4 and 10) are `@smoke`. CI's new **`e2e-group`** job runs the rest
     (`playwright test --grep @group --grep-invert @smoke --project tablet-console --project
     tablet-console-ar`): scenario 5 waits the real 120 s join timeout, 7 takes a phone offline.
   - **Staff in a test are members, not the owner:** the console sends an owner from `/floor` and
     `/kitchen` to `/r/…`. The suite's owner invites a waiter (`staff`) and a cook (`kitchen`),
     who sign up from the invitation's mail (`newMember`); the test's page gets the waiter's
     cookies and the kitchen is a browser of the cook's. A browser opened with
     `browser.newContext()` inside a test takes the project's `use` settings, including the
     Arabic project's language cookie, so read its pages with `text()` in the project's language.
   - **Security review:** the suite's scenario 8 already shows a replayed `Idempotency-Key` on a
     phone's add and send (`idempotent-replayed: true`, the same body, one line, one order).
   - ~~**Phase 5:**~~ (done in P5-T06) scenarios 6 (the bill) and 9 (a closed session's old tab: `410` and the
     thank-you screen) join the suite with `@group` when the bill exists.

0. **Notes from P4-T13 (staff-entry mode, ADR-065) for the next tasks:**
   - **Where things are:** the phone's switch is `staffTakesOrders(state)` in
     `apps/diner/src/lib/table-sheet.ts` (the session's `orderingMode` is `staff_entry`); it hides
     **I'm ready**, the ready count and the ready chips in `components/table-bar.tsx`, and changes
     the words in `my-drafts.tsx` (`table.order.emptyStaff`, `staffAdded`) and the join pill
     (`table.joinToFollow`). The send buttons and the dish sheet's add were already hidden
     (`phonesSend`, `dishCta`). API: `SessionsService.updateMe` refuses `isReady: true` there
     (`409 ORDERING_DISABLED`). Console: the tile's chip `tile-staff-entry` and the detail's line
     `detail-staff-entry` (`floor.tables.staffEntry`, `floor.detail.staffEntry`).
   - **The mode is the session's**, never the restaurant's current one (`ordering_mode_snapshot`);
     the one exception stays: a restaurant switched to `browse_only` takes no more lines from an
     open table (`lineContext`). Test: `table-detail.int.test.ts` "keeps the mode a session opened
     in…".
   - **P4-T14 (group E2E):** `e2e/console.staff-entry.spec.ts` (`@smoke`, en and ar) builds its
     own restaurant in a new organisation (a new owner through the API, a waiter invited by mail
     who signs up in the test's browser and lands on `/floor`). **Do not add a restaurant to the
     seeded organisation** in a browser test: `console.roles.spec.ts` checks that Beit Tayta's
     staff see no restaurant switcher, and a second restaurant breaks it while tests run in
     parallel. Do not change the seeded restaurant's mode either: other tests join it at the same
     time.
   - **Not built:** a staff "hold" (a staff draft before the kitchen) and staff sending a table's
     ready drafts; neither is in the plan's acceptance. Both would be new staff routes.

0. **Notes from P4-T12 (the session's life, ADR-065) for the next tasks:**
   - **Where things are:** rules `packages/shared/src/ordering/lifecycle.ts`
     (`ORDERED_LINE_STATUSES`, `hasOrderedLines`, `nextHost`, `hostCanRemove`, `staffCanRemove`,
     `SESSION_IDLE_MINUTES`, the feedback and close DTOs); queries
     `packages/db/src/session-lifecycle-queries.ts` (`removePersonDrafts`,
     `dropPersonFromDraftShares`, `endTableSession`, `cancelOpenSessionCalls`,
     `recordSessionFeedback`, `listIdleSessions`, `abandonIdleSession`); migration `0021`
     (`worker_idle_table_sessions`, worker only). API: `SessionsService.leave`, `removeByHost`,
     `feedback` and `exitPerson` (the one clean-up for leaving and removing, used by staff too),
     `TableDetailService.removePerson` and `close`; `PendingEvent` `{ kind: 'closed' }`. Worker:
     `apps/worker/src/sessions/` (`SessionsHousekeeper.run(now)`, the processor, the module;
     `WorkerModule.register(env, { housekeeping: false })` leaves it out for tests without a
     database). Diner: `phaseAfterEnd` and `rateVisit` in `lib/table-join.ts`, the phase `closed`
     and `ThankYouView` in `components/table-ordering.tsx`, `leaveTable` and `removeFromTable` in
     `lib/table-actions.ts`, `LeaveTable` and `RemovePerson` in `components/table-bar.tsx`.
     Console: `CloseDialog`, `RemoveDialog` in `components/table-detail/table-dialogs.tsx`,
     `useCloseTable`, `useRemovePerson`; relay kinds `session` with `close` and `remove-person`.
     Messages under `table.closed`, `table.leave`, `table.remove` (diner) and
     `floor.detail.close`, `floor.detail.remove`, `floor.errors.hasItems|roundsPending`.
   - **Events:** `session.closed { status: 'closed' | 'abandoned', receiptUrls }` to the session,
     staff and kitchen rooms (registered, strict); the floor and the kitchen re-read on it. A
     person leaving or removed is `participant.left` plus `item.removed` for each draft and
     `item.upserted` for each draft whose split changed, and, for a host, `participant.updated`
     (the new host) and `session.updated`, all at one version.
   - **P4-T13 (staff-entry):** nothing in this task depends on the mode. A staff-entry phone
     still has **Leave the table** and the thank-you screen.
   - **P4-T14 (group E2E):** the scenarios with leaving (TESTING §4) can use `leave-table` and
     `remove-person` (diner test IDs) and `close-table`, `remove-person` (console).
   - **P5 (bill):** closing now refuses only while a round waits (`409 ROUNDS_PENDING`); P5 adds
     "every person's balance is 0" (`session.close`) and the manager's force close
     (`session.force_close`, `forceClosed`, `closeReason`). `receiptUrls` is empty until then.
     The rating keeps `{ participantId, rating }` in `table_sessions.feedback`; P8's insights can
     read it.
   - **Browser test:** `e2e/console.floor-table.spec.ts` (`@smoke`) now removes Teta, closes the
     table and rates the visit on Rami's phone. The Table sheet's four reference pictures were
     made again (they now show **Leave the table**).

0. **Notes from P4-T11 (waiter calls, ADR-065) for the next tasks:**
   - **Where things are:** rules `packages/shared/src/ordering/calls.ts` (`DINER_CALL_TYPES`,
     `nextCallStatus`, `guestDisplayName`, the bodies and the floor's call), queries
     `packages/db/src/waiter-call-queries.ts`; the phone's routes
     `apps/api/src/sessions/public-waiter-calls.controller.ts` with `waiter-calls.service.ts`
     (`fromSession`, `fromTable`, the silent "Guest" in `seatSilently`) and `call-limit.ts`;
     staff's in `apps/api/src/floor/waiter-calls.service.ts` (on `FloorController`). Console:
     `components/floor/calls-panel.tsx`, `useAnswerCall`, `isNewCall`; relay kind `call`. Diner:
     `components/call-staff-button.tsx` (header, first JavaScript), `call-staff-sheet.tsx` (loaded
     on the first tap), `allergy-call-button.tsx`, `lib/call-store.ts`, `lib/call-staff.ts`; the
     header's `action` slot (`MenuView`'s `call`). Messages under `calls` (diner) and
     `floor.calls` (console).
   - **Events:** a call is `{ kind: 'call', call }` in `SessionsService.publish`
     (`waiter_call.updated` to the caller's table room and staff). Any new change to a call
     (P4-T12's close) should go through it.
   - **P4-T12 (lifecycle):** a call can now **open a session in `browse_only`** (the only way one
     opens there), with a silent "Guest" in it and nothing ever sent: the idle-90-minutes rule
     must abandon those too. Closing a table should cancel its open calls (`cancelled` exists and
     is refused by staff's buttons as `CALL_CLOSED`) or resolve them; the floor lists calls of
     live sessions only, so a closed table's calls leave the floor either way. A silent guest
     (`isGuestDisplayName`) is never host; host transfer (E2) should skip nobody for that, but
     may prefer a named person. Leave and remove: a guest who only called has no lines.
   - **P4-T13 (staff-entry):** calls work in every mode already; nothing to do there.
   - **P5 (bill):** `request_bill` is only a call today ("the bill only alerts staff", open
     question 3); P5's `POST …/bill-request` may resolve the table's open bill calls.
   - **P7 (assistant):** the `other` kind with a note is there for the assistant's StaffHelp.
   - **Browser test:** the floor's spec has a step where a phone that has not joined calls for
     water (`e2e/console.floor.spec.ts`), en and ar.

0. **Notes from P4-T10 (the kitchen display, ADR-064) for the next tasks:**
   - **Where things are:** API `apps/api/src/kitchen/` (`kitchen.controller.ts`,
     `kitchen.service.ts`, `KitchenModule`), queries `packages/db/src/kitchen-queries.ts`
     (`readKitchenBoard`, `listReadyLines`, `listRoundLinesToMake`, `setLinesStatus`), rules
     `packages/shared/src/ordering/kitchen.ts`. Console: `/kitchen` is
     `apps/console/src/app/(kitchen)/kitchen/page.tsx` (restaurant as the floor picks it,
     `loadKitchenBoard` in `lib/floor.server.ts`), the screen `components/kitchen/`
     (`kitchen-screen.tsx`, `ticket-card.tsx`, `use-kitchen-api.ts`), rules `lib/kitchen.ts`; the
     floor's ready list `components/floor/ready-panel.tsx`. Messages under `kitchen` and
     `floor.ready`.
   - **Events:** a change to a line the kitchen has (or just had) is `{ kind: 'item', item,
     kitchen: true }` in `SessionsService.publish`, which adds the kitchen room. Any new staff
     change to an accepted, preparing or ready line (P4-T12's remove, P4-T13) should set it.
   - **P4-T11 (calls):** the floor's right column now has, top to bottom: orders waiting, **Ready
     to serve**, Calls. The floor rings for a new order and for a ready dish (`isReadyAlert`);
     ring for a call the same way. The tiles show "N dishes ready".
   - **P4-T12 (lifecycle):** the board and the floor's ready list show only live sessions, so
     closing a table takes its dishes off the kitchen. A table never closed keeps its accepted
     dishes on the kitchen display (the seeded Beit Tayta collects them from every browser test
     run locally; CI starts clean). Housekeeping should close or flag them.
   - **P5 (bill):** a dish's status now reaches `served`; billable is still accepted to served.
   - **Browser test:** `e2e/console.kitchen.spec.ts` runs in its own projects, `kitchen-tablet`
     and `kitchen-tablet-ar` (1280 × 800); it gives the seeded kitchen member Hassan the PIN
     `2580` each run (the seed gives him none) and makes a new table `K` + 4 characters.
   - **No 86 switch on the kitchen display** (kitchen members do not hold `menu.availability`),
     so the P4-T09.c warning has nowhere to show there.

0. **Notes from P4-T09.c (the required-choice warning, ADR-052) for the next tasks:**
   - **Where things are:** the rule `unmeetableRequiredChoices` in
     `packages/shared/src/menu/selection.ts`; the draft summary's `draft.requiredChoiceSoldOut`
     (`summarizeDraft` in `packages/db/src/menu-snapshot-queries.ts`; `loadSnapshotDraft` now
     also returns `unavailable: { itemIds, optionIds }`); the console's `dishesLeftWithoutChoice`
     (`apps/console/src/lib/modifier-groups.ts`), shown by `NoChoiceLeft` in the group drawer and
     `RequiredChoiceSoldOut` in the publish dialog.
   - **P4-T10 (kitchen) or any staff screen with a one-tap option switch** (`PATCH
     …/modifier-options/{id}/availability`, which no console screen calls yet): show the same
     warning, from `unmeetableRequiredChoices` over the live menu and the 86 sets that
     `GET …/live/menu` already returns.
   - The publish dialog shows the list only when there is something to publish (Publish is greyed
     out otherwise, ADR-041); the group drawer is where an owner sees it at the moment of the 86.

0. **Notes from P4-T09.b (a table's detail, ADR-064) for the next tasks:**
   - **Where things are:** API `apps/api/src/floor/table-detail.{controller,service}.ts` (in
     `FloorModule`, which now also provides `SessionItemsService` for `check`, `lineValues` and
     `lineContext(…, 'staff')`), queries `packages/db/src/table-detail-queries.ts`
     (`readStaffTableDetail`, `listFreeTables`, `insertStaffLine`, `voidLine`,
     `moveSessionToTable`), rules `packages/shared/src/ordering/table-detail.ts`
     (`staffCanReassign`, `voidPermission`). Console: `/floor/sessions/[sid]?r=` is
     `apps/console/src/app/(staff)/floor/sessions/[sid]/page.tsx` (`loadTableDetail` in
     `lib/floor.server.ts`), the screen `components/table-detail/` (`table-detail-screen.tsx`,
     `add-dish-dialog.tsx`, `line-dialogs.tsx`, `table-dialogs.tsx`, `use-table-api.ts`), rules
     `lib/table-detail.ts`. Messages under `floor.detail` (and new `floor.errors`). Tiles with a
     live session link there (`floor-table-link`).
   - **A staff add is accepted at once** in a round of its own (`submittedByParticipantId` the
     person, `submitted_by_user_id` staff), and goes to the kitchen as `round.submitted` with
     `kitchen: true`. **P4-T10 (kitchen):** these rounds arrive like `diner_direct` ones.
     **P4-T13 (staff-entry):** the add already works at a `staff_entry` table (actor `staff`);
     what is left is hiding the phone's add buttons and, if wanted, a staff "hold" (draft).
   - **Voids:** `voided` lines carry `voidedReason` (new on the line view). The diner's Table sheet
     shows a voided line as "Not accepted" with no reason yet; P5's bill must leave voided lines
     out (they are not `isLive`).
   - **Transfer:** `session.transferred` `{ fromTableId, tableId, tableLabel }` goes to the session
     and staff; the phone's reducer only takes its version. The phone's "Table 5" comes from its
     page, so it shows the old number until it scans the new table (which finds the same session).
     **P4-T12** may want the phone to follow (reload on `session.transferred`).
   - **Tablets:** every new staff route a tablet uses needs its relay route; the detail's eight are
     in `deviceRoutePath` (`staff-menu`, `session` with an action, `line-action`).
   - **Browser test:** `e2e/console.floor-table.spec.ts` creates its own table per run (label
     `T` + 4 characters) in the seeded Beit Tayta, then uses Rita's PIN tablet as the floor's does.
     CI's e2e job runs only tests tagged `@smoke` (`pnpm test:e2e:smoke`): tag a new journey, or
     it never runs.

0. **Notes from P4-T09.a (the live floor and staff decisions, ADR-064) for the next tasks:**
   - **Where things are:** API `apps/api/src/floor/` (`floor.controller.ts`, `floor.service.ts`,
     `floor.module.ts`), queries `packages/db/src/floor-queries.ts` (`readLiveFloor`,
     `decideLines`, `markRoundDecided`, `setPendingLineQuantity`, `removePendingLine`), rules and
     DTOs `packages/shared/src/ordering/floor.ts`. Console: `/floor` is
     `apps/console/src/app/(staff)/floor/page.tsx` (restaurant by `?r=`, else last used, else first;
     `lib/floor.server.ts`), the screen `components/floor/` (`floor-screen.tsx`, `table-tiles.tsx`,
     `round-card.tsx`, `decide-dialog.tsx`, `line-dialogs.tsx`, `use-floor-api.ts`,
     `use-floor-failure.ts`), rules `lib/floor.ts`, the sound `lib/chime.ts`. Messages under `floor`.
   - **A tablet's calls:** a PIN session's floor calls go to the console's own address, which
     relays only the routes listed in `deviceRoutePath` (`lib/device-relay.server.ts`,
     `app/v1/restaurants/[rid]/…`). **Every new staff route a tablet uses needs its relay route
     there too**, or the API ignores the tablet's PIN session. The client is a getter
     (`useFloorClient`), because `window.location` does not exist while the server renders.
   - **P4-T09.b (table detail):** staff add and edit lines for someone need `PATCH
     …/session-items/{id}` to take options and the note too (today only `quantity`, pending lines
     only); the table detail can reuse `readLiveFloor`'s pieces and `SessionsService.publish`
     (`FloorModule` provides its own `SessionsService`). A tile is not a link yet: make it open the
     table's detail. Staff sending a table's ready drafts (`all_ready` for staff) is still not built.
     A tablet's floor shows the organisation's first (or last used) restaurant; the remembered
     device on the tablet (`radd.staffDevice` in `localStorage`) names its restaurant, if a choice
     is needed before more organisations have two restaurants.
   - **P4-T10 (kitchen):** an accepted decision sends `round.decided` to the kitchen room with the
     round and its lines; `diner_direct` rounds still arrive as `round.submitted`. The kitchen note
     is kept on the round (`order_rounds.kitchen_note`) but not yet in `SessionRoundView`.
   - **P4-T11 (calls):** the tiles already count open and acknowledged calls
     (`openCallCount`, state `call` first) and the floor has an empty Calls panel to fill. Ring for
     a call as for a round (`isNewPendingRound` in `lib/floor.ts`).
   - **Browser tests on the floor** use the seeded Beit Tayta: the manager makes the browser a
     tablet through the relay, stores `radd.staffDevice` as the team page would, and Rita switches
     in with PIN `1234` (`e2e/console.floor.spec.ts`; English on table 11, Arabic on table 12).

0. **Notes from P4-T08.c (each phone on its own, ADR-067) for the next tasks:**
   - **Where things are:** the session keeps `group_ordering_snapshot` (`groupOrdering` on the
     session view); `requireGroupOrdering(session)` in `apps/api/src/sessions/sessions.service.ts`
     refuses group actions with `409 GROUP_ORDERING_OFF`; `publish` routes one person's events to
     `realtimeRooms.participant(pid)` at such a table; the phone's switch is `ordersAlone(state)`
     in `apps/diner/src/lib/table-sheet.ts`.
   - **P4-T09.a (staff floor):** the staff room hears every round of every table, private or not.
     Show each round as its own order with the table and the sender: `round.submittedByParticipantId`
     (new on the round view) names the person; look the name up in the session's participants.
     A decision (`round.decided`) at a table with `groupOrdering` false must go to the sender's room
     (`tableRoom(...)` in `publish` does it if the event carries the round), never the session's.
     Staff may still see every person at the table.
   - **Any new session event:** route it through `publish` and give it the person it concerns, so
     a private table never sends one person's lines to the session's room. The test "shows each
     phone only its own person, lines and rounds" in `session-rounds.int.test.ts` checks that no
     event of such a table names the session's room; extend it for new event types.
   - **P4-T12 (leave and remove):** at a private table there is no host, so someone staff removed
     who scans again waits for staff's yes (the join still makes a removed person ask).
   - **P5 (bill):** a private table's bill is by person; check `groupOrdering` before offering an
     even split, and keep each person's bill to their own lines.

0. **Notes from P4-T08.b (rounds, the phone, ADR-063) for the next tasks:**
   - **Where things are:** the buttons and the send confirmation are
     `apps/diner/src/components/send-sheet.tsx` (`SendControls`, mounted under the drafts in
     Mine through `MineLists`' `afterDrafts`, and under "1 of 2 ready" in `TableTab` for the
     host); the rules and the call are `apps/diner/src/lib/send-round.ts` (`sendPlan`,
     `sendRound`, `readRefusal`, `keepsKey`, `withRound`, `withPriceChanges`). Messages are under
     `table.send` in en and ar.
   - **P4-T08.c (each phone on its own):** with group ordering off, hide the host's
     `SendControls` (`mode="all_ready"`) with the rest of the Table tab; "Send my order" stays.
     `phonesSend` is where the phone decides whether it sends at all.
   - **P4-T09.a (staff decisions):** extend `e2e/diner.table.spec.ts` (or the staff test) so a
     line staff refuse with a reason shows "Not accepted" and "Reason: …" on the phone, and the
     phone hears it (`table-notice`): the plan's "a rejected line shows its reason" has no
     browser test yet. The phone's part is done (`refusalReason`, `LineStatus`).
   - **The three-phone fuzz** in `diner.table.spec.ts` does not send yet; add sends (mind the
     10 s limit a person) when it next changes.
   - **`TableOrderInfo`** now carries `restaurantId` (for `send_round`); every page that builds
     it must pass it.

0. **Notes from P4-T08.a (rounds, the API, ADR-063) for the next tasks:**
   - **The route** is `POST /v1/public/sessions/{sid}/rounds` with `{ mode: 'mine' | 'all_ready',
     confirmPriceChanges? }` and an `Idempotency-Key` → `201 { session, round, items }`; pass
     `session.version` to the store's `confirm()`. The rules are pure in
     `packages/shared/src/ordering/rounds.ts` (`roundOwners`, `sentStatus`, `priceDiffers`,
     `ROUND_SEND_INTERVAL_SECONDS`, `sendRoundBodySchema`, `sendRoundResultSchema`); import from a
     small subpath if the phone needs them (180 KB budget). The service is
     `apps/api/src/sessions/rounds.service.ts`, queries `packages/db/src/round-queries.ts`.
   - **P4-T08.b (the phone):** the answers to handle in the send sheet: `409 PRICE_CHANGED`
     (`changes: [{ itemId, participantId, name, fromMinor, toMinor }]`, `sessionVersion`): the
     lines are already re-priced and every phone heard `item.upserted` with the flag
     `price_changed` and `priceChangedFromMinor`, so show "Price updated from $12.00 to $13.00" and
     send again with `confirmPriceChanges: true` and a **new** key (the same key replays the 409).
     `409 ITEM_UNAVAILABLE` / `SCHEDULE_CLOSED` / `422 OPTION_RULES` come with `itemIds` and
     `items: [{ itemId, code }]` (every failing line): mark them and keep the button off. `409
     NOTHING_TO_SEND`, `403 HOST_ONLY`, `429 RATE_LIMITED` with `Retry-After` (one send a person
     in 10 s; a turned-back send costs nothing). A retry after a network drop must reuse the same
     key (E11). After a send the senders' `isReady` is false (`participant.updated` in the same
     version), so the ready switch turns itself off. `round.submitted` already applies in the
     store's reducer. Count `send_round` (ADR-056).
   - **The host's send** takes only ready people, the host too only if ready; the Table tab's
     "1 of 2 ready" is exactly who goes. Lines of someone not ready stay drafts.
   - **P4-T08.c:** with group ordering off, refuse `all_ready` (or make it the same as `mine`)
     and let the send take only the sender's own lines; `roundOwners` is the place.
   - **P4-T09.a (staff decisions):** a line's own reason is `session_items.rejection_reason`
     (`rejectionReason` on the view, already shown first by the phone's `refusalReason`); set it
     per rejected line, and the round's `rejection_reason` for "reject all". Register
     `round.decided` in `REALTIME_EVENT_PAYLOADS` with `roundPayloadSchema` (`realtime.ts`; the
     phone's reducer already applies it). A staff "send everyone's ready" for a table can reuse
     `RoundsService`'s checks; today the send's caller is always a participant
     (`submitted_by_participant_id`; `submitted_by_user_id` is there for staff).
   - **P4-T10 (kitchen):** in `diner_direct` the kitchen room gets `round.submitted` itself for
     now; the kitchen's own `kitchen.item_added` events are P4-T10's.

0. **Notes from P4-T07 (the table bar and the Table sheet, ADR-061) for the next tasks:**
   - **Where things are:** the bar and the sheet are `apps/diner/src/components/table-bar.tsx`
     (mounted by `JoinedTable` in `table-ordering.tsx`); the lines are in `my-drafts.tsx`
     (`MineLists`, `DraftLine`, `OrderLine`, `SharedLine`, `LineStatus`); the pure rules (chips,
     totals, readiness, the Table tab's groups, what the live region says) in
     `apps/diner/src/lib/table-sheet.ts`; "I'm ready" and the host's lock in
     `lib/table-actions.ts`. The six chips are `StatusChip` in `@radd/ui` (tones `draft`,
     `waiting`, `kitchen`, `ready`, `served`, `refused`); the staff screens should use it too.
   - **P4-T08.a (send):** a rejected line shows its round's `rejectionReason` for now
     (`refusalReason`); give each line its own reason in the item view and switch
     `refusalReason` to it. The chips and the announcements for sent lines are unit-tested only:
     no browser test has seen a line leave `draft` yet.
   - **P4-T08.b (send, the phone):** put **Send my order** at the bottom of the Mine tab (under
     the ready switch's card or the drafts), and the host's **Send everyone's ready orders** in
     the Table tab next to "1 of 2 ready" (`readiness`). The send confirmation is a full sheet
     (UX §6.5). Extend `e2e/diner.table.spec.ts` to watch a line go Waiting → In the kitchen and
     the other phone hear it (`table-notice`), and the fuzz with sends.
   - **P4-T08.c (each phone on its own):** hide the Table tab, the ready switch and the host's
     lock when group ordering is off (the sheet keeps Mine only).
   - **The running total** is each person's own lines in full, before service, tax and any
     split; the Table tab says so. Phase 5 replaces it with the billing engine's parts.
   - **Tests that look for a line** must open the sheet first: `openTableSheet(page, 'mine' |
     'table')` and `closeTableSheet(page)` in `e2e/diner-helpers.ts`. A dish link on the menu
     needs the sheet closed.

0. **Notes from P4-T06 (shared items, ADR-062) for the next tasks:**
   - **P4-T07 (Table sheet):** "My order" now has **Share** on each own line (the sheet is
     `apps/diner/src/components/share-sheet.tsx`, its rules `apps/diner/src/lib/share-draft.ts`)
     and a second temporary list, **Shared with you** (`shared-with-me`, other people's drafts
     this person shares, read only). Move both into the Table sheet: the Mine tab keeps the
     Share button and the shared badge (`draft-shared`); the Table tab shows a shared line under
     each sharer with their part (`partOfLine` / `shareFraction` in `@radd/shared`). Keep the
     test IDs or update `e2e/diner.share.spec.ts`. The money of each part is Phase 5's: the
     running total in the bar may count a shared line by its fraction, but only with the
     billing engine's exact allocation (`packages/shared/billing`, P5-T01), so until then show
     the owner's full lines and say the total is before sharing, or leave shared lines out of it.
   - **P4-T08.a (send):** a shared line is sent with its owner's drafts; the sharers' own
     "ready" does not matter for it (GO §5.3 sends drafts by owner).
   - **P4-T08.c (group ordering off):** hide **Share** and refuse `PUT …/shares` when the table
     orders "each phone on its own" (nothing checks the flag yet).
   - **P4-T09.b / P4-T10 (staff):** staff may change a split at any time before payment (GO §6);
     the query `replaceItemShares` and `normalizeShares` are ready for a staff route.
   - **P4-T12 (leave and remove):** a person who leaves stays on the splits they were in (their
     share stays theirs, E3); the share route only refuses adding someone who is no longer active.

0. **Notes from P4-T05.b (draft items, the phone, ADR-062) for the next tasks:**
   - **Every phone task at a table:** the joined table's session is shared with the dish sheet
     (and any other route over the table page) through `tableOrder`
     (`apps/diner/src/lib/table-order.ts`): `useTableOrder().handle` gives the state and
     `add`/`edit`/`remove`; the requests live in `apps/diner/src/lib/draft-items.ts`. Add new
     actions (share, ready, send) to the handle the same way: show the change with
     `optimistic()`, `cancel()` on a refusal, `confirm(version)` on the answer.
   - **P4-T06 (shares):** the "Share with…" sheet can sit next to **Change** and **Remove** on
     each line of `MyDrafts` (`apps/diner/src/components/my-drafts.tsx`) until P4-T07 moves the
     lines into the Table sheet.
   - **P4-T07 (Table sheet):** `MyDrafts` is a temporary list under the menu; replace it with the
     Table sheet's **Mine** tab and keep its test IDs or update `e2e/diner.draft.spec.ts`. Add the
     plan's three-phone browser fuzz there, once a phone shows everyone's lines (it was moved
     from P4-T04 to P4-T05.b and now to P4-T07).
   - **P4-T08.a / P4-T08.b (send):** the server's line `flags` are still empty; the phone works
     out "No longer available" from the page's live sold-out sets (`draftUnavailable` in
     `apps/diner/src/lib/dish-order.ts`). Keep the send button off while any of the person's
     drafts is flagged, and let the send's own check (E5) stay the final word.

0. **Notes from P4-T05.a (draft items, the API, ADR-062) for the next tasks:**
   - **P4-T05.b (the phone):** the routes are `POST/PATCH/DELETE /v1/public/sessions/{sid}/items[/{itemId}]`
     and `POST …/{itemId}/move` (API §3), each with an `Idempotency-Key`; keep the same key for a
     retry of the same add, since the line remembers it (E12). Answers carry `{ session, item }`
     (remove: `{ session, itemId }`): pass `session.version` to the store's `confirm()`. The
     events `item.upserted` and `item.removed` already have reducers (`session-state.ts`) and
     typed client events. Run `validateOrderLine` (`@radd/shared`, `ordering/`) on the phone
     before asking, with the menu the phone already has; it needs `OrderLineMenu` (the
     published snapshot fits) and the live 86 sets. `OPTION_RULES` answers carry `issues[]` with
     the same codes as `validateOptionSelection` plus `unknown_ingredient`,
     `ingredient_not_removable` and `duplicate_ingredient`. Mind the diner's 180 KB budget: import
     the rule from a small module (a `./ordering` subpath export may help) or load it with
     `import()`.
   - **P4-T05.b, "No longer available" flag:** line `flags` are still always empty. The plan puts
     the flag on a draft after an 86 in P4-T05.b: it can be worked out on the phone from the
     live sold-out events, or by the state route (`toSessionItemView` in
     `packages/db/src/session-item-queries.ts`).
   - **P4-T06 (shares):** `move` already adds the new owner to a shared line's sharers
     (`addItemShare`); `listItemShares` reads them. The view's `shares` come from
     `session_item_shares`.
   - **P4-T08.a (send):** use `validateOrderLine` again for each line at send time; lines keep
     their price from the last add or edit, so compare with the current version for E6
     (`PRICE_CHANGED`). The line row also holds `kitchen_station_id` and its name for the kitchen
     screens (P4-T09); there is no foreign key on purpose.
   - **P4-T10 (staff add for a table):** the rule already takes `actor: 'staff'` (any mode but
     `browse_only`).

0. **Notes from P4-T04.b (ordering off by default, ADR-066) for the next tasks:**
   - **Any test that builds a restaurant through the API and then joins, adds or sends** must
     turn ordering on first, as the owner would: `PATCH /v1/restaurants/{rid}` with
     `orderingMode` (and `groupOrderingEnabled: true` for group behaviour). See `orderingOn` in
     `apps/api/test/sessions-join.int.test.ts`, the helper in `realtime-sessions.int.test.ts`, and
     `ordering()` in `e2e/diner.join.spec.ts`. The seeded Beit Tayta already orders.
   - The database factory `createRestaurant` (`packages/db/src/testing/factories.ts`) follows the
     new defaults (`browse_only`, group off); pass `orderingMode` to it where a test needs more.
   - **P4-T08.c:** a new restaurant now has group ordering off, but until P4-T08.c a table with
     ordering on and group ordering off still orders as one group (the owner turns group ordering
     on together with ordering in every test so far).

0. **Notes from P4-T02.b (the phone's join screens, ADR-059) for the next tasks:**
   - **P4-T04.b:** new restaurants will start with ordering off. `e2e/diner.join.spec.ts` already
     turns ordering on for its own restaurant (`orderingMode: 'diner_with_approval'`), but check
     every other browser test that builds a restaurant through the API and then joins or expects
     a table pill. A `browse_only` table shows no pill and no join button at all
     (`table-join.tsx`).
   - **P4-T05.b (adding dishes):** the dish sheet's bottom button is `DishCtaButton`
     (`apps/diner/src/components/dish-cta-button.tsx`), which reads where the diner sits from the
     seat store (`apps/diner/src/lib/seat.ts`). Its `add` case renders nothing yet: put the
     "Add to my order" button there. The joined table's live session is `JoinedTable` in
     `table-ordering.tsx` (the only place `useTableSession` is mounted); the dish sheet is a
     separate route over the table page, so share the session through a store as `seat.ts` does.
   - **P4-T05.b, the browser fuzz:** the plan's fuzz with three browser contexts (asked by P4-T04)
     needs changes a phone can make; the only ones today are joins and approvals. Add it once
     phones add dishes. Until then the three-phone fuzz runs as an integration test.
   - **P4-T07 (Table sheet):** the host has no switch yet to lock or unlock the table
     (`POST …/lock`, `…/unlock` exist): a table starts locked only from the restaurant's "lock new
     joiners" setting. The Table sheet is the natural place for it; the plan names no task.
     People waiting to be let in show under the host's pill (`join-requests`); move them into the
     Table sheet if it fits better.
   - **Every task:** the join token and session are kept on the phone in `localStorage`
     (`radd.table.{qrToken}`), with the name (`radd.diner.name`). A phone at the table never holds
     two sockets: `menuFeed` (`apps/diner/src/lib/menu-feed.ts`) passes the menu's live events from
     the participant socket to `LiveMenu`.

0. **Notes from P4-T04 (the state route and the session store, ADR-061) for the next tasks:**
   - **P4-T02.b:** after a join (or for a phone already `active`), load `useTableSession`
     (`apps/diner/src/lib/table-session.ts`) with `import()` and mount it with the session ID as
     the component's React `key`, the API address and the join answer's token. It gives `state`
     (the whole table, `null` until the first read), `ended`, `status` and `retry()` (from the
     socket), and `optimistic()`. It opens the participant socket itself; do not also open
     `LiveMenu`'s public socket at a table (the participant socket hears sold-out events too).
     Someone waiting for the host's yes gets `refused` with `PARTICIPANT_PENDING`: poll
     `GET …/participants/me` and call `retry()` once `active`. Add the plan's browser fuzz there
     (three browser contexts, random changes, the same table everywhere): it runs today as an
     integration test with three real socket clients, because no page mounts the store yet.
   - **Every task that adds a session event** (P4-T05 to P4-T12): the phone's reducers are in
     `packages/shared/src/session-state.ts`; add the event there, its payload schema next to the
     others (the item payload is `sessionItemViewSchema`; `round.submitted` and `round.decided`
     carry `{ round, items }` whole, ADR-061), and a reducer test. An event the store does not know
     makes it re-read the whole state, so nothing breaks, but every change then costs a read.
   - **Mutations from the phone** should answer the session version they produced, so the
     screen can call `confirm(version)` on its optimistic change; `cancel()` on a refusal.
   - **P4-T05.b / P4-T08.a:** the state route's line `flags` are always `[]` until lines are
     checked against the live menu. **Phase 5:** `billSummary` is `null` until bills exist.

0. **Notes from P4-T03.b (the live clients, ADR-060) for the next tasks:**
   - **P4-T04:** mount `useSessionSocket` (`apps/diner/src/lib/use-session-socket.ts`) in the
     session store with the join answer's token and the version from the state route. Its
     `reread` must fetch the state, replace the store's state, and return the state's
     `sessionVersion`, or `null` when the session is gone or the person was removed (the feed then
     ends). Events arrive already in order, one version at a time; apply them as they come. The
     hook's `status` (connecting, live, reconnecting, refused with a code, ended) and `retry()` are
     for the screen. Until the state route exists the integration test re-reads
     `GET …/participants/me`; switch it to the state route.
   - **P4-T02.b:** at a table, the phone's participant channel replaces `LiveMenu`'s public
     socket (it is in the public room too, so sold-out events still arrive); do not open both.
   - **P4-T09 / P4-T10:** mount `useStaffSocket` (`apps/console/src/lib/use-staff-socket.ts`)
     with the restaurant in scope and `pinSession` from `me.session.pinSession`; `resync` reads
     the open sessions and replaces the list. The hook picks the console's relay for a tablet.

0. **Notes from P4-T03.a (the live session channel, ADR-060) for the next tasks:**
   - **P4-T03.b, the phone:** connect to `/diner` with `{ token }` (the join answer's token) and
     the browser's own `rm_dev` cookie; `createDinerSocket` in `@radd/api-client` is typed for
     the session events and `presence.ping`. The connection itself counts as a ping; send
     `presence.ping` every `PRESENCE_PING_INTERVAL_MS` (25 s) after that. A refusal's `data.code` says why:
     `PARTICIPANT_PENDING` (poll `GET …/participants/me`, connect once `active`),
     `PARTICIPANT_NOT_ACTIVE`, `SESSION_CLOSED`, `PARTICIPANT_TOKEN_REQUIRED` (token expired or
     another phone). A refused socket does not reconnect by itself. A disconnect with reason
     `io server disconnect` means the server dropped it (expiry, or the 5-minute re-check):
     re-read over REST before trying again.
   - **P4-T03.b, the console:** a signed-in browser connects to the API's `/staff` directly
     (WebSockets fine) with `{ restaurantId }`. A tablet with a PIN session must connect to the
     **console's own** `/socket.io` with `transports: ['polling']` and `addTrailingSlash: false`
     (the relay refuses WebSockets and the trailing-slash path). The relay is unit-tested and the
     API side is tested with a polling, no-Origin connection; **no test yet goes through the real
     Next.js route**: add one in P4-T03.b's browser tests. The kitchen role gets only the kitchen
     room, which has no events until the kitchen tasks emit them.
   - **P4-T04:** `SessionPresence.online(sessionId)` (exported by `RealtimeModule`) answers who
     pinged in the last 60 s, for the state route.
   - **P4-T12:** call `RealtimeGateway.evictParticipant(sessionId, participantId)` after a leave
     or remove commits, and for every participant when a session closes; the 5-minute re-check
     is only a backstop.
   - Rooms come only from the handshake: there is no `staff.subscribe` (API §7 updated).

1. **Notes from P4-T02.a (join flow API, ADR-059) for the next tasks:**
   - **The next migration is `0017`**, not `0016` as the plan's P4-T05.a says: `0016` lets the
     worker append outbox events (`GRANT INSERT ON outbox_events TO app_worker`).
   - The participant token is `v1.<claims>.<HMAC>` (not a JWT), cookie `rm_pt`; read and check it
     with `participantOf()` / `ParticipantTokenGuard` in `apps/api/src/sessions/`. A token is
     accepted only with the same phone's `rm_dev`. P4-T03.a's `/diner` handshake should use
     `verifyParticipantToken` and the same device check.
   - Session events already go out through the outbox with `sessionVersion` (the version after the
     change): `session.opened` (staff room), `session.updated`, `participant.joined`,
     `participant.join_requested`, `participant.updated`, `participant.left` (session and staff
     rooms). The listeners are P4-T03.
   - The join answer is `{ session, participant, token, pendingUntil }`; the full state route
     (`GET …/state`) is P4-T04. Staff approve and deny (console) are P4-T09; leave and remove are
     P4-T12; the queries for them are in `packages/db/src/session-queries.ts`.
   - `lbp_rate_snapshot` stays empty until the bill is asked for (E19); P5 fills it.
   - The table route (`GET /public/tables/{code}`) is now `no-store` as a whole and carries
     `orderingMode` and `session` (colours and first letters only).

1. ~~**Owner: review and merge [PR #6](https://github.com/assemabdelmalak/demo/pull/6)**~~
   (Phase 3, Demo checkpoint P3): merged into `master` on 2026-12-17 with the owner's approval.
2. **The design overhaul waits until the end of the whole build.** At the Phase 3 merge
   (2026-12-17) the owner said the whole UI, theme, fonts and design need an overhaul. On
   2026-12-19 the owner said: "as for the overhaul we will leave it till the end", so it comes
   after every phase (P10 included), not right after Phase 4. Its scope is still open (§11). No
   session does design work until the owner describes it.
3. ~~**Phase 4 plan**~~: written 2026-12-17 in `docs/plans/phase-04-plan.md`, approved and merged
   2026-12-18 ([PR #9](https://github.com/assemabdelmalak/demo/pull/9), all six defaults).
   The notes below are from Phase 3 for any later work on the diner (the Phase 4 plan's "Carried
   in" list repeats the ones Phase 4 needs).
   Notes from the security review of Phase 3 (`docs/SECURITY_REVIEW_P3.md`):
   - The API now limits new diner devices to `DINER_NEW_DEVICES_PER_MINUTE` (default 30) per
     address a minute. Any local run of the browser tests or Lighthouse must start the API with
     `DINER_NEW_DEVICES_PER_MINUTE=10000` (§6), as CI does, or later tests get no device cookie.
   - The low items L2 to L8 are in §10; none blocks the PR.
   Notes from P3-T08 for it:
   - Keep the menu's first JavaScript under the 180 KB ceiling in `e2e/diner.offline.spec.ts`
     (ADR-057): a new client library on the menu goes through `import()` or not at all, and
     `@radd/shared` stays `"sideEffects": false`. The diner has no TanStack Query.
   - Lighthouse runs twice (simulated, `lighthouserc.json`; really slowed,
     `lighthouserc.real-network.json`) and fails on accessibility below 0.95 (ADR-058). Each
     summary step prints its runs in the job log.
   - Every root-layout page runs one inline script (the text size, ADR-058). If a later task adds
     a Content-Security-Policy with `script-src`, that script needs a nonce or a hash.
   - Every browser test runs with the service worker blocked; only `e2e/diner.offline.spec.ts`
     turns it on. CI's e2e job runs only tests tagged `@smoke`: tag every new diner spec.
   - A new page diners open from a menu is saved offline only if `isSavablePath`
     (`apps/diner/src/lib/saved-menus.ts`) allows it and `MenuView` lists it in `saveUrls`.
   - Text in the diner uses the type tokens (`text-body`, …), never a pixel size, so it follows the
     diner's text size.
   Notes from P3-T03 for it:
   - Prices go through `formatPrice(minor, snapshot.restaurant.currency, lbpRate, locale)`
     (`@radd/shared`, ADR-051) into `<Price primary secondary>`; `previewMenu(snapshot, locale,
     lbpRate)` already does it. The rate comes from `getAvailability(restaurantId)?.lbpRate`
     (`apps/diner/src/lib/menu-data.server.ts`, the availability answer) or, on the preview, from
     the preview answer's `lbpRate`. Null means "show base prices alone".
   - ~~P3-T02.c moves `RateDisclosure` into the real footer~~ (done). **P3-T04** (dish sheet, option prices) can pass negative option deltas to
     `formatPrice`; rounding stays monotonic below zero. **P3-T09** keeps the rate current on an
     open page (the `restaurant.settings_changed` event carries the new `lbpRate`).
   Notes from P3-T01.b for those tasks:
   - ~~P3-T02.b and P3-T02.c build the full menu page on `MenuView`~~ (done, Preview included).
   - Segment not-found pages (`/t`, `/r`, the dish page) render only in the browser: Next sends an
     empty body for a thrown `notFound()` (§10). If an error page must work without JavaScript,
     render it inline in the page instead (the preview's "ended" state does this).
   - The table and restaurant lookups are `no-store` on purpose (ADR-049); only the menu version
     is kept by Next, under `menu:{rid}`.

Later phases, task by task (titles from `IMPLEMENTATION_PLAN.md`; each phase starts with its own plan):

- **P5** billing engine · bill API and diner tab · staff bill and payments · close and receipts ·
  daily report.
- **P6** `packages/ai` foundation · import pipeline · import wizard · translation · allergen
  suggestions · import evals.
- **P7** context runtime · tools · safety module · chat orchestrator (SSE) · chat UI · console AI
  settings · chat evals · latency and cost.
- **P8** event pipeline · daily rollups · chat classification · insights dashboard · weekly summary.
- **P9** plans and quotas · manual subscriptions · super admin console · notifications · owner
  WhatsApp (stretch) · legal and consent.
- **P10** security review · load test · backups and restore drill · production deployment ·
  runbooks · pilot readiness.

Each phase: one branch `phase/NN-short-name`, plan mode first, one PR to `master`, stop at its
demo checkpoint (CLAUDE §2.5).

---

## 4. Branches and sessions

- **Phase branch (the shared truth):** `phase/06-ai-import` for Phase 6, created by P6-T01.a from
  `origin/master` (`0e672b1`). Its PR goes to `master` at the end of Phase 6. `phase/01-data-auth-tenancy`, `phase/02-restaurant-menu`,
  `phase/03-diner-menu`, `phase/04-table-sessions` and `phase/05-bill` are finished and merged: do not
  push to them.
- **Session branches:** every cloud session is given its own branch named `claude/<words>` and
  may only push there unless the owner's prompt allows the phase branch too (§0).
- **At the start of a session,** find the newest work. The session log (§12) names the branch
  each session pushed to. If that branch is ahead of the phase branch, the newest work is there:

  ```bash
  git fetch origin
  git log --oneline origin/<phase-branch>..origin/<last-session-branch>   # unmerged work
  ```

  Start your session branch from the newest of the two (`git checkout -B <your-branch> origin/<newest>`).
- **At the end of a session,** push your session branch. If you are allowed to push the phase
  branch, fast-forward it to your work (`git push origin HEAD:<phase-branch>`; never
  force). If not, say in your report that the phase branch needs fast-forwarding, and record your
  branch in §12.
- **Right now:** `phase/06-ai-import` holds P6-T01.a, P6-T01.b, P6-T02.a, P6-T02.b, P6-T06, P6-T02.c, P6-T04.a, P6-T05, P6-T03.a, P6-T03.b, P6-T03.c, P6-T04.b, the security review, the docs pass and the AI limit for each restaurant; its one PR to `master` is [PR #18](https://github.com/assemabdelmalak/demo/pull/18), open. Until it is merged, a session starts from this branch. Phase 5 is merged into `master` ([PR #16](https://github.com/assemabdelmalak/demo/pull/16),
  2026-12-26, `94b6cff`). The Phase 6 plan is approved and merged
  ([PR #17](https://github.com/assemabdelmalak/demo/pull/17), 2026-12-28).
- **Before that:** Phase 4 is merged into `master` ([PR #10](https://github.com/assemabdelmalak/demo/pull/10),
  2026-12-22); `phase/04-table-sessions` is finished: do not push to it. The Phase 5 plan is merged
  ([PR #13](https://github.com/assemabdelmalak/demo/pull/13)). Phase 5 is built on `phase/05-bill`,
  which holds P5-T01 to P5-T06, the security review and the docs pass; its one PR to `master` is [PR #16](https://github.com/assemabdelmalak/demo/pull/16).
  It is merged. [PR #14](https://github.com/assemabdelmalak/demo/pull/14)
  (the flaky table fuzz test) is merged into `master` and brought in here.
  [PR #15](https://github.com/assemabdelmalak/demo/pull/15) (Arabic letters on the text-size
  button) is merged into `master` too and brought in by P5-T01.b.
  (`claude/p4-t05a-draft-items` is an old copy of P4-T04.b's commits pushed under the wrong name;
  ignore it.)

## 5. Start of every session (2 minutes)

```bash
git fetch origin && git checkout -B <your-branch> origin/<newest branch from §4>
source infra/scripts/agent-env.sh        # Node 24, pnpm, Playwright's Chromium, TEST_* URLs
infra/scripts/agent-services.sh          # local PostgreSQL 16, Redis, SeaweedFS (S3), dev database, .env
pnpm install && pnpm db:migrate
git status --short                       # anything uncommitted is unfinished work: read it first
pnpm db:seed                             # optional: the demo restaurant (add --with-session for tables 5 and 9)
```

- The cloud container has **no Docker**. `agent-services.sh` replaces `pnpm dev:infra`. Run it
  again whenever Postgres, Redis or SeaweedFS is down (the container stops them when idle).
  SeaweedFS serves S3 on `:9000` with the `radd-assets` and `radd-private` buckets; its binary is
  taken once from the pinned image through the Docker registry and cached under
  `~/.cache/radd-agent`. The script also appends any variable `.env.example` gained to an
  existing `.env` (e.g. `DATABASE_URL_WORKER`).
- **Installing (the owner, 2026-12-28, Phase 6 plan question 4):** a build session may install the
  project's own packages (`pnpm install`) in its temporary cloud workspace. New libraries: only
  `@anthropic-ai/sdk` (worker) and `pdfjs-dist` (console), each in the task that needs it. Ask for any other.
- A new shell loses the environment: `source infra/scripts/agent-env.sh` again.
- On a normal developer machine with Docker, ignore both scripts and follow the README.

## 6. Gates (before every commit)

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm format:check
pnpm exec turbo run test:int --continue   # expect only the 2 @radd/config PostgreSQL-17 failures locally
pnpm openapi                               # after any API route change; commit the regenerated files
node scripts/check-i18n.mjs                # after any message change (en and ar must match)
```

Browser tests (when console or diner behaviour changes):

```bash
pnpm build
node infra/scripts/mail-catcher.mjs &                                    # stands in for Mailpit
(cd apps/api && DINER_NEW_DEVICES_PER_MINUTE=10000 node --enable-source-maps --env-file=../../.env dist/main.js &)  # every test is a new phone
(cd apps/worker && AI_PROVIDER=mock node --enable-source-maps --env-file=../../.env dist/main.js &)  # the stand-in answers
(pnpm --filter @radd/console start &) ; (pnpm --filter @radd/diner start &)
E2E_NO_WEBSERVER=1 E2E_API_URL=http://localhost:4000 pnpm test:e2e
# the group ordering suite alone (CI: @smoke in e2e-smoke, the rest in e2e-group)
E2E_NO_WEBSERVER=1 E2E_API_URL=http://localhost:4000 pnpm exec playwright test --grep @group
# stop every server you started before you finish
```

**Visual references** (P3-T02.c): `e2e/diner.rows.spec.ts` compares full-page pictures of the
menu with references in `e2e/diner.rows.spec.ts-snapshots/`, made on CI's Linux machine only
(fonts differ elsewhere). Where a reference is missing, the test keeps its picture and skips the
comparison, and CI's step "Print new visual references" prints it into the log of
the `e2e-smoke (diner)` job.
To save them: `gh api repos/assemabdelmalak/demo/actions/jobs/{job_id}/logs > /tmp/job.log`, then
`node scripts/visual-references.mjs save /tmp/job.log`, look at the pictures, commit them. CI's
artifacts cannot be downloaded from the agent's container; job logs can.

`pkill -f next-server` stops the console **and** the diner (both run as `next-server`): after
restarting one, start the other too, or every diner test fails. Find the console's top bar with
`page.getByRole('banner')`; a bare `locator('header')` also matches the headers inside sheets and
dialogs.

**CI is the reference** (PostgreSQL 17, Valkey 8, Mailpit, Docker images under 250 MB). CI runs
on every push, any branch. After pushing, check the runs with the GitHub tools; a task that
depends on Docker is ✅ only when CI is green. Fix a red run before starting anything else.

## 7. Rules that are easy to miss

- **Commits:** Conventional Commits, small, one concern each. A hook runs lint-staged and
  commitlint: if `git commit` prints an error, the commit did not happen. Never rewrite pushed
  history.
- **Never weaken, skip or delete a safety test** (tenancy, auth, allergen, money). Fix the code or
  stop and report. Fixing a test *fixture* that no longer produces a valid input is allowed only
  when every assertion stays the same, and must be explained in the commit (see §12, P1-T06).
- **New table:** needs `organization_id` (or a deliberate entry on the global allowlist),
  `orgIdUnique` if referenced, composite `tenantFk` references, explicit `GRANT`s and
  `enable_tenant_rls()` in a NEW migration, a row in `packages/db/src/testing/tenant-fixture.ts`,
  and the privilege matrix in `packages/db/src/rls.int.test.ts`. The tests fail until all are done.
- **Migrations:** schema change → `pnpm db:generate` (repo root). Hand-written SQL →
  `cd packages/db && pnpm exec drizzle-kit generate --custom --name=<name>`. Never edit an applied
  migration (`0000`–`0030` are applied; the next is `0031`). A generated migration may get
  hand-written SQL appended (as `0007` has); the snapshot only tracks the schema. Never
  `drizzle-kit push`.
- **The API cannot import `drizzle-orm`** (CommonJS API vs ESM types). Queries and repositories
  live in `packages/db`. Inside a Drizzle `sql` template, columns render **without their table**:
  qualify by hand in correlated subqueries.
- **Every mutation is audited** with `AuditService.record(...)` inside its tenant transaction
  (`recordIn` for the admin pool, `recordPlatform` for entries with no organisation); never pass
  secrets in `before`/`after` (a redaction list is only the backstop). **Realtime changes** go
  through `OutboxService.add(tx, ...)` in the same transaction, with rooms from `realtimeRooms`
  (`@radd/shared`); never emit to Socket.IO directly. Each event type registers its payload
  schema in `REALTIME_EVENT_PAYLOADS` (`packages/shared/src/realtime.ts`) and the producer
  parses with it. ADR-028, ADR-031.
- **A new `SECURITY DEFINER` function** goes in a new migration with a pinned `search_path`,
  `REVOKE … FROM PUBLIC` and a grant to the one role that needs it, and is added to the catalogue
  test and given its own grant test in `packages/db/src/rls.int.test.ts` (the list there is
  exact).
- **The worker reads `DATABASE_URL_WORKER`** (`app_worker`), not `DATABASE_URL`. A worker test
  without a database passes `outbox: false` to `WorkerModule.register`.
- **Every API route declares a policy** (`@RequirePermission`, `@AuthenticatedOnly`, `@Public`,
  `@RequireSuperAdmin`); `apps/api/test/route-policy.test.ts` also pins the exact list of public
  and super-admin routes. Every new console route also gets a row in the matrix in
  `apps/api/test/authz.int.test.ts` (SECURITY §3). Services still call `assertCan`.
- **Better Auth** is pinned at 1.7.18. Docs for that tag:
  `https://raw.githubusercontent.com/better-auth/better-auth/v1.7.18/docs/content/docs/<path>.mdx`.
  Check the installed types under `apps/api/node_modules/better-auth/dist` before using an API.
- **Dependencies:** exact versions, at least 3 days old. After adding one to the API or worker,
  check the production install: `pnpm --filter @radd/api deploy --prod --legacy --ignore-scripts <dir> && du -sm <dir>`
  (API 203 MB raw after P2-T02.a, of which the AWS SDK is about 37 MB; worker 152 MB raw after
  P2-T02.b, of which sharp is about 22 MB and the AWS SDK about 36 MB; the images prune maps and
  types). sharp's binaries come per platform: the lockfile must keep the `linuxmusl-x64` ones
  for the Alpine images (the Docker job's health check loads sharp). `.pnpmfile.cjs` strips optional
  peers that drag dev tools in (Better Auth's frameworks, valibot's TypeScript).
- **The seed** (`pnpm db:seed [--with-session]`, ADR-033) is the demo restaurant of
  `docs/SEED_DATA.md`; later safety tests and evals rely on its allergen statuses. Change
  `packages/db/src/seed/data.ts` only together with SEED_DATA (the unit test restates its allergen
  table by hand and fails on drift). Tests name seeded rows with `SEED_IDS` / `seedIds` from
  `@radd/db/seed`. Rows are written only when they differ, so a second run must print "0 rows
  created, 0 updated" (CI checks it). A new tenant table the demo needs gets its rows in
  `rows.ts`, written through `upsertRows` inside the seed's `withTenant`. P2-T08 must make the
  seed publish and set the restaurant live.
- **CodeQL** runs only on pull requests, `master` and nightly, so a phase branch is first scanned
  when its PR opens. Sessions cannot read code-scanning alerts through the API: open the CodeQL
  run's `analyze` job log, step "List results in the log", for rule, file, line and message.
- **Per-address sign-in limits** (ADR-034): 10 wrong passwords in a row for one address pause its
  password sign-in for 15 minutes, and one address gets at most 5 code emails an hour. A test that
  fails a password more than 9 times for one address, or asks one address for more than 5 codes,
  boots with `auth: { signInLockout: false }` or `codeRequestLimit: false`.
- **Object storage** goes through `ObjectStorage` from `@radd/storage` (`OBJECT_STORAGE` in the
  API), never the AWS SDK directly. Tests use `MemoryObjectStorage` (`createApp(env, { storage })`)
  or a real SeaweedFS from `startSeaweedfs()` with a bucket of their own. Originals stay in the
  private bucket; only the worker's processed variants go to the public one (ADR-040). An
  asset is finished only by the worker, through `AssetsRepository.markReady` / `markFailed`,
  which touch a `pending` row only (so a repeated job changes nothing).
- **Docs stay truthful:** a deviation from a spec is fixed in that spec and explained in
  `docs/DECISIONS.md` in the same PR.
- **Arabic and English:** every console string in both catalogues; check RTL, 360 px, keyboard.
- **Console forms** validate with the shared zod schemas through `inputResolver`
  (`apps/console/src/lib/form-resolver.ts`); a field's message is
  `validation.<field>.<zod issue code>` in both catalogues (`useFieldMessage`), and API field
  errors map back with `serverFieldErrors`. Numbers show Western digits in both languages
  (`formatNumber`, `formatDateTime`); number inputs also accept Arabic-Indic digits
  (`apps/console/src/lib/numbers.ts`). Saves use `useIdempotentMutation`. Read form values with
  `useWatch`, not `watch()` (the React Compiler lint). ADR-047.
- **Menu editing** (ADR-038): the rules live once in `packages/shared/src/menu/` and both the
  API and the console use them; times use the one schedule schema (`menu/schedule.ts`). A save
  that changes nothing writes and audits nothing. A list order is replaced whole and refused
  with `409 ORDER_OUT_OF_DATE` when it is not exactly the live rows. Every drag in the console
  also has Move up and Move down in the row's menu (WCAG 2.5.7). In a browser test, a keyboard
  drag with dnd-kit must wait for the handle's `aria-pressed="true"` before pressing an arrow
  (its key listener attaches a moment after Space), and the first arrow may only scroll the page
  (see `e2e/console.menu.spec.ts`).
- **The owner is not a developer.** Reports: plain language, what works and what does not first,
  no file dumps.

## 8. Where things are

| Need | Location |
|---|---|
| Project rules | `CLAUDE.md` |
| Tasks and acceptance criteria | `docs/IMPLEMENTATION_PLAN.md` |
| Phase 3 plan and design decisions (approved 2026-12-12) | `docs/plans/phase-03-plan.md` |
| The AI client (ADR-075, P6-T01.a) | `packages/ai/src/client/`: `llm-client.ts` (the interface, the failures), `structured-client.ts` (what counts as an answer, the second try), `anthropic.ts`, `mock.ts`, `answer-schema.ts`, `routes.ts` (models, effort, limits from the environment), `configured.ts`; the worker's `apps/worker/src/ai/ai.module.ts`; variables `aiJobs` in `packages/config/src/env/schemas.ts`; tests beside them and `apps/worker/test/ai-module.test.ts` |
| The AI spending limit and switches (ADR-075, P6-T01.b) | prices and the guard `packages/ai/src/cost/`; off and the stand-in `packages/ai/src/client/configured.ts`; the books `packages/db/src/ai-spend-queries.ts`, `apps/worker/src/ai/ai-spend-ledger.ts`, migration `0026_ai_spend.sql`; the flag `packages/shared/src/feature-flags.ts`, `packages/db/src/feature-flag-queries.ts`; tests `apps/worker/test/ai-spend.int.test.ts` |
| Menu imports: files, jobs, deletion (ADR-076, P6-T02.a) | rules and answers `packages/shared/src/dto/imports.ts`, CSV `packages/shared/src/imports/csv.ts`, keys and kinds `dto/assets.ts`; `packages/db/src/repositories/imports.ts`, migration `0027_menu_import_files.sql`; API `apps/api/src/imports/*`; worker `apps/worker/src/images/menu-page.ts`, `keepMenuPage` in `processors/image-process.processor.ts`, `src/imports/`, `src/maintenance/`; links `presignGet` in `packages/storage`; tests `apps/api/test/imports.int.test.ts`, `apps/worker/test/menu-files.int.test.ts`, `image-process.int.test.ts` |
| Reading a menu page (ADR-077, P6-T02.b) | printed prices `packages/shared/src/money/menu-price.ts`; what is stored and the flags `packages/shared/src/imports/page.ts`, price rules `price-rules.ts`; the reading `packages/ai/src/import/` (`read-menu-page.ts` the calls, `page-answer.ts` the formats, `imported-page.ts` answer to proposal, `compare-readings.ts` the second reader, `clean-text.ts`, `stand-in.ts`), prompts `packages/ai/src/prompts/import-page.v1.ts`, allergen claims `packages/ai/src/safety/`; the job `apps/worker/src/imports/import-extract.processor.ts`, its queries in `packages/db/src/repositories/imports.ts`; words `imports.*` in the console's messages; tests beside them, `apps/worker/test/import-extract.int.test.ts`, `import-queue.int.test.ts` |
| The draft menu of an import (ADR-078, P6-T02.c) | pure code in `packages/shared/src/imports/`: `merge.ts` (pages to one draft), `draft.ts` (its shape, prices, questions, what a dish lacks), `draft-edit.ts` (one change of the owner); names compared in `packages/shared/src/search/normalize.ts` (`nameLetters`, `nameSpelling`); the job `apps/worker/src/imports/import-finalize.processor.ts`; queries in `packages/db/src/repositories/imports.ts`, migration `0028_import_page_retries.sql`; API `apps/api/src/imports/` (`draft-view.ts`, `imports.service.ts`); tests beside them, `packages/ai/src/evals/merge.test.ts`, `apps/worker/test/import-extract.int.test.ts`, `apps/api/test/imports.int.test.ts` |
| Translating (ADR-079, P6-T04.a) | what misses a language, marks, filling `packages/shared/src/translation/`, for a draft `imports/draft-translate.ts`, answers `dto/translate.ts`; the model, its checks and stand-in `packages/ai/src/translate/`, `safety/translated-claims.ts`, prompt `prompts/translate.v1.ts`; one way to ask a model `client/ask.ts`; `packages/db/src/repositories/menu-translations.ts`, `glossary.ts`, migration `0029_modifier_group_translation_meta.sql`; worker `apps/worker/src/translation/`, `src/ai/ai-calls.ts`, `imports/import-finalize.processor.ts`; API `apps/api/src/translation/`; words `translationFailure.*` in the console's messages; tests beside them, `apps/worker/test/menu-translate.int.test.ts`, `apps/api/test/translation.int.test.ts` |
| The import page (ADR-076, P6-T03.a) | page `apps/console/src/app/(owner)/r/[rid]/menu/import/`; screens `apps/console/src/components/import/` (`menu-import-screen.tsx` decides which, `import-compose.tsx` and `page-list.tsx` before the start, `import-progress.tsx` after it, `use-menu-pages.ts` opens files, `use-import-api.ts` the calls); pure rules `apps/console/src/lib/import-pages.ts`, `import-upload.ts`, `menu-import.ts`; drawing `page-picture.ts`, `pdf-pages.ts`; PDF.js's files `apps/console/scripts/pdfjs-assets.mjs`; words `imports.*`; route `current` in `apps/api/src/imports/`; tests beside them, `apps/api/test/imports.int.test.ts`, `e2e/console.import.spec.ts` |
| Checking an import's draft (ADR-078, P6-T03.b) | `apps/console/src/components/import/import-review.tsx` (what shows, saving, focus), `page-photo.tsx`, `draft-dish-card.tsx`, `draft-dish-form.tsx`, `draft-category.tsx`, `draft-questions.tsx`, `draft-texts.tsx`, `use-refocus.ts`; pure rules `apps/console/src/lib/import-review.ts`; words `imports.review.*`; tests beside them and `e2e/console.import-review.spec.ts` (helpers `e2e/import-helpers.ts`) |
| Adding an import's dishes (ADR-078, P6-T03.c) | what becomes of a draft `packages/shared/src/imports/draft-apply.ts` (`planImport`, `withMenuNow`, `categoriesToName`); written by `packages/db/src/repositories/imported-dishes.ts`; `apply` and `show` in `apps/api/src/imports/imports.service.ts`; console `apps/console/src/components/import/add-to-menu.tsx` (the button and its question), `imported-dishes.tsx` (the summary), `first-menu.tsx` (on the settings page); words `imports.review.add.*`, `imports.applied.*`, `imports.start.*`; tests beside them, `apps/api/test/imports.int.test.ts`, `e2e/console.import-apply.spec.ts` |
| Translating from the menu page (ADR-079, P6-T04.b) | console `apps/console/src/components/translation/`: `menu-translation.tsx` (one run for the page, shared by the section and the drawers), `translate-missing.tsx` (the button and the question about confirmed dishes), `translations-section.tsx`, `translation-check.tsx` ("Looks right"), `translation-notes.tsx` (in a drawer; outdated translations), `use-rebased-form.ts`, `glossary-editor.tsx`, `machine-mark.tsx`; page `apps/console/src/app/(owner)/r/[rid]/menu/glossary/`; pure rules `apps/console/src/lib/translations.ts`; following any run of AI `components/ai/follow-run.ts`; what was seen `packages/shared/src/translation/machine-words.ts`, `menuPart` in `menu-texts.ts`; `accept` in `apps/api/src/translation/translation.service.ts`, `dropMarks` in `packages/db/src/repositories/menu-translations.ts`; words `translation.*`; tests beside them, `apps/api/test/translation.int.test.ts`, `e2e/console.translations.spec.ts` |
| Allergen suggestions (ADR-080, P6-T05) | what is asked and kept `packages/shared/src/allergen-suggestions.ts`, for a draft `imports/draft-allergens.ts`, answers `dto/allergens.ts`; the model, its checks and stand-in `packages/ai/src/allergens/`, prompt `prompts/allergens.v1.ts`; `keepAiSuggestions` in `packages/db/src/repositories/menu-allergens.ts`, migration `0030_allergen_suggestions.sql`; worker `apps/worker/src/allergens/`, `imports/import-finalize.processor.ts`; API `apps/api/src/menu/menu-allergens.service.ts`, `src/ai/ai-run.ts`; console `apps/console/src/components/allergens/` (`suggest-allergens.tsx`, `suggestion-chip.tsx`, `suggestion-list.tsx`, `use-suggestions.ts`), `lib/allergens.ts`, words `allergens.suggest.*` and `suggestionFailure.*`; tests beside them, `apps/worker/test/allergen-suggest.int.test.ts`, `apps/api/test/menu-allergens.int.test.ts`, `packages/db/src/rls.int.test.ts`, `e2e/console.allergens.spec.ts` |
| Accuracy tests for reading menus (ADR-081, P6-T06) | how to use them `packages/ai/evals/README.md`; the samples `packages/ai/evals/import/`; the code `packages/ai/src/evals/` (`score.ts`, `bars.ts`, `run-import-eval.ts`, `report.ts`, `client.ts`: the one place that reaches the real service), the command `scripts/eval-import.mjs`, the pictures `scripts/draw-eval-menus.mjs`, the workflow `.github/workflows/eval-import.yml`, the lock `scripts/check-ci-guards.mjs` |
| Live timers ("seated for 12 min") | `useNow(renderedAt)` in `apps/console/src/lib/use-now.ts`, `renderClock()` in `lib/floor.server.ts` |
| The bill's arithmetic (ADR-069, P5-T01) | `packages/shared/src/billing/` (`compute-bill.ts`: `computeBill` with splits and payments, `isBillableLine`; `change.ts`: `suggestChange`; `allocate.ts`: the largest remainder split, percentages, tax inside an amount, kept inside the package), exported as `@radd/shared/billing`; tests `compute-bill.test.ts`, `change.test.ts`, `allocate.test.ts` beside them |
| The bill: asking, reading, splitting, notes (ADR-070, ADR-071, P5-T02.a) | rules and the answer `packages/shared/src/ordering/bill.ts`; queries `packages/db/src/bill-queries.ts` (`readSessionBill`), migration `0022_bill_requests.sql`; API `apps/api/src/billing/*`; the live updates in `publishBill` and `changesBill` (`apps/api/src/sessions/sessions.service.ts`); tests `packages/shared/src/ordering/bill.test.ts`, `apps/api/test/bill.int.test.ts` |
| Payments, voids and discounts (ADR-072, P5-T03.a) | `apps/api/src/billing/payments.service.ts`, `staff-payments.controller.ts`; requests and what staff read `packages/shared/src/ordering/bill.ts`; the cash check `cashDifference` in `packages/shared/src/billing/change.ts`; queries `packages/db/src/payment-queries.ts`; tests in `apps/api/test/bill.int.test.ts`, `change.test.ts`, `bill.test.ts` |
| The staff bill screen (ADR-072, P5-T03.b) | rules `apps/console/src/lib/table-bill.ts`; `apps/console/src/components/table-detail/bill-panel.tsx`, `record-payment-dialog.tsx`; the relay `lib/device-relay.server.ts` and `app/v1/restaurants/[rid]/sessions/[sid]/{bill,bill-request,reopen,split-mode,payments}/route.ts`; the floor's ring `isBillAsked` in `lib/floor.ts`; tests `table-bill.test.ts`, `e2e/console.bill.spec.ts` |
| Discounts, voids, the split and reopening on the staff bill (ADR-072, P5-T03.c) | rules `apps/console/src/lib/bill-changes.ts`; `apps/console/src/components/table-detail/bill-change-dialogs.tsx`, `use-bill-save.ts`, `use-discount-words.ts`; the owner's floor `apps/console/src/app/(owner)/r/[rid]/floor/`, `floorLinks` in `lib/navigation.ts`; tests `bill-changes.test.ts`, `e2e/console.bill-changes.spec.ts` |
| Closing, the kept bill and receipts (ADR-073, P5-T04.a) | `packages/shared/src/ordering/receipt.ts`, `packages/db/src/receipt-queries.ts`, `apps/api/src/billing/receipts.service.ts`, `receipt-token.ts`, `receipt-pdf.ts`, `public-receipts.controller.ts`; `close` in `apps/api/src/floor/table-detail.service.ts`; the PDFs' fonts `apps/api/src/common/pdf-fonts.ts`; console `apps/console/src/components/table-detail/close-dialog.tsx`, `readClose` in `lib/bill-changes.ts`; tests beside them and in `apps/api/test/bill.int.test.ts` |
| The receipt page, View receipt, Print bill (ADR-073, P5-T04.b) | `apps/diner/src/app/receipt/[token]/`, rules `apps/diner/src/lib/receipt.ts`, `my-receipt.ts`, `receipt-data.server.ts`, `components/receipt-link.tsx` (in `bill-tab.tsx` and `table-ordering.tsx`); console `apps/console/src/components/table-detail/print-bill.tsx`, `billPrintUrl` in `lib/table-bill.ts`, relay `app/v1/restaurants/[rid]/sessions/[sid]/receipt.pdf/route.ts`; tests beside them, `e2e/diner.receipt.spec.ts`, `e2e/console.bill.spec.ts` |
| The daily report and its file (ADR-074, P5-T05.a) | the sums `packages/shared/src/billing/daily-report.ts`, the day and the answer `packages/shared/src/ordering/report.ts`, `packages/db/src/report-queries.ts`, API `apps/api/src/billing/reports.controller.ts`, `reports.service.ts`, `report-csv.ts`; tests beside them and in `apps/api/test/bill.int.test.ts` |
| The daily report's screen (ADR-074, P5-T05.b) | `apps/console/src/app/(owner)/r/[rid]/reports/page.tsx`, `apps/console/src/components/reports/*`, rules `apps/console/src/lib/daily-report.ts`, `reports.server.ts`; tests `daily-report.test.ts`, `e2e/console.report.spec.ts` |
| The group ordering suite (ADR-068, P4-T14, P5-T06) | `e2e/console.group.spec.ts` (1, 2, 3, 5, 7, 8, 9), `e2e/console.group-bill.spec.ts` (6), shared `e2e/group-helpers.ts`; 4 in `e2e/diner.table.spec.ts`, 10 in `e2e/console.floor-table.spec.ts`; CI jobs `e2e-smoke` and `e2e-group` |
| Phase 5 acceptance audit | `docs/ACCEPTANCE_P5.md` |
| Security review of Phase 5 | report `docs/SECURITY_REVIEW_P5.md`; values cut from logs `withoutQueryValues` in `packages/config/src/logging/index.ts`, `scrubEvent` in `src/observability/index.ts`; `apps/api/src/billing/bill-limit.ts` (`takeChange`); migration `0025_payments_append_only.sql`; `holdsCardNumber` in `packages/shared/src/ordering/bill.ts`; `pdfText` in `apps/api/src/common/pdf-fonts.ts`; its tests carry the finding's number |
| Security review of Phase 6 | report `docs/SECURITY_REVIEW_P6.md`; `csvRows` in `packages/shared/src/imports/csv.ts`, `KnownNames` in `merge.ts`, `IMPORT_MAX_DRAFT_DISHES` in `draft.ts`; `Glossary` in `packages/ai/src/translate/translate-texts.ts`; `readAgain` and `@Replayed()` in `apps/api/src/idempotency/`; `cutQueryValues` in `packages/config/src/logging/index.ts`, used by `apps/worker/src/processors/reporting-worker-host.ts` |
| Phase 5 demo screens (en and ar) | made by CI on every pull request by scenario 6, artifact `demo-screens-bill`, 14 days |
| The phone's Bill tab (ADR-070, P5-T02.b) | `apps/diner/src/lib/table-bill.ts` (the calls, `TableBillStore`, the cards), `lib/use-table-bill.ts`, `components/bill-tab.tsx`, `components/pay-for-sheet.tsx`; exact running totals `runningTotals` in `lib/table-sheet.ts`; the call sheet's way in `offerBill` / `showBill` in `lib/call-store.ts`; tests `table-bill.test.ts`, `table-sheet.test.ts`, `e2e/diner.bill.spec.ts` |
| Diner lookups and device cookie (ADR-049) | `apps/api/src/public/public-resolve.controller.ts` and `public-resolve.service.ts` (pointer cache), `diner-device-cookie.ts`, the device hook in `apps/api/src/app.factory.ts`; `packages/db/src/public-resolve-queries.ts`, migration `0013_public_table_lookup.sql`; `packages/shared/src/dto/public.ts`, `open-status.ts`; the diner's `apps/diner/src/lib/api.server.ts`; tests `apps/api/test/public-resolve.int.test.ts` |
| Approved Phase 2 plan and design decisions | `docs/plans/phase-02-plan.md` |
| Approved Phase 1 plan and design decisions | `docs/plans/phase-01-plan.md` |
| Decisions made so far | `docs/DECISIONS.md` (ADR-001 to ADR-081 written, ADR-038 so far for categories, stations and dishes, ADR-039 for the fingerprint, the reconcile helper, the allergen API and the allergen screens; ADR-044 for the team API and its screens) |
| Detailed per-task log, "Needs owner" | `docs/PROGRESS.md` |
| Database: schema, migrations, RLS, tenant helpers, test DB | `packages/db/src/schema/*`, `packages/db/drizzle/*`, `packages/db/sql/bootstrap-roles.sql`, `packages/db/src/tenant.ts`, `packages/db/src/testing/*` |
| Auth server (Better Auth bridge, sessions, PIN-session gate) | `apps/api/src/auth/*` |
| Permissions and the guard | `packages/shared/src/permissions.ts`, `apps/api/src/authz/*` |
| Staff devices, PINs, PIN switch | `apps/api/src/staff/*`, `packages/db/src/staff-queries.ts`, `packages/db/src/repositories/staff-devices.ts` |
| Team management (role change, removal, withdraw an invitation, a tablet's members) | `apps/api/src/organizations/members.{controller,service}.ts`, `withdraw` in `invitations.{controller,service}.ts`, `members` in `apps/api/src/staff/pin-switch.service.ts` and `staff-devices.controller.ts`; `packages/db/src/team-queries.ts`; DTOs `updateMemberSchema`, `memberChangeSchema` (`dto/organizations.ts`), `deviceMembersSchema` (`dto/staff.ts`); tests `apps/api/test/team.int.test.ts`, `packages/shared/src/dto/team.test.ts` |
| Team screens and the tablet's PIN switch (console) | `apps/console/src/app/(owner)/r/[rid]/team/page.tsx`, `apps/console/src/components/team/*` (`team-editor.tsx`, `member-dialogs.tsx`, `device-dialogs.tsx`, `pin-switch.tsx`, `use-team-api.ts`, `use-remembered-device.ts`), `apps/console/src/app/(auth)/switch/page.tsx`; rules and forms in `apps/console/src/lib/team.ts` (tests `team.test.ts`); browser test `e2e/console.team.spec.ts` |
| Super admin (`/v1/admin/orgs`, Bull Board) | `apps/api/src/admin/*`, `packages/db/src/admin-queries.ts` |
| Organisations, invitations, restaurants | `apps/api/src/organizations/*`, `apps/api/src/restaurants/*`; settings rules in `packages/shared/src/dto/restaurants.ts`, `opening-hours.ts`, `theme.ts`; `packages/db/src/repositories/restaurants.ts` |
| Audit log | `apps/api/src/audit/*` (`AuditService`, IP hash and redaction in `audit-state.ts`), `packages/db/src/audit-queries.ts` |
| Outbox and realtime | `apps/api/src/outbox/*`, `packages/db/src/outbox-queries.ts`, `packages/shared/src/realtime.ts` (rooms, envelope), `packages/shared/src/realtime-publisher.ts` (Redis emitter), worker `apps/worker/src/outbox/*`, migration `packages/db/drizzle/0006_outbox_dispatch.sql` |
| Mail | `packages/mail`; worker processor `apps/worker/src/processors/notify-email.processor.ts` |
| Uploads (assets) | `packages/storage` (port, S3 and memory adapters); `apps/api/src/assets/*`, `apps/api/src/storage/storage.module.ts`; rules in `packages/shared/src/dto/assets.ts`; `packages/db/src/repositories/assets.ts`; tests `apps/api/test/assets.int.test.ts`, `packages/storage/src/s3.int.test.ts` |
| Upload screen and pictures (console) | `apps/console/src/components/uploads/` (`image-upload.tsx`, `use-upload.ts`, `asset-picture.tsx`), `apps/console/src/lib/uploads.ts` (browser checks, upload and wait, problem messages), `apps/console/src/lib/images.ts`; logo and cover in `apps/console/src/components/settings/images-section.tsx`; attaching in `apps/api/src/assets/asset-images.service.ts`; tests `e2e/console.uploads.spec.ts`, `apps/api/test/restaurants.int.test.ts` |
| Seed photos | `infra/seed-assets/` (generated by `pnpm --filter @radd/worker seed-photos`, code in `apps/worker/src/images/seed-photos.ts`), copied by `packages/db/src/seed/photos.ts` |
| Image processing (worker) | `apps/worker/src/processors/image-process.processor.ts`, `apps/worker/src/images/` (`process-image.ts`: sharp settings, widths, thumbhash; `file-signature.ts`: byte checks), `apps/worker/src/storage/storage.module.ts`; tests `apps/worker/test/image-process.int.test.ts`, `packages/db/src/assets.int.test.ts` |
| Allergen workflow (API) | rules `allAllergensSet`, `allergenConfirmationStands` in `packages/shared/src/allergens.ts`; DTOs `packages/shared/src/dto/allergens.ts`; `MenuAllergensRepository` and `reconcileAllergenConfirmation` in `packages/db/src/repositories/menu-allergens.ts`; `apps/api/src/menu/menu-allergens.{controller,service}.ts`, suggestion stub `allergen-suggestions.ts`; tests `apps/api/test/menu-allergens.int.test.ts`, `packages/db/src/repositories/menu-allergens.int.test.ts` |
| Allergen screens (console) | drawer tab `apps/console/src/components/allergens/dish-allergens.tsx`, matrix `allergen-matrix.tsx` and page `apps/console/src/app/(owner)/r/[rid]/allergens/page.tsx`, shared dialog `confirm-allergens-dialog.tsx`, saving `use-allergen-saver.ts`, API hooks `use-allergens-api.ts`; screen logic `apps/console/src/lib/allergens.ts` (states, cycle, grid moves, refusal messages) and `basisChanges`/`basisDiffers` in `apps/console/src/lib/menu-items.ts`; icons `packages/ui/src/components/allergen-icons.tsx`; tests `apps/console/src/lib/allergens.test.ts`, `e2e/console.allergens.spec.ts` |
| Publishing and preview (console) | bar `apps/console/src/components/publish/publish-bar.tsx` (on the menu and allergens pages), `publish-dialog.tsx`, `preview-dialog.tsx`, `publishing-sheet.tsx` (versions and open links), API hooks and the draft-changed middleware `use-publish-api.ts`; logic `apps/console/src/lib/publish.ts`, loader `publish.server.ts`; tests `apps/console/src/lib/publish.test.ts`, `e2e/console.publish.spec.ts` |
| Live availability (86, public answer, event) | `apps/api/src/availability/live-availability.ts` (Valkey copy and generation, event), the switches in `apps/api/src/menu/menu-items.service.ts` and `modifier-groups.service.ts`, the public route in `apps/api/src/public/public-menu.controller.ts`; `packages/shared/src/menu/availability.ts` (contract, resolver), `isWithinSchedule` in `menu/schedule.ts`, the event in `realtime.ts`; `packages/db/src/public-availability-queries.ts`, migration `0012_public_availability.sql`; tests `apps/api/test/availability.int.test.ts` |
| Tables, areas and QR codes (API, PDF) | tokens and URLs `packages/shared/src/tables.ts` (`generateQrToken` in `node.ts`), DTOs `packages/shared/src/dto/tables.ts`; `packages/db/src/repositories/dining.ts`; `apps/api/src/tables/*` (`qr-svg.ts`, `qr-pdf.ts`, fonts in `apps/api/assets/fonts/`); the logo's PNG copy `apps/worker/src/processors/logo-png.processor.ts`, `apps/worker/src/images/logo-png.ts`; tests `apps/api/test/tables.int.test.ts`, `apps/worker/test/image-process.int.test.ts` |
| Tables screens (console) | `apps/console/src/app/(owner)/r/[rid]/tables/page.tsx`; `apps/console/src/components/tables/*` (grid `tables-editor.tsx`, `table-sheet.tsx`, `area-dialogs.tsx`, `table-dialogs.tsx`, `print-dialog.tsx`, `use-tables-api.ts`); rules `apps/console/src/lib/tables.ts` (+ `tables.server.ts`, `tables.test.ts`); the tent's fixed words `TENT_TEXT` in `packages/shared/src/tables.ts`; E2E `e2e/console.tables.spec.ts` |
| Menu preview page (diner) | `apps/diner/src/app/preview/[token]/page.tsx`, logic `apps/diner/src/lib/preview.ts`, headers `PREVIEW_HEADERS` in `apps/diner/next.config.ts`; tests `apps/diner/src/lib/preview.test.ts`, `src/next-config.test.ts` |
| Menu editor: categories and kitchen stations | rules and schedule `packages/shared/src/menu/`, DTOs `packages/shared/src/dto/menu.ts`; `packages/db/src/repositories/menu-categories.ts`, `kitchen-stations.ts`; `apps/api/src/menu/*`; console page `apps/console/src/app/(owner)/r/[rid]/menu/page.tsx`, components `apps/console/src/components/menu/`, form logic `apps/console/src/lib/menu-categories.ts`; tests `apps/api/test/menu.int.test.ts`, `e2e/console.menu.spec.ts` |
| Restaurant setup screens | `apps/console/src/app/(auth)/onboarding/restaurant/*` (create), `apps/console/src/app/(owner)/r/[rid]/settings/page.tsx` and `apps/console/src/components/settings/*`; form logic in `apps/console/src/lib/restaurant-settings.ts` |
| Menu layout setting (ADR-050) | column `restaurants.menu_layout` (migration `0014_menu_layout.sql`); `MENU_LAYOUTS`, `restaurantMenuLayoutSettingsSchema` in `packages/shared/src/dto/restaurants.ts`; snapshot field and `snapshotMenuLayout` in `packages/shared/src/menu/snapshot.ts`, diff `layout` in `diff.ts`; console `components/settings/menu-layout-section.tsx` and the line in `components/publish/publish-dialog.tsx`; tests `apps/api/test/restaurants.int.test.ts`, `apps/api/test/publish.int.test.ts`, `e2e/console.settings.spec.ts` |
| Diner menu page (ADR-050, P3-T02.b) | `apps/diner/src/components/menu-view.tsx` (the page), `menu-header.tsx` (cover, logo, name, status, language switch), `category-tabs.tsx` (sticky tabs, scroll-spy, `?c=`), `menu-picture.tsx`; rules `apps/diner/src/lib/menu-page.ts` (`menuPageView`, `categoryHref`, `pickActiveSection`, `languageOptions`), images `lib/images.ts`; tests `menu-page.test.ts`, `images.test.ts`, `e2e/diner.layout.spec.ts` |
| Dish rows, unavailable state, footer (ADR-050, P3-T02.c) | `apps/diner/src/components/dish-row.tsx`, `closed-category.tsx`, `menu-footer.tsx`, `notice-page.tsx` (pages `app/privacy`, `app/allergen-notice`); rules `apps/diner/src/lib/menu-availability.ts` (`menuAvailability`, `scheduledAvailability`, `dishState`, `scheduleLines`); tag icons `packages/ui/src/components/dish-tag-icons.tsx`; default language `lib/locale-source.ts`, `proxy.ts` (`x-radd-path`), `i18n/request.ts`; tests `menu-availability.test.ts`, `locale-source.test.ts`, `e2e/diner.rows.spec.ts` and its reference pictures, `scripts/visual-references.mjs` |
| Dish sheet and dish page (ADR-052, P3-T04.a) | sheet over the menu `apps/diner/src/app/@sheet/(.)r/[slug]/d/[dishId]/page.tsx` (plus `@sheet/default.tsx`, `@sheet/[...rest]/page.tsx`, the `sheet` slot in `app/layout.tsx`), `components/dish-sheet.tsx` (dialog, back on close, focus to the row); the page `app/r/[slug]/d/[dishId]/page.tsx`; shared content `components/dish-details.tsx`, choices and live price `components/dish-choices.tsx`; data `lib/dish-data.server.ts` (`loadDish`), `lib/dish-detail.ts` (`dishDetail`), `lib/dish-link.ts`; option rules `packages/shared/src/menu/selection.ts` (`validateOptionSelection`, `defaultSelection`, `toggleOption`, `selectionPrice`, `optionGroupRule`), `sumMinor` in `packages/shared/src/money/money.ts`; tests `selection.test.ts`, `dish-detail.test.ts`, `e2e/diner.dish.spec.ts` |
| Dish allergens, bottom button, sold-out rule (ADR-052, P3-T04.b) | allergen section `apps/diner/src/components/dish-allergens.tsx` (sheet, dish page, folded in the Preview's rows), option impact lines in `components/dish-choices.tsx` with `optionImpact` in `lib/dish-detail.ts`; bottom button rule `lib/dish-cta.ts` (`dishCta`, `PHASE_3_FEATURES`); required choice run out `unfillableRequiredGroups`, `requiredChoiceSoldOut` in `packages/shared/src/menu/selection.ts`, applied in `menuAvailability(answer, snapshot)`; sheet slide keyframes in `packages/ui/src/styles/tokens.css`, classes in `packages/ui/src/components/sheet.tsx`; tests `selection.test.ts`, `menu-availability.test.ts`, `dish-cta.test.ts`, `dish-detail.test.ts`, `e2e/diner.dish.spec.ts` |
| Menu search (ADR-054, P3-T05.a) | matching `packages/shared/src/search/` (`normalize.ts`, `arabizi.ts`, `synonyms.ts`, `search.ts`: `buildSearchIndex`, `searchMenu`, `highlightParts`), exported as `@radd/shared/search`; the diner's `apps/diner/src/components/menu-search.tsx` (provider, field, results), `dish-row-view.tsx` (row shared with results), dish list `lib/menu-search.ts` (`menuSearchDishes`), the bar in `category-tabs.tsx` and CSS in `app/globals.css` (`[data-search-bar]`), `searchResultLinkId` in `lib/dish-link.ts`; tests `normalize.test.ts`, `search.test.ts`, `menu-search.test.ts`, `e2e/diner.search.spec.ts` |
| Menu filters (ADR-054, P3-T05.b; ALLERGEN_SAFETY §4) | rules `packages/shared/src/search/filters.ts` (`filterFacts`, `allergenFit`, `filterMenu`, `parseMenuFilters`, `menuFilterParams`, `priceSliderRange`); the diner's chips and results in `apps/diner/src/components/menu-search.tsx` (`MenuFilterChips`), options in `lib/menu-filters.ts`, facts on each dish from `lib/menu-search.ts`, CSS `[data-filters]` in `app/globals.css`; tests `filters.test.ts` (shared), `packages/db/src/seed/filters.test.ts` (Beit Tayta), `menu-filters.test.ts`, `e2e/diner.filters.spec.ts` |
| Menu analytics on the phone (ADR-056, P3-T07.b) | queue `apps/diner/src/lib/analytics.ts` (`MenuEventQueue`, `localStorage` key `radd:menu-events`) and its browser wiring `analytics.client.ts` (`menuEvents()`: every 10 s, on hide and on leaving); events `components/menu-analytics.tsx` (`MenuAnalytics` around `MenuView`, `useCategoryViewEvent` in `category-tabs.tsx`, `useSearchEvent` and `useFilterEvent` in `menu-search.tsx`, `DishViewEvent` in `dish-details.tsx`); tests `apps/diner/src/lib/analytics.test.ts`, `e2e/diner.analytics.spec.ts`, the scan in `e2e/diner.menu.spec.ts`; the e2e helper `watchMenuEvents` in `e2e/diner-helpers.ts` |
| Menu analytics ingest and flush (ADR-056, P3-T07.a) | rules and stream record `packages/shared/src/analytics.ts`; route `apps/api/src/analytics/` (`menu-events.controller.ts`, `menu-events.service.ts` with the Lua dedupe-and-append script, `menu-event-scopes.ts`, `beacon-body.ts` for `text/plain`); queries `packages/db/src/menu-events-queries.ts`, migration `0015_menu_events_partitions.sql`; flush `apps/worker/src/analytics/` (`menu-events-flusher.ts`, `events-flush.processor.ts`, `events-flush.module.ts`); tests `packages/shared/src/analytics.test.ts`, `apps/api/test/events.int.test.ts`, `apps/worker/test/events-flush.int.test.ts` |
| Offline menu and home screen (ADR-055, P3-T06) | service worker `apps/diner/sw/sw.ts` (bundled by `apps/diner/scripts/build-sw.mjs` into `public/sw.js`, git-ignored), saving rules `apps/diner/src/lib/saved-menus.ts` (`planSave`, `forgetUrl`, `isSavablePath`, `injectSavedAt`); the page's request `components/save-for-offline.tsx` (from `menu-view.tsx`), registration `components/service-worker-setup.tsx`; offline check `lib/connectivity.ts` and `connectivity.client.ts`, banner `components/offline-banner.tsx`, saved-menu line in `dish-allergens.tsx` and `menu-search.tsx` with CSS `[data-saved-note]` in `app/globals.css`; offline page `app/offline/page.tsx` with `components/saved-menus-list.tsx`; manifest `app/r/[slug]/manifest.webmanifest/route.ts` with `lib/manifest.ts`; tests `saved-menus.test.ts`, `connectivity.test.ts`, `manifest.test.ts`, `e2e/diner.offline.spec.ts` |
| Live floor and staff decisions (ADR-064, P4-T09.a) | API `apps/api/src/floor/*`, queries `packages/db/src/floor-queries.ts`, rules `packages/shared/src/ordering/floor.ts`; console page `apps/console/src/app/(staff)/floor/page.tsx`, `components/floor/*`, `lib/floor.ts`, `lib/floor.server.ts`, `lib/chime.ts`, the tablet relay routes `app/v1/restaurants/[rid]/{live,rounds,session-items}`; tests `apps/api/test/floor.int.test.ts`, `packages/shared/src/ordering/floor.test.ts`, `apps/console/src/lib/floor.test.ts`, `e2e/console.floor.spec.ts` |
| A table's detail for staff (ADR-064, P4-T09.b) | API `apps/api/src/floor/table-detail.*`, queries `packages/db/src/table-detail-queries.ts`, rules `packages/shared/src/ordering/table-detail.ts`; console page `apps/console/src/app/(staff)/floor/sessions/[sid]/page.tsx`, `components/table-detail/*`, `lib/table-detail.ts`, the tablet relay routes `app/v1/restaurants/[rid]/{live/menu,sessions,session-items/[id]/{move,shares,void}}`; tests `apps/api/test/table-detail.int.test.ts`, `packages/shared/src/ordering/table-detail.test.ts`, `apps/console/src/lib/table-detail.test.ts`, `e2e/console.floor-table.spec.ts` |
| Kitchen display (ADR-064, P4-T10) | API `apps/api/src/kitchen/*`, queries `packages/db/src/kitchen-queries.ts`, rules `packages/shared/src/ordering/kitchen.ts`; console page `apps/console/src/app/(kitchen)/kitchen/page.tsx`, `components/kitchen/*`, rules `lib/kitchen.ts`; the floor's `components/floor/ready-panel.tsx`; tests `apps/api/test/kitchen.int.test.ts`, `e2e/console.kitchen.spec.ts` |
| The session's life (ADR-065, P4-T12) | rules `packages/shared/src/ordering/lifecycle.ts`, queries `packages/db/src/session-lifecycle-queries.ts`, migration `0021_session_housekeeping.sql`; API `leave`, `removeByHost`, `feedback`, `exitPerson` in `apps/api/src/sessions/sessions.service.ts`, `removePerson` and `close` in `apps/api/src/floor/table-detail.service.ts`; worker `apps/worker/src/sessions/*`; diner `components/table-ordering.tsx` (`ThankYouView`), `components/table-bar.tsx` (`LeaveTable`, `RemovePerson`), `lib/table-join.ts`, `lib/table-actions.ts`; console `components/table-detail/table-dialogs.tsx` (`CloseDialog`, `RemoveDialog`), relay `app/v1/restaurants/[rid]/sessions/[sid]/{close,participants/[pid]/remove}`; tests `apps/api/test/session-lifecycle.int.test.ts`, `apps/worker/test/sessions-housekeeping.int.test.ts`, `packages/shared/src/ordering/lifecycle.test.ts`, `e2e/console.floor-table.spec.ts` |
| Waiter calls (ADR-065, P4-T11) | rules `packages/shared/src/ordering/calls.ts`, queries `packages/db/src/waiter-call-queries.ts`; API `apps/api/src/sessions/public-waiter-calls.controller.ts`, `waiter-calls.service.ts`, `call-limit.ts`, staff's `apps/api/src/floor/waiter-calls.service.ts`; console `components/floor/calls-panel.tsx`, relay `app/v1/restaurants/[rid]/waiter-calls/[id]/{ack,resolve}`; diner `components/call-staff-{button,sheet}.tsx`, `allergy-call-button.tsx`, `lib/call-{store,staff}.ts`; tests `apps/api/test/waiter-calls.int.test.ts`, `packages/shared/src/ordering/calls.test.ts`, `apps/diner/src/lib/call-staff.test.ts`, `e2e/console.floor.spec.ts` |
| Console account pages and shells | `apps/console/src/app/(auth)`, `(owner)`, `(staff)`, `(kitchen)`, `(admin)`; gates in `apps/console/src/lib/session.server.ts` |
| Integration test patterns | `apps/api/test/*.int.test.ts`, `apps/api/test/support/*` |
| Demo seed (Beit Tayta) | `packages/db/src/seed/*` (`data.ts` is SEED_DATA as code; `run.ts` writes it; `main.ts` is `pnpm db:seed`), export `@radd/db/seed` |
| Browser tests | `e2e/*.spec.ts` (shared console helpers in `e2e/console-helpers.ts`; seeded roles in `console.roles.spec.ts`), `playwright.config.ts` |
| Phase 1 security review (findings, requests, real outputs) | `docs/SECURITY_REVIEW_P1.md` |
| Phase 1 demo screens (en, ar) | `docs/demo/phase-01/` |
| Phase 2 acceptance audit (every plan line checked) | `docs/ACCEPTANCE_P2.md` |
| Phase 2 demo screens | made by CI on every pull request: `e2e/console.demo.spec.ts` (`@demo-screens`), artifact `demo-screens-console` on the PR's CI run, 14 days |
| Phase 3 acceptance audit (every plan line checked) | `docs/ACCEPTANCE_P3.md` |
| Phase 3 demo screens (the diner, en and ar) | made by CI on every pull request: `e2e/diner.demo.spec.ts` (`@demo-screens`, projects `mobile-en` and `mobile-ar`), artifact `demo-screens-diner`, 14 days |
| Per-session prompts | `docs/sessions/` (01–06, done; from P2-T01 on the universal prompt in §0 is enough) |
| Agent setup without Docker | `infra/scripts/agent-env.sh`, `infra/scripts/agent-services.sh` (PostgreSQL, Redis, SeaweedFS), `infra/scripts/mail-catcher.mjs` |

## 9. Docs debt (clear it in the task that touches the area)

- ~~The authorisation matrix had no rows for the P2-T05 and T06 routes~~ (added in the security
  review of Phase 2, which also made the matrix fail when any route lacks a row).
- The Phase 1 docs pass (2026-11-26) wrote ADR-023 to ADR-027, ADR-029, ADR-030 and
  ADR-032, the missing PROGRESS rows, and the API.md, ARCHITECTURE, DATA_MODEL, DEPLOYMENT,
  IMPLEMENTATION_PLAN, CLAUDE §5 and OWNER_CHECKLIST corrections. Add here anything a session
  leaves undone.

## 10. Known risks, not yet addressed

- **New with the AI limit for each restaurant** (ADR-075, its last section):
  - **The $5 are for an organisation:** branches of one owner share them.
  - **The $20 for all suit a few restaurants.** Raise `AI_MONTHLY_BUDGET_USD` as restaurants join.
  - **A long handwritten menu may not fit** (about 20 such pages by estimate). An import that meets the limit half way ends, and the
    pages it had read are not used. Look at the measured cost after the paid run, and at keeping what was read if it happens in the pilot.
- **New in the docs pass of Phase 6** (from `docs/ACCEPTANCE_P6.md`):
  - **No real AI call has been made in the whole phase.** How well AI reads, translates and finds allergens, how long a page takes
    and what it costs are unknown until the paid run and the owner's first real menu.
  - **The API image is at 248 MB of 250.** The Phase 7 plan must make room before the chat's library goes in.
  - **A phone cannot upload to a local demo:** `pnpm dev:infra` opens the file storage to the computer itself only, and takes uploads
    from `localhost` pages only. So photos go to the computer first (`OWNER_CHECKLIST.md` §8, P6). Staging will have neither limit.
    If the owner wants to import from the phone before staging, make both settings of `infra/docker-compose.dev.yml` configurable.
  - **Three tests hold a time limit on purpose** (`csv.test.ts`, `merge.test.ts`, `translate-texts.test.ts`: code that must not hold the
    worker up). The last one failed twice on busy CI machines (CI 670 and 672, 3.0 and 2.6 s of 2.5 s) and has 5 s now; the slow code it guards against takes
    over 8 s. If one fails again, compare with the old code before giving it more.
  - **The code scan has two checks on a pull request:** `analyze` says that it ran, `CodeQL` whether it found anything new. The second is
    not in the list of workflow runs: read it with `gh api repos/assemabdelmalak/demo/commits/<sha>/check-runs`.
- **New in the security review of Phase 6** (details in `docs/SECURITY_REVIEW_P6.md`):
  - **One worker process does the heavy work and passes on live events.** The three ways found to hold it up are closed, but a new
    slow step would stop every restaurant's live orders again. P10: a second process for the outbox, or a watch on how long the
    worker is held up.
  - **Valkey has no room to spare by design:** it never throws anything away, so when it is full writes fail for everybody. P10: an
    alarm on its memory.
  - **The 1,000-dish limit is for adding by hand.** A menu that prints more is read whole.
- **New in P6-T04.b:**
  - **How good the translations are is still unknown.** Every test uses the stand-in. The paid run measures reading, not
    translating: read a first real translation with the owner before a restaurant relies on it.
  - **Publishing does not ask about unchecked translations.** The marks show on the menu page only; diners see a machine's words
    like any others, as before (ADR-079).
  - **Two people who save the glossary at the same moment:** the later list stands, without a word to the first.
  - **A text that says "nut-free" stays in the count of missing ones** until somebody types it; the message after a run says why.
  - **Not tried on a real phone.**
  - **Scenario 9 of the group suite came back** (an old tab of a closed table, tablet in Arabic; CI 663, first in CI 644): the first
    try saw the same `400 (Bad Request)` in a phone's console, and the second passed. Everything on the screen was right. The log does not
    name the address that answered; a guess, not checked: Socket.IO's polling, which answers `400` to a connection id the server has
    let go of. The next session that touches the group suite should make the helper record it, then find the
    reason; do not allow the `400`.
- **New in P6-T03.c:**
  - **No undo.** Dishes added by mistake are deleted one by one on the menu page. They are hidden until somebody shows them.
  - **"Spicy" is written as 2 of 3,** whatever the kitchen means by it, and every group of extras is called **Extras**. The owner
    can change both; nothing on the summary says so.
  - **The settings page asks for the whole menu** to know whether it is empty. With a very large menu, ask for less.
- **New in P6-T03.b:**
  - **Not tried on a real phone, nor with a real menu's photo.** The stand-in's photos are two colours. Look on the S24
    whether small print can be read at 200 to 400 %, whether pinching feels right (the page zooms, not the photo), and
    whether the photo leaves enough room for the dishes.
  - **Accepting is quick.** The page button is one tap for all clear dishes, and a wrong price nobody flagged goes with
    them. The paid run says how often that happens; if too often, ask for a tap a dish on such pages.
  - **Every change sends the whole draft back.** With 600 dishes that is a few hundred KB a tap; on a slow connection
    the next tap waits for it.
  - **Three things no browser test has seen,** because the stand-in never makes them: the list of dishes only the second check
    saw, the button **Fill in with AI**, and "this page couldn't be read again". Look at them in the paid run's drafts.
- **New in P6-T03.a:**
  - **Not tried on a real phone.** The browser tests use Chromium at a phone's size. Try an iPhone (Safari) and an older
    Android: taking several photos in a row, a HEIC photo from the library, turning a 48-megapixel photo, a scanned PDF.
  - **A phone short of memory can close the tab while its camera is open,** and the pages chosen so far are gone (they are
    only in the tab until they are sent). If it happens in the pilot, keep them in the browser's own storage.
  - **30 pages from a slow phone:** a PDF is drawn one page after another, which takes longer on a phone than was seen here. The
    page says which one it is at.
  - **Uploads of an import that was never started** stay for 7 days, as ADR-076 says.
- **New in P6-T05:**
  - **How many allergens AI finds is not measured.** The stand-in only finds the words of our own list. Read the first
    real answers in full against dishes whose recipe is known, and look at what it misses before what it overdoes. A test
    set with a bar, like the import's, would settle it; the owner's paid run could carry it.
  - **A list invites trust.** An owner may accept the suggestions and set all else to "Not present" without thinking. The
    hint, 14 separate choices and the confirmation's sentence stand against it. If owners rush in the pilot, ask them
    about the likeliest missed ones before confirming.
  - **The options of a dish** ("extra cheese") get no suggestions.
  - **Two browser tests failed once and passed on their retry in CI 644,** both green in CI 640 and 643 and not touched
    here: scenario 9 of the group suite (a phone logged an unexpected `400` in `console.group.spec.ts`) and the kitchen
    display (it chimed for two tickets where the test counts one, `console.kitchen.spec.ts`). If either comes back, look for
    the reason; do not raise the limits.
  - **A run that is still going when the page is left** goes on; coming back shows its suggestions, not its progress.
- **New in P6-T04.a:**
  - **How good the translations are is not measured.** The stand-in answers with a short list of words. The checks catch
    dangerous answers, not clumsy ones; the mark "machine" asks for a person's look. Read the first real ones in full.
  - **Claims are found by words** in three languages, as in P6-T02.b: an unusual wording can slip through, and an innocent
    one can be refused and stays empty.
  - **A machine translation can be published without anyone reading it:** nothing stops a publish. P6-T04.b shows the
    marks and the list; publishing still says nothing (P6-T04.b, changeable).
  - **The state of a translation lives in the queue for a day.** If Valkey is emptied, the answer is `404`; what was written
    stays on the menu.
- **New in P6-T02.c:**
  - **An overlap can show a dish twice.** When a page is photographed twice and its description is read a little
    differently, both stay, flagged. That is on purpose: joining too much would lose a dish.
  - **A heading cut off at the top of a page** makes its dishes go on with the category of the page before. The owner can
    move them; nothing flags it.
  - **"Under 10,000 pounds means thousands"** holds at today's prices. If the pound is changed (new notes, zeros
    dropped), `THOUSANDS_BELOW_LBP` in `draft.ts` must change too.
  - **The whole draft is sent after every change:** some 100 KB for 120 dishes before compression. If the review feels slow
    on a phone (P6-T03.b), send only what changed.
- **New in P6-T06:**
  - **How well it reads is still unknown.** The tests are built and pass with a simulated reader, which measures only our
    own code. Prompts, limits (a fifth unclear, five times the middle price, the likeness of names) and costs are
    first tries until the paid run. What is built meanwhile may have to change after it.
  - **The samples are drawn, not photographed.** Real tables are darker, greasier and more creased, and a handwriting
    font is not handwriting: a pass on them is needed and not enough. Photos of real menus are the owner's to give.
  - **On difficult menus 1 % is one dish** (101 dishes): one unlucky price decides. Read the list in the report, not
    only the verdict.
  - **Extras have no second reader** (see the notes in §3).
- **New in P6-T02.b:**
  - ~~**An import whose pages are all read stays `processing`**~~: the draft is made since P6-T02.c.
  - **Two readers can make the same mistake.** Then nothing is flagged; the person beside the photo is the last
    check, and P6-T06 measures how often it happens.
  - **A person's name, or a phone number in words, is not recognised** and would be stored with the page for its 30
    days. The model is told to leave them out.
  - **Claims are found by words** in English, Arabic and French. An unusual wording can slip through, and an
    innocent line can be flagged.
  - **When the limit is reached in the middle of an import, it ends** and its unread pages are not read later: the
    owner starts another one with new uploads. Reading a page again (P6-T02.c) works only on an import with a draft.
- **New in P6-T02.a:**
  - ~~**Jobs wait for P6-T02.b**~~: pages are read since P6-T02.b.
  - **"30 days" is up to 31,** since the deletion runs once a day at 03:00 UTC, and database backups keep a deleted
    draft for as long as the backups are kept. Say so in the privacy notice (P10).
  - **An import that keeps failing to delete** is in the worker's log and Sentry every day, and nowhere on a screen.
  - **A very long picture** (a stitched screenshot, 1,080 × 7,000) is scaled to 2,576 px and may be too small to
    read; only the original's short edge is checked. P6-T02.b's flag `hard_to_read` should catch it.
  - **An older fault, not from this task:** `409 ASSET_NOT_READY` for a dish photo puts the photo's state in a field
    named `status`, which the HTTP status overwrites (`asset-images.service.ts`). No screen reads it.
- **New in P6-T01.b:**
  - **The limit is counted in each database by itself.** A laptop, staging, production and the accuracy tests do
    not see each other's spending. The spend limit in the Anthropic Console is the one over all of them.
  - **The prices are a copy** of Anthropic's list of 2026-12-28. If Anthropic raises one, the limit counts too
    little until `prices.ts` is changed; compare with the Console's bill in P6-T06 and in P10.
  - **Close to the limit a call can be refused that would have fitted,** because the most it can cost is set
    aside (about $0.20 for a page), and other running calls hold theirs.
  - **Switching AI off for one restaurant's organisation is SQL** until Phase 9 has a screen (DEPLOYMENT §4).
- **New in P6-T01.a:**
  - **No real AI call has been made.** Requests, stops and errors follow Anthropic's documentation and its
    library, tested against a faked API. The first real call is P6-T06, with the owner's key.
  - ~~**Nothing limits the spending yet**~~: the monthly limit is in since P6-T01.b.
  - **A request sent again after a broken connection may be billed twice** and is counted once: the library
    resends it by itself. The spend limit in the Anthropic Console is the backstop.
  - ~~**`e2e-smoke (console)` is the longer half**~~ (it took 24 of its 30 minutes): two parts since the docs pass of Phase 6,
    `console-menu` 13 minutes and `console-service` 12. When one nears 25, move a spec file to the other or make a new part.
- **New in the Phase 6 plan:**
  - **The API image has little room left** (2 MB since the security review of Phase 6). Phase 6 keeps the AI library (about 23 MB unpacked) in
    the worker. Phase 7's chat runs in the API, so its plan must make room first.
- **New in the Phase 5 docs pass** (from `docs/ACCEPTANCE_P5.md`):
  - **A closed table stays closed.** Nobody can correct a payment recorded wrongly once its table is closed:
    the bill, the receipts and the day's report keep it. Opening a closed table again is not built.
  - **Not tried by hand yet:** a real receipt printer, WhatsApp on a real phone, four real phones.
    Whish is recorded in tests through the API; the browser tests tap Card, the same form.
- **New in the security review of Phase 5** (details in `docs/SECURITY_REVIEW_P5.md`):
  - ~~**M1 is still on `master`** until the phase's PR merges~~: merged with Phase 5 on 2026-12-26.
  - **L6:** anyone holding a table's code can join and ask for its bill, which stops a table that orders
    together until staff open it again, and as host change the split. Today: remove the person or print a new
    code. P10, with L2 of the Phase 4 review.
  - ~~**L7:** a failed job's error stays in the queue with the database's own words, values included~~: closed by the
    security review of Phase 6 (its L1), on `master` with the phase's PR.
  - **L8:** closed bills keep diners' first names with no end date. P10, with the privacy notice.
  - **An error logged by its name and message alone prints as `[object Object]`** (`errorFields` in
    `apps/worker/src/analytics/menu-events-flusher.ts`, the sign-in library's logger): nothing leaks, but the
    line does not say what went wrong.
  - **A card number is looked for only in a card payment's reference,** and one 16-digit number in ten
    that is no card is refused there.
- **New in P5-T06:**
  - ~~**`e2e-smoke` takes about 20 to 22 of its 30 minutes**~~ (235 tests): split in two halves in P6-T01.a.
  - **A phone whose live connection is refused for another reason stays as it is:** when the check could
    not be made (`UNAVAILABLE`) or it connected too often (`RATE_LIMITED`), the phone does not try again
    by itself until its page is loaded again. Read in the code, not seen happen; it is older than this
    task. P10's work on bad networks can add a slow retry.
- **New in P5-T05.b:**
  - **The report does not follow the tables live:** it is right when it opens, and a table that closes
    after that shows after a reload.
  - **A signed-out browser sees the API's bare error** when it taps **Download CSV**, as with **Print
    bill**.
  - **The date field shows dates the browser's own way** (day and month in the order of the device's
    settings); the day is written out in the page's language under it.
  - **A browser test failed once and passed on its retry:** the diner's one-category layout in Arabic
    (`diner.layout.spec.ts`) was checked for accessibility while the page had no title for a moment.
    ~~Open~~: the check waits for the title since P5-T06.
- **New in P5-T05.a:**
  - **Money at a table nobody closed is in no report.** A table counts on the day it closes, so one left
    open overnight after everyone paid shows up the day staff close it. The screen says that open
    tables are not in it (P5-T05.b).
  - **The drawers hold tips, and not money given back at the close:** nobody records which currency it
    was given in. `returnedMinor` says how much it was.
  - **Changing a restaurant's timezone moves the edges of its past days** in the report, never the
    amounts.
- **New in P5-T04.b:**
  - ~~**A shared receipt opens in English** on a phone that never chose a language~~: in the
    restaurant's own language since 2026-12-24, the owner's choice.
  - **The WhatsApp message carries the link**, so whoever it is forwarded to can open that person's
    part until 30 days after the close. The page says that anyone with the link can.
  - **The link's address is `DINER_PUBLIC_URL`:** until the product has its own address, a link shared
    from a test setup opens only where that address does.
  - **Print bill prints in the restaurant's own language;** the screen offers no choice of the other.
    A receipt printer has not been tried.
  - **A browser test failed once and passed on its retry in CI 569:** the table's detail in Arabic
    (`console.floor-table.spec.ts`) with React's "the server's text differs" (#418). Probably the
    "seated for N min" line, worked out from the clock on the server and again in the browser, when a
    minute turns between them (inferred, not reproduced; that line is older than this task).
    ~~Open~~: fixed in P6-T01.a on the table's detail, the floor and the kitchen (CI 613 failed the same
    way once): the browser's first pass uses the page's own clock.
  - **A signed-out browser sees the API's bare error** when it taps **Print bill**, since the PDF opens
    as a page of its own.
- **New in P5-T04.a:**
  - **A receipt link opens for whoever holds it,** for 30 days after the table closed, and cannot be
    taken back one by one: changing `RECEIPT_TOKEN_SECRET` ends them all. It shows one person's part.
  - ~~**VAT added on top of prices is in a receipt's total and named nowhere**~~: receipts have the VAT
    line (the owner, 2026-12-24), so their sums come to the total.
  - **An amount given back is not recorded** as a movement: the close's audit entry says how much, and
    the daily report says how much it was, and does not take it off a drawer (ADR-074).
  - **A restaurant that never records payments** has to have a manager close each table that ordered.
    Shared tablets cannot: a PIN session is never a manager's.
- **New in P5-T03.c:**
  - **The floor for owners and managers** (the owner's choice, 2026-12-24) gives a manager everything a waiter does there, in their own restaurants alone.
  - **A discount outlives what it is for.** When a discounted dish is voided, its discount stays in
    the list and takes nothing off; staff can take it off.
  - **Messages can cover a dialog's buttons on a phone** for a few seconds when several changes
    follow each other fast ("Discount given." and the like stack at the bottom). Seen in CI's
    pictures, not new here; a point for the design overhaul.
  - **A manager at a shared tablet's PIN** has no discounts or voids: a PIN is for floor and kitchen
    members (ADR-026). They sign in on their own phone or computer.
- **New in P5-T03.b:**
  - ~~**Owners and managers have no floor**~~: they have it since P5-T03.c.
  - **"Who paid?" can stay "Not said"** when staff record one payment for several people; the
    phones then say "Paid", not "Covered by".
  - ~~**A manager's own phone or computer is untested** on this screen~~: tested in P5-T03.c.
- **New in P5-T03.a:**
  - **Rounding of pounds in the drawer.** A cash payment may be up to half a step (2,500 LBP at a
    5,000 step) short or over, since that is what the bill shows. The daily report counts what is
    really there, so it can differ from the bills by that much a payment (ADR-072).
  - **Someone who left before the first payment and comes back after it** with dishes of their own
    joins an equal split again, and everyone's part goes down; what others paid above it shows as
    owed back. Rare, and staff can void and record again.
  - **"New items added since your payment"** also shows when a person's part grew without a new dish
    (a discount taken off, a shared dish moved to them).
- **New in P5-T02.b:**
  - ~~**"New items added since your payment" can be missed** by a phone that opened its page after
    the payment~~: the answer says it since P5-T03.a (`owesAgainIds`).
- **New in P5-T02.a:**
  - ~~**A leaver changes an equal split** after a payment~~: settled in P5-T03.a. Once a payment
    counts, whoever leaves keeps their part, for staff to be paid by someone else (ADR-072).
  - **Only the LBP rate is locked** when the bill is asked for. A service or VAT setting the owner
    changes while a table eats changes that table's open bill.
  - ~~**Where each phone orders on its own, one person's request stops ordering for everyone**~~: it
    stops the asker's phone alone (the owner, 2026-12-24, ADR-070). Two things follow from it:
    - **The LBP rate locks for the table at the first ask,** so someone who goes on ordering for an
      hour pays at that rate too, unless staff let everyone who asked order again.
    - **Someone who asked and paid stays stopped** until staff let them order again; the phone tells
      them to ask staff.
- **New in P5-T01.b:**
  - **A custom split stops counting when the bill changes** (a dish added, a discount): the bill
    goes by person until staff set the amounts again (ADR-069). The staff bill says so,
    and the split's dialog opens on the old parts with what is left to share out (P5-T03.c).
  - **Money owed back.** When a dish is voided after its owner paid, the engine says how much is
    owed back (`overpaidMinor`); the staff bill screen shows it since P5-T03.b.
- **New in P5-T01.a:**
  - **Discounts typed twice.** Two 10 % discounts on the same dish, person or bill take off 20 %,
    each worked out from the full amount (ADR-069). The discount dialog names what is
    already taken off before a manager adds another (P5-T03.c).
- **New in the Phase 4 docs pass:**
  - ~~Staff cannot let a waiting person in at a locked table~~: added 2026-12-19 on the owner's
    word (ADR-059 staff section).
  - **Plain HTTP on the local network** (found by PR #11, 2026-12-19): `crypto.randomUUID()`
    exists only on HTTPS and `localhost`. PR #11 gives the diner a fallback
    (`orderRequestId`, `getRandomValues`); the console still calls `crypto.randomUUID()` for every
    write's `Idempotency-Key` (`apps/console/src/lib/use-idempotent-mutation.ts`,
    `components/uploads/use-upload.ts`), so a staff tablet opening the console by the computer's
    plain-HTTP address cannot save anything. **Fixed 2026-12-21** (the owner: "Fix tablets
    first"): `apps/console/src/lib/request-key.ts` (`requestKey()`), the same fallback; PR #11 was
    merged into the phase branch on 2026-12-20. Any new browser code that makes a key or an ID
    uses these (or `uuidv7()`), never `crypto.randomUUID()` directly. Still secure-context only
    on such an address: the clipboard (the preview link's Copy and the 2FA codes' Copy say they
    failed) and anything a later task adds from that list (service workers, `crypto.subtle`).
  - The Phase 4 demo pictures could not be copied into `docs/demo/phase-04/` from the container
    (the artifact download host is not reachable, as in Phases 2 and 3); they are in the
    `demo-screens` artifact of PR #10's CI run for 14 days.

- **New in the security review of Phase 4** (details, requests and real outputs in
  `docs/SECURITY_REVIEW_P4.md`):
  - **L2:** anyone holding a table's code can fill its 20 places (from one address, 17 fake
    people filled an open table; 17 waiting requests filled a locked one, since people waiting
    for the host take a place) and ring up to one call of each kind per place (25 phones, 63 open
    calls on one table). SECURITY T2. Today: print a new code for that table. P10: count only
    people at the table toward the 20, cap waiting requests apart, a per-table limit on new
    people a minute, a WAF rule on the join route.
  - **L3:** the table route shows the open session's count, colours and initials (no names) to
    anyone with the code, also at a table where each phone orders on its own (ADR-067). Suggest
    the count only when group ordering is off.
  - **L4:** a staff member removed from the team, given a lower role or signed out keeps an open
    floor or kitchen screen hearing the restaurant's events until the 5-minute re-check; routes
    refuse them at once. Evict their `/staff` sockets on those changes (P9).

- **New in P4-T14:**
  - The suite ran only in CI (Playwright's Chromium could not be downloaded into the
    container again). CI is where it is green.
  - `e2e-smoke` now takes about 17 of its 30 minutes; the suite's smoke part adds about a
    minute. Slow scenarios go to `e2e-group`, which has its own 30 minutes.
  - Scenario 7 drops the phone's connection with the browser's offline switch. A real phone that
    keeps its network but loses the socket (a proxy closing it) takes the same reconnect path,
    but no browser test shows it.

- **New in P4-T13:**
  - The staff-entry browser test ran only in CI (no Playwright browser in the container); it
    passed in en and ar on the first run.
  - A phone at a staff-entry table cannot ask to order from the menu: it calls staff ("Call
    waiter") like any table. If owners want a "We're ready to order" signal, it would be a call
    kind, not the ready flag (which is refused there).
  - A restaurant that switches between modes during service leaves each open table in the mode
    it opened with until staff close it; the floor's chip shows which tables are staff-entry.

- **New in P4-T12:**
  - The new browser step ran only in CI (no Playwright browser in the container). The phone's
    leave and the host's remove have unit and API tests but no browser test yet (P4-T14's
    scenarios can add one).
  - "Idle" is no change to the session for 90 minutes: a table only reading the menu, with
    nothing in drafts touched and no call, is let go after 90 minutes and its phones see the
    thank-you screen. Presence pings do not count (they live in Valkey, not the session).
  - A table with sent dishes never ends by itself, so its accepted dishes stay on the kitchen
    display until staff close it (the P4-T10 note expected the housekeeping to do it; GO §3.1
    says such a table is only flagged). The floor flags it after 4 hours.
  - The thank-you screen shows only while the page stays open: after a reload the phone is back at
    the pill (the ticket is forgotten) and cannot rate.
  - A person removed by the host, scanning again, asks the table to be let in (ADR-059); someone
    who left comes straight back unless the table is locked.
  - Staff closing a table with draft lines drops them silently (they stay `draft` in a closed
    session, out of every view).

- **New in P4-T11:**
  - The call's browser test ran only in CI (no Playwright browser in the container).
  - Seen once in CI 451: `diner.layout.spec.ts` (Arabic) ran axe while a `/r/` page was still
    loading and found no `<title>`; it passed on its retry. Not this task's page, but if it comes
    back, wait for the title before `expectAccessible()` there.
  - A phone that called as "Guest" keeps that name until it joins through the join sheet; there
    is no rename on its own yet. The join recognises the placeholder by its exact words ("Guest",
    "ضيف"), so a person who typed "Guest" as their name is renamed by their next join.
  - A call made for a locked table without a person shows "Sent" on that phone until the page
    reloads: the phone has no token to read how it stands.
  - In `browse_only`, a guest's phone reads the table's state every 5 s while one of its calls
    waits; sessions opened by calls stay open until P4-T12's housekeeping abandons them.
  - Nobody can cancel a call yet (the status exists); staff mark it done.

- **New in P4-T10:**
  - The kitchen's browser test ran only in CI (no Playwright browser in the container). Its
    first run found one fault (a dish's button named differently from what it shows, an axe
    rule), fixed.
  - The kitchen display reads the whole board again on each event (80 ms apart at most), like
    the floor; at a table of phones on their own it also hears version gaps and re-reads.
  - Accepted dishes at a table nobody closes stay on the kitchen display until P4-T12's
    housekeeping closes the table.
  - The display's colours are fixed hex values chosen for contrast on the dark cards; the design
    overhaul should turn them into tokens.
- **New in P4-T09.c:**
  - The warning's browser test ran only in CI (no Playwright browser in the container).
  - The publish dialog's list is seen only when there is something to publish; an owner who 86s
    options with nothing else changed sees the warning in the group drawer only.
  - The warning names dishes but does not stop the save: running out of every side is real, and
    the owner may mean it. Diners see those dishes as "Not available today" (ADR-052).
  - No staff screen has a one-tap option switch yet; when one is built it must show the same
    warning (notes in §3).
- **New in P4-T09.b:**
  - The detail's browser test ran only in CI (no Playwright browser in the container).
  - A staff add goes to the kitchen at once; there is no "hold" for staff, and the screen shares
    a line only in equal parts (the API and the diner's phone take portions).
  - After a transfer, a phone still says the old table's number until it scans the new table;
    its order, token and live updates carry on.
  - A part of a shared line on the detail is rounded down per person, so a column's subtotal can
    be a cent under; the bill of Phase 5 settles remainders.
  - Removing a person from the table (and moving their lines first) is P4-T12's; until then a
    person who left keeps their column while they have a line.
- **New in P4-T09.a:**
  - The browser test for the floor ran only in CI (no Playwright browser in the container). It
    found one fault the local checks missed (the floor's page failed on a tablet), fixed.
  - The floor reads everything again on each event (80 ms apart at most). Fine for a restaurant's
    few dozen tables; a busy room with many tablets makes one small read per tablet per change.
  - Browsers only play sound after a tap on the page; until then the floor says so. A tablet
    left on the floor page all night after a reload stays silent until someone touches it.
  - A tablet's floor picks the organisation's first or last used restaurant, not the tablet's
    own (`?r=` changes it). Every organisation has one restaurant so far.
  - Staff may accept a line flagged "Sold out" (the dish may already be on its way); nothing
    stops it beyond the card asking for a review.

- **New in P4-T08.c:**
  - At a private table (group ordering off) each phone re-reads its state once for every other
    person's change: the version counts the whole table, and the other phones only see a gap.
    Fine for a handful of people; watch it if tables get large.
  - The pill before joining still shows how many people sit at a private table, with colours
    and initials (no names, no dishes).
  - The worker's join timeout still sends to the session's room; nobody ever waits at a private
    table, so it never fires there.
  - The browser test for a private table ran only in CI (no Playwright browser in the container).

- **New in P4-T08.b:**
  - The browser tests for sending ran only in CI (no Playwright browser in the container, and
    the download was refused).
  - A refused line's reason has not been seen in a browser: staff decisions come with P4-T09.a.
  - The send confirmation keeps its key only while it is open: a person who closes it after a
    send with no answer and opens it again gets a new key, so the retry is a second send attempt.
    The server sends each draft only once (a sent line is no longer a draft), so nothing is sent
    twice; at worst the second try answers "These dishes were already sent."
  - The host's sheet lists only lines the phone knows are drafts; a ready person's dish added a
    moment before the host presses may not be listed yet but is sent (the server reads the table
    under its lock). The host's phone shows it right after, under that person.

- **New in P4-T08.a:**
  - The host's `all_ready` with `confirmPriceChanges` confirms a new price for everyone in the
    send, so a ready person's dish can go at a price only the host saw. Every phone sees the line
    re-priced and flagged first, and staff approve rounds in `diner_with_approval`. Since P4-T08.b
    the host's sheet lists each line under its person, with "Price updated from … to …".
  - A whole send is blocked by one sold-out or closed line (E5), including the host's send for
    the table; the error names every such line so the phone can point at them.
  - ~~Nothing sends rounds in a browser yet~~: P4-T08.b's browser test sends rounds.

- **New in P4-T07:**
  - Only the Draft chip has been seen in a browser: lines leave `draft` only once rounds exist
    (P4-T08). The other five chips, the refusal reason and their announcements are unit-tested.
  - The running total counts a shared dish in full for the person who added it; the parts come
    with the billing engine (Phase 5). The sheet says so in words.
  - The live region moves into the sheet while it is open (the sheet hides the page from screen
    readers); a message that arrives exactly as the sheet opens or closes may not be read out.
  - Browser tests ran only in CI (no Playwright browser in the container).

- **New in P4-T06:**
  - Someone who leaves the table stays on the splits they were in until the owner saves the
    split again: the sheet lists only people at the table now and starts without the leaver, so
    a save drops them, and the server refuses a split that names them (`SHARE_TARGET_INVALID`).
    P4-T12 (leave and remove) decides whether a leaver's share moves to the owner by itself.
  - The phone shows each person's part as a fraction only; no per-part amount until the billing
    engine (Phase 5) allocates shared lines exactly.
  - ~~With group ordering off a table can still share lines until P4-T08.c~~: refused since
    P4-T08.c (ADR-067).
  - Browser tests ran only in CI (no Playwright browser in the container).

- **New in P4-T05.b:**
  - "No longer available" is worked out on the phone from the page's sold-out sets, which the
    menu's live updates refresh; a phone that lost its live connection shows the flag only after
    it reconnects. The server's line `flags` are still empty; the send (P4-T08.a) refuses such a
    line anyway.
  - The browser test for adding a dish failed once in CI on its first try (the page had no title
    for a moment after the dish sheet closed, so the accessibility check failed) and passed on
    retry. The test now waits for the page's title before that check.
  - Browser tests ran only in CI (no Playwright browser in the container).

- **New in P4-T05.a:**
  - A line is priced again on every edit from the menu as it is then, but a line nobody edits
    keeps the price it was added with until the send checks it (P4-T08.a, E6). Until P4-T08.a the
    table can show an old price for a while after the owner publishes a new one.
  - The `item.upserted` event carries the whole line. A dish with very long names in three
    languages and many options could come near the 8 KB event limit; a test checks a heavy line
    fits, but a line over the limit would fail its request rather than be cut.
  - A dish deleted in the console but still in the published menu can be added until the next
    publish (the same rule the menu's sold-out list follows since P3-T09).
  - ~~Line `flags` are empty until P4-T05.b~~ The phone now shows "No longer available" on such
    a draft (P4-T05.b); the server's `flags` stay empty and the send (P4-T08.a) refuses it.
  - Browser tests did not run locally (no Playwright browser in the container); this task added
    none.

- **New in P4-T02.b:**
  - The browser tests for joining (`e2e/diner.join.spec.ts`) ran only in CI: the agent's
    container could not download Playwright's browser this session.
  - A waiting phone asks every 3 s whether it was let in, up to 40 times in the 120 s; with many
    waiting phones this is extra load. The live channel refuses waiting people today, so polling
    is the simple way; a later task can let a waiting phone listen instead.
  - The participant token sits in `localStorage`. It is useless without the same phone's
    HttpOnly `rm_dev` cookie, but a script injected into the page could read it.

- **New in P4-T04:**
  - The plan's browser fuzz (three browser contexts) still runs as an integration test; it moves
    to P4-T07, when a phone shows everyone's lines (P4-T05.b).

- **New in P4-T03.b:**
  - The live clients are written and tested but no screen uses them yet (P4-T04, P4-T09, P4-T10).
    Until then a phone at a table still hears only the public sold-out events.
  - A refused phone or staff screen does not retry by itself; the screen has to offer `retry()`.

- **New in P4-T03.a:**
  - A tablet's live connection goes through the console by long-polling. With more than one API
    instance, Engine.IO's polling requests must reach the same instance (sticky sessions on the
    load balancer, or one API instance): a P10 deployment item.
  - A participant who leaves or is removed keeps hearing the table for up to 5 minutes until
    P4-T12 calls `evictParticipant`; a closed session the same.
  - A staff member whose role changes keeps their rooms until the next 5-minute re-check.

- **New in P4-T02.a:**
  - If Valkey refuses the 120-second timeout job when someone asks to join a locked table, the
    join still succeeds and only a warning is logged: that person waits until the host or staff
    answer. A sweep for stale requests is a later housekeeping task.
  - A restaurant with group ordering switched off (`group_ordering_enabled = false`) still lets
    everyone at a table join the same session. The owner said on 2026-12-18 that ordering is off
    by default unless turned on (P4-T04.b, §3); what group ordering off does once ordering is on
    is still open (§11).
- A tenant-scoped request holds one pooled connection while Better Auth takes a second
  (organisation rename, invitations). Under load the pool of 20 could stall.
- Two simultaneous organisation creates can exceed the 3-organisation limit; a slug clash in the
  gap between check and insert is a 500.
- An invitation row can exist without its email if the queue is down at that moment.
- Verification identifiers store the email in plain text (`sign-in-otp-<email>`).
- Console pages are ~72 KB heavier (zod) than the old placeholder.
- No browser coverage yet for turning two-factor off. (The staff and kitchen shells are covered
  since P1-T08 by `e2e/console.roles.spec.ts`.)
- **New in P1-T06:**
  - A super admin whose TOTP check is older than 12 hours must sign out and in again; there is no
    "confirm with your code" step-up page in the console yet.
  - Bull Board's page loads its font from Google Fonts, so an admin's browser contacts Google
    (admin only; no diner data). Self-host or drop it in P10 if it matters.
  - The console's `/admin/organizations` and `/admin/queues` pages are still empty shells
    (P9-T03 builds the admin console).
- **New in P1-T07:**
  - Where Better Auth writes on its own connection (organisation create and rename,
    invitations), the change and its audit entry are separate commits: a failure between them
    leaves the change unaudited. Our own repositories' changes roll back with their entry.
  - Sign-in and sign-out are not audited yet (`recordPlatform` supports it when wanted).
  - A mutation that emits waits for the Valkey publish; with Valkey down that adds up to about
    1 s, and the worker delivers the event later. No Phase 1 mutation emits yet.
  - Dispatched outbox rows and audit rows are never purged (a `db.maintenance` retention job is
    needed before launch).
  - An outbox event that can never be delivered (unknown room or type) is logged, reported to
    Sentry and marked dispatched, i.e. dropped loudly rather than retried forever.
  - While Postgres is down, every 5-second outbox tick fails and is reported to Sentry.
  - The P4 gateway must use `@socket.io/redis-adapter` with the emitter's defaults (key
    `socket.io`, MessagePack), or it will not receive these events.
  - The worker's production install grew from 98 to 124 MB raw (`@radd/db`: pg, drizzle,
    argon2 binary); still well under the 250 MB image limit.

- **New in P1-T08:**
  - Wherever the seed runs, its accounts have the passwords written in this repository. On staging
    (ARCHITECTURE: "seed + test orgs") anyone who reads the repo could sign in to the demo
    organisation there (demo data only; RLS keeps it inside that organisation). Decide before
    staging exists whether staging gets different demo passwords.
  - Re-seeding puts back the documented demo state, including allergen statuses, prices and
    passwords someone changed by hand in the seeded restaurant (by design).
  - The seed must run with the API's `BETTER_AUTH_SECRET`: the staff PIN and the super admin's TOTP
    only verify under it. After rotating that secret, run the seed again (table QR tokens are kept).
  - The seeded super admin has no backup codes; a lost authenticator means re-running the seed.
  - The seed encrypts the TOTP secret with `better-auth/crypto` (a dev dependency of `@radd/db`);
    a Better Auth upgrade that changes that format is caught by `apps/api/test/seed.int.test.ts`.

- **New in the security review** (details, requests and real outputs in
  `docs/SECURITY_REVIEW_P1.md`):
  - **M1 and M2 are fixed** (ADR-034, approved by the owner). The accepted trade: anyone who
    knows an address can pause its password sign-in for 15 minutes at a time (10 wrong passwords)
    and stop its code emails for up to an hour (5 requests). Code sign-in still works while
    passwords are paused.
  - **L1:** `/v1/auth/list-sessions` returns the user's other sessions with raw tokens (a full
    session only since F1); disable it or strip `token` before a sessions screen exists.
  - **L2:** `user.image` accepts any string, `javascript:` URLs included; validate before a
    screen shows it. The Phase 2 team list shows initials only (ADR-044).
  - **L3 is fixed** (P2-T01.a, ADR-045): cookie-carrying writes need an allowed `Origin` by
    path, and Better Auth and CORS no longer trust the diner origin.
  - **L4/L5:** rate limits trust `CLIENT_IP_HEADER` (hold the Cloudflare-only firewall rule;
    Tunnel or Authenticated Origin Pulls in P10) and give each IPv6 /64 its own bucket.
  - **L6:** the seed refuses `APP_ENV=production` but does not look at the target database; a local
    `.env` pointed at production would write the demo accounts there.
  - **L7:** the cluster's `postgres` database keeps `PUBLIC` connect and temp rights (no data);
    revoke them in the cluster half of `bootstrap-roles.sql`.

- **New in the Phase 1 docs pass:**
  - Better Auth mounts more endpoints than the console uses (API.md §2 lists them:
    `list-accounts`, `update-session`, `verify-password`, the organisation reads and others). They
    are read-only or limited to the caller's own account and were part of the security review,
    but a later hardening pass (P10-T01 at the latest) could disable the ones never needed.
  - `docs/demo/phase-NN/` holds review screenshots in the repository (about 0.7 MB per phase).

- **New on 2026-12-06:**
  - Renovate is not installed, so nothing updates dependencies automatically: new advisories
    turn the `audit` job red without warning (as on 2026-12-06).
  - Override `'engine.io-client>ws': 8.23.1` in `pnpm-workspace.yaml`: drop it once
    engine.io-client allows `ws` >= 8.23.

- **New in P2-T01.a:**
  - `pnpm audit` lists 5 moderate advisories with no fixed release reachable, all in test or
    build tools and never in an image: `esbuild` 0.18.20 inside `drizzle-kit` 0.31.11 (the
    latest; the advisory is about esbuild's dev server, which drizzle-kit never starts), and
    `glob` 10.5.0 with `minimatch` 9.0.9 inside `testcontainers` 12.2.2 (the latest; it still
    uses `archiver` 7). The CI gate stops at high. Recheck when either package updates.
  - The Sentry SDKs moved from 11.8 to 11.23 to clear a build-time advisory. No DSN is set
    yet, so error reporting to a real Sentry project is untested until the owner creates one (§11).
  - Pages under `/r/[rid]` that load data must call `requireRestaurant(rid)` themselves: Next.js
    renders a layout and its page in parallel, so the layout's check does not guard the page's
    own fetches (ADR-036). The API still answers 404 for another organisation's restaurant.
  - The restaurant list is read as one page of 100; an organisation with more would need a
    paged switcher. Staff and kitchen shells are not scoped to a restaurant yet.
  - Anything that calls the API with a cookie must send `Origin` (ADR-045): the diner's
    server-side client in P3, scripts using `curl`, and the P4 `/staff` socket handshake, which
    must check it too (P4-T03).
  - One local `pnpm test` run stopped after 6 of 16 tasks without showing a failure; the next
    three runs and CI passed. Watch for a flaky unit test.

- **New in P2-T01.b:**
  - A restaurant that needs a second slug change needs support, and no tool for it exists yet
    (a super-admin action, later; ADR-037).
  - `restaurant.settings_changed` reaches Valkey, but nothing listens until the diner client
    (P3) and the gateway (P4). Settings other than the exchange rate send no event at all: they
    reach diners at the next publish (P2-T08).
  - The OpenAPI patterns for the WhatsApp number and Instagram handle describe the stored form;
    the API also accepts spaces, brackets and a leading `@`, which it removes. A client that
    validated against the OpenAPI pattern would be stricter than the API.
  - Any owner or manager can ask whether a slug exists in any organisation (one boolean, no
    owner; slugs of live restaurants are public anyway). It is limited only by the per-actor
    rate limit.

- **New in P2-T01.c:**
  - ~~The settings page has no "unsaved changes" warning~~ (done in P2-T04.b; Back is still not
    caught, see the P2-T04.b list).
  - `require_staff_approval` is not shown in the console and keeps its stored value; Phase 4
    (GROUP_ORDERING) must decide whether it adds anything to the ordering mode (ADR-047).
  - Radix's hidden form inputs are kept on the page in Arabic by a global rule in
    `packages/ui/src/styles/tokens.css` that targets their markup (a button with a radio,
    checkbox or switch role followed by an `aria-hidden` input). A Radix upgrade that changes
    that markup brings the sideways scroll back; the 360 px Arabic journey
    (`e2e/console.settings.spec.ts`) would catch it.
  - CI 133 (a docs-only commit) failed once in `apps/worker/test/worker.int.test.ts`: an ioredis
    client logged connection errors after the test's Valkey stopped, and Vitest reported the log
    during teardown. CI 132 and 135 passed on the same test. If it recurs, find the client that
    outlives `afterAll` (one of the workers the drain test starts) and close it.

- **New in P2-T02.a:**
  - Abandoned uploads (a presign never completed, or a refused upload never retried) leave
    `pending` asset rows and `uploads/` objects in the private bucket. Since P6-T02.a menu files (`menu_page`, PDF,
    spreadsheet) go after 7 days when no import used them; `image` uploads still stay: add them to
    `db.maintenance` (older than a day, still pending).
  - `POST /v1/assets/{id}/complete` calls storage (a HEAD, sometimes a DELETE) while its request
    holds a database transaction, for up to the S3 timeouts (3 s connect, 30 s request). Fine at
    current volume; move the storage calls out of the transaction if uploads become frequent.
  - Whether R2 refuses a PUT of another size or type than presigned is untested (SeaweedFS does).
    The API reads the object back either way; check once on the real R2 (DEPLOYMENT §3).
  - (The CSV type and the expired-link replay are handled by the console since P2-T02.c: it
    declares a CSV's type from its extension and uses new keys for every upload attempt.)
- **New in P2-T02.b:**
  - Originals stay in the private bucket with their metadata, phone location included, until an
    asset can be deleted (nothing deletes assets yet). Only re-encoded pixels are public.
  - Image work is CPU-heavy: a 12 MP photo takes about 1.2 s and `image.process` runs 4 at a
    time, which can slow other jobs on a small server during a big upload. Watch it when real
    restaurants upload whole menus; lower the concurrency or give images their own worker.
  - A job that fails three times (storage or database down) marks the asset `failed` with
    `processing_failed`; the owner must upload again. A job lost entirely (Valkey data lost)
    leaves its asset `pending` with nothing to finish it; the `db.maintenance` cleanup above
    should also requeue or fail assets pending for over an hour.
  - Motion photos (a short video after the JPEG) are accepted; the video stays in the private
    original and is never published (ADR-040).
  - Image sizes are getting close to the 250 MB limit: the worker is 219 MB with sharp (was
    197 MB) and the API 234 MB. A new dependency in either needs its size checked first (§7).
- **New in P2-T02.c:**
  - Replacing or removing a logo or cover leaves the old file and its six sizes in storage,
    unused. Nothing deletes assets yet; the asset-deletion work must also refuse (or detach) an
    image still attached to a restaurant or dish. Until then a deleted image simply reads as
    `null`.
  - The console stops waiting after about 90 seconds and shows "still preparing" with "Check
    again". If the worker is down the asset stays `pending` (the `db.maintenance` item above).
  - The seed photos are drawn by code and committed. Regenerating them with another sharp or
    libvips version changes their bytes, so the next seed run copies them again and updates
    their two rows once; that is expected, not a bug.
  - The browser tests' accessibility check now waits for finite animations to end before it
    measures colours (a colour caught mid-fade failed once). A long animation would slow every
    check; keep UI transitions short.

- **New in P2-T03:**
  - Deleting a kitchen station removes it for good and clears it from every category and dish
    (ADR-038). Harmless now, but when P4 sends orders to the kitchen, a ticket must keep the
    station's ID and name as they were, or this must become a soft delete, so a deleted station
    never breaks an open ticket.
  - ~~Still no "unsaved changes" warning~~ (done in P2-T04.b for the category sheet, the dish
    drawer and settings).
  - ~~The demo restaurant enables French~~: French is off for the demo since 2026-12-09
    (owner); it is still supported for any restaurant.
  - Category changes reach diners only at the next publish (P2-T08); the menu page says so.
  - The keyboard-drag browser test depends on dnd-kit's timing (§7). A dnd-kit upgrade that
    changes it would show up as that test failing in Arabic first.

- **New in P2-T04.a:**
  - `reconcileAllergenConfirmation` protects only the writes that call it. T05 to T07, import
    (P6) and translation jobs must call it on every change to a description, ingredient, attached
    group, option impact, status or note. The snapshot rule of ADR-039 is the backstop: since
    P2-T08.a every publish re-checks each dish's fingerprint and publishes a stale
    confirmation as 14 × `unknown`.
  - A new kind of data that a confirmation vouches for needs a line in the canonical form
    (`allergenBasisCanonical`), a `format` bump (which asks for every confirmation again) and a
    row in `menu-allergens.int.test.ts`.
  - The API's `400` gives a field path and an English message, not the rule's `code`; the
    console must run the shared rules itself to show translated messages (T04.b).
  - Saving a dish's sizes, moving dishes and numbering positions take a lock on the restaurant
    row, so two owners saving at the same moment wait for each other (milliseconds). Fine at
    our scale; watch it if a restaurant has many editors.
  - The draft menu returns every dish with its photo links in one response: a few hundred
    kilobytes for a menu of several hundred dishes. Trim or page it if a pilot menu is huge.
  - The 86 switch writes the database and the audit only. Diners see it after T08 (publish) and
    T09 (live availability).
  - After the container restarts, the local services stop: integration tests then fail by the
    hundred with `ECONNREFUSED 127.0.0.1:6398`. Run `infra/scripts/agent-services.sh` again (§5).

- **New in P2-T04.b:**
  - The "unsaved changes" guard does not catch the browser's Back and Forward buttons (the
    Next.js App Router has no way to hold them) or a navigation started by code. Sheets, links
    inside the console, reloads and closing the tab are covered (ADR-038).
  - A dish photo uploads as soon as it is picked but is attached only on Save; a photo picked and
    then discarded stays in storage unattached, like a replaced logo (the asset clean-up above).
  - Quick edit in the dish list changes the name in one language (the console's, if the
    restaurant shows it, else the default); other languages are edited in the drawer.
  - ~~Every seeded dish shows "No French name"~~: French is off for the demo (owner,
    2026-12-09).
  - Buttons now take their hover colour from `--primary-hover`, which `themeCssVariables` computes
    for any owner colour. A new place that sets `--primary` (a new theme or preset) must set
    `--primary-hover` too, or hover falls back to the Zaatar green; `theme.test.ts` checks the
    values written in the stylesheets.
  - The 360 px Arabic dish journey takes about 6 s alone but up to a minute when four browser
    tests run at once on a slow machine (its timeout is 4 minutes). If it times out in CI, look
    at the machine's load before suspecting the code.
  - The editor holds the whole draft (every dish) in the page; fine for a menu of a few hundred
    dishes, as the draft risk above says.

- **New in P2-T05 and P2-T06:**
  - An option can be marked unavailable (the switch arrives in P2-T09), which can leave a
    required group with fewer available options than diners must pick. Saving cannot see it;
    publishing (P2-T08) should warn (ADR-038 consequences).
  - Ingredients removed from a dish are deleted, not soft-deleted: nothing names them yet. When
    P4 lets diners say "no onions", an order line must keep the ingredient's name as it was, or
    this must become a soft delete.
  - Rows inside the drawers move with up and down buttons, not dragging (ADR-038). Fine for
    short lists; revisit if owners build groups with many options.
  - In the console, Escape first closes a message that has just appeared (such as "Allergens of
    … confirmed"), then the drawer, because the newest layer closes first. A second Escape, the
    × or Cancel closes the drawer.
  - The draft menu now also carries every group with its options: the same size caveat as the
    dishes (P2-T04.a above).

- **New in P2-T07.a:**
  - Every allergen edit and confirmation takes the restaurant's menu lock, so two people editing
    allergens of different dishes in one restaurant wait for each other for a few milliseconds
    (ADR-039). Fine for one restaurant's owners; watch it if a matrix bulk set over hundreds of
    dishes feels slow.
  - `POST …/allergens/suggest` answers at once and suggests nothing until P6-T05 brings AI
    suggestions; P6-T05 decides whether they run as a background job (ADR-039 deviation).
  - Staff and kitchen accounts cannot read working allergen statuses (they need
    `allergens.edit`); they will see allergen facts only on the published menu (PROGRESS
    "Needs owner").
  - ~~The authorisation matrix still lacks rows for the P2-T05 and T06 routes~~ (added in the
    security review of Phase 2).
  - `apps/worker/test/worker.int.test.ts` ("does not retry a job whose payload is invalid") failed
    once locally while every integration suite ran at once (`captureException` called twice);
    it passed three runs alone and in CI 170. Likely a late report from the retry test before it
    under load. If it recurs in CI, make that test wait for the earlier job's report before
    clearing the mock.

- **New in P2-T07.b:**
  - Allergen statuses save as they are tapped, with no Save button (ADR-039, §11 item 11); a
    stray tap is saved too. It never confirms anything, and a never-chosen matrix cell becomes
    "Contains" first, never "Not present".
  - The matrix loads every dish at once and draws 14 buttons per dish, with no paging or
    virtual scrolling: fine for a menu of a few hundred dishes, slow beyond. Dishes are in menu
    order without category headings.
  - Two people changing the same allergen of the same dish at once: the later save wins, and
    each screen shows the server's answer once its own saves have answered. A confirmation
    can never cover a status its confirmer did not see (the fingerprint check of T07.a).
  - Every allergen save moves the dish's `content_version`, so the console cannot use it to
    spot someone else's edit; the drawer compares the recipe itself when Confirm is pressed
    (`basisDiffers`). A new kind of basis data needs a line there as well as in the canonical
    form (ADR-039 consequences).
  - The browser test covers one dish; the matrix with many dishes, bulk set across batches of
    500 and the "someone else changed it" path are covered by unit tests only.
  - A session's unpushed commits are lost when it stops: the first T07.b session hit its usage
    limit after pushing the code but before its last fix and the docs; this session redid
    both from its transcript. Push after every commit, not only at the end.

- **New in P2-T08.b:**
  - The bar learns about edits from the console's own requests (a middleware marks it stale
    after any write to the restaurant's menu routes). An edit made in another tab or by another
    person shows when the page regains focus or the Publish dialog opens, not at once; the API
    refuses a publish that has become empty or unchanged, so nothing wrong can be published.
  - A new write route under `/v1/restaurants/{rid}/` that does not change the menu (like the
    exchange rate) must be added to the exceptions in `changesDraft` (`apps/console/src/lib/publish.ts`),
    or it merely refreshes the bar for nothing.
  - Opening the Preview dialog always makes a new link (it is cheap and ends in an hour), so
    opening it 20 times within an hour reaches the limit; the message says to cancel one.
  - The diner preview is a plain list in the reader's language with the kitchen footer once at
    the top; the real layout (P3-T02) must keep the AS §4 rules the list follows. There is no
    Call staff button yet (P4).
  - The Playwright browser could not be downloaded in this container (blocked), so the new
    browser test ran only in CI. The next session should try `pnpm exec playwright install
    chromium` again if `agent-env.sh` finds no browser.
- **New in P2-T08.a:**
  - Every publish logs a warning ("diner revalidation refused" or "failed") until the diner's
    `/api/revalidate` route exists (P3). Nothing breaks: the publish has committed by then,
    the call gives up after 2 s, and the diner app reads no published menu yet.
  - The pointer key `menu:{rid}:pointer` is cleared after each publish but nothing reads it yet
    (the diner's resolver comes in P3). The CDN purge of ADR-033 is not built either (P3).
  - A publish with nothing changed is refused (`409 NOTHING_TO_PUBLISH`, the owner's decision).
    "Nothing changed" compares what diners would get (the snapshot's hash), so a change that
    was undone leaves nothing to publish; a re-confirmation counts, as the snapshot carries
    each dish's confirmation date.
  - An older version answers `410 GONE` with the current number, and the diner (P3) must
    follow it to the current version rather than show an error. Already an owner item
    (`docs/PROGRESS.md` "Needs owner").
  - The preview token is a credential: anyone with the link sees the draft for an hour, until
    an owner or manager cancels it (the owner's decision). Its path is masked in logs; the page
    will send no referrer. The list of open links lives only in Valkey: if Valkey is emptied,
    the links stop working too, so nothing is left that cannot be cancelled.
  - A publish holds the restaurant row's lock while it reads the whole draft, so a second
    publish, and the menu edits that take the same lock (ADR-038), wait for it. That takes
    milliseconds for a menu of a few hundred dishes; measure it in the P3 load tests.
  - Unavailable options in a required group are not warned about yet. The plan's P2-T09 text
    does not include it (ADR-038 hoped for it in P2-T08), so it is still open: see the P2-T09
    list.

- **New in P2-T09:**
  - Nothing listens to `menu.availability_changed` yet: the gateway is P4-T03 and the diner
    page P3. "An 86 shows on a diner page within 2 s" can only be checked then.
  - A required group whose available options are fewer than diners must pick is not warned
    about anywhere (publish or the 86 switch); with options switched off, diners could be
    unable to order the dish. Decide in P3 or P4 (the dish sheet) whether the diner hides
    such a dish or the console warns.
  - The public availability route reads Postgres on every miss of its 15 s Valkey copy and
    has no rate limit of its own beyond the global one; measure in the P3 load tests.
  - If Valkey loses `avail:{rid}:gen` while a copy survives, a copy could match a restarted
    counter for up to 15 s.
  - The test listens on the Socket.IO adapter's channel instead of a real Socket.IO server
    (adding `socket.io` to the API is P4-T03's install). P4-T03 should add a test through the
    real gateway.

- **New in P2-T10.b:**
  - The print dialog's preview is drawn in the browser from the same words and layout as the PDF
    (`TENT_TEXT` is shared), but not by the PDF library, so spacing can differ a little from the
    printed tent; the PDF is the reference.
  - A logo attached in the last few minutes may print only from the next print (P2-T10.a); the
    print dialog now says so instead of asking for the PDF in advance.
  - Table labels are not limited to Arabic and Latin letters, so a label in another script still
    prints as empty boxes on the tent (P2-T10.a list below).
  - The table cards draw their QR codes in the browser (`uqr`, same settings as the SVG route);
    only "Download QR code (SVG)" asks the API. A change to the code's settings must be made in
    both places.
  - The made-up QR token in `apps/console/src/lib/tables.test.ts` is allowlisted in
    `.gitleaks.toml` (gitleaks saw it as a key).

- **New in P2-T10.a:**
  - The Phase 4 join must lock the table row (`select … for update` on `dining_tables`) before it
    opens a session; deleting or deactivating a table takes that lock to refuse a live session,
    and without it the two can cross.
  - A logo attached before this task gets its PNG copy at the first print, so its first tents
    print without the logo. P2-T10.b's print preview could ask for the PDF once in advance, or
    say "the logo appears on the next print".
  - The tent's short address comes from `DINER_PUBLIC_URL`; real tents wait for the product name
    and domain (§11 item 4). Printed codes stop working if that address changes.
  - The PDF's fonts are Fontsource's static subsets of Readex Pro (Arabic and Latin). A table
    label or restaurant name in another script (Cyrillic, CJK, emoji) prints as empty boxes;
    labels could be limited to Arabic and Latin in P2-T10.b if that matters.
  - Up to 200 tents are drawn in the request, about 1.3 s; P10's load test should include a print.
  - The API image is 243 MB of 250 (since P3-T09, ADR-053; was 241). Its Dockerfile deletes files
    of the PDF library it never loads; a new API dependency needs its size checked first (§7).
  - The QR token alphabet is allowlisted in `.gitleaks.toml` (gitleaks saw a 58-character
    constant as a key).

- **New in P2-T11.a:**
  - An owner can be neither changed nor removed (only an ownership transfer will, not built
    yet). An organisation whose owner leaves the business needs a super admin today.
  - `GET /v1/staff-devices/{id}/members` is public (with the device cookie) and has no rate
    limit of its own beyond the global one. Reviewed in the security review of Phase 2: the
    global limit now counts per tablet (M1 there), which is enough for a list of names.
  - The phone run of the allergens browser journey (`e2e/console.allergens.spec.ts:75`) failed
    once in CI 213 and passed on its retry, with no console change in this task. If it recurs,
    look at its waits before the matrix step.
  - Removing a member deletes their sessions whose active organisation is this one. A session
    that had switched to another organisation keeps working there, as intended; if they switch
    back, the guard answers `403 NOT_A_MEMBER`.
- **New in P2-T11.b:**
  - ~~After the right PIN the tablet lands on the sign-in page, not the staff view~~ (fixed in
    P2-T11.c). The console renders pages on its server, which never gets the tablet's cookie,
    and the API rightly refuses a PIN session without it. Nothing is lost: tablets are not used
    for real before Phase 4.
  - A tablet remembers which device it is in `localStorage` (its cookie is HttpOnly on the API
    host, so no page can read it). Clearing the browser's site data forgets the ID while the
    cookie may stay; a manager then registers the tablet again and removes the old entry.
  - The Playwright browser could not be downloaded in this container again, so the team journey
    ran only in CI.
  - Staff who sign in with their own password see no "Switch person" item; it shows only in a
    PIN session, where it opens `/switch`.
  - The en/ar message files for this task were committed together with the browser test
    (`2c88af9`) because the commit message checker refused the separate commit's wording.
- **New in P2-T11.c:**
  - **Client IP behind the console's relay.** The tablet's register, members and switch calls now
    reach the API through the console, so the API sees the console as the caller. The console
    passes on `CLIENT_IP_HEADER` (set it on the console too), but behind Cloudflare that header
    survives only if the console calls the API without another Cloudflare hop (an internal
    address; today `API_PUBLIC_URL` is used). Until then the members list and the switch of a
    tablet nobody is signed in to share the console's 300-a-minute bucket, so one busy caller could
    slow every tablet's switch screen. The switch's own limits (per device, per PIN) are unchanged.
    The console's server-side rendering already sends anonymous `/v1/me` calls from its own
    address the same way (sign-in pages). **Resolved in the security review of Phase 2** (M1):
    a signed-out tablet is now counted as itself, and the console no longer calls `/v1/me` for a
    visitor without a session cookie. An internal API address (P10) is still better for the
    client IP of everything else (L4 there).
  - **P4 must send a tablet's browser calls through the console too.** The device cookie is now
    only on the console's host. Anything a PIN session's browser calls on the API host directly
    (the live floor, the kitchen display, the `/staff` socket) arrives without it, and the API
    ignores the PIN session there. Use the same relay or route those calls through the console.
  - A tablet registered before P2-T11.c keeps a cookie on the API host only: register it again.
  - Over plain HTTP (local) the device cookie is now on `Path=/`, and plain-HTTP cookies ignore the
    port, so the diner and the API on `localhost` receive it too. Staging and production keep it
    on the console's host (`__Host-`).
  - The Playwright browser could not be downloaded here again; the tablet journey ran only in CI.
    The switch was checked by hand against the built API and console with `curl` (staff view
    opens after the PIN; the same sign-in without the device cookie is sent to sign-in; a
    cross-origin switch through the relay answers 403; a bad device ID answers 404).

- **New in P3-T02.c** (ADR-050):
  - **"Powered by Radd" is in the footer** (UX §6.2), while plan default 5 said the diner shows
    no product branding until the name is final. The owner said on 2026-12-12 to keep it for now.
  - The privacy and allergen-notice pages are short drafts in plain language for the owner to
    read (plan default 6); legal texts come in P9.
  - The Preview has no live availability: only schedules close dishes and categories there, and
    its open status is computed when the page renders.
  - The visual references belong to the Chromium that Playwright installs in CI; upgrading
    Playwright may change pixels and need new references (§6). CLS is measured in that Chromium
    only.
  - `diner.rows.spec.ts` keeps Breakfast closed with a one-minute window (04:00–04:01 Beirut);
    a run in that minute would fail it once.
  - The new spec adds diner page loads in CI, so the shared rate limit (P3-T02.b, below) gets a
    little closer.
  - The Playwright browser could not be downloaded here again; the new checks ran only in CI.
    The pages were checked by hand with `curl` against the built apps and the seed (rows, tag
    lists, footer, the two new pages, `lang` from the cookie).

- **New in P3-T02.b** (ADR-050):
  - **CI's browser tests are close to the API's anonymous rate limit.** In CI the diner server
    calls the API from one address with no `CLIENT_IP_HEADER`, so every diner page in every
    worker shares one 300-a-minute bucket. With the new layout spec, one test per run now and then
    gets a 429 (a 500 page) and passes on its retry. Each new diner spec makes it likelier. A fix
    for the test harness only: set `CLIENT_IP_HEADER` for the API and diner in the e2e job and
    give each diner test its own address in that header (check the PIN and sign-in tests, which
    count per address, before doing it). Production is not affected: there the diner forwards
    each diner's own address.
  - The header pictures (cover and logo) are only checked by unit tests; no seed or e2e
    restaurant has them yet (~~P3-T02.c adds an upload~~: done in `diner.rows.spec.ts`).
  - ~~The restaurant's default language is still not applied~~ (done in P3-T02.c).
  - The Playwright browser could not be downloaded here again; the new checks ran only in CI.

- **New in P3-T02.a** (ADR-050):
  - The setting is saved, published and shown in the publish dialog, but no diner page uses it
    yet; P3-T02.b builds the category-at-a-time page.
  - `menu_layout` is not in the `public_restaurants` view on purpose: diners read it from the
    published snapshot, so a change reaches them only after a publish.
  - The Playwright browser could not be downloaded here again; the new Settings checks ran only
    in CI (106 passed).

- **New in P3-T03** (ADR-051):
  - Menu, dish and table pages make one more API read per visit (the availability answer, for the
    rate), in parallel with the snapshot. If it fails, prices show in the base currency alone and
    the rate line is left out; nothing tells the diner the second currency is missing.
  - A preview keeps the rate of the moment its link was made (up to an hour old), because the
    preview route reads no tenant table. A rate change does not reach an open preview link.
  - Preview links made before this change show as ended (their stored form lacks the rate).
  - Bills (P5) must lock the rate when the bill is requested (PRD R7) and reuse `toSecondary`.
  - The Playwright browser could not be downloaded here again; the new checks ran only in CI. The
    pages were checked by hand with `curl` against the built apps and the seed (Beit Tayta:
    $5.00 over 450,000 LBP, $5.50 over 490,000 LBP; the Arabic page shows ل.ل. and the Arabic
    rate line).

- **New in P3-T01.b** (ADR-049):
  - A thrown `notFound()` in `/t/{code}`, `/r/{slug}` and the dish page answers `404` with the
    right page in the browser, but the server's HTML has an empty body (Next renders a segment's
    not-found page only on the client; the console's `notFound()` pages do the same). Without
    JavaScript those error pages are blank; the menu itself works without it.
  - The pages ignore the restaurant's default language until P3-T02.b passes it.
  - The Playwright browser could not be downloaded here again; `e2e/diner.menu.spec.ts` ran only
    in CI. The pages, headers, error codes and `/api/revalidate` were checked by hand with `curl`
    against the built apps and the seed.

- **New in P3-T01.a** (ADR-049):
  - `POST /v1/public/devices` is limited only by the default 300 a minute per address, so
    `diner_devices` rows can be added in bulk, and a phone that drops its cookie counts by address
    again. The WAF (P10) and the security review of Phase 3 should look at it.
  - A publish that commits while a lookup reads the old pointer can put the old version back in
    the 15 s cache; the diner's `410` follow (P3-T01.b) covers it.
  - `CLIENT_IP_HEADER` must be set on the diner too when deploying (DEPLOYMENT §4); without it,
    every server-rendered read counts against the diner server's own address.

- **New in the security review of Phase 2** (details in `docs/SECURITY_REVIEW_P2.md`):
  - L4: the console relay trusts the client-IP header it receives, as the API does (Phase 1 L4);
    the firewall rule or Cloudflare Tunnel and an internal API address close it in P10.
  - L5: the QR PDF is drawn inside the API process (about 1.3 s of CPU for 200 tents), limited
    only by the 300-a-minute per-user limit. Give it a small limit of its own, or draw it in the
    worker, once P10's load test measures it.
  - L6: script injection on the console could try PINs through the relay with the tablet's
    cookie, bounded by the PIN limits. Keep user text out of `dangerouslySetInnerHTML`.
  - L7: closed in P3-T01.b. The diner's `/api/revalidate` refuses a missing secret, compares it
    in constant time and accepts only POST.
  - L8: the public availability route's Postgres reads (already in the P2-T09 list) belong in
    the P3 load test.
  - The matrix test now fails when a route has no row. A new route needs its row in the same
    commit; only `/__test` routes and `/v1/admin/*` (tested in `admin.int.test.ts`) are left out.
  - The Playwright browser could not be downloaded here again; browser tests ran only in CI.

- **New in P3-T04.a** (ADR-052):
  - ~~The sheet appears without the 220 ms slide of UX §5~~ (done in P3-T04.b: it slides in).
  - With no JavaScript the dish page lists the options as a form, but the "Price with your
    choices" line shows the base price and does not follow a pick.
  - The sheet and its focus return are checked only by Playwright in CI (no browser here);
    `e2e/diner.dish.spec.ts` reads the seeded, published Beit Tayta menu, so a test that
    republishes Beit Tayta with other Fattoush options would break it.
  - The sheet sits at the root layout, so any page that links to `/r/{slug}/d/{id}` opens it;
    a page that should not show it (none yet) must link with a full page load.

- **New in P3-T04.b** (ADR-052):
  - The "required choice has run out" rule has unit tests only; no browser test switches
    options off, so the seeded menu stays as other tests expect it.
  - The bottom button rule always gets "no table" in Phase 3; P4 must pass the diner's real
    seat and join state, or a seated diner would see "Join table to order".
  - Option allergen impact is shown as visible words, not the tooltip of UX §6.3 (safety
    information must work on a phone).
  - The Preview folds each dish's allergens in a disclosure (no sheet for a draft dish).
  - Sheets slide in but close at once, with no closing animation.
  - The Playwright browser could not be downloaded here again; browser tests ran only in CI.
- **New in P3-T09** (ADR-053):
  - The API image is 243 MB of 250; about 7 MB is left for every future API dependency.
  - Each change refreshes every open phone of that restaurant at once (one server render each).
    A busy dinner with many 86s could load the diner server; P10's load test should include it.
  - The polling fallback needs sticky sessions once there is more than one API instance.
  - Connection-state recovery is off (not supported by the classic Redis adapter); the page
    re-reads on reconnect instead. P4-T03 must keep this in mind for session rooms.
  - The browser test for the 2-second update (`e2e/diner.live.spec.ts`) ran only in CI.
  - CI found that the adapter's unawaited Valkey commands could fail as unhandled rejections when
    an app is stopped at once; `catchCommandErrors` now catches and logs them.
- **New in P3-T07.a** (ADR-056):
  - The stream is capped at about 200,000 entries: if the worker stops for a long time at a busy
    hour, the oldest events are trimmed before they are stored. P10's monitoring should alert on
    the `events.flush` job failing.
  - A worker that dies between storing and acknowledging a batch may store it twice. P8's rollups
    should count distinct devices, not rows, where it matters.
  - The API keeps each menu's dish list for 15 s, so events about a dish published seconds ago may
    be dropped.
  - A pushed commit mixes two concerns: `e0b95c7` carries the API route as well as the worker's
    flush (the API commit was refused by the message check and its files went into the next
    commit). Pushed history is not rewritten.
  - The plan's single "ingest then flush within 15 s" test is two tests, one per app (ADR-056
    deviations).
- **New in P3-T07.b** (ADR-056):
  - A beacon is fire-and-forget: the phone forgets an event once the browser takes the request, so
    an event whose request fails on the way (a network drop at that moment, the API down) is
    lost. Analytics only; the menu is never affected.
  - The phone sends nothing when its device cookie is missing (the API answers 401 and the events
    are gone). The menu registers the device as soon as it is interactive, well before the first
    10-second send; a diner who leaves within the first second may lose that visit's events.
  - The E2E check of the events ran only in CI.

- **New in P3-T08.a (ADR-057):**
  - The menu's first JavaScript (173 KB gzipped) is over UX §10's 130 KB (ceiling 180 KB).
    Lighthouse's simulated LCP (2.1 to 3.0 s) only warns; the hard 2.0 s limit is on the really
    slowed connection (1.5 s now), which runs from the same machine as the servers, so real
    distance to the servers is only modelled by the added latency.
  - `@radd/shared` is `"sideEffects": false`: a module there that must run on import would be
    silently dropped from bundles unless listed.
  - next-intl's message precompiling is marked experimental; a next-intl upgrade must keep the
    plural and Arabic dual checks green (`i18n.test.ts`, the diner's message tests).

- **New in P3-T08.b (ADR-058):**
  - The text size is kept in the browser's storage, so it is per browser, not per person: a
    diner who clears site data, or opens the menu in another browser, starts at A again. With
    JavaScript off the control is hidden and the menu shows at the normal size.
  - At A++ on a narrow phone, a long restaurant name or dish name wraps to more lines; nothing is
    cut, but the first screen shows fewer dishes. Pictures, icons and tap targets do not grow.
  - The text size journey and the new axe checks ran only in CI (no browser in the container).

- **New in the security review of Phase 3** (details in `docs/SECURITY_REVIEW_P3.md`):
  - L2: Valkey has no memory limit and no alert; a full Valkey stops rate limits, live updates and
    sessions together. P10: set `maxmemory`, keep `noeviction`, alert at 70%.
  - L3: event dedupe keys live 2 days; about 25 hours would do for event IDs (scan keys need the
    2 days). With P8's analytics retention.
  - L4: the API and the diner's server trust `CLIENT_IP_HEADER` (as Phase 1 and 2); reached
    without Cloudflare, a caller also dodges the new per-address limits. P10's firewall rule or
    Cloudflare Tunnel.
  - L5: anyone can inflate a restaurant's anonymous analytics counts within the limits. P8's
    reports should say they are counts of anonymous phones.
  - L6: past 30 new phones a minute behind one mobile address (carrier NAT), a phone gets no
    device cookie: the menu loads, live updates fall back to polling, its analytics wait. Revisit
    the number with P10's load test.
  - L7: raw Socket.IO transport connections are bounded only by the 10 s timeout; a WAF rule on
    `/socket.io/` in P10.
  - L8: table codes appear unmasked in request logs. Mask them in P4, when a code lets a phone
    join a table's order.
  - Browser tests and Lighthouse ran only in CI (no browser in the container).
- **New in the Phase 3 docs pass:**
  - The diner's demo screens (`e2e/diner.demo.spec.ts`) cannot wait for an idle network: the
    live menu keeps a connection open. They wait for fonts and started photos instead.
  - The demo pictures could not be copied into `docs/demo/phase-03/` from the container (the
    artifact download host is not reachable, as in Phase 2); they are in the `demo-screens`
    artifact of the PR's CI run for 14 days. A session with access can add them.
- **New at the Phase 3 merge (2026-12-17):**
  - The owner said the whole UI, theme, fonts and design need an overhaul. Scope and timing are
    open (§3, §11). Every console and diner screen built so far may change, so the visual
    reference pictures (`e2e/diner.rows.spec.ts-snapshots/`), the demo screens and the theme
    presets and type tokens in `packages/ui` will need remaking with it; Lighthouse and axe
    must still pass after it.

## 11. Owner: what only you can do

The full list with explanations is "Needs owner" in `docs/PROGRESS.md`; the per-phase test
scripts are in `OWNER_CHECKLIST.md` §8. Open items, most urgent first:

- ~~**Approve the Phase 6 plan**~~ ([PR #17](https://github.com/assemabdelmalak/demo/pull/17)): approved 2026-12-28 with all nine defaults.
- **Review [PR #18](https://github.com/assemabdelmalak/demo/pull/18) (Phase 6, Demo checkpoint P6)** and say "merge" or what to change, after the paid accuracy
  run below. It has the pictures and the demo steps; the script is `OWNER_CHECKLIST.md` §8, P6.
- **For the paid accuracy run, before Phase 6 can be merged** (about $3.60, never over $5): an Anthropic Console
  account with a card, its monthly spend limit, and an API key saved as the GitHub secret `ANTHROPIC_API_KEY`. Never
  paste the key in a chat or a file of the repository. Before the key goes in the `.env` of your own computer, set
  `AI_MONTHLY_BUDGET_USD=20` there: a file made before 2026-12-28 still says 100. Then say that the run may start.
- ~~**May a small pull request put the "Import accuracy" button on `master` before Phase 6 is merged?**~~ Yes (the owner,
  2026-12-29): merged as [PR #19](https://github.com/assemabdelmalak/demo/pull/19), 2026-12-29.
- **Helpful for Phase 6:** photos of real menus, with the restaurant's permission, two of them
  handwritten or on a chalkboard. The repository is public: attach them in the chat, never put them in it.
- ~~**Review and merge PR #16**~~ (Phase 5): merged 2026-12-26. Its script, `OWNER_CHECKLIST.md` §8, P5,
  is still worth running with real phones and a receipt printer.
- ~~**May owners and managers open the live floor?**~~ (P5-T03.c): yes, you said on 2026-12-24.
- ~~**Restaurants that add VAT on top of their prices**~~: you chose the VAT line on receipts on
  2026-12-24, so they add up and need no "Other charges" line. Built the same day.
- ~~**A shared receipt's language** (P5-T04.b)~~: you chose the restaurant's own on 2026-12-24 ("Yes,
  switch it"), for a phone that never chose a language. Built the same day.
- ~~**"incl. VAT" on the bills**~~: it stays, and receipts show it too (you, 2026-12-24).
- ~~**Tables where each phone orders on its own**~~: one person asking for the bill stops only that
  phone (you, 2026-12-24). Built the same day.

- ~~**Review and merge PR #10**~~ (Phase 4): merged 2026-12-22.

- ~~**PR #11**~~: merged into the phase branch by you on 2026-12-20; the tablets' same fix is in
  PR #10 too (2026-12-21).

- **Phase 4, optional:** security review L3: at a table where each phone orders on its own, the
  table page shows only the number of people instead of their initials. (The staff **Let in**
  button you asked for on 2026-12-19 is done and in PR #10.)

- ~~**Approve the Phase 4 plan**~~: approved 2026-12-18 with all six defaults ([PR #9](https://github.com/assemabdelmalak/demo/pull/9)).

- ~~**Phase 4, P4-T02.a (ADR-059), group ordering off with ordering on**~~: answered
  2026-12-18, "Each phone on its own"; built in P4-T08.c (§3).

- **Design overhaul (said at the Phase 3 merge, 2026-12-17):** you noted that the whole UI,
  theme, fonts and design need an overhaul. Its timing is settled: at the end of the whole build,
  after every phase (you, 2026-12-19: "as for the overhaul we will leave it till the end"; this
  replaces "right after Phase 4" from the Phase 4 plan's question 1). Still open for you: what it
  covers. No session starts design work until you describe it.

- ~~**Review and merge PR #6**~~ (Phase 3, Demo checkpoint P3): merged 2026-12-17.

- ~~**Phase 3, P3-T08.b (ADR-058):** Latin or Arabic letters on the text-size button on Arabic
  pages~~: you chose Arabic on 2026-12-23 ("Switch to arabic on arabic pages"). Arabic pages now
  show "أ" and أ / أ+ / أ++; English keeps "Aa" and A / A+ / A++.

- **Phase 3, P3-T08.a (ADR-057):** you chose to measure the photo time on a really slowed
  connection (2026-12-12). There it paints at 1.5 to 1.6 s, so 2.0 s is now a hard limit on that test.
  The menu's first JavaScript (173 KB) stays above UX §10's 130 KB, which Next.js and React alone
  exceed (about 132 KB); it keeps a 180 KB ceiling unless you want something else.

- **When you deploy staging or production:** set `CLIENT_IP_HEADER=cf-connecting-ip` on the
  API, the console (P2-T11.c) and the diner (P3-T01.a, ADR-049) (DEPLOYMENT §4).

- **Phase 3, from P3-T02.c:** the diner menu's footer keeps "Powered by Radd" for now (your
  answer, 2026-12-12). The privacy page and the allergen notice page are short drafts for you to
  read (plan default 6).

- **Phase 2 decisions (approved plan, "Open questions"):** work goes ahead on these defaults; say
  if you want a different choice, ideally before the task named.
  1. Console components: hand-made in shadcn's style; you do nothing (P2-T01.a).
  2. New restaurants default to "diners order, staff approve" (applied in P2-T01.b).
  3. LBP prices for new restaurants rounded to the nearest 5,000 (applied in P2-T01.b).
  4. Product name and domain: needed before tents are printed for real tables. The tents can be
     printed now (P2-T10.a), so print only test tents until the address is final.
  5. Old menu versions answer "gone" with the new number, never served again (P2-T08).
  6. A "free" tag allows a price of 0 (P2-T04).
  7. Seed photos: two placeholders drawn by code are in (P2-T02.c, hummus and knefeh); send two
     real dish photos if you want them instead.
  8. Kitchen stations are managed in their own section on the menu page, not inside the
     category's station picker as the plan said (ADR-038, P2-T03). Say if you want them back in
     the picker.
  9. A dish's allergens can be confirmed before the allergens its options add are confirmed;
     each option is confirmed on its own and diners see an unconfirmed one as "not confirmed"
     (ADR-039, P2-T07.a). Say if a dish should wait for its options.
  10. Only owners and managers can see allergen statuses that are not yet published; staff
      and kitchen see them on the published menu (ADR-039, P2-T07.a).
  11. Allergen choices save as soon as they are tapped, in the dish drawer and in the matrix;
      there is no Save button for them. Confirming stays a separate step with its checkbox
      (ADR-039, P2-T07.b). Say if you want a Save button on the Allergens tab.
- **Seed decisions (ADR-033), say if you want them changed:** the side (fries, salad) and sugar
  options are seeded with their allergen impact **not confirmed** (SEED_DATA confirms only the
  protein and bread options), so diners will see "allergen impact not confirmed" on them; the local
  super admin's password is `DemoAdmin!2026`; staff names are invented.
- **Let sessions push the phase branch:** keep the sentence in §0 in your prompt (the prompts in
  `docs/sessions/` already include it).
- Repository visibility (public vs private), the licence text, branch protection on `master`,
  GHCR package visibility, the Renovate app.
- Sentry projects, a native-speaker review of the Arabic copy (Phase 2 adds many console
  strings), Node 26 timing.
- Later: pricing and pilot restaurants (`OWNER_CHECKLIST.md` §1).

## 12. Session log

### 2026-12-29 — An AI limit for each restaurant · branch `claude/p6-restaurant-ai-limit`
- **Result:** one restaurant's account uses at most $5 of the $20 a month for AI (the owner, 2026-12-29: "Yes to both"; ADR-075, its last
  section). At its limit AI stops for that account alone until the next month, with the words the screens had already; everything done by hand
  goes on. No real AI call. On `phase/06-ai-import`, in PR #18.
- **Decided here, changeable:** the $5 are for an organisation, so branches of one owner share them; the same message for both limits.
- **New setting:** `AI_MONTHLY_BUDGET_PER_ORG_USD`, 5 when it is not set. No migration, no new dependency, no API change.
- **How it was checked:** every gate of §6 in the container, except the 42 integration tests that need the file store, which ran in CI. Three
  faults put in by hand (no lock, running calls not counted, spent money not counted) were each caught.
- **Tests:** unit 3365 (+1), integration 721 (+9), e2e-smoke 258, e2e-group 6.
- **CI:** [CI 692](https://github.com/assemabdelmalak/demo/actions/runs/52500042058), [Docker 629](https://github.com/assemabdelmalak/demo/actions/runs/52500042034), on `bd5cf84`, the final code, with no second tries. The checks after it are on the pull request.
- **Open for the owner:** nothing new.

### 2026-12-29 — Phase 6 docs pass, acceptance audit, PR #18 · branch `claude/p6-docs-pr`
- **Result:** Phase 6 is ready for the owner: [PR #18](https://github.com/assemabdelmalak/demo/pull/18) from `phase/06-ai-import` to `master`, open and not merged. The
  **paid accuracy run is owed before the merge**, on the owner's word. No real AI call.
- **Acceptance audit** (`docs/ACCEPTANCE_P6.md`): 88 lines, 67 met, 11 met differently with a recorded decision, 10 not met or later: four
  wait for the paid run or the owner's key, two for the owner's own hands or menus, four belong to later phases. The audit itself found nothing to fix in the code.
- **CI:** the console's browser tests run in two parts, so `e2e-smoke` has three (`diner`, `console-menu`, `console-service`), with the same
  258 tests. The guard in `lint` fails when a spec file is in none or in two. Pictures of Phase 6's screens are taken by the tests that open them.
- **A timed test** of the security review (M3) failed twice on busy machines, once on that session's last push (CI 670; CI 671 on the same
  commit is green). It has more room now, and the old code still fails it.
- **Specs as built:** AI_ARCHITECTURE (part A, §B7.4, §B9), ARCHITECTURE §4 and §12, UX_SPEC §7, SECURITY §2, PRD R2, TESTING §6, IMPLEMENTATION_PLAN
  §PHASE 6, OWNER_CHECKLIST (the P6 script, keys, the lawyer's line about menu photos).
- **How it was checked:** lint, types, unit tests, build, format, the i18n check, the CI guard, `pnpm audit`, the simulated accuracy run and the
  integration tests in the container; the browser tests in CI.
- **Fixed:** after **Looks right** in the list of translations, the focus could fall to the page instead of moving to the next entry, when the
  browser drew a frame before the list was updated (`69e624a`, from P6-T04.b). `suggestion-list.tsx`, `allergen-matrix.tsx` and `dish-allergens.tsx`
  move the focus on the next frame too; they were never seen to fail.
- **Code scan:** CodeQL failed the pull request with six alerts in Phase 6's code; all are fixed (`1d4961e`).
- **Dependencies:** none. No migration.
- **Tests:** unit 3364, integration 712, e2e-smoke 258, e2e-group 6.
- **CI:** [CI 675](https://github.com/assemabdelmalak/demo/actions/runs/52462671804), [Docker 613](https://github.com/assemabdelmalak/demo/actions/runs/52462671853), [CodeQL 119](https://github.com/assemabdelmalak/demo/actions/runs/52462671809) on the pull request, all green on `a64ebac`; one browser test needed a second try there, which led to
  the fix below. The runs after it are the checks on the pull request. The demo pictures were taken and uploaded,
  but a session cannot open them (GitHub's file store is closed to the container): nobody has looked at them yet.
- **Open for the owner:** the review, and the paid run (key, word, its button).

### 2026-12-29 — Security review of Phase 6 · branch `claude/p6-security-review`
- **Result:** one High, three Medium and four Low findings, all fixed, each with a test that failed before. Nobody reached another
  restaurant's import, nothing but a person set or confirmed an allergen, and the key and the menu's pictures stayed where they
  belong. Report: `docs/SECURITY_REVIEW_P6.md`. No real AI call. `phase/06-ai-import` fast-forwarded.
- **Fixed:** **H1** one crafted CSV menu could hold up the worker, and every restaurant's live orders, for over an hour
  (`17adb4c`); **M1** joining the pages of a very long menu did the same for a minute (`da24e4f`); **M2** every change of a draft
  left a copy of it in Valkey for a day (`81d2756`); **M3** a full glossary held it up for 25 seconds (`ab83e50`);
  **L1** a failed job kept database values in the queue, open since the Phase 5 review (`bdf1605`); **L2** a menu's text could close
  its own tag, **L3** "gluten-free" in a heading was not flagged, **L4** half a character failed a page (`f965339`).
- **Decided here, changeable:** at most 1,000 dishes in a draft when they are added by hand.
- **How it was checked:** lint, types, unit tests, build, format, the i18n check, the API description, the simulated accuracy
  tests and the integration tests in the container, except those that need the file store, which ran in CI. The rewritten functions gave
  the same answers as the old ones on more than 5,000 random inputs each. Hostile pictures were tried on the real code.
- **Specs:** SECURITY T11, §2, §3; API §1 and the draft route; ADR-015, ADR-076, ADR-077, ADR-078, ADR-079.
- **Dependencies:** none. No migration.
- **Tests:** unit 3364 (+9), integration 712 (+3), e2e-smoke 258, e2e-group 6, none of them on a second try.
- **CI:** [CI 669](https://github.com/assemabdelmalak/demo/actions/runs/52456348607), [Docker 607](https://github.com/assemabdelmalak/demo/actions/runs/52456348608), [Lighthouse 228](https://github.com/assemabdelmalak/demo/actions/runs/52456348628), on `ab83e50`, the final code. Session 12's last runs (CI 667 and 668) ended green too.
- **Open for the owner:** one question, in this session's report. The key and a word for the paid accuracy run, and its button, are still
  open (§11).

### 2026-12-29 — P6-T04.b translation screens · branch `claude/p6-t04b-translation-screens`
- **Result:** the owner fills the missing language of the whole menu, a category or a dish with one press, and goes through what AI
  wrote (ADR-079, P6-T04.b section). Each machine translation stands beside the words it was made from, with **Looks right** and
  **Edit**; the mark shows on dishes, categories and groups of options. Dishes with confirmed allergens wait for a question that
  says how many will need confirming again. **Your own words** is the glossary's page. No real AI call. `phase/06-ai-import`
  fast-forwarded.
- **Decided here, changeable:** no button that calls all translations right at once; a changed name or description only offers to
  empty its old translation; publishing does not ask about unchecked translations.
- **Changed from earlier tasks:** a drawer that is open while its dish, category or group changes on the server takes the changes in,
  except where the owner typed. Following a run of AI is shared with the allergen suggestions.
- **Dependencies:** none.
- **How it was checked:** lint, types, unit tests, build, format, the i18n check and the integration tests in the container, except
  the 42 that need the file store, which ran in CI; seven faults put in by hand, all caught; the pages read as text from a running
  copy in both languages. The browser tests ran only in CI (no browser in the container). The screens were looked at in pictures from CI
  (the menu page, a drawer, the question and the glossary, in English, Arabic and on the tablet).
- **Tests:** unit 3355 (+11), integration 709 (+3), e2e-smoke 258 (+3), e2e-group 6.
- **CI:** [CI 663](https://github.com/assemabdelmalak/demo/actions/runs/52448343772) is green on `118e85e`, the final code (the two commits after it only took and removed pictures). One older test needed a second try: scenario 9 of the group suite (an old tab of a closed
  table) on the Arabic tablet, as in P6-T05.
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-29 — P6-T03.c adding the dishes · branch `claude/p6-t03c-apply`
- **Result:** an import ends on the menu (ADR-078, P6-T03.c section). **Add the accepted dishes to your menu** asks once and adds
  them hidden, in one transaction and once, however often it is pressed. Allergens stay unknown, with the printed and suggested ones
  beside them for the owner. The summary says how many were added, are hidden and have no confirmed allergens, and has **Show the
  imported dishes**, **Check allergens** and the way to publishing. A new restaurant's settings page leads to the import.
  No real AI call. `phase/06-ai-import` fast-forwarded.
- **Decided here, changeable:** dishes nobody checked may stay behind, after a question that says so; "spicy" is level 2 of 3; extras
  are a group named **Extras**; one price with words ("the kilo") is a size; a printed "nut-free" is not carried over.
- **Changed from earlier tasks:** an open draft marks and leaves out a dish that came onto the menu since it was read; a single price
  with words needs them in the first language before the dish is accepted.
- **Dependencies:** none.
- **How it was checked:** lint, types, unit tests, build, format, the i18n check and every integration test in the container (only the
  2 PostgreSQL 17 checks fail there, as always); eight faults put in by hand, all caught. The browser tests ran only in CI (no Playwright
  browser in the container); the screens were looked at in pictures printed by CI 657 (the settings card, the unnamed category, the question and the summary, in English, Arabic and on the tablet; the Arabic picture of the question was damaged in the log and was not seen).
- **Tests:** unit 3344 (+9), integration 706 (+7), e2e-smoke 255 (+3), e2e-group 6.
- **CI:** 656 and 657 were red only on the new browser test's own mistakes (it compared unformatted plural messages; it matched "حمّص" inside "محمّص"); 658 is green on the final code.
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-29 — P6-T03.b checking the draft · branch `claude/p6-t03b-review-screen`
- **Result:** the owner checks an imported menu beside its photos (ADR-078, P6-T03.b section). One page of the menu at a time:
  the photo, with zoom, and its dishes; every field can be corrected in place; what is odd is said in words. Clear dishes
  are accepted a page at a time, flagged and handwritten ones only one by one. The questions about currency, thousands and
  converting, a missed dish, a page read again and missing languages are there too. Two people cannot overwrite each other.
  Nothing reaches the menu: that is P6-T03.c. No real AI call. `phase/06-ai-import` fast-forwarded.
- **Different from the plan:** the pages are numbers, not small pictures (each would load a whole private photo).
- **Changed from earlier tasks:** `ImportRead` is gone, its place is the review; the stand-in can read a handwritten page and one in
  pounds; the import tests share `e2e/import-helpers.ts`; the
  worker's test "stores no phone number anywhere" leaves out ids and times before it looks for "987": a random id ended in
  "a9878" and turned CI 652 red. It still fails when a number is planted.
- **Dependencies:** none.
- **How it was checked:** lint, types, unit tests, build, format, the i18n check and the import and authorisation tests of the
  API and all of the worker's in the container; thirteen faults put in by hand in the rules, eleven caught at once, one
  after a new check, and one showed a condition that did nothing, now removed. The browser tests ran only in CI (no Playwright browser in the
  container). The screens were looked at in pictures printed once into CI 651's log (360 px in both languages, and a tablet). After that the
  price moved up in the form and the photo's frame fits a wide photo; those last two changes were tested, not looked at again.
- **Tests:** unit 3335 (+21), integration 699, e2e-smoke 252 (+6), e2e-group 6.
- **CI:** [CI 653](https://github.com/assemabdelmalak/demo/actions/runs/52430844633) and [Docker 591](https://github.com/assemabdelmalak/demo/actions/runs/52430844671) green on `41a7600`, [Lighthouse 222](https://github.com/assemabdelmalak/demo/actions/runs/52424678090) green on `68824d5` (nothing it watches changed since). Red on the way: CI 651, four of the new browser tests
  (after **Leave out** the focus stayed on a button that had turned into **Take it in**, so a double tap undid it: fixed), and
  CI 652, the worker's phone number test, by a random id (see above).
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-29 — P6-T03.a upload and progress · branch `claude/p6-t03a-upload-screen`
- **Result:** the import has its first screen (ADR-076, P6-T03.a section). An owner or manager opens **Menu → Import a menu**, reads
  what happens to the photos, takes photos or chooses files (photos, PDF, CSV), puts the pages in order, turns or removes
  them, and presses **Read 6 pages**. The page uploads them, follows the reading live, and says when the draft is there
  and which pages could not be read, with **Read again**. A lost connection costs only what was on its way; a running
  import can be stopped; with AI off the page says so. Checking the dishes is the next session. No real AI call.
  `phase/06-ai-import` fast-forwarded.
- **Different from the plan:** one read route more (`GET …/imports/current`); more than 30 pages are cut at 30 with a message
  instead of refused.
- **Changed from earlier tasks:** the stand-in cannot read a CSV file that asks for it (for tests); `useUploadDeps` and
  `sleep` of the upload screen are shared; ESLint skips the copied PDF.js files.
- **Dependencies:** `pdfjs-dist` 6.5.438 (console; approved in the plan, question 4), without its optional native canvas.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, the i18n check and the integration tests of the API,
  worker and database in the container (one API test failed in a run that overlapped a rebuild of a package; all 455
  passed on the next run and in CI); twelve faults put in by hand, all caught; the whole path once by hand against
  local servers. The browser tests ran only in CI (no Playwright browser in the container). The screens were looked at in
  pictures printed once into CI's log, at 360 px in both languages and on a tablet; that step is taken out again.
- **Tests:** unit 3314 (+45), integration 699 (+1), e2e-smoke 246 (+9), e2e-group 6.
- **CI:** [CI 648](https://github.com/assemabdelmalak/demo/actions/runs/52419352822) and [Docker 586](https://github.com/assemabdelmalak/demo/actions/runs/52419352811) on `578664e`, the last code commit, and
  [Lighthouse 220](https://github.com/assemabdelmalak/demo/actions/runs/52416377565) on `9e51785` (it runs only when a page it measures can have changed); every job
  green. CI 647 failed on one accessibility check: the name of the **Read again** button did not begin with its words.
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-28 — P6-T05 allergen suggestions · branch `claude/p6-t05-allergens`
- **Result:** AI points out allergens for the owner to check (ADR-080): with **Suggest allergens** on the allergens page (the
  selected dishes, or all that are not confirmed) and in the dish drawer, and in every import before its draft opens. Each
  suggestion says why, in English and Arabic. It can say "contains" or "may contain traces", never "not present"; nothing
  is chosen until the owner taps it, and diners read nothing of it. The worker's database role can no longer write a
  status, so no job can. The first screens that use AI; no real AI call. `phase/06-ai-import` fast-forwarded.
- **Different from the plan:** reasons in both languages and the narrower role need a small migration (`0030`); no
  confidence number; one route more (how a run is going); on the allergens page the suggestions are a list above the
  table, whose cells have no room for a reason.
- **Changed from earlier tasks:** `POST …/allergens/suggest` answers `202` instead of a list (it was a stub). What
  translating and suggesting share moved to `eachBatch` (`client/ask.ts`), `readAiRun` (`apps/api/src/ai/ai-run.ts`) and
  `runFailure` (`apps/worker/src/ai/ai-calls.ts`). CI's `e2e-smoke` runs the worker with the stand-in.
- **Dependencies:** none.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, the i18n check, `pnpm eval:import` (free) and
  every integration test in the container; ten faults put in by hand, nine caught by the tests and the
  tenth (a missing organisation filter) by the database's row rules; the whole path once by hand against local servers; the browser tests ran only in CI (no Playwright browser in the
  container); everything in CI.
- **Tests:** unit 3269 (+22), integration 698 (+17), e2e-smoke 237 (+2), e2e-group 6.
- **CI:** [CI 644](https://github.com/assemabdelmalak/demo/actions/runs/52410880979) and [Docker 582](https://github.com/assemabdelmalak/demo/actions/runs/52410881050) on `59e3e43`, the last code commit, and [Lighthouse 218](https://github.com/assemabdelmalak/demo/actions/runs/52408272481) on `70bf0d0` (it runs only when a page it measures can have changed); every job green. CI 643 failed on the new browser test's own setup. Two older tests needed a second try, see §10.
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-28 — P6-T04.a translation · branch `claude/p6-t04a-translation`
- **Result:** a menu import opens in both languages, and an existing menu can have its missing language filled (ADR-079).
  Only empty places are filled, also when the owner types while it runs, and what the machine wrote is marked until a
  person changes it. Every answer is checked: an added "nut-free" or "vegan" or a lost warning is refused. Dishes with
  confirmed allergens stay confirmed. The owner's own list of words wins over the AI. When AI is off or at its limit, the
  import opens all the same and says why. No screen yet, no real AI call. `phase/06-ai-import` fast-forwarded.
- **Different from the plan:** a text that itself says "nut-free" is never translated by AI; two routes more (how a
  translation is going, translating a draft on demand); a small migration (`0029`).
- **Changed from P6-T02.c:** `import.finalize` works in steps, with no transaction open while a model answers; four can run
  at once instead of two.
- **Dependencies:** none.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, the i18n check, `pnpm eval:import` (free) and
  every integration test in the container; eighteen faults put in by hand, all caught (one only after a new test);
  everything in CI.
- **Tests:** unit 3247 (+86), integration 681 (+33), e2e-smoke 235, e2e-group 6.
- **CI:** [CI 640](https://github.com/assemabdelmalak/demo/actions/runs/52401945902), [Docker 578](https://github.com/assemabdelmalak/demo/actions/runs/52401945894), [Lighthouse 216](https://github.com/assemabdelmalak/demo/actions/runs/52401945838) on `325157f`, the last code commit; every job green.
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-28 — P6-T02.c merge and draft · branch `claude/p6-t02c-merge-draft`
- **Result:** the pages of an import become one draft menu (ADR-078). Categories that run on are joined, a dish printed
  twice is one, and what only looks the same stays twice and is flagged. Prices are worked out in the restaurant's
  currency, with at most three questions for the whole menu: which currency, in thousands or not, convert or not. A
  dish the menu has already is marked and left out. Owners and managers can read the draft, correct, accept or leave
  out each dish, accept the clear ones of a page at once, and have a page read again. Nothing of it reaches the menu:
  Apply is P6-T03.c. No screen yet, no real AI call. `phase/06-ai-import` fast-forwarded.
- **On the ten sample menus** read without a mistake, all 343 dishes come out once, at their price.
- **Different from the plan:** two dishes join only when description and extras agree too, so that none is lost; a small
  migration (`0028`), so that pages read again count towards the day.
- **Changed from P6-T02.b:** the last page queues `import.finalize`; a page of a draft that cannot be read again never
  ends the import; a page the owner asks for again goes to the stronger model at once.
- **Dependencies:** none.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, the i18n check, every integration test of
  the worker and the database and the API's import, authorisation and realtime ones in the container; eight faults put in
  by hand, all caught (two only after a new test); everything in CI.
- **Tests:** unit 3161 (+69), integration 648 (+17), e2e-smoke 235, e2e-group 6.
- **CI:** [CI 637](https://github.com/assemabdelmalak/demo/actions/runs/52393347919), [Docker 575](https://github.com/assemabdelmalak/demo/actions/runs/52393348012), [Lighthouse 214](https://github.com/assemabdelmalak/demo/actions/runs/52393347918) on `4b91898`, the last code commit; every job green.
- **Open for the owner:** nothing new. The key and a word for the paid accuracy run, and its button, are still open (§11).

### 2026-12-28 — P6-T06 accuracy tests · branch `claude/p6-t06-accuracy-tests`
- **Result:** ten made-up menus (18 pages, 343 dishes, 101 of them difficult) with their right answers, a runner, a
  report and a workflow (ADR-081). `pnpm eval:import` is free: a simulated reader copies every page perfectly, and our own
  code turns that into the right menu, every dish, price, size and extra, with no false alarm except where the plan
  wants one (handwriting; "450" for 450,000 pounds). `phase/06-ai-import` fast-forwarded.
- **Owed: the paid run.** Built without the owner's key, as the approved plan allows. No real AI call was made, and
  nobody looked whether a key is there. How to start it: the box in §3.
- **Nothing pays by itself:** `--live` is needed, GitHub starts other than by hand are refused, and CI fails if a
  workflow is changed to allow one. Each lock was tried: push, pull request, timer, another workflow.
- **Found:** GitHub shows the button of a hand-started workflow only when its file is on `master` (§11, the owner's
  choice). Extras are never checked by the second reader (§3 notes).
- **Different from the plan:** the workflow and the command are free unless told otherwise; paid answers are kept, so a
  changed rule can be judged again without paying.
- **Changed from P6-T02.b:** `readMenuPage` takes `secondReader: false`, for these tests only; pairing by name moved
  into `pairByName`, same behaviour.
- **Dependencies:** none. Font files from `@fontsource` 5.3.1 were used once in the container to draw the pictures and
  are not in the repository.
- **How it was checked:** lint, types, unit tests, build, format, the i18n check and the CI guards in the container,
  every drawn page looked at, seven faults put in by hand and caught; everything in CI.
- **Tests:** unit 3092 (+116: ai 98, worker 18), integration 631, e2e-smoke 235, e2e-group 6.
- **CI:** [CI 633](https://github.com/assemabdelmalak/demo/actions/runs/52384798852), [Docker 571](https://github.com/assemabdelmalak/demo/actions/runs/52384798847) on `0224fa3`, the last code commit; every job green.
- **Open for the owner:** the key and a word to start the paid run, and the small pull request for its button (§11).

### 2026-12-28 — P6-T02.b reading a page · branch `claude/p6-t02b-read-page`
- **Result:** the worker reads the pages of an import (ADR-077). One model copies the page, a second one copies only
  names and prices, and code turns printed prices into exact money, compares the two and flags what a person must
  look at. A handwritten or difficult page goes to the stronger model. Printed allergen warnings become suggestions,
  claims such as "nut-free" are taken out of the text and flagged. Phone numbers and web addresses are dropped. A page that cannot
  be read leaves the others usable; when AI is off or at its limit the import ends and says why. Owners and managers
  hear the progress live. All of it on the stand-in: no real AI call. `phase/06-ai-import` fast-forwarded.
- **Different from the plan:** no migration; the model gives no confidence number; the format has no nullable field.
- **Changed from earlier tasks:** the page jobs get four attempts, 10, 20 and 40 seconds apart (three, 1 and 2
  before); `GET …/imports/{id}` gained `stage` and `failure`; `/staff` joins owners and managers to
  `org:{oid}:imports`; the test "needs no key for the stand-in" asks for a feature that has no answer yet, since
  reading has one now.
- **Dependencies:** no new library. `packages/ai` now uses `@radd/shared`, and the coverage tool that
  `packages/shared` has, with the 95 % rule for `safety/`.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, the i18n check, every worker
  integration test and the API's import and realtime ones in the container; everything in CI. Anthropic's pages on
  structured output, its format rules and vision were read the same day.
- **Tests:** unit 2976 (+254), integration 631 (+22: worker 21, API 1), e2e-smoke 235, e2e-group 6.
- **CI:** [CI 628](https://github.com/assemabdelmalak/demo/actions/runs/52377915413), [Docker 566](https://github.com/assemabdelmalak/demo/actions/runs/52377915472), [Lighthouse 211](https://github.com/assemabdelmalak/demo/actions/runs/52377915491) on `7b58742`, the last code commit; every job green.
- **Open for the owner:** the Anthropic key before P6-T06, the next session.

### 2026-12-28 — P6-T02.a import files and jobs · branch `claude/p6-t02a-menu-uploads`
- **Result:** the API and the worker take the pages of a paper menu and keep them private (ADR-076). A photo becomes
  one clean private copy without its place, time or phone, and the original is deleted; a CSV file is counted in
  parts. An import can be started, read and cancelled, and a page seen through a 10-minute link, by owners and
  managers of that restaurant only. Limits: 30 pages an import, 60 a day for an organisation, one open import for a
  restaurant. A daily job deletes files, page texts and drafts 30 days after the import was last touched, and files no
  import used after 7 days. Nothing reads a page yet, and no screen uses this yet. `phase/06-ai-import`
  fast-forwarded.
- **Different from the plan:** migration `0027`, not `0026`; the routes keep `/restaurants/{rid}` in front; files no
  import used have a date of their own.
- **Migration `0027`:** the kind `menu_page`, the reason `too_small`, `assets.page_count`, an import's draft version
  and deletion date, one open import for a restaurant, a file in one import only, two worker functions. No new
  dependency. No AI call.
- **A test changed:** `assets.test.ts` said that no kind takes another kind's type; `menu_page` and `image` are both
  photos and take the same three, which a test of its own now says. Every other pair is checked as before.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, and the storage, database, worker
  and API integration tests of this task in the container; everything in CI. The picture limits were read on
  Anthropic's vision page the same day.
- **Tests:** unit 2722 (+20: shared 15, worker 5), integration 609 (+25: API 13, worker 9, db 2, storage 1), e2e-smoke 235, e2e-group 6.
- **CI:** [CI 625](https://github.com/assemabdelmalak/demo/actions/runs/52370560916), [Docker 563](https://github.com/assemabdelmalak/demo/actions/runs/52370560897), [Lighthouse 209](https://github.com/assemabdelmalak/demo/actions/runs/52370561593) on `d2ce095`, the last code commit; every job green.
- **Open for the owner:** nothing new. The Anthropic key before P6-T06, the session after next.

### 2026-12-28 — P6-T01.b costs and switches · branch `claude/p6-t01b-ai-budget`
- **Result:** no AI call leaves without its highest possible cost set aside within the month's limit, $20 for
  all restaurants together (ADR-075, P6-T01.b section). The real cost replaces it after, for the month and for
  the organisation. At the limit, with `AI_ENABLED=false`, without a key, for an organisation switched off, or
  when the books cannot be read, every call gets the same answer, "AI is off", with the reason. `phase/06-ai-import`
  fast-forwarded.
- **Different from the plan:** a call whose worker died counts as spent in full instead of being given back
  (it may have been billed); a second table, `ai_spend_holds`, finds such calls.
- **Changed from P6-T01.a:** `LLM_CLIENT` is never null, and a request names its organisation.
- **New variable:** `AI_PROVIDER` (`anthropic`, or `mock` for the stand-in; refused on staging and production).
  `AI_MONTHLY_BUDGET_USD` defaults to 20 (100 before).
- **Migration `0026`:** `ai_spend`, `ai_spend_holds`, `worker_expired_ai_spend_holds`. No new dependency.
- **How it was checked:** lint, types, unit tests, build, format, `pnpm openapi`, and the database and spending
  integration tests in the container; everything in CI. Prices, picture sizes and the format's extra words were read
  on Anthropic's pages the same day.
- **Tests:** unit 2702 (+35: ai 31, config 4), integration 584 (+11: worker 10, db 1), e2e-smoke 235, e2e-group 6.
- **CI:** [CI 622](https://github.com/assemabdelmalak/demo/actions/runs/52364304557), [Docker 560](https://github.com/assemabdelmalak/demo/actions/runs/52364304489), [Lighthouse 207](https://github.com/assemabdelmalak/demo/actions/runs/52364304532) on `05af8d8`, the last code commit; every job green.
- **Open for the owner:** the `.env` on their computer (§11). The Anthropic key before P6-T06.

### 2026-12-28 — P6-T01.a the AI client · branch `claude/p6-t01a-ai-client`
- **Result:** `phase/06-ai-import` created from `origin/master` and fast-forwarded to this work.
  `packages/ai` can ask Claude for an answer in a fixed format and hands back checked data or a typed
  failure (ADR-075): declined, cut off, wrong format, too late, service busy, account problem. One more try
  when an answer cannot be used; 120 s an attempt; the tokens of every attempt counted. A stand-in answers
  in tests, with no key and no cost. Only the worker has it; nothing uses it yet, and without a key it is off.
- **CI:** `e2e-smoke` runs as two halves side by side, the same 235 tests (diner 142, console 93): 9 and
  15 minutes instead of 22 in one. A guard in `lint` fails when a browser spec is in no half.
- **Fixed on the way:** the "seated for N min" text that differed between server and browser when a minute
  turned (React #418), on the table's detail, the floor and the kitchen (`useNow`). It had failed a browser
  test twice.
- **Different from the plan:** `AnthropicClient` and `MockLlmClient` are two `LlmTransport`s under one
  `StructuredLlmClient`, so the money guard of P6-T01.b can wrap each attempt. One output ceiling (16,000)
  for the worker's five jobs.
- **Dependency:** `@anthropic-ai/sdk` 1.25.0 (published 2026-12-22), installed on the owner's yes of
  2026-12-28. Worker image 226 MB (224 before), helped by dropping third-party TypeScript sources; API
  image 247 MB, unchanged by this task.
- **New variables,** all with defaults: `AI_MODEL_IMPORT_CHECK`, `AI_EFFORT_IMPORT`,
  `AI_EFFORT_IMPORT_CHECK`, `AI_EFFORT_TRANSLATE`, `AI_EFFORT_ALLERGEN_SUGGEST`, `AI_JOB_MAX_OUTPUT_TOKENS`,
  `AI_JOB_TIMEOUT_MS`; `.env.example` now names the 5.6 models for
  import, translation and allergens; an older `.env` keeps 5.5 until it is changed.
- **How it was checked:** lint, types, unit tests, build, `pnpm openapi` and the i18n check in the container;
  integration and browser tests in CI.
- **Tests:** unit 2667 (+57: ai 52, console 3, worker 2), integration 573, e2e-smoke 235, e2e-group 6.
- **CI:** [CI 619](https://github.com/assemabdelmalak/demo/actions/runs/52359228433), [Docker 557](https://github.com/assemabdelmalak/demo/actions/runs/52359228405) on `731d2c0`, the last code commit; every job green, no test needed a second try.
- **Open for the owner:** nothing for P6-T01.b. The Anthropic key before P6-T06 (§11).

### 2026-12-28 — Phase 6 plan approved · branch `claude/p6-plan`
- **Owner:** "Yes to all nine" (2026-12-28): Claude reads the menus; $20 a month and 30 pages an import;
  photos, PDF and CSV; two new libraries, and sessions may install the project's packages in their cloud
  workspace; menu photos deleted 30 days after the import; flagged dishes accepted one by one; allergen
  suggestions never "not present"; dishes already on the menu left alone; currency conversion offered.
- **Recorded** in the plan, §2 to §5, §11 and PROGRESS; [PR #17](https://github.com/assemabdelmalak/demo/pull/17) merged. Docs only, nothing built.

### 2026-12-27 — Phase 6 plan · branch `claude/p6-plan`
- **Result:** `docs/plans/phase-06-plan.md` written from the specs, the code on `master` (`94b6cff`) and
  official pages read the same day, in the Phase 5 plan's format: 14 sessions (12 build tasks, the
  security review, the docs pass), seven design decisions (ADR-075 to ADR-081, written into DECISIONS by
  the tasks that build them), costs, what happens to the photos, how mistakes are caught, Arabic and
  handwriting, risks, nine open questions with defaults. [PR #17](https://github.com/assemabdelmalak/demo/pull/17) to `master`.
- **Stricter than the October spec, on purpose:** AI never suggests that an allergen is absent; prices
  come back as printed and code turns them into money; menu photos never get public copies; diet labels
  are taken only when printed; accuracy tests never run by themselves.
- **Different from the spec:** Sonnet 5.6 and Opus 5.6 (out since 2026-12-21, same prices as 5.5); PDFs
  become pictures in the owner's browser; Excel left out by default; no Langfuse before Phase 7. The
  tasks correct the specs when they build it.
- **Also recorded:** PR #16 merged on 2026-12-26 and the owner's go for this plan, 2026-12-27 (§2, §3,
  §4, §10, §11, PROGRESS).
- **Tests:** none run (docs only); no AI call made, nothing installed; CI on the pull request.

### 2026-12-24 — Phase 5 docs pass, acceptance audit, PR #16 · branch `claude/p5-docs-pr`
- **Result:** [PR #16](https://github.com/assemabdelmalak/demo/pull/16) from `phase/05-bill` to `master` is open for the owner; not merged.
  `phase/05-bill` fast-forwarded to this work.
- **Acceptance audit** (`docs/ACCEPTANCE_P5.md`): 93 lines of P5-T01 to P5-T06, the owner's answers, the plan's
  and GROUP_ORDERING's extra lines and the demo checkpoint: 80 met, 8 met differently with a recorded
  decision, 5 not met or later (opening a closed table again; putting two tables together; the French words;
  the owner's run with real phones; a real receipt printer). Nothing needed fixing in the code.
- **Docs:** GROUP_ORDERING §8 and §10 (what was not built says so), UX_SPEC §8 (the bill's words as they
  are), IMPLEMENTATION_PLAN (as-built notes for P5-T01 to P5-T03), DECISIONS (titles of ADR-070 and ADR-074),
  the plan's first lines (the VAT line), OWNER_CHECKLIST §8's Phase 5 script, with every amount worked out for
  four people. The other specs were already as built. The owner's four answers of 2026-12-24 are the same in
  every document that names them.
- **How it was checked:** the project's packages were not installed in this container; the code and tests were
  read, and the results are CI's. No app change, no migration, no dependency.
- **Tests:** unit 2610, integration 573, e2e-smoke 235, e2e-group 6: unchanged, all passed on the pull request.
- **CI:** [CI 600](https://github.com/assemabdelmalak/demo/actions/runs/51588287007), [Docker 542](https://github.com/assemabdelmalak/demo/actions/runs/51588286857), [CodeQL 109](https://github.com/assemabdelmalak/demo/actions/runs/51588286910) on the pull request, every job green; CodeQL found nothing. Lighthouse did not run (no app change).
- **Open for the owner:** review and merge [PR #16](https://github.com/assemabdelmalak/demo/pull/16).

### 2026-12-24 — Security review of Phase 5 · branch `claude/p5-security-review`
- **Result:** no High finding. No amount came from a phone, nobody was paid for beyond their due, no role
  did more than GROUP_ORDERING §6 allows, no table was reached through another restaurant, no receipt link
  showed another person's dishes, and a phone that orders alone learned nothing of another's bill. One Medium
  and five Low findings fixed, each with a test; three Low items listed for later (§10). Report:
  `docs/SECURITY_REVIEW_P5.md`. `phase/05-bill` fast-forwarded to this work.
- **Fixed:** **M1** a failed database statement wrote every value it was sent into logs and Sentry
  (`cf5447f`; **since Phase 1, so also on `master`**); **L1** one phone changing the split quickly used up the
  others' bill reads, now 10 changes a person a minute (`bce9ed4`); **L2** the API's database role could
  rewrite a payment, now it can only void one (`c3fc52d`, migration `0025`); **L3** a table label could run
  as a formula where files are split at semicolons (`d60da4f`); **L4** a card's whole number could be kept as
  a payment's reference (`38b6828`); **L5** a name starting with a soft hyphen stopped the table's bill
  from printing (`a000c02`).
- **How it was done:** the project's packages were not installed in this container. The tests were pushed
  before the fixes and failed as expected in [CI 592](https://github.com/assemabdelmalak/demo/actions/runs/51581925020)
  (M1, L1, L2); L5 was found by a test of odd names in [CI 593](https://github.com/assemabdelmalak/demo/actions/runs/51582264855).
  L3 and L4 were found by reading the code; their tests came with the fixes.
- **Specs:** SECURITY §1 to §3; API §8; DATA_MODEL §8; DECISIONS ADR-070, ADR-072, ADR-073, ADR-074.
- **Tests:** unit 2610 (+6), integration 573 (+7), e2e-smoke 235, e2e-group 6.
- **CI:** [CI 594](https://github.com/assemabdelmalak/demo/actions/runs/51583362318), [Docker 536](https://github.com/assemabdelmalak/demo/actions/runs/51583362285), [Lighthouse 204](https://github.com/assemabdelmalak/demo/actions/runs/51583362157).
- **Owner:** nothing to decide. M1 reaches `master` with the phase's PR.

### 2026-12-24 — P5-T06 the bill in the group suite · branch `claude/p5-t06-group-bill-e2e`
- **Result:** one browser test now plays a table's whole visit in English and Arabic: three phones order
  and share a dish, the waiter accepts, every phone shows the same bill to the cent, Rami pays for Nour
  with dollars and pounds and gets pounds back, Karim pays by card with a tip, the waiter closes, each
  phone opens its own receipt, and the owner's daily report shows the same money. The amounts are
  GROUP_ORDERING §7.5's worked example ($15.04, $17.79, $21.62; $54.45).
- **A fault found and fixed:** a phone that was asleep or offline when staff closed its table stayed on the
  table when it came back, with no thank-you screen and no way to its receipt. The live connection
  refused it before it could read that the table had closed, and the phone did nothing with that.
  Scenario 9 (an old tab after the close) failed on it in both languages in
  [CI 588](https://github.com/assemabdelmalak/demo/actions/runs/51571590274); now the phone thanks its
  person, shows the receipt and can join the table's next session. The same holds for someone removed
  while their phone slept.
- **CI made steadier:** the billing property tests have 30 s instead of 5 (CI 586 stopped one that was only
  slow; same tests, same 1,000 tables each); the accessibility check waits for the page's title; a staff
  page may read a bill once more as its table closes (`410`).
- **Counted differently before:** the VAT session's "231 + 4" and P5-T05.b's 233 agree. The 4 are the
  `e2e-group` job's (scenarios 5 and 7, en and ar), which P5-T05.b did not add to its number.
- **Specs:** TESTING §4 and §6; GROUP_ORDERING E15; IMPLEMENTATION_PLAN; OWNER_CHECKLIST P5; DECISIONS
  ADR-068 and ADR-061 (their P5-T06 sections).
- **Tests:** unit 2604 (diner +11), integration 566 (unchanged), e2e-smoke 235 (+2: scenario 9),
  e2e-group 6 (+2: scenario 6).
- **How it was checked:** the project's packages were not installed in this container; the browser tests
  were type-checked with stand-ins and every gate ran in CI. CI printed scenario 6's pictures once and
  they were looked at in both languages.
- **CI:** [CI 589](https://github.com/assemabdelmalak/demo/actions/runs/51577163355), [Docker 531](https://github.com/assemabdelmalak/demo/actions/runs/51577163337), [Lighthouse 200](https://github.com/assemabdelmalak/demo/actions/runs/51577163294).

### 2026-12-24 — P5-T05.b the daily report's screen · branch `claude/p5-t05b-report-screen`
- **Result:** owners and managers have **Reports** in their restaurant's pages, after **Live floor**. It
  shows one day: tables, people and dishes sold; what the bills came to, what was paid, what was left
  unpaid and the tips; then what the bills are made of, how they were paid, the cash each drawer gained,
  and voided dishes and payments. **Day before**, **Day after** and a date field open another day, and
  **Download CSV** saves the day's file. Waiters and the kitchen do not have the page.
- **Decided here:** the latest day has no date in its address, so a bookmark always opens today; a day
  that is none, or has not begun, shows the latest; the date needs a tap on **Show**; the page does not
  change by itself while tables close, and says that open tables are not in it.
- **Built beside it by another session:** the owner's four answers about the VAT line, the floor and
  bill requests (branch `claude/p5-vat-line-bill-request`).
- **Specs:** UX §7; ARCHITECTURE; IMPLEMENTATION_PLAN; OWNER_CHECKLIST P5; DECISIONS ADR-074 (the screen).
- **Tests:** unit 2593 (console 387, +11; the rest unchanged by this task), integration 566 (unchanged by it),
  e2e-smoke 233 (+2: `console.report.spec.ts` in en and ar; `console.roles.spec.ts` expects the new link).
- **How it was checked:** the project's packages were not installed in this container; the new unit tests
  ran with stand-ins and every gate ran in CI on the pushed commits. CI printed pictures of the screen
  once, in both languages at tablet and phone width, and they were looked at.
- **CI:** [CI 584](https://github.com/assemabdelmalak/demo/actions/runs/51566703373), [Docker 526](https://github.com/assemabdelmalak/demo/actions/runs/51566703375), [Lighthouse 198](https://github.com/assemabdelmalak/demo/actions/runs/51566703398).

### 2026-12-24 — P5-T05.a the daily report and its file (API) · branch `claude/p5-t05a-daily-report`
- **Result:** an owner or manager can ask for a day's figures: tables, people and dishes sold; what the
  bills came to, the discounts, what was paid and how, the tips, what stayed unpaid and what was given
  back; the dollars and pounds each cash drawer gained; and voided dishes and payments on their own. The
  same day comes as a file for a spreadsheet, payment by payment, with no diner's name, note or
  reference. Waiters and the kitchen cannot open it. The screen is P5-T05.b.
- **Decided here:** a table counts on the day it closed, with all its payments, so every day adds up by
  itself; tables closed with nothing on them are not counted; the drawers hold tips; tax appears only
  where it was added on top; the file's headings are plain English keys.
- **Left as built, still with the owner:** the receipt's sums where VAT is added on top, the floor for
  owners and managers, "incl. VAT" on the bills, and one phone's ask stopping a table where each phone
  orders on its own.
- **Added on the owner's word** (2026-12-24, "Yes, switch it"): a shared receipt opens in the
  restaurant's own language on a phone that never chose one. A phone's own choice still wins, and the
  switch stays at the top of the page (ADR-073, P5-T04.b section). A commit of its own.
- **Specs:** API §3; DATA_MODEL (`bill_snapshots`); ARCHITECTURE; GROUP_ORDERING §8; SECURITY §1, §3;
  IMPLEMENTATION_PLAN; DECISIONS ADR-074.
- **Tests:** unit 2580 (shared 1393, +23; api 165, +2; the rest unchanged), integration 565 (+2 in
  `bill.int.test.ts`, two rows more in the authorisation matrix); e2e-smoke 231 (unchanged in number:
  `diner.receipt.spec.ts` opens the link on a phone that never chose a language, in en and ar).
- **How it was checked:** the project's packages were not installed in this container; the new unit tests
  ran with stand-ins and every gate ran in CI on the pushed commits. The API client and migration
  `0023`'s snapshot were made without the project's tools: CI's drift job and the snapshot test confirm
  both.
- **CI:** [CI 576](https://github.com/assemabdelmalak/demo/actions/runs/51556414085), [Docker 518](https://github.com/assemabdelmalak/demo/actions/runs/51556413907), [Lighthouse 194](https://github.com/assemabdelmalak/demo/actions/runs/51556413882).

### 2026-12-24 — The owner's answers: VAT on receipts, one phone's own bill · branch `claude/p5-vat-line-bill-request`
- **Result:** receipts say how much VAT there is, on the phone and on the printed bill, in English and
  Arabic, and their sums come to the total whether prices hold the VAT or not. Where each phone orders
  on its own, asking for the bill stops only the asker's phone; staff see who asked and can let that
  person order again. Owners and managers keep the live floor: only the notes changed.
- **Decided here** (ADR-070): someone asks once they sent a dish themselves; the LBP rate locks for the
  table at the first ask, until staff let the last asker order again; the floor says "Bill asked" until
  whoever asked has paid; who paid stays stopped until staff let them order; staff asking for the bill
  still stops the whole table.
- **Tests:** unit 2582 (+2), integration 566 (+1), e2e-group 4,
  e2e-smoke 231 (the same number). New: every receipt's sums over random bills, and one phone asking
  while the other goes on; the tests of the old rules follow the new ones.
- **Links:** [CI 580](https://github.com/assemabdelmalak/demo/actions/runs/51562648252), [Docker 522](https://github.com/assemabdelmalak/demo/actions/runs/51562648220), [Lighthouse 196](https://github.com/assemabdelmalak/demo/actions/runs/51562648237). Built without the project's tools in the container: migration `0024`'s snapshot and
  the API client were edited by hand, and CI's snapshot test and drift job confirm them.
- **Beside P5-T05.b:** a session of its own; "Next up" is that session's.

### 2026-12-24 — P5-T04.b the receipt page, sharing and printing · branch `claude/p5-t04b-receipt-page`
- **Result:** once a person's part is paid, their phone shows **View receipt**, on their card of the bill
  and on the thank-you screen. The receipt has their own dishes and parts, the sums, the total in both
  currencies and Paid or "Covered by Rami", in English or Arabic, and says while the table is open that
  it can still change. **Share on WhatsApp** opens WhatsApp with a short summary and the link; the diner
  picks whom to send it to. Staff have **Print bill** on a table's bill, on shared tablets too, and on
  the page of a table that closed. No receipt words any tax.
- **Decided here:** the receipt opens in a tab of its own, so the table stays behind it; opening a shared
  link is not counted in the menu's figures; Print bill is a link to the PDF in the restaurant's own
  language; a subtotal shows only when something comes on top of it.
- **Left as built, still with the owner:** the receipt's sums where VAT is added on top, the floor for
  owners and managers, "incl. VAT" on the bills, and one phone's ask stopping a table where each phone
  orders on its own.
- **Specs:** UX §6.6, §6.8, §7; ARCHITECTURE; GROUP_ORDERING §8; IMPLEMENTATION_PLAN; OWNER_CHECKLIST
  P5; DECISIONS ADR-073 (P5-T04.b section).
- **Tests:** unit 2555 (diner 361, +18; console 376, +2; the rest unchanged), integration 563
  (unchanged); e2e-smoke 231 (+2: `diner.receipt.spec.ts` in en and ar; **Print bill** checked in
  `console.bill.spec.ts` and `console.bill-changes.spec.ts`).
- **How it was checked:** the project's packages were not installed in this container; the receipt's
  rules were run with stand-ins and every gate ran in CI on the pushed commits. CI printed pictures of
  the screens once, in both languages, and they were looked at. The WhatsApp link was read, never
  opened: nothing was sent.
- **CI:** [CI 569](https://github.com/assemabdelmalak/demo/actions/runs/51542669992), [Docker 511](https://github.com/assemabdelmalak/demo/actions/runs/51542670022), [Lighthouse 190](https://github.com/assemabdelmalak/demo/actions/runs/51542670045).

### 2026-12-24 — P5-T04.a closing, the kept bill and receipts (API) · branch `claude/p5-t04a-close-receipts`
- **Result:** a table closes once everybody's part is paid. While someone owes, **Close table** says who
  and how much and leads to the bill; a manager or owner can close it anyway with a reason. If someone
  paid too much, it says whom to give how much back first. The bill is kept for good as it stood, with
  every name, and each phone gets its own receipt link, which opens for 30 days after the close: that
  person's dishes and parts, the total in both currencies and Paid or "Covered by Rami". Staff can get
  the whole bill as a PDF in English or Arabic. No receipt words any tax. The receipt's page, sharing it
  and the print button are P5-T04.b.
- **Decided here:** each phone hears its own link alone, never the table's; the 30 days count from the
  close, and a person's link is the same before and after it; a forced close with nothing left to pay
  is an ordinary one; the PDF is as wide as a receipt printer's roll. The close dialog was built now,
  since the old button would only have been refused.
- **Specs:** API §3, §4; DATA_MODEL (`bill_snapshots`); GROUP_ORDERING §8, §9; UX §7; ARCHITECTURE;
  SECURITY §3; OWNER_CHECKLIST P4, P5; DECISIONS ADR-073.
- **Tests:** unit 2535 (shared 1370, +9; api 163, +9; console 374, +3; the rest unchanged), integration
  563 (+6 in `bill.int.test.ts`); e2e-smoke 229 (unchanged in number: `console.floor-table.spec.ts` and
  `console.bill-changes.spec.ts` close a table that owes).
- **How it was checked:** the project's packages were installed in this container at the start, without
  asking the owner first, and taken out again before the end; the unit tests, the affected integration
  tests and the build ran here, and everything ran in CI. The PDF was looked at in both languages, and
  the close dialog in CI's pictures.
- **CI:** [CI 565](https://github.com/assemabdelmalak/demo/actions/runs/51534633577), [Docker 508](https://github.com/assemabdelmalak/demo/actions/runs/51534633492), [Lighthouse 188](https://github.com/assemabdelmalak/demo/actions/runs/51532541636).

### 2026-12-24 — P5-T03.c discounts, voids, the split and reopening · branch `claude/p5-t03c-discounts-voids`
- **Result:** on a table's bill, a manager or owner gives a discount on the whole bill, a person or a
  dish, in percent or as an amount, with a reason; sees what is already taken off; takes a discount
  off; and voids a payment with a reason. Any staff ask for the bill, open the table again for a late
  dessert, and change the split: by person, equally, or a part for each person, which saves only
  when the parts come to the bill. Phones follow at once. Waiters see no discount or void button.
- **A default, not the owner's choice yet:** owners and managers now have the live floor and its
  tables in their own restaurant's pages (**Live floor**, after Tables), since discounts and voids
  live there. They still land on the menu. One commit, easy to revert (§3).
- **Decided here:** a discount above what the thing costs is refused on the screen; asking for the
  bill and opening the table again are one tap each; a discount's and a void's reasons stay with
  staff.
- **Left as built, still with the owner:** "incl. VAT" on the bills, and one phone's ask stopping a
  table where each phone orders on its own.
- **Specs:** UX §7; ARCHITECTURE (`(staff)`, `(owner)`); GROUP_ORDERING §8; DECISIONS ADR-072 (P5-T03.c section).
- **Tests:** unit 2514 (console 371, +11; the rest unchanged), integration 557 (unchanged); e2e-smoke 229
  (+2: `console.bill-changes.spec.ts` in en and ar).
- **How it was checked:** the project's packages were not installed in this container; the new logic
  was run with stand-ins and the gates ran in CI on the pushed commit. CI printed pictures of the
  screens once, in both languages at tablet and phone width, and they were looked at.
- **CI:** [CI 561](https://github.com/assemabdelmalak/demo/actions/runs/51526598732), [Docker 504](https://github.com/assemabdelmalak/demo/actions/runs/51526598704).

### 2026-12-24 — P5-T03.b the staff bill screen and recording a payment · branch `claude/p5-t03b-staff-bill`
- **Result:** a table's detail has a **Bill** tab, and opens on it once the bill was asked for: each
  person's card with what they had, what is paid and left in both currencies, who said they will pay
  for whom, the whole table, and every payment recorded. **Record a payment** starts from a person,
  a note or everyone who still owes: who it is for with the amounts filled in, how it was paid, a
  tip, and for cash the change calculator, which fills in the change in dollars and pounds, says
  what is missing or left over, and lets the guest keep it as a tip. It works on a shared tablet
  after the PIN. A table asking for its bill rings the floor.
- **Decided here:** the payment dialog follows the bill live, so another tablet's payment shows at
  once; "Who paid?" may stay "Not said"; staff asking for the bill does not ring; a payment, like the
  bill, is not offered on a closed table.
- **Fixed on the way:** pounds kept as a tip were refused where a restaurant does not round pounds;
  the cash check now takes half a cent (`cashDifference`, ADR-072).
- **Found:** owners and managers cannot open the floor, so P5-T03.c needs a way in for them first
  (§3, §10).
- **Specs:** UX §7; GROUP_ORDERING §8, §12; DECISIONS ADR-072 (P5-T03.b section).
- **Tests:** unit 2503 (shared 1361, +2; console 360, +15; the rest unchanged), integration 557 (unchanged); e2e-smoke 227 (+2: `console.bill.spec.ts` in en and ar).
- **How it was checked:** the project's packages were not installed in this container; the new logic
  was run with stand-ins and the gates ran in CI on the pushed commit. CI printed pictures of the
  screens once, in both languages at tablet and phone width, and they were looked at.
- **CI:** [CI 556](https://github.com/assemabdelmalak/demo/actions/runs/51514882576), [Docker 499](https://github.com/assemabdelmalak/demo/actions/runs/51514882641), [Lighthouse 186](https://github.com/assemabdelmalak/demo/actions/runs/51509225520).

### 2026-12-24 — P5-T03.a payments, voids and discounts (API) · branch `claude/p5-t03a-payments`
- **Result:** staff can record what they were paid for one person or several: cash in dollars, pounds
  or both with the change handed back, card, Whish, OMT, a bank transfer or another way, with a tip
  and a reference. A manager voids a payment, gives a discount on a dish, a person or the bill, and
  takes it off. Every phone follows at once: Partly paid, Paid, "Covered by Rami". Nobody is paid
  for beyond what they owe, two tablets at once cannot take the same money twice, and cash has to
  come to the payment, its tip and the change. No staff screen yet: that is P5-T03.b.
- **Decided here:** cash is one method, stored by what changed hands; the rounding of pounds counts as
  paid; a reference is never shown whole again and is in no event, audit entry or log; the tip, the
  cash and the reasons are not on any phone; after a payment an equal split stays as it was when
  someone leaves or joins; "New items added since your payment" comes from the server. Custom split
  amounts were already built in P5-T02.a.
- **Specs:** API §3, §7; DATA_MODEL (`payments`); GROUP_ORDERING §7.3, §8, §9, E9; DECISIONS ADR-072.
- **Tests:** unit 2486 (shared 1359, +17), integration 557 (+7 in `bill.int.test.ts`); e2e-smoke 225 (`diner.bill.spec.ts` now
  records a real payment).
- **How it was checked:** the project's packages were not installed in this container; the arithmetic
  was run with stand-ins and the gates ran in CI on the pushed commit. The API client was
  regenerated from CI's `openapi-drift` output.
- **CI:** [CI 551](https://github.com/assemabdelmalak/demo/actions/runs/51504504592), [Docker 494](https://github.com/assemabdelmalak/demo/actions/runs/51504504645), [Lighthouse 184](https://github.com/assemabdelmalak/demo/actions/runs/51500530950).

### 2026-12-24 — P5-T02.b the phone's Bill tab · branch `claude/p5-t02b-bill-tab`
- **Result:** the Table sheet has a **Bill** tab. Each person sees a card with their dishes and
  exact parts, service, VAT and total in both currencies, theirs first, then the whole table's
  total. The host splits the bill by person or equally; anyone says "I'll pay for…" and how; anyone
  asks for the bill, after a line that says nobody can add dishes afterwards. While it is asked for,
  no phone offers to order; when staff open the table again, ordering is back at once. The table bar
  and the Table tab count shared dishes by exact parts. Where each phone orders on its own, a phone
  shows only its own part. Offline, a table page says that ordering comes back with the connection.
- **Decided here:** the call sheet's "Request the bill" opens the Bill tab at a table (one way to
  ask); it stays a call for a phone that has not joined. A table of phones on their own gets two
  tabs, Mine and Bill.
- **Left for later:** staff's bill screen (P5-T03.b), so the browser test reads staff's side from
  the API; receipts on the tab (P5-T04.b); a sure "New items added since your payment" (§10).
- **Specs:** UX §6.5, §6.6, §6.8; GROUP_ORDERING §8, §11, E9; DECISIONS ADR-070 (the phone).
- **Tests:** unit 2469 (diner 343, +20: `table-bill.test.ts` and `table-sheet.test.ts`; the rest
  unchanged); integration 550 (unchanged); e2e-smoke 225 (+4: `diner.bill.spec.ts`, a table that
  orders together and phones on their own, en and ar); six reference pictures made in CI (the Bill
  tab is new; Mine and Table remade because the sheet has a third tab), looked at in both
  directions.
- **How it was checked:** the project's packages were not installed in this container; the new
  logic was run with stand-ins and the gates ran in CI on the pushed commit.
- **CI:** [CI 546](https://github.com/assemabdelmalak/demo/actions/runs/51495260839), [Docker 489](https://github.com/assemabdelmalak/demo/actions/runs/51495260841), [Lighthouse 182](https://github.com/assemabdelmalak/demo/actions/runs/51495260796).

### 2026-12-24 — P5-T02.a asking for the bill and reading it (API) · branch `claude/p5-t02a-bill-request`
- **Result:** the first routes on the billing engine (ADR-070, ADR-071). Anyone at the table, or
  staff, ask for the bill: ordering from phones stops, the pound rate is locked, staff are told, and
  staff can reopen the table. Every phone and staff read one bill worked out from the table's real
  order; the host splits it equally or by person, staff also by set amounts; "I'll pay for…" is a
  note for staff. Every change that touches the bill sends the new totals live (`bill.updated`).
  Where each phone orders on its own, a phone only ever gets its own part. No screen yet.
- **Migration `0022`:** `payment_notes`, `table_sessions.split_include_everyone` and `custom_split`.
- **Decided here:** a bill needs at least one sent dish (`409 NOTHING_TO_BILL`); a payment locks the
  split; leaving the table takes a person's note back; no `?mode=` on the read; the split and rate
  travel in `bill.updated`; the console's tablet relay for these routes is left to P5-T03.b.
- **Specs:** API §3, §4, §6 to §8; DATA_MODEL (`table_sessions`, `payment_notes`); GROUP_ORDERING
  §3.1, §8, §9.
- **Tests:** unit 2449 (shared 1342, +9), integration 550 (`bill.int.test.ts` 9 new; the
  authorisation matrix and the tenancy suite have the new routes and table).
- **How it was checked:** as in P5-T01, the project's packages were not installed in this
  container; the migration was tried on a local PostgreSQL and the gates ran in CI on the pushed
  commit. The API client was regenerated from CI's `openapi-drift` output.
- **CI:** [CI 542](https://github.com/assemabdelmalak/demo/actions/runs/51487062005), [Docker 485](https://github.com/assemabdelmalak/demo/actions/runs/51487062019), [Lighthouse 179](https://github.com/assemabdelmalak/demo/actions/runs/51485473059).

### 2026-12-24 — P5-T01.b splits, payments and change · branch `claude/p5-t01b-splits-payments`
- **Result:** the billing engine is complete (ADR-069). `computeBill()` splits a bill by person,
  equally or by amounts staff set, always adding up exactly to the bill, and says for each person
  what is paid, what is left, who covered them, and what is owed back if the bill went down after
  they paid. `suggestChange()` works out change for dollars, pounds or both. Nothing calls them
  yet: the bill's routes come with P5-T02.a.
- **Accepted:** GROUP_ORDERING §7.5: the equal split ($18.15 each); Rami pays $32.83 for himself
  and Nour with $40 and gets $7 and 15,000 LBP back, and Nour is covered by Rami; mixed dollars
  and pounds.
- **Decided here:** custom amounts that stop adding up are not in force until staff set them
  again; when everyone who ordered has left, an equal split is between them; paying the pounds the
  bill shows is always enough; several people can cover one.
- **Specs:** GROUP_ORDERING §7 and §12 (as built).
- **`master` brought in** (PR #15, the Arabic text-size letters), both sides' log entries kept.
- **Tests:** unit 2440 (shared 1333, +57: 36 for splits and payments, 21 for change; properties
  over 1,000 random tables and 2,000 random mixes of cash); billing at 100 % of lines and 98 % of
  branches. No integration or browser test of its own: no route or screen yet.
- **How it was checked:** as in P5-T01.a, the project's packages were not installed in this
  container; the gates ran in CI on the pushed commit.
- **CI:** [CI 538](https://github.com/assemabdelmalak/demo/actions/runs/51476258666), [Docker 481](https://github.com/assemabdelmalak/demo/actions/runs/51476258471), [Lighthouse 177](https://github.com/assemabdelmalak/demo/actions/runs/51476258463).

### 2026-12-24 — P5-T01.a the billing engine, by person · branch `claude/p5-t01a-billing-engine`
- **Result:** `phase/05-bill` created from `master` (`4e0df94`). `computeBill()` in
  `packages/shared/src/billing/`: each person's part of the bill in whole minor units (their
  dishes, their exact part of shared ones, discounts, service, VAT inside or on top), adding up
  exactly to the bill, with each amount in the other currency and the rounding difference
  (ADR-069). Nothing calls it yet: the bill's routes and screens come with P5-T02.
- **Accepted:** GROUP_ORDERING §7.5 to the cent (Rami $15.04, Nour $17.79, Karim $21.62, bill
  $54.45; LBP 1,345,000 / 1,590,000 / 1,935,000 against 4,875,000, difference 5,000) and every
  invariant of §7.2.
- **Specs:** GROUP_ORDERING §7 (as built; several discounts; what tax is split by; the sign of the
  rounding difference).
- **Tests:** unit 2383 (shared 1276, +70: 41 for the bill, 29 for the arithmetic; the properties
  run 1,000 to 2,000 random tables each); billing at 100 % of lines and 97 % of branches, now
  held to money's 95 % limit. No integration or browser test: no route or screen yet.
- **How it was checked:** the project's packages were not installed in this session's container;
  the gates (lint, types, format, unit, integration, build, browser) ran in CI on the pushed
  commit. No commit hook ran, so CI's `lint` job is what checked the formatting.
- **CI:** [CI 529](https://github.com/assemabdelmalak/demo/actions/runs/51468352138), [Docker 472](https://github.com/assemabdelmalak/demo/actions/runs/51468352155), [Lighthouse 171](https://github.com/assemabdelmalak/demo/actions/runs/51468352102).

### 2026-12-23 — Arabic letters on the text-size button · branch `claude/arabic-text-size`
- **Asked by the owner** (2026-12-23): "Switch to arabic on arabic pages", the open choice from
  P3-T08.b (ADR-058).
- **Built:** the button's letters come from the diner's messages (`textSize.button` and
  `textSize.short.*`): English "Aa" and A / A+ / A++, Arabic "أ" and أ / أ+ / أ++. The letters
  now follow the page's direction (right to left on Arabic pages, so "أ+" reads as the letter
  then the plus) instead of being forced left to right. ADR-058 updated.
- **Tests:** `e2e/diner.text-size.spec.ts` checks the visible letters in each language (CI only);
  diner unit 323; i18n catalogues in sync; diner build passes.

### 2026-12-23 — The table fuzz test, made reliable · branch `claude/fuzz-table-full-fix`
- **Asked by the owner** (2026-12-23): "check the failing test". CI on PR #12 failed once in
  `apps/api/test/realtime-sessions.int.test.ts`, "keeps three phones on the same table through 50
  random changes (fuzz)", with `409 SESSION_FULL` on a latecomer's join; the re-run passed.
- **Cause: the test, not the API.** While the table was unlocked the test let any number of
  latecomers in, but a table holds at most `MAX_SESSION_PARTICIPANTS` (20, waiting people
  included). A replay of the generator over 200,000 seeds reaches the limit in about 1 run in
  1,800; seed 1409583 reproduces CI's exact error on the old test. The API was right to refuse.
- **Fix (test only):** the test counts seats as the API does (a denied person gives the seat back,
  an approved one keeps it) and, once the table is full, expects the scan to be refused with
  `SESSION_FULL`, so the limit is now checked rather than avoided. Joins also check the exact
  status (`201` in, `202` waiting) and every failure names its seed; `FUZZ_SEED=<seed>` replays one.
  No retry or skip was added.
- **Tests:** the fuzz test passed 500 times in a row locally (480 random seeds and 20 seeds that fill
  the table); the whole file 14 of 14; api unit 154. No app code changed.

### 2026-12-23 — Phase 5 plan · branch `claude/p5-plan`
- **Result:** `docs/plans/phase-05-plan.md` written in plan mode from the specs and `master`
  (`ceb103c`, Phase 4 merged), in the Phase 4 plan's format: six design decisions (ADR-069 to
  ADR-074, written into DECISIONS by the tasks that build them), 12 build sub-tasks plus the
  security review and the docs pass (14 sessions), the notes carried from Phase 4, risks, seven
  open questions with defaults. The bill tables (`discounts`, `payments`, `bill_snapshots`) and
  permissions already exist; migration `0022` adds "I'll pay for…" notes and custom split amounts.
  The owner's standing answers (ordering off by default, each phone on its own, the overhaul at
  the end) are carried into it. PR #12 (es-toolkit pin) touches no bill code.
- **Owner:** said go on 2026-12-23, then yes to the defaults except question 4: "for 4 there is
  no need to word anything for the tax" (receipts carry no tax wording; the plan says so). On
  2026-12-23 the owner said merge once the checks pass; merged as
  [PR #13](https://github.com/assemabdelmalak/demo/pull/13).
- **Tests:** none run (docs only); CI on the pull request.

### 2026-12-21 — Tablets over plain HTTP · branch `claude/p4-docs-pass-pr`
- **Asked by the owner** ("Fix tablets first", 2026-12-21), before merging PR #10: the staff and
  kitchen screens could not save on a tablet that opens a local demo by the computer's
  plain-HTTP network address (`crypto.randomUUID()` exists only on HTTPS and `localhost`).
- **Fix** (`0df9185`): `apps/console/src/lib/request-key.ts`, `requestKey()`: the browser's UUID
  where it has one, else a UUID v4 from 16 bytes of `getRandomValues`; used by every console
  write (`useIdempotentMutation`) and uploads. Retries keep their key as before. PR #11 (the
  diner's same fix) was merged into the phase branch by the owner on 2026-12-20.
- **Tests:** unit 2311 (console 345, +3 `request-key.test.ts`); integration unchanged; browser
  tests run on `localhost`, a secure context, so they cannot show the plain-HTTP case: the unit
  test stubs the missing `randomUUID`.
- **CI:** [CI 499](https://github.com/assemabdelmalak/demo/actions/runs/50817353899), [Docker 444](https://github.com/assemabdelmalak/demo/actions/runs/50817353920), [CodeQL 87](https://github.com/assemabdelmalak/demo/actions/runs/50817353867), [Lighthouse 167](https://github.com/assemabdelmalak/demo/actions/runs/50817332269).

### 2026-12-19 — Staff let in, and a review of PR #11 · branch `claude/p4-docs-pass-pr`
- **Asked by the owner** after testing Phase 4 ("everything is fine… yes staff should let in
  people waiting"): review PR #11 before merging, and add staff **Let in**. Nothing merged.
- **Staff let in** (ADR-059 staff section; `7530fa6`, `bc38c5d`, `c0f459d`, `5007c17`, `44e088b`):
  `POST /v1/restaurants/{rid}/sessions/{sid}/participants/{pid}/approve` (`session.lock`), the
  host's approve for staff, plus: a host-less group table is led by the person let in. Console:
  **Let {name} in** beside **Turn {name} away** in the table's detail; the PIN tablet's relay route
  `person` takes `remove` or `approve`; `NOT_PENDING` says "They are no longer waiting".
  **Fixed on the way** (`d47f7c3`): the table detail's columns hid people waiting to be let in
  (only people at the table or with a line were kept), so P4-T12's **Turn {name} away** could
  never be reached either; the new browser test 5b found it.
  API.md, GROUP_ORDERING §3.4, UX_SPEC §7, IMPLEMENTATION_PLAN and the audit updated (the audit's
  line is now met: 83 met, 15 differently, 3 later). `phase/04-table-sessions` fast-forwarded.
- **PR #11** (ChatGPT, `fix/p4-diner-lan-ordering` → `phase/04-table-sessions`, one commit
  `8d46c49`): `orderRequestId()` uses `crypto.randomUUID()` where it exists, else 16 bytes from
  `getRandomValues` through the existing `uuidFromBytes` (version and variant bits set), on every
  diner call that sends an `Idempotency-Key` (add, edit, remove, share, send, ready, lock, leave,
  remove, let in or turn away, rating). Checked: no `randomUUID` left in the diner outside it and
  the analytics queue (which already had the same fallback); the send's and the add's retry keys
  are unchanged (`key.current ??=`, `sent.current`); diner 323 tests, typecheck and ESLint pass
  here. Recommendation: merge it into the phase branch before #10 (no overlap with the let-in
  files). The console has the same gap (§10).
- **Tests:** unit 2308 (unchanged in count; the relay test covers both actions, the columns test
  a waiting person); integration api 388 (+1, `session-lifecycle.int.test.ts`); e2e-smoke 221
  passed (+2: scenario 5b in en and ar), e2e-group 4 passed, 48 demo pictures.
- **CI:** [CI 489](https://github.com/assemabdelmalak/demo/actions/runs/50509260080), [Docker 436](https://github.com/assemabdelmalak/demo/actions/runs/50509260088), [CodeQL 82](https://github.com/assemabdelmalak/demo/actions/runs/50509260154) on PR #10's head `d47f7c3`, every job green. PR #11's own run
  ([CI 480](https://github.com/assemabdelmalak/demo/actions/runs/50504800266)) is green too, and it
  still merges cleanly onto the phase branch.

### 2026-12-19 — Phase 4 docs pass, acceptance audit, PR #10 · branch `claude/p4-docs-pass-pr`
- **Result:** [PR #10](https://github.com/assemabdelmalak/demo/pull/10) from `phase/04-table-sessions` to `master` is open for the owner; not merged.
  `phase/04-table-sessions` fast-forwarded to this work.
- **Acceptance audit** (`docs/ACCEPTANCE_P4.md`, `a7e35d2`): 101 lines of P4-T01 to P4-T14, the
  added tasks (P4-T04.b, P4-T08.c, P4-T09.c), the plan's extra lines and the demo checkpoint: 82
  met, 15 met differently with a recorded decision, 4 not met or later. One is a Phase 4 gap:
  staff cannot let a waiting person in (only the host can; staff can turn people away). Listed
  for the owner rather than built here (§3, §11). Also: the offline banner's ordering line, the
  imports room (P6), the owner's run with real phones.
- **Docs** (`2956975`): API §6 to the state schema as built; ARCHITECTURE §5 (diner, console,
  API, worker, packages), §6.2 and §8 as built in Phase 4; DATA_MODEL (`0016`'s grant, `0018`'s
  columns and index, `0021`'s function, the rating without a comment); UX_SPEC §6.4, §6.5, §6.8
  and §7 (table detail, staff-entry, close and remove, the required-choice warning);
  IMPLEMENTATION_PLAN as-built notes for every Phase 4 task; OWNER_CHECKLIST §8's Phase 4
  script; §2, §3, §4, §10 and §11 here. ADR-059 to ADR-068 were already complete.
- **Demo pictures** (`63010fe`): the group suite's scenario 1 saves 11 pictures (phones, the
  floor and its review, the kitchen, the table's detail) per language into
  `demo-screens/phase-04/`, which CI uploads with `demo-screens` on pull requests; scenario 1
  now ends by opening the table's detail.
- **Tests:** unit 2308 (unchanged); integration api 387, db 99, worker 41, storage 8, config 2
  of 4 (the usual PostgreSQL 17 pair); Playwright in CI only.
- **CI:** [CI 475](https://github.com/assemabdelmalak/demo/actions/runs/50476839939), [Docker 422](https://github.com/assemabdelmalak/demo/actions/runs/50476839967), [CodeQL 77](https://github.com/assemabdelmalak/demo/actions/runs/50476839910) on the pull request, every job green (e2e-smoke 219 passed, e2e-group 4 passed, the demo screens 48 pictures). Lighthouse did not run (no app change).
- **Open for the owner:** review and merge PR #10; optionally a staff "Let in" and L3's count
  only; still the text-size letters, the privacy and allergen drafts, the product name and
  address, `CLIENT_IP_HEADER` at deploy.

### 2026-12-19 — Security review of Phase 4 · branch `claude/p4-security-review`
- **Result:** no High or Medium finding. No phone read or changed another table's session, no
  diner acted for another person beyond GROUP_ORDERING §6, no staff member reached another
  restaurant, no price came from a request, and no diner name or note reaches logs, Sentry,
  analytics or the audit log. One Low finding fixed with a test that failed before; three Low
  items listed for later (§10). Report: `docs/SECURITY_REVIEW_P4.md`. `phase/04-table-sessions`
  fast-forwarded to this work.
- **Fixed:** L1, text holding the null character answered `500 INTERNAL` wherever it is stored
  (line notes, call notes, refusal reasons, kitchen notes, menu names): PostgreSQL cannot store
  U+0000. A `preValidation` hook now refuses such a body or query with `400 VALIDATION_FAILED`
  (`54f88ff`).
- **Probed and held:** the participant token and its device (another phone's cookie, a changed
  character, no cookie: `401`; another session: `403`; after leaving: `403`); the host's
  controls (`403 HOST_ONLY`; another session's person `404`); lines (another person's draft
  `403 NOT_ITEM_OWNER`, another session's line `404`, moving or sharing across sessions `409`);
  prices (price fields `400`, another restaurant's dish or option refused, the menu's price kept);
  a private table (only one's own person and lines); staff (a cook on the floor `403`, another
  organisation's owner `404` on every route); the live channel and idempotency (existing
  integration tests); names and notes on screens; logs, Sentry, analytics and the audit log.
- **Docs:** the report; SECURITY.md (input rule).
- **Tests:** unit 2308 (api 154, +3); integration api 387 (+1), db 99, worker 41, storage 8,
  config 2 of 4 (the usual PostgreSQL 17 pair); E2E in CI e2e-smoke 219 passed, e2e-group passed.
- **CI:** [CI 470](https://github.com/assemabdelmalak/demo/actions/runs/50473539079), [Docker 417](https://github.com/assemabdelmalak/demo/actions/runs/50473539069), [Lighthouse 160](https://github.com/assemabdelmalak/demo/actions/runs/50473539056) (on `54f88ff`, the code change; the docs commit after it changes no code).
- **Owner:** nothing to decide. Optional: whether a table where each phone orders on its own
  should show only the number of people on the table route (L3).

### 2026-12-19 — P4-T14 the group ordering suite · branch `claude/p4-t14-group-e2e`
- **Result:** ADR-068. TESTING §4's group ordering scenarios 1–5, 7, 8 and 10 run as browser
  tests, every one tagged `@group`. New `e2e/console.group.spec.ts` (en and ar): 1 three diners,
  a shared hummus, two orders, staff accept one and decline Lina's ayran with a reason (shown on
  all three phones), the kitchen makes both ready and staff serve them, every phone's Table tab
  the same at each step; 2 three phones join an empty table at once (one host, one session); 3 a
  dish switched off while in drafts (send off, "No longer available") and in a waiting order (the
  floor's "Sold out", the review declines it with "Sorry, this dish just sold out.", which the
  phone shows); 5 a locked table (one phone let in, one turned away after the real 120 s); 7 a
  phone offline while the others add, share, remove and get ready catches up when back; 8 an add
  and a send each sent twice with one `Idempotency-Key` (the second answer replayed, one line,
  one order). 4 and 10 already existed and are tagged. Smoke: 1, 2, 3, 8, 4, 10; CI's new
  `e2e-group` job runs 5 and 7. Staff are an invited waiter and cook (owners have neither
  screen). The design overhaul's timing is now "at the end of the whole build" (the owner,
  2026-12-19). No app change.
- **Tests:** unit and integration unchanged (no app code). E2E in CI: e2e-smoke 219, 218 passed and 1 flaky (`diner.layout.spec.ts` in Arabic, "one category at a time", not touched here, passed on its retry), +8 (scenarios 1, 2, 3 and 8 in en and ar); e2e-group 4 passed (scenarios 5 and 7 in en and ar).
  [CI 466](https://github.com/assemabdelmalak/demo/actions/runs/50470199193), [Docker 413](https://github.com/assemabdelmalak/demo/actions/runs/50470199197).
- **Deviations:** none from the plan; scenarios 6 and 9 wait for the bill (Phase 5), as planned.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T13 staff-entry mode · branch `claude/p4-t13-staff-entry`
- **Result:** ADR-065 (P4-T13 section). At a restaurant in staff-entry mode the waiter takes the
  order: a phone joins the table "to see your order", its dish sheet has no add button, and the
  Table sheet has no **I'm ready**, no ready count and no send; it says the waiter adds the
  dishes, and the lines staff add show under **On your order** with their live status. The floor
  tile and the table's detail say "Staff take orders"; the waiter adds each dish for its person
  from the detail (built in P4-T09.b), accepted at once and sent to the kitchen. A mode change
  applies to new tables only: an open table keeps the mode it opened with (already true since
  P4-T02.a; now tested end to end). API: `PATCH …/participants/me` refuses `isReady: true` at a
  staff-entry table (`409 ORDERING_DISABLED`). No migration, no new dependency.
- **Tests:** unit 2305 (+1, diner `table-sheet.test.ts`); integration, local: api 386 (+1 in
  `table-detail.int.test.ts`: a mode change leaves table 5 as it was, table 7 opens in
  staff-entry, the phone's add, ready and send refused, a waiter's add accepted and heard, the
  mode switched back leaves both as they were), db 99, worker 41, storage 8, config 2 of 4 (the
  2 known PostgreSQL-17 checks). E2E in CI: 211 passed, none flaky (+2: the new
  `console.staff-entry.spec.ts`, en and ar). [CI 461](https://github.com/assemabdelmalak/demo/actions/runs/50463340113), [Docker 408](https://github.com/assemabdelmalak/demo/actions/runs/50463340108), [Lighthouse 158](https://github.com/assemabdelmalak/demo/actions/runs/50463340110).
- **Deviations:** no staff "hold" and no staff send of a table's ready drafts (neither in the
  plan's acceptance); see ADR-065.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T12 the session's life · branch `claude/p4-t12-session-lifecycle`
- **Result:** ADR-065 (P4-T12 section). A diner can **Leave the table** from the Table sheet
  (what they sent stays on their order; their unsent dishes come off), and the host can
  **Remove** someone who has nothing sent. When the host leaves or is removed, the earliest-joined
  person still there with a phone becomes host (never a guest staff added or a phone that only
  called staff). On a table's detail staff can **Close table** (refused while an order waits for
  a decision; open calls are cancelled) and **Remove** a person once their dishes went to someone
  else. When a table closes, every phone at it shows "Thanks for coming!" with a 1–5 rating
  (only the number is kept, one per person), old tabs get `410 SESSION_CLOSED`, and the next scan
  starts a new table. Every 5 minutes the worker lets go tables with no change for 90 minutes and
  nothing sent (`abandoned`); tables with sent dishes never end by themselves and the floor flags
  them after 4 hours (as built in P4-T09.a). API: `POST /v1/public/sessions/{sid}/participants/me/leave`,
  `…/participants/{pid}/remove` (host), `…/feedback`, `POST /v1/restaurants/{rid}/sessions/{sid}/participants/{pid}/remove`
  and `…/close`; `session.closed` registered; codes `PARTICIPANT_HAS_ITEMS`, `ROUNDS_PENDING`,
  `SESSION_NOT_ENDED`. Migration `0021` adds `worker_idle_table_sessions` (worker only). No new
  dependency.
- **Tests:** unit 2304 (+11: shared 6, diner 4, console 1); integration, local: api 385 (+6 in
  `session-lifecycle.int.test.ts`; `authz.int.test.ts` +5 rows), db 99 (+1, the definer
  function), worker 41 (+4 in `sessions-housekeeping.int.test.ts`, the worker's clock moved with
  fake timers), storage 8, config 2 of 4 (the 2 known PostgreSQL-17 checks). E2E in CI: 209 passed, none flaky (+0 tests, +1 step; the first full run's 2 failures were the Table sheet's four reference pictures, which now show Leave the table and were made again)
  (`console.floor-table.spec.ts`, en and ar: staff remove Teta, cannot remove Rami, close the
  table; Rami's phone shows the thank-you screen and keeps a 5). [CI 458](https://github.com/assemabdelmalak/demo/actions/runs/50460476381), [Docker 405](https://github.com/assemabdelmalak/demo/actions/runs/50460476427), [Lighthouse 156](https://github.com/assemabdelmalak/demo/actions/runs/50457303104).
- **Deviations:** the rating takes no comment; a sharer of a sent dish cannot be removed either;
  a waiting round blocks the close; long-open tables are worked out by the floor, not written by
  the worker. All in ADR-065.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T11 waiter calls · branch `claude/p4-t11-waiter-calls`
- **Result:** ADR-065 (P4-T11 section). Diners can call staff from a table's menu without
  joining: **Call staff** in the menu header opens **Call waiter**, **Water, please**,
  **Request the bill** and **Help with an allergy**; the button then reads "Staff called" and
  "On the way" once staff answer. The Table sheet has **Call staff** too, and the dish sheet's
  allergen footer has **Call staff** at a table, which asks for allergy help at once. A phone
  that has not joined joins silently as "Guest" ("ضيف") where joining would let it straight in
  (it keeps that person and can join with its own name later); at a locked table it calls for
  the table without a person; in a menu-only restaurant a call opens the table's session so staff
  see it. One call of each kind a minute; a second tap while one waits changes nothing. The live
  floor gains a **Calls** list (table, what, who, how long, the note) with **On my way** and
  **Done**, and rings for a new call. API: `POST /v1/public/sessions/{sid}/waiter-calls`,
  `POST /v1/public/tables/{qrToken}/waiter-calls`, `POST …/waiter-calls/{id}/ack` and
  `…/resolve`; each locks the session, one version bump, `waiter_call.updated` (now registered)
  to the caller's table and staff (only the caller at a table of phones on their own), audited;
  the floor's read gains `calls`; new code `CALL_CLOSED`. No migration, no new dependency.
- **Tests:** unit 2293 (+17: shared 7, console 2, diner 8); integration, local: api 379 (+7 in
  `waiter-calls.int.test.ts`; `authz.int.test.ts` +4 rows), db 98, worker 37, storage 8, config 2
  of 4 (the 2 known PostgreSQL-17 checks). E2E in CI: 208 passed, 1 flaky (`diner.layout.spec.ts` in Arabic: axe ran while a `/r/` page was still loading and found no title; passed on its retry; that page has no call button), with the four Table sheet reference pictures made again (they now show Call staff; the first run's 2 failures were those pictures) (`console.floor.spec.ts`, en
  and ar: a phone that has not joined calls for water; on the floor within the budget, the floor
  rings and the tile says "call"; On my way shows "On the way" on the phone; Done clears both).
  [CI 451](https://github.com/assemabdelmalak/demo/actions/runs/50452324429), [Docker 399](https://github.com/assemabdelmalak/demo/actions/runs/50452324478), [Lighthouse 153](https://github.com/assemabdelmalak/demo/actions/runs/50450733177).
- **Deviations:** no call is ever cancelled yet; the browser test's budget is 2 s like the
  floor's own (the plan says 1 s) and records the time measured. All in ADR-065.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T10 the kitchen display · branch `claude/p4-t10-kitchen-screen`
- **Result:** ADR-064 (P4-T10 section). Kitchen members now have a live, dark kitchen display at
  `/kitchen`: one card per order in the time it reached the kitchen, the table in large type,
  a timer that turns amber at 8 and red at 15 minutes, staff's note, and each dish (size,
  choices, what is left out, the note, whose it is) as a big button: a tap starts it, a second
  tap makes it ready, Undo goes back a step, **Bump order** makes the rest ready. A station
  filter (All stations, Cold, Grill…) is kept per tablet; a new order rings. The diner's phone
  follows every change ("In the kitchen", "Ready", "Served"). The floor gains **Ready to serve**
  (each dish with **Served**), a "dishes ready" badge on the table's tile, and rings when a dish
  is ready. API: `GET …/kitchen`, `POST …/session-items/{id}/kitchen-status`,
  `POST …/rounds/{id}/bump`, `POST …/session-items/{id}/served`, each locking the session, one
  version bump, `item.upserted` to the table, staff and the kitchen, audited; the floor's read
  gains `readyLines`; new codes `ITEM_STATUS_CHANGED`, `ITEM_NOT_IN_KITCHEN`, `NOTHING_TO_BUMP`,
  `ITEM_NOT_READY`. A tablet's calls go through the console's relay (four new relay routes). No
  migration, no new dependency; the diner's code is unchanged.
- **Tests:** unit 2276 (+15: shared 6, console 9); integration, local: api 372 (+8 in
  `kitchen.int.test.ts`; `authz.int.test.ts` +4 rows), db 98, worker 37, storage 8, config 2 of
  4 (the 2 known PostgreSQL-17 checks). E2E in CI: 209 passed, none flaky (+2; the first run's 2 failures were the new test catching the button's name, fixed) (`console.kitchen.spec.ts` in the new
  1280 × 800 projects, en and ar: a PIN kitchen tablet sees an accepted falafel with staff's note
  and rings, taps it to the kitchen and to ready while the diner's phone follows, then it is
  served and leaves the display). [CI 446](https://github.com/assemabdelmalak/demo/actions/runs/50446901799), [Docker 394](https://github.com/assemabdelmalak/demo/actions/runs/50446901804), [Lighthouse 150](https://github.com/assemabdelmalak/demo/actions/runs/50445307596).
- **Deviations:** "tap to cycle" stops at ready (served is the floor's, GROUP_ORDERING §3.2) and
  gains an Undo; no `kitchen.item_*` events of their own (the kitchen room gets `round.*`,
  `item.upserted` and `session.transferred`); the display is linked from the kitchen shell only.
  All in ADR-064.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T09.c the required-choice warning · branch `claude/p4-t09c-required-warning`
- **Result:** ADR-052 (P4-T09.c section). In the console's group drawer, switching options off
  so that fewer are left on than diners must choose now shows a red message, before saving, that
  names the dishes diners could no longer order (visible dishes on that group that are not
  switched off themselves; five, then "and N more"); turning one back on clears it. The publish
  dialog lists the dishes of the menu whose required choice has run out, with the groups. API:
  `GET …/menu/draft` gains `draft.requiredChoiceSoldOut` (`{ id, name, groups }`), worked out from
  the draft and the live 86 sets in one transaction; an 86 never counts as a change to publish.
  One rule for everything: `unmeetableRequiredChoices` in `@radd/shared` runs the diner's own
  `unfillableRequiredGroups`. No migration, no new dependency.
- **Tests:** unit 2261 (+10: shared 5, console 5); integration, local: api 364 (+1 in
  `publish.int.test.ts`), db 98, worker 37, storage 8, config 2 of 4 (the 2 known PostgreSQL-17
  checks). E2E in CI (`@smoke`, en and ar at 360 px): `console.options.spec.ts` "switching off
  the last option of a required group warns which dishes diners lose": in the seeded Side group,
  one option off says nothing, both off name the three grills, one back on clears it, nothing
  saved (the new test runs on the English and Arabic phones and the English tablet). 207 passed, none flaky. [CI 442](https://github.com/assemabdelmalak/demo/actions/runs/50441691146), [Docker 390](https://github.com/assemabdelmalak/demo/actions/runs/50441691158), [Lighthouse 149](https://github.com/assemabdelmalak/demo/actions/runs/50441691166).
- **Deviations:** none from the plan. The staff option switch route (`PATCH
  …/modifier-options/{id}/availability`) has no console screen yet, so the group drawer is where
  the warning shows; a later staff switch should reuse it (§3 notes).
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T09.b a table's detail for staff · branch `claude/p4-t09b-table-detail`
- **Result:** ADR-064 (P4-T09.b section). On the floor, each table with people at it now opens
  its own page: one card per person with their dishes, each dish's status (the diner's six chips),
  choices, what is left out, the note, who shares it, a voided or refused dish's reason, and the
  person's subtotal. Staff can **add a dish for anyone** from the published menu (search, sizes,
  required choices checked by the same rules as the phone, "leave out", quantity, note), which
  goes to the kitchen at once; **add a guest without a phone** ("Teta", marked "Added by staff");
  **move** a dish to someone else (sent or not); **share** it in equal parts; **void** it with a
  reason (a waiter before the kitchen starts it, a manager after); and **move the whole table to a
  free one**. Phones see every change live. API: `GET …/sessions/{sid}`, `GET …/live/menu`,
  `POST …/sessions/{sid}/guests`, `…/items`, `…/transfer`, `POST …/session-items/{id}/move`,
  `PUT …/shares`, `POST …/void`, each locking the session, one version bump, published and
  audited; new event `session.transferred`; the line view gains `voidedReason`; new codes
  `ITEM_NOT_LIVE`, `ITEM_NOT_VOIDABLE`, `VOID_NEEDS_MANAGER`, `TABLE_NOT_FREE`. A tablet's calls
  go through the console's relay (eight new relay routes). No migration, no new dependency; the
  diner's code changed only to take the new event's version.
- **Tests:** unit 2251 (+11: shared 4, console 7); integration, local: api 363 (+10 in
  `table-detail.int.test.ts`; `authz.int.test.ts` +8 rows), db 98, worker 37, storage 8, config 2
  of 4 (the 2 known PostgreSQL-17 checks). E2E in CI: 204 passed, none flaky (`console.floor-table.spec.ts` in
  en and ar: a PIN tablet opens a new table from its tile, adds Teta and a falafel for her, moves
  it to Rami, whose phone shows it in the kitchen). The first CI run was green but ran the
  journey not at all (CI runs only `@smoke` tests); it is tagged now. [CI 438](https://github.com/assemabdelmalak/demo/actions/runs/50438511990), [Docker 386](https://github.com/assemabdelmalak/demo/actions/runs/50438511912), [Lighthouse 146](https://github.com/assemabdelmalak/demo/actions/runs/50435492354) (Lighthouse ran on the first push; later pushes touched the console and tests only).
- **Deviations:** the console warning for an 86 or a publish that leaves a required choice that
  can no longer be met moved to its own task **P4-T09.c** (§3; it changes the menu editor and the
  publish summary, not the table). Staff adds are not held as drafts; the screen shares only in
  equal parts; a phone shows its new table's number once it scans it. All in ADR-064.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T09.a the live floor and staff decisions · branch `claude/p4-t09a-staff-floor`
- **Result:** ADR-064. Staff now have a live floor at `/floor`: the orders waiting for them,
  oldest first, and every table by area with its state (call, order waiting, bill asked, seated,
  free), people, minutes and badges. An order card names the table, the order's number, who sent
  it and when, each dish with its choices, what is left out and the note, and the total; staff
  **Accept all**, or **Review** to accept some dishes and decline others with a reason the diner
  reads on their phone (or **Decline all** with one reason, and a note for the kitchen). A dish
  switched off since it was sent is marked "Sold out" and starts declined with the reason filled
  in. Each dish's menu changes its quantity or takes it off (never the order's last dish). A new
  order rings (two short tones, no file), on by default and switched per tablet. The API:
  `GET /v1/restaurants/{rid}/live`, `POST …/rounds/{id}/decide`, `PATCH …/session-items/{id}`
  (quantity) and `POST …/session-items/{id}/remove`, each locking the session, bumping its
  version once, publishing (`round.decided` to the table, staff and the kitchen) and audited. A
  tablet's calls go through the console's relay (four new relay routes). No migration, no new
  dependency; the diner's code is unchanged.
- **Tests:** unit 2240 (+18: shared 7, console 11); integration, local: api 353 (+9 in
  `floor.int.test.ts`; `authz.int.test.ts` +4 rows), db 98, worker 37, storage 8, config 2 of 4
  (the 2 known PostgreSQL-17 checks). E2E in CI: 202 passed, none flaky (`console.floor.spec.ts`
  in en and ar: a manager makes the browser a tablet, Rita switches in with her PIN, Rami's order
  reaches the floor in under 2 s and rings, staff accept it and Rami's phone shows it in the
  kitchen, Nour's ayran is declined with a reason that Nour's phone shows). The first CI run
  found the floor's page failing on a tablet (the console's own address read while the server
  rendered, which also broke the team test's landing on `/floor`); fixed before this run.
  [CI 433](https://github.com/assemabdelmalak/demo/actions/runs/50432368439), [Docker 381](https://github.com/assemabdelmalak/demo/actions/runs/50432368352), [Lighthouse 144](https://github.com/assemabdelmalak/demo/actions/runs/50429775141) (Lighthouse ran on the first push; the fix touched only the console).
- **Deviations:** the routes keep `/restaurants/{rid}` in front; the line `PATCH` takes the
  quantity only (options and note come with staff editing in P4-T09.b); staff sending a table's
  ready drafts is not built; a tablet's floor shows the organisation's first or last used
  restaurant; the calls panel is a placeholder until P4-T11. All in ADR-064.
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T08.c each phone on its own · branch `claude/p4-t08c-solo-ordering`
- **Result:** ADR-067. When a restaurant has ordering on and group ordering off, each phone at a
  table now orders on its own, as the owner asked on 2026-12-18. The table still has one session
  (its code, the staff floor and the bill stay as they are), which keeps the group ordering it
  opened with (migration `0020`, like the ordering mode). At such a table nobody is host and
  nobody waits to be let in; each phone sees only its own dishes and orders, and hears only its
  own changes (one person's events go to their own live room and staff, never the table's room);
  sharing, moving a dish, "I'm ready", the host's lock and sending everyone's are refused with
  `409 GROUP_ORDERING_OFF`. Each person sends their own order, and staff get each as a separate
  order of the table with who sent it (a round now carries `submittedByParticipantId`). On the
  phone the Table sheet is "Mine" alone, with no tabs, ready switch or Share, and the line "Only
  you see your order: each person at this table orders on their own." (en and ar). No new
  dependency; the menu's first JavaScript is unchanged.
- **Tests:** unit 2222 (+1: diner `ordersAlone`; the shared rooms test also knows the person's room). Integration, local:
  api 344 (+4 in `session-rounds.int.test.ts`; `realtime-sessions.int.test.ts` now expects the
  phone's own room), db 98, worker 37, storage 8, config 2 of 4 (the 2 known PostgreSQL-17
  checks). E2E in CI: 200 passed, none flaky (`diner.table.spec.ts` +1 in en and ar: two phones at a private
  table each see and send only their own dish). [CI 429](https://github.com/assemabdelmalak/demo/actions/runs/50424808940), [Docker 377](https://github.com/assemabdelmalak/demo/actions/runs/50424808922), [Lighthouse 142](https://github.com/assemabdelmalak/demo/actions/runs/50424808931).
- **Deviations:** none from the suggestion in §3. The staff floor that shows each order with the
  person's name is P4-T09.a's (the data is there now).
- **Owner:** nothing new to decide.

### 2026-12-19 — P4-T08.b rounds, the phone · branch `claude/p4-t08b-send-screen`
- **Result:** ADR-063 (P4-T08.b section). A diner can now send their order from the phone. In
  the Table sheet, **Send my order** sits under the person's drafts (off, with the reason, while
  a dish of theirs is no longer available) and the host has **Send everyone's ready orders**
  under "1 of 2 ready". Both open the send confirmation: each dish with its choices, note and
  price, the total in dollars and pounds before service and tax, and **Send to staff** (staff
  approve first) or **Send to the kitchen**. A price changed since the dish was added is shown
  ("Price updated from $4.50 to $5.00") and sent only once seen; a dish that can't be sent is
  marked with why; waiting after a send, a lost connection (the retry can't send twice) and the
  other refusals each have a plain sentence. After a send the dishes show "Waiting for approval"
  (or "In the kitchen") at once on every phone, and the senders are no longer marked ready.
  Shown only where diners order from the phone. Counts `send_round`. Messages in en and ar. No
  migration, no new dependency, no API change; the menu's first JavaScript is unchanged (all of
  it loads only at a table).
- **Tests:** unit 2221 (+17: diner 307 with `send-round.test.ts` 17). Integration, local: api
  340, db 98, worker 37, storage 8, config 2 of 4 (the 2 known PostgreSQL-17 checks). E2E in CI:
  198 passed, none flaky (`diner.table.spec.ts` +1 in en and ar: send my order, a price change
  seen first, the host's send; the Table sheet's reference pictures retaken, as they now show the
  send buttons). [CI 425](https://github.com/assemabdelmalak/demo/actions/runs/50420716754), [Docker 373](https://github.com/assemabdelmalak/demo/actions/runs/50420716734), [Lighthouse 140](https://github.com/assemabdelmalak/demo/actions/runs/50415409585).
- **Fixes on the way:** CI 423 failed only on the Table sheet's reference pictures (the send
  buttons are new); they were removed, CI 424 printed new ones, saved after a look. CI 424 then
  failed only because Chromium logs the expected `409 PRICE_CHANGED` as a console error; the
  test's second phone now allows that status, as the join test does.
- **Deviations:** the plan's "a rejected line shows its reason" has no browser test until staff
  can refuse a line (P4-T09.a; noted in §3); the three-phone fuzz does not send yet. One commit
  (`d15eecd`, "test(e2e): …") also holds the screens and messages: the commit before it was
  refused by the commit-message check and its files went into the next one; pushed history was
  left as it is.
- **Owner:** nothing new to decide.

### 2026-12-18 — P4-T08.a rounds, the API · branch `claude/p4-t08a-rounds-api`
- **Result:** ADR-063. `POST /v1/public/sessions/{sid}/rounds` sends drafts to the restaurant:
  `mine` (the person's own, a shared dish with its owner) or `all_ready` (host only, the drafts of
  everyone who said they are ready; never someone who is not). Every line is checked and priced
  again: a sold-out or closed dish blocks the send and names the lines (E5); a changed price puts
  the line at the new price, flags it on every phone and asks the person to confirm before it goes
  (E6); a resent send is the same round, even after its key's record expired (E11); one send a
  person every 10 s, counted only when a round is made. Staff approve first
  (`diner_with_approval`) or it goes straight to the kitchen (`diner_direct`); diners send nothing
  in `staff_entry`. After a send the senders are no longer ready. `round.submitted` to the table
  and staff (and the kitchen when accepted); audited. Migration `0019_rounds_send`: the round keeps
  its key, a line keeps its earlier price while waiting for confirmation and gets its own refusal
  reason, which the phone now shows first. No new dependency; no screen change.
- **Tests:** unit 2204 (+8: shared 1171 with `rounds.test.ts` 7, diner 290 with 1 for the
  line's own reason, api 151). Integration, local: api 340 (+10, new `session-rounds.int.test.ts`),
  db 98, worker 37, storage 8, config 2 of 4 (the 2 known PostgreSQL-17 checks). E2E in CI: 196 passed,
  none flaky (no diner screen changed). [CI 420](https://github.com/assemabdelmalak/demo/actions/runs/50411361035), [Docker 368](https://github.com/assemabdelmalak/demo/actions/runs/50411361073), [Lighthouse 138](https://github.com/assemabdelmalak/demo/actions/runs/50411360962).
- **Deviations:** no staff route to send for a table yet (P4-T09, P4-T13); the kitchen hears
  `round.submitted` until its own events (P4-T10); `flags` carries `price_changed` from the server,
  while `unavailable` stays worked out on the phone.
- **Owner:** nothing new to decide.

### 2026-12-18 — P4-T07 the table bar and the Table sheet · branch `claude/p4-t07-table-bar`
- **Result:** ADR-061 (P4-T07 section). Once a phone is at the table, a bar sits at the bottom
  of the menu: the people's avatars (five, then "+n"), "Table 12", how many dishes are on the
  person's order and their running total before service and tax. Tapping it opens the **Table
  sheet**: **Mine** has the person's drafts with Change, Remove and Share (moved from the
  temporary list under the menu), **I'm ready to order**, the sent lines with their status and
  "Shared with you"; **Table** shows "1 of 2 ready", the host's **Ask before letting new people
  in** (the lock had no screen until now), and everyone in join order (the person first) with
  their lines, the lines they share with their part, and their subtotal. Six status chips (Draft,
  Waiting for approval, In the kitchen, Ready, Served, Not accepted) are a new shared
  `StatusChip` in `@radd/ui`, for the staff screens too. One live region says the person's own
  changes and what others changed that concerns them (a line's new status, someone ready,
  joining, leaving). Messages in en and ar. No migration, no new dependency, no API change; the
  first JavaScript is unchanged (all of it loads only at a table).
- **Tests:** unit 2196 (+19: diner 289 with `table-sheet.test.ts` 17; ui 89 with 3 for
  `StatusChip`). Integration, local: api 330, db 98, worker 37, storage 8, config 2 of 4 (the 2
  known PostgreSQL-17 checks). E2E in CI: 196 passed, none flaky (new `diner.table.spec.ts`: two phones and a
  seeded three-phone fuzz in en and ar, with axe and reference pictures of both tabs saved from
  CI 416; the draft and share tests now open the sheet). [CI 417](https://github.com/assemabdelmalak/demo/actions/runs/50406466335), [Docker 365](https://github.com/assemabdelmalak/demo/actions/runs/50406466287), [Lighthouse 136](https://github.com/assemabdelmalak/demo/actions/runs/50406466285).
- **Fix on the way:** CI 416's axe check failed on the bar's button (its label did not contain
  the words it shows, WCAG 2.5.3); the button now takes its name from its own words, and the
  table test runs axe with the sheet closed too.
- **Deviations:** only the Draft chip can be seen in a browser until rounds exist (P4-T08), the
  other chips and their announcements are unit-tested; a shared dish counts in full for the
  person who added it until the billing engine (Phase 5); the people waiting to be let in stay
  under the pill, where the host sees them without opening the sheet.
- **Owner:** nothing new to decide.

### 2026-12-18 — P4-T06 shared items · branch `claude/p4-t06-shared-items`
- **Result:** ADR-062 (P4-T06 section). The owner of a draft can share it with others at the
  table: `PUT /v1/public/sessions/{sid}/items/{itemId}/shares` (API §3) sets the whole split,
  equal or in custom portions (whole weights 1 to 20); the owner is always in, every sharer must
  be active at the table, only the owner changes it (a sharer cannot leave a share), only while a
  draft and the table open; an empty list stops sharing. Each change bumps the version once,
  sends `item.upserted` with the split and is audited. Two new error codes
  (`SHARE_OWNER_REQUIRED`, `SHARE_TARGET_INVALID`). On the phone, **Share** on each own line
  opens **Share with…** (people, custom portions, each part previewed, Stop sharing); a shared
  line shows the sharers' colours and "Shared · your part ⅓"; lines others share with the
  person show under **Shared with you**. Messages in en and ar. OpenAPI regenerated. No
  migration, no new dependency.
- **Tests:** unit 2177 (+51: shared 1164 with `shares.test.ts` 31; diner 273 with
  `share-draft.test.ts` 19 and 2 in `draft-items.test.ts`; api 151). Integration, local: api 330
  (+6, `session-item-shares.int.test.ts`; one new row in the authorization matrix), db 98, worker
  37, storage 8, config 2 of 4 (the 2 known PostgreSQL-17 checks). E2E in CI: 192
  passed (+2: the new `diner.share.spec.ts`, three phones, en and ar). [CI 413](https://github.com/assemabdelmalak/demo/actions/runs/50397651167), [Docker 361](https://github.com/assemabdelmalak/demo/actions/runs/50397651577), [Lighthouse 133](https://github.com/assemabdelmalak/demo/actions/runs/50397651245).
- **Deviations:** fractions only, no money per part (Phase 5's billing engine); staff changes
  to a split come with the staff screens; "Shared with you" is a temporary list until P4-T07;
  group ordering off does not hide sharing yet (P4-T08.c).
- **Owner:** nothing new to decide.

### 2026-12-18 — P4-T05.b draft items, the phone · branch `claude/p4-t05b-draft-phone`
- **Result:** ADR-062 (P4-T05.b section). At a joined table where diners order, the dish sheet
  now has the quantity, "No {ingredient}" boxes, a note and **Add to my order · {price}**; the
  phone checks the line with `validateOrderLine` before sending. The person's own lines show in a
  temporary "My order" list under the menu with **Change** (the dish sheet again, "Save changes")
  and **Remove**; a short live message says what happened. A line whose dish or option the kitchen
  switched off shows "No longer available" within seconds. `add_to_cart` is counted. Messages in
  en and ar. No migration, no new dependency, no API change.
- **Tests:** unit 2126 (+22: diner 252). Integration, local: api 324, db 98, worker 37, storage 8,
  config 2 of 4 (the 2 known PostgreSQL-17 checks). E2E in CI: 189 passed, 1 flaky (the new
  draft test on English phone failed once on the page title during the accessibility check, then
  passed; the test now waits for the title). [CI 409](https://github.com/assemabdelmalak/demo/actions/runs/50386627410), [Docker 357](https://github.com/assemabdelmalak/demo/actions/runs/50386627435), [Lighthouse 131](https://github.com/assemabdelmalak/demo/actions/runs/50386627486).
- **Deviations:** the list is temporary until the Table sheet (P4-T07); the three-phone browser
  fuzz moves to P4-T07.
- **Owner:** nothing new to decide.

### 2026-12-18 — P4-T05.a draft items, the API · branch `claude/p4-t05a-draft-api`
- **Result:** ADR-062. People at a table can add a dish to the shared draft, change it (size,
  quantity, options, left-out ingredients, note), take it off and hand it to someone else at the
  table, through `/v1/public/sessions/{sid}/items` (API §3). One shared rule,
  `validateOrderLine` (`packages/shared/src/ordering/`), checks every line against the current
  published menu, its schedules (Beirut time by default) and the live 86 state, and prices it on
  the server; the phone's body has no price. Each change bumps the table's version once, tells the
  table and the staff (`item.upserted`, `item.removed`) and is audited without the note's words.
  A twice-sent add makes one line even after the idempotency record expired (E12). Migration
  `0018_order_line_names` keeps the size's name, the left-out ingredients' names and the kitchen
  station on each line, so deleting a station or an ingredient leaves open lines readable. Eight
  new error codes (API §3). OpenAPI regenerated; typed item events in `@radd/api-client`. No new
  dependency.
- **Tests:** unit 2104 (+32: shared 1134 with `order-line.test.ts` 31 and one realtime payload
  test). Integration, local: api 324 (new `session-items.int.test.ts`, 7 tests; 4 new rows in the
  authorization matrix), db 98, worker 37, storage 8, config 2 of 4 (the 2 known PostgreSQL-17
  checks). Browser tests ran in CI only.
- **Owner:** nothing new to decide. Choices made by default and recorded in ADR-062: a restaurant
  that turns ordering off stops new lines even at tables already open; a line keeps its price
  until it is edited or sent; rule breaks answer `422`, availability and state `409`.

### 2026-12-18 — P4-T04.b ordering off by default · branch `claude/p4-t04b-ordering-off`
- **Result:** ADR-066. The owner's answer "No ordering is off by default unless we explicitly
  turn it on" is built: migration `0017` changes the two column defaults, so a new restaurant
  starts as "Menu only" with group ordering off. Its tables show no table pill and refuse a join
  (`409 ORDERING_DISABLED`) until the owner turns ordering on in Settings › Ordering; the next
  scan then joins, with no publish needed. Existing restaurants keep their settings; the demo
  seed already turns both on. The console's hint under "Menu only" now says every new restaurant
  starts there (en and ar). No route change (OpenAPI unchanged), no new dependency.
- **Tests:** unit 2072 (unchanged). Integration, local: api 318 (+1 new: a new restaurant's
  defaults, its table answering `browse_only`, a refused join with no session made, then ordering
  on and the next scan joins; the join and live-channel helpers now turn ordering on first; the
  settings and table-route tests check the new defaults), db 98, worker 37, storage 8, config 2
  of 4 (the 2 known PostgreSQL-17 checks). `e2e/console.settings.spec.ts` now checks a new
  restaurant shows "Menu only" and group ordering off, turns both on and checks they stay after a
  reload. Browser tests ran in CI only (no Playwright browser in this container).
- **Owner:** nothing new to decide.

### 2026-12-18 — P4-T02.b the join flow, the phone's screens · branch `claude/p4-t02b-join-screens`
- **Result:** ADR-059 (P4-T02.b section). A table page (`/t/{qrToken}`) shows the table's pill
  under the header ("Table 4 · 2 people" with the active people's colours); only that small part
  is in the first JavaScript, the rest loads with `import()` when the diner taps it (or right after
  the page loads for a phone that joined before): loading it on every visit pushed Lighthouse's
  blocking time to 237 ms, over its 200 ms limit. Pressing it opens the join sheet:
  a name kept on the phone, an optional emoji, "Join table 4", and the line that no account or
  phone number is needed. A locked table's newcomer waits ("Waiting for your table", checked every
  3 s) until the host taps "Let in", or sees "Ask your table to let you in" after "Not now" or
  120 s. Once in, the pill says "You're in as …" and stays live through `useTableSession` (first
  page to mount it); the participant socket carries the menu's live events too, so `LiveMenu`
  closes its own (`menu-feed.ts`). A reload keeps the phone at the table; an expired token joins
  again with the kept name. The dish sheet's button now follows the real seat
  (`PHASE_4_FEATURES`): "Join table to order" at a table where diners order, which opens the join
  sheet; nothing yet for "add" (P4-T05.b). Messages in en and ar. No migration, no new dependency.
- **Owner:** answered (relayed during this session) what a table does with ordering on and group
  ordering off: "Each phone on its own". Recorded in §3 as a new step, P4-T08.c, after the rounds
  and before the staff screens; ADR-059 updated. No code changed for it.
- **Deviations:** the pending screen and the host's prompt are a view in the join sheet and a list
  under the host's pill; no lock switch on the phone yet (noted for P4-T07); the browser fuzz moves
  to P4-T05.b, when phones can make changes.
- **Tests:** unit 2072 (shared 1102, console 307, diner 230, api 151, ui 86, config 68, worker 48,
  db 43, api-client 24, mail 10, storage 3). New: `table-join.test.ts` (12), `seat.test.ts` (2),
  `menu-feed.test.ts` (3), one more `dish-cta.test.ts` case (Phase 4 features).
  `e2e/diner.join.spec.ts` (Playwright, en and ar): two phones join one table and see each other
  live, a reload keeps the phone in, the dish sheet's "Join table to order", a locked table with
  the host's yes and no, and the table page's first JavaScript under 180 KB (184 browser tests in CI, 8 new); `diner.dish.spec.ts` now reads the button's state from `dish-cta`. The browser tests ran in
  CI only (no Playwright browser in the container this session); `pnpm test:int` not run locally
  (no API change), CI ran it.
- **CI:** [CI 397](https://github.com/assemabdelmalak/demo/actions/runs/50365616383), [Docker 345](https://github.com/assemabdelmalak/demo/actions/runs/50365616303), [Lighthouse 124](https://github.com/assemabdelmalak/demo/actions/runs/50365616304) on this branch; [CI 398](https://github.com/assemabdelmalak/demo/actions/runs/50365621636), [Docker 346](https://github.com/assemabdelmalak/demo/actions/runs/50365621584), [Lighthouse 125](https://github.com/assemabdelmalak/demo/actions/runs/50365621528) on `phase/04-table-sessions` (the first push's Lighthouse 123 failed on blocking time, 237 ms against 200; fixed by loading the joining code only when asked, now about 60 ms).

### 2026-12-18 — P4-T04 the session state route and the diner's session store · branch `claude/p4-t04-session-state`
- **Result:** ADR-061. `GET /v1/public/sessions/{sid}/state` answers the whole table at one
  version (session row read `FOR SHARE`), with who is online from `SessionPresence`; active
  people only (`403` while waiting or once gone, `410` when closed). `@radd/shared` gains the
  phone's pure reducers for every GO §9 event and `SessionStore` (for `useSyncExternalStore`,
  with the phone's own changes laid over until the server's version catches up). The diner gains
  `useTableSession`, which fills the store from the state route and the socket; not mounted yet
  (P4-T02.b). Fixed a P4-T03.b bug: the feed dropped the second event of a change that sends two
  with the same version. Deviations: `billSummary` `null` until Phase 5, line `flags` empty until
  P4-T05.b/T08.a, round events will carry `{ round, items }`, the fuzz runs with three real socket
  clients instead of three browsers until a page mounts the store. No migration, no new
  dependency.
- **Tests:** unit 2054 (shared 1102, console 307, diner 212, api 151, ui 86, config 68, worker 48,
  db 43, api-client 24, mail 10, storage 3); integration api 316, db 98, worker 37, storage 8,
  config 2 of 4 (the two PostgreSQL 17 checks fail locally by design). New:
  `session-state.test.ts` (18, among them a property test of 200 random runs with repeated and
  late events), `table-session.test.ts` (7), one more `live.test.ts` case, and in
  `realtime-sessions.int` the state route and the 50-change fuzz with three phones (passed four
  runs in a row); the catch-up tests now read the state route into a real store.
- **CI:** [CI 391](https://github.com/assemabdelmalak/demo/actions/runs/50355536946), [Docker 339](https://github.com/assemabdelmalak/demo/actions/runs/50355536819) on this branch; [CI 392](https://github.com/assemabdelmalak/demo/actions/runs/50355541933), [Docker 340](https://github.com/assemabdelmalak/demo/actions/runs/50355541937), [Lighthouse 122](https://github.com/assemabdelmalak/demo/actions/runs/50355541792) on `phase/04-table-sessions`.

### 2026-12-18 — P4-T03.b the live session channel, the clients · branch `claude/p4-t03b-live-clients`
- **Result:** ADR-060 (P4-T03.b section). `@radd/api-client` gains the live clients (`live.ts`):
  the phone's `openSessionChannel` and the console's `openStaffChannel`. Both re-read on every
  connect, apply session events strictly one version at a time, ignore old or repeated ones,
  re-read on a gap, queue what arrives during a re-read, and retry with a growing wait. The phone
  pings presence every 25 s, re-reads before reconnecting after the server drops it, and stops on
  a refusal or when the re-read says the person is gone. Hooks `useSessionSocket` (diner, loaded
  with `import()`) and `useStaffSocket` (console, a PIN tablet through the console's relay);
  neither is mounted yet. The browser test for the tablet's connection through the console's
  real `/socket.io` route (asked by P4-T03.a) is in `console.team.spec.ts`. No migration, no new
  outside dependency (`apps/api` uses the workspace's `@radd/api-client` in a test).
- **Owner:** answered the group-ordering question (relayed during this session): "No ordering is
  off by default unless we explicitly turn it on". Recorded in §3 with a new Next up item,
  P4-T04.b, because both are on by default today. No code changed for it in this session.
- **Tests:** unit 2028 (shared 1084, console 307, diner 205, api 151, ui 86, config 68, worker 48,
  db 43, api-client 23, mail 10, storage 3); integration api 314, db 98, worker 37, storage 8,
  config 2 of 4 (the two PostgreSQL 17 checks fail locally by design). New: `live.test.ts` (21),
  `staff-socket.test.ts` (3), three catch-up tests in `realtime-sessions.int` (passed three runs in
  a row), the tablet's `/staff` connection in `console.team.spec.ts` (Playwright, CI only).
- **CI:** [CI 388](https://github.com/assemabdelmalak/demo/actions/runs/50345901454), [Docker 335](https://github.com/assemabdelmalak/demo/actions/runs/50345898737), [Lighthouse 121](https://github.com/assemabdelmalak/demo/actions/runs/50345900042) on this branch; the same commit on `phase/04-table-sessions`.

### 2026-12-18 — P4-T03.a the live session channel, the API's side · branch `claude/p4-t03a-session-channel`
- **Result:** ADR-060 built. The gateway (renamed `RealtimeGateway`) lets a phone that joined a
  table connect to `/diner` with its participant token (same phone only); it hears its own
  table's session events and the restaurant's public ones, and nothing else. People still
  waiting, removed or at a closed table are refused with a reason. `/staff` lets signed-in
  members of the restaurant in with the console's cookies: owner, manager and staff get the floor
  and kitchen rooms, kitchen members the kitchen room. A shared tablet's PIN session counts only
  with its device cookie, so the console relays Socket.IO long-polling at its own `/socket.io`.
  Presence (`presence.ping`, online for 60 s) is kept in Valkey. Sockets drop at token expiry
  and on a 5-minute re-check; `evictParticipant` drops one participant at once (for P4-T12).
  `resolveAuthSession` is now shared by the HTTP hook and the socket. Typed events in
  `@radd/api-client`. No migration.
- **Owner:** nothing new.
- **Tests:** unit 2004 (shared 1084, console 304, diner 205, api 151, ui 86, config 68, worker 48, db 43, mail 10, storage 3, api-client 2); integration api 311, db 98, worker 37, storage 8,
  config 2 of 4 (the two PostgreSQL 17 checks fail locally by design). New: `realtime-sessions.int` (9:
  room isolation, events under 1 s, every refusal, presence, eviction, kitchen-only, the tablet with
  and without its device cookie and over polling), `participant-handshake` (5), `staff-handshake` (4),
  `socket-relay` (5). The auth, staff and authz suites pass after the session-reading refactor.
- **CI:** [CI 384](https://github.com/assemabdelmalak/demo/actions/runs/50339325234),
  [Docker 332](https://github.com/assemabdelmalak/demo/actions/runs/50339325201),
  [Lighthouse 119](https://github.com/assemabdelmalak/demo/actions/runs/50339325305) on this
  branch; the same commit on `phase/04-table-sessions`. The API image is still 243 MB of 250.

Newest first. Each session adds one entry: date, task, branch and head, result, CI, notes.

### 2026-12-18 — P4-T02.a join flow API · branch `claude/p4-t02a-join-api`
- **Result:** ADR-059 built. `phase/04-table-sessions` created from `origin/master` (`681ee31`)
  and fast-forwarded to this work. A diner joins a table with `POST /public/tables/{code}/join`
  (one live session per table even when several phones join at once; same phone comes back as the
  same person; first person is host; a colour no one at the table has; 20 people at most;
  `browse_only` refused; a locked table waits for the host, and the worker turns the person away
  after 120 s). The participant token (`rm_pt`, HMAC, 12 h) works only with the same phone's
  device cookie. Host routes: approve, deny, lock, unlock; everyone: read and change their own
  name, emoji, ready and language. The table route shows who is in by colour and first letter.
  Table codes masked in logs and error reports. Migration `0016` (worker may append outbox
  events). Deviations in ADR-059 (not a JWT, whole table route `no-store`, 12 h token, rate
  snapshotted at the bill, cap counts waiting people).
- **Owner:** one question added to §11 (group ordering switched off).
- **Tests:** unit 1990 (shared 1084, console 299, diner 205, api 142, ui 86, config 68, worker 48,
  db 43, mail 10, storage 3, api-client 2); integration api 302, db 98, worker 37, storage 8,
  config 2 of 4 (the two PostgreSQL 17 checks fail locally by design). New: `sessions-join.int`
  (10), `session-join-timeout.int` (3), `participant-token` (5), `sessions` (shared), RLS +1,
  authz matrix +7 rows, route policy +7. Seed twice: second run 0 created, 0 updated.
- **CI:** [CI 380](https://github.com/assemabdelmalak/demo/actions/runs/50329619092),
  [Docker 328](https://github.com/assemabdelmalak/demo/actions/runs/50329619122),
  [Lighthouse 117](https://github.com/assemabdelmalak/demo/actions/runs/50329618950) on this
  branch; the same commit on `phase/04-table-sessions`.

### 2026-12-17 — Phase 4 plan · branch `claude/p4-plan`
- **Result:** `docs/plans/phase-04-plan.md` written in plan mode from the specs and `master`
  (`27aff9f`), in the Phase 3 plan's format: seven design decisions (ADR-059 to ADR-065, written
  into DECISIONS by the tasks that build them), 18 build sub-tasks plus the security review and
  the docs pass (20 sessions), the carried notes from Phases 2 and 3, six open questions with
  defaults. P4-T01 (device identity) was built in P3-T01.a; its one leftover goes to P4-T02.a.
  [PR #9](https://github.com/assemabdelmalak/demo/pull/9); the owner approved it with all six defaults on 2026-12-18 ("Go ahead plan
  approved") and it was merged into `master`. PR #7 was merged separately first; this branch took
  `master` in (identical text) and Vite 8.3.7 (PR #8) for the audit check.
- **Owner:** asked for the plan on 2026-12-17 ("Start the Phase 4 plan") while the design
  overhaul's timing was open; the plan's question 1 carries it.
- **Tests:** none run (docs only); CI on the pull request.

### 2026-12-17 — Phase 3 merged; design overhaul noted · branch `claude/p3-merged-design-note`
- **Result:** [PR #6](https://github.com/assemabdelmalak/demo/pull/6) squash-merged into `master` (`27aff9f`) on the owner's approval,
  after all its checks passed. This docs change goes to `master` in its own small pull request.
- **Owner's note at the merge:** the whole UI, theme, fonts and design need an overhaul. Recorded
  in §3 (item 2), §10 and §11 and in PROGRESS "Needs owner". Not scheduled: scope and order
  against Phase 4 are open for the owner. No design work and no Phase 4 work started.
- **Tests:** none run (docs only); CI on the docs pull request.

### 2026-12-12 — Phase 3 docs pass, acceptance audit, PR #6 · branch `claude/p3-docs-pass-pr`
- **Result:** [PR #6](https://github.com/assemabdelmalak/demo/pull/6) from `phase/03-diner-menu` to `master` is open for the owner; not merged.
  `phase/03-diner-menu` fast-forwarded to this work.
- **Acceptance audit** (`docs/ACCEPTANCE_P3.md`, `02bad01`): 77 plan lines checked against the
  code: 60 met, 14 met differently with a recorded decision, 3 later. Time to first byte measured
  for the audit (see "Last verified numbers").
- **Docs** (`da73e8e`): ARCHITECTURE §5, §6.1 and §7 as built (diner routes, client islands,
  service worker, analytics stream, packages), UX_SPEC "As built in Phase 3", IMPLEMENTATION_PLAN
  as-built notes and the P3-T09 section, OWNER_CHECKLIST §8 Phase 3 script, §3 and §8 here.
- **Demo screens** (`33eb5bb`, fixed in `af9f25a`): `e2e/diner.demo.spec.ts` takes the diner's
  pictures (menu, Fattoush with Halloumi, Muhammara's allergens, Vine leaves, search, Tree nuts
  excluded) in English and Arabic on every pull request, in the same `demo-screens` file as the
  console's. The first run timed out waiting for an idle network (§10).
- **Tests:** unit 1973 (unchanged); integration api 292, db 97, worker 34, storage 8, config 2
  of 4 (the usual PostgreSQL 17 pair); Playwright in CI only (176 smoke + 4 demo screens).
- **CI:** [CI 350](https://github.com/assemabdelmalak/demo/actions/runs/49035816041) on the PR (all jobs green), [Docker 304](https://github.com/assemabdelmalak/demo/actions/runs/49035815997), [CodeQL 57](https://github.com/assemabdelmalak/demo/actions/runs/49035816034). Lighthouse did not run (no app change).
- **Open for the owner:** review and merge PR #6; optionally Arabic letters on the text-size
  button; the privacy and allergen notice drafts.

### 2026-12-12 — Security review of Phase 3 · branch `claude/p3-security-review`
- **Result:** no High finding; no diner personal data reaches logs, Sentry or analytics, and
  nothing let one restaurant see or change another's data. Two Medium and one Low finding, all
  fixed with tests that failed before; seven Low items listed for later (§10). Report:
  `docs/SECURITY_REVIEW_P3.md`. `phase/03-diner-menu` fast-forwarded to this work.
- **Fixed:** M1, anyone could mint device cookies, each a fresh 300-a-minute bucket (a burst of
  400 from one address minted 300): one address now gets at most 30 new devices a minute,
  `DINER_NEW_DEVICES_PER_MINUTE`, and CI's browser tests and Lighthouse run the API with 10000
  (`1862b41`). M2, analytics from many devices could fill Valkey, which never evicts (about
  219 MB per device over two days at full rate; 70 cookies on one address kept 3,500 events a
  minute): one address now keeps at most 3,000 events a minute (`eef6a02`). L1, Socket.IO's main
  namespace accepted anyone from any origin (200 of 200 connections held): it now refuses every
  connection, and the handshake timeout is 10 s (`0f6b7f4`).
- **Docs:** the report; ADR-049, ADR-053 and ADR-056 amended; API.md §2, §3, §7 and §8;
  DEPLOYMENT on the new setting; §6's browser-test command.
- **Tests:** unit 1973 (unchanged); integration api 292 (+3, one per finding), db 97, worker 34,
  storage 8, config 2 of 4 (the usual PostgreSQL 17 pair); Playwright in CI only.
- **CI:** [CI 342](https://github.com/assemabdelmalak/demo/actions/runs/49030614909), [Docker 296](https://github.com/assemabdelmalak/demo/actions/runs/49030614925), [Lighthouse 110](https://github.com/assemabdelmalak/demo/actions/runs/49030614952) (on `0f6b7f4`, the last code change; later commits only touched docs).

### 2026-12-12 — P3-T08.b accessibility · branch `claude/p3-t08b-accessibility`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. Every Phase 3 build task is done;
  the security review of Phase 3 is next. ADR-058.
- **Built:** the A / A+ / A++ text size (`c91a7d0`): an "Aa" button in the menu header opens three
  sizes that scale every diner text token by 1, 1.15 or 1.3, kept in `localStorage` and applied by
  a one-line script in `<head>` before the page paints (no flash, works on saved pages); hidden
  without JavaScript. axe added to the screens that had no check: the offline page (online, and
  offline with the saved menus), the saved menu and dish page offline with the banner, the dish
  that left the menu, the app's not-found page (`bd90927`). Lighthouse accessibility is now a
  failure below 0.95 in every run, and its summary names any audit that lost points
  (`b8d3777`). No component needed an accessibility fix: axe found nothing serious or critical.
  Font subsetting not done (two per-script files already, UX §10).
- **Tests:** unit 1973 (+6, `text-size.test.ts`: sizes, storage read and write, the page's script
  run in a sandbox, the stylesheet's scales). Playwright 176 in CI (new
  `diner.text-size.spec.ts`, 2 tests per language; +1 smoke test per language for the not-found
  page; axe calls added to six existing tests). CI's first run found the new spec was not tagged
  `@smoke` (CI runs only those, `1f391d7`); the next found the open choices cover the restaurant's
  name at 360 px in Arabic, so the test closes them with a tap elsewhere (`bf536fa`).
- **CI:** [CI 339](https://github.com/assemabdelmalak/demo/actions/runs/49027292995), [Docker 293](https://github.com/assemabdelmalak/demo/actions/runs/49027292988), [Lighthouse 108](https://github.com/assemabdelmalak/demo/actions/runs/49024162577) (on `b8d3777`, the last code change; later commits only touched tests and docs).

### 2026-12-12 — P3-T08.a the menu's speed · branch `claude/p3-t08-speed`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. P3-T08 split into .a (speed, done)
  and .b (accessibility, next). ADR-057.
- **Built:** `@radd/shared` marked side-effect free, TanStack Query and Sentry's options out of the
  diner's first load, next-intl messages precompiled (`dec8edd`): 233 → 173 KB gzipped. Preconnect
  to the photo store and the API (`38056ae`). The first two dish photos load first (`5f8974b`).
  Lighthouse now runs on a seeded table page and fails on performance, TBT and CLS (`743856d`),
  prints a summary (`4147ade`), LCP warns (`775a816`). The first-JavaScript ceiling is 180 KB
  (`cdf0af0`).
- **Tests:** unit 1967 (+2). Playwright 170 in CI, all green. Lighthouse median: performance 0.98,
  LCP 2.4 s, TBT 40 ms, CLS 0. English and Arabic pages checked by hand with precompiled
  messages (plurals, Arabic dual).
- **Owner's choice (option 2):** Lighthouse also audits on a really slowed connection
  (`lighthouserc.real-network.json`, `fd8cf50`); the photo paints at 1.5 s there in all three
  runs, so LCP over 2.0 s there now fails the run (`fae3c08`). The simulated LCP (2.1 to 3.0 s)
  stays a warning. The 130 KB budget keeps the 180 KB ceiling.
- **CI:** [CI 330](https://github.com/assemabdelmalak/demo/actions/runs/49017272024), [Docker 284](https://github.com/assemabdelmalak/demo/actions/runs/49017272031), [Lighthouse 103](https://github.com/assemabdelmalak/demo/actions/runs/49017272062) on `775a816`. After the owner's choice: [CI 334](https://github.com/assemabdelmalak/demo/actions/runs/49021734385), [Docker 288](https://github.com/assemabdelmalak/demo/actions/runs/49021734351), [Lighthouse 106](https://github.com/assemabdelmalak/demo/actions/runs/49021734381) on `fae3c08`.

### 2026-12-12 — P3-T07.b the phone's events · branch `claude/p3-t07b-analytics-client`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-056 now has its P3-T07.b part
  (the queue, what is reported, the debounces) and is complete.
- **Built:** the phone's event queue, kept in `localStorage` and sent by beacon every 10 s and when
  the page is hidden or left, 50 events at most to a request, under 9 requests a minute, only
  online (`52c7643`); the menu reports a scan (table code) and a menu view once per page load, the
  category read for a second, a search once typing stops, a change of filters and every dish
  opened; a page from the saved copy and the owner's preview report nothing (`c18d388`); browser
  tests (`b835673`). CI's first run showed Playwright cannot read a beacon's `Blob` body, so the
  body now goes as a string, sent the same way (`d6447b8`); and a beacon sent while Playwright
  leaves a page is not reported, so the dish-page test sends the menu's events first (`fee3956`).
- **Tests:** unit 1965 (+13, diner `analytics.test.ts`: shapes against the API's schema, storage
  until sent, a resend with the same IDs, batches of 50 per restaurant, the request limit, too-old
  events, storage refused, two tabs). Playwright 170 in CI (+6: new `diner.analytics.spec.ts`, 2 tests;
  `diner.menu.spec.ts` +1, the table code's scan). Locally the API took the phone's exact body
  (`202 { accepted: 2 }`) and the menu's first JavaScript measured 274 KB gzipped (ceiling 285).
- **CI:** [CI 324](https://github.com/assemabdelmalak/demo/actions/runs/49012140530), [Docker 278](https://github.com/assemabdelmalak/demo/actions/runs/49012140594), [Lighthouse 98](https://github.com/assemabdelmalak/demo/actions/runs/49010644255) on `fee3956` (Lighthouse on `d6447b8`, the last code change).

### 2026-12-12 — P3-T07.a analytics ingest and flush · branch `claude/p3-t07a-analytics-ingest`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-056 written (P3-T07.a part);
  API §3 (`POST /events`), §8 and the Phase 3 error codes updated.
- **Built:** the event rules in `@radd/shared` (`a21f3f2`); migration `0015` with
  `worker_ensure_menu_events_partitions()` for `app_worker` only, and the analytics queries
  (`fcf1bb9`); `POST /v1/public/events` and the worker's `events.flush` every 10 s (`e0b95c7`).
  Phones need the device cookie; each event is checked against the live menu; a resent batch and
  a daily scan count once; no IP address or user agent is kept; a search keeps only the trimmed
  query and the result count.
- **Tests:** unit 1952 (+15: shared `analytics.test.ts` 14, `queues.test.ts` +1); integration api 289 (+8
  `events.int.test.ts`; authorisation matrix +1 row), db 97 (+1), worker 34 (+6
  `events-flush.int.test.ts`). The outbox test's running worker now leaves the flush out, like
  the other no-analytics worker tests.
- **CI:** [CI 319](https://github.com/assemabdelmalak/demo/actions/runs/49006324618), [Docker 273](https://github.com/assemabdelmalak/demo/actions/runs/49006324670), [Lighthouse 95](https://github.com/assemabdelmalak/demo/actions/runs/49006324712) on `e0b95c7`.

### 2026-12-12 — the owner's allergen filter change · branch `claude/p3-allergen-filter-loosen`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. The owner asked to loosen the two
  filter rules P3-T05.b called stricter than the plan. Checked against the plan: "an option whose
  allergen impact is not confirmed puts the dish under Not confirmed (ask staff)" is the plan's own
  rule (decision 6), and loosening it would break the allergen property test (CLAUDE §3.9), so it
  stays; the owner was told and agreed. For the other, the owner chose "show it with a note": a
  dish confirmed free of the excluded allergen whose required choice adds it in every option is
  now listed among the matches with the line "Every choice for this dish contains something you
  excluded." (bold, above the optional-extra line), instead of hidden. ADR-054 (the owner's change)
  and ALLERGEN_SAFETY §4 updated.
- **Built:** `allergenFit` returns `everyChoiceAdds` beside `extrasAdd` (an option in a group that
  adds it in every option no longer counts as an optional extra); the row shows the new line;
  en and ar messages (`5a722c1`).
- **Tests:** unit 1937 (unchanged count: the hidden test became the listed-with-a-note test with
  more cases, and the property test also checks that a match with any option adding an excluded
  allergen always shows a line, the every-choice line exactly when a required group adds it in
  every option); Playwright 164 in CI (+2, en and ar: `diner.filters.spec.ts`: the optional-extra line on
  Fattoush for milk, no option lines for tree nuts). No seeded dish has an all-adding required
  choice, so that line has no browser test.
- **CI:** [CI 316](https://github.com/assemabdelmalak/demo/actions/runs/49002582904), [Docker 270](https://github.com/assemabdelmalak/demo/actions/runs/49002582922), [Lighthouse 93](https://github.com/assemabdelmalak/demo/actions/runs/49002582868) on `5a722c1`.

### 2026-12-12 — P3-T06 the menu offline · branch `claude/p3-t06-offline`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-055 written; DEPLOYMENT notes
  the CDN's CORS for offline photos. After one visit, the menu and its dish pages open with no
  connection, under the banner "You're offline — showing the saved menu. Saved 14:05.", and every
  allergen section adds "This saved menu may be out of date. Please ask staff." An address never
  saved shows the offline page, which links to the saved menus. Back online, the page reads the
  current menu again. Each restaurant has a home-screen manifest; no install prompt.
- **Built:** the build step and dependencies (`dc5dc76`); the service worker and its saving rules
  (`1fa23b4`); the offline check, banner and allergen line (`91e57c0`); saving from the page, the
  offline page and the manifest (`1eacc6e`); browser tests (`2b136c3`); a saved copy opened from
  an address with a search applies it (`d010555`); docs.
- **Deviations (ADR-055):** no `@serwist/next` (it does not work with Turbopack): esbuild bundles
  the worker. Pages are saved rather than snapshot JSON (the phone never reads the snapshot). The
  offline page links to saved menus instead of rendering one. The icon comes from the logo's WebP
  variants (its PNG is private). Offline, a dish opens as its own page, and the language stays the
  one the menu was saved in. "A newer version replaces the saved one" is a unit test, since no
  browser test may publish over the seed.
- **Open:** first-load JavaScript is about 270 KB gzipped against a 130 KB budget; it was 268 KB
  before this task. P3-T08 fixes it (see §3); the browser test holds a 285 KB ceiling until then.
- **Tests:** unit 1937 (+54: diner 185, was 131); integration unchanged (api 281, db 96, worker
  28, storage 8, config 2 of 4, the usual pair). Playwright in CI only: +4 tests.
- **CI:** [CI 313](https://github.com/assemabdelmalak/demo/actions/runs/48999604966), [Docker 267](https://github.com/assemabdelmalak/demo/actions/runs/48999605093), [Lighthouse 92](https://github.com/assemabdelmalak/demo/actions/runs/48999605141) on `d010555`.

### 2026-12-12 — P3-T05.b menu filters · branch `claude/p3-t05b-filters`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-054's P3-T05.b section
  written; UX_SPEC §6.2 and ALLERGEN_SAFETY §4 updated. Opening search shows filter chips:
  vegetarian, vegan, pescatarian, halal, "Without…" (the 14 allergens), a price slider and a spice
  limit. Excluding tree nuts on Beit Tayta lists 13 dishes confirmed free, folds 7 under "Not
  confirmed (ask staff)" and hides 8.
- **Built:** the filter rules in `@radd/shared/search` with a Beit Tayta seed test (`900eb48`);
  the chips, folded "Not confirmed" group, hidden count, "extras add …" note and filters without
  JavaScript through query parameters (`a3d6879`); browser tests `diner.filters.spec.ts` in en
  and ar (`eaee975`); docs.
- **Deviations (stricter than the plan, ADR-054):** a dish whose required choice always adds an
  excluded allergen is hidden; a dish with an option whose allergens are not confirmed goes under
  "Not confirmed". A dish with an optional extra that adds the allergen stays listed with a note.
  (Corrected later the same day: the "not confirmed" option rule is the plan's own, decision 6;
  the hidden rule was changed by the owner, see the next entry up.)
  Diet chips include what they cover (vegan dishes count as vegetarian). Filters work with or
  without words in the search field.
- **Tests:** unit 1883 (+35: shared 1057, was 1034; db 43, was 37; diner 131, was 125);
  integration api 281, db 96, worker 28, storage 8, config 2 of 4 (the usual pair). Playwright in
  CI only: +6 filter tests. The first CI run failed 4 no-JavaScript checks: the filter test did not
  open the folded group before looking inside it, and the search test expected a bare `?q=`
  address, but the filter fields now go with the same form (`max` at its top, empty `spice`, both
  read as no filter). Both tests fixed.
- **CI:** [CI 307](https://github.com/assemabdelmalak/demo/actions/runs/48993557388), [Docker 261](https://github.com/assemabdelmalak/demo/actions/runs/48993557438), [Lighthouse 88](https://github.com/assemabdelmalak/demo/actions/runs/48992030824) on `e3df66e` (Lighthouse on `eaee975`; the fix touched browser tests only).

### 2026-12-12 — P3-T05.a search in Arabic, English and Arabizi · branch `claude/p3-t05a-search`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-054's P3-T05.a section
  written; UX_SPEC §6.2 updated. A search button at the end of the tab row opens a field;
  "fatoush", "فتوش", "fattouch" and "salata" all find Fattoush, with the matching words marked.
- **Built:** the normaliser, Arabizi hints, dish synonyms and scoring in `@radd/shared/search`
  (`eac3fea`); a search icon in `@radd/ui` (`9ba10c3`); the dish row split into a server wrapper
  and `DishRowView` (`c7a2417`); the search field, results, "nothing found" with Clear and Back
  to the menu, and `?q=` without JavaScript (`efc51ec`); browser tests `diner.search.spec.ts`
  (`761e6db`); docs (`12afd2a`); visual references remade from CI (`e1aec2f`).
- **Deviations:** works without JavaScript through `?q=`; results are best match first, not
  grouped by category; dishes in a closed category show as "Not available now"; no search
  counting until P3-T07; preview results do not fold option allergens. All in ADR-054.
- **Tests:** unit 1848 (+133: shared 1034, was 906, with 128 search cases; diner 125, was 120);
  integration api 281, db 96, worker 28, storage 8, config 2 of 4 (the usual pair). Playwright
  in CI only: 148 passed (+4 search, +4 visual pictures saved again).
- **CI:** [CI 301](https://github.com/assemabdelmalak/demo/actions/runs/48987696232), [Docker 256](https://github.com/assemabdelmalak/demo/actions/runs/48987696140), [Lighthouse 86](https://github.com/assemabdelmalak/demo/actions/runs/48987696151) on `12afd2a`; the pictures commit re-ran CI.

### 2026-12-12 — P3-T09 live availability on the diner · branch `claude/p3-t09-live-availability`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work (head `20d36ef`). ADR-053 written.
  An open menu or dish sheet greys out a sold-out dish within 2 s and follows the rate and a new
  published version.
- **Built:** the handshake schema and refusal codes in `@radd/shared` (`3151645`); the API's
  `/diner` public socket gateway with the Redis adapter, its handshake (Origin, device cookie,
  shape, 30 per device per minute, live restaurant) and clean shutdown (`1270de6`, fix
  `20d36ef`); its integration tests (`2481f70`); typed public events and the real envelope in
  `@radd/api-client` (`d81c1c1`); the diner's server forwards only the device cookie
  (`a757ed0`); `LiveMenu` refreshes the page on events, after reconnecting, after being hidden,
  and every 15 s while disconnected (`5725f8a`); browser test (`3538aeb`); docs (`e39eebc`).
- **Deviations:** the handshake uses the HttpOnly device cookie instead of a `deviceToken`; the
  page re-renders on the server instead of patching itself; no connection-state recovery; the
  `/diner` namespace checks `Origin` now. API §7, ARCHITECTURE §8 and the plans updated.
- **Tests:** unit 1715 (+18: api 137, was 129; diner 120, was 110); integration api 281 (+7), db
  96, worker 28, storage 8, config 2 of 4 (the usual pair). Playwright in CI only: 140 passed.
  The first CI run failed on 4 unhandled Valkey rejections at shutdown (found and fixed, above).
- **CI:** [CI 298](https://github.com/assemabdelmalak/demo/actions/runs/48984557149), [Docker 253](https://github.com/assemabdelmalak/demo/actions/runs/48984557292) on `20d36ef`; [Lighthouse 85](https://github.com/assemabdelmalak/demo/actions/runs/48982526329) on `e39eebc` (the fix touched the API only).

### 2026-12-12 — P3-T04.b allergen section, bottom button, sold-out rule · branch `claude/p3-t04b-dish-states`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-052's P3-T04.b section
  written. The dish sheet is finished for Phase 3.
- **Built:** `unfillableRequiredGroups` and `requiredChoiceSoldOut` (`da5bdfb`); `dishCta` and its
  exhaustive test (`a5a8da3`); `menuAvailability(answer, snapshot)` marks a dish whose required
  choice has run out as "Not available today" on the menu and in the sheet (`c634a88`); sheets
  slide in over 220 ms (`3272cd4`); the AS §4 allergen section (stamp, groups in order, notes,
  the single never-confirmed line, the kitchen footer) and each option's "Adds: …" or "not
  confirmed" line, read with the option (`3430b81`); browser tests (`6640dc3`).
- **Deviations:** visible words instead of a tooltip for option impact; the sold-out rule is the
  general "fewer left than the minimum"; the Preview folds the allergens; sheets close at once.
- **Tests:** unit 1697 (+14: shared 906, was 901; diner 110, was 101); integration api 274, db
  96, worker 28, storage 8, config 2 of 4 (the usual pair). Playwright in CI only: 136 passed.
- **CI:** [CI 292](https://github.com/assemabdelmalak/demo/actions/runs/48979154563), [Docker 247](https://github.com/assemabdelmalak/demo/actions/runs/48979154588), [Lighthouse 82](https://github.com/assemabdelmalak/demo/actions/runs/48979154649) on `6640dc3`.

### 2026-12-12 — P3-T04.a the dish sheet and its options · branch `claude/p3-t04a-dish-sheet`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-052's P3-T04.a section
  written. A tap on a dish opens it in a sheet over the menu; a link, a reload or no JavaScript
  opens the dish page.
- **Built:** option rules `validateOptionSelection`, `defaultSelection`, `toggleOption`,
  `selectionPrice`, `optionGroupRule` in `packages/shared/src/menu/selection.ts` and `sumMinor`
  in `money` (`e6105ac`); the `@sheet` slot with the intercepted dish route, `DishSheet`,
  `DishDetails` and `DishChoices` shared by the sheet and the page (photo 4:3, both names, key
  ingredients with "can remove", sizes, option groups with their rule and price changes, "None"
  for an optional single choice, sold-out options greyed out, the sticky "Price with your
  choices"), dish links without prefetch, `@radd/shared` subpath exports `./money` and
  `./menu/selection` (`35826de`); browser tests (`dc9b2b7`, `4267467`). The owner kept "Powered
  by Radd" in the footer (2026-12-12).
- **Deviations:** the sheet opens without UX §5's 220 ms slide (P3-T04.b checks it). With no
  JavaScript the price line does not follow a pick. Checkboxes past a group's maximum are
  disabled until one is unticked (UX §6.3 does not say).
- **Tests:** unit 1683 (+37: shared 901, was 871; diner 101, was 94); integration api 274, db
  96, worker 28, storage 8, config 2 of 4 (the usual pair). Playwright in CI only: 130 passed
  (new `diner.dish.spec.ts` in both projects; `diner.menu.spec.ts` now expects the sheet).
- **CI:** [CI 289](https://github.com/assemabdelmalak/demo/actions/runs/48976552241), [Docker 244](https://github.com/assemabdelmalak/demo/actions/runs/48976552247), [Lighthouse 80](https://github.com/assemabdelmalak/demo/actions/runs/48975292715) on `4267467` (Lighthouse on `dc9b2b7`, the last code change).
- **Fixed after the first CI run:** the new spec lacked the `@smoke` tag, so CI's smoke suite
  skipped it (`4267467`).

### 2026-12-12 — P3-T02.c dish rows, unavailable state, footer, Preview · branch `claude/p3-t02c-menu-rows`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-050's P3-T02.c section
  written. Phase 3's menu page is complete apart from the dish sheet (P3-T04).
- **Built:** dish rows with tag icons (new in `@radd/ui`), the 84 px photo and the price block;
  "Not available today" and "Not available now" from the whole live availability answer; a
  category closed by its schedule shows its hours; one category at a time opens the first open
  category; the footer with the allergen notice, the rate line, the allergen-notice and privacy
  pages (new, drafts) and "Powered by Radd"; the Preview on the same `MenuView`; the
  restaurant's default language through the proxy's `x-radd-path` (`9b4961c`). A browser test
  with a cover and dish photos uploaded through the API, CLS and axe (`d855d9c`); CI prints
  missing visual references so they can be saved from the log (`ff446c8`); the references
  (`86dc0f6`).
- **Deviations:** an unavailable dish's name, description and price turn muted instead of fading
  to 50 % (contrast); only its photo and icons fade. "Powered by Radd" is in, against plan
  default 5 (owner's call, §11). Visual references are saved from the job log, not an artifact
  (artifacts cannot be downloaded here).
- **Tests:** unit 1646 (+15: diner 94, was 79); integration api 274, db 96, worker 28, storage 8,
  config 2 of 4 (the usual pair). Playwright in CI only: 124 passed (the new rows spec in both
  projects).
- **CI:** [CI 285](https://github.com/assemabdelmalak/demo/actions/runs/48927616438), [Docker 240](https://github.com/assemabdelmalak/demo/actions/runs/48927616449), [Lighthouse 78](https://github.com/assemabdelmalak/demo/actions/runs/48926360526) on `86dc0f6` (Lighthouse on `e10460a`, the last code change).
- **Fixed after the first CI run:** axe failed the sold-out dish's faded price, so it is muted at
  full opacity (`e10460a`).

### 2026-12-12 — P3-T02.b the menu page: header, tabs, both layouts · branch `claude/p3-t02b-menu-page`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-050's P3-T02.b section
  written. The plan allowed splitting this task; it was split: the dish rows, the unavailable
  state, the footer, the Preview, the default language and the visual snapshots are P3-T02.c.
- **Built:** CDN images with their thumbhash, thumbhash 0.1.1 in the diner (`cb17063`); the
  layout rules and the sticky tabs with scroll-spy and `?c=` (`88d50e9`); the page with the
  restaurant's theme, the header (cover, logo, name, status, language switch limited to the
  menu's languages) and both layouts, the table and restaurant pages passing their path and
  `?c=` (`3930df2`); a browser test for theme, tabs and layouts in en and ar, and `dinerText`
  shared from `e2e/diner-helpers.ts` (`43f2e34`).
- **Deviations:** scroll-spy measures section positions once per frame instead of an
  IntersectionObserver, because a band missed the top of the page and a short last category
  (ADR-050). An unknown `?c=` opens the first category with a 200, not an error.
- **Tests:** unit 1631 (+22: diner 79, was 57); integration api 274, db 96, worker 28, storage 8,
  config 2 of 4 (the usual pair). Playwright in CI only: 116 (the new layout spec in both
  projects); 115 passed and 1 passed on its retry after a 429 from the API's rate limit (§10).
- **CI:** [CI 280](https://github.com/assemabdelmalak/demo/actions/runs/48921814087), [Docker 235](https://github.com/assemabdelmalak/demo/actions/runs/48921814089), [Lighthouse 75](https://github.com/assemabdelmalak/demo/actions/runs/48921814110) on `8a30784`.
- **Fixed after the first CI runs:** axe flagged a dish link half under the sticky tabs after a
  jump, so the axe check runs at the top of the page (`285fe3e`); the page now has
  `scroll-padding-top: 4rem`, so anything jumped or tabbed to stops below the tabs (WCAG 2.4.11)
  (`1794a1c`); with that padding `scrollIntoView` on the active tab also scrolled the page, so the
  tab row is scrolled by hand (`1227382`); the layout tests open fewer pages and the category
  tabs do not prefetch (`8a30784`).

### 2026-12-12 — P3-T02.a the owner's layout setting · branch `claude/p3-t02a-menu-layout`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-050 written for the setting
  (P3-T02.b adds the diner page); DATA_MODEL, API.md and SEED_DATA updated.
- **Built:** migration `0014`, `restaurants.menu_layout` (`list` default, checked to `list` or
  `category`) (`e466cd0`); the shared setting, the snapshot field (written only when `category`,
  so one-list menus keep their hash and old snapshots read as `list` through
  `snapshotMenuLayout`) and the publish diff's `layout` change (`11ecf42`); the `PATCH` field,
  audited like the other settings, and `pnpm openapi` (`58676bb`); Beit Tayta stays `list`, the
  second seed run writes nothing (`be534d1`); a Layout section in Settings with a small drawing
  of each choice, en and ar, and the change named in the publish dialog (`6b09ccf`); the Settings
  browser test chooses the layout and reloads (`0bd5ed5`).
- **Deviations:** none from the plan. The snapshot carries the field only when it is not the
  default, so publishing does not see a change for every existing restaurant.
- **Tests:** unit 1609 (+9: shared 871, console 299); integration api 274 (+2: the setting saved
  and audited; published, named in the diff, read as `list` from an old snapshot, switching back
  gives the old hash), db 96, worker 28, storage 8, config 2 of 4 (the usual pair). Playwright
  in CI only.
- **CI:** [CI 272](https://github.com/assemabdelmalak/demo/actions/runs/48912901066), [Docker 227](https://github.com/assemabdelmalak/demo/actions/runs/48912901265), [Lighthouse 71](https://github.com/assemabdelmalak/demo/actions/runs/48912901081) (106 browser tests passed).

### 2026-12-12 — P3-T03 money formatting · branch `claude/p3-t03-money-formatting`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-051 written; UX §6.2's rate
  sentence and API.md's preview answer corrected.
- **Built:** `roundStep`, `toSecondary`, `lbpToUsd`, `secondaryAmount`, `formatPrice` and
  `formatLbpRate` in `packages/shared/src/money/` with property tests (`ae47eb4`); the preview
  answer carries `lbpRate`, stored when the link is made, `pnpm openapi` (`555c8a7`); `Price`
  takes a null second amount (`1ce5759`); the menu, table, dish and preview pages show the second
  currency at the live rate and the rate line, in English and Arabic, with Playwright checks
  including a new rate reaching the page at once (`01c6c41`).
- **Deviations:** the rate line says "set by the restaurant" without "today" (the answer does not
  say when the rate was set); pound-priced menus use `lbpToUsd` (the plan named only dollars);
  the line sits under the allergen notice until P3-T02.b builds the footer.
- **Tests:** unit 1600 (+55: shared 864, was 814; diner 57, was 52); `exchange.ts` 100 % lines
  and branches; integration api 272 (the preview test now checks `lbpRate`), db 96, worker 28,
  storage 8, config 2 of 4 (the usual pair). Playwright in CI only.
- **CI:** [CI 268](https://github.com/assemabdelmalak/demo/actions/runs/48909420686), [Docker 223](https://github.com/assemabdelmalak/demo/actions/runs/48909420691), [Lighthouse 69](https://github.com/assemabdelmalak/demo/actions/runs/48909420690) (106 browser tests passed, the new pound and rate checks included).

### 2026-12-12 — P3-T01.b diner routes · branch `claude/p3-t01b-diner-pages`
- **Result:** `phase/03-diner-menu` fast-forwarded to this work. ADR-049's P3-T01.b section
  written; ARCHITECTURE §6.5 says what the revalidate call sends and does.
- **Built:** `menuRevalidateBodySchema` in `@radd/shared`, used by the API's revalidator
  (`895a605`); the menu loader (table and link lookups `no-store`, the version under
  `menu:{rid}`, one `410` follow), `POST /api/revalidate` (secret checked in constant time first)
  (`de5a3cb`); `/t/{code}`, `/r/{slug}`, `/r/{slug}/d/{dish}`, `/offline`, the inactive-code,
  unavailable, dish-gone and retry states in English and Arabic, `no-referrer` and `noindex` on
  `/t/*`, the allergen strings moved to their own namespace (`26831f5`); Playwright
  `e2e/diner.menu.spec.ts` (`feb57ea`).
- **Deviations:** the lookups are not kept by Next (a Next copy could not be cleared by publish);
  `{ tags }` body; `revalidateTag(tag, { expire: 0 })`. The restaurant's default language is not
  applied yet (P3-T02.b).
- **Tests:** unit 1545 (+35: diner 52, was 17); integration api 272, db 96, worker 28, storage 8,
  config 2 of 4 (the usual PostgreSQL-17 pair). Playwright in CI only: the new spec runs in mobile
  English and Arabic; its first run caught the test reading the publish answer wrongly (`ed39389`),
  then all passed.
- **CI:** [CI 265](https://github.com/assemabdelmalak/demo/actions/runs/48905907379), [Docker 219](https://github.com/assemabdelmalak/demo/actions/runs/48905907421), [Lighthouse 68](https://github.com/assemabdelmalak/demo/actions/runs/48904361458).

### 2026-12-12 — P3-T01.a public resolve routes and the device cookie · branch `claude/p3-t01a-public-resolve`
- **Result:** `phase/03-diner-menu` created from `origin/master` (`30fc833`, the merged plan) and
  fast-forwarded to this work. ADR-049 written.
- **Built:** shared `openStatusAt` and the public DTOs, `menuPointerSchema` and the pointer's
  15 s TTL (`50f519f`); migration `0013` with `public_table_by_qr_token` and the resolve queries
  (`55bda3e`); `GET /v1/public/restaurants/{slug}`, `GET /v1/public/tables/{qrToken}`,
  `POST /v1/public/devices`, the `rm_dev` cookie and per-device limits on `/v1/public/*`, OpenAPI
  regenerated (`1871d37`); the diner's `serverApiClient` sends its own `Origin` and the
  `CLIENT_IP_HEADER` value, which the diner now reads (`6a893ff`).
- **Dependency check** (for later tasks, nothing installed): Serwist 9.6.0, Socket.IO 4.8.4 with
  the Redis adapter 8.3.0 (fits the API image), thumbhash 0.1.1; details in ADR-049.
- **Deviations:** `isOpenNow` became `openStatusAt`; `menu_layout` moves to migration `0014`
  (plan updated); the plan header now says approved.
- **Tests:** unit 1510 (+18: shared 9, api 4, diner 2, config 3); integration api 272 (+13
  `public-resolve.int.test.ts`), db 96 (+1), worker 28, storage 8, config 2 of 4 (the usual
  PostgreSQL-17 pair); authz matrix +3 rows, pinned public routes +3. Playwright not rerun (no
  screen changed).
- **CI:** [CI 259](https://github.com/assemabdelmalak/demo/actions/runs/48898101010), [Docker 214](https://github.com/assemabdelmalak/demo/actions/runs/48898100952), [Lighthouse 66](https://github.com/assemabdelmalak/demo/actions/runs/48898100994).

### 2026-12-11 — Phase 3 plan · branch `claude/p3-plan`
- **Result:** `docs/plans/phase-03-plan.md` written in plan mode and put in a pull request to
  `master` for the owner; not merged, nothing built. Phase 2 (PR #3) and the owner's layout
  addition (PR #4) had been merged into `master` on 2026-12-12.
- **The plan:** 16 sessions (17 if the menu page splits): P3-T01.a/.b, P3-T03 (moved before
  T02), P3-T02.a/.b, P3-T04.a/.b, P3-T09 (new: live availability on the diner), P3-T05.a/.b,
  P3-T06, P3-T07.a/.b, P3-T08, security review, docs pass and PR. Eight design decisions,
  ADR-049 to ADR-056 (written into `docs/DECISIONS.md` by the tasks that build them).
- **Open questions for the owner:** the 2-second 86 (default: a small public part of the live
  connection now), buttons of later phases left out, a dish whose required choice is sold out
  shown as unavailable, the new dependencies, the product name and address (not needed yet), a
  draft privacy page.
- **Not done:** an independent review of the draft and network checks (P3-T01.a checks the
  dependencies first). Docs only: no code, tests or migrations changed.

### 2026-12-11 — Phase 2 docs pass, acceptance audit, PR #3 · branch `claude/p2-docs-pass-pr`
- **Result:** [PR #3](https://github.com/assemabdelmalak/demo/pull/3) from
  `phase/02-restaurant-menu` to `master` is open for the owner; not merged.
- **Acceptance audit** (`docs/ACCEPTANCE_P2.md`, `4de9fd0`): 70 plan lines checked against the
  code: 60 met, 7 met differently with a recorded decision (HEIC, stations section, options saved
  with their group, stricter allergen invalidation, publish in the request, preview token, old
  version 410), 3 later (machine-translation badge → P6-T04, the diner's 2-second check → P3/P4,
  the 40 cm scan → owner).
- **Docs** (`cae36e1`): API.md (Phase 2 error codes, rate-limit rows), ARCHITECTURE (console as
  built, `/switch` relay, packages), DATA_MODEL (helper functions of migrations 0007 and 0012,
  410 for old versions), ALLERGEN_SAFETY §3 as built, IMPLEMENTATION_PLAN as-built notes,
  UX_SPEC §7 as built, ADR-038 status, OWNER_CHECKLIST §1 and the §8 Phase 2 script.
- **Demo screens** (`f3bf978`): `e2e/console.demo.spec.ts` takes six console pictures in English
  and Arabic on every pull request; CI keeps them as the `demo-screens` file. They could not be
  copied into `docs/demo/phase-02/` from here (the download host is not reachable from the
  container); a later session with access can add them.
- **Merge of `master`** (`053270c`): `master`'s "out of date" note removed as §4 asked.
- **CodeQL** (first scan of Phase 2 code) raised one high alert: the `/\/+$/` regex in
  `tableUrl` (`js/polynomial-redos`). Fixed with a linear loop and a test of 50 000 slashes
  (`d9018db`). The same regex on configuration values elsewhere was not flagged.
- **Tests:** unit 1492 (+1, shared); integration api 259, db 95, worker 28, storage 8, config 2
  of 4 (the usual PostgreSQL 17 pair); Playwright in CI only (84 smoke + 2 demo-screens).
- **CI:** [CI 236](https://github.com/assemabdelmalak/demo/actions/runs/48687817950) on the PR
  (all jobs green, CodeQL red before the fix); after the fix [CI 239](https://github.com/assemabdelmalak/demo/actions/runs/48689679236), [Docker 195](https://github.com/assemabdelmalak/demo/actions/runs/48689679174) and [CodeQL 44](https://github.com/assemabdelmalak/demo/actions/runs/48689679265) green, no alerts. The phase branch was
  fast-forwarded to the commit that records these links.

### 2026-12-11 — Security review of Phase 2 · branch `claude/p2-security-review`
- **Result:** no High finding; nothing let one restaurant or organisation see or change
  another's data. Two Medium and three Low findings, all fixed with tests that failed before;
  five Low items listed for later (§10). Report: `docs/SECURITY_REVIEW_P2.md`.
- **Fixed:** M1, every tablet nobody is signed in to shared the console's 300-a-minute bucket
  behind the relay, so one busy caller froze every tablet's switch screen: a registered device
  cookie now makes the tablet its own rate-limit actor (`c81fcc6`), and the console no longer
  calls `/v1/me` without a session cookie (`28486c4`). M2, a switch without the device cookie ran
  argon2id and spent the tablet's 30 tries a minute, so anyone knowing a device ID could block its
  PIN pad: it is now refused before hashing or counting (`c81fcc6`). L1, the relay read a chunked
  body whole before its 4 KB check (`530d374`, `a5de980`). L2, the revalidation call would carry
  its secret through a redirect (`ec37aaa`). L3, matrix rows for the P2-T05/T06 routes and
  `health/ready`, and the matrix now fails when a route has no row (`9874559`, clears §9).
- **Docs:** `c6771d4` (the report; ADR-026 amendment and API.md on the per-device limit).
- **Tests:** unit 1491 (+7: console 5, api 2); integration api 259 (+2), db 95, worker 28,
  storage 8, config 2 of 4 (the usual PostgreSQL 17 pair); Playwright in CI only.
- **CI:** [CI 231](https://github.com/assemabdelmalak/demo/actions/runs/48682835916), [Docker 187](https://github.com/assemabdelmalak/demo/actions/runs/48682835907). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-11 — P2-T11.c the tablet opens the staff view after the PIN · branch `claude/p2-t11c-tablet-staff-view`
- **What now works:** after the right PIN a shared tablet opens the staff (or kitchen) view as
  the person who switched in, and "Switch person" in the account menu goes back to the PIN screen.
  The Phase 1 rule holds: a copied sign-in cookie without the tablet's own cookie is still
  refused (the integration test is unchanged), and the API still checks every call's `Origin`.
- **How (owner's option 1, ADR-026 amendment):** the tablet's three device calls (register, who
  may switch, switch) go to the console's own address, which passes them to the API and hands the
  answer back with its cookies, so the browser keeps the tablet's cookie on the console's host.
  The console's server now forwards that cookie with the session cookie when it renders pages.
  The relay passes on only a short list of headers (the browser's own `Origin` among them), takes
  UUIDs only and bodies up to 4 KB. The cookie is on `Path=/` (it was `/v1` over plain HTTP), and
  whether it is Secure follows the console's address. The console reads `CLIENT_IP_HEADER` too.
- **Built:** `d8dddad` (API cookie path and spec), `453fa03` (console env, client export),
  `739bdb7` (relay, routes, switch page and register button use it, cookie forwarding),
  `f1bdf35` (browser journey restored: staff view, account menu, "Switch person", back to
  `/switch`, the cookie on the console's host), `49e1622` (ADR-026 amendment, API, DEPLOYMENT,
  IMPLEMENTATION_PLAN). No migration, no new dependency, no API route change.
- **Tests:** unit 1484 (+12: console relay 11, cookie forwarding 1); integration api 257, db 95,
  worker 28, storage 8, config 2 of 4 (the usual PostgreSQL 17 pair); Playwright in CI only (the
  browser could not be downloaded here), plus a hand check with `curl` against the built apps
  (§10).
- **CI:** [CI 224](https://github.com/assemabdelmalak/demo/actions/runs/48678438673), [Docker 180](https://github.com/assemabdelmalak/demo/actions/runs/48678438116). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T11.b team screens and the PIN switch · branch `claude/p2-team-screens`
- **What now works:** the Team page in the console. Owners and managers see everyone on the
  team (initials, name, email, role, the name on staff screens and whether a PIN is set or
  turned off), invite someone by email with a role, send an invitation again or withdraw it,
  change a member's role or staff-screen name, remove a member (after a warning that it signs
  them out), and set, change or remove a staff or kitchen member's PIN (a PIN that is easy to
  guess is explained at the field). Each row shows only what the person looking may do: managers
  never see actions on owners, managers or themselves. A browser can be registered as a shared
  tablet, listed and removed. The new `/switch` page on a tablet shows who has a PIN, then a PIN
  pad; the right PIN switches that person in (the API accepts it), a wrong one, a lock, a
  removed tablet and "too many tries" each get their own message. Staff switched in on a tablet
  have "Switch person" in the account menu. **Not yet:** after the switch the tablet lands on the
  sign-in page instead of the staff view (the console's server never sees the tablet's cookie);
  P2-T11.c fixes it (§3, §10, owner's choice in §11). English and Arabic, 360 px phones, keyboard.
- **Built:** the team rules, forms and remembered tablet with 20 unit tests (`eacf645`), the Team
  page (`81af3d1`), the switch page and the menu item (`f704658`), the texts in both languages and
  the browser journey (`2c88af9`, fixed in `2474877`). ADR-044 screens section written.
- **Choices:** invitations waiting are read in the browser from Better Auth; "Send again" re-invites;
  the tablet keeps its device ID (not a secret) in `localStorage` because its cookie is HttpOnly
  on the API host; the switch makes a full page load so the server renders the new person's view
  (ADR-044, screens section). No API change, no migration, no new dependency.
- **Tests:** unit 1472 (+20 console); integration unchanged (api 257, db 95, worker 28, storage 8,
  config 2 of 4); Playwright 84 in CI (+2: invite, PIN and tablet switch on the phone in
  English and Arabic, ending at the successful switch). The browser could not be downloaded
  here, so the journey ran only in CI. Its first run failed on the test itself (role names under
  the wrong key, `2474877`); its second showed the role list's keyboard step was unreliable and
  the staff-view gap above (`085f94f` ends the journey at the switch).
- **CI:** [CI 220](https://github.com/assemabdelmalak/demo/actions/runs/48674175959), [Docker 176](https://github.com/assemabdelmalak/demo/actions/runs/48674175977). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T11.a team API · branch `claude/p2-t11-team`
- **Split:** P2-T11 was split as §3 allowed: the API here (P2-T11.a), the screens and the
  `/switch` page next (P2-T11.b).
- **What now works (API only):** owners and managers can change a member's role and the name
  shown on staff screens, remove a member (they are signed out of this organisation at once, on
  every device, PIN sessions included), and withdraw a pending invitation so its link stops
  working. Managers manage staff and kitchen only; owners also managers; nobody changes an owner
  or themselves. A shared tablet can list the staff and kitchen members who have a PIN, only with
  its own device cookie. The members list now says who has a PIN and whose PIN is disabled.
- **Built:** schemas (`4913b6b`), team queries on Better Auth's tables (`d953065`), the routes,
  services and tests (`b667b64`), the regenerated client (`bee0a76`). ADR-044 written (API part).
- **Choices:** our own routes write the member and invitation rows directly in the request
  transaction with an audit entry (Better Auth's own routes stay disabled); a role change ends
  the member's PIN sessions and a member made manager loses their PIN; withdrawing an invitation
  that is unknown or no longer pending answers 404. No migration, no new dependency.
- **Tests:** unit 1452 (+4 shared); integration api 257 (+9 in `team.int.test.ts`: role rules and
  owner protection, names and unchanged saves, PIN sessions ended on a role change, removal and
  sessions ended, sessions in another organisation kept, invitation withdrawn and its link
  refused, manager invitations owner-only, the device members route with and without the right
  cookie and after revocation, PIN state in the list); the authorisation matrix has four new rows
  and the public-route list one new entry; db 95, worker 28, storage 8, config 2 of 4. Playwright
  82 in CI (unchanged; no screen changed). One of them, the allergens journey on the phone
  (`e2e/console.allergens.spec.ts:75`), failed once and passed on its retry; nothing it touches
  changed here, so it is recorded as flaky in §10.
- **CI:** [CI 213](https://github.com/assemabdelmalak/demo/actions/runs/48661886148), [Docker 169](https://github.com/assemabdelmalak/demo/actions/runs/48661886433). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T10.b tables screens and print dialog · branch `claude/p2-t10b-tables-screens`
- **What now works:** the Tables page in the console. Owners and managers see their areas, each
  with its tables as cards (label, seats, QR code, switched off, diners seated); they add, rename
  and delete areas, add and edit tables in a side sheet (label, seats, area, takes diners), give a
  table a new QR code after the warning "Old printed codes will stop working", download one
  table's code as an SVG, and print: a dialog to choose one tent per A6 page or four per A4 page,
  pick tables by area, see a preview of the first page and download the PDF. Arabic and English,
  360 px phones, keyboard and screen reader checked by the browser tests.
- **Built:** the tent's fixed words shared by the API and the console (`ac4b0e1`); the floor,
  form and print rules with 16 unit tests (`b15c725`); the screens, the wording in both languages
  and the E2E "create a table and download the PDF" (`1fb9329`); the gitleaks allowlist (`3c10711`).
- **Choices:** the cards and the preview draw QR codes in the browser instead of asking the API
  for each SVG; the print request always names its tables; an area or table someone else deleted
  meanwhile closes the dialog with a message and reloads (ADR-043, P2-T10.b section). No API change.
- **Tests:** unit 1448 (+16 console); integration unchanged (api 248, db 95, worker 28, storage 8,
  config 2 of 4); Playwright 82 in CI (+3: the tables journey on phone in English and Arabic, and
  on tablet).
- **CI:** [CI 210](https://github.com/assemabdelmalak/demo/actions/runs/48657278045), [Docker 166](https://github.com/assemabdelmalak/demo/actions/runs/48657277875). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T10.a tables, areas, QR SVG and PDF · branch `claude/p2-t10a-tables-qr`
- **What now works:** owners and managers can add areas and tables (label, seats, area,
  active), rename, move and delete them, and give a table a new code, which retires the old
  one at once. A table with an open session cannot be deleted or switched off. Each table has a
  QR code as an SVG picture, and the whole floor (or chosen tables) prints as a PDF of table
  tents: one A6 tent per page, or four on an A4 page with cut lines, in Arabic and English, with
  the restaurant's logo once its PNG copy exists. The codes were checked to scan.
- **Built:** shared tokens, schemas and errors (`4a7b233`); the dining repository (`cf772ae`);
  the routes and the SVG (`69fab2e`); `@react-pdf/renderer` and the fonts (`91d3e72`); the PDF
  (`c1a800a`); the `image.logo_png` queue (`77ac407`), the worker's PNG copy (`a6e82f1`) and the
  logo on the tents (`252697c`); the gitleaks allowlist (`9c632d0`); ADR-043.
- **Choices:** the Arabic check of `@react-pdf/renderer` passed (shadda and hamza as HarfBuzz
  shapes them), so `pdf-lib` was not needed; the owner approved the library. The logo's PNG is
  made by its own job, because the PDF is drawn in the API. Routes keep `/restaurants/{rid}` in
  front, and `GET …/tables` lists the floor (ADR-043). No migration.
- **Tests:** unit 1432 (+11 shared, +3 worker); integration api 248 (+12), worker 28 (+2), db 95,
  storage 8, config 2 of 4. No screen changed, so no browser tests ran.
- **CI:** [CI 206](https://github.com/assemabdelmalak/demo/actions/runs/48648229448), [Docker 162](https://github.com/assemabdelmalak/demo/actions/runs/48648229422). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T09 live availability · branch `claude/p2-t09-live-availability`
- **What now works:** staff, managers and owners can mark a dish or an extra (an option such as
  "add halloumi") as sold out and back, alone, in bulk or while editing, and it applies at once
  without publishing. Each switch is recorded in the audit log and announces itself to the
  diner and staff rooms (`menu.availability_changed`). The kitchen role cannot. A public
  address, `GET /v1/public/restaurants/{id}/availability`, tells diners which published dishes
  and extras are sold out, which categories and dishes are outside their hours right now (on
  the restaurant's own clock, past midnight included) and the current dollar rate. It is kept
  in Valkey and rebuilt from the database whenever it is lost or out of date, so a Valkey
  problem never shows a sold-out dish as available. A dish not yet published is never named.
- **Built:** shared schedule check, contract and event (`3aff759`); migration `0012` with the
  public function and the option switch (`cbc64be`); the API (`8bccb8f`); ADR-042.
- **Choices:** a copy stamped with a generation number that every change retires after its
  commit, instead of a set updated in the request (ADR-042); `version` and `closedItemIds`
  added to the answer; the event also goes to the staff room, at most 100 IDs each. No new
  package was installed: the event test listens on the Socket.IO adapter's channel.
- **Tests:** unit 1418 (+11 shared); integration api 236 (+9), db 95 (+1), worker 26,
  storage 8, config 2 of 4. No screen changed, so no browser tests ran.
- **CI:** [CI 200](https://github.com/assemabdelmalak/demo/actions/runs/48639691541), [Docker 156](https://github.com/assemabdelmalak/demo/actions/runs/48639692019). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T08.b publish and preview screens · branch `claude/p2-t08b-publish-preview`
- **What now works:** above the menu editor and the allergen matrix, a bar says whether diners
  see the latest menu ("Version 2 is live. You have changes diners don't see yet."). Publish
  opens a summary: how many dishes and categories, the warning when some dishes' allergens are
  not confirmed (diners see "Not confirmed — ask staff"; publishing still allowed), names missing
  in a menu language, and what changes for diners (dishes added or removed, new prices). With
  nothing new, the button reads "Nothing to publish" and does nothing (the owner's decision); an
  empty menu cannot be published and says why. Preview makes a link that shows the menu as it
  would look if published now, with Copy and Open. "Versions and links" lists every published
  version (the live one marked) and the open preview links, each with Cancel. The diner's
  `/preview/{link}` page shows the draft as a plain list under a "Preview, not published"
  banner, with prices, sizes and allergens the way ALLERGEN_SAFETY §4 words them; a cancelled
  or expired link shows "This preview has ended". The page is never indexed or passed on as a
  referrer. English and Arabic, 360 px.
- **Built:** console publish bar, dialog, preview dialog, versions and links sheet, hooks and
  logic (`90f0c49`); the diner preview page and its headers (`4e16e1b`); the E2E journey on
  the two phone projects and the tablet (`3dd2b38`, then `b11e179` and `93d30dd`: the first CI
  runs showed the toast's text twice, once in its live region, and that Playwright will not
  click an `aria-disabled` button without `force`); ADR-041's T08.b section.
- **Choices:** the bar is refreshed by an openapi-fetch middleware after any menu write instead
  of polling; Publish greyed out is `aria-disabled` so it stays focusable; the preview opens
  from a link in the dialog (no popup blocker). Details in ADR-041.
- **Tests:** unit 1407 (+15 console, +9 diner); integration api 227, db 94, worker 26,
  storage 8, config 2 of 4 (unchanged, no API change); Playwright 79 in CI (+3: publish and
  preview on phone en, phone ar and tablet). The browser download is blocked in this container,
  so Playwright ran in CI only.
- **CI:** [CI 197](https://github.com/assemabdelmalak/demo/actions/runs/48634190661), [Docker 153](https://github.com/assemabdelmalak/demo/actions/runs/48634190639). The phase branch was fast-forwarded to the commit that records these links.

### 2026-12-10 — P2-T08.a publish, versions and preview (API) · branch `ccr-2262e4c9-vhmjgj`
- **What now works:** an owner or manager can publish the menu (`POST …/menu/publish`): the
  API reads the whole draft in one consistent view, builds the snapshot diners will get, stores
  it as the next version, points the restaurant at it and makes the restaurant live (a
  suspended one stays suspended). A menu with no visible dish is refused ("Add a visible dish
  before publishing the menu"). `GET …/menu/draft` says what a publish would contain (counts,
  added and removed dishes, price changes) and whether anything changed since the last one;
  `GET …/menu/versions` lists the versions. `POST …/menu/previews` makes a link to the draft
  that works for an hour. Anyone can read the current version at
  `/v1/public/menus/{restaurant}/versions/{n}` (cached for good, with an ETag); an older one
  answers "gone" with the current number. Seeding now publishes Beit Tayta's menu as v1, so
  the demo restaurant is live; seeding twice still writes nothing.
- **Allergens in the snapshot:** only statuses that pass `allergenConfirmationStands` (the same
  test the console uses) are published; any other dish publishes all 14 as `unknown` with no
  notes, and its option impacts empty. No suggestion, no hidden dish or category and no
  unprocessed image reaches it. A test checks the seeded v1 against SEED_DATA's confirmed dishes.
- **Built:** the snapshot, AI context, diff and counts in `packages/shared/menu` (`b2488d9`); the
  publish query with its REPEATABLE READ transaction, the lock and one retry
  (`65feeb9`); the DTOs, the `menu.published` event and the log masking of preview links
  (`310c803`); the draft summary (`f88e6a9`); the API routes, preview store and diner
  revalidation (`6c83037`); the seed's v1 (`269390d`); ADR-041 written up in DECISIONS, and
  DATA_MODEL, ARCHITECTURE §6.5 and §7, API.md, SEED_DATA and the plan brought in line.
- **Choices (ADR-041):** publish runs in the request, not the worker (a few hundred dishes take
  well under a second, and the owner sees the outcome at once); the snapshot's hash leaves out
  the version and time, so the seed and the console can tell "nothing changed"; old versions
  answer 410 with the current number rather than serving stale prices.
- **Checked by breaking it:** with the retry turned off, the test of two simultaneous publishes
  fails with PostgreSQL's "could not serialize access"; with it on, the second waits for the
  first and then finds nothing left to publish (checked again after the owner's decisions).
- **The owner's decisions after the first report** (`91597e1`, ADR-041): "if there is nothing
  to publish do not allow to publish" → `409 NOTHING_TO_PUBLISH`, nothing written, sent or
  revalidated (the first version of this task published a new version every time); "the
  preview link can always be cancelled" → each restaurant's open links are listed
  (`GET …/menu/previews`, no tokens) and any can be cancelled at once
  (`DELETE …/menu/previews/{id}`), at most 20 open; creating and cancelling are audited.
  Tests after them: integration api 227 (+2: list and cancel with another organisation refused
  and expired links pruned; the 20-link limit), db 94 (the unchanged and undone cases replace
  "skips only when asked"); unit 1383 unchanged.
- **Tests:** unit 1383 (shared 778, console 229, api 123, ui 86, config 64, worker 45, db 37,
  mail 10, diner 6, storage 3, api-client 2); integration api 225, db 94, worker 26, storage 8,
  config 2 of 4 (the two PostgreSQL-17 checks fail locally by design; green in CI); Playwright
  76 (unchanged: the publish and preview screens and their E2E come in T08.b; the seeded
  restaurant now being live broke none of them); seeding twice writes nothing.
- **CI:** [CI 187](https://github.com/assemabdelmalak/demo/actions/runs/48562946737), [Docker 144](https://github.com/assemabdelmalak/demo/actions/runs/48562946637) for the first version; [CI 191](https://github.com/assemabdelmalak/demo/actions/runs/48574935394), [Docker 148](https://github.com/assemabdelmalak/demo/actions/runs/48574935753) after the owner's decisions. The phase branch
  was fast-forwarded to the commit that records these links.
- **Session:** https://claude.ai/code/session_01YNpMivE6hx972ySDb5nknZ

### 2026-12-10 — P2-T07.b the allergen screens · branches `ccr-5f7d81e2-hsvv71`, then `ccr-2262e4c9-vhmjgj`
- **What now works:** the dish drawer has an Allergens tab: the 14 allergens with their icons,
  four choices each (Contains, May contain traces, Not present, Not known) with none shown as
  chosen until the owner picks one, any suggestion as a button to accept, and a note per
  language. Each choice saves at once. Confirm opens a summary with the acknowledgement
  checkbox; it waits until all 14 are chosen and while the drawer holds an unsaved change to
  the description, ingredients or options. After an ingredient change the dish says "Needs
  re-confirmation", in the drawer and in the dish list ("Allergens need re-confirmation"; a
  dish never confirmed still says "need review"); the dish's menu has an "Allergens" action.
  The new Allergens page is the matrix: counts ("24 of 28 confirmed"), filters, a key, and a
  grid of every dish against the 14 with the dish names kept in view, tap or Enter to change a
  cell, the arrow keys to move (mirrored in Arabic), a column set for selected dishes, and a
  Confirm on each row. Both screens work at 360 px in English and Arabic.
- **Two sessions:** the first (session_01YNpMitHsNapTWZWQ95pvCe, the T07.a session continuing)
  built and pushed the code to `ccr-5f7d81e2-hsvv71` (head `a139cdf`, CI and Docker green), then
  hit its usage limit before pushing its last fix and the docs. This session took that branch,
  redid the fix (`934aa68`, now unit-tested) and the docs from its transcript, reran the gates
  and the browser tests, and fast-forwarded the phase branch.
- **Built:** `allergens_last_confirmed_at` (migration 0011, `0526c71`), the 14 allergen and 4
  status icons in `packages/ui` with dark-mode colours (`de085b2`), the drawer tab and the
  confirm dialog (`35626de`), the dish list badge and action (`15ccb0f`), the matrix
  (`05a46f3`), the recipe check before confirming (`9d28091`), the browser test (`a139cdf`),
  the "incomplete" message (`934aa68`), ADR-039's T07.b section, DATA_MODEL and API.md.
- **Choices (ADR-039, T07.b):** statuses save as tapped (owner to review, §11 item 11); a
  never-chosen matrix cell becomes "Contains" first; "Needs re-confirmation" comes from the new
  column, not a guess; bulk set never confirms; filters run in the browser over the whole
  matrix; a confirmation refused as incomplete reloads the dish, which marks the allergens
  still without a status, instead of listing them in the message (the screens never offer
  Confirm then, so it is the API's backstop).
- **Found and fixed on the way:** every status save moves the dish's `content_version`, so the
  first version of the drawer's "someone else changed this dish" check fired on the owner's own
  choices and kept Confirm disabled; the browser test caught it. The drawer now compares the
  recipe itself when Confirm is pressed.
- **Tests:** unit 1355 (shared 751, console 229, api 123, ui 86, config 63, worker 45, db 37, mail 10, diner 6, storage 3, api-client 2); integration api 218, db 85, worker 26, storage 8, config 2 of 4 (the two PostgreSQL-17 checks fail locally by design; green in CI); Playwright 76 (+2:
  `e2e/console.allergens.spec.ts`, en and ar at 360 px, with axe and the sideways-scroll check
  on each screen); seeding twice writes nothing.
- **CI:** [CI 176](https://github.com/assemabdelmalak/demo/actions/runs/48502819321), [Docker 133](https://github.com/assemabdelmalak/demo/actions/runs/48502819288). The phase branch was fast-forwarded to the commit that records these links.
- **After the report:** the owner approved a note at the top of `master`'s copy of this file
  pointing at this branch (`e4b4368`, pushed to `master`); the Phase 2 PR removes it (§4).
- **Sessions:** https://claude.ai/code/session_01YNpMitHsNapTWZWQ95pvCe (code),
  https://claude.ai/code/session_01YNpMivE6hx972ySDb5nknZ (fix, checks, docs)

### 2026-12-10 — P2-T07.a the allergen API · branch `ccr-5f7d81e2-hsvv71`
- **What now works (API only; the screens are P2-T07.b):** an owner or manager can read a
  dish's 14 allergens with the fingerprint of what they see, set any of them (only the ones
  sent change; each records when it was chosen), add a note per language, set one allergen for
  many dishes at once from the matrix, and confirm a dish. Confirming needs all 14 chosen
  (`409 ALLERGENS_INCOMPLETE` names the missing ones) and the fingerprint the screen loaded
  (`409 ALLERGENS_CHANGED` if anything changed since). The matrix lists every dish in menu
  order with filters (needs confirmation, confirmed, has "unknown") and counts. Any change to a
  status or note clears a standing confirmation, and every change is in the audit log with
  before and after. Staff and kitchen can neither read, edit nor confirm.
- **Built:** shared schemas and the confirmation rule (`e88d061`), the repository (`2894bd2`),
  the API and the regenerated client (`f34ae98`), the tests (`782ad44`), ADR-039 and API.md
  (`6ed50ee`).
- **Choices (ADR-039):** a dish can be confirmed while its options are not (each option is
  confirmed on its own; the seed needs it); reading working statuses needs `allergens.edit`;
  every allergen write takes the menu lock; `confirmed` in every answer is the same rule the
  publish step will use. **Deviation:** no per-dish suggest route; the list route takes one ID,
  and it answers at once with a stub that suggests nothing until P6-T05.
- **Found and fixed on the way:** two nullable suggestion fields would have been typed as lists
  in the generated client (caught by the existing OpenAPI shape test).
- **Tests:** unit 1304 (shared 751, +25); integration api 218 (+21:
  `menu-allergens.int.test.ts`; `authz.int.test.ts` gains 7 rows), db 85, worker 26, storage 8;
  seeding twice writes nothing, and the 24 confirmed demo dishes still stand under the new
  rule. Playwright not rerun (no screen changed).
- **CI:** [CI 171](https://github.com/assemabdelmalak/demo/actions/runs/48438287487), [Docker 128](https://github.com/assemabdelmalak/demo/actions/runs/48438287449), [Lighthouse 43](https://github.com/assemabdelmalak/demo/actions/runs/48437670903): CI and Docker on `aa6ea67`
  (the code plus the handoff; CI 170 on `6ed50ee` was cancelled by that push), Lighthouse on
  `6ed50ee`. The phase branch was fast-forwarded to the commit that records these links.
- **Session:** https://claude.ai/code/session_01YNpMitHsNapTWZWQ95pvCe

### 2026-12-09 — P2-T05 + P2-T06 groups of options and ingredients · branch `claude/cool-goodall-wrp3w2`
- **Owner answers first:** the dish list shows one category at a time (layout B, `eeb5029`),
  and French is off for the demo restaurant (`f5b9e59`); both recorded in `0490fa7`, CI green,
  phase branch fast-forwarded.
- **What now works:** the Menu page has an Options section listing each group of options
  ("Add protein · Optional: pick 1 · 2 options · on 2 dishes") and warning when an option's
  allergens are not confirmed. A drawer adds or edits a group: its name, the fewest and most
  choices (with a sentence saying what diners may do), and each option with its extra price,
  "chosen at first", "available" and the allergens it adds. Each option's allergens are
  confirmed on their own, with the acknowledgement "I have checked the recipe, and this is
  right." The dish drawer has two new tabs: **Ingredients** (names per language, main
  ingredient, "diners can ask to leave it out", move up and down) and **Options** (put groups
  on the dish, in order, or take them off). **Allergen safety:** any change that a confirmation
  vouched for (ingredients, groups on the dish, the allergens an option adds, deleting a group)
  clears the dish's confirmation on save, and the drawer warns before saving, naming what
  changed.
- **Built:** shared rules (`811489c`, `842d8c4`), the API and migration `0010` (`572c1cd`),
  the whole-group schema (`fadfe49`), the console (`20e5621`), the browser test (`23e4639`),
  the docs (`5132fbb`).
- **Choices (ADR-038):** extra prices never below 0; options saved with their group, not
  through separate option routes (a deviation from API.md, recorded); confirming an option's
  allergens sends the list the owner saw (`409 ALLERGENS_OUT_OF_DATE` if it changed);
  changing an option's allergens needs `allergens.edit`; up and down buttons instead of
  dragging inside drawers; the drawer's six tabs wrap onto two rows on a phone (PROGRESS
  "Needs owner").
- **Found and fixed on the way:** after confirming an option, keyboard focus fell to the page
  (the button that opened the dialog is replaced): it now lands on the "Allergens confirmed"
  line; disabled move buttons looked enabled (now dimmed); in English the last two drawer tabs
  were hidden off the edge at 360 px with nothing showing they were there.
- **Tests:** unit 1279 (console 196, +15; shared 726, +9); integration api 197 (+10), db 85,
  worker 26, storage 8; Playwright 74 (+6: `e2e/console.options.spec.ts`, en and ar at 360 px
  and 1024 px, axe on each screen).
- **CI:** [CI 165](https://github.com/assemabdelmalak/demo/actions/runs/48429243647), [Docker 122](https://github.com/assemabdelmalak/demo/actions/runs/48429243670), [Lighthouse 41](https://github.com/assemabdelmalak/demo/actions/runs/48429243777) on `5132fbb`; the
  handoff commit after it (with a padding fix on the confirm button) is green too, and the
  phase branch was fast-forwarded to it.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-09 — P2-T04.b the dish list and the dish drawer · branch `claude/cool-goodall-wrp3w2`
- **What now works:** the Menu page lists every dish under its category with its photo, name,
  price and badges (sizes, hidden, set times, "Allergens need review", "No French name"), and an
  Available / Sold out switch. Owners drag dishes into order (or use the keyboard, or Move up and
  Move down), change a name or price in place, select several dishes to hide, show, sell out,
  bring back or move to another category, and delete a dish. "Add dish" and a tap on a dish open
  a drawer with four tabs: Basics (photo, name, description, category, tags such as Free and
  New, diets, spice, calories, preparation time, station), Prices (one price, or sizes such as
  small and large with a default), Visibility (show or hide, set times) and Translations (each
  other language beside the main one). Prices can be typed in Arabic or Western digits. A save
  that is refused opens the tab with the first problem and puts the cursor in that field.
  **Allergen safety:** editing the description of a dish whose allergens are confirmed warns,
  before saving, that its allergens will need confirming again; after the save the dish shows
  "Allergens need review". Closing the drawer, the category sheet or leaving a settings page
  with unsaved edits now asks "Discard your changes?" first.
- **Built:** `PATCH …/items/{id}` takes sizes too, so a dish saves in one request (`d794675`);
  button hover keeps text readable (`5b223a5`); the unsaved-changes guard (`a189984`, race fixed
  in `9f1f653`); the dish form rules and list helpers (`3ef4427`); the dish list, drawer and bulk
  actions (`de7d573`, row tightened in `ed92fd2`); the browser test (`6fe6d08`); ADR-038 T04.b
  section and PROGRESS (`999abb1`).
- **Choices (ADR-038):** dishes in their own section, grouped by category, each group with its
  own "Add dish" (the owner was sent a one-category-at-a-time alternative to compare; PROGRESS
  "Needs owner"); the photo is attached on Save, not on upload; quick edit changes one
  language; bulk IDs go in menu order so moved dishes keep their order; hover darkens instead of
  fading (axe caught 4.3:1 on the hovered Save button in the Arabic run).
- **Found and fixed on the way:** hovering a green button dropped its text below AA contrast;
  an Escape pressed straight after typing could close the drawer without asking (seen once in
  the English test, then 18 of 18 runs passed); at 360 px the price, label and switch stacked
  on three lines.
- **Tests:** unit 1255 (console 181, +32; ui 68, +3; shared 717, +1); integration api 187 (+1),
  db 85, worker 26, storage 8; Playwright 68 (+4: `e2e/console.dishes.spec.ts`, en and ar at
  360 px, axe on the list and the drawer).
- **CI:** [CI 159](https://github.com/assemabdelmalak/demo/actions/runs/48377573066), [Docker 116](https://github.com/assemabdelmalak/demo/actions/runs/48377573072) green on `9f1f653`; [Lighthouse 38](https://github.com/assemabdelmalak/demo/actions/runs/48375768785) green on `999abb1` (the last push that touched
  `packages/ui`). The phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-09 — P2-T04.a money, dish rules and the dishes API · branch `claude/cool-goodall-wrp3w2`
- **What now works (behind the scenes; the screens come in T04.b):** the system can store and
  check dishes. A dish has a name in each language, a description, a price or a list of sizes
  (small, large…), a photo, tags (new, signature, free…), diets, spice level, calories,
  preparation time, a kitchen station and times when it is offered. Prices are whole cents or
  whole pounds, never fractions of them; typed prices in Arabic or Western digits, with «٫» or
  a dot, are read exactly or refused. A dish needs a name in the restaurant's main language and a
  price above 0, unless it is tagged "free", when it must cost exactly 0. Sizes need different
  names and exactly one default. Owners and managers can add, edit, delete, reorder, hide, show,
  mark sold out ("86") and move dishes, one or many at once; staff can mark a dish sold out and
  back. Every price and availability change is recorded with before and after. A new dish
  starts with all 14 allergens "not set, not confirmed". **Allergen safety:** changing a dish's
  description in any language now cancels its allergen confirmation and flags it "needs
  review"; changing its name, price, photo, sizes, order, category or availability does not
  (ALLERGEN_SAFETY §3.5 and §3.6). One shared function decides this for every later screen.
- **Built:** money parsing and formatting with property tests (`1ab123c`); migration `0009`
  (`free` tag, `status_set_at` with two database checks, `allergens_basis_hash`), the allergen
  names in en, ar and fr, the fingerprint, and the seed writing both (`98efe6e`); the dish price
  and size rules and request schemas (`0c268bd`); the dish, size and allergen repositories with
  `reconcileAllergenConfirmation` (`2dd086d`); the API: dish routes, sizes, bulk, the 86 switch,
  the draft's dishes and currency, OpenAPI (`452c6fd`); ADR-038 T04 section, ADR-039, API.md and
  DATA_MODEL (`9f4836d`).
- **Choices (ADR-038, ADR-039):** "free" means every price is exactly 0 (stricter than the plan:
  a Free badge on a charged dish would mislead); dish routes keep `/restaurants/{rid}` in
  front, like the rest of the menu (review); reordering within a category does not count as a
  change to the dish's content; the draft lists dishes as one flat list; the seed's set times and
  fingerprints were pulled forward from T07.a because the new database check needs them.
- **Tests:** unit 1219 (shared 716, +125: money 82 with property tests and ≥ 95 % coverage
  enforced, dish rules, allergen names and canonical form, dish DTOs; db 37, +1: the seed's set
  times and fingerprints); integration api 186 (+10 in `menu-items.int.test.ts`: create and
  replay with 14 unset allergens, 16 refused inputs, audit and `content_version`, description
  clears the confirmation while 9 §3.6 changes keep it, sizes replaced by ID, reorder and
  `ORDER_OUT_OF_DATE`, bulk, soft delete, another organisation's IDs, idempotency keys; plus 8
  authz rows), db 85 (+25: every §3.5 and §3.6 change against the seeded dishes, the new
  checks), worker 26, storage 8; Playwright 64 (no screens changed).
- **CI:** [CI 155](https://github.com/assemabdelmalak/demo/actions/runs/48360449234), [Docker 112](https://github.com/assemabdelmalak/demo/actions/runs/48360449171), [Lighthouse 36](https://github.com/assemabdelmalak/demo/actions/runs/48360449342) green on `9f4836d`. The phase branch was fast-forwarded to this
  branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-09 — P2-T03 categories and kitchen stations · branch `claude/cool-goodall-wrp3w2`
- **Owner answer first:** the logo and cover stay in their own section after Profile (layout A,
  as built). Nothing changed.
- **What now works:** the console has a Menu page. An owner or manager can add a category with
  a name in each of the restaurant's languages, hide it from diners, offer it only at set times
  (days plus from and until, past midnight allowed, up to 14 time slots) and send it to a kitchen
  station. Categories are put in order by dragging a row's handle (mouse, or a finger after a
  short hold), with the keyboard, or with Move up and Move down in each row's menu; the order is
  saved at once and put back if saving fails. Deleting a category that has dishes asks which
  category takes them. Kitchen stations (Grill, Bar…) are added, renamed and deleted in their own
  section below; deleting one says which categories use it. If two people edit at once, a
  reorder of an out-of-date list, a deleted category or a deleted station is caught and
  explained, never silently overwritten. Rows show the dish count, hidden, the times, the
  station, and which languages still lack a name. Everything works in English and Arabic (right
  to left, screen-reader announcements in the page's language) on a 360 px phone.
- **Built:** the schedule schema, menu rules and category and station DTOs in `@radd/shared`
  (`eb810fb`); the category and station repositories, with ordered positions under a lock and
  the move of dishes on delete (`7b3cbf9`); the API `menu` module: `GET …/menu`, categories CRUD,
  `PUT …/categories/order`, kitchen stations CRUD, audit and idempotency, OpenAPI, authz rows
  (`9793b59`); the console menu page with dnd-kit 6.3.1 (`0c0bfd1`); the menu browser test and
  the top-bar locator fix (`6392c8a`, `56fa8d9`); ADR-038, API.md and DATA_MODEL (`869a7e2`).
- **Choices (ADR-038):** an order that is not exactly the live categories is refused with
  `409 ORDER_OUT_OF_DATE` and the console reloads; a category with dishes is refused with
  `409 CATEGORY_NOT_EMPTY` unless `moveItemsTo` is given; a station needs a name in any one
  language (diners never see it) and its delete is a hard delete that clears it from categories
  and dishes; a save that changes nothing is not audited. **Deviation for the owner to review:**
  stations have their own section instead of add, rename and delete inside the category's
  station picker (cramped at 360 px, dialogs inside dialogs, and dishes need the same stations).
- **Tests:** unit 1093 (shared 591, +22: schedule, rules and menu DTOs; console 149, +15: the
  category and station form logic, move helpers, error helpers); integration api 176 (+9 in
  `menu.int.test.ts`: create and replay, audit, default-language name, schedule checks, a no-op
  save, order persists and `ORDER_OUT_OF_DATE`, delete refused and move to another category,
  stations and their delete, another restaurant's station, another organisation's IDs answer
  404, the idempotency key required; plus 9 new rows in the authz matrix), db 60, worker 26,
  storage 8; Playwright 64 (+2: the menu journey in en and ar on a phone: empty states, add a
  station and three categories, set times, reorder by mouse, keyboard and Move up, reload,
  delete, axe on the page, sheet and dialog, no sideways scroll).
- **CI:** [CI 151](https://github.com/assemabdelmalak/demo/actions/runs/48308355201), [Docker 108](https://github.com/assemabdelmalak/demo/actions/runs/48308355225), [Lighthouse 34](https://github.com/assemabdelmalak/demo/actions/runs/48308355043) green on the API commit `9793b59`; [CI 152](https://github.com/assemabdelmalak/demo/actions/runs/48313892265), [Docker 109](https://github.com/assemabdelmalak/demo/actions/runs/48313892193) green on `869a7e2`. The phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-09 — P2-T02.c upload screen, logo and cover, seed photos · branch `claude/cool-goodall-wrp3w2`
- **What now works:** in Settings, a new "Logo and cover" section lets an owner or manager add a
  logo and a cover photo by choosing a file, dragging it in, or (on a phone) taking a photo. The
  console refuses a wrong file at once in plain words (an iPhone HEIC, a file over 10 MB), shows
  a preview and a progress bar, waits while the photo is prepared, then saves it straight away
  and shows the prepared picture; "Remove" takes it off. A failure says why, with "Try again"
  (or "Check again" when preparing takes over 90 seconds). The demo seed now gives hummus and
  knefeh a photo (drawn by code, so no licence question); the other 26 dishes have none.
- **Built:** the API attaches a logo or cover through the restaurant `PATCH` (only a processed
  image of the same organisation; `ASSET_NOT_READY` or `VALIDATION_FAILED` otherwise) and returns
  `logo` and `cover` as picture views (`20b5ca3`); the upload component, picture component and
  settings section, `thumbhash` 0.1.1 in the console (`54dbac5`); the preview is released only
  once replaced (`19715b8`); the uploads E2E and an accessibility check that waits for colour
  fades (`6cff16b`); the seed photo generator and `infra/seed-assets/` (`31fc041`); the seed
  copies them and points the two dishes at them, storage optional (`1096490`); ADR-040 "T02.c",
  API.md and SEED_DATA (docs commit).
- **Choices (ADR-040):** logo and cover save as soon as they are ready (no Save button); they
  live in their own section after Profile rather than inside it; every upload attempt uses new
  idempotency keys; a CSV's type comes from its extension.
- **Tests:** unit 1056 (console 134, +20: browser checks, upload and wait, problem messages,
  picture sizes; db 36, +4 seed photos; worker 45, +2 generator; config 63, +1; shared 569,
  +1); integration api 167 (+2: attach, show and remove; refuse other organisation's, deleted,
  pending, failed and non-image files), db 60 (+3: photos in storage and rows, rerun copies
  nothing, a missing file is copied again; no storage leaves them out); Playwright 62 (+3: HEIC
  refused, logo and cover uploaded and shown after a reload, logo removed, axe and no sideways
  scroll, in en and ar on a phone and on a tablet). Seeding twice locally: 0 rows and 0 files
  the second time.
- **CI:** [CI 145](https://github.com/assemabdelmalak/demo/actions/runs/48296381156), [Docker 103](https://github.com/assemabdelmalak/demo/actions/runs/48296380986) green on `1096490`; CI 146 and 147 green on the docs commit `4ba544b`. The phase branch was fast-forwarded to this branch.
- **Owner answers after the report (2026-12-09):** saving the logo and cover as soon as they
  are uploaded is confirmed. Placement: after side-by-side screenshots, the owner kept them in
  their own section after Profile.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-09 — P2-T02.b image processing in the worker · branch `claude/cool-goodall-wrp3w2`
- **Owner answer first:** a menu link for an Arabic restaurant name is typed by the owner; the
  console does not transliterate (recorded as settled in PROGRESS "Needs owner").
- **What now works (no screen yet; that is P2-T02.c):** once a photo is uploaded, the worker
  checks that the file really is what it claims to be, turns it upright, removes everything
  that is not the picture itself (camera details, phone location), and saves six small copies
  for menus (three widths, each in AVIF and WebP), never wider than the photo, plus a tiny blurred
  preview code (thumbhash). A 12 MP phone photo becomes a 640 px AVIF of about 32 KB in about 1.2
  seconds. PDFs, spreadsheets and CSV files get the same "is it really this type" check and are
  then ready. A file that fails says why (missing, wrong size, wrong type, too large, unreadable,
  or gave up after retries), and a repeated job changes nothing.
- **Built:** failure reasons and variant widths in `@radd/shared` (`0fbec47`); migration `0008`
  `assets.failure_reason` with two checks, `markReady` / `markFailed` for the worker
  (`5b05b10`); `failureReason` in `GET /v1/assets/{id}` and OpenAPI (`7537a82`); the
  `image.process` processor, byte checks, sharp pipeline and thumbhash, the worker's
  `StorageModule`; sharp 0.35.6 and thumbhash 0.1.1 (`497c6ea`); ADR-040 "Processing" and the
  ARCHITECTURE §11, DATA_MODEL §4 and API.md updates (`328e0f0`).
- **Deviations (ADR-040):** data after an image is allowed (Android motion photos), AVIF quality
  55 instead of 60–70 (same look, smaller), and the logo PNG moved to P2-T10, where the tent PDF
  needs it.
- **Tests:** unit 1028 (worker 43, +34 byte checks and image pipeline: upright turn, widths,
  alpha logo, WebP, motion photo, wrong type, cut-off and garbage files, a 20000 × 20000 header;
  shared 568, +3); integration worker 26 (+12 in `image-process.int.test.ts` against a real
  SeaweedFS: a 12 MP photo with location gives six variants with no metadata and a 640 px AVIF
  under 150 KB, a repeat changes nothing, PDF and CSV, six failure reasons, another
  organisation's asset untouched, an outage through every retry, recovery after a short outage),
  db 57 (+4: finish once, record the reason, other organisation, checks), api 165, storage 8;
  Playwright 59 (no screen changed). Worker production install 152 MB raw; worker image
  219 MB (was 197 MB; the limit is 250 MB).
- **CI:** [CI 142](https://github.com/assemabdelmalak/demo/actions/runs/48287651289), [Docker 100](https://github.com/assemabdelmalak/demo/actions/runs/48287651266) green on `328e0f0`. The phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-09 — "Menu link" wording and P2-T02.a uploads API · branch `claude/cool-goodall-wrp3w2`
- **Owner question first:** "Why do I need a web address if the restaurant has none?" The field
  was the end of the menu link Radd Menu hosts, not a website. At the owner's request it is now
  called **"Menu link"** everywhere in the console, with the whole link shown under the field as
  it is typed and a note that no website is needed (`aac562a`, ADR-048 `4b1bb79`; CI 138 and
  Docker 96 green).
- **What now works (API only; the upload screen is P2-T02.c):** an owner or manager asks for an
  upload link for a photo (JPEG, PNG or WebP up to 10 MB), a PDF (20 MB) or a spreadsheet or CSV
  (5 MB); the browser sends the file straight to storage with that link, which accepts only that
  exact file type and size for 10 minutes; the API then checks what arrived, throws away a file
  that does not match, and queues it for processing. HEIC photos are refused with a clear
  message. Staff, kitchen and other organisations cannot see or upload files.
- **Built:** SeaweedFS for agent sessions and Testcontainers (`d2617af`); `packages/storage`
  with the `ObjectStorage` port, S3 and in-memory adapters (`d8f5035`); upload rules, asset DTOs,
  `UPLOAD_REJECTED` and `ASSET_NOT_READY`, the `image.process` payload (`6158da4`);
  `AssetsRepository` (`5602e7f`); `POST /v1/assets/presign`, `POST /v1/assets/{id}/complete`,
  `GET /v1/assets/{id}`, the replaceable `StorageModule`, OpenAPI regenerated (`0a74e36`); ADR-040
  and the API, ARCHITECTURE, DEPLOYMENT (R2 CORS), IMPLEMENTATION_PLAN (HEIC) and CLAUDE §5
  updates (`9f4f63a`).
- **Quick check (plan §P2‑T02):** SeaweedFS 4.48 refuses a presigned PUT that is longer, shorter
  or of another type than signed, and an expired link (403). R2 is not tested yet (§10).
- **Tests:** unit 991 (console 114, +3 menu link; shared 565, +9 upload rules; storage 3 new);
  integration api 165 (+23 in `assets.int.test.ts` against a real SeaweedFS: the full upload,
  completing twice, six refusals, the size limits, seven malformed bodies, replay, missing keys,
  not uploaded, the bucket refusing a wrong upload, size and type mismatches deleted, another
  organisation's file hidden; 3 new rows in the access matrix), storage 8 new, db 53, worker 14;
  Playwright 59 (the menu-link preview checked in both languages). API production install 203 MB
  raw.
- **CI:** [CI 139](https://github.com/assemabdelmalak/demo/actions/runs/48214261622), [Docker 97](https://github.com/assemabdelmalak/demo/actions/runs/48214261612) green on `9f4f63a`. The phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-08 — P2-T01.c "Create your restaurant" and the settings screens · branch `claude/cool-goodall-wrp3w2`
- **What now works:** a new owner creates their first restaurant (name, web address with a
  live "free or taken" check, main language, price currency) and lands on its settings page.
  There, seven sections each save on their own: profile (names, descriptions and addresses in
  each menu language, city, phone, WhatsApp, Instagram, timezone; the web address changes once,
  after a warning), opening hours, menu languages, currency and charges (VAT and service in
  percent, Lebanese pound rounding), the exchange rate with its history, how diners order, and
  the theme with a live preview and contrast warnings. Mistakes show on the field before
  anything is sent. Everything works in English and Arabic on a 360 px phone; numbers use
  Western digits, and Arabic-Indic digits typed in are understood.
- **Built:** the OpenAPI types for nullable text fixed (`c39eecd`); Radix's hidden form inputs no
  longer make Arabic pages scroll sideways (`aa65ef2`); form logic on the shared schemas with
  tests (`c3d1971`); the create form and settings screens, both catalogues,
  `@tanstack/react-query` 5.104.5 (`cfa4e98`); the browser journey (`ec55c5e`); ADR-047
  (`c882624`).
- **Tests:** unit 976 (console 111, +32: numbers and percent to basis points, slugs, every
  section's form mapping and resolver, API error mapping; shared +1: no DTO writes a list of
  types into OpenAPI); integration api 142, db 53, worker 14 (unchanged); Playwright 59 (+2:
  `e2e/console.settings.spec.ts` on new `phone-console` and `phone-console-ar` projects at
  360 px: sign up, create a restaurant with the taken-address check, a refused WhatsApp number
  and percentage, every section saved, axe on the create page, the settings page and the
  contrast warning, no sideways scroll, the address changed once, a reload showing it all).
- **Docs:** ADR-047; HANDOFF §7 (console forms) and §8.
- **CI:** [CI 135](https://github.com/assemabdelmalak/demo/actions/runs/48162032536), [Docker 93](https://github.com/assemabdelmalak/demo/actions/runs/48162032560) green on `c882624`. CI 133 on the previous docs-only commit failed once in the worker integration test (§10). The phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-08 — P2-T01.b Restaurant settings API · branch `claude/cool-goodall-wrp3w2`
- **What now works (API only; the screens are P2-T01.c):** an owner or manager can change every
  restaurant setting: profile (name, description, address, city, phone, WhatsApp, Instagram,
  timezone, opening hours), languages, currency and charges, ordering and theme. Bad values are
  refused with the field named. The web address (slug) can change once; a taken one is refused
  without saying whose it is, and anyone creating a restaurant can check first. The exchange
  rate has its own endpoint that keeps a history and tells diners' screens at once (the first
  realtime event). Every change is in the audit log with before and after. New restaurants
  start with "diners order, staff approve".
- **Built:** shared schemas and rules, `RestaurantTheme` moved to shared, `SLUG_TAKEN` and
  `SLUG_LOCKED`, the event's payload schema (`14d1d27`); migration `0007`
  (`slug_changed_at`, the ordering default, `restaurant_slug_available()` for the API role
  only) and the repository methods (`fade1df`); the four routes, audit, outbox event,
  OpenAPI (`70e3f65`). Create now answers a taken slug with `SLUG_TAKEN` instead of the
  generic `CONFLICT`; the authz test's expected code changed with it (status, detail and the
  no-leak checks unchanged).
- **Tests:** unit 943 (shared +31: every rule, overlapping and past-midnight hours, phone
  formats, the payload); integration api 142 (+9 in `restaurants.int.test.ts`: defaults, each
  validation, audit of only what changed, replay, the slug once and across organisations,
  availability, the rate with history, audit and outbox event, another organisation's
  restaurant untouched; the matrix gains 4 rows), db 53 (+1: the definer function's grants and
  behaviour across organisations, and the exact definer list); Playwright 57 unchanged.
- **Docs:** ADR-037; API.md §4 and events, DATA_MODEL `restaurants`, ARCHITECTURE §9, HANDOFF
  §7 (definer functions, event payloads, migrations through `0007`).
- **CI:** [CI 132](https://github.com/assemabdelmalak/demo/actions/runs/48118791958), [Docker 90](https://github.com/assemabdelmalak/demo/actions/runs/48118791844) green on `e67062e` (the code plus its docs; CI 131 on the code head had every job green but e2e-smoke, which the docs push cancelled through the workflow's `cancel-in-progress`). The phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-06 to 2026-12-07 — P2-T01.a Groundwork for the first screens · branch `claude/cool-goodall-wrp3w2`
- **What now works:** owner and manager pages live under each restaurant's address
  (`/r/{restaurant}/menu`, …). Signing in opens the restaurant used last; an organisation with
  several gets a switcher (same section, other restaurant) at the top of the navigation, on phones
  in the menu sheet; one with none sees "No restaurant yet" until P2-T01.c. Another
  organisation's restaurant is a 404. The header names the restaurant, then the organisation and
  role. Cookie-carrying writes need an allowed `Origin` (security review L3 fixed): the diner
  site can no longer act or read as a signed-in owner, at our routes or Better Auth's.
- **Built:** ADR-045 Origin hook and CORS by path, `TRUSTED_ORIGINS` removed, the console's
  server client sends its own origin (`7bc8d25`); ADR-035 primitives (Dialog, AlertDialog,
  Select, Switch, Checkbox, Textarea, SegmentedControl, Popover, Tooltip, Table, Toaster),
  `lucide-react`, `components.json` deleted (`3ac150f`, `c29f8ed`); ADR-046
  `useIdempotentMutation`, the onboarding form uses it (`f86a180`); ADR-036 routing, switcher,
  last-restaurant cookie in `proxy.ts`, "No restaurant yet" (`42b70ae`).
- **Advisories:** 19 → 5. Next.js 16.4.6, @nestjs/swagger 11.4.8 (js-yaml), Sentry 11.23.0
  (`7a41bd6`); ESLint 10.16.0, typescript-eslint 8.74.0, eslint-plugin-import-x 4.18.1
  (`f28e23f`: its import-order fix moved 110 import lines by `eslint --fix` only; a new rule is
  off for the Nest apps). zod's deprecated `message` option replaced (`29d30a2`). The 5 left
  have no fixed release (§10).
- **Found on the way:** the Origin commit broke the console's session tests (their env mock
  lacked `CONSOLE_PUBLIC_URL`; CI 123 red); fixed in `331e5b7` with only the mock changed.
- **Tests:** unit 912 (api +13 Origin rule, console +29 routing, cookie, helper, restaurant
  loading, ui +19 primitives); integration api 133 (+9: CORS and Origin by path, Better Auth
  refusing the diner origin at both layers, the PIN switch from the console only); Playwright 57
  (the account journey now covers "No restaurant yet", a foreign restaurant's 404 and switching
  between two restaurants; the role tests follow the new links with the same assertions).
- **Docs:** ADR-035, ADR-036, ADR-045, ADR-046 (ADR-020 superseded, ADR-023 in part); API.md
  §1 and §2, DEPLOYMENT, SECURITY, ARCHITECTURE, the review report (L3 fixed), the plan's helper
  wording.
- **CI:** [CI 127](https://github.com/assemabdelmalak/demo/actions/runs/47865237198), [Docker 86](https://github.com/assemabdelmalak/demo/actions/runs/47865237528) on the code head; the phase branch was fast-forwarded to this branch.
- **Session:** https://claude.ai/code/session_01YNpMiryJss34A894QWm6PX

### 2026-12-06 — Phase 2 plan · branch `claude/laughing-gates-2ujoid`
- Created `phase/02-restaurant-menu` from `origin/master` (`a96b00f`) and pushed it. Planned Phase 2
  in plan mode: two read-only explorations of the code, network checks (the shadcn registry and
  GitHub downloads are still blocked; npm and the Docker Hub registry API work), then an
  independent design review that changed the allergen confirmation rule (one basis hash,
  confirm echoes it), the seed's second run (publish owns the restaurant's status), the Origin
  rule (Better Auth and CORS stop trusting the diner origin), the preview (kept in Valkey, no new
  secret), HEIC (refused) and the task order.
- **The owner approved the plan** the same day. It is in `docs/plans/phase-02-plan.md`
  (`c07fbe9`): ADR-035 to ADR-045, 11 tasks split into 18 sessions plus the security review and
  the docs pass, 7 owner decisions answered with defaults (§11). No code changed.
- **Session:** https://claude.ai/code/session_01YNpMivCk6kznniteZctQox

### 2026-12-06 — Phase 1 signed off and merged · branch `ccr-a326ee4c-joutzo`
- The owner approved the Demo checkpoint P1 and asked to merge. This file and PROGRESS were updated
  on `phase/01-data-auth-tenancy` first, then [PR #2](https://github.com/assemabdelmalak/demo/pull/2) was merged into `master` (merge commit, like
  PR #1). Phase 2 starts with its plan on a new branch `phase/02-restaurant-menu` from `master`.
- **Found before merging:** the `audit` job had turned red since 2026-11-26 because new advisories
  were published: `cross-spawn` 7.0.6 (one critical, two high; Windows-only, dev tools via ESLint)
  and `ws` 8.21.3 (high; Node-side Socket.IO client). `cross-spawn` moved to 7.1.2 in the
  lockfile; `ws` needs an override (`'engine.io-client>ws': 8.23.1` in `pnpm-workspace.yaml`)
  because the latest engine.io-client still pins `~8.21.0` (`20a3ea1`). Gates and the 851 unit
  tests pass.
- **Session:** https://claude.ai/code/session_01YNpMitNWR3sRGk8wJDXNmF

### 2026-11-26 — Phase 1 docs pass, acceptance audit, PR #2 · branch `ccr-a326ee4c-joutzo`
- **What now works:** nothing new in the product; Phase 1 is finished and documented as built, and
  [PR #2](https://github.com/assemabdelmalak/demo/pull/2) (Demo checkpoint P1) waits for the owner.
- **Docs:** ADR-023 (Better Auth), ADR-024 (request model), ADR-025 (permissions), ADR-026 (staff
  devices and PINs), ADR-027 (super admin), ADR-029 (auth emails), ADR-030 (console auth pages),
  ADR-032 (`.pnpmfile.cjs`), each written from the code. API.md §2 now lists exactly which Better
  Auth endpoints are mounted (checked against the running config) and §4/§5 mark the built
  routes with their rules and error codes. ARCHITECTURE, DATA_MODEL (`pin_disabled_at`),
  DEPLOYMENT (auth variables, cookie prefix, rotating `BETTER_AUTH_SECRET`), the plan's P1
  wording, CLAUDE §5 (`packages/mail`) and OWNER_CHECKLIST (one-task prompt, local P1 script)
  corrected. PROGRESS rows for T03 (✅), T04.a–c and T05 with CI links.
- **Audit:** all 77 "Do", "Accept" and "Test" bullets of P1-T01 to T08 checked against the code:
  all met; 5 met differently with a recorded decision (ADR-021, 023, 024, 026, 028); 2 deferred
  with a reason (seed publish → P2-T08, photos → P2-T02, ADR-033). Nothing needed fixing.
- **Found on the way:** CodeQL scanned Phase 1 code for the first time when PR #2 opened and
  raised 2 high alerts, both in `apps/api/src/organizations/slug.ts`: a hyphen-trimming regex
  that backtracks on long runs (not reachable in practice, runs were collapsed first) and
  `byte % 36` for the random suffix (slightly biased; the suffix is not a secret). Fixed by
  splitting the name into words and using `crypto.randomInt` (`c06ea3b`). The CodeQL workflow now
  prints every result in its log (`a378587`), since sessions cannot read alerts any other way.
- **Commits:** `b334467` (ADRs), `ed8142d` (API.md), `22c55fc` (other specs), `a21ce93` (demo
  screens), `020eee1` (Phase 2 session prompt), `78f689e` (HANDOFF and PROGRESS), `a378587`
  (CodeQL log step), `c06ea3b` (slug fix) plus the final docs commit.
- **Tests:** API unit 107 → 110 (slug edge cases, a hostile 150 000-character name, all 36
  suffix symbols reachable; they guard behaviour and pass on the old code too, since the alerts
  were about the patterns). All gates, integration (190 green, 2 expected local failures) and the
  full Playwright suite (57) pass locally; seeding twice wrote 0 rows the second time.
- **CI:** green on the code head `c06ea3b`: [CI 97](https://github.com/assemabdelmalak/demo/actions/runs/45857596317) (push) and
  [CI 98](https://github.com/assemabdelmalak/demo/actions/runs/45857607038) (pull request), all
  jobs including `test-int` on PostgreSQL 17 and `e2e-smoke`; [Docker 66](https://github.com/assemabdelmalak/demo/actions/runs/45857596246) (four images under 250 MB,
  non-root, healthy); [CodeQL 24](https://github.com/assemabdelmalak/demo/actions/runs/45857606988) with its results check green (it was red with the 2 alerts on
  `78f689e`). The phase branch was fast-forwarded to this work.
- **Session:** https://claude.ai/code/session_01YNpMitNWR3sRGk8wJDXNmF

### 2026-11-26 — Per-address sign-in limits (review M1, M2) · branch `ccr-5ac9a7bd-5ahjj9`
- **What now works:** one address gets at most 5 code emails an hour, whichever IPs ask; 10 wrong
  passwords in a row for one address pause its password sign-in for 15 minutes (even the right
  password answers 429 meanwhile; a successful sign-in clears the count). Addresses without an
  account behave the same, so nothing reveals which exist. Without Valkey, password sign-in is
  refused rather than left unlimited. The owner approved this in the same session.
- **Commits:** `f7e8962` (limits and tests) plus the docs commit (ADR-034; API.md §8, SECURITY T7,
  the review report, this file, PROGRESS).
- **Tests:** api unit 104 → 107, api integration 121 → 124 (codes per address; the pause; fail
  closed). All three failed against the previous bridge and pass now.
- **CI:** green on `224fcac` (code and docs): [CI 82](https://github.com/assemabdelmalak/demo/actions/runs/45850349732), [Docker 51](https://github.com/assemabdelmalak/demo/actions/runs/45850349776). The phase branch was
  fast-forwarded to this work.
- **Session:** https://claude.ai/code/session_01YNpMivNJKtXxAGFScKWo5o

### 2026-11-26 — Security review of Phase 1 · branch `ccr-5ac9a7bd-5ahjj9`
- **What now works:** a shared tablet's PIN session stays confined to reading itself and signing
  out however its cookie header is written, and its cookie alone is useless off the tablet (it
  could list the user's other sessions with their tokens, rename the account and read every
  member's email). Nobody receives a member's PIN hash from Better Auth's member reads any more
  (every member, staff and kitchen included, used to get everyone's).
- **Commits:** `63d2cb9` (F1, bridge asks Better Auth whenever a Cookie header is present),
  `3a225db` (F2, PIN columns no longer declared to Better Auth), `31216e0` (the report) plus the
  docs commit.
- **Review:** database isolation as `app_runtime` and `app_worker` (tenant B or none) against
  every item in the session prompt; auth (enumeration, fields, Origin, two-factor, limits);
  authorisation (default deny, cross-organisation IDs and Better Auth organisation endpoints, PIN
  sessions, admin TOTP freshness). What held, what is open (M1, M2, L1–L7, §10) and the exact
  requests with real outputs are in `docs/SECURITY_REVIEW_P1.md`. Fixture rows deleted.
- **Tests:** API integration 120 → 121 (new PIN-cookie test; the members test now also reads
  Better Auth's `list-members` and `get-active-member`). Both failed before their fix. No test was
  weakened.
- **CI:** green on `31216e0`: [CI 78](https://github.com/assemabdelmalak/demo/actions/runs/45838997014)
  (all ten jobs, including `test-int` on PostgreSQL 17 and `e2e-smoke`) and
  [Docker 47](https://github.com/assemabdelmalak/demo/actions/runs/45838996851). The phase branch
  was fast-forwarded to this work.
- **Session:** https://claude.ai/code/session_01YNpMivNJKtXxAGFScKWo5o

### 2026-11-26 — P1-T08 seed "Beit Tayta" · branch `ccr-4a469ea9-ynf5ub`
- **What now works:** `pnpm db:seed` creates the demo restaurant of SEED_DATA: Beit Tayta SAL on
  the pro plan for a year, four accounts that sign in with their SEED_DATA passwords (owner,
  manager, staff with PIN `1234`, kitchen), the local super admin `admin@radd.test` with its
  authenticator seed printed, the restaurant settings, 12 tables in two areas, 4 kitchen
  stations, modifier groups G1–G5, 28 dishes with ingredients and 14 allergen rows each (four
  dishes deliberately unconfirmed: vine leaves, sujuk, shish taouk, lahm bi ajeen) and the FAQ.
  `--with-session` opens table 5 (the GROUP_ORDERING §7.5 example, $49.50, round accepted) and
  table 9 (round waiting for approval). Running it again changes nothing. It prints "publish
  pending" and "images pending"; the restaurant stays a draft until P2-T08.
- **Commits:** `0317705` … `b386084` (shared e2e helpers, seed env schema, the seed with unit
  tests, db integration test, API sign-in test, role browser test, CI seed step, ADR-033 and
  SEED_DATA) plus the docs commit.
- **Decisions (ADR-033):** deterministic UUIDv7 IDs and "update only if different" writes; tenant
  rows as `app_runtime` through `withTenant`, the subscription as `app_admin`; refuses
  production; super admin only in local and test; side and sugar options not confirmed; table 9's
  contents; the restaurant stays draft.
- **Tests:** db unit 15 → 32 (SEED_DATA's allergen table restated by hand), db integration
  41 → 52 (two runs give identical rows, timestamps included; repair of hand edits; RLS; guards),
  API integration 114 → 120 (each role signs in; super admin passes TOTP; PIN switch with 1234),
  Playwright 49 → 57 (each seeded role's navigation in en and ar). Mutation check: dropping the
  "only if different" guard fails the twice-run test.
- **CI:** green on `b386084`: [CI 72](https://github.com/assemabdelmalak/demo/actions/runs/45739297307)
  (including `test-int` on PostgreSQL 17 and `e2e-smoke`, which now seeds twice and runs the role
  tests) and [Docker 42](https://github.com/assemabdelmalak/demo/actions/runs/45739297263). The
  phase branch was fast-forwarded to this work.
- **Session:** https://claude.ai/code/session_01YNpMitrdbXy9e9Z4hzC4tP

### 2026-11-25 — P1-T07 audit and outbox · branch `claude/upbeat-ride-z192ey`
- **What now works:** every change the API makes (ten so far) is written to the audit log, in the
  same transaction as the change wherever our own code makes it (so a failed change leaves no
  entry; Better Auth's own writes are the exception, §10), with who did it, which
  organisation and restaurant, the request ID and a keyed hash of the caller's IP; super-admin
  changes are logged as `super_admin`, Bull Board changes as platform entries with no
  organisation; PINs, tokens, payment references and IP addresses never reach the log. The
  outbox is in place: a change can record a realtime event in its transaction; after commit the
  API sends it to Valkey (in order, to the right Socket.IO namespaces) and marks it sent; if
  that fails, or the API dies in between, the worker (now connected to Postgres as `app_worker`)
  re-sends it within about 5 seconds. Nothing listens yet (gateway in P4) and no Phase 1 change
  emits yet (first producers in P2).
- **Commits:** `68a2802` … `c343c8a` (migration 0006 and db queries, `AuditService` and the ten
  call sites, `@radd/shared` realtime module and Redis-emitter adapter, `OutboxService`,
  `DATABASE_URL_WORKER`, worker dispatcher, tests) plus the docs commit.
- **Found on the way:** `@socket.io/redis-emitter` throws away the result of every Redis publish,
  so a Valkey failure would have been missed (and the event marked sent). The adapter now
  captures and awaits each publish.
- **Decisions:** ADR-028 (outbox delivery, as built) and ADR-031 (audit entries) written. The
  worker gets its own variable `DATABASE_URL_WORKER` and no longer reads `DATABASE_URL`.
- **Test changes (explained):** the two existing worker suites run without a database, so they
  now pass `outbox: false`; no assertion changed.
- **CI:** green on the code head `c343c8a`: [CI 68](https://github.com/assemabdelmalak/demo/actions/runs/45630173651) (including `test-int` on PostgreSQL 17 and the e2e smoke with the worker on `app_worker`), [Docker 38](https://github.com/assemabdelmalak/demo/actions/runs/45630173552) (all four images) and Lighthouse 17. The phase branch was fast-forwarded to
  this work.
- **Session:** https://claude.ai/code/session_01YNpMisjRzCpwNVu3xFu29o

### 2026-11-23 — P1-T06 finished · branch `claude/modest-einstein-d0pg1n`
- **What now works:** a manager registers a shared tablet (host-only HttpOnly cookie; only its
  SHA-256 stored), lists and revokes devices (revoking ends every session opened on it); owners
  and managers set or remove staff and kitchen PINs (argon2id with a server pepper; never
  returned; weak PINs refused); staff and kitchen switch on the tablet by PIN into a 12-hour
  device-bound session with floor or kitchen permissions only (5 wrong PINs lock for 5 minutes,
  15 in a day disable the PIN until a manager sets a new one, fails closed without Valkey, every
  failure looks the same). Super admins (allowlisted, verified, two-factor, TOTP check within
  12 hours on this session) can list, read, suspend, reinstate and re-plan organisations through
  a separate `app_admin` pool, and open Bull Board at `/v1/admin/queues`. The console shows the
  admin shell to super admins only.
- **Commits:** `e46f327` … `f6f461e` plus the docs commit (pnpmfile, admin member-count fix,
  StaffModule, AdminModule + Bull Board, OpenAPI regen, console gate, tests, E2E, agent-env fix).
- **Bug found and fixed:** the admin organisation list always reported 0 members (Drizzle `sql`
  column rendering in a correlated subquery).
- **Test fixture change (explained):** the two PIN-session tests in `authz.int.test.ts` forged a
  PIN session with no device, which ADR-026 rightly rejects, so they could not pass. The fixture
  now registers a device and sends its cookie; no assertion changed, and a new test proves a
  device-less PIN session is refused and ended.
- **Carried P0 item done:** the stack E2E now invites a staff member through the API and waits for
  the worker's email (API queue → worker → Mailpit).
- **Size:** dropping valibot's TypeScript peer took the API production install from 216 to 193 MB.
- **CI:** green on the head `e71f970`:
  [CI 62](https://github.com/assemabdelmalak/demo/actions/runs/45254520210) (including
  `test-int` on PostgreSQL 17 and the e2e smoke with the new invitation check) and
  [Docker 34](https://github.com/assemabdelmalak/demo/actions/runs/45254520229) (all four images
  under 250 MB). The owner approved fast-forwarding `phase/01-data-auth-tenancy` to this work.
- **Session:** https://claude.ai/code/session_01YNpMiwMnbJVXxZqadyT8vo

### 2026-11-16 — handoff written; P1-T06 started (partial) · branch `phase/01-data-auth-tenancy`
- Wrote this file, `docs/sessions/*` and the agent setup scripts. Started P1-T06 and committed it
  half done (`d8fb2cb`): services and queries existed but nothing was mounted and two tests were
  red. Session: https://claude.ai/code/session_01D5gQ8Ati23pYuP3cQupYps

### 2026-11-11 to 2026-11-15 — P1-T01 to P1-T05 · branch `phase/01-data-auth-tenancy`
- `packages/db` with Drizzle and committed SQL migrations; the full 52-table schema; database
  roles and Row Level Security with a catalog-driven tenancy suite; Better Auth (email and
  password, email codes, organisations, invitations, two-factor) and the console account pages
  and role shells; the default-deny authorisation guard with per-request tenant transactions.
  Details per task in `docs/PROGRESS.md`.

### 2026-10-20 to 2026-11-10 — Phase 0 · merged to `master` (PR #1)
- Monorepo, env schemas, local infrastructure, API and worker skeletons, Next.js apps, UI
  package, API client, test harness, CI (lint, types, tests, images, CodeQL, Lighthouse),
  observability, docs. Acceptance audit 2026-11-10. Details in `docs/PROGRESS.md`.

### 2026-10-20 — repository set up · branch `ccr-c58d143d-0a1piz`
- The specification package (`CLAUDE.md`, `docs/*`, `OWNER_CHECKLIST.md`, `.env.example`) was
  uploaded to the repository root.

## 13. End of every session (checklist)

1. Gates pass (§6); browser tests if console or diner behaviour changed.
2. Small Conventional Commits; push; CI green (fix anything red first).
3. Update this file: §2 status and numbers, §3 next up, §4 if the branch situation changed,
   §9 docs debt, §10 risks, §11 owner items, and a §12 session-log entry.
4. Add the task's row to `docs/PROGRESS.md` (and "Needs owner" lines if any).
5. Commit and push the docs; report to the owner in plain language.
