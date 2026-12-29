import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Redis } from 'ioredis';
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
  type AssetFailureReason,
  type AssetKind,
  type Currency,
  type CurrentImport,
  IMPORT_DAILY_PAGES,
  IMPORT_KEEP_DAYS,
  IMPORT_MAX_DRAFT_DISHES,
  IMPORT_MAX_PAGES,
  type ImportDraftChange,
  type ImportDraftView,
  type ImportedDish,
  type ImportedPage,
  type ImportPageLink,
  type ImportStatus,
  type ImportView,
  type LocalizedText,
  type MenuCategoryView,
  type MenuItemView,
  menuLookup,
  menuPageKey,
  mergePages,
  type ModifierGroupView,
  printedPriceMinor,
  uuidv7,
} from '@radd/shared';
import { MemoryObjectStorage } from '@radd/storage';

import { createApp } from '../src/app.factory';
import { QueueProducer } from '../src/queues/queue-producer';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';
const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!runtime.ready)('menu imports: files and jobs (P6-T02.a, ADR-076)', () => {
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
    const slug = `imports-${String(Date.now()).slice(-6)}-${String(slugs)}`;
    const res = await client.post('/v1/restaurants', { name: { en: slug }, slug }, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>().id;
  }

  async function owner(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const created = await client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    const orgId = created.json<{ id: string }>().id;
    return { client, orgId, rid: await restaurant(client) };
  }
  type Owner = Awaited<ReturnType<typeof owner>>;

  interface FileOptions {
    kind?: AssetKind;
    mime?: string;
    pages?: number | null;
    status?: 'pending' | 'ready' | 'failed';
    reason?: AssetFailureReason;
  }

  /** A file as the worker leaves it: uploaded, checked and counted. */
  async function file(a: Owner, options: FileOptions = {}): Promise<string> {
    const { kind = 'menu_page', mime = 'image/jpeg', status = 'ready', pages = 1 } = options;
    const id = uuidv7();
    const photo = kind === 'menu_page' && status === 'ready';
    await query(
      `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, width, height,
                           status, failure_reason, page_count, original_filename)
       values ($1, $2, $3, 'radd-private', $4, $5, 1000, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        a.orgId,
        kind,
        photo ? menuPageKey(a.orgId, id) : `uploads/${a.orgId}/${id}`,
        mime,
        photo ? 1932 : null,
        photo ? 2576 : null,
        status,
        options.reason ?? null,
        status === 'ready' ? pages : null,
        `${id.slice(-4)}.jpg`,
      ],
    );
    return id;
  }
  const csv = (a: Owner, pages: number) =>
    file(a, { kind: 'spreadsheet', mime: 'text/csv', pages });
  const photos = (a: Owner, count: number) =>
    Promise.all(Array.from({ length: count }, () => file(a)));

  const start = (a: Owner, assetIds: string[], rid = a.rid, options?: Record<string, unknown>) =>
    a.client.post(
      `/v1/restaurants/${rid}/imports`,
      { assetIds, ...(options ? { options } : {}) },
      key(),
    );
  async function started(a: Owner, assetIds: string[], rid = a.rid): Promise<ImportView> {
    const res = await start(a, assetIds, rid);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<ImportView>();
  }
  const base = (a: Owner, importId: string, rid = a.rid) =>
    `/v1/restaurants/${rid}/imports/${importId}`;
  const cancel = (a: Owner, importId: string) =>
    a.client.post(`${base(a, importId)}/cancel`, undefined, key());
  const setStatus = (importId: string, status: ImportStatus) =>
    query('update import_jobs set status = $2 where id = $1', [importId, status]);
  const importsOf = (a: Owner) =>
    query('select id from import_jobs where organization_id = $1', [a.orgId]);

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 4 });
    app = await createApp(env(), options);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 180_000);

  const options = {
    mailer,
    storage: new MemoryObjectStorage(),
    auth: { rateLimit: false, codeRequestLimit: false },
  } as const;
  const env = (overrides: Record<string, string> = {}) =>
    testEnv({
      DATABASE_URL: database.urls.runtime,
      DATABASE_URL_ADMIN: database.urls.admin,
      REDIS_URL: valkey.url,
      CONSOLE_PUBLIC_URL: CONSOLE,
      ...overrides,
    });

  afterAll(async () => {
    await app.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('starts an import: its pages in the order of the files, one job each', async () => {
    const a = await owner('start');
    const [second, first] = await photos(a, 2);
    if (!first || !second) throw new Error('no files');
    const table = await csv(a, 3);
    const res = await start(a, [first, table, second], a.rid, { currencyHint: 'LBP' });
    expect(res.statusCode, res.body).toBe(201);
    const view = res.json<ImportView>();
    expect(view).toMatchObject({
      status: 'queued',
      options: { targetLocales: ['ar', 'en'], currencyHint: 'LBP' },
      progress: { pagesTotal: 5, pagesDone: 0 },
      stage: null,
      failure: null,
      filesDeleted: false,
    });
    expect(view.pages.map((page) => [page.number, page.source, page.filename])).toEqual([
      [1, 'photo', `${first.slice(-4)}.jpg`],
      [2, 'table', `${table.slice(-4)}.jpg`],
      [3, 'table', `${table.slice(-4)}.jpg`],
      [4, 'table', `${table.slice(-4)}.jpg`],
      [5, 'photo', `${second.slice(-4)}.jpg`],
    ]);
    expect(view.pages[0]).toMatchObject({
      status: 'queued',
      failure: null,
      width: 1932,
      height: 2576,
    });
    const kept = Date.parse(view.deleteFilesAt) - Date.now();
    expect(kept).toBeGreaterThan((IMPORT_KEEP_DAYS - 1) * DAY);
    expect(kept).toBeLessThan((IMPORT_KEEP_DAYS + 1) * DAY);

    expect((await a.client.get(base(a, view.id))).json()).toEqual(view);

    const queue = app.get(QueueProducer).queue('import.extract');
    for (const page of view.pages) {
      const job = await queue.getJob(`import-page-${page.id}`);
      expect(job?.data).toEqual({ organizationId: a.orgId, importId: view.id, pageId: page.id });
      // Long enough for a busy AI service to come back.
      expect(job?.opts).toMatchObject({ attempts: 4, backoff: { delay: 10_000 } });
    }
    const audits = await query<{ action: string; restaurant_id: string; after: unknown }>(
      'select action, restaurant_id, after from audit_logs where entity_id = $1',
      [view.id],
    );
    expect(audits).toEqual([
      {
        action: 'import.create',
        restaurant_id: a.rid,
        after: {
          files: 3,
          pages: 5,
          options: { targetLocales: ['ar', 'en'], currencyHint: 'LBP' },
        },
      },
    ]);
    const usage = await query<{ import_pages: number }>(
      'select import_pages from usage_counters where organization_id = $1',
      [a.orgId],
    );
    expect(usage).toEqual([{ import_pages: 5 }]);
  });

  it('says how far the reading is, and why a page or the import failed', async () => {
    const a = await owner('reading');
    const view = (await start(a, await photos(a, 2))).json<ImportView>();
    const read = async () => (await a.client.get(base(a, view.id))).json<ImportView>();
    await query(
      `update import_jobs set status = 'processing',
              progress = '{"stage":"reading","pagesDone":1,"pagesTotal":2}' where id = $1`,
      [view.id],
    );
    await query(
      `update import_job_pages set status = 'failed', error = '{"reason":"unreadable","detail":"refusal"}'
        where id = $1`,
      [view.pages[0]?.id],
    );
    const running = await read();
    expect(running).toMatchObject({
      status: 'processing',
      stage: 'reading',
      failure: null,
      progress: { pagesDone: 1, pagesTotal: 2 },
      pages: [{ failure: 'unreadable' }, { failure: null }],
    });
    // The technical detail stays in the database.
    expect(JSON.stringify(running)).not.toContain('refusal');
    await query(
      `update import_jobs set status = 'failed', error = '{"reason":"ai_limit_reached"}' where id = $1`,
      [view.id],
    );
    expect(await read()).toMatchObject({
      status: 'failed',
      stage: null,
      failure: 'ai_limit_reached',
    });
    // It is over: the restaurant can start another.
    expect((await start(a, await photos(a, 1))).statusCode).toBe(201);
  });

  it('makes one import of a request sent twice', async () => {
    const a = await owner('replay');
    const headers = key();
    const body = { assetIds: await photos(a, 1) };
    const path = `/v1/restaurants/${a.rid}/imports`;
    const first = await a.client.post(path, body, headers);
    const again = await a.client.post(path, body, headers);
    expect(first.statusCode, first.body).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect(await importsOf(a)).toHaveLength(1);
  });

  it('has one open import for a restaurant, a draft waiting for review included', async () => {
    const a = await owner('one');
    const [one, two, three] = (await photos(a, 3)) as [string, string, string];
    const open = await started(a, [one]);
    for (const status of ['queued', 'processing', 'needs_review'] as const) {
      await setStatus(open.id, status);
      const res = await start(a, [two]);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'IMPORT_IN_PROGRESS', importId: open.id });
    }
    // Another restaurant of the same owner has its own.
    const other = await restaurant(a.client);
    await started(a, [two], other);
    await setStatus(open.id, 'applied');
    await started(a, [three]);
  });

  it('lets one of several starts at the same moment through', async () => {
    const a = await owner('race');
    const files = await photos(a, 5);
    const answers = await Promise.all(files.map((id) => start(a, [id])));
    expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await importsOf(a)).toHaveLength(1);
    // The database says no as well, should the API ever forget to ask.
    await expect(
      query(
        `insert into import_jobs (id, organization_id, restaurant_id, source_asset_ids, options)
         values (gen_random_uuid(), $1, $2, '{}', '{}')`,
        [a.orgId, a.rid],
      ),
    ).rejects.toThrow(/import_jobs_one_open_uq/);
  });

  it('gives a file to one import only, also when two restaurants ask at once', async () => {
    const a = await owner('file');
    const other = await restaurant(a.client);
    const [shared] = (await photos(a, 1)) as [string];
    const answers = await Promise.all([start(a, [shared]), start(a, [shared], other)]);
    expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 400]);
    const refused = answers.find((res) => res.statusCode === 400);
    expect(refused?.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ path: 'assetIds.0' }],
    });
  });

  it(`takes ${String(IMPORT_MAX_PAGES)} pages and refuses one more`, async () => {
    const a = await owner('pages');
    const most = await photos(a, IMPORT_MAX_PAGES - 2);
    const res = await start(a, [...most, await csv(a, 3)]);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'IMPORT_TOO_MANY_PAGES',
      pages: IMPORT_MAX_PAGES + 1,
      limit: IMPORT_MAX_PAGES,
    });
    expect((await start(a, await photos(a, IMPORT_MAX_PAGES + 1))).statusCode).toBe(400);
    const view = await started(a, [...most, await csv(a, 2)]);
    expect(view.pages).toHaveLength(IMPORT_MAX_PAGES);
  });

  it(`takes ${String(IMPORT_DAILY_PAGES)} pages a day for an organisation and refuses one more`, async () => {
    const a = await owner('day');
    const rids = [a.rid, await restaurant(a.client), await restaurant(a.client)] as const;
    // 30 + 29 pages, then two restaurants with a page each at the same moment: one fits.
    const first = await started(a, [await csv(a, 30)], rids[0]);
    const second = await started(a, [await csv(a, 29)], rids[1]);
    await cancel(a, first.id);
    const [x, y] = (await photos(a, 2)) as [string, string];
    const answers = await Promise.all([start(a, [x], rids[0]), start(a, [y], rids[2])]);
    expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 409]);
    const refused = answers.find((res) => res.statusCode === 409);
    expect(refused?.json()).toMatchObject({
      code: 'IMPORT_DAILY_LIMIT',
      usedPages: IMPORT_DAILY_PAGES,
      limit: IMPORT_DAILY_PAGES,
    });
    // What was refused is not counted.
    expect(
      await query('select import_pages from usage_counters where organization_id = $1', [a.orgId]),
    ).toEqual([{ import_pages: IMPORT_DAILY_PAGES }]);

    // A day later the older pages no longer count.
    await query(`update import_jobs set created_at = now() - interval '25 hours' where id = $1`, [
      second.id,
    ]);
    const free = answers[0].statusCode === 409 ? ([x, rids[0]] as const) : ([y, rids[2]] as const);
    await started(a, [free[0]], free[1]);
  });

  it('refuses files that are not a menu’s, not ready or not theirs', async () => {
    const a = await owner('files');
    const b = await owner('files-b');
    const good = await file(a);
    const invalid: [string, string][] = [
      ['a dish photo', await file(a, { kind: 'image' })],
      ['a PDF', await file(a, { kind: 'pdf', mime: 'application/pdf', pages: null })],
      [
        'an Excel file',
        await file(a, {
          kind: 'spreadsheet',
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          pages: null,
        }),
      ],
      ['another organisation’s page', await file(b)],
      ['no file at all', uuidv7()],
    ];
    const deleted = await file(a);
    await query('update assets set deleted_at = now() where id = $1', [deleted]);
    invalid.push(['a deleted page', deleted]);
    for (const [name, id] of invalid) {
      const res = await start(a, [good, id]);
      expect(res.statusCode, name).toBe(400);
      expect(res.json(), name).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ path: 'assetIds.1' }],
      });
    }
    for (const [status, reason] of [
      ['pending', undefined],
      ['failed', 'too_small'],
    ] as const) {
      const id = await file(a, { status, ...(reason ? { reason } : {}) });
      const res = await start(a, [good, id]);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: 'ASSET_NOT_READY',
        fileStatus: status,
        assetId: id,
      });
    }
    expect(await importsOf(a)).toEqual([]);
    await started(a, [good]);
  });

  it('shows an import and its pages to its own restaurant only', async () => {
    const a = await owner('mine');
    const b = await owner('theirs');
    const view = await started(a, [await file(a)]);
    const page = view.pages[0]?.id ?? '';
    const sibling = await restaurant(a.client);
    for (const [client, rid] of [
      [b.client, a.rid],
      [b.client, b.rid],
      [a.client, sibling],
    ] as const) {
      const path = `/v1/restaurants/${rid}/imports/${view.id}`;
      expect((await client.get(path)).statusCode).toBe(404);
      expect((await client.get(`${path}/pages/${page}/link`)).statusCode).toBe(404);
      expect((await client.post(`${path}/cancel`, undefined, key())).statusCode).toBe(404);
    }
    const read = await a.client.get(base(a, view.id));
    expect(read.json()).toMatchObject({ status: 'queued' });
  });

  it('says what the import page opens with: the open import, the pages left, whether AI is on', async () => {
    const a = await owner('current');
    const b = await owner('current-other');
    const current = async (who: Owner = a, rid = who.rid) => {
      const res = await who.client.get(`/v1/restaurants/${rid}/imports/current`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<CurrentImport>();
    };
    expect(await current()).toEqual({
      aiOn: true,
      pagesLeft: IMPORT_DAILY_PAGES,
      import: null,
      applied: null,
    });

    const view = await started(a, [await csv(a, 4)]);
    expect(await current()).toEqual({ aiOn: true, pagesLeft: 56, import: view, applied: null });
    // The day's pages are the organisation's, the import is the restaurant's.
    const sibling = await restaurant(a.client);
    expect(await current(a, sibling)).toMatchObject({ pagesLeft: 56, import: null });
    expect(await current(b)).toMatchObject({ pagesLeft: IMPORT_DAILY_PAGES, import: null });
    expect((await b.client.get(`/v1/restaurants/${a.rid}/imports/current`)).statusCode).toBe(404);

    // One that failed stays, to say why; one that is applied, cancelled or deleted does not.
    await query(`update import_jobs set status = 'failed', error = $2 where id = $1`, [
      view.id,
      { reason: 'no_page_read' },
    ]);
    expect((await current()).import).toMatchObject({ status: 'failed', failure: 'no_page_read' });
    await setStatus(view.id, 'applied');
    expect(await current()).toMatchObject({ import: null, applied: { importId: view.id } });
    await setStatus(view.id, 'needs_review');
    expect((await current()).import).toMatchObject({ id: view.id, status: 'needs_review' });
    await query('update import_jobs set files_deleted_at = now() where id = $1', [view.id]);
    expect((await current()).import).toBeNull();

    // A cancelled import after a failed one: the old failure is not told again.
    await query(`update import_jobs set status = 'failed', files_deleted_at = null where id = $1`, [
      view.id,
    ]);
    const second = await started(a, [await file(a)]);
    expect((await current()).import?.id).toBe(second.id);
    expect((await cancel(a, second.id)).statusCode).toBe(200);
    expect(await current()).toMatchObject({ pagesLeft: 55, import: null });

    await query(
      `insert into feature_flags (id, key, organization_id, enabled)
       values (gen_random_uuid(), 'ai', $1, false)`,
      [a.orgId],
    );
    expect(await current()).toMatchObject({ aiOn: false });
    expect(await current(b)).toMatchObject({ aiOn: true });
  });

  it('links to the clean copy of a photo for ten minutes, and to nothing else', async () => {
    const a = await owner('link');
    const photo = await file(a);
    const view = await started(a, [photo, await csv(a, 1)]);
    const [picture, table] = view.pages.map((page) => `${base(a, view.id)}/pages/${page.id}/link`);
    if (!picture || !table) throw new Error('no pages');
    const res = await a.client.get(picture);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const link = res.json<ImportPageLink>();
    expect(link.url).toBe(`memory://radd-private/${menuPageKey(a.orgId, photo)}`);
    const minutes = (Date.parse(link.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);

    expect((await a.client.get(table)).statusCode).toBe(404);
    expect((await a.client.get(`${base(a, view.id)}/pages/${uuidv7()}/link`)).statusCode).toBe(404);
    // A page of another import is not reached through this one.
    const other = await owner('link-b');
    const theirs = await started(other, [await file(other)]);
    const foreign = `${base(a, view.id)}/pages/${theirs.pages[0]?.id ?? ''}/link`;
    expect((await a.client.get(foreign)).statusCode).toBe(404);

    await query('update import_jobs set files_deleted_at = now() where id = $1', [view.id]);
    const gone = await a.client.get(picture);
    expect(gone.statusCode).toBe(410);
    expect((await a.client.get(base(a, view.id))).json()).toMatchObject({ filesDeleted: true });
  });

  it('cancels until the dishes are applied, twice if asked, and keeps the files 30 days more', async () => {
    const a = await owner('cancel');
    const view = await started(a, [await file(a)]);
    await query(`update import_jobs set delete_files_at = now() + interval '1 day' where id = $1`, [
      view.id,
    ]);
    const res = await cancel(a, view.id);
    expect(res.statusCode, res.body).toBe(200);
    const cancelled = res.json<ImportView>();
    expect(cancelled.status).toBe('cancelled');
    expect(Date.parse(cancelled.deleteFilesAt) - Date.now()).toBeGreaterThan(29 * DAY);
    expect((await cancel(a, view.id)).statusCode).toBe(200);
    expect(
      await query('select action from audit_logs where entity_id = $1 order by id', [view.id]),
    ).toEqual([{ action: 'import.create' }, { action: 'import.cancel' }]);

    for (const status of ['applying', 'applied', 'failed'] as const) {
      await setStatus(view.id, status);
      const late = await cancel(a, view.id);
      expect(late.statusCode, status).toBe(409);
      expect(late.json()).toMatchObject({ code: 'IMPORT_ENDED', importStatus: status });
    }
  });

  it('starts nothing while AI is off for the organisation, and still shows and cancels', async () => {
    const a = await owner('flag');
    const view = await started(a, [await file(a)]);
    await query(
      `insert into feature_flags (id, key, organization_id, enabled)
       values (gen_random_uuid(), 'ai', $1, false)`,
      [a.orgId],
    );
    expect((await a.client.get(base(a, view.id))).statusCode).toBe(200);
    expect((await cancel(a, view.id)).statusCode).toBe(200);
    const res = await start(a, [await file(a)]);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'AI_DISABLED' });
  });

  it('starts nothing where the server has AI switched off, and says nothing of a key', async () => {
    const a = await owner('off');
    const files = await photos(a, 1);
    const off = await createApp(env({ AI_ENABLED: 'false' }), options);
    try {
      await off.init();
      await off.getHttpAdapter().getInstance().ready();
      const client = new TestBrowser(off, { origin: CONSOLE, ip: randomIp() });
      const [user] = await query<{ email: string }>(
        `select u.email from "user" u join member m on m.user_id = u.id
          where m.organization_id = $1`,
        [a.orgId],
      );
      const signIn = await client.post('/v1/auth/sign-in/email', {
        email: user?.email,
        password: PASSWORD,
      });
      expect(signIn.statusCode, signIn.body).toBe(200);
      const res = await client.post(`/v1/restaurants/${a.rid}/imports`, { assetIds: files }, key());
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json()).toMatchObject({ code: 'AI_DISABLED' });
    } finally {
      await off.close();
    }
  });

  describe('the draft (P6-T02.c, ADR-078)', () => {
    const dish = (
      en: string,
      amount: string,
      currency: Currency | null,
      flags: ImportedDish['flags'] = [],
    ): ImportedDish => ({
      names: { en },
      descriptions: {},
      prices: [
        {
          label: null,
          text: amount,
          amount,
          currency,
          minor: currency && printedPriceMinor(amount, currency),
        },
      ],
      options: [],
      ingredients: [],
      diets: [],
      tags: [],
      spicy: false,
      allergens: [],
      claims: [],
      flags,
      unsure: [],
      secondReading: null,
    });
    const page = (dishes: ImportedDish[], more: Partial<ImportedPage> = {}): ImportedPage => ({
      format: 1,
      handwritten: false,
      legibility: 'clear',
      currency: null,
      priceNotes: [],
      categories: [{ names: { en: 'Mezza' }, dishes }],
      missed: [],
      unreadLines: [],
      flags: [],
      ...more,
    });

    /** An import as the worker leaves it: every page read and put into the draft. */
    async function reviewed(a: Owner, pages: ImportedPage[]): Promise<ImportView> {
      const view = await started(a, await photos(a, pages.length));
      const ids = view.pages.map(({ id }) => id);
      for (const [index, result] of pages.entries()) {
        await query(
          `update import_job_pages set status = 'done', attempts = 1, result = $2 where id = $1`,
          [ids[index], result],
        );
      }
      const draft = mergePages(
        null,
        pages.map((one, index) => ({ id: ids[index] ?? '', attempt: 1, page: one })),
        {
          restaurant: { currency: 'USD', defaultLocale: 'en' },
          pageOrder: ids,
          onMenu: menuLookup([]),
        },
      );
      await query(
        `update import_jobs set status = 'needs_review', draft = $2, draft_version = 1,
                progress = $3, delete_files_at = now() + interval '1 day' where id = $1`,
        [view.id, draft, { stage: 'merging', pagesDone: pages.length, pagesTotal: pages.length }],
      );
      return view;
    }
    const read = async (a: Owner, id: string) => {
      const res = await a.client.get(`${base(a, id)}/draft`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<ImportDraftView>();
    };
    const patch = (a: Owner, id: string, version: number, change: ImportDraftChange) =>
      a.client.patch(`${base(a, id)}/draft`, { version, change }, key());
    const retry = (a: Owner, id: string, pageId: string) =>
      a.client.post(`${base(a, id)}/pages/${pageId}/retry`, undefined, key());
    const dishesOf = (view: ImportDraftView) => view.categories.flatMap(({ dishes }) => dishes);

    it('shows the draft with its questions, and what a page still holds', async () => {
      const a = await owner('draft');
      const { id } = await reviewed(a, [
        page([dish('Hummus', '4.50', null), dish('Labneh', '4', 'USD')], {
          flags: ['currency_unknown', 'dish_missed'],
          missed: [
            { name: 'Labneh', price: '$4' },
            { name: 'Shanklish', price: '$5' },
          ],
          unreadLines: ['Open daily'],
        }),
        page([dish('Taouk', '450000', 'LBP', ['handwritten'])]),
      ]);
      const res = await a.client.get(`${base(a, id)}/draft`);
      expect(res.headers['cache-control']).toBe('no-store');
      const view = res.json<ImportDraftView>();
      expect(view).toMatchObject({
        importId: id,
        status: 'needs_review',
        version: 1,
        currency: 'USD',
        questions: {
          currency: { prices: 1, answer: null },
          thousands: null,
          convert: { prices: 1, from: 'LBP', answer: null, lbpPerUsd: 89_500 },
        },
        summary: { dishes: 3, accepted: 0, leftOut: 0, pending: 3, flagged: 1 },
        // Arabic is missing for three dishes and two headings.
        translation: { missing: 4, failure: null },
        // Nor did AI look at the allergens of the three dishes.
        suggestions: { missing: 3, failure: null },
        pages: [
          {
            number: 1,
            // The currency is asked once for the menu; labneh is in the draft by now.
            flags: ['dish_missed'],
            missed: [{ name: 'Shanklish', price: '$5' }],
            unreadLines: ['Open daily'],
          },
          { number: 2, flags: [], missed: [] },
        ],
      });
      expect(dishesOf(view).map(({ prices }) => prices[0]?.minor)).toEqual([null, 400, null]);
    });

    it('saves a dish, an answer and a page, writes no word of the menu into the log', async () => {
      const a = await owner('edit');
      const { id, pages } = await reviewed(a, [
        page([dish('Hummus', '4.50', null), dish('Labneh', '4', 'USD', ['readers_disagree'])]),
      ]);
      const [hummus, labneh] = dishesOf(await read(a, id));
      const answered = await patch(a, id, 1, { kind: 'answers', currency: 'USD' });
      expect(answered.statusCode, answered.body).toBe(200);
      expect(answered.json()).toMatchObject({ version: 2 });

      // A flagged dish needs a person's look; without it the answer says where.
      const accept = { kind: 'dish', dishId: labneh?.id ?? '', decision: 'accepted' } as const;
      const refused = await patch(a, id, 2, accept);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ path: 'change.checked' }],
      });
      const typed = await patch(a, id, 2, {
        ...accept,
        set: { name: { en: 'Labneh with zaatar' }, prices: [{ label: null, minor: 425 }] },
      });
      expect(typed.statusCode, typed.body).toBe(200);
      const all = await patch(a, id, 3, { kind: 'accept_page', pageId: pages[0]?.id ?? '' });
      const view = all.json<ImportDraftView>();
      expect(view).toMatchObject({ version: 4, summary: { accepted: 2, pending: 0 } });
      expect(dishesOf(view).map((one) => [one.id, one.prices[0]?.minor, one.edited])).toEqual([
        [hummus?.id, 450, false],
        [labneh?.id, 425, true],
      ]);
      // Touched: its files stay for another 30 days. The menu itself knows nothing of it.
      const [row] = await query<{ days: number; items: number }>(
        `select round(extract(epoch from delete_files_at - now()) / 86400)::int as days,
                (select count(*)::int from menu_items where restaurant_id = $2) as items
           from import_jobs where id = $1`,
        [id, a.rid],
      );
      expect(row).toEqual({ days: IMPORT_KEEP_DAYS, items: 0 });

      // The same again changes nothing, and is not a new version.
      const same = await patch(a, id, 4, { kind: 'answers', currency: 'USD' });
      expect(same.json()).toMatchObject({ version: 4 });

      const audits = await query<{ action: string; before: unknown; after: unknown }>(
        `select action, before, after from audit_logs
          where entity_id = $1 and action like 'import.draft%' order by id`,
        [id],
      );
      expect(audits.map(({ action }) => action)).toEqual([
        'import.draft_answers',
        'import.draft_dish',
        'import.draft_accept_page',
      ]);
      expect(audits[1]).toMatchObject({
        before: { prices: [400], decision: 'pending' },
        after: { version: 3, fields: ['name', 'prices'], prices: [425], decision: 'accepted' },
      });
      expect(JSON.stringify(audits)).not.toMatch(/hummus|labneh|zaatar/i);
    });

    it('answers a change sent twice with the draft, and keeps no copy of it (security review of Phase 6)', async () => {
      const a = await owner('again');
      const { id } = await reviewed(a, [
        page([dish('Hummus Beiruti', '4.50', 'USD'), dish('Labneh', '4', 'USD')]),
      ]);
      const [hummus] = dishesOf(await read(a, id));
      const change = { kind: 'dish', dishId: hummus?.id, set: { spicy: true } };
      const twice = key();
      const send = (version: number) =>
        a.client.patch(`${base(a, id)}/draft`, { version, change }, twice);
      const first = await send(1);
      expect(first.statusCode, first.body).toBe(200);
      const second = await send(1);
      expect(second.statusCode, second.body).toBe(200);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.json()).toEqual(first.json());
      // It was made once.
      expect((await read(a, id)).version).toBe(2);
      // The key still belongs to that one change.
      expect((await send(2)).json()).toMatchObject({ code: 'IDEMPOTENCY_MISMATCH' });

      const redis = new Redis(valkey.url);
      try {
        const [stored] = await redis.keys(`*${twice['idempotency-key']}*`);
        const record = (await redis.get(stored ?? '')) ?? '';
        expect(record).toContain('"completed"');
        expect(record).not.toContain('Beiruti');
      } finally {
        redis.disconnect();
      }
    });

    it('takes no more dishes by hand than a menu has (security review of Phase 6)', async () => {
      const a = await owner('many');
      const { id, pages } = await reviewed(a, [
        page(
          Array.from({ length: IMPORT_MAX_DRAFT_DISHES - 1 }, (_, index) =>
            dish(`Dish ${String(index)}`, '4', 'USD'),
          ),
        ),
      ]);
      const view = await read(a, id);
      const add = (version: number, name: string) =>
        patch(a, id, version, {
          kind: 'add_dish',
          pageId: pages[0]?.id ?? '',
          categoryId: view.categories[0]?.id ?? '',
          name: { en: name },
          prices: [{ label: null, minor: 400 }],
        });
      expect((await add(1, 'The last one')).statusCode).toBe(200);
      const refused = await add(2, 'One more');
      expect(refused.statusCode, refused.body).toBe(400);
      expect(refused.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect((await read(a, id)).version).toBe(2);
    });

    it('never lets two people overwrite each other', async () => {
      const a = await owner('two');
      const { id } = await reviewed(a, [
        page([dish('Hummus', '4.50', 'USD'), dish('Labneh', '4', 'USD')]),
      ]);
      const [hummus, labneh] = dishesOf(await read(a, id));
      const price = (dishId = '', minor = 0): ImportDraftChange => ({
        kind: 'dish',
        dishId,
        set: { prices: [{ label: null, minor }] },
      });
      const answers = await Promise.all([
        patch(a, id, 1, price(hummus?.id, 500)),
        patch(a, id, 1, price(labneh?.id, 600)),
      ]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      const late = answers.find((res) => res.statusCode === 409);
      expect(late?.json()).toMatchObject({ code: 'DRAFT_OUT_OF_DATE', version: 2 });
      const minors = dishesOf(await read(a, id)).map(({ prices }) => prices[0]?.minor);
      expect([
        [500, 400],
        [450, 600],
      ]).toContainEqual(minors);
    });

    it('takes the restaurant’s own rate, and follows its currency', async () => {
      const a = await owner('rate');
      const { id } = await reviewed(a, [page([dish('Taouk', '895000', 'LBP')])]);
      const yes = await patch(a, id, 1, { kind: 'answers', convert: true });
      expect(dishesOf(yes.json())[0]?.prices[0]?.minor).toBe(1_000);
      // A later rate does not move prices the owner has seen.
      await query('update restaurants set lbp_rate = 100000 where id = $1', [a.rid]);
      const view = await read(a, id);
      expect(view.questions.convert).toMatchObject({ answer: true, lbpPerUsd: 89_500 });
      expect(dishesOf(view)[0]?.prices[0]?.minor).toBe(1_000);
      await query(`update restaurants set base_currency = 'LBP' where id = $1`, [a.rid]);
      const pounds = await read(a, id);
      expect(pounds).toMatchObject({ currency: 'LBP', questions: { convert: null } });
      expect(dishesOf(pounds)[0]?.prices[0]?.minor).toBe(895_000);
    });

    it('marks a renamed dish that the menu has already', async () => {
      const a = await owner('known');
      const category = await a.client.post(
        `/v1/restaurants/${a.rid}/categories`,
        { name: { en: 'Mezza' } },
        key(),
      );
      const item = await a.client.post(
        `/v1/restaurants/${a.rid}/items`,
        {
          categoryId: category.json<{ id: string }>().id,
          name: { en: 'Hommos' },
          basePriceMinor: 450,
        },
        key(),
      );
      const { id } = await reviewed(a, [page([dish('Chickpeas', '4.50', 'USD')])]);
      const [one] = dishesOf(await read(a, id));
      const res = await patch(a, id, 1, {
        kind: 'dish',
        dishId: one?.id ?? '',
        set: { name: { en: 'Hummus' } },
      });
      expect(dishesOf(res.json())[0]?.menuItemId).toBe(item.json<{ id: string }>().id);
    });

    it('has a page read again: a new job, a page of the day, nothing lost meanwhile', async () => {
      const a = await owner('again');
      const { id, pages } = await reviewed(a, [
        page([dish('Hummus', '4.50', 'USD')]),
        page([dish('Labneh', '4', 'USD')]),
      ]);
      const before = await read(a, id);
      const pageId = pages[0]?.id ?? '';
      const res = await retry(a, id, pageId);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({
        status: 'processing',
        stage: 'reading',
        progress: { pagesDone: 1, pagesTotal: 2 },
        pages: [{ status: 'queued' }, { status: 'done' }],
      });
      const job = await app
        .get(QueueProducer)
        .queue('import.extract')
        .getJob(`import-page-${pageId}-1`);
      expect(job?.data).toEqual({ organizationId: a.orgId, importId: id, pageId });
      // The draft still shows, but nobody changes it under the worker.
      expect(await read(a, id)).toEqual({ ...before, status: 'processing' });
      const edit = await patch(a, id, 1, { kind: 'accept_page', pageId });
      expect(edit.statusCode).toBe(409);
      expect(edit.json()).toMatchObject({ code: 'IMPORT_NOT_READY' });
      expect((await retry(a, id, pageId)).json()).toMatchObject({ code: 'IMPORT_NOT_READY' });
      // Another page may join.
      expect((await retry(a, id, pages[1]?.id ?? '')).statusCode).toBe(200);
      expect((await retry(a, id, uuidv7())).statusCode).toBe(404);
      expect(
        await query('select import_pages from usage_counters where organization_id = $1', [
          a.orgId,
        ]),
      ).toEqual([{ import_pages: 4 }]);
    });

    describe('its missing language (P6-T04.a, ADR-079)', () => {
      const translate = (a: Owner, id: string, version = 1) =>
        a.client.post(`${base(a, id)}/draft/translate`, { version }, key());

      it('is filled again when the owner asks, and nobody changes the draft meanwhile', async () => {
        const a = await owner('fill');
        const { id, pages } = await reviewed(a, [page([dish('Hummus', '4.50', 'USD')])]);
        expect((await translate(a, id, 7)).json()).toMatchObject({
          code: 'DRAFT_OUT_OF_DATE',
          version: 1,
        });
        const res = await translate(a, id);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toMatchObject({ status: 'processing', stage: 'translating' });
        const job = await app
          .get(QueueProducer)
          .queue('import.finalize')
          .getJob(`import-translate-${id}-1`);
        expect(job?.data).toEqual({ organizationId: a.orgId, importId: id, translateAll: true });
        const pageId = pages[0]?.id ?? '';
        for (const refused of [
          await translate(a, id),
          await retry(a, id, pageId),
          await patch(a, id, 1, { kind: 'accept_page', pageId }),
        ]) {
          expect(refused.statusCode).toBe(409);
          expect(refused.json()).toMatchObject({ code: 'IMPORT_NOT_READY' });
        }
        expect(await read(a, id)).toMatchObject({ version: 1, translation: { missing: 2 } });
        // The same while AI suggests allergens for a draft that needs no translation (ADR-080).
        await query(
          `update import_jobs set progress = progress || '{"stage":"suggesting"}' where id = $1`,
          [id],
        );
        expect((await retry(a, id, pageId)).json()).toMatchObject({ code: 'IMPORT_NOT_READY' });
      });

      it('is the owner’s once they type it, and then nothing is missing', async () => {
        const a = await owner('typed');
        const { id } = await reviewed(a, [page([dish('Hummus', '4.50', 'USD')])]);
        await query(
          `update import_jobs set draft = jsonb_set(jsonb_set(jsonb_set(draft,
              '{categories,0,name}', '{"en":"Mezza","ar":"مازة"}'),
              '{categories,0,dishes,0,name}', '{"en":"Hummus","ar":"حمص"}'),
              '{categories,0,dishes,0,translationMeta}', '{"name":{"ar":"machine"}}')
            where id = $1`,
          [id],
        );
        const [one] = dishesOf(await read(a, id));
        expect(one?.translationMeta).toEqual({ name: { ar: 'machine' } });
        const typed = await patch(a, id, 1, {
          kind: 'dish',
          dishId: one?.id ?? '',
          set: { name: { en: 'Hummus', ar: 'حمّص' } },
        });
        expect(dishesOf(typed.json())[0]?.translationMeta).toEqual({});
        const nothing = await translate(a, id, 2);
        expect(nothing.statusCode, nothing.body).toBe(200);
        expect(nothing.json()).toMatchObject({ status: 'needs_review' });
        expect((await read(a, id)).translation).toEqual({ missing: 0, failure: null });
      });

      it('is refused while AI is off and once the import has ended', async () => {
        const a = await owner('fill-off');
        const { id } = await reviewed(a, [page([dish('Hummus', '4.50', 'USD')])]);
        await query(
          `insert into feature_flags (id, key, organization_id, enabled)
           values (gen_random_uuid(), 'ai', $1, false)`,
          [a.orgId],
        );
        expect((await translate(a, id)).json()).toMatchObject({ code: 'AI_DISABLED' });
        expect((await read(a, id)).status).toBe('needs_review');
        await setStatus(id, 'applied');
        expect((await translate(a, id)).json()).toMatchObject({ code: 'IMPORT_ENDED' });
      });
    });

    it('counts pages read again towards the day', async () => {
      const a = await owner('again-day');
      const { id, pages } = await reviewed(a, [page([dish('Hummus', '4.50', 'USD')])]);
      await query('update import_job_pages set retries = $2 where import_job_id = $1', [
        id,
        IMPORT_DAILY_PAGES - 1,
      ]);
      const res = await retry(a, id, pages[0]?.id ?? '');
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: 'IMPORT_DAILY_LIMIT',
        usedPages: IMPORT_DAILY_PAGES,
      });
      expect((await read(a, id)).status).toBe('needs_review');
    });

    it('has no draft before the pages are read, after the import ended, or once it is deleted', async () => {
      const a = await owner('states');
      const { id, pages } = await reviewed(a, [page([dish('Hummus', '4.50', 'USD')])]);
      const change = { kind: 'accept_page', pageId: pages[0]?.id ?? '' } as const;
      await setStatus(id, 'applied');
      expect((await patch(a, id, 1, change)).json()).toMatchObject({ code: 'IMPORT_ENDED' });
      expect((await retry(a, id, change.pageId)).json()).toMatchObject({ code: 'IMPORT_ENDED' });
      // It can still be looked at.
      expect((await read(a, id)).status).toBe('applied');
      await query('update import_jobs set files_deleted_at = now(), draft = null where id = $1', [
        id,
      ]);
      expect((await a.client.get(`${base(a, id)}/draft`)).statusCode).toBe(410);

      const waiting = await started(a, [await file(a)]);
      const early = await a.client.get(`${base(a, waiting.id)}/draft`);
      expect(early.statusCode).toBe(409);
      expect(early.json()).toMatchObject({ code: 'IMPORT_NOT_READY', importStatus: 'queued' });
      await query(
        `insert into feature_flags (id, key, organization_id, enabled)
         values (gen_random_uuid(), 'ai', $1, false)`,
        [a.orgId],
      );
      await setStatus(waiting.id, 'cancelled');
      expect((await a.client.get(`${base(a, waiting.id)}/draft`)).json()).toMatchObject({
        code: 'IMPORT_ENDED',
      });
      const off = await reviewedWhileOff(a);
      expect((await retry(a, off.id, off.pages[0]?.id ?? '')).json()).toMatchObject({
        code: 'AI_DISABLED',
      });
      expect((await patch(a, off.id, 1, { kind: 'answers', convert: true })).statusCode).toBe(200);
    });

    /** A draft made before AI was switched off for the organisation. */
    async function reviewedWhileOff(a: Owner): Promise<ImportView> {
      const flag = 'update feature_flags set enabled = $2 where organization_id = $1';
      await query(flag, [a.orgId, true]);
      const view = await reviewed(a, [page([dish('Hummus', '450000', 'LBP')])]);
      await query(flag, [a.orgId, false]);
      return view;
    }

    it('is another restaurant’s to nobody', async () => {
      const a = await owner('own');
      const b = await owner('stranger');
      const { id, pages } = await reviewed(a, [page([dish('Hummus', '4.50', 'USD')])]);
      const path = `/v1/restaurants/${b.rid}/imports/${id}`;
      const pageId = pages[0]?.id ?? '';
      expect((await b.client.get(`${path}/draft`)).statusCode).toBe(404);
      const body = { version: 1, change: { kind: 'accept_page', pageId } };
      expect((await b.client.patch(`${path}/draft`, body, key())).statusCode).toBe(404);
      const again = await b.client.post(`${path}/pages/${pageId}/retry`, undefined, key());
      expect(again.statusCode).toBe(404);
      expect((await read(a, id)).version).toBe(1);
    });

    describe('adding the accepted dishes to the menu (P6-T03.c, ADR-078)', () => {
      const apply = (a: Owner, id: string, dishes: number, version = 2) =>
        a.client.post(`${base(a, id)}/apply`, { version, dishes }, key());
      const show = (a: Owner, id: string) => a.client.post(`${base(a, id)}/show`, undefined, key());
      const current = async (a: Owner) =>
        (await a.client.get(`/v1/restaurants/${a.rid}/imports/current`)).json<CurrentImport>();
      const menuOf = async (a: Owner) =>
        (await a.client.get(`/v1/restaurants/${a.rid}/menu`)).json<{
          categories: MenuCategoryView[];
          items: MenuItemView[];
          modifierGroups: ModifierGroupView[];
        }>();
      const draftMenu = async (a: Owner) =>
        (await a.client.get(`/v1/restaurants/${a.rid}/menu/draft`)).json<{
          unpublishedChanges: boolean;
          draft: { diff: { added: { name: LocalizedText }[] } };
        }>();
      const publish = (a: Owner) =>
        a.client.post(`/v1/restaurants/${a.rid}/menu/publish`, undefined, key());

      async function addByHand(a: Owner, category: string, name: string): Promise<string> {
        const made = await a.client.post(
          `/v1/restaurants/${a.rid}/categories`,
          { name: { en: category } },
          key(),
        );
        const res = await a.client.post(
          `/v1/restaurants/${a.rid}/items`,
          {
            categoryId: made.json<{ id: string }>().id,
            name: { en: name },
            basePriceMinor: 700,
          },
          key(),
        );
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ id: string }>().id;
      }

      /** An import whose clear dishes are all accepted: version 2 of its draft. */
      async function accepted(a: Owner, read: ImportedPage): Promise<string> {
        const { id, pages } = await reviewed(a, [read]);
        const res = await patch(a, id, 1, { kind: 'accept_page', pageId: pages[0]?.id ?? '' });
        expect(res.statusCode, res.body).toBe(200);
        return id;
      }

      it('adds them hidden, with allergens unknown, and leaves the menu as it was', async () => {
        const a = await owner('apply');
        const byHand = await addByHand(a, 'Mezza', 'Batata harra');
        expect((await publish(a)).statusCode).toBe(200);
        const before = await menuOf(a);

        const { id, pages } = await reviewed(a, [
          page([], {
            categories: [
              {
                names: { en: 'MEZZA' },
                dishes: [
                  {
                    ...dish('Hummus', '4.50', 'USD'),
                    descriptions: { en: 'Chickpeas and tahini' },
                    ingredients: ['Chickpeas', 'Tahini'],
                    options: [{ name: 'Meat', price: dish('x', '3', 'USD').prices[0] ?? null }],
                    spicy: true,
                    allergens: [{ allergen: 'sesame', status: 'contains', words: 'sesame' }],
                    claims: ['gluten-free'],
                  },
                  dish('Labneh', '4', 'USD', ['readers_disagree']),
                ],
              },
              {
                names: { en: 'Drinks' },
                dishes: [
                  {
                    ...dish('Lemonade', '3', 'USD'),
                    prices: ['3', '4.50'].map((amount, index) => ({
                      label: index === 0 ? 'Small' : 'Large',
                      text: amount,
                      amount,
                      currency: 'USD' as const,
                      minor: printedPriceMinor(amount, 'USD'),
                    })),
                  },
                ],
              },
            ],
          }),
        ]);
        const pageId = pages[0]?.id ?? '';
        expect((await patch(a, id, 1, { kind: 'accept_page', pageId })).statusCode).toBe(200);

        const res = await apply(a, id, 2);
        expect(res.statusCode, res.body).toBe(200);
        const added = { importId: id, dishes: 2, hidden: 2, unconfirmed: 2 };
        expect(res.json()).toEqual(added);
        expect(await current(a)).toMatchObject({ import: null, applied: added });

        const after = await menuOf(a);
        // The category of the menu took the dish, after its own; the other one is new, at the end.
        expect(
          after.categories.map(({ name, position, isVisible, itemCount }) => [
            name.en,
            position,
            isVisible,
            itemCount,
          ]),
        ).toEqual([
          ['Mezza', 0, true, 2],
          ['Drinks', 1, true, 1],
        ]);
        expect(after.items[0]).toEqual(before.items[0]);
        const [, hummus, lemonade] = after.items;
        const [group] = after.modifierGroups;
        expect(hummus).toMatchObject({
          name: { en: 'Hummus' },
          description: { en: 'Chickpeas and tahini' },
          basePriceMinor: 450,
          position: 1,
          isVisible: false,
          isAvailable: true,
          spiceLevel: 2,
          variants: [],
          modifierGroupIds: [group?.id],
          allergensConfirmedAt: null,
        });
        expect(hummus?.ingredients.map(({ name }) => name.en)).toEqual(['Chickpeas', 'Tahini']);
        expect(
          lemonade?.variants.map((one) => [one.name.en, one.priceMinor, one.isDefault]),
        ).toEqual([
          ['Small', 300, true],
          ['Large', 450, false],
        ]);
        expect(group).toMatchObject({
          name: { en: 'Extras', ar: 'إضافات' },
          minSelect: 0,
          maxSelect: 1,
          options: [{ name: { en: 'Meat' }, priceDeltaMinor: 300, addsAllergensConfirmedAt: null }],
        });

        // Suggestions only: no status, none chosen, none confirmed, for any of the 14.
        const rows = await query<Record<string, unknown>>(
          `select r.allergen, r.status, r.status_set_at, r.confirmed_at, r.suggested_status,
                  r.suggestion_source, r.suggestion_reason
             from menu_item_allergens r join menu_items i on i.id = r.item_id
            where i.source_import_job_id = $1`,
          [id],
        );
        expect(rows).toHaveLength(2 * ALLERGEN_CODES.length);
        expect(
          rows.every(
            (one) =>
              one.status === 'unknown' && one.status_set_at === null && one.confirmed_at === null,
          ),
        ).toBe(true);
        expect(rows.filter((one) => one.suggested_status !== null)).toEqual([
          expect.objectContaining({
            allergen: 'sesame',
            suggested_status: 'contains',
            suggestion_source: 'import_text',
            suggestion_reason: { en: 'sesame' },
          }),
        ]);

        // Diners see what they saw, and there is nothing to publish until the dishes are shown.
        expect((await draftMenu(a)).unpublishedChanges).toBe(false);
        expect((await publish(a)).json()).toMatchObject({ code: 'NOTHING_TO_PUBLISH' });
        const shown = await show(a, id);
        expect(shown.statusCode, shown.body).toBe(200);
        expect(shown.json()).toEqual({ ...added, hidden: 0 });
        expect((await draftMenu(a)).draft.diff.added.map(({ name }) => name.en)).toEqual([
          'Hummus',
          'Lemonade',
        ]);

        const audits = await query<{ action: string; entity_id: string; after: unknown }>(
          `select action, entity_id, after from audit_logs
            where organization_id = $1 and (after->>'sourceImportJobId' = $2 or entity_id = $2)
              and action not like 'import.draft%' order by id`,
          [a.orgId, id],
        );
        expect(audits.map(({ action }) => action).sort()).toEqual([
          'import.apply',
          'import.create',
          'import.show',
          'menu.category.create',
          'menu.item.create',
          'menu.item.create',
          'menu.modifier_group.create',
        ]);
        expect(audits.find(({ action }) => action === 'import.apply')?.after).toEqual({
          status: 'applied',
          version: 2,
          dishes: 2,
          categories: 1,
          optionGroups: 1,
          notAdded: 1,
        });
        // Showing again changes nothing, and is not in the log a second time.
        expect((await show(a, id)).json()).toEqual({ ...added, hidden: 0 });
        const updates = await query<{ entity_id: string }>(
          `select entity_id from audit_logs
            where organization_id = $1 and action = 'menu.item.update'`,
          [a.orgId],
        );
        expect(updates.map((one) => one.entity_id).sort()).toEqual(
          [hummus?.id, lemonade?.id].sort(),
        );
        expect(byHand).toBe(after.items[0]?.id);

        // A deleted dish is not one of the import's any more, and a new import takes its place.
        await a.client.delete(`/v1/restaurants/${a.rid}/items/${hummus?.id ?? ''}`, key());
        expect((await current(a)).applied).toMatchObject({ dishes: 1 });
        await started(a, await photos(a, 1));
        expect((await current(a)).applied).toBeNull();
      });

      it('adds them once, however often and at how many places it is pressed', async () => {
        const a = await owner('apply-twice');
        const id = await accepted(
          a,
          page([dish('Hummus', '4.50', 'USD'), dish('Ayran', '2', 'USD')]),
        );
        const answers = await Promise.all([1, 2, 3, 4].map(() => apply(a, id, 2)));
        for (const res of answers) {
          expect(res.statusCode, res.body).toBe(200);
          expect(res.json()).toEqual({ importId: id, dishes: 2, hidden: 2, unconfirmed: 2 });
        }
        expect((await menuOf(a)).items).toHaveLength(2);
        const applied = await query(
          `select id from audit_logs where entity_id = $1 and action = 'import.apply'`,
          [id],
        );
        expect(applied).toHaveLength(1);
        // It is over: the draft is only to look at, and the pages stay another 30 days.
        expect(
          (await a.client.post(`${base(a, id)}/cancel`, undefined, key())).json(),
        ).toMatchObject({ code: 'IMPORT_ENDED' });
        const kept = await read(a, id);
        expect(kept).toMatchObject({ status: 'applied', summary: { accepted: 2, leftOut: 0 } });
        const [row] = await query<{ days: number }>(
          `select round(extract(epoch from delete_files_at - now()) / 86400)::int as days
             from import_jobs where id = $1`,
          [id],
        );
        expect(row).toEqual({ days: IMPORT_KEEP_DAYS });
      });

      it('adds nothing at all when one part fails, and can be tried again', async () => {
        const a = await owner('apply-fails');
        const id = await accepted(a, page([dish('Hummus', '4.50', 'USD')]));
        // The last rows of the plan are refused, when all the others are written.
        await query(`create function refuse_import() returns trigger language plpgsql as
                     $$ begin raise exception 'refused by a test'; end $$`);
        await query(`create trigger refuse_import before insert on menu_item_allergens
                     for each row when (new.restaurant_id = '${a.rid}') execute function refuse_import()`);
        try {
          expect((await apply(a, id, 1)).statusCode).toBe(500);
        } finally {
          await query('drop trigger refuse_import on menu_item_allergens');
          await query('drop function refuse_import()');
        }
        expect(await menuOf(a)).toMatchObject({ categories: [], items: [], modifierGroups: [] });
        expect(await read(a, id)).toMatchObject({ status: 'needs_review', version: 2 });
        expect((await apply(a, id, 1)).json()).toMatchObject({ dishes: 1 });
      });

      it('adds only what the owner saw as accepted', async () => {
        const a = await owner('apply-seen');
        const id = await accepted(
          a,
          page([dish('Hummus', '4.50', 'USD'), dish('Labneh', '4', 'USD')]),
        );
        const stale = { code: 'DRAFT_OUT_OF_DATE', version: 2 };
        expect((await apply(a, id, 2, 1)).json()).toMatchObject(stale);
        expect((await apply(a, id, 1)).json()).toMatchObject(stale);
        // Somebody adds one of them by hand: it is left out now, and the owner sees that first.
        const item = await addByHand(a, 'Starters', 'Hommos');
        expect((await apply(a, id, 2)).json()).toMatchObject(stale);
        const view = await read(a, id);
        expect(view.summary).toMatchObject({ accepted: 1, leftOut: 1 });
        expect(dishesOf(view)[0]).toMatchObject({ menuItemId: item, decision: 'left_out' });
        // Another currency: nobody has seen these prices in it.
        await query(`update restaurants set base_currency = 'LBP' where id = $1`, [a.rid]);
        expect((await apply(a, id, 1)).json()).toMatchObject(stale);
        await query(`update restaurants set base_currency = 'USD' where id = $1`, [a.rid]);
        // Taken in all the same, it is added a second time.
        const both = await patch(a, id, 2, {
          kind: 'dish',
          dishId: dishesOf(view)[0]?.id ?? '',
          decision: 'accepted',
        });
        expect(both.json()).toMatchObject({ version: 3, summary: { accepted: 2 } });
        expect((await apply(a, id, 2, 3)).json()).toMatchObject({ dishes: 2 });
        expect((await menuOf(a)).items.map(({ name }) => name.en)).toEqual([
          'Hommos',
          'Hummus',
          'Labneh',
        ]);
      });

      it('asks for the name of a category first', async () => {
        const a = await owner('apply-name');
        const id = await accepted(
          a,
          page([], {
            categories: [{ names: { ar: 'مازة' }, dishes: [dish('Hummus', '4.50', 'USD')] }],
          }),
        );
        const [category] = (await read(a, id)).categories;
        const refused = await apply(a, id, 1);
        expect(refused.statusCode).toBe(400);
        expect(refused.json()).toMatchObject({
          code: 'VALIDATION_FAILED',
          errors: [{ path: `categories.${category?.id ?? ''}.name.en` }],
        });
        const named = await patch(a, id, 2, {
          kind: 'category',
          categoryId: category?.id ?? '',
          name: { en: 'Mezza', ar: 'مازة' },
        });
        expect(named.statusCode, named.body).toBe(200);
        expect((await apply(a, id, 1, 3)).statusCode).toBe(200);
      });

      it('waits for the pages, needs no AI, and is nobody else’s', async () => {
        const a = await owner('apply-states');
        const b = await owner('apply-stranger');
        const id = await accepted(a, page([dish('Hummus', '4.50', 'USD')]));
        for (const route of ['apply', 'show']) {
          const res = await b.client.post(
            `/v1/restaurants/${b.rid}/imports/${id}/${route}`,
            route === 'apply' ? { version: 2, dishes: 1 } : undefined,
            key(),
          );
          expect(res.statusCode).toBe(404);
        }
        expect((await apply(a, id, 0)).statusCode).toBe(400);
        // Not on the menu yet, so there is nothing to show.
        expect((await show(a, id)).json()).toMatchObject({ code: 'IMPORT_ENDED' });
        await setStatus(id, 'processing');
        for (const res of [await apply(a, id, 1), await show(a, id)]) {
          expect(res.json()).toMatchObject({ code: 'IMPORT_NOT_READY' });
        }
        await setStatus(id, 'cancelled');
        expect((await apply(a, id, 1)).json()).toMatchObject({ code: 'IMPORT_ENDED' });
        expect((await menuOf(a)).items).toEqual([]);
        await setStatus(id, 'needs_review');
        await query(
          `insert into feature_flags (id, key, organization_id, enabled)
           values (gen_random_uuid(), 'ai', $1, false)`,
          [a.orgId],
        );
        expect((await apply(a, id, 1)).json()).toMatchObject({ dishes: 1, hidden: 1 });
      });

      it('takes a whole menu at once', async () => {
        const a = await owner('apply-large');
        const many = Array.from({ length: 1_200 }, (_, index) => ({
          ...dish(`Dish ${String(index)}`, '4.50', 'USD'),
          ingredients: ['Olive oil', 'Lemon'],
        }));
        const id = await accepted(
          a,
          page([], {
            categories: Array.from({ length: 24 }, (_, index) => ({
              names: { en: `Category ${String(index)}` },
              dishes: many.slice(index * 50, (index + 1) * 50),
            })),
          }),
        );
        const res = await apply(a, id, many.length);
        expect(res.json()).toMatchObject({ dishes: many.length, hidden: many.length });
        const { items, categories } = await menuOf(a);
        // In the order of the paper menu.
        expect(items.map(({ name }) => name)).toEqual(many.map(({ names }) => names));
        expect(categories).toHaveLength(24);
      }, 60_000);
    });
  });
});
