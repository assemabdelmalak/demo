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
  type AssetFailureReason,
  type AssetKind,
  IMPORT_DAILY_PAGES,
  IMPORT_KEEP_DAYS,
  IMPORT_MAX_PAGES,
  type ImportPageLink,
  type ImportStatus,
  type ImportView,
  menuPageKey,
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
});
