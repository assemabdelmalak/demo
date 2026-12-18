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
import { type RestaurantDetail, uuidv7 } from '@radd/shared';

import { createApp } from '../src/app.factory';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `settings-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

describe.skipIf(!runtime.ready)('restaurant settings (P2-T01, ADR-037)', () => {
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
    const [user] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
    if (!user) throw new Error('no user row');
    return { client, orgId: created.json<{ id: string }>().id, userId: user.id };
  }

  type Owner = Awaited<ReturnType<typeof owner>>;

  async function restaurant(account: Owner, body: Record<string, unknown> = {}) {
    const slug = nextSlug();
    const res = await account.client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug, ...body },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string; slug: string }>();
  }

  const patch = (account: Owner, id: string, body: unknown, headers = key()) =>
    account.client.patch(`/v1/restaurants/${id}`, body, headers);

  const audits = (action: string, entityId: string) =>
    query<{ before: unknown; after: unknown; actor_id: string; restaurant_id: string }>(
      `select before, after, actor_id, restaurant_id from audit_logs
        where action = $1 and entity_id = $2 order by id`,
      [action, entityId],
    );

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

  it('creates with a default language and currency, and returns every setting', async () => {
    const a = await owner('defaults');
    const created = await restaurant(a, { defaultLocale: 'fr', baseCurrency: 'LBP' });
    const res = await a.client.get(`/v1/restaurants/${created.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: created.id,
      defaultLocale: 'fr',
      enabledLocales: ['en', 'ar', 'fr'],
      baseCurrency: 'LBP',
      showSecondaryCurrency: true,
      lbpRate: 89_500,
      lbpRoundingStep: 5_000,
      lbpRoundingMode: 'nearest',
      taxRateBps: 1_100,
      taxInclusive: true,
      serviceChargeBps: 0,
      serviceChargeLabel: null,
      // A new restaurant is a menu only until the owner turns ordering on (ADR-066).
      orderingMode: 'browse_only',
      groupOrderingEnabled: false,
      lockNewJoinersDefault: false,
      theme: { preset: 'zaatar' },
      menuLayout: 'list',
      openingHours: [],
      timezone: 'Asia/Beirut',
      slugChangedAt: null,
      logoAssetId: null,
      coverAssetId: null,
      logo: null,
      cover: null,
    });
    // AI settings have their own endpoints.
    expect(Object.keys(res.json<object>())).not.toContain('aiSettings');
  });

  it('saves a section, audits only what changed and replays the same key', async () => {
    const a = await owner('charges');
    const { id } = await restaurant(a);
    const headers = key();
    const body = {
      taxRateBps: 900,
      taxInclusive: true,
      serviceChargeBps: 1_000,
      serviceChargeLabel: { en: 'Service', ar: 'خدمة' },
      lbpRoundingStep: 1_000,
      lbpRoundingMode: 'up',
    };
    const res = await patch(a, id, body, headers);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject(body);
    expect(
      await query(
        'select tax_rate_bps, service_charge_bps, lbp_rounding_step from restaurants where id = $1',
        [id],
      ),
    ).toEqual([{ tax_rate_bps: 900, service_charge_bps: 1_000, lbp_rounding_step: 1_000 }]);

    const entries = await audits('restaurant.update', id);
    expect(entries).toEqual([
      {
        before: {
          taxRateBps: 1_100,
          serviceChargeBps: 0,
          serviceChargeLabel: null,
          lbpRoundingStep: 5_000,
          lbpRoundingMode: 'nearest',
        },
        after: {
          taxRateBps: 900,
          serviceChargeBps: 1_000,
          serviceChargeLabel: { en: 'Service', ar: 'خدمة' },
          lbpRoundingStep: 1_000,
          lbpRoundingMode: 'up',
        },
        actor_id: a.userId,
        restaurant_id: id,
      },
    ]);

    const replay = await patch(a, id, body, headers);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(res.json());
    // The same values again, with a new key: nothing changes, nothing is audited.
    const same = await patch(a, id, { ...body, serviceChargeLabel: { ar: 'خدمة', en: 'Service' } });
    expect(same.statusCode).toBe(200);
    expect(await audits('restaurant.update', id)).toHaveLength(1);

    const missingKey = await a.client.patch(`/v1/restaurants/${id}`, { taxRateBps: 800 });
    expect(missingKey.statusCode).toBe(400);
    expect(missingKey.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });

  it('saves the profile, languages, ordering, theme and opening hours', async () => {
    const a = await owner('profile');
    const { id } = await restaurant(a);
    const res = await patch(a, id, {
      description: { en: 'Home cooking', ar: 'طبخ بيتي' },
      city: 'Beirut',
      phone: '01 234 567',
      whatsappNumber: '+961 70 123 456',
      instagramHandle: '@BeitTayta',
      timezone: 'asia/beirut',
      defaultLocale: 'ar',
      enabledLocales: ['ar', 'en'],
      orderingMode: 'staff_entry',
      lockNewJoinersDefault: true,
      theme: { preset: 'sumac', primaryColor: '#AA3355' },
      openingHours: [
        { day: 5, open: '18:00', close: '02:00' },
        { day: 1, open: '12:00', close: '15:00' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      whatsappNumber: '+96170123456',
      instagramHandle: 'beittayta',
      timezone: 'Asia/Beirut',
      defaultLocale: 'ar',
      enabledLocales: ['en', 'ar'],
      orderingMode: 'staff_entry',
      theme: { preset: 'sumac', primaryColor: '#aa3355' },
      openingHours: [
        { day: 1, open: '12:00', close: '15:00' },
        { day: 5, open: '18:00', close: '02:00' },
      ],
    });
    // Clearing an optional field.
    const cleared = await patch(a, id, { phone: null, description: null });
    expect(cleared.json()).toMatchObject({ phone: null, description: null });
  });

  it('saves the menu layout and audits the change (ADR-050)', async () => {
    const a = await owner('layout');
    const { id } = await restaurant(a);
    const res = await patch(a, id, { menuLayout: 'category' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ menuLayout: 'category' });
    expect(await query('select menu_layout from restaurants where id = $1', [id])).toEqual([
      { menu_layout: 'category' },
    ]);
    expect((await a.client.get(`/v1/restaurants/${id}`)).json()).toMatchObject({
      menuLayout: 'category',
    });
    expect(await audits('restaurant.update', id)).toEqual([
      {
        before: { menuLayout: 'list' },
        after: { menuLayout: 'category' },
        actor_id: a.userId,
        restaurant_id: id,
      },
    ]);
    // The same layout again changes and audits nothing.
    expect((await patch(a, id, { menuLayout: 'category' })).statusCode).toBe(200);
    expect(await audits('restaurant.update', id)).toHaveLength(1);
  });

  it('refuses each invalid setting and changes nothing', async () => {
    const a = await owner('invalid');
    const { id } = await restaurant(a, { defaultLocale: 'ar' });
    const before = await query('select * from restaurants where id = $1', [id]);
    for (const [label, body, path] of [
      ['rounding step', { lbpRoundingStep: 2_500 }, 'lbpRoundingStep'],
      ['tax above 30 %', { taxRateBps: 3_001 }, 'taxRateBps'],
      ['negative service', { serviceChargeBps: -1 }, 'serviceChargeBps'],
      ['fractional tax', { taxRateBps: 10.5 }, 'taxRateBps'],
      ['local WhatsApp number', { whatsappNumber: '70 123 456' }, 'whatsappNumber'],
      ['unknown timezone', { timezone: 'Mars/Olympus' }, 'timezone'],
      ['unknown preset', { theme: { preset: 'neon' } }, 'theme.preset'],
      ['unknown menu layout', { menuLayout: 'tabs' }, 'menuLayout'],
      [
        'overlapping hours',
        {
          openingHours: [
            { day: 5, open: '18:00', close: '02:00' },
            { day: 6, open: '01:00', close: '04:00' },
          ],
        },
        'openingHours.1',
      ],
      [
        'default not enabled',
        { defaultLocale: 'fr', enabledLocales: ['en', 'ar'] },
        'enabledLocales',
      ],
      // The saved default is Arabic: dropping it alone is caught on the merged settings.
      ['saved default dropped', { enabledLocales: ['en'] }, 'enabledLocales'],
      ['saved languages miss the default', { defaultLocale: 'fr' }, 'enabledLocales'],
      ['exchange rate', { lbpRate: 90_000 }, '(root)'],
      ['status', { status: 'live' }, '(root)'],
      ['empty', {}, '(root)'],
    ] as const) {
      const res = await patch(a, id, body);
      expect(res.statusCode, label).toBe(400);
      const problem = res.json<{ code: string; errors: { path: string }[] }>();
      expect(problem.code, label).toBe('VALIDATION_FAILED');
      expect(
        problem.errors.map((error) => error.path),
        label,
      ).toContain(path);
    }
    expect(await query('select * from restaurants where id = $1', [id])).toEqual(before);
    expect(await audits('restaurant.update', id)).toEqual([]);
  });

  it('changes the slug once, to a free one', async () => {
    const a = await owner('slug-a');
    const b = await owner('slug-b');
    const mine = await restaurant(a);
    const theirs = await restaurant(b);

    // Saving the current slug is not a change.
    expect((await patch(a, mine.id, { slug: mine.slug.toUpperCase() })).statusCode).toBe(200);
    expect(await query('select slug_changed_at from restaurants where id = $1', [mine.id])).toEqual(
      [{ slug_changed_at: null }],
    );

    // Another organisation's slug: taken, without saying whose.
    const taken = await patch(a, mine.id, { slug: theirs.slug });
    expect(taken.statusCode).toBe(409);
    expect(taken.json()).toMatchObject({ code: 'SLUG_TAKEN' });
    expect(taken.body).not.toContain(b.orgId);
    expect(taken.body).not.toContain(theirs.id);

    const renamed = nextSlug();
    const res = await patch(a, mine.id, { slug: renamed });
    expect(res.statusCode, res.body).toBe(200);
    const detail = res.json<RestaurantDetail>();
    expect(detail.slug).toBe(renamed);
    expect(detail.slugChangedAt).not.toBeNull();
    const [entry] = await audits('restaurant.update', mine.id);
    expect(entry).toMatchObject({
      before: { slug: mine.slug, slugChangedAt: null },
      after: { slug: renamed, slugChangedAt: detail.slugChangedAt },
    });

    const again = await patch(a, mine.id, { slug: nextSlug() });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'SLUG_LOCKED' });
    // Other settings still save, and so does the slug it already has.
    expect((await patch(a, mine.id, { slug: renamed, city: 'Beirut' })).statusCode).toBe(200);

    // The old slug is free again; the new one is not.
    const check = (slug: string) => b.client.get(`/v1/restaurants/slug-availability?slug=${slug}`);
    expect((await check(mine.slug)).json()).toEqual({ slug: mine.slug, available: true });
    expect((await check(renamed)).json()).toEqual({ slug: renamed, available: false });
  });

  it('answers create with SLUG_TAKEN on a slug in use', async () => {
    const a = await owner('create-taken');
    const { slug } = await restaurant(a);
    const res = await a.client.post('/v1/restaurants', { name: { en: 'Copy' }, slug }, key());
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'SLUG_TAKEN' });
  });

  it('checks slug availability across organisations without saying whose', async () => {
    const a = await owner('avail-a');
    const b = await owner('avail-b');
    const { slug, id } = await restaurant(a);
    const res = await b.client.get(`/v1/restaurants/slug-availability?slug=${slug.toUpperCase()}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ slug, available: false });
    expect(res.body).not.toContain(a.orgId);
    expect(res.body).not.toContain(id);
    const free = nextSlug();
    expect((await b.client.get(`/v1/restaurants/slug-availability?slug=${free}`)).json()).toEqual({
      slug: free,
      available: true,
    });
    for (const bad of ['no%20spaces', 'ab', '']) {
      const invalid = await b.client.get(`/v1/restaurants/slug-availability?slug=${bad}`);
      expect(invalid.statusCode, bad).toBe(400);
    }
    // A deleted restaurant keeps its slug.
    await query('update restaurants set deleted_at = now() where id = $1', [id]);
    expect(
      (await b.client.get(`/v1/restaurants/slug-availability?slug=${slug}`)).json(),
    ).toMatchObject({ available: false });
  });

  it('sets the exchange rate: restaurant, history, audit and event together', async () => {
    const a = await owner('rate');
    const { id } = await restaurant(a);
    const headers = key();
    const res = await a.client.put(
      `/v1/restaurants/${id}/exchange-rate`,
      { lbpRate: 90_000 },
      headers,
    );
    expect(res.statusCode, res.body).toBe(200);
    const first = res.json<{
      id: string;
      lbpRate: number;
      effectiveAt: string;
      setByUserId: string;
    }>();
    expect(first).toMatchObject({ lbpRate: 90_000, setByUserId: a.userId });
    expect((await a.client.get(`/v1/restaurants/${id}`)).json()).toMatchObject({
      lbpRate: 90_000,
    });

    // A replay writes nothing more.
    const replay = await a.client.put(
      `/v1/restaurants/${id}/exchange-rate`,
      { lbpRate: 90_000 },
      headers,
    );
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(
      await query('select count(*)::int as n from exchange_rate_history where restaurant_id = $1', [
        id,
      ]),
    ).toEqual([{ n: 1 }]);

    expect(await audits('restaurant.exchange_rate.set', id)).toEqual([
      {
        before: { lbpRate: 89_500 },
        after: { lbpRate: 90_000 },
        actor_id: a.userId,
        restaurant_id: id,
      },
    ]);
    const events = await query<{
      type: string;
      aggregate_id: string;
      room: string[];
      payload: unknown;
    }>(
      `select type, aggregate_id, room, payload from outbox_events
        where organization_id = $1 order by id`,
      [a.orgId],
    );
    expect(events).toEqual([
      {
        type: 'restaurant.settings_changed',
        aggregate_id: id,
        room: [`restaurant:${id}:public`, `restaurant:${id}:staff`],
        payload: { restaurantId: id, fields: ['lbpRate'], lbpRate: 90_000 },
      },
    ]);

    const second = await a.client.put(
      `/v1/restaurants/${id}/exchange-rate`,
      { lbpRate: 91_000 },
      key(),
    );
    expect(second.statusCode).toBe(200);
    const page1 = (await a.client.get(`/v1/restaurants/${id}/exchange-rates?limit=1`)).json<{
      items: { id: string; lbpRate: number }[];
      nextCursor: string | null;
    }>();
    expect(page1.items.map((item) => item.lbpRate)).toEqual([91_000]);
    const page2 = (
      await a.client.get(
        `/v1/restaurants/${id}/exchange-rates?limit=1&cursor=${page1.nextCursor ?? ''}`,
      )
    ).json<{ items: { id: string; lbpRate: number }[]; nextCursor: string | null }>();
    expect(page2).toEqual({
      items: [expect.objectContaining({ id: first.id, lbpRate: 90_000 })],
      nextCursor: null,
    });

    for (const lbpRate of [0, -5, 90_000.5, 10_000_001, '90000']) {
      const bad = await a.client.put(`/v1/restaurants/${id}/exchange-rate`, { lbpRate }, key());
      expect(bad.statusCode, String(lbpRate)).toBe(400);
    }
    // A settings PATCH sends no event: diners see it at the next publish (ADR-037).
    await patch(a, id, { taxRateBps: 800 });
    expect(
      await query('select count(*)::int as n from outbox_events where organization_id = $1', [
        a.orgId,
      ]),
    ).toEqual([{ n: 2 }]);
  });

  /** An asset row as the worker leaves it (P2-T02.b), written past RLS for the test. */
  async function asset(
    orgId: string,
    {
      kind = 'image',
      status = 'ready',
      deleted = false,
    }: { kind?: string; status?: string; deleted?: boolean } = {},
  ): Promise<string> {
    const id = uuidv7();
    const ready = status === 'ready' && kind === 'image';
    await query(
      `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, width,
         height, thumbhash, variants, status, failure_reason, original_filename, deleted_at)
       values ($1, $2, $3, 'radd-private', $4, $5, 1000, $6, $7, $8, $9, $10, $11, 'x', $12)`,
      [
        id,
        orgId,
        kind,
        `uploads/${orgId}/${id}`,
        kind === 'image' ? 'image/jpeg' : 'application/pdf',
        ready ? 800 : null,
        ready ? 600 : null,
        ready ? 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw' : null,
        JSON.stringify(
          ready
            ? [320, 640].flatMap((width) =>
                ['avif', 'webp'].map((format) => ({
                  format,
                  width,
                  key: `${orgId}/${id}/${String(width)}.${format}`,
                  bytes: 100,
                })),
              )
            : [],
        ),
        status,
        status === 'failed' ? 'unreadable' : null,
        deleted ? new Date() : null,
      ],
    );
    return id;
  }

  it('attaches a processed logo and cover, shows them, and removes them', async () => {
    const a = await owner('images');
    const { id } = await restaurant(a);
    const logo = await asset(a.orgId);
    const cover = await asset(a.orgId);

    const res = await patch(a, id, { logoAssetId: logo, coverAssetId: cover });
    expect(res.statusCode, res.body).toBe(200);
    const cdn = testEnv().CDN_PUBLIC_URL.replace(/\/+$/, '');
    expect(res.json()).toMatchObject({
      logoAssetId: logo,
      coverAssetId: cover,
      logo: {
        assetId: logo,
        width: 800,
        height: 600,
        thumbhash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw',
        variants: [
          { format: 'avif', width: 320, url: `${cdn}/${a.orgId}/${logo}/320.avif` },
          { format: 'webp', width: 320, url: `${cdn}/${a.orgId}/${logo}/320.webp` },
          { format: 'avif', width: 640, url: `${cdn}/${a.orgId}/${logo}/640.avif` },
          { format: 'webp', width: 640, url: `${cdn}/${a.orgId}/${logo}/640.webp` },
        ],
      },
      cover: { assetId: cover },
    });
    // The original stays private: no link to the uploads bucket anywhere.
    expect(res.body).not.toContain('uploads/');
    expect((await a.client.get(`/v1/restaurants/${id}`)).json()).toEqual(res.json());
    expect(await audits('restaurant.update', id)).toMatchObject([
      {
        before: { logoAssetId: null, coverAssetId: null },
        after: { logoAssetId: logo, coverAssetId: cover },
      },
    ]);

    // An image deleted later is not shown, rather than shown broken.
    await query('update assets set deleted_at = now() where id = $1', [cover]);
    expect((await a.client.get(`/v1/restaurants/${id}`)).json()).toMatchObject({
      coverAssetId: cover,
      cover: null,
    });

    const removed = await patch(a, id, { logoAssetId: null, coverAssetId: null });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json()).toMatchObject({
      logoAssetId: null,
      coverAssetId: null,
      logo: null,
      cover: null,
    });
  });

  it('refuses a file that is not a processed image of this organisation', async () => {
    const a = await owner('images-refused');
    const b = await owner('images-other');
    const { id } = await restaurant(a);
    const before = await query('select * from restaurants where id = $1', [id]);
    const cases: [string, string, number, string][] = [
      ['still processing', await asset(a.orgId, { status: 'pending' }), 409, 'ASSET_NOT_READY'],
      ['failed', await asset(a.orgId, { status: 'failed' }), 409, 'ASSET_NOT_READY'],
      ['a PDF', await asset(a.orgId, { kind: 'pdf' }), 400, 'VALIDATION_FAILED'],
      ['deleted', await asset(a.orgId, { deleted: true }), 400, 'VALIDATION_FAILED'],
      ['unknown', uuidv7(), 400, 'VALIDATION_FAILED'],
      // Another organisation's image answers exactly like one that does not exist.
      ["another organisation's", await asset(b.orgId), 400, 'VALIDATION_FAILED'],
    ];
    for (const [label, assetId, status, code] of cases) {
      for (const field of ['logoAssetId', 'coverAssetId']) {
        const res = await patch(a, id, { [field]: assetId });
        expect(res.statusCode, `${label} ${field}`).toBe(status);
        const problem = res.json<{ code: string; errors?: { path: string }[] }>();
        expect(problem.code, label).toBe(code);
        if (code === 'VALIDATION_FAILED') {
          expect(problem.errors?.map((error) => error.path)).toEqual([field]);
        }
      }
    }
    const malformed = await patch(a, id, { logoAssetId: 'logo.png' });
    expect(malformed.statusCode).toBe(400);
    expect(await query('select * from restaurants where id = $1', [id])).toEqual(before);
    expect(await audits('restaurant.update', id)).toEqual([]);
  });

  it("never reads or changes another organisation's restaurant", async () => {
    const a = await owner('tenant-a');
    const b = await owner('tenant-b');
    const theirs = await restaurant(b);
    const before = await query('select * from restaurants where id = $1', [theirs.id]);
    for (const res of [
      await a.client.get(`/v1/restaurants/${theirs.id}`),
      await patch(a, theirs.id, { taxRateBps: 0 }),
      await a.client.put(`/v1/restaurants/${theirs.id}/exchange-rate`, { lbpRate: 1 }, key()),
      await a.client.get(`/v1/restaurants/${theirs.id}/exchange-rates`),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(await query('select * from restaurants where id = $1', [theirs.id])).toEqual(before);
    expect(
      await query('select count(*)::int as n from exchange_rate_history where restaurant_id = $1', [
        theirs.id,
      ]),
    ).toEqual([{ n: 0 }]);
  });
});
