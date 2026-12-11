import { randomUUID } from 'node:crypto';

import { CreateBucketCommand } from '@aws-sdk/client-s3';
import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startSeaweedfs,
  startValkey,
  type StartedS3,
  type StartedService,
} from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import { createTestDatabase, type TestDatabase } from '@radd/db/testing';
import { MemoryMailer } from '@radd/mail';
import { type AssetView, type PresignedUpload, uuidv7 } from '@radd/shared';
import { S3ObjectStorage } from '@radd/storage';

import { createApp } from '../src/app.factory';
import { QueueProducer } from '../src/queues/queue-producer';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey', 's3']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';
const MB = 1024 * 1024;

const bytes = (length: number, fill = 7) => new Uint8Array(length).fill(fill);

describe.skipIf(!runtime.ready)('uploads (P2-T02.a, ADR-040)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let s3: StartedS3;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  /** Talks to the bucket directly, as a misbehaving client or bucket could. */
  let direct: S3ObjectStorage;
  const mailer = new MemoryMailer();
  // Its own bucket, so a shared local server never mixes runs.
  const bucket = `assets-test-${randomUUID()}`;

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

  const photo = (overrides: Record<string, unknown> = {}) => ({
    kind: 'image',
    mime: 'image/png',
    bytes: 16,
    filename: 'fattoush.png',
    ...overrides,
  });

  async function presign(account: Owner, body: Record<string, unknown> = photo()) {
    const res = await account.client.post('/v1/assets/presign', body, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<PresignedUpload>();
  }

  /** What the console does: PUT the file to the link with the headers it came with. */
  const put = (upload: PresignedUpload, body: Uint8Array, headers: Record<string, string> = {}) =>
    fetch(upload.uploadUrl, {
      method: upload.method,
      headers: { ...upload.headers, ...headers },
      body,
    });

  const complete = (account: Owner, assetId: string) =>
    account.client.post(`/v1/assets/${assetId}/complete`, undefined, key());

  const rowOf = async (assetId: string) => {
    const [row] = await query<{ bucket: string; key: string; status: string; org: string }>(
      `select bucket, storage_key as key, status, organization_id as org
         from assets where id = $1`,
      [assetId],
    );
    if (!row) throw new Error('no asset row');
    return row;
  };

  const jobOf = (assetId: string) =>
    app.get(QueueProducer).queue('image.process').getJob(`asset-${assetId}`);

  beforeAll(async () => {
    [postgres, valkey, s3] = await Promise.all([startPostgres(), startValkey(), startSeaweedfs()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
    direct = new S3ObjectStorage({
      endpoint: s3.url,
      region: 'auto',
      accessKeyId: s3.accessKeyId,
      secretAccessKey: s3.secretAccessKey,
      forcePathStyle: true,
    });
    await direct.client.send(new CreateBucketCommand({ Bucket: bucket }));
    app = await createApp(
      testEnv({
        DATABASE_URL: database.urls.runtime,
        DATABASE_URL_ADMIN: database.urls.admin,
        REDIS_URL: valkey.url,
        CONSOLE_PUBLIC_URL: CONSOLE,
        S3_ENDPOINT: s3.url,
        S3_ACCESS_KEY_ID: s3.accessKeyId,
        S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
        S3_BUCKET_PRIVATE: bucket,
      }),
      { mailer, auth: { rateLimit: false, codeRequestLimit: false } },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 180_000);

  afterAll(async () => {
    await app.close();
    direct.close();
    await sql.close();
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop(), s3.stop()]);
  });

  it('presigns, takes the upload, checks it and queues its processing', async () => {
    const a = await owner('upload');
    const upload = await presign(
      a,
      photo({ mime: 'IMAGE/PNG', filename: 'C:\\menu\\fattoush.png' }),
    );
    expect(upload).toMatchObject({ method: 'PUT', headers: { 'content-type': 'image/png' } });
    expect(Date.parse(upload.expiresAt) - Date.now()).toBeGreaterThan(9 * 60 * 1000);

    // The original waits in the private bucket under the organisation's prefix.
    const row = await rowOf(upload.assetId);
    expect(row).toEqual({
      bucket,
      key: `uploads/${a.orgId}/${upload.assetId}`,
      status: 'pending',
      org: a.orgId,
    });

    expect((await put(upload, bytes(16))).status).toBe(200);
    const res = await complete(a, upload.assetId);
    expect(res.statusCode, res.body).toBe(200);
    const view = res.json<AssetView>();
    expect(view).toMatchObject({
      id: upload.assetId,
      kind: 'image',
      status: 'pending',
      mime: 'image/png',
      bytes: 16,
      width: null,
      height: null,
      thumbhash: null,
      variants: [],
      originalFilename: 'fattoush.png',
    });

    const job = await jobOf(upload.assetId);
    expect(job?.data).toEqual({ assetId: upload.assetId, organizationId: a.orgId });

    const read = await a.client.get(`/v1/assets/${upload.assetId}`);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual(view);

    const audits = await query<{ action: string; after: unknown }>(
      'select action, after from audit_logs where entity_id = $1 order by id',
      [upload.assetId],
    );
    expect(audits).toEqual([
      { action: 'asset.create', after: { kind: 'image', mime: 'image/png', bytes: 16 } },
      { action: 'asset.complete', after: { kind: 'image', mime: 'image/png', bytes: 16 } },
    ]);
  });

  it('completes twice with one job', async () => {
    const a = await owner('twice');
    const upload = await presign(a);
    await put(upload, bytes(16));
    expect((await complete(a, upload.assetId)).statusCode).toBe(200);
    expect((await complete(a, upload.assetId)).statusCode).toBe(200);
    const jobs = await app.get(QueueProducer).queue('image.process').getJobs();
    expect(jobs.filter((job) => job.id === `asset-${upload.assetId}`)).toHaveLength(1);
  });

  it.each([
    ['heic_not_supported', photo({ mime: 'image/heic', filename: 'IMG_0001.HEIC' })],
    ['heic_not_supported', photo({ mime: 'image/heif' })],
    ['type_not_allowed', photo({ mime: 'image/gif' })],
    ['type_not_allowed', photo({ kind: 'pdf', mime: 'image/png' })],
    ['too_large', photo({ bytes: 10 * MB + 1 })],
    ['too_large', photo({ kind: 'spreadsheet', mime: 'text/csv', bytes: 5 * MB + 1 })],
  ])('refuses a presign with %s, before anything is stored', async (reason, body) => {
    const a = await owner(`refuse-${reason}`);
    const res = await a.client.post('/v1/assets/presign', body, key());
    expect(res.statusCode, res.body).toBe(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ code: 'UPLOAD_REJECTED', reason });
    const rows = await query('select 1 from assets where organization_id = $1', [a.orgId]);
    expect(rows).toEqual([]);
  });

  it('accepts each kind at its size limit', async () => {
    const a = await owner('limits');
    for (const body of [
      photo({ mime: 'image/webp', bytes: 10 * MB }),
      photo({ kind: 'pdf', mime: 'application/pdf', bytes: 20 * MB, filename: 'menu.pdf' }),
      photo({
        kind: 'spreadsheet',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes: 5 * MB,
        filename: 'menu.xlsx',
      }),
    ]) {
      await presign(a, body);
    }
  });

  it.each([
    ['no kind', { mime: 'image/png', bytes: 16, filename: 'a.png' }],
    ['an unknown kind', photo({ kind: 'video' })],
    ['zero bytes', photo({ bytes: 0 })],
    ['a fractional size', photo({ bytes: 1.5 })],
    ['a type that is not type/subtype', photo({ mime: 'png' })],
    ['an empty file name', photo({ filename: '   ' })],
    ['an extra field', { ...photo(), bucket: 'radd-assets' }],
  ])('validates the presign body: %s', async (_name, body) => {
    const a = await owner('validate');
    const res = await a.client.post('/v1/assets/presign', body, key());
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('replays a presign with the same key: one file, the same link', async () => {
    const a = await owner('replay');
    const headers = key();
    const first = await a.client.post('/v1/assets/presign', photo(), headers);
    const again = await a.client.post('/v1/assets/presign', photo(), headers);
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
    const rows = await query('select 1 from assets where organization_id = $1', [a.orgId]);
    expect(rows).toHaveLength(1);
  });

  it('requires an idempotency key on both writes', async () => {
    const a = await owner('no-key');
    const upload = await presign(a);
    for (const res of [
      await a.client.post('/v1/assets/presign', photo()),
      await a.client.post(`/v1/assets/${upload.assetId}/complete`),
    ]) {
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    }
  });

  it('refuses to complete before anything was uploaded', async () => {
    const a = await owner('early');
    const upload = await presign(a);
    const res = await complete(a, upload.assetId);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'UPLOAD_REJECTED', reason: 'not_uploaded' });
    expect((await rowOf(upload.assetId)).status).toBe('pending');
    expect(await jobOf(upload.assetId)).toBeUndefined();
    // Uploading afterwards still works.
    await put(upload, bytes(16));
    expect((await complete(a, upload.assetId)).statusCode).toBe(200);
  });

  it('has the bucket refuse an upload that is not what was signed', async () => {
    const a = await owner('bucket');
    const upload = await presign(a);
    expect((await put(upload, bytes(17))).status).toBe(403);
    expect((await put(upload, bytes(15))).status).toBe(403);
    expect((await put(upload, bytes(16), { 'content-type': 'image/jpeg' })).status).toBe(403);
    const row = await rowOf(upload.assetId);
    await expect(direct.head(row.bucket, row.key)).resolves.toBeNull();
  });

  it.each([
    ['size_mismatch', bytes(32), 'image/png'],
    ['type_mismatch', bytes(16), 'text/html'],
  ])('deletes an object with a %s and does not queue it', async (reason, body, contentType) => {
    const a = await owner(`mismatch-${reason}`);
    const upload = await presign(a);
    const row = await rowOf(upload.assetId);
    // As if the bucket had not enforced the signature.
    await direct.put({ bucket: row.bucket, key: row.key, body, contentType });
    const res = await complete(a, upload.assetId);
    expect(res.statusCode, res.body).toBe(422);
    expect(res.json()).toMatchObject({ code: 'UPLOAD_REJECTED', reason });
    await expect(direct.head(row.bucket, row.key)).resolves.toBeNull();
    expect(await jobOf(upload.assetId)).toBeUndefined();
    expect((await rowOf(upload.assetId)).status).toBe('pending');
  });

  it('hides another organisation’s files', async () => {
    const a = await owner('mine');
    const b = await owner('theirs');
    const upload = await presign(b);
    await put(upload, bytes(16));
    for (const res of [
      await a.client.get(`/v1/assets/${upload.assetId}`),
      await complete(a, upload.assetId),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ code: 'NOT_FOUND', detail: 'File not found' });
    }
    expect(await jobOf(upload.assetId)).toBeUndefined();
    // The same answer for an ID that exists nowhere; one that is not a UUID is malformed.
    expect((await a.client.get(`/v1/assets/${uuidv7()}`)).statusCode).toBe(404);
    expect((await a.client.get('/v1/assets/not-a-uuid')).json()).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});
