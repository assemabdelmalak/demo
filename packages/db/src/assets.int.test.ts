import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { detectIntegrationRuntime, type StartedService, startPostgres } from '@radd/config/testing';
import { uuidv7 } from '@radd/shared';

import { createDb, type DbHandle } from './client.js';
import { AssetsRepository } from './repositories/assets.js';
import { withTenant } from './tenant.js';
import { createOrganization, createTestDatabase, type TestDatabase } from './testing/index.js';

const runtime = await detectIntegrationRuntime(['postgres']);

describe.skipIf(!runtime.ready)('assets: processing outcome (ADR-040)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let app: DbHandle;
  let worker: DbHandle;
  let orgA: string;
  let orgB: string;
  const assets = new AssetsRepository();

  const pendingAsset = (organizationId: string) => {
    const id = uuidv7();
    return withTenant(app.db, organizationId, () =>
      assets.create({
        id,
        kind: 'image',
        bucket: 'radd-private',
        storageKey: `uploads/${organizationId}/${id}`,
        mime: 'image/png',
        bytes: 10,
        originalFilename: 'dish.png',
        uploadedByUserId: null,
      }),
    );
  };

  const processed = {
    width: 800,
    height: 600,
    thumbhash: 'AAAA',
    variants: [{ format: 'webp' as const, width: 320, key: 'k/320.webp', bytes: 100 }],
  };

  beforeAll(async () => {
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin });
    app = createDb({ url: database.urls.runtime });
    worker = createDb({ url: database.urls.worker });
    orgA = (await createOrganization(admin.db)).id;
    orgB = (await createOrganization(admin.db)).id;
  });

  afterAll(async () => {
    await Promise.all([admin.close(), app.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('lets the worker mark a pending asset ready, once', async () => {
    const asset = await pendingAsset(orgA);
    const ready = await withTenant(worker.db, orgA, () => assets.markReady(asset.id, processed));
    expect(ready).toMatchObject({ status: 'ready', failureReason: null, ...processed });
    // A repeated or late run changes nothing.
    await expect(
      withTenant(worker.db, orgA, () => assets.markFailed(asset.id, 'unreadable')),
    ).resolves.toBeUndefined();
    await expect(
      withTenant(worker.db, orgA, () => assets.markReady(asset.id, processed)),
    ).resolves.toBeUndefined();
  });

  it('records why an asset failed', async () => {
    const asset = await pendingAsset(orgA);
    const failed = await withTenant(worker.db, orgA, () =>
      assets.markFailed(asset.id, 'type_mismatch'),
    );
    expect(failed).toMatchObject({ status: 'failed', failureReason: 'type_mismatch' });
    await expect(
      withTenant(worker.db, orgA, () => assets.markReady(asset.id, processed)),
    ).resolves.toBeUndefined();
  });

  it('cannot touch another organisation’s asset', async () => {
    const asset = await pendingAsset(orgB);
    await expect(
      withTenant(worker.db, orgA, () => assets.markReady(asset.id, processed)),
    ).resolves.toBeUndefined();
    await expect(
      withTenant(worker.db, orgB, () => assets.findById(asset.id)),
    ).resolves.toMatchObject({ status: 'pending' });
  });

  it('keeps a reason exactly on failed assets, from the known list', async () => {
    const asset = await pendingAsset(orgA);
    const update = (set: string) =>
      admin.pool.query(`update assets set ${set} where id = $1`, [asset.id]);
    await expect(update(`status = 'failed'`)).rejects.toThrow(/assets_failed_has_reason_check/);
    await expect(update(`failure_reason = 'unreadable'`)).rejects.toThrow(
      /assets_failed_has_reason_check/,
    );
    await expect(update(`status = 'failed', failure_reason = 'gremlins'`)).rejects.toThrow(
      /assets_failure_reason_check/,
    );
    await expect(update(`status = 'failed', failure_reason = 'unreadable'`)).resolves.toBeDefined();
  });
});
