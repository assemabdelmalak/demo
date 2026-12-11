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
  type DiningAreaView,
  type DiningFloor,
  type DiningTableView,
  isQrToken,
  logoPngKey,
  tableUrl,
  uuidv7,
} from '@radd/shared';
import { MemoryObjectStorage } from '@radd/storage';

import { createApp } from '../src/app.factory';
import { QueueProducer } from '../src/queues/queue-producer';
import { QR_QUIET_ZONE, qrMatrix, qrSvg } from '../src/tables/qr-svg';
import { qrFileName } from '../src/tables/tables.controller';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const DINER = 'https://m.radd.test';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `tables-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

describe.skipIf(!runtime.ready)('tables, areas and QR codes (P2-T10, ADR-043)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();
  const storage = new MemoryObjectStorage();
  let publicBucket: string;

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });
  const base = (rid: string) => `/v1/restaurants/${rid}`;

  async function owner(label: string) {
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const email = uniqueEmail(label);
    await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD });
    const otp = await latestCode(app, mailer, email);
    await client.post('/v1/auth/email-otp/verify-email', { email, otp });
    const created = await client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode, created.body).toBe(201);
    const res = await client.post(
      '/v1/restaurants',
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug: nextSlug() },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return { client, orgId: created.json<{ id: string }>().id, rid: res.json<{ id: string }>().id };
  }
  type Owner = Awaited<ReturnType<typeof owner>>;

  async function area(o: Owner, en: string) {
    const res = await o.client.post(`${base(o.rid)}/areas`, { name: { en } }, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<DiningAreaView>();
  }

  async function table(o: Owner, body: Record<string, unknown>) {
    const res = await o.client.post(`${base(o.rid)}/tables`, body, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<DiningTableView>();
  }

  async function floor(o: Owner) {
    const res = await o.client.get(`${base(o.rid)}/tables`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<DiningFloor>();
  }

  const audits = (action: string, entityId: string) =>
    query<{ before: unknown; after: unknown; restaurant_id: string }>(
      `select before, after, restaurant_id from audit_logs
        where action = $1 and entity_id = $2 order by id`,
      [action, entityId],
    );

  /** A session at the table, written straight to the table: the join flow is Phase 4. */
  async function session(o: Owner, tableId: string, status: 'open' | 'bill_requested' | 'closed') {
    const id = uuidv7();
    await query(
      `insert into table_sessions
         (id, organization_id, restaurant_id, table_id, status, ordering_mode_snapshot)
       values ($1, $2, $3, $4, $5, 'browse_only')`,
      [id, o.orgId, o.rid, tableId, status],
    );
    return id;
  }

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
        DINER_PUBLIC_URL: DINER,
      }),
      { mailer, storage, auth: { rateLimit: false, codeRequestLimit: false } },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    publicBucket = testEnv({}).S3_BUCKET_PUBLIC;
  });

  afterAll(async () => {
    await app.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  it('adds areas and tables in floor order, each with its own token, audited', async () => {
    const o = await owner('floor');
    expect(await floor(o)).toEqual({ areas: [], tables: [] });
    const indoor = await area(o, 'Indoor');
    const terrace = await area(o, 'Terrace');
    expect([indoor.position, terrace.position]).toEqual([0, 1]);

    const t9 = await table(o, { label: '9', seats: 6, areaId: terrace.id });
    const t1 = await table(o, { label: ' 1 ', seats: 4, areaId: indoor.id });
    const bar = await table(o, { label: 'Bar 2' });
    expect(t1).toMatchObject({
      label: '1',
      seats: 4,
      areaId: indoor.id,
      isActive: true,
      hasLiveSession: false,
    });
    expect(bar).toMatchObject({ seats: null, areaId: null });
    for (const t of [t9, t1, bar]) expect(isQrToken(t.qrToken)).toBe(true);
    expect(new Set([t9.qrToken, t1.qrToken, bar.qrToken]).size).toBe(3);

    const plan = await floor(o);
    expect(plan.areas.map((a) => [a.name.en, a.tableCount])).toEqual([
      ['Indoor', 1],
      ['Terrace', 1],
    ]);
    // By area (none last), then position.
    expect(plan.tables.map((t) => t.label)).toEqual(['1', '9', 'Bar 2']);

    const [created] = await audits('tables.table.create', t1.id);
    expect(created).toMatchObject({
      restaurant_id: o.rid,
      after: { label: '1', seats: 4, areaId: indoor.id, isActive: true },
    });
    // The token lets a phone join the table, so it never goes into the log.
    expect(JSON.stringify(created)).not.toContain(t1.qrToken);
    expect(await audits('tables.area.create', indoor.id)).toHaveLength(1);
  });

  it('replays a create with the same key and refuses a label already used', async () => {
    const o = await owner('labels');
    const headers = key();
    const first = await o.client.post(`${base(o.rid)}/tables`, { label: '5' }, headers);
    const again = await o.client.post(`${base(o.rid)}/tables`, { label: '5' }, headers);
    expect(first.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect((await floor(o)).tables).toHaveLength(1);

    const clash = await o.client.post(`${base(o.rid)}/tables`, { label: '5' }, key());
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ code: 'TABLE_LABEL_TAKEN' });

    const six = await table(o, { label: '6' });
    const rename = await o.client.patch(`${base(o.rid)}/tables/${six.id}`, { label: '5' }, key());
    expect(rename.statusCode).toBe(409);
    expect(rename.json()).toMatchObject({ code: 'TABLE_LABEL_TAKEN' });

    // A deleted table's label is free again.
    const five = first.json<DiningTableView>();
    expect((await o.client.delete(`${base(o.rid)}/tables/${five.id}`, key())).statusCode).toBe(204);
    expect(
      (await o.client.patch(`${base(o.rid)}/tables/${six.id}`, { label: '5' }, key())).statusCode,
    ).toBe(200);
  });

  it('validates the input and keeps tables to the restaurant’s own areas', async () => {
    const o = await owner('validate');
    const other = await owner('validate-other');
    const theirs = await area(other, 'Theirs');
    for (const body of [
      {},
      { label: '' },
      { label: 'x'.repeat(21) },
      { label: 'Two\nlines' },
      { label: '3', seats: 0 },
      { label: '3', seats: 100 },
      { label: '3', seats: 2.5 },
      { label: '3', qrToken: 'abcdefghijkm' },
    ]) {
      const res = await o.client.post(`${base(o.rid)}/tables`, body, key());
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const foreign = await o.client.post(
      `${base(o.rid)}/tables`,
      { label: '3', areaId: theirs.id },
      key(),
    );
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json()).toMatchObject({ errors: [{ path: 'areaId' }] });
    const empty = await o.client.post(`${base(o.rid)}/tables`, { label: '3' }, key());
    const t = empty.json<DiningTableView>();
    expect((await o.client.patch(`${base(o.rid)}/tables/${t.id}`, {}, key())).statusCode).toBe(400);
    // Another organisation's table is not there at all.
    for (const res of [
      await other.client.get(`${base(o.rid)}/tables`),
      await other.client.patch(`${base(other.rid)}/tables/${t.id}`, { seats: 2 }, key()),
      await other.client.get(`${base(other.rid)}/tables/${t.id}/qr.svg`),
      await other.client.post(`${base(other.rid)}/tables/${t.id}/regenerate-qr`, {}, key()),
    ]) {
      expect(res.statusCode).toBe(404);
    }
  });

  it('changes a table and audits only real changes', async () => {
    const o = await owner('update');
    const indoor = await area(o, 'Indoor');
    const t = await table(o, { label: '4', seats: 4 });
    const res = await o.client.patch(
      `${base(o.rid)}/tables/${t.id}`,
      { seats: 2, areaId: indoor.id, isActive: false },
      key(),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      seats: 2,
      areaId: indoor.id,
      isActive: false,
      qrToken: t.qrToken,
    });
    const same = await o.client.patch(
      `${base(o.rid)}/tables/${t.id}`,
      { seats: 2, label: '4' },
      key(),
    );
    expect(same.statusCode).toBe(200);
    const entries = await audits('tables.table.update', t.id);
    expect(entries).toEqual([
      {
        restaurant_id: o.rid,
        before: { label: '4', seats: 4, areaId: null, isActive: true },
        after: { label: '4', seats: 2, areaId: indoor.id, isActive: false },
      },
    ]);
  });

  it('regenerates a token: the old one is retired for good', async () => {
    const o = await owner('regen');
    const t = await table(o, { label: '7' });
    const res = await o.client.post(`${base(o.rid)}/tables/${t.id}/regenerate-qr`, {}, key());
    expect(res.statusCode, res.body).toBe(200);
    const fresh = res.json<DiningTableView>();
    expect(isQrToken(fresh.qrToken)).toBe(true);
    expect(fresh.qrToken).not.toBe(t.qrToken);
    expect(fresh).toMatchObject({ id: t.id, label: '7' });
    expect(await query('select id from dining_tables where qr_token = $1', [t.qrToken])).toEqual(
      [],
    );
    const [entry] = await audits('tables.table.regenerate_qr', t.id);
    expect(entry).toMatchObject({ after: { label: '7' } });
    expect(JSON.stringify(entry)).not.toContain(t.qrToken);
    expect(JSON.stringify(entry)).not.toContain(fresh.qrToken);
    // The SVG follows the new token.
    const svg = await o.client.get(`${base(o.rid)}/tables/${t.id}/qr.svg`);
    expect(svg.body).toBe(qrSvg(tableUrl(DINER, fresh.qrToken)));
  });

  it('refuses to delete or deactivate a table while a session is live', async () => {
    const o = await owner('live');
    const t = await table(o, { label: '5' });
    for (const status of ['open', 'bill_requested'] as const) {
      const sessionId = await session(o, t.id, status);
      expect((await floor(o)).tables[0]?.hasLiveSession).toBe(true);
      const del = await o.client.delete(`${base(o.rid)}/tables/${t.id}`, key());
      expect(del.statusCode).toBe(409);
      expect(del.json()).toMatchObject({ code: 'TABLE_HAS_LIVE_SESSION' });
      const off = await o.client.patch(`${base(o.rid)}/tables/${t.id}`, { isActive: false }, key());
      expect(off.statusCode).toBe(409);
      expect(off.json()).toMatchObject({ code: 'TABLE_HAS_LIVE_SESSION' });
      // Renaming or moving it is fine.
      expect(
        (await o.client.patch(`${base(o.rid)}/tables/${t.id}`, { seats: 3 }, key())).statusCode,
      ).toBe(200);
      await query(`update table_sessions set status = 'closed', closed_at = now() where id = $1`, [
        sessionId,
      ]);
    }
    expect((await floor(o)).tables[0]?.hasLiveSession).toBe(false);
    expect((await o.client.delete(`${base(o.rid)}/tables/${t.id}`, key())).statusCode).toBe(204);
    expect((await floor(o)).tables).toEqual([]);
    expect((await o.client.delete(`${base(o.rid)}/tables/${t.id}`, key())).statusCode).toBe(404);
    expect(await audits('tables.table.delete', t.id)).toHaveLength(1);
  });

  it('deletes an area and keeps its tables, without an area', async () => {
    const o = await owner('areas');
    const terrace = await area(o, 'Terrace');
    const renamed = await o.client.patch(
      `${base(o.rid)}/areas/${terrace.id}`,
      { name: { en: 'Garden', ar: 'الحديقة' } },
      key(),
    );
    expect(renamed.json()).toMatchObject({ name: { en: 'Garden', ar: 'الحديقة' } });
    const t = await table(o, { label: '10', areaId: terrace.id });
    expect((await o.client.delete(`${base(o.rid)}/areas/${terrace.id}`, key())).statusCode).toBe(
      204,
    );
    const plan = await floor(o);
    expect(plan.areas).toEqual([]);
    expect(plan.tables).toEqual([expect.objectContaining({ id: t.id, areaId: null })]);
    expect((await audits('tables.area.delete', terrace.id))[0]).toMatchObject({
      after: { tablesWithoutArea: [t.id] },
    });
    expect(
      (await o.client.patch(`${base(o.rid)}/tables/${t.id}`, { areaId: terrace.id }, key()))
        .statusCode,
    ).toBe(400);
  });

  it('serves the code as SVG for the diner address of the table', async () => {
    const o = await owner('svg');
    const t = await table(o, { label: 'Bar 2 / «VIP»' });
    const res = await o.client.get(`${base(o.rid)}/tables/${t.id}/qr.svg`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/svg+xml; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toBe('inline; filename="table-Bar-2-VIP.svg"');
    const url = tableUrl(DINER, t.qrToken);
    expect(url).toBe(`https://m.radd.test/t/${t.qrToken}`);
    expect(res.body).toBe(qrSvg(url));
    const { data, size } = qrMatrix(url);
    expect(res.body).toContain(`viewBox="0 0 ${String(size)} ${String(size)}"`);
    // The quiet zone is light all round.
    for (let i = 0; i < QR_QUIET_ZONE; i += 1) {
      expect(data[i]?.some(Boolean)).toBe(false);
      expect(data[size - 1 - i]?.some(Boolean)).toBe(false);
      expect(data.some((row) => row[i] ?? row[size - 1 - i])).toBe(false);
    }
  });

  /** Page objects in a PDF made by react-pdf, which writes them uncompressed. */
  const pdfPages = (pdf: Buffer) =>
    pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

  it('prints tents as a valid PDF: one A6 page per table, or four tables to an A4 page', async () => {
    const o = await owner('pdf');
    const none = await o.client.get(`${base(o.rid)}/tables/qr.pdf`);
    expect(none.statusCode, none.body).toBe(409);

    const made: DiningTableView[] = [];
    for (const label of ['1', '2', '3', '4', 'Terrace 5']) made.push(await table(o, { label }));
    made.push(await table(o, { label: 'Spare', isActive: false }));

    const a6 = await o.client.get(`${base(o.rid)}/tables/qr.pdf`);
    expect(a6.statusCode, a6.body).toBe(200);
    expect(a6.headers['content-type']).toBe('application/pdf');
    expect(a6.headers['cache-control']).toBe('no-store');
    expect(a6.headers['content-disposition']).toBe('attachment; filename="tables-qr-a6.pdf"');
    const pdf = a6.rawPayload;
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.subarray(-6).toString('latin1')).toContain('%%EOF');
    // Only the five active tables when none are chosen.
    expect(pdfPages(pdf)).toBe(5);
    // Both Readex Pro subsets are embedded, so Arabic and Latin both print in the font.
    const fonts = new Set(pdf.toString('latin1').match(/\/BaseFont \/[A-Z]{6}\+[^\s/]+/g));
    expect(fonts.size).toBeGreaterThanOrEqual(2);
    expect([...fonts].every((font) => font.includes('Readex'))).toBe(true);
    expect(pdf.toString('latin1')).toContain('/FontFile2');

    const sheet = await o.client.get(`${base(o.rid)}/tables/qr.pdf?layout=a4x4`);
    expect(sheet.statusCode, sheet.body).toBe(200);
    expect(sheet.headers['content-disposition']).toBe('attachment; filename="tables-qr-a4x4.pdf"');
    expect(pdfPages(sheet.rawPayload)).toBe(2);

    // Chosen tables, inactive ones included, and a repeated id prints once.
    const ids = [made[0]?.id, made[5]?.id, made[0]?.id].join(',');
    const chosen = await o.client.get(`${base(o.rid)}/tables/qr.pdf?tableIds=${ids}`);
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(pdfPages(chosen.rawPayload)).toBe(2);
  });

  it('prints only the restaurant’s own live tables', async () => {
    const o = await owner('pdf-guard');
    const other = await owner('pdf-other');
    const mine = await table(o, { label: '1' });
    const theirs = await table(other, { label: '1' });
    const gone = await table(o, { label: '2' });
    const removed = await o.client.delete(`${base(o.rid)}/tables/${gone.id}`, key());
    expect(removed.statusCode, removed.body).toBe(204);

    for (const ids of [`${mine.id},${theirs.id}`, gone.id, uuidv7()]) {
      const res = await o.client.get(`${base(o.rid)}/tables/qr.pdf?tableIds=${ids}`);
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('tableIds');
    }
    for (const bad of ['layout=a5', 'tableIds=', 'tableIds=nope', 'size=a4']) {
      const res = await o.client.get(`${base(o.rid)}/tables/qr.pdf?${bad}`);
      expect(res.statusCode, `${bad}: ${res.body}`).toBe(400);
    }
  });

  /** A processed logo, as the worker leaves it (its variants are not needed here). */
  async function readyLogo(o: Owner) {
    const id = uuidv7();
    await query(
      `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, width,
         height, thumbhash, variants, status, original_filename)
       values ($1, $2, 'image', 'radd-private', $3, 'image/png', 1000, 800, 400,
         'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw', $4, 'ready', 'logo.png')`,
      [
        id,
        o.orgId,
        `uploads/${o.orgId}/${id}`,
        JSON.stringify([
          { format: 'webp', width: 640, key: `${o.orgId}/${id}/640.webp`, bytes: 100 },
        ]),
      ],
    );
    return id;
  }

  const embedsImage = (pdf: Buffer) => /\/Subtype\s*\/Image/.test(pdf.toString('latin1'));

  it('puts the logo on the tents from its PNG copy, queued when the logo is attached', async () => {
    const o = await owner('pdf-logo');
    await table(o, { label: '1' });
    const logo = await readyLogo(o);
    const attached = await o.client.patch(`/v1/restaurants/${o.rid}`, { logoAssetId: logo }, key());
    expect(attached.statusCode, attached.body).toBe(200);
    const queue = app.get(QueueProducer).queue('image.logo_png');
    const job = await queue.getJob(`logo-png-${logo}`);
    expect(job?.data).toEqual({ assetId: logo, organizationId: o.orgId });

    // Before the worker writes the copy, the tents print without a logo and the copy is asked
    // for again (the same job, so nothing is done twice).
    await job?.remove();
    const before = await o.client.get(`${base(o.rid)}/tables/qr.pdf`);
    expect(before.statusCode, before.body).toBe(200);
    expect(embedsImage(before.rawPayload)).toBe(false);
    expect((await queue.getJob(`logo-png-${logo}`))?.data).toEqual({
      assetId: logo,
      organizationId: o.orgId,
    });

    // A 2 × 2 red PNG with transparency, as the worker would write it.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGM4oaHxH4QZYAwASgQIXRyHR0QAAAAASUVORK5CYII=',
      'base64',
    );
    await storage.put({
      bucket: publicBucket,
      key: logoPngKey(o.orgId, logo),
      body: png,
      contentType: 'image/png',
    });
    const after = await o.client.get(`${base(o.rid)}/tables/qr.pdf`);
    expect(after.statusCode, after.body).toBe(200);
    expect(embedsImage(after.rawPayload)).toBe(true);
  });

  it('names downloaded files safely', () => {
    expect(qrFileName('12', 'pdf')).toBe('table-12.pdf');
    expect(qrFileName('طاولة ٥', 'svg')).toBe('table-qr.svg');
    expect(qrFileName('"; rm -rf', 'svg')).toBe('table-rm-rf.svg');
  });
});
