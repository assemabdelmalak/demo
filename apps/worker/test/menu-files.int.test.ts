import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { detectIntegrationRuntime, startPostgres, type StartedService } from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import {
  createOrganization,
  createRestaurant,
  createTestDatabase,
  type TestDatabase,
} from '@radd/db/testing';
import {
  type AssetKind,
  type ImportStatus,
  menuPageKey,
  UNUSED_MENU_FILE_DAYS,
  uploadKey,
  uuidv7,
} from '@radd/shared';
import { MemoryObjectStorage } from '@radd/storage';

import { MenuFilesCleaner } from '../src/imports/menu-files-cleaner';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres']);

const BUCKET = 'radd-private';

/** A bucket that refuses to delete some objects, as during an outage. */
class StubbornStorage extends MemoryObjectStorage {
  readonly stuck = new Set<string>();

  override delete(bucket: string, key: string): Promise<void> {
    if (this.stuck.has(key)) return Promise.reject(new Error('storage unavailable (test)'));
    return super.delete(bucket, key);
  }
}

describe.skipIf(!runtime.ready)('db.maintenance: menu files at their date (ADR-076)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: DbHandle;
  let cleaner: MenuFilesCleaner;
  const storage = new StubbornStorage();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await admin.pool.query(text, values)).rows as T[];

  async function place() {
    const org = await createOrganization(admin.db);
    const restaurant = await createRestaurant(admin.db, org.id);
    return { orgId: org.id, rid: restaurant.id };
  }
  type Place = Awaited<ReturnType<typeof place>>;

  /** A file in storage and its row, uploaded `days` ago. */
  async function file(
    at: Place,
    { kind = 'menu_page', days = 0, status = 'ready' }: Partial<FileOptions> = {},
  ) {
    const id = uuidv7();
    const key =
      kind === 'menu_page' && status === 'ready'
        ? menuPageKey(at.orgId, id)
        : uploadKey(at.orgId, id);
    storage.store(BUCKET, key, new Uint8Array([1]), 'image/jpeg');
    await query(
      `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, status,
                           failure_reason, original_filename, created_at)
       values ($1, $2, $3, $4, $5, 'image/jpeg', 1, $6, $7, 'my menu.jpg', now() - make_interval(days => $8))`,
      [id, at.orgId, kind, BUCKET, key, status, status === 'failed' ? 'too_small' : null, days],
    );
    return { id, key };
  }
  interface FileOptions {
    kind: AssetKind;
    days: number;
    status: 'pending' | 'ready' | 'failed';
  }

  /** An import whose files are due `due` days from now, with something read from each page. */
  async function imported(at: Place, due: number, status: ImportStatus, files: { id: string }[]) {
    const id = uuidv7();
    await query(
      `insert into import_jobs (id, organization_id, restaurant_id, status, source_asset_ids, options,
                                draft, warnings, usage, delete_files_at)
       values ($1, $2, $3, $4, $5, '{}', '{"dishes":["Hummus"]}', '["price"]', '{"costMicros":7}',
               now() + make_interval(days => $6))`,
      [id, at.orgId, at.rid, status, files.map((one) => one.id), due],
    );
    for (const one of files) {
      await query(
        `insert into import_job_pages (id, organization_id, restaurant_id, import_job_id, asset_id,
                                       page_index, status, result, usage, model)
         values (gen_random_uuid(), $1, $2, $3, $4, 0, 'done', '{"text":"Hummus 4.50"}',
                 '{"costMicros":7}', 'claude')`,
        [at.orgId, at.rid, id, one.id],
      );
    }
    return id;
  }

  const importRow = async (id: string) =>
    (
      await query(
        `select status, draft, warnings, usage, files_deleted_at is not null as deleted
           from import_jobs where id = $1`,
        [id],
      )
    )[0];
  const pageRows = (id: string) =>
    query('select result, usage, model from import_job_pages where import_job_id = $1', [id]);
  const fileRow = async (id: string) =>
    (
      await query(
        `select deleted_at is not null as deleted, original_filename as name
           from assets where id = $1`,
        [id],
      )
    )[0];
  const stored = (key: string) => storage.objects.has(`${BUCKET}/${key}`);

  beforeAll(async () => {
    Logger.overrideLogger(false);
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 2 });
    worker = createDb({ url: database.urls.worker, max: 2 });
    cleaner = new MenuFilesCleaner(worker, storage);
  });

  afterAll(async () => {
    await Promise.all([admin.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('deletes photos, page texts and the draft at their date, and keeps counts and cost', async () => {
    const at = await place();
    const files = [await file(at), await file(at)];
    // An upload link still worked after the photo was processed.
    const late = uploadKey(at.orgId, files[0]?.id ?? '');
    storage.store(BUCKET, late, new Uint8Array([2]), 'image/jpeg');
    const id = await imported(at, -1, 'applied', files);

    await expect(cleaner.run()).resolves.toEqual({ imports: 1, unusedFiles: 0, failed: 0 });

    for (const one of files) {
      expect(stored(one.key)).toBe(false);
      expect(await fileRow(one.id)).toEqual({ deleted: true, name: null });
    }
    expect(stored(late)).toBe(false);
    expect(await importRow(id)).toEqual({
      status: 'applied',
      draft: null,
      warnings: [],
      usage: { costMicros: 7 },
      deleted: true,
    });
    expect(await pageRows(id)).toEqual([
      { result: null, usage: { costMicros: 7 }, model: 'claude' },
      { result: null, usage: { costMicros: 7 }, model: 'claude' },
    ]);
    expect(
      await query(
        'select actor_type, organization_id, restaurant_id, after from audit_logs where entity_id = $1',
        [id],
      ),
    ).toEqual([
      {
        actor_type: 'system',
        organization_id: at.orgId,
        restaurant_id: at.rid,
        after: { statusBefore: 'applied', files: 2 },
      },
    ]);
    // Nothing is left to do, also with the import still in the table.
    await expect(cleaner.run()).resolves.toEqual({ imports: 0, unusedFiles: 0, failed: 0 });
  });

  it('leaves an import alone until its date, and ends one nobody finished', async () => {
    const at = await place();
    const elsewhere = await place();
    const kept = await file(at);
    const soon = await imported(at, 1, 'needs_review', [kept]);
    const forgotten = await imported(elsewhere, -1, 'needs_review', [await file(elsewhere)]);
    await expect(cleaner.run()).resolves.toMatchObject({ imports: 1, failed: 0 });
    expect(stored(kept.key)).toBe(true);
    expect(await importRow(soon)).toMatchObject({ status: 'needs_review', deleted: false });
    expect(await importRow(forgotten)).toMatchObject({ status: 'cancelled', deleted: true });
  });

  it('deletes menu files no import used after a week, and never a dish photo', async () => {
    const at = await place();
    const old = UNUSED_MENU_FILE_DAYS + 1;
    const gone = [
      await file(at, { days: old }),
      await file(at, { days: old, status: 'pending' }),
      await file(at, { days: old, status: 'failed' }),
      await file(at, { days: old, kind: 'spreadsheet' }),
      await file(at, { days: old, kind: 'pdf' }),
    ];
    const kept = [
      await file(at, { days: UNUSED_MENU_FILE_DAYS - 1 }),
      await file(at, { days: old, kind: 'image' }),
    ];
    const used = await file(at, { days: old });
    await imported(at, 5, 'needs_review', [used]);

    await expect(cleaner.run(2)).resolves.toEqual({ imports: 0, unusedFiles: 5, failed: 0 });
    for (const one of gone) {
      expect(stored(one.key)).toBe(false);
      expect(await fileRow(one.id)).toEqual({ deleted: true, name: null });
    }
    for (const one of [...kept, used]) {
      expect(stored(one.key)).toBe(true);
      expect(await fileRow(one.id)).toEqual({ deleted: false, name: 'my menu.jpg' });
    }
  });

  it('says so and tries again when storage would not delete a file; the rest still go', async () => {
    const a = await place();
    const b = await place();
    const stuck = await file(a);
    const fine = await file(b);
    storage.stuck.add(stuck.key);
    const first = await imported(a, -2, 'cancelled', [stuck]);
    const second = await imported(b, -1, 'cancelled', [fine]);
    await expect(cleaner.run(1)).resolves.toEqual({ imports: 0, unusedFiles: 0, failed: 1 });
    await expect(cleaner.run()).resolves.toEqual({ imports: 1, unusedFiles: 0, failed: 1 });
    expect(await importRow(first)).toMatchObject({ deleted: false });
    expect(await fileRow(stuck.id)).toMatchObject({ deleted: false });
    expect(await importRow(second)).toMatchObject({ deleted: true });

    storage.stuck.clear();
    await expect(cleaner.run()).resolves.toEqual({ imports: 1, unusedFiles: 0, failed: 0 });
    expect(stored(stuck.key)).toBe(false);
    expect(await importRow(first)).toMatchObject({ deleted: true });
  });
});
