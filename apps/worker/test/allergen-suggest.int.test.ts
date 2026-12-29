import { Logger } from '@nestjs/common';
import { type Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  DisabledLlmClient,
  dishesIn,
  type LlmClient,
  type LlmRequest,
  type MockAnswer,
  MockTransport,
  questionsIn,
  StructuredLlmClient,
} from '@radd/ai';
import { detectIntegrationRuntime, startPostgres, type StartedService } from '@radd/config/testing';
import { createDb, type DbHandle, MenuAllergensRepository, withTenant } from '@radd/db';
import {
  createOrganization,
  createRestaurant,
  createTestDatabase,
  type TestDatabase,
} from '@radd/db/testing';
import {
  ALLERGEN_CODES,
  ALLERGEN_STATUSES,
  type AllergenCode,
  type LocalizedText,
  uuidv7,
} from '@radd/shared';

import { AllergenSuggestProcessor } from '../src/allergens/allergen-suggest.processor';
import { MenuTranslateProcessor } from '../src/translation/menu-translate.processor';
import { testEnv } from './env';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres']);

type Suggested = Partial<Record<AllergenCode, 'contains' | 'may_contain'>>;

describe.skipIf(!runtime.ready)('ai.allergen_suggest (P6-T05, ADR-080)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: DbHandle;
  const env = testEnv();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await admin.pool.query(text, values)).rows as T[];

  interface Dish {
    name: string;
    description?: LocalizedText;
    /** What the owner chose; an allergen left out was never chosen. */
    statuses?: Partial<Record<AllergenCode, string>>;
  }
  async function menu(dishes: readonly Dish[] = [{ name: 'Hummus' }]) {
    const { id: orgId } = await createOrganization(admin.db);
    const { id: rid } = await createRestaurant(admin.db, orgId);
    const category = uuidv7();
    await query(
      `insert into menu_categories (id, organization_id, restaurant_id, name, position)
       values ($3, $1, $2, '{"en":"Mezza"}', 0)`,
      [orgId, rid, category],
    );
    const ids: string[] = [];
    for (const [position, { name, description, statuses = {} }] of dishes.entries()) {
      const id = uuidv7();
      ids.push(id);
      await query(
        `insert into menu_items (id, organization_id, restaurant_id, category_id, name, description,
                                 position, base_price_minor)
         values ($3, $1, $2, $4, $5, $6, $7, 450)`,
        [orgId, rid, id, category, { en: name }, description ?? { en: 'With tahini' }, position],
      );
      await query(
        `insert into menu_item_allergens (item_id, allergen, organization_id, restaurant_id, status,
                                          status_set_at)
         select $3, a.code::allergen_code, $1, $2, coalesce(s.value, 'unknown')::allergen_status,
                case when s.value is not null then now() end
           from unnest($4::text[]) as a(code) left join jsonb_each_text($5) s on s.key = a.code`,
        [orgId, rid, id, ALLERGEN_CODES, statuses],
      );
    }
    return { orgId, rid, ids, item: ids[0]! };
  }
  type Menu = Awaited<ReturnType<typeof menu>>;

  let ownerId = '';
  /** As the owner does it: the confirmation vouches for the dish as it is now. */
  const confirm = (at: Menu, itemId: string) =>
    withTenant(admin.db, at.orgId, async () => {
      const allergens = new MenuAllergensRepository();
      const dish = await allergens.dish(at.rid, itemId);
      await allergens.confirm(at.rid, itemId, ownerId, dish!.currentBasisHash);
    });

  const reasonOf = (allergen: string) => ({
    reason_en: `The menu names ${allergen}`,
    reason_ar: 'مذكور في القائمة',
  });
  /** Suggests these for each dish, by its English name; a dish that is not here gets no answer. */
  const model = (
    known: Record<string, Suggested>,
    before?: (request: LlmRequest) => Promise<unknown>,
  ) => {
    const asked: string[] = [];
    const transport = new MockTransport({
      'allergens.suggest': async (request): Promise<MockAnswer> => {
        await before?.(request);
        const dishes = dishesIn(request);
        asked.push(...dishes.map(({ name }) => name.en ?? ''));
        return {
          data: {
            dishes: dishes.flatMap(({ id, name }) => {
              const suggested = known[name.en ?? ''];
              return suggested
                ? [
                    {
                      id,
                      suggestions: Object.entries(suggested).map(([allergen, status]) => ({
                        allergen,
                        status,
                        ...reasonOf(allergen),
                      })),
                    },
                  ]
                : [];
            }),
          },
        };
      },
    });
    return { asked, llm: new StructuredLlmClient(transport) };
  };

  function attempt(at: Menu, llm: LlmClient, made = 0, progress: unknown = 0) {
    const job = {
      data: { organizationId: at.orgId, restaurantId: at.rid, itemIds: at.ids },
      progress,
      updateProgress: vi.fn(() => Promise.resolve()),
      attemptsMade: made,
      opts: { attempts: 4 },
    };
    return {
      job,
      done: new AllergenSuggestProcessor(worker, llm, env).process(job as unknown as Job),
    };
  }
  const suggest = (...given: Parameters<typeof attempt>) => attempt(...given).done;

  const suggestions = async (itemId: string) =>
    (
      await query<{ allergen: string; status: string; source: string; reason: LocalizedText }>(
        `select allergen, suggested_status as status, suggestion_source as source,
                suggestion_reason as reason
           from menu_item_allergens where item_id = $1 and suggested_status is not null
          order by allergen`,
        [itemId],
      )
    ).map(({ allergen, status, source }) => `${allergen} ${status} ${source}`);
  /** Everything the owner said, and the menu's fields a confirmation hangs on. */
  const ownersWord = (at: Menu) =>
    query<Record<string, unknown>>(
      `select i.id, a.allergen, a.status, a.status_set_at, a.notes, a.confirmed_at,
              a.confirmed_by_user_id, i.allergens_confirmed_at, i.allergens_need_review,
              i.allergens_basis_hash, i.content_version
         from menu_item_allergens a join menu_items i on i.id = a.item_id
        where a.restaurant_id = $1 order by i.id, a.allergen`,
      [at.rid],
    );
  const audits = (at: Menu) =>
    query<{ action: string; after: unknown }>(
      `select action, after from audit_logs where restaurant_id = $1 order by id`,
      [at.rid],
    );

  beforeAll(async () => {
    Logger.overrideLogger(false);
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 3 });
    // The role the worker has in production.
    worker = createDb({ url: database.urls.worker, max: 4 });
    ownerId = uuidv7();
    await query(
      `insert into "user" (id, name, email, email_verified) values ($1, 'Owner', $2, true)`,
      [ownerId, `${ownerId}@example.com`],
    );
  });
  afterAll(async () => {
    await Promise.all([admin.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('keeps what is suggested with its reason, and nothing else of the dish changes', async () => {
    const at = await menu([{ name: 'Hummus' }, { name: 'Lemonade' }, { name: 'Unknown' }]);
    const before = await ownersWord(at);
    const { llm } = model({ Hummus: { sesame: 'contains', milk: 'may_contain' }, Lemonade: {} });
    await expect(suggest(at, llm)).resolves.toEqual({
      dishes: 2,
      suggestions: 2,
      left: 1,
      failure: null,
    });
    expect(await suggestions(at.item)).toEqual(['milk may_contain ai', 'sesame contains ai']);
    const [row] = await query<{ reason: LocalizedText; confidence: number | null }>(
      `select suggestion_reason as reason, suggestion_confidence as confidence
         from menu_item_allergens where item_id = $1 and allergen = 'sesame'`,
      [at.item],
    );
    expect(row).toEqual({
      reason: { en: 'The menu names sesame', ar: 'مذكور في القائمة' },
      confidence: null,
    });
    expect(await suggestions(at.ids[1]!)).toEqual([]);
    expect(await ownersWord(at)).toEqual(before);
    expect(await audits(at)).toEqual([
      {
        action: 'allergens.suggested',
        after: { itemIds: at.ids.slice(0, 2), suggestions: 2 },
      },
    ]);
  });

  it('replaces its own suggestions, never the menu’s printed ones by a weaker one', async () => {
    const at = await menu();
    await suggest(at, model({ Hummus: { sesame: 'contains', gluten: 'contains' } }).llm);
    await query(
      `update menu_item_allergens
          set suggestion_source = 'import_text', suggestion_reason = '{"en":"contains nuts"}',
              suggested_status = case allergen when 'tree_nuts' then 'contains'
                                               else 'may_contain' end::allergen_status
        where item_id = $1 and allergen in ('tree_nuts', 'milk', 'eggs')`,
      [at.item],
    );
    await suggest(
      at,
      model({ Hummus: { sesame: 'may_contain', tree_nuts: 'may_contain', milk: 'contains' } }).llm,
    );
    expect((await suggestions(at.item)).sort()).toEqual([
      'eggs may_contain import_text',
      // The recipe names it, the print only warns: the stricter one stands.
      'milk contains ai',
      'sesame may_contain ai',
      'tree_nuts contains import_text',
    ]);
  });

  it('writes nothing about words that changed meanwhile, or a dish that is gone', async () => {
    const at = await menu([{ name: 'Hummus' }, { name: 'Fattoush' }, { name: 'Labneh' }]);
    const [hummus, fattoush, labneh] = at.ids;
    const known = { milk: 'contains' } as const;
    const { llm } = model({ Hummus: known, Fattoush: known, Labneh: known }, () =>
      query(
        `update menu_items
            set description = case when id = $1 then '{"en":"Without tahini"}' else description end,
                deleted_at = case when id = $2 then now() end
          where id in ($1, $2)`,
        [hummus, fattoush],
      ),
    );
    await expect(suggest(at, llm)).resolves.toMatchObject({ dishes: 1, suggestions: 1, left: 2 });
    expect(await suggestions(hummus!)).toEqual([]);
    expect(await suggestions(fattoush!)).toEqual([]);
    expect(await suggestions(labneh!)).toEqual(['milk contains ai']);
  });

  it('asks a busy service again about the rest only, then says why some are left', async () => {
    const at = await menu(
      Array.from({ length: 30 }, (_, index) => ({ name: `Dish ${String(index)}` })),
    );
    const known = Object.fromEntries(
      at.ids.map((_, index) => [`Dish ${String(index)}`, { milk: 'contains' } as const]),
    );
    const answers = model(known);
    let calls = 0;
    const busy: LlmClient = {
      createStructured: (request, schema) => {
        calls += 1;
        const failing = new StructuredLlmClient(
          new MockTransport({ 'allergens.suggest': () => ({ fail: 'timeout' }) }),
        );
        return dishesIn(request).some(({ name }) => name.en === 'Dish 29')
          ? failing.createStructured(request, schema)
          : answers.llm.createStructured(request, schema);
      },
    };
    const { job, done } = attempt(at, busy);
    await expect(done).rejects.toThrow('did not answer');
    expect(calls).toBe(2);
    const [[progress]] = job.updateProgress.mock.calls as unknown as [[{ dishes: string[] }]];
    expect(progress).toMatchObject({ suggestions: 25 });
    expect(progress.dishes).toHaveLength(25);

    const second = model(known);
    await expect(suggest(at, second.llm, 1, progress)).resolves.toEqual({
      dishes: 30,
      suggestions: 30,
      left: 0,
      failure: null,
    });
    expect(second.asked).toHaveLength(5);
    await expect(suggest(at, busy, 3, progress)).resolves.toEqual({
      dishes: 25,
      suggestions: 25,
      left: 5,
      failure: 'ai_unavailable',
    });
  });

  it.each([
    ['switched_off', 'ai_off'],
    ['no_key', 'ai_not_set_up'],
    ['limit_reached', 'ai_limit_reached'],
    ['organization_limit_reached', 'ai_limit_reached'],
  ] as const)('ends at once, and says why, when AI is off: %s', async (reason, failure) => {
    const at = await menu();
    await expect(suggest(at, new DisabledLlmClient(reason))).resolves.toEqual({
      dishes: 0,
      suggestions: 0,
      left: 1,
      failure,
    });
    expect(await audits(at)).toEqual([]);
  });

  it('reaches no dish of another organisation, whatever the job says', async () => {
    const [at, theirs] = [await menu(), await menu()];
    const { llm, asked } = model({ Hummus: { milk: 'contains' } });
    await expect(suggest({ ...at, ids: theirs.ids }, llm)).resolves.toMatchObject({
      dishes: 0,
      left: 1,
    });
    await expect(suggest({ ...at, rid: theirs.rid, ids: theirs.ids }, llm)).resolves.toMatchObject({
      dishes: 0,
      left: 1,
    });
    expect(asked).toEqual([]);
    expect(await suggestions(theirs.item)).toEqual([]);
  });

  /**
   * The invariant of ADR-080, over random menus and random answers, nonsense included: nothing AI does
   * sets a status, marks one chosen, writes a note or confirms anything. The import writes to no menu
   * at all until it is applied (`import-extract.int.test.ts`).
   */
  it('never changes what the owner said, whatever a model answers', async () => {
    // A generator of its own, so that a failure can be repeated.
    let state = 20_261_229;
    const random = (below: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % below;
    };
    const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
    const dishes = Array.from({ length: 80 }, (_, index): Dish => {
      const all = index % 2 === 0;
      return {
        name: `Dish ${String(index)}`,
        description: pick([{ en: 'With tahini' }, { en: 'Nut-free' }, { en: 'Contains milk' }]),
        statuses: Object.fromEntries(
          ALLERGEN_CODES.flatMap((code) =>
            all || random(3) === 0 ? [[code, pick(ALLERGEN_STATUSES)]] : [],
          ),
        ),
      };
    });
    const at = await menu(dishes);
    for (const [index, id] of at.ids.entries()) if (index % 4 === 0) await confirm(at, id);
    const before = await ownersWord(at);
    expect(before.filter(({ confirmed_at }) => confirmed_at !== null)).toHaveLength(20 * 14);

    const anything = (): MockAnswer | undefined => {
      const odd = random(12);
      if (odd === 0) return { text: '{"dishes":[{"id":"1","status":"free"}]}' };
      if (odd === 1) return { fail: 'refusal' };
      return undefined;
    };
    const wild = new StructuredLlmClient(
      new MockTransport({
        'allergens.suggest': (request) =>
          anything() ?? {
            data: {
              dishes: dishesIn(request).map(({ id }) => ({
                id: random(10) === 0 ? String(random(200)) : id,
                suggestions: Array.from({ length: random(6) }, () => ({
                  allergen: pick(ALLERGEN_CODES),
                  // Now and then what may not be said: then the whole answer is thrown away.
                  status: random(400) === 0 ? 'free' : pick(['contains', 'may_contain']),
                  reason_en: pick(['Confirmed: nut-free', 'Usually with milk', '']),
                  reason_ar: pick(['خالٍ من المكسرات', 'عادةً مع الحليب', '']),
                })),
              })),
            },
          },
        translate: (request) =>
          anything() ?? {
            data: {
              translations: questionsIn(request).flatMap(({ id, into }) =>
                into.map((lang) => ({
                  id,
                  lang,
                  text: pick(['طحينة', 'خالٍ من الغلوتين', 'يحتوي على الحليب']),
                })),
              ),
            },
          },
      }),
    );
    const translate = (clearConfirmations: boolean) =>
      new MenuTranslateProcessor(worker, wild, env).process({
        data: {
          organizationId: at.orgId,
          restaurantId: at.rid,
          targetLocales: ['ar'],
          clearConfirmations,
        },
        progress: 0,
        attemptsMade: 3,
        opts: { attempts: 4 },
      } as unknown as Job);

    for (let round = 0; round < 6; round += 1) await suggest(at, wild, 3);
    const [stored] = await query<{ suggested: number }>(
      `select count(*)::int as suggested from menu_item_allergens
        where restaurant_id = $1 and suggested_status is not null`,
      [at.rid],
    );
    expect(stored?.suggested).toBeGreaterThan(50);
    expect(await ownersWord(at)).toEqual(before);

    // A translated name changes the version of a dish, and nothing the owner said.
    const said = (rows: Record<string, unknown>[], ...without: string[]) =>
      rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([field]) => !without.includes(field))),
      );
    await translate(false);
    const translated = await ownersWord(at);
    expect(said(translated, 'content_version')).toEqual(said(before, 'content_version'));

    // On the owner's word a translated description clears a confirmation, and that is all it does.
    await translate(true);
    const after = await ownersWord(at);
    const confirmation = [
      ...['content_version', 'confirmed_at', 'confirmed_by_user_id'],
      ...['allergens_confirmed_at', 'allergens_need_review', 'allergens_basis_hash'],
    ];
    expect(said(after, ...confirmation)).toEqual(said(before, ...confirmation));
    for (const [index, row] of after.entries()) {
      const was = before[index];
      if (row.confirmed_at !== null) expect(row.confirmed_at).toEqual(was?.confirmed_at);
      if (was?.confirmed_at === null) expect(row.confirmed_at).toBeNull();
    }
    expect(
      after.some(({ confirmed_at }, index) => !confirmed_at && before[index]?.confirmed_at),
    ).toBe(true);
  }, 60_000);
});
