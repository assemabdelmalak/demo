import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { detectIntegrationRuntime, type StartedService, startPostgres } from '@radd/config/testing';

import { createDb, type DbHandle } from '../client.js';
import { optionId, SEED_IDS, seedIds } from '../seed/rows.js';
import { runSeed } from '../seed/run.js';
import { withTenant } from '../tenant.js';
import { createTestDatabase, type TestDatabase } from '../testing/index.js';
import { reconcileAllergenConfirmation } from './menu-allergens.js';

const runtime = await detectIntegrationRuntime(['postgres']);

const SECRET = 'an integration-test secret of a realistic length 1234';
const HUMMUS = seedIds.dish('hummus');
const MIXED_GRILL = seedIds.dish('mixed-grill');
const VINE_LEAVES = seedIds.dish('vine-leaves');

/**
 * The one confirmation rule (ADR-039, ALLERGEN_SAFETY §3.5 and §3.6), against the seeded dishes:
 * every change the spec lists clears a confirmation, the others never do, and a seeded dish's
 * fingerprint read back from the database matches the one the seed wrote.
 */
describe.skipIf(!runtime.ready)('reconcileAllergenConfirmation (ADR-039)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let superuser: DbHandle;
  let app: DbHandle;

  const exec = (query: ReturnType<typeof sql>) => superuser.db.execute(query);
  const reconcile = (ids: string[]) =>
    withTenant(app.db, SEED_IDS.organization, (tx) =>
      reconcileAllergenConfirmation(tx, SEED_IDS.organization, ids),
    );
  async function state(id: string) {
    const result = await superuser.db.execute<{
      confirmed: boolean;
      review: boolean;
      hash: string | null;
      rows_confirmed: number;
    }>(sql`
      select i.allergens_confirmed_at is not null as confirmed,
             i.allergens_need_review as review,
             i.allergens_basis_hash as hash,
             (select count(*)::int from menu_item_allergens a
               where a.item_id = i.id and a.confirmed_at is not null) as rows_confirmed
        from menu_items i where i.id = ${id}`);
    return result.rows[0];
  }
  const confirmedState = { confirmed: true, review: false, rows_confirmed: 14 };
  const clearedState = { confirmed: false, review: true, hash: null, rows_confirmed: 0 };

  beforeAll(async () => {
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    superuser = createDb({ url: database.urls.superuser, max: 2 });
    app = createDb({ url: database.urls.runtime, max: 2 });
  });

  // The seed puts back whatever a test changed, so each test starts from SEED_DATA. It never
  // deletes, so the rows a test adds go first.
  beforeEach(async () => {
    await exec(sql`delete from menu_item_ingredients where item_id = ${HUMMUS} and position = 9`);
    await exec(
      sql`delete from menu_item_modifier_groups where item_id = ${HUMMUS} and group_id = ${seedIds.group('G3')}`,
    );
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

  it("reads a seeded dish's basis exactly as the seed fingerprinted it", async () => {
    const all = await superuser.db.execute<{ id: string }>(
      sql`select id from menu_items where allergens_confirmed_at is not null`,
    );
    expect(all.rows.length).toBe(24);
    expect(await reconcile(all.rows.map((row) => row.id))).toEqual([]);
    expect(await state(MIXED_GRILL)).toMatchObject(confirmedState);
  });

  it.each<[string, string, ReturnType<typeof sql>]>([
    [
      'the description, in any language',
      HUMMUS,
      sql`update menu_items set description = '{"ar":"حمص بالطحينة"}' where id = ${HUMMUS}`,
    ],
    [
      'an ingredient renamed',
      HUMMUS,
      sql`update menu_item_ingredients set name = '{"en":"Sesame paste"}' where item_id = ${HUMMUS} and position = 1`,
    ],
    [
      'an ingredient added',
      HUMMUS,
      sql`insert into menu_item_ingredients (id, organization_id, restaurant_id, item_id, name, position)
          select gen_random_uuid(), organization_id, restaurant_id, id, '{"en":"Pine nuts"}', 9
            from menu_items where id = ${HUMMUS}`,
    ],
    [
      "an ingredient's flags",
      HUMMUS,
      sql`update menu_item_ingredients set is_removable = not is_removable where item_id = ${HUMMUS} and position = 0`,
    ],
    [
      'a group detached',
      MIXED_GRILL,
      sql`delete from menu_item_modifier_groups where item_id = ${MIXED_GRILL} and group_id = ${seedIds.group('G3')}`,
    ],
    [
      'a group attached',
      HUMMUS,
      sql`insert into menu_item_modifier_groups (organization_id, restaurant_id, item_id, group_id)
          select organization_id, restaurant_id, id, ${seedIds.group('G3')} from menu_items where id = ${HUMMUS}`,
    ],
    [
      'an attached group deleted',
      MIXED_GRILL,
      sql`update modifier_groups set deleted_at = now() where id = ${seedIds.group('G3')}`,
    ],
    [
      "an attached option's allergens",
      MIXED_GRILL,
      sql`update modifier_options set adds_allergens = '{eggs,mustard}' where id = ${optionId('G3', 'extra-garlic-sauce')}`,
    ],
    [
      'an attached option deleted',
      MIXED_GRILL,
      sql`update modifier_options set deleted_at = now() where id = ${optionId('G2', 'salad')}`,
    ],
    [
      'a status',
      HUMMUS,
      sql`update menu_item_allergens set status = 'may_contain' where item_id = ${HUMMUS} and allergen = 'tree_nuts'`,
    ],
    [
      'an owner note',
      HUMMUS,
      sql`update menu_item_allergens set notes = '{"en":"Made in a kitchen that uses nuts"}' where item_id = ${HUMMUS} and allergen = 'tree_nuts'`,
    ],
  ])('clears the confirmation when %s changes (AS §3.5)', async (_what, item, change) => {
    expect(await state(item)).toMatchObject(confirmedState);
    await exec(change);
    expect(await reconcile([item])).toEqual([item]);
    expect(await state(item)).toEqual(clearedState);
    // Once cleared, nothing is left to clear.
    expect(await reconcile([item])).toEqual([]);
  });

  it.each<[string, ReturnType<typeof sql>]>([
    [
      'the name',
      sql`update menu_items set name = '{"en":"Hommos","ar":"حمّص"}' where id = ${HUMMUS}`,
    ],
    ['the price', sql`update menu_items set base_price_minor = 650 where id = ${HUMMUS}`],
    ['the position', sql`update menu_items set position = 7 where id = ${HUMMUS}`],
    ['the availability', sql`update menu_items set is_available = false where id = ${HUMMUS}`],
    ['the photo', sql`update menu_items set image_asset_id = null where id = ${HUMMUS}`],
    [
      'the visibility and tags',
      sql`update menu_items set is_visible = false, item_tags = '{new}' where id = ${HUMMUS}`,
    ],
    [
      "an unattached group's option",
      sql`update modifier_options set adds_allergens = '{fish}' where id = ${optionId('G1', 'chicken')}`,
    ],
    [
      'a suggestion',
      sql`update menu_item_allergens set suggested_status = 'contains', suggestion_source = 'ai' where item_id = ${HUMMUS}`,
    ],
  ])('keeps the confirmation when %s changes (AS §3.6)', async (_what, change) => {
    await exec(change);
    expect(await reconcile([HUMMUS])).toEqual([]);
    expect(await state(HUMMUS)).toMatchObject(confirmedState);
  });

  it('leaves unconfirmed dishes as they are and checks each dish once', async () => {
    await exec(
      sql`update menu_items set description = '{"en":"Rolled"}' where id in (${VINE_LEAVES}, ${HUMMUS})`,
    );
    expect(await reconcile([VINE_LEAVES, HUMMUS, HUMMUS, MIXED_GRILL])).toEqual([HUMMUS]);
    expect(await state(VINE_LEAVES)).toEqual(clearedState);
    expect(await state(MIXED_GRILL)).toMatchObject(confirmedState);
  });

  it('clears a confirmation that has no fingerprint, rather than trusting it', async () => {
    await exec(sql`update menu_items set allergens_basis_hash = null where id = ${HUMMUS}`);
    expect(await reconcile([HUMMUS])).toEqual([HUMMUS]);
  });

  it("touches only the caller's organisation", async () => {
    await exec(sql`update menu_items set description = '{"en":"x"}' where id = ${HUMMUS}`);
    const other = '019b78c9-0000-7000-8000-00000000abcd';
    expect(
      await withTenant(app.db, other, (tx) => reconcileAllergenConfirmation(tx, other, [HUMMUS])),
    ).toEqual([]);
    expect(await state(HUMMUS)).toMatchObject({ confirmed: true });
  });
});
