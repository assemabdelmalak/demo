import { type NestFastifyApplication } from '@nestjs/platform-fastify';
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
  ALLERGEN_CODES,
  type LocalizedText,
  type MenuDraft,
  type MenuItemList,
  type MenuItemView,
  uuidv7,
} from '@radd/shared';
import { allergenBasisHash } from '@radd/shared/node';

import { createApp } from '../src/app.factory';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `dish-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

describe.skipIf(!runtime.ready)('menu dishes and sizes (P2-T04, ADR-038, ADR-039)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });

  async function owner(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const created = await client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    return { client, orgId: created.json<{ id: string }>().id };
  }

  type Owner = Awaited<ReturnType<typeof owner>>;

  async function restaurant(account: Owner, body: Record<string, unknown> = {}) {
    const res = await account.client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug: nextSlug(), ...body },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  const base = (rid: string) => `/v1/restaurants/${rid}`;

  async function category(account: Owner, rid: string, name: string | LocalizedText = 'Mezze') {
    const res = await account.client.post(
      `${base(rid)}/categories`,
      { name: typeof name === 'string' ? { en: name } : name },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  async function dish(account: Owner, rid: string, body: Record<string, unknown>) {
    const res = await account.client.post(
      `${base(rid)}/items`,
      { name: { en: 'Hummus', ar: 'حمص' }, basePriceMinor: 650, ...body },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return res.json<MenuItemView>();
  }

  async function patch(account: Owner, rid: string, id: string, body: Record<string, unknown>) {
    return account.client.patch(`${base(rid)}/items/${id}`, body, key());
  }

  async function get(account: Owner, rid: string, id: string) {
    const res = await account.client.get(`${base(rid)}/items/${id}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<MenuItemView>();
  }

  const audits = (action: string, entityId: string) =>
    query<{ before: unknown; after: unknown; restaurant_id: string }>(
      `select before, after, restaurant_id from audit_logs
        where action = $1 and entity_id = $2 order by id`,
      [action, entityId],
    );

  /** An image as the worker leaves it (P2-T02.b), written past RLS for the test. */
  async function readyImage(orgId: string): Promise<string> {
    const id = uuidv7();
    await query(
      `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, width,
         height, thumbhash, variants, status, original_filename)
       values ($1, $2, 'image', 'radd-private', $3, 'image/jpeg', 1000, 800, 600,
         'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw', $4, 'ready', 'x')`,
      [
        id,
        orgId,
        `uploads/${orgId}/${id}`,
        JSON.stringify([
          { format: 'webp', width: 320, key: `${orgId}/${id}/320.webp`, bytes: 100 },
        ]),
      ],
    );
    return id;
  }

  /**
   * Sets all 14 statuses and confirms them the way P2-T07 will: the fingerprint is the shared
   * function's, so a mismatch with the API's reconcile would show here.
   */
  async function confirmAllergens(itemId: string, description: LocalizedText | null) {
    await query(
      `update menu_item_allergens
          set status = 'free', status_set_at = now(), confirmed_at = now()
        where item_id = $1`,
      [itemId],
    );
    const hash = allergenBasisHash({
      description,
      ingredients: [],
      modifierGroups: [],
      allergens: ALLERGEN_CODES.map((allergen) => ({
        allergen,
        status: 'free' as const,
        notes: null,
      })),
    });
    await query(
      `update menu_items
          set allergens_confirmed_at = now(), allergens_last_confirmed_at = now(), allergens_need_review = false,
              allergens_basis_hash = $2
        where id = $1`,
      [itemId, hash],
    );
  }

  const confirmed = {
    allergensNeedReview: false,
    allergensConfirmedAt: expect.any(String) as unknown,
  };

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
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
  });

  afterAll(async () => {
    await app.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('adds dishes at the end of their category with 14 unconfirmed allergens, audited and replayable', async () => {
    const a = await owner('create');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const grills = await category(a, rid, 'Grills');
    const photo = await readyImage(a.orgId);

    const body = {
      categoryId: mezze,
      name: { en: 'Hummus', ar: 'حمص' },
      description: { en: 'Chickpeas and tahini' },
      basePriceMinor: 650,
      imageAssetId: photo,
      dietTags: ['vegan', 'vegetarian'],
      itemTags: ['signature', 'new'],
      spiceLevel: 0,
    };
    const headers = key();
    const res = await a.client.post(`${base(rid)}/items`, body, headers);
    expect(res.statusCode, res.body).toBe(201);
    const hummus = res.json<MenuItemView>();
    expect(hummus).toMatchObject({
      categoryId: mezze,
      position: 0,
      basePriceMinor: 650,
      variants: [],
      isAvailable: true,
      isVisible: true,
      availabilitySchedule: null,
      // Tags come back in a fixed order, whatever order they were sent in.
      dietTags: ['vegetarian', 'vegan'],
      itemTags: ['new', 'signature'],
      kitchenStationId: null,
      allergensConfirmedAt: null,
      allergensNeedReview: true,
      contentVersion: 1,
      image: { assetId: photo, width: 800, height: 600 },
    });

    // The same key replays the answer and adds nothing.
    const replay = await a.client.post(`${base(rid)}/items`, body, headers);
    expect(replay.statusCode).toBe(201);
    expect(replay.json<MenuItemView>().id).toBe(hummus.id);

    const moutabal = await dish(a, rid, { categoryId: mezze, name: { en: 'Moutabal' } });
    const kafta = await dish(a, rid, { categoryId: grills, name: { en: 'Kafta' } });
    expect([moutabal.position, kafta.position]).toEqual([1, 0]);

    expect(
      await query(
        `select allergen, status, status_set_at, confirmed_at from menu_item_allergens
          where item_id = $1 order by allergen`,
        [hummus.id],
      ),
    ).toEqual(
      // Postgres sorts an enum in its declared order, which is ALLERGEN_CODES'.
      ALLERGEN_CODES.map((allergen) => ({
        allergen,
        status: 'unknown',
        status_set_at: null,
        confirmed_at: null,
      })),
    );
    expect(await audits('menu.item.create', hummus.id)).toMatchObject([
      { after: { id: hummus.id, basePriceMinor: 650 }, restaurant_id: rid },
    ]);

    const draft = (await a.client.get(`${base(rid)}/menu`)).json<MenuDraft>();
    expect(draft.baseCurrency).toBe('USD');
    expect(draft.items.map((item) => item.id)).toEqual([hummus.id, moutabal.id, kafta.id]);
    expect(draft.categories.map((c) => c.itemCount)).toEqual([2, 1]);
  });

  it('enforces the name, price and size rules (ADR-038)', async () => {
    const a = await owner('rules');
    const rid = await restaurant(a);
    const lbp = await restaurant(a, { baseCurrency: 'LBP', defaultLocale: 'ar' });
    const mezze = await category(a, rid);
    const otherRestaurant = await category(a, lbp, { ar: 'مقبلات' });

    const refused: [string, Record<string, unknown>, string][] = [
      ['no name in the default language', { name: { ar: 'حمص' } }, 'name.en'],
      ['a price of 0', { basePriceMinor: 0 }, 'basePriceMinor'],
      ['no price at all', { basePriceMinor: undefined }, 'basePriceMinor'],
      ['a free dish with a price', { itemTags: ['free'] }, 'basePriceMinor'],
      ['more than $100,000', { basePriceMinor: 10_000_001 }, 'basePriceMinor'],
      ['a fractional price', { basePriceMinor: 6.5 }, 'basePriceMinor'],
      ['a negative price', { basePriceMinor: -650 }, 'basePriceMinor'],
      ['a spice level of 4', { spiceLevel: 4 }, 'spiceLevel'],
      ['a tag twice', { itemTags: ['new', 'new'] }, 'itemTags'],
      ["another restaurant's category", { categoryId: otherRestaurant }, 'categoryId'],
      ['an unknown station', { kitchenStationId: uuidv7() }, 'kitchenStationId'],
      ['an unknown photo', { imageAssetId: uuidv7() }, 'imageAssetId'],
      [
        'two default sizes',
        {
          variants: [
            { name: { en: 'Small' }, priceMinor: 500, isDefault: true },
            { name: { en: 'Large' }, priceMinor: 900, isDefault: true },
          ],
        },
        'variants',
      ],
      [
        'two sizes of one name',
        {
          variants: [
            { name: { en: 'Large' }, priceMinor: 500, isDefault: true },
            { name: { en: ' large ' }, priceMinor: 900, isDefault: false },
          ],
        },
        'variants.1.name.en',
      ],
      [
        'a size of price 0',
        { variants: [{ name: { en: 'Small' }, priceMinor: 0, isDefault: true }] },
        'variants.0.priceMinor',
      ],
      [
        'a size without a name in the default language',
        { variants: [{ name: { ar: 'صغير' }, priceMinor: 500, isDefault: true }] },
        'variants.0.name.en',
      ],
    ];
    for (const [what, change, path] of refused) {
      const res = await a.client.post(
        `${base(rid)}/items`,
        { categoryId: mezze, name: { en: 'Hummus' }, basePriceMinor: 650, ...change },
        key(),
      );
      expect(res.statusCode, what).toBe(400);
      expect(
        res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path),
        what,
      ).toContain(path);
    }
    expect(
      await query('select count(*)::int as n from menu_items where restaurant_id = $1', [rid]),
    ).toEqual([{ n: 0 }]);

    // Free water costs 0; a dish with sizes needs no base price; LBP has its own limit.
    const water = await dish(a, rid, {
      categoryId: mezze,
      name: { en: 'Tap water' },
      basePriceMinor: 0,
      itemTags: ['free'],
    });
    expect(water.basePriceMinor).toBe(0);
    const sized = await dish(a, rid, {
      categoryId: mezze,
      basePriceMinor: undefined,
      variants: [
        { name: { en: 'Small' }, priceMinor: 500, isDefault: false },
        { name: { en: 'Large', ar: 'كبير' }, priceMinor: 900, isDefault: true },
      ],
    });
    expect(sized).toMatchObject({
      basePriceMinor: 0,
      variants: [
        { name: { en: 'Small' }, priceMinor: 500, position: 0, isDefault: false },
        { name: { en: 'Large', ar: 'كبير' }, priceMinor: 900, position: 1, isDefault: true },
      ],
    });
    const lbpDish = await dish(a, lbp, {
      categoryId: otherRestaurant,
      name: { ar: 'حمص' },
      basePriceMinor: 580_000,
    });
    expect(lbpDish.basePriceMinor).toBe(580_000);
  });

  it('audits each changed field before and after, and counts only what diners see', async () => {
    const a = await owner('update');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const grills = await category(a, rid, 'Grills');
    const stationRes = await a.client.post(
      `${base(rid)}/kitchen-stations`,
      { name: { en: 'Cold' } },
      key(),
    );
    const station = stationRes.json<{ id: string }>().id;
    const kafta = await dish(a, rid, { categoryId: grills, name: { en: 'Kafta' } });
    const hummus = await dish(a, rid, { categoryId: mezze });

    const priced = await patch(a, rid, hummus.id, { basePriceMinor: 700 });
    expect(priced.statusCode, priced.body).toBe(200);
    expect(priced.json()).toMatchObject({ basePriceMinor: 700, contentVersion: 2 });
    expect(await audits('menu.item.update', hummus.id)).toEqual([
      expect.objectContaining({ before: { basePriceMinor: 650 }, after: { basePriceMinor: 700 } }),
    ]);

    // An unchanged save writes and audits nothing; neither does the same tags in another order.
    await patch(a, rid, hummus.id, { itemTags: ['signature', 'new'] });
    const unchanged = await patch(a, rid, hummus.id, {
      basePriceMinor: 700,
      name: { ar: 'حمص', en: 'Hummus' },
      itemTags: ['new', 'signature'],
    });
    expect(unchanged.json()).toMatchObject({ contentVersion: 3 });
    expect(await audits('menu.item.update', hummus.id)).toHaveLength(2);

    // The kitchen station is the kitchen's business: audited, but diners see no change.
    const routed = await patch(a, rid, hummus.id, { kitchenStationId: station });
    expect(routed.json()).toMatchObject({ kitchenStationId: station, contentVersion: 3 });

    // A new category puts the dish at its end.
    const moved = await patch(a, rid, hummus.id, { categoryId: grills });
    expect(moved.json()).toMatchObject({ categoryId: grills, position: 1, contentVersion: 4 });
    expect((await audits('menu.item.update', hummus.id)).at(-1)).toMatchObject({
      before: { categoryId: mezze, position: 0 },
      after: { categoryId: grills, position: 1 },
    });
    expect(kafta.position).toBe(0);

    // The price rule holds on every edit.
    for (const [change, path] of [
      [{ basePriceMinor: 0 }, 'basePriceMinor'],
      [{ itemTags: ['free'] }, 'basePriceMinor'],
      [{ name: { en: ' ' } }, 'name.en'],
      [{ categoryId: uuidv7() }, 'categoryId'],
    ] as const) {
      const res = await patch(a, rid, hummus.id, change);
      expect(res.statusCode, JSON.stringify(change)).toBe(400);
      expect(res.json()).toMatchObject({ errors: [{ path }] });
    }
    const free = await patch(a, rid, hummus.id, { itemTags: ['free'], basePriceMinor: 0 });
    expect(free.statusCode, free.body).toBe(200);

    // The 86 switch: audited before and after, a change diners see, a no-op when unchanged.
    const off = await a.client.patch(
      `${base(rid)}/items/${hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json()).toMatchObject({ isAvailable: false, contentVersion: 6 });
    await a.client.patch(
      `${base(rid)}/items/${hummus.id}/availability`,
      { isAvailable: false },
      key(),
    );
    expect(await audits('menu.item.availability', hummus.id)).toEqual([
      expect.objectContaining({ before: { isAvailable: true }, after: { isAvailable: false } }),
    ]);
    expect((await get(a, rid, hummus.id)).contentVersion).toBe(6);
  });

  it('asks for the allergens again when the description changes, and for nothing in AS §3.6', async () => {
    const a = await owner('allergens');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const grills = await category(a, rid, 'Grills');
    const description = { en: 'Chickpeas and tahini', ar: 'حمص بالطحينة' };
    const hummus = await dish(a, rid, { categoryId: mezze, description });
    const other = await dish(a, rid, { categoryId: mezze, name: { en: 'Moutabal' } });
    await confirmAllergens(hummus.id, description);
    expect(await get(a, rid, hummus.id)).toMatchObject(confirmed);

    const photo = await readyImage(a.orgId);
    const keeps: [string, () => Promise<{ statusCode: number; body: string }>][] = [
      ['the name', () => patch(a, rid, hummus.id, { name: { en: 'Hommos' } })],
      ['the price', () => patch(a, rid, hummus.id, { basePriceMinor: 800 })],
      ['the photo', () => patch(a, rid, hummus.id, { imageAssetId: photo })],
      [
        'the tags and visibility',
        () => patch(a, rid, hummus.id, { itemTags: ['new'], isVisible: false }),
      ],
      [
        'the availability',
        () =>
          a.client.patch(
            `${base(rid)}/items/${hummus.id}/availability`,
            { isAvailable: false },
            key(),
          ),
      ],
      [
        'the position',
        () =>
          a.client.put(
            `${base(rid)}/categories/${mezze}/items/order`,
            { ids: [other.id, hummus.id] },
            key(),
          ),
      ],
      [
        'the category',
        () =>
          a.client.post(
            `${base(rid)}/items/bulk`,
            { ids: [hummus.id], action: 'move', categoryId: grills },
            key(),
          ),
      ],
      [
        'the sizes',
        () =>
          a.client.put(
            `${base(rid)}/items/${hummus.id}/variants`,
            {
              variants: [
                { name: { en: 'Small' }, priceMinor: 500, isDefault: true },
                { name: { en: 'Large' }, priceMinor: 900, isDefault: false },
              ],
            },
            key(),
          ),
      ],
      // The same text with its languages in another order is no change.
      [
        'the same description',
        () =>
          patch(a, rid, hummus.id, {
            description: { ar: 'حمص بالطحينة', en: 'Chickpeas and tahini' },
          }),
      ],
    ];
    for (const [what, change] of keeps) {
      const res = await change();
      expect(res.statusCode, `${what}: ${res.body}`).toBeLessThan(300);
      expect(await get(a, rid, hummus.id), what).toMatchObject(confirmed);
    }

    // Any language of the description counts.
    const edited = await patch(a, rid, hummus.id, {
      description: { en: 'Chickpeas and tahini', ar: 'حمص مع طحينة' },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json()).toMatchObject({
      allergensConfirmedAt: null,
      allergensNeedReview: true,
    });
    expect(
      await query(
        `select count(*)::int as n from menu_item_allergens
          where item_id = $1 and confirmed_at is not null`,
        [hummus.id],
      ),
    ).toEqual([{ n: 0 }]);
    expect((await audits('menu.item.update', hummus.id)).at(-1)).toMatchObject({
      before: { allergensNeedReview: false, allergensConfirmedAt: expect.any(String) as unknown },
      after: { allergensNeedReview: true, allergensConfirmedAt: null },
    });
    // The statuses stay as the owner set them; only the confirmation goes.
    expect(
      await query(
        `select count(*)::int as n from menu_item_allergens where item_id = $1 and status = 'free'`,
        [hummus.id],
      ),
    ).toEqual([{ n: 14 }]);

    // Adding a description where there was none clears a confirmation too.
    await confirmAllergens(other.id, null);
    await patch(a, rid, other.id, { description: { en: 'Smoky aubergine' } });
    expect(await get(a, rid, other.id)).toMatchObject({ allergensNeedReview: true });
  });

  it('replaces sizes, keeping the ones it names by ID', async () => {
    const a = await owner('sizes');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const fattoush = await dish(a, rid, {
      categoryId: mezze,
      name: { en: 'Fattoush' },
      basePriceMinor: undefined,
      variants: [
        { name: { en: 'Small' }, priceMinor: 500, isDefault: true },
        { name: { en: 'Large' }, priceMinor: 900, isDefault: false },
      ],
    });
    const other = await dish(a, rid, {
      categoryId: mezze,
      basePriceMinor: undefined,
      variants: [{ name: { en: 'Bowl' }, priceMinor: 700, isDefault: true }],
    });
    const [small, large] = fattoush.variants;
    if (!small || !large) throw new Error('sizes missing');
    const url = `${base(rid)}/items/${fattoush.id}/variants`;

    const res = await a.client.put(
      url,
      {
        variants: [
          { id: large.id, name: { en: 'Large' }, priceMinor: 950, isDefault: true },
          { name: { en: 'Family' }, priceMinor: 1500, isDefault: false },
        ],
      },
      key(),
    );
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json<MenuItemView>();
    expect(after).toMatchObject({
      contentVersion: 2,
      variants: [
        { id: large.id, priceMinor: 950, position: 0, isDefault: true },
        { name: { en: 'Family' }, priceMinor: 1500, position: 1, isDefault: false },
      ],
    });
    // A size left out is deleted softly: an order that names it keeps it.
    expect(
      await query('select deleted_at is not null as gone from menu_item_variants where id = $1', [
        small.id,
      ]),
    ).toEqual([{ gone: true }]);
    expect(await audits('menu.item.variants', fattoush.id)).toMatchObject([
      {
        before: { variants: [{ id: small.id }, { id: large.id }] },
        after: { variants: [{ id: large.id, priceMinor: 950 }, { priceMinor: 1500 }] },
      },
    ]);

    // Sending the list back as it is changes nothing.
    const same = await a.client.put(
      url,
      {
        variants: after.variants.map(({ id, name, priceMinor, isDefault }) => ({
          id,
          name,
          priceMinor,
          isDefault,
        })),
      },
      key(),
    );
    expect(same.json()).toMatchObject({ contentVersion: 2 });
    expect(await audits('menu.item.variants', fattoush.id)).toHaveLength(1);

    // A size of another dish, or one already deleted, is not this dish's.
    for (const id of [other.variants[0]?.id, small.id]) {
      const bad = await a.client.put(
        url,
        { variants: [{ id, name: { en: 'Large' }, priceMinor: 900, isDefault: true }] },
        key(),
      );
      expect(bad.statusCode).toBe(400);
      expect(bad.json()).toMatchObject({ errors: [{ path: 'variants.0.id' }] });
    }

    // Back to one price: the base price must then follow the price rule.
    const none = await a.client.put(url, { variants: [] }, key());
    expect(none.statusCode).toBe(400);
    expect(none.json()).toMatchObject({ errors: [{ path: 'basePriceMinor' }] });
    await patch(a, rid, fattoush.id, { basePriceMinor: 800 });
    const single = await a.client.put(url, { variants: [] }, key());
    expect(single.statusCode, single.body).toBe(200);
    expect(single.json()).toMatchObject({ basePriceMinor: 800, variants: [] });
  });

  it('saves the fields and the sizes of a dish in one edit, the price rule on the result', async () => {
    const a = await owner('one-save');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const lemonade = await dish(a, rid, {
      categoryId: mezze,
      name: { en: 'Lemonade' },
      basePriceMinor: undefined,
      variants: [
        { name: { en: 'Glass' }, priceMinor: 300, isDefault: true },
        { name: { en: 'Jug' }, priceMinor: 900, isDefault: false },
      ],
    });
    const [glass, jug] = lemonade.variants;
    if (!glass || !jug) throw new Error('sizes missing');

    // One save renames the dish and changes a size; one audit entry holds both.
    const edited = await patch(a, rid, lemonade.id, {
      name: { en: 'Fresh lemonade' },
      variants: [
        { id: glass.id, name: { en: 'Glass' }, priceMinor: 350, isDefault: true },
        { id: jug.id, name: { en: 'Jug' }, priceMinor: 900, isDefault: false },
      ],
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json()).toMatchObject({
      name: { en: 'Fresh lemonade' },
      contentVersion: 2,
      variants: [{ id: glass.id, priceMinor: 350 }, { id: jug.id }],
    });
    expect(await audits('menu.item.update', lemonade.id)).toEqual([
      expect.objectContaining({
        before: expect.objectContaining({
          name: { en: 'Lemonade' },
          variants: [expect.objectContaining({ priceMinor: 300 }), expect.anything()],
        }) as unknown,
        after: expect.objectContaining({
          name: { en: 'Fresh lemonade' },
          variants: [expect.objectContaining({ priceMinor: 350 }), expect.anything()],
        }) as unknown,
      }),
    ]);

    // Sending the same sizes back changes nothing.
    const same = await patch(a, rid, lemonade.id, {
      variants: [
        { id: glass.id, name: { en: 'Glass' }, priceMinor: 350, isDefault: true },
        { id: jug.id, name: { en: 'Jug' }, priceMinor: 900, isDefault: false },
      ],
    });
    expect(same.json()).toMatchObject({ contentVersion: 2 });
    expect(await audits('menu.item.update', lemonade.id)).toHaveLength(1);

    // Tagging it free while it still had priced sizes is refused; free with no sizes and a
    // price of 0, in the same save, is accepted. Two separate saves could not get there.
    const refused = await patch(a, rid, lemonade.id, { itemTags: ['free'] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([
      'variants.0.priceMinor',
      'variants.1.priceMinor',
    ]);
    const free = await patch(a, rid, lemonade.id, {
      itemTags: ['free'],
      basePriceMinor: 0,
      variants: [],
    });
    expect(free.statusCode, free.body).toBe(200);
    expect(free.json()).toMatchObject({ itemTags: ['free'], basePriceMinor: 0, variants: [] });

    // The size rules and the sizes' IDs are checked as on their own route.
    for (const [variants, path] of [
      [[{ name: { en: 'Glass' }, priceMinor: 0, isDefault: false }], 'variants'],
      [[{ id: glass.id, name: { en: 'Glass' }, priceMinor: 0, isDefault: true }], 'variants.0.id'],
    ] as const) {
      const res = await patch(a, rid, lemonade.id, { variants });
      expect(res.statusCode, JSON.stringify(variants)).toBe(400);
      expect(res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toContain(path);
    }
  });

  it('keeps a new order of a category and refuses one made from an out-of-date list', async () => {
    const a = await owner('order');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const [one, two, three] = [
      await dish(a, rid, { categoryId: mezze, name: { en: 'One' } }),
      await dish(a, rid, { categoryId: mezze, name: { en: 'Two' } }),
      await dish(a, rid, { categoryId: mezze, name: { en: 'Three' } }),
    ];
    const url = `${base(rid)}/categories/${mezze}/items/order`;

    const res = await a.client.put(url, { ids: [three.id, one.id, two.id] }, key());
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MenuItemList>().items.map((item) => [item.id, item.position])).toEqual([
      [three.id, 0],
      [one.id, 1],
      [two.id, 2],
    ]);
    expect(await audits('menu.item.reorder', mezze)).toMatchObject([
      { before: { ids: [one.id, two.id, three.id] }, after: { ids: [three.id, one.id, two.id] } },
    ]);
    // Reordering changes no dish's own content.
    expect((await get(a, rid, one.id)).contentVersion).toBe(1);

    const stale = await a.client.put(url, { ids: [one.id, two.id] }, key());
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'ORDER_OUT_OF_DATE' });
    const unknown = await a.client.put(
      `${base(rid)}/categories/${uuidv7()}/items/order`,
      { ids: [one.id] },
      key(),
    );
    expect(unknown.statusCode).toBe(404);
  });

  it('hides, shows, 86es and moves dishes in bulk, auditing each one that changed', async () => {
    const a = await owner('bulk');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const grills = await category(a, rid, 'Grills');
    const hummus = await dish(a, rid, { categoryId: mezze });
    const moutabal = await dish(a, rid, { categoryId: mezze, name: { en: 'Moutabal' } });
    const kafta = await dish(a, rid, { categoryId: grills, name: { en: 'Kafta' } });
    const bulk = (body: Record<string, unknown>) =>
      a.client.post(`${base(rid)}/items/bulk`, body, key());

    const hidden = await bulk({ ids: [hummus.id, moutabal.id], action: 'hide' });
    expect(hidden.statusCode, hidden.body).toBe(200);
    expect(hidden.json<MenuItemList>().items).toMatchObject([
      { id: hummus.id, isVisible: false, contentVersion: 2 },
      { id: moutabal.id, isVisible: false, contentVersion: 2 },
    ]);
    // Already hidden: nothing changes, nothing more is audited.
    await bulk({ ids: [hummus.id], action: 'hide' });
    expect(await audits('menu.item.update', hummus.id)).toEqual([
      expect.objectContaining({ before: { isVisible: true }, after: { isVisible: false } }),
    ]);
    await bulk({ ids: [hummus.id], action: 'show' });
    expect((await get(a, rid, hummus.id)).isVisible).toBe(true);

    await bulk({ ids: [moutabal.id, kafta.id], action: '86' });
    expect(await audits('menu.item.availability', kafta.id)).toEqual([
      expect.objectContaining({ before: { isAvailable: true }, after: { isAvailable: false } }),
    ]);
    await bulk({ ids: [kafta.id], action: 'un86' });
    expect((await get(a, rid, kafta.id)).isAvailable).toBe(true);

    // Moving: in the order given, to the end; a dish already there stays where it is.
    const moved = await bulk({
      ids: [moutabal.id, kafta.id, hummus.id],
      action: 'move',
      categoryId: grills,
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(
      moved.json<MenuItemList>().items.map((item) => [item.id, item.categoryId, item.position]),
    ).toEqual([
      [kafta.id, grills, 0],
      [moutabal.id, grills, 1],
      [hummus.id, grills, 2],
    ]);
    expect((await audits('menu.item.update', moutabal.id)).at(-1)).toMatchObject({
      before: { categoryId: mezze, position: 1 },
      after: { categoryId: grills, position: 1 },
    });
    expect(
      (await audits('menu.item.update', kafta.id)).filter(
        (entry) => (entry.after as { categoryId?: string }).categoryId,
      ),
    ).toHaveLength(0);

    for (const [body, path] of [
      [{ ids: [hummus.id], action: 'move' }, 'categoryId'],
      [{ ids: [hummus.id], action: 'hide', categoryId: grills }, 'categoryId'],
      [{ ids: [hummus.id], action: 'move', categoryId: uuidv7() }, 'categoryId'],
      [{ ids: [hummus.id, uuidv7()], action: 'hide' }, 'ids.1'],
      [{ ids: [hummus.id, hummus.id], action: 'hide' }, 'ids'],
    ] as const) {
      const res = await bulk(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json()).toMatchObject({ errors: [{ path }] });
    }
  });

  it('deletes a dish softly', async () => {
    const a = await owner('delete');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const hummus = await dish(a, rid, { categoryId: mezze });

    const res = await a.client.delete(`${base(rid)}/items/${hummus.id}`, key());
    expect(res.statusCode, res.body).toBe(204);
    expect((await a.client.get(`${base(rid)}/items/${hummus.id}`)).statusCode).toBe(404);
    expect((await a.client.get(`${base(rid)}/menu`)).json<MenuDraft>().items).toEqual([]);
    expect(await audits('menu.item.delete', hummus.id)).toMatchObject([
      { before: { id: hummus.id }, after: null },
    ]);
    expect(
      await query('select deleted_at is not null as gone from menu_items where id = $1', [
        hummus.id,
      ]),
    ).toEqual([{ gone: true }]);
    expect((await a.client.delete(`${base(rid)}/items/${hummus.id}`, key())).statusCode).toBe(404);
  });

  it('answers 404 for every dish of another organisation and changes nothing', async () => {
    const a = await owner('tenant-a');
    const b = await owner('tenant-b');
    const ridA = await restaurant(a);
    const ridB = await restaurant(b);
    const mezzeA = await category(a, ridA);
    const mezzeB = await category(b, ridB);
    const theirs = await dish(b, ridB, { categoryId: mezzeB });
    const ours = await dish(a, ridA, { categoryId: mezzeA });
    const variants = { variants: [] };

    for (const rid of [ridA, ridB]) {
      const item = `${base(rid)}/items/${theirs.id}`;
      for (const res of [
        await a.client.get(item),
        await a.client.patch(item, { basePriceMinor: 1 }, key()),
        await a.client.delete(item, key()),
        await a.client.put(`${item}/variants`, variants, key()),
        await a.client.patch(`${item}/availability`, { isAvailable: false }, key()),
      ]) {
        expect(res.statusCode, res.body).toBe(404);
      }
    }
    expect(
      (
        await a.client.put(
          `${base(ridA)}/categories/${mezzeB}/items/order`,
          { ids: [theirs.id] },
          key(),
        )
      ).statusCode,
    ).toBe(404);
    const bulk = await a.client.post(
      `${base(ridA)}/items/bulk`,
      { ids: [ours.id, theirs.id], action: '86' },
      key(),
    );
    expect(bulk.statusCode).toBe(400);
    const intoTheirs = await a.client.post(
      `${base(ridA)}/items`,
      { categoryId: mezzeB, name: { en: 'Hummus' }, basePriceMinor: 650 },
      key(),
    );
    expect(intoTheirs.statusCode).toBe(400);
    expect(intoTheirs.json()).toMatchObject({ errors: [{ path: 'categoryId' }] });
    const theirPhoto = await readyImage(b.orgId);
    const photo = await patch(a, ridA, ours.id, { imageAssetId: theirPhoto });
    expect(photo.statusCode).toBe(400);

    expect(await get(b, ridB, theirs.id)).toMatchObject({
      basePriceMinor: 650,
      isAvailable: true,
      contentVersion: 1,
    });
    expect(await get(a, ridA, ours.id)).toMatchObject({ isAvailable: true, image: null });
  });

  it('requires an idempotency key on every dish change', async () => {
    const a = await owner('keys');
    const rid = await restaurant(a);
    const mezze = await category(a, rid);
    const hummus = await dish(a, rid, { categoryId: mezze });
    for (const res of [
      await a.client.post(`${base(rid)}/items`, {
        categoryId: mezze,
        name: { en: 'X' },
        basePriceMinor: 650,
      }),
      await a.client.patch(`${base(rid)}/items/${hummus.id}`, { basePriceMinor: 700 }),
      await a.client.patch(`${base(rid)}/items/${hummus.id}/availability`, {
        isAvailable: false,
      }),
      await a.client.post(`${base(rid)}/items/bulk`, { ids: [hummus.id], action: 'hide' }),
    ]) {
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    }
  });
});
