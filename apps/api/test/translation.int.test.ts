import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { type Job, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startValkey,
  type StartedService,
} from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import { createTestDatabase, type TestDatabase } from '@radd/db/testing';
import { MemoryMailer } from '@radd/mail';
import {
  type AcceptedTranslation,
  type Glossary,
  type MenuCategoryView,
  type MenuItemView,
  type ModifierGroupView,
  type TranslationRun,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { QueueProducer } from '../src/queues/queue-producer';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

describe.skipIf(!runtime.ready)('translating a menu and the glossary (P6-T04.a, ADR-079)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });

  let slugs = 0;
  async function restaurant(client: TestBrowser): Promise<string> {
    slugs += 1;
    const slug = `words-${String(Date.now()).slice(-6)}-${String(slugs)}`;
    const res = await client.post('/v1/restaurants', { name: { en: slug }, slug }, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  /** An owner with a restaurant, a category and a dish, all in English only. */
  async function owner(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const created = await client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    const rid = await restaurant(client);
    const make = async <T>(path: string, body: object): Promise<T> => {
      const res = await client.post(`/v1/restaurants/${rid}/${path}`, body, key());
      expect(res.statusCode, res.body).toBe(201);
      return res.json<T>();
    };
    const category = await make<MenuCategoryView>('categories', { name: { en: 'Mezza' } });
    const item = await make<MenuItemView>('items', {
      categoryId: category.id,
      name: { en: 'Hummus' },
      description: { en: 'With tahini' },
      basePriceMinor: 450,
    });
    return { client, orgId: created.json<{ id: string }>().id, rid, category, item, make };
  }
  type Owner = Awaited<ReturnType<typeof owner>>;

  const base = (a: Owner) => `/v1/restaurants/${a.rid}`;
  const translate = (a: Owner, body: object = {}) =>
    a.client.post(`${base(a)}/translate`, { targetLocales: ['ar'], ...body }, key());
  const audits = (a: Owner, action: string) =>
    query<{ before: unknown; after: unknown }>(
      `select before, after from audit_logs where restaurant_id = $1 and action = $2 order by id`,
      [a.rid, action],
    );

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 4 });
    app = await createApp(
      testEnv({
        DATABASE_URL: database.urls.runtime,
        DATABASE_URL_ADMIN: database.urls.admin,
        REDIS_URL: valkey.url,
        CONSOLE_PUBLIC_URL: CONSOLE,
      }),
      { mailer, auth: { rateLimit: false, codeRequestLimit: false } },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 180_000);

  afterAll(async () => {
    await app.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  describe('the glossary', () => {
    const put = (a: Owner, terms: unknown[]) =>
      a.client.put(`${base(a)}/glossary`, { terms }, key());
    const read = async (a: Owner) =>
      (await a.client.get(`${base(a)}/glossary`)).json<Glossary>().terms;

    it('keeps the owner’s words in their order, replaced as a whole', async () => {
      const a = await owner('glossary');
      expect(await read(a)).toEqual([]);
      const terms = [
        { term: { en: 'Fatteh', ar: 'فتة' }, notes: 'The house speciality' },
        { term: { en: 'Beit Tayta' }, notes: null },
      ];
      const saved = await put(a, terms);
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.json()).toEqual({ terms });
      expect(await read(a)).toEqual(terms);
      // The same list again is no change.
      await put(a, terms);
      const fewer = terms.slice(1);
      expect((await put(a, fewer)).json()).toEqual({ terms: fewer });
      expect(await audits(a, 'glossary.update')).toEqual([
        { before: { terms: [] }, after: { terms } },
        { before: { terms }, after: { terms: fewer } },
      ]);
    });

    it('refuses a word twice, an empty one, and too many', async () => {
      const a = await owner('glossary-rules');
      const twice = await put(a, [
        { term: { en: 'Fatteh', ar: 'فتة' }, notes: null },
        { term: { en: 'fatteh' }, notes: null },
      ]);
      expect(twice.statusCode).toBe(400);
      expect(twice.json()).toMatchObject({ errors: [{ path: 'terms.1.term.en' }] });
      expect((await put(a, [{ term: {}, notes: null }])).statusCode).toBe(400);
      const many = Array.from({ length: 201 }, (_, index) => ({
        term: { en: `Word ${String(index)}` },
        notes: null,
      }));
      expect((await put(a, many)).statusCode).toBe(400);
      expect(await read(a)).toEqual([]);
    });

    it('is each restaurant’s own', async () => {
      const [a, b] = [await owner('mine'), await owner('theirs')];
      await put(a, [{ term: { en: 'Fatteh' }, notes: null }]);
      expect(await read(b)).toEqual([]);
      expect((await b.client.get(`${base(a)}/glossary`)).statusCode).toBe(404);
      const other = await b.client.put(`${base(a)}/glossary`, { terms: [] }, key());
      expect(other.statusCode).toBe(404);
      expect(await read(a)).toHaveLength(1);
    });
  });

  describe('translate', () => {
    it('queues one at a time, and says how it goes', async () => {
      const a = await owner('translate');
      const res = await translate(a, { itemIds: [a.item.id] });
      expect(res.statusCode, res.body).toBe(202);
      const { id, ...run } = res.json<TranslationRun>();
      expect(run).toEqual({ status: 'queued', result: null });
      const queue = app.get(QueueProducer).queue('ai.translate');
      expect((await queue.getJob(id))?.data).toEqual({
        organizationId: a.orgId,
        restaurantId: a.rid,
        itemIds: [a.item.id],
        targetLocales: ['ar'],
        clearConfirmations: false,
      });
      expect(await audits(a, 'menu.translate')).toMatchObject([
        { after: { translationId: id, items: 1, categories: null } },
      ]);
      const read = async (client = a.client, rid = a.rid) =>
        client.get(`/v1/restaurants/${rid}/translate/${id}`);
      const now = await read();
      expect(now.headers['cache-control']).toBe('no-store');
      expect(now.json()).toEqual({ id, status: 'queued', result: null });

      const second = await translate(a);
      expect(second.statusCode).toBe(409);
      expect(second.json()).toMatchObject({ code: 'TRANSLATION_IN_PROGRESS', translationId: id });
      // Another restaurant has its own turn, and neither its owner nor its address shows this one.
      const b = await owner('translate-too');
      expect((await translate(b)).statusCode).toBe(202);
      expect((await read(b.client)).statusCode).toBe(404);
      expect((await read(b.client, b.rid)).statusCode).toBe(404);
      const sister = await restaurant(a.client);
      expect((await read(a.client, sister)).statusCode).toBe(404);

      // The worker takes it, and hands it in.
      const worker = new Worker(queue.name, null, {
        connection: { url: valkey.url },
        prefix: queue.opts.prefix,
      });
      try {
        const take = (): Promise<Job | undefined> => worker.getNextJob('test', { block: false });
        let job = await take();
        // Other tests may have left theirs in the same Valkey.
        while (job && job.id !== id) job = await take();
        expect(job?.id).toBe(id);
        expect((await read()).json()).toMatchObject({ status: 'running', result: null });
        const result = { translated: 2, left: 0, confirmedDishes: 0, failure: null };
        await job?.moveToCompleted(result, 'test', false);
        expect((await read()).json()).toEqual({ id, status: 'done', result });
        // Now there is room for the next.
        const next = await translate(a);
        expect(next.statusCode, next.body).toBe(202);
      } finally {
        await worker.close();
      }
    });

    it('takes only languages that are switched on, and dishes that are there', async () => {
      const [a, b] = [await owner('scope'), await owner('scope-other')];
      const wrong = [
        [{ targetLocales: ['ar', 'fr'] }, 'targetLocales.1'],
        [{ targetLocales: [] }, 'targetLocales'],
        [{ itemIds: [a.item.id, b.item.id] }, 'itemIds.1'],
        [{ categoryIds: [b.category.id] }, 'categoryIds.0'],
        [{ itemIds: [] }, 'itemIds'],
      ] as const;
      for (const [body, path] of wrong) {
        const res = await translate(a, body);
        expect(res.statusCode, path).toBe(400);
        expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', errors: [{ path }] });
      }
      expect((await translate(a, { categoryIds: [a.category.id] })).statusCode).toBe(202);
    });

    it('starts nothing while AI is switched off for the organisation', async () => {
      const a = await owner('translate-off');
      await query(
        `insert into feature_flags (id, key, organization_id, enabled)
         values (gen_random_uuid(), 'ai', $1, false)`,
        [a.orgId],
      );
      const res = await translate(a);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'AI_DISABLED' });
      expect(await audits(a, 'menu.translate')).toEqual([]);
    });
  });

  describe('the mark on a machine’s words', () => {
    const AR = { name: { ar: 'machine' } };

    it('goes when a person changes them, and stays through every other edit', async () => {
      const a = await owner('marks');
      expect(a.item.translationMeta).toEqual({});
      await query(
        `update menu_items set name = '{"en":"Hummus","ar":"حمص"}',
                description = '{"en":"With tahini","ar":"مع طحينة"}',
                translation_meta = '{"name":{"ar":"machine"},"description":{"ar":"machine"}}'
          where id = $1`,
        [a.item.id],
      );
      const patch = async (body: object) => {
        const res = await a.client.patch(`${base(a)}/items/${a.item.id}`, body, key());
        expect(res.statusCode, res.body).toBe(200);
        return res.json<MenuItemView>().translationMeta;
      };
      const both = { ...AR, description: { ar: 'machine' } };
      expect(await patch({ basePriceMinor: 500 })).toEqual(both);
      expect(await patch({ name: { en: 'Hummus Beiruti', ar: 'حمص' } })).toEqual(both);
      expect(await patch({ name: { en: 'Hummus Beiruti', ar: 'حمّص بيروتي' } })).toEqual({
        description: { ar: 'machine' },
      });
      expect(await patch({ description: null })).toEqual({});
    });

    it('also on sizes, categories and option groups', async () => {
      const a = await owner('marks-more');
      const sizes = (small: string, large: string) => [
        { name: { en: 'Small', ar: small }, priceMinor: 300, isDefault: true },
        { name: { en: 'Large', ar: large }, priceMinor: 500, isDefault: false },
      ];
      const variants = async (small: string, large: string) => {
        const res = await a.client.put(
          `${base(a)}/items/${a.item.id}/variants`,
          { variants: sizes(small, large) },
          key(),
        );
        expect(res.statusCode, res.body).toBe(200);
        return res.json<MenuItemView>().translationMeta;
      };
      await variants('صغير', 'كبير');
      await query(
        `update menu_items set translation_meta = '{"variants":{"ar":"machine"}}' where id = $1`,
        [a.item.id],
      );
      // The mark is one for the whole list: it stays until a save leaves nothing as it was.
      expect(await variants('وسط', 'كبير')).toEqual({ variants: { ar: 'machine' } });
      expect(await variants('عادي', 'عائلي')).toEqual({});

      await query(
        `update menu_categories set name = '{"en":"Mezza","ar":"مازة"}', translation_meta = $2
          where id = $1`,
        [a.category.id, AR],
      );
      const category = async (body: object) =>
        (
          await a.client.patch(`${base(a)}/categories/${a.category.id}`, body, key())
        ).json<MenuCategoryView>().translationMeta;
      expect(await category({ isVisible: false })).toEqual(AR);
      expect(await category({ name: { en: 'Mezza', ar: 'المازة' } })).toEqual({});

      const option = (ar: string) => ({
        name: { en: 'Pine nuts', ar },
        priceDeltaMinor: 100,
        isDefault: false,
        isAvailable: true,
        addsAllergens: [],
      });
      const group = await a.make<ModifierGroupView>('modifier-groups', {
        name: { en: 'Extras', ar: 'إضافات' },
        minSelect: 0,
        maxSelect: 1,
        options: [option('صنوبر')],
      });
      expect(group.translationMeta).toEqual({});
      await query('update modifier_groups set translation_meta = $2 where id = $1', [
        group.id,
        { ...AR, options: { ar: 'machine' } },
      ]);
      const change = async (body: object) => {
        const res = await a.client.patch(`${base(a)}/modifier-groups/${group.id}`, body, key());
        expect(res.statusCode, res.body).toBe(200);
        return res.json<ModifierGroupView>().translationMeta;
      };
      expect(await change({ maxSelect: 1, name: { en: 'Extras', ar: 'زيادات' } })).toEqual({
        options: { ar: 'machine' },
      });
      expect(
        await change({
          options: [option('حبّ الصنوبر')],
        }),
      ).toEqual({});
    });
  });

  describe('“Looks right”', () => {
    const accept = (a: Owner, body: object, client = a.client) =>
      client.post(`${base(a)}/translate/accept`, body, key());
    const marksOf = async (table: string, id: string) =>
      (
        await query<{ m: unknown }>(`select translation_meta as m from ${table} where id = $1`, [
          id,
        ])
      )[0]?.m;

    /** A dish whose Arabic and French a machine wrote, two sizes included. */
    async function translated(label: string) {
      const a = await owner(label);
      const res = await a.client.put(
        `${base(a)}/items/${a.item.id}/variants`,
        {
          variants: [
            { name: { en: 'Small', ar: 'صغير' }, priceMinor: 300, isDefault: true },
            { name: { en: 'Large' }, priceMinor: 500, isDefault: false },
          ],
        },
        key(),
      );
      expect(res.statusCode, res.body).toBe(200);
      await query(
        `update menu_items set name = '{"en":"Hummus","ar":"حمص","fr":"Houmous"}',
                description = '{"en":"With tahini","ar":"مع طحينة"}',
                translation_meta = '{"name":{"ar":"machine","fr":"machine"},
                  "description":{"ar":"machine"},"variants":{"ar":"machine"}}'
          where id = $1`,
        [a.item.id],
      );
      return a;
    }
    const DISH = { of: 'item', locale: 'ar' };
    const SEEN = { name: ['حمص'], description: ['مع طحينة'], variants: ['صغير', ''] };

    it('takes the mark off what was read, and touches no word', async () => {
      const a = await translated('right');
      const read = async () =>
        (await a.client.get(`${base(a)}/items/${a.item.id}`)).json<MenuItemView>();
      const { translationMeta: _, updatedAt: __, ...before } = await read();
      const some = { ...DISH, id: a.item.id, seen: { name: SEEN.name } };
      const first = await accept(a, some);
      expect(first.statusCode, first.body).toBe(200);
      const left = {
        name: { fr: 'machine' },
        description: { ar: 'machine' },
        variants: { ar: 'machine' },
      };
      expect(first.json<AcceptedTranslation>()).toEqual({ translationMeta: left });
      const rest = await accept(a, { ...DISH, id: a.item.id, seen: SEEN });
      expect(rest.json()).toEqual({ translationMeta: { name: { fr: 'machine' } } });
      const { translationMeta, updatedAt: ___, ...after } = await read();
      expect(translationMeta).toEqual({ name: { fr: 'machine' } });
      // Nor its version: a diner sees no difference.
      expect(after).toEqual(before);
      // Somebody else pressed it too.
      const again = await accept(a, { ...DISH, id: a.item.id, seen: SEEN });
      expect(again.statusCode).toBe(200);
      expect(await audits(a, 'menu.item.translation_accept')).toEqual([
        {
          before: { translationMeta: { ...left, name: { ar: 'machine', fr: 'machine' } } },
          after: { translationMeta: left },
        },
        {
          before: { translationMeta: left },
          after: { translationMeta: { name: { fr: 'machine' } } },
        },
      ]);
    });

    it('refuses words that are not on the menu any more, and then takes no mark off', async () => {
      const a = await translated('changed');
      const marks = await marksOf('menu_items', a.item.id);
      for (const seen of [
        { ...SEEN, name: ['حمّص'] },
        { ...SEEN, variants: ['صغير'] },
        { ...SEEN, variants: ['', 'صغير'] },
        { ingredients: ['حمص'] },
      ]) {
        const res = await accept(a, { ...DISH, id: a.item.id, seen });
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json()).toMatchObject({ code: 'TRANSLATION_OUT_OF_DATE' });
      }
      for (const seen of [{}, { name: [] }, { price: ['1'] }]) {
        expect((await accept(a, { ...DISH, id: a.item.id, seen })).statusCode).toBe(400);
      }
      expect(await marksOf('menu_items', a.item.id)).toEqual(marks);
      expect(await audits(a, 'menu.item.translation_accept')).toEqual([]);
    });

    it('works for categories and option groups, each in its own restaurant only', async () => {
      const a = await translated('right-more');
      const group = await a.make<ModifierGroupView>('modifier-groups', {
        name: { en: 'Extras' },
        minSelect: 0,
        maxSelect: 1,
        options: [
          {
            name: { en: 'Pine nuts', ar: 'صنوبر' },
            priceDeltaMinor: 100,
            isDefault: false,
            isAvailable: true,
            addsAllergens: [],
          },
        ],
      });
      await query('update modifier_groups set translation_meta = $2 where id = $1', [
        group.id,
        { options: { ar: 'machine' } },
      ]);
      await query(
        `update menu_categories set name = '{"en":"Mezza","ar":"مازة"}', translation_meta = $2
          where id = $1`,
        [a.category.id, { name: { ar: 'machine' } }],
      );
      const bodies = [
        { of: 'category', id: a.category.id, locale: 'ar', seen: { name: ['مازة'] } },
        { of: 'group', id: group.id, locale: 'ar', seen: { options: ['صنوبر'] } },
      ];
      const b = await owner('right-other');
      for (const body of [...bodies, { ...DISH, id: a.item.id, seen: SEEN }]) {
        expect((await accept(b, body)).statusCode).toBe(404);
        expect((await accept(a, body, b.client)).statusCode).toBe(404);
        // An ID of another kind is nothing either.
        const of = body.of === 'item' ? 'group' : 'item';
        expect((await accept(a, { ...body, of })).statusCode).toBe(404);
      }
      for (const body of bodies) {
        const res = await accept(a, body);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toEqual({ translationMeta: {} });
      }
      expect(await marksOf('modifier_groups', group.id)).toEqual({ options: {} });
      expect(await audits(a, 'menu.category.translation_accept')).toHaveLength(1);
      expect(await audits(a, 'menu.modifier_group.translation_accept')).toHaveLength(1);
    });
  });
});
