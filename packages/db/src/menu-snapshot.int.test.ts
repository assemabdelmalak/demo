import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { detectIntegrationRuntime, type StartedService, startPostgres } from '@radd/config/testing';
import { menuSnapshotSchema } from '@radd/shared';
import { menuSnapshotHash } from '@radd/shared/node';

import { createDb, type DbHandle } from './client.js';
import {
  buildDraftSnapshot,
  findPublicMenuVersion,
  type PublishMenuResult,
  publishMenuVersion,
  withSnapshotTransaction,
} from './menu-snapshot-queries.js';
import { MenuVersionsRepository } from './repositories/menu-versions.js';
import { SEED_IDS, seedIds } from './seed/rows.js';
import { runSeed } from './seed/run.js';
import { withPublic, withTenant } from './tenant.js';
import { createRestaurant, createTestDatabase, type TestDatabase } from './testing/index.js';

const runtime = await detectIntegrationRuntime(['postgres']);

const SECRET = 'an integration-test secret of a realistic length 1234';
const ORG = SEED_IDS.organization;
const RESTAURANT = SEED_IDS.restaurant;
const OWNER = SEED_IDS.users.owner;
const HUMMUS = seedIds.dish('hummus');

function published(result: PublishMenuResult) {
  if (result.outcome !== 'published') throw new Error(`expected a publish, got ${result.outcome}`);
  return result;
}

/**
 * Publishing against the seeded restaurant (ADR-041): the version row, the pointer and status,
 * one consistent read with a retry, and what diners can read back under `withPublic`.
 */
describe.skipIf(!runtime.ready)('publishMenuVersion (ADR-041)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let superuser: DbHandle;
  let app: DbHandle;

  const exec = (query: ReturnType<typeof sql>) => superuser.db.execute(query);
  const publish = (restaurantId = RESTAURANT) =>
    withSnapshotTransaction(app.db, ORG, () =>
      publishMenuVersion({ restaurantId, publishedByUserId: OWNER }),
    );
  /** A change diners would see, so the next publish has something to publish. */
  let nudges = 0;
  const nudge = async () => {
    nudges += 1;
    await exec(
      sql`update restaurants set city = ${`Beirut ${String(nudges)}`} where id = ${RESTAURANT}`,
    );
  };
  async function restaurantState(id = RESTAURANT) {
    const result = await exec(sql`
      select r.status, v.version from restaurants r
        left join menu_versions v on v.id = r.published_menu_version_id
       where r.id = ${id}`);
    return result.rows[0] as { status: string; version: number | null };
  }

  beforeAll(async () => {
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    superuser = createDb({ url: database.urls.superuser, max: 2 });
    app = createDb({ url: database.urls.runtime, max: 4 });
    await runSeed({
      runtimeUrl: database.urls.runtime,
      adminUrl: database.urls.admin,
      authSecret: SECRET,
      appEnv: 'test',
      withSession: false,
    });
  });

  afterAll(async () => {
    await Promise.all([superuser.close(), app.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('publishes the next version, points the live restaurant at it and stores what it built', async () => {
    const before = await restaurantState();
    await nudge();
    const result = published(await publish());
    const number = (before.version ?? 0) + 1;
    expect(result.version.version).toBe(number);
    expect(result.previousVersion).toBe(before.version);
    expect(await restaurantState()).toEqual({ status: 'live', version: number });

    const stored = await withTenant(app.db, ORG, () =>
      new MenuVersionsRepository().find(RESTAURANT, result.version.id),
    );
    const snapshot = menuSnapshotSchema.parse(stored?.snapshot);
    expect(snapshot.version).toBe(number);
    const { version: _v, publishedAt: _p, ...content } = snapshot;
    expect(menuSnapshotHash(content)).toBe(result.version.snapshotHash);
    expect(result.stats.items).toBe(Object.keys(snapshot.items).length);
    expect(result.version.stats).toEqual(result.stats);
    expect(result.version.aiContextTokens).toBeGreaterThan(0);
    // No key of an owner's working state reaches the stored version.
    expect(JSON.stringify(stored?.snapshot)).not.toMatch(/suggest|position|kitchenStation/i);

    const draft = await withTenant(app.db, ORG, () => buildDraftSnapshot(RESTAURANT));
    expect(draft?.hash).toBe(result.version.snapshotHash);
  });

  it('publishes a price change as the next version and leaves the last one as it was', async () => {
    await nudge();
    const first = published(await publish());
    await exec(sql`update menu_items set base_price_minor = 650 where id = ${HUMMUS}`);
    const second = published(await publish());
    expect(second.version.version).toBe(first.version.version + 1);
    expect(second.version.snapshotHash).not.toBe(first.version.snapshotHash);
    expect(second.diff.priceChanges).toEqual([
      expect.objectContaining({ id: HUMMUS, from: 500, to: 650 }),
    ]);

    const old = await withTenant(app.db, ORG, () =>
      new MenuVersionsRepository().find(RESTAURANT, first.version.id),
    );
    expect(old?.snapshotHash).toBe(first.version.snapshotHash);
    expect(menuSnapshotSchema.parse(old?.snapshot).items[HUMMUS]?.price).toBe(500);
    await exec(sql`update menu_items set base_price_minor = 500 where id = ${HUMMUS}`);
  });

  it('publishes nothing when the draft is what diners already see', async () => {
    await nudge();
    const first = published(await publish());
    const before = await exec(sql`select count(*)::int as n from menu_versions`);
    expect(await publish()).toEqual({ outcome: 'unchanged', version: first.version });
    expect(await exec(sql`select count(*)::int as n from menu_versions`)).toMatchObject({
      rows: before.rows,
    });
    // A change undone is no change either: the hash covers the content, not the edits.
    await exec(sql`update menu_items set base_price_minor = 650 where id = ${HUMMUS}`);
    await exec(sql`update menu_items set base_price_minor = 500 where id = ${HUMMUS}`);
    expect(await publish()).toEqual({ outcome: 'unchanged', version: first.version });
  });

  it('publishes one of two simultaneous publishes, and retries the other into "unchanged"', async () => {
    const { version: before } = await restaurantState();
    await nudge();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));

    // The first holds the restaurant's lock until released; the second starts meanwhile, reads
    // the old pointer from its snapshot, waits on the lock and must be retried once to publish.
    const first = withSnapshotTransaction(app.db, ORG, async () => {
      const result = await publishMenuVersion({
        restaurantId: RESTAURANT,
        publishedByUserId: OWNER,
      });
      locked();
      await held;
      return result;
    });
    await lockTaken;
    const second = withSnapshotTransaction(app.db, ORG, () =>
      publishMenuVersion({ restaurantId: RESTAURANT, publishedByUserId: OWNER }),
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    const [a, b] = await Promise.all([first, second]);
    // Without the retry the second fails to serialise; with it, it sees the first's version.
    expect(published(a).version.version).toBe((before ?? 0) + 1);
    expect(b).toEqual({ outcome: 'unchanged', version: published(a).version });
  });

  it('serves diners the current version only, and nothing of a restaurant that is not live', async () => {
    await nudge();
    const current = published(await publish());
    const seen = await findPublicMenuVersion(app.db, RESTAURANT);
    expect(seen?.version).toBe(current.version.version);
    expect(seen?.snapshotHash).toBe(current.version.snapshotHash);

    const all = await withPublic(app.db, (tx) =>
      tx.execute<{ version: number }>(
        sql`select version from menu_versions where restaurant_id = ${RESTAURANT}`,
      ),
    );
    expect(all.rows).toEqual([{ version: current.version.version }]);

    await exec(sql`update restaurants set status = 'suspended' where id = ${RESTAURANT}`);
    try {
      expect(await findPublicMenuVersion(app.db, RESTAURANT)).toBeUndefined();
      // Publishing never lifts a suspension.
      await nudge();
      published(await publish());
      expect((await restaurantState()).status).toBe('suspended');
      expect(await findPublicMenuVersion(app.db, RESTAURANT)).toBeUndefined();
    } finally {
      await exec(sql`update restaurants set status = 'live' where id = ${RESTAURANT}`);
    }
    expect(await findPublicMenuVersion(app.db, 'not-a-uuid')).toBeUndefined();
  });

  it('refuses an empty menu and leaves a new restaurant a draft', async () => {
    const empty = await createRestaurant(superuser.db, ORG);
    expect(await publish(empty.id)).toEqual({ outcome: 'empty' });
    expect(await restaurantState(empty.id)).toEqual({ status: 'draft', version: null });
    expect(await publish('01890000-0000-7000-8000-000000000000')).toEqual({
      outcome: 'not_found',
    });
  });

  it('publishes only processed images, as CDN keys', async () => {
    const image = (id: string, status: 'ready' | 'pending') => sql`
      insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, width, height,
                          thumbhash, variants, status)
      values (${id}, ${ORG}, 'image', 'radd-assets', ${`test/${id}.jpg`}, 'image/jpeg', 2048,
              ${status === 'ready' ? 800 : null}, ${status === 'ready' ? 600 : null}, null,
              ${JSON.stringify(
                status === 'ready'
                  ? [{ format: 'webp', width: 400, key: `test/${id}-400.webp`, bytes: 900 }]
                  : [],
              )}::jsonb, ${status})`;
    const ready = '01890000-0000-7000-8000-00000000a001';
    const pending = '01890000-0000-7000-8000-00000000a002';
    await exec(image(ready, 'ready'));
    await exec(image(pending, 'pending'));
    const dishImage = async (assetId: string | null) => {
      await exec(sql`update menu_items set image_asset_id = ${assetId} where id = ${HUMMUS}`);
      const draft = await withTenant(app.db, ORG, () => buildDraftSnapshot(RESTAURANT));
      return draft?.content.items[HUMMUS]?.image;
    };
    try {
      expect(await dishImage(ready)).toEqual({
        width: 800,
        height: 600,
        thumbhash: null,
        variants: [{ format: 'webp', width: 400, key: `test/${ready}-400.webp` }],
      });
      expect(await dishImage(pending)).toBeNull();
    } finally {
      await dishImage(null);
    }
  });
});
