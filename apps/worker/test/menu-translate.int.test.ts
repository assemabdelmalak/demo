import { Logger } from '@nestjs/common';
import { type Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  DisabledLlmClient,
  type LlmClient,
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
  type LocalizedText,
  type QueuePayloadInput,
  type TranslationMeta,
  uuidv7,
} from '@radd/shared';

import { MenuTranslateProcessor } from '../src/translation/menu-translate.processor';
import { testEnv } from './env';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres']);

const WORDS: Record<string, LocalizedText> = {
  Mezza: { ar: 'مازة' },
  Hummus: { ar: 'حمص', fr: 'Houmous' },
  'With tahini': { ar: 'مع طحينة' },
  Tahini: { ar: 'طحينة' },
  Small: { ar: 'صغير' },
  Large: { ar: 'كبير' },
  Extras: { ar: 'إضافات' },
  Pine: { ar: 'صنوبر' },
  Brownie: { ar: 'براوني خالٍ من المكسرات' },
};

describe.skipIf(!runtime.ready)('ai.translate: filling a menu (P6-T04.a, ADR-079)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: DbHandle;
  const env = testEnv();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await admin.pool.query(text, values)).rows as T[];

  /** A menu with one dish that has everything a dish can have, in English only. */
  async function menu(name = 'Hummus') {
    const org = await createOrganization(admin.db);
    const { id: rid } = await createRestaurant(admin.db, org.id);
    const [category, item, small, large, tahini, group, pine] = Array.from({ length: 7 }, uuidv7);
    const scope = [org.id, rid];
    await query(
      `insert into menu_categories (id, organization_id, restaurant_id, name, position)
       values ($3, $1, $2, '{"en":"Mezza"}', 0)`,
      [...scope, category],
    );
    await query(
      `insert into menu_items (id, organization_id, restaurant_id, category_id, name, description,
                               position, base_price_minor)
       values ($3, $1, $2, $4, $5, '{"en":"With tahini"}', 0, 450)`,
      [...scope, item, category, { en: name }],
    );
    await query(
      `insert into menu_item_variants (id, organization_id, restaurant_id, item_id, name, price_minor,
                                       position, is_default)
       values ($4, $1, $2, $3, '{"en":"Small"}', 300, 0, true),
              ($5, $1, $2, $3, '{"en":"Large"}', 500, 1, false)`,
      [...scope, item, small, large],
    );
    await query(
      `insert into menu_item_ingredients (id, organization_id, restaurant_id, item_id, name)
       values ($4, $1, $2, $3, '{"en":"Tahini"}')`,
      [...scope, item, tahini],
    );
    await query(
      `insert into modifier_groups (id, organization_id, restaurant_id, name)
       values ($3, $1, $2, '{"en":"Extras"}')`,
      [...scope, group],
    );
    await query(
      `insert into modifier_options (id, organization_id, restaurant_id, group_id, name)
       values ($4, $1, $2, $3, '{"en":"Pine"}')`,
      [...scope, group, pine],
    );
    await query(
      `insert into menu_item_modifier_groups (item_id, group_id, organization_id, restaurant_id)
       values ($3, $4, $1, $2)`,
      [...scope, item, group],
    );
    for (const allergen of ALLERGEN_CODES) {
      await query(
        `insert into menu_item_allergens (item_id, allergen, organization_id, restaurant_id, status,
                                          status_set_at)
         values ($3, $4, $1, $2, $5, now())`,
        [...scope, item, allergen, allergen === 'sesame' ? 'contains' : 'free'],
      );
    }
    return { orgId: org.id, rid, category: category!, item: item!, group: group! };
  }
  type Menu = Awaited<ReturnType<typeof menu>>;

  /** As the owner does it: the confirmation vouches for the dish as it is now. */
  const confirm = (at: Menu) =>
    withTenant(admin.db, at.orgId, async () => {
      const allergens = new MenuAllergensRepository();
      const dish = await allergens.dish(at.rid, at.item);
      const [user] = await query<{ id: string }>(
        `insert into "user" (id, name, email, email_verified) values ($1, 'Owner', $2, true)
         returning id`,
        [uuidv7(), `${uuidv7()}@example.com`],
      );
      await allergens.confirm(at.rid, at.item, user!.id, dish!.currentBasisHash);
    });
  const allergenRows = (at: Menu) =>
    query<{ confirmed_at: Date | null }>(
      `select allergen, status, status_set_at, confirmed_at from menu_item_allergens
        where item_id = $1 order by allergen`,
      [at.item],
    );

  const translator = (
    before?: () => Promise<unknown>,
    answer?: (words: LocalizedText, text: LocalizedText) => LocalizedText,
  ) => {
    const transport = new MockTransport({
      translate: async (request): Promise<MockAnswer> => {
        await before?.();
        return {
          data: {
            translations: questionsIn(request).flatMap(({ id, text, into }) => {
              const words = WORDS[text.en ?? ''] ?? {};
              const found = answer?.(words, text) ?? words;
              return into.flatMap((lang) => (found[lang] ? [{ id, lang, text: found[lang] }] : []));
            }),
          },
        };
      },
    });
    return new StructuredLlmClient(transport);
  };

  function attempt(
    at: Menu,
    llm: LlmClient = translator(),
    more: Partial<QueuePayloadInput<'ai.translate'>> = {},
    made = 0,
    progress: unknown = 0,
  ) {
    const job = {
      data: {
        organizationId: at.orgId,
        restaurantId: at.rid,
        targetLocales: ['ar'],
        clearConfirmations: false,
        ...more,
      },
      progress,
      updateProgress: vi.fn(() => Promise.resolve()),
      attemptsMade: made,
      opts: { attempts: 4 },
    };
    return {
      job,
      done: new MenuTranslateProcessor(worker, llm, env).process(job as unknown as Job),
    };
  }
  const translate = (...given: Parameters<typeof attempt>) => attempt(...given).done;

  const dishRow = async (at: Menu) =>
    (
      await query<{
        name: LocalizedText;
        description: LocalizedText;
        meta: TranslationMeta;
        version: number;
        confirmed: Date | null;
        review: boolean;
        sizes: LocalizedText[];
        ingredients: LocalizedText[];
      }>(
        `select name, description, translation_meta as meta, content_version as version,
                allergens_confirmed_at as confirmed, allergens_need_review as review,
                (select json_agg(v.name order by position) from menu_item_variants v
                  where item_id = i.id) as sizes,
                (select json_agg(g.name order by position) from menu_item_ingredients g
                  where item_id = i.id) as ingredients
           from menu_items i where id = $1`,
        [at.item],
      )
    )[0]!;
  const audits = (at: Menu) =>
    query<{ action: string; before: unknown; after: unknown }>(
      `select action, before, after from audit_logs
        where restaurant_id = $1 and actor_type = 'system' order by id`,
      [at.rid],
    );

  beforeAll(async () => {
    Logger.overrideLogger(false);
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 3 });
    worker = createDb({ url: database.urls.worker, max: 4 });
  });
  afterAll(async () => {
    await Promise.all([admin.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('fills every text that misses the language, marks it, and writes it into the log', async () => {
    const at = await menu();
    await expect(translate(at)).resolves.toEqual({
      translated: 8,
      left: 0,
      confirmedDishes: 0,
      failure: null,
    });
    expect(await dishRow(at)).toMatchObject({
      name: { en: 'Hummus', ar: 'حمص' },
      description: { en: 'With tahini', ar: 'مع طحينة' },
      sizes: [
        { en: 'Small', ar: 'صغير' },
        { en: 'Large', ar: 'كبير' },
      ],
      ingredients: [{ en: 'Tahini', ar: 'طحينة' }],
      meta: {
        name: { ar: 'machine' },
        description: { ar: 'machine' },
        variants: { ar: 'machine' },
        ingredients: { ar: 'machine' },
      },
      // Once for its own words and once for its options.
      version: 3,
    });
    expect(
      await query(
        `select c.name as category, g.name as extras, g.translation_meta as meta,
                (select o.name from modifier_options o where o.group_id = g.id) as option
           from menu_categories c, modifier_groups g where c.id = $1 and g.id = $2`,
        [at.category, at.group],
      ),
    ).toEqual([
      {
        category: { en: 'Mezza', ar: 'مازة' },
        extras: { en: 'Extras', ar: 'إضافات' },
        option: { en: 'Pine', ar: 'صنوبر' },
        meta: { name: { ar: 'machine' }, options: { ar: 'machine' } },
      },
    ]);
    const log = await audits(at);
    expect(log.map(({ action }) => action)).toEqual([
      'menu.category.translate',
      'menu.item.translate',
      'menu.modifier_group.translate',
    ]);
    expect(log[0]).toMatchObject({
      before: { name: { en: 'Mezza' } },
      after: { name: { en: 'Mezza', ar: 'مازة' } },
    });

    // Nothing is missing any more: nothing is asked, paid for or written.
    const again = await translate(at, new DisabledLlmClient('limit_reached'));
    expect(again).toEqual({ translated: 0, left: 0, confirmedDishes: 0, failure: null });
    expect((await dishRow(at)).version).toBe(3);
    expect(await audits(at)).toHaveLength(3);
  });

  it('never overwrites the owner’s words, also when they are typed while it runs', async () => {
    const at = await menu();
    const typed = {
      name: { en: 'Hummus', ar: 'حمّص تيتا' },
      description: { en: 'With our own tahini' },
    };
    const llm = translator(async () => {
      await query('update menu_items set name = $2, description = $3 where id = $1', [
        at.item,
        typed.name,
        typed.description,
      ]);
      await query(`update menu_item_ingredients set name = '{"en":"Sesame"}' where item_id = $1`, [
        at.item,
      ]);
    });
    await expect(translate(at, llm)).resolves.toMatchObject({ translated: 5, left: 3 });
    expect(await dishRow(at)).toMatchObject({
      ...typed,
      ingredients: [{ en: 'Sesame' }],
      meta: { variants: { ar: 'machine' } },
    });
  });

  it('leaves out what was deleted meanwhile', async () => {
    const at = await menu();
    const llm = translator(() =>
      query('update menu_items set deleted_at = now() where id = $1', [at.item]),
    );
    await expect(translate(at, llm)).resolves.toMatchObject({ translated: 3 });
    expect((await dishRow(at)).name).toEqual({ en: 'Hummus' });
  });

  it('refuses a "nut-free" that the owner did not write', async () => {
    const at = await menu('Brownie');
    await expect(translate(at)).resolves.toMatchObject({ translated: 7, left: 1, failure: null });
    expect((await dishRow(at)).name).toEqual({ en: 'Brownie' });
  });

  describe('a dish whose allergens are confirmed', () => {
    it('stays confirmed: its name and sizes are translated, its description waits', async () => {
      const at = await menu();
      await confirm(at);
      const before = await allergenRows(at);
      await expect(translate(at)).resolves.toMatchObject({ translated: 6, confirmedDishes: 1 });
      const row = await dishRow(at);
      expect(row).toMatchObject({
        name: { en: 'Hummus', ar: 'حمص' },
        description: { en: 'With tahini' },
        ingredients: [{ en: 'Tahini' }],
        review: false,
      });
      expect(row.confirmed).not.toBeNull();
      expect(await allergenRows(at)).toEqual(before);
    });

    it('is translated whole when the owner agrees, and has to be confirmed again', async () => {
      const at = await menu();
      await confirm(at);
      const before = await allergenRows(at);
      await expect(
        translate(at, translator(), { clearConfirmations: true }),
      ).resolves.toMatchObject({ translated: 8, confirmedDishes: 0 });
      expect(await dishRow(at)).toMatchObject({
        description: { en: 'With tahini', ar: 'مع طحينة' },
        confirmed: null,
        review: true,
      });
      // What the owner chose for each allergen stays as it was; only the confirmation goes.
      expect(await allergenRows(at)).toEqual(before.map((row) => ({ ...row, confirmed_at: null })));
      expect((await audits(at)).map(({ action }) => action)).toContain(
        'menu.item.allergens_invalidated',
      );
    });

    it('also stays confirmed when the owner confirms it while the translation runs', async () => {
      const at = await menu();
      await expect(
        translate(
          at,
          translator(() => confirm(at)),
        ),
      ).resolves.toMatchObject({
        translated: 6,
        left: 2,
      });
      const row = await dishRow(at);
      expect(row.description).toEqual({ en: 'With tahini' });
      expect(row.confirmed).not.toBeNull();
    });
  });

  it('takes only the dishes and categories that were named', async () => {
    const at = await menu();
    await expect(translate(at, translator(), { categoryIds: [uuidv7()] })).resolves.toMatchObject({
      translated: 0,
    });
    await expect(
      translate(at, translator(), { itemIds: [at.item], targetLocales: ['fr'] }),
    ).resolves.toMatchObject({ translated: 1, left: 6 });
    expect((await dishRow(at)).name).toEqual({ en: 'Hummus', fr: 'Houmous' });
    const [category] = await query('select name from menu_categories where id = $1', [at.category]);
    expect(category).toEqual({ name: { en: 'Mezza' } });
  });

  it('says why when AI is off, and asks a busy service again', async () => {
    const at = await menu();
    await expect(translate(at, new DisabledLlmClient('limit_reached'))).resolves.toEqual({
      translated: 0,
      left: 8,
      confirmedDishes: 0,
      failure: 'ai_limit_reached',
    });
    const busy = new StructuredLlmClient(
      new MockTransport({ translate: () => ({ fail: 'unavailable' }) }),
    );
    const first = attempt(at, busy, {}, 0, 5);
    await expect(first.done).rejects.toThrow('did not answer');
    // What an earlier attempt wrote is not forgotten.
    expect(first.job.updateProgress).toHaveBeenCalledWith(5);
    await expect(translate(at, busy, {}, 3, 5)).resolves.toMatchObject({
      translated: 5,
      failure: 'ai_unavailable',
    });
  });

  it('cannot reach another organisation’s menu', async () => {
    const [mine, theirs] = [await menu(), await menu()];
    await expect(
      translate({ ...mine, rid: theirs.rid }, translator(), { itemIds: [theirs.item] }),
    ).resolves.toMatchObject({ translated: 0, left: 0 });
    expect((await dishRow(theirs)).name).toEqual({ en: 'Hummus' });
  });
});
