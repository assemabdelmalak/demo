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
  type MenuDraft,
  type MenuItemView,
  type ModifierGroupView,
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
  return `opts-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

const option = (en: string, extra: Record<string, unknown> = {}) => ({
  name: { en },
  priceDeltaMinor: 0,
  isDefault: false,
  isAvailable: true,
  addsAllergens: [],
  ...extra,
});

/** An option of a group view as a list entry to send back, keeping its ID. */
const keep = (view: ModifierGroupView['options'][number], extra: Record<string, unknown> = {}) => ({
  id: view.id,
  name: view.name,
  priceDeltaMinor: view.priceDeltaMinor,
  isDefault: view.isDefault,
  isAvailable: view.isAvailable,
  addsAllergens: view.addsAllergens,
  ...extra,
});

describe.skipIf(!runtime.ready)(
  'groups of options and ingredients (P2-T05, P2-T06, ALLERGEN_SAFETY §3.5)',
  () => {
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

    const base = (rid: string) => `/v1/restaurants/${rid}`;

    /** A restaurant with one category, ready for dishes. */
    async function kitchen(account: Owner) {
      const res = await account.client.post(
        '/v1/restaurants',
        { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug: nextSlug() },
        key(),
      );
      expect(res.statusCode, res.body).toBe(201);
      const rid = res.json<{ id: string }>().id;
      const cat = await account.client.post(
        `${base(rid)}/categories`,
        { name: { en: 'Mezze' } },
        key(),
      );
      expect(cat.statusCode, cat.body).toBe(201);
      return { rid, categoryId: cat.json<{ id: string }>().id };
    }

    async function dish(
      account: Owner,
      rid: string,
      categoryId: string,
      body: Record<string, unknown> = {},
    ) {
      const res = await account.client.post(
        `${base(rid)}/items`,
        { categoryId, name: { en: 'Hummus' }, basePriceMinor: 650, ...body },
        key(),
      );
      expect(res.statusCode, res.body).toBe(201);
      return res.json<MenuItemView>();
    }

    async function group(account: Owner, rid: string, body: Record<string, unknown>) {
      const res = await account.client.post(`${base(rid)}/modifier-groups`, body, key());
      expect(res.statusCode, res.body).toBe(201);
      return res.json<ModifierGroupView>();
    }

    /** "Add protein": chicken +$3.00, halloumi +$2.50 adding milk (seed group G1). */
    const addProtein = (account: Owner, rid: string) =>
      group(account, rid, {
        name: { en: 'Add protein', ar: 'أضف بروتين' },
        options: [
          option('Chicken', { priceDeltaMinor: 300 }),
          option('Halloumi', { priceDeltaMinor: 250, addsAllergens: ['milk'] }),
        ],
      });

    async function getItem(account: Owner, rid: string, id: string) {
      const res = await account.client.get(`${base(rid)}/items/${id}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<MenuItemView>();
    }

    async function draft(account: Owner, rid: string) {
      const res = await account.client.get(`${base(rid)}/menu`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<MenuDraft>();
    }

    const audits = (action: string, entityId: string) =>
      query<{ before: unknown; after: unknown }>(
        `select before, after from audit_logs where action = $1 and entity_id = $2 order by id`,
        [action, entityId],
      );

    /**
     * Sets all 14 statuses and confirms them the way P2-T07 will, over the dish as the API shows
     * it. The fingerprint is the shared function's, so if the API read the dish's basis
     * differently, an unchanged save would clear the confirmation and these tests would fail.
     */
    async function confirmDish(account: Owner, rid: string, itemId: string) {
      const view = await getItem(account, rid, itemId);
      const groups = (await draft(account, rid)).modifierGroups;
      await query(
        `update menu_item_allergens
            set status = 'free', status_set_at = now(), confirmed_at = now()
          where item_id = $1`,
        [itemId],
      );
      const hash = allergenBasisHash({
        description: view.description,
        ingredients: view.ingredients.map(({ name, isKey, isRemovable }) => ({
          name,
          isKey,
          isRemovable,
        })),
        modifierGroups: view.modifierGroupIds.map((groupId) => ({
          id: groupId,
          options: (groups.find((entry) => entry.id === groupId)?.options ?? []).map((entry) => ({
            id: entry.id,
            addsAllergens: entry.addsAllergens,
          })),
        })),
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
      expect(await getItem(account, rid, itemId)).toMatchObject(confirmed);
    }

    const confirmed = {
      allergensNeedReview: false,
      allergensConfirmedAt: expect.any(String) as unknown,
    };
    const needsReview = { allergensNeedReview: true, allergensConfirmedAt: null };

    /** Rows of the dish's 14 allergens that are still confirmed. */
    const confirmedRows = async (itemId: string) =>
      (
        await query<{ n: number }>(
          `select count(*)::int as n from menu_item_allergens
            where item_id = $1 and confirmed_at is not null`,
          [itemId],
        )
      )[0]?.n;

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

    it('creates a group with its options in order, each unconfirmed, audited and replayable', async () => {
      const a = await owner('create');
      const { rid } = await kitchen(a);
      const body = {
        name: { en: 'Side', ar: 'طبق جانبي' },
        minSelect: 1,
        maxSelect: 1,
        options: [option('Fries', { isDefault: true }), option('Salad')],
      };
      const headers = key();
      const res = await a.client.post(`${base(rid)}/modifier-groups`, body, headers);
      expect(res.statusCode, res.body).toBe(201);
      const side = res.json<ModifierGroupView>();
      expect(side).toMatchObject({
        restaurantId: rid,
        minSelect: 1,
        maxSelect: 1,
        position: 0,
        itemCount: 0,
        options: [
          { name: { en: 'Fries' }, position: 0, isDefault: true, addsAllergensConfirmedAt: null },
          { name: { en: 'Salad' }, position: 1, isDefault: false, addsAllergensConfirmedAt: null },
        ],
      });

      const replay = await a.client.post(`${base(rid)}/modifier-groups`, body, headers);
      expect(replay.json<ModifierGroupView>().id).toBe(side.id);
      const protein = await addProtein(a, rid);
      // Optional and single-choice unless told otherwise; at the end of the list.
      expect(protein).toMatchObject({ minSelect: 0, maxSelect: 1, position: 1 });
      expect(protein.options[1]).toMatchObject({ priceDeltaMinor: 250, addsAllergens: ['milk'] });

      const [entry] = await audits('menu.modifier_group.create', side.id);
      expect(entry?.after).toMatchObject({ id: side.id, options: [{}, {}] });
      expect((await draft(a, rid)).modifierGroups.map((g) => g.id)).toEqual([side.id, protein.id]);
    });

    it('enforces the group rules: min ≤ max, enough options, defaults, names, prices', async () => {
      const a = await owner('rules');
      const { rid } = await kitchen(a);
      const errors = async (body: Record<string, unknown>) => {
        const res = await a.client.post(`${base(rid)}/modifier-groups`, body, key());
        expect(res.statusCode, res.body).toBe(400);
        return res.json<{ errors: { path: string }[] }>().errors.map((error) => error.path);
      };
      const two = [option('A'), option('B')];
      expect(
        await errors({ name: { en: 'G' }, minSelect: 2, maxSelect: 1, options: two }),
      ).toContain('minSelect');
      expect(await errors({ name: { en: 'G' }, options: [] })).toEqual(['options']);
      expect(await errors({ name: { en: 'G' }, minSelect: 3, maxSelect: 3, options: two })).toEqual(
        ['options'],
      );
      expect(
        await errors({
          name: { en: 'G' },
          options: [option('A', { isDefault: true }), option('B', { isDefault: true })],
        }),
      ).toEqual(['options']);
      expect(await errors({ name: { en: 'G' }, options: [option('A'), option(' a ')] })).toEqual([
        'options.1.name.en',
      ]);
      expect(await errors({ name: { ar: 'خيار' }, options: two })).toEqual(['name.en']);
      // Never below 0 (ADR-038), never above the currency's limit.
      expect(
        await errors({ name: { en: 'G' }, options: [option('A', { priceDeltaMinor: -100 })] }),
      ).toEqual(['options.0.priceDeltaMinor']);
      expect(
        await errors({
          name: { en: 'G' },
          options: [option('A', { priceDeltaMinor: 10_000_001 })],
        }),
      ).toEqual(['options.0.priceDeltaMinor']);
      expect(await errors({ name: { en: 'G' }, maxSelect: 0, options: two })).toEqual([
        'maxSelect',
      ]);
      expect((await draft(a, rid)).modifierGroups).toEqual([]);
    });

    it('counts a group edit as a change diners see without asking for allergens again', async () => {
      const a = await owner('edit');
      const { rid, categoryId } = await kitchen(a);
      const protein = await addProtein(a, rid);
      const hummus = await dish(a, rid, categoryId, { modifierGroupIds: [protein.id] });
      await confirmDish(a, rid, hummus.id);
      const version = (await getItem(a, rid, hummus.id)).contentVersion;

      // An unchanged save writes nothing.
      const same = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        { name: protein.name, options: protein.options.map((entry) => keep(entry)) },
        key(),
      );
      expect(same.statusCode, same.body).toBe(200);
      expect(await audits('menu.modifier_group.update', protein.id)).toHaveLength(0);
      expect((await getItem(a, rid, hummus.id)).contentVersion).toBe(version);

      // Names, limits, prices, defaults, availability and order are not allergen facts (§3.6).
      const [chicken, halloumi] = protein.options;
      if (!chicken || !halloumi) throw new Error('seeded options missing');
      const res = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        {
          name: { en: 'Add a protein' },
          maxSelect: 2,
          options: [
            keep(halloumi, { priceDeltaMinor: 275, isAvailable: false }),
            keep(chicken, { name: { en: 'Grilled chicken' }, isDefault: true }),
          ],
        },
        key(),
      );
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<ModifierGroupView>()).toMatchObject({
        maxSelect: 2,
        itemCount: 1,
        options: [
          { id: halloumi.id, priceDeltaMinor: 275, isAvailable: false, position: 0 },
          { id: chicken.id, name: { en: 'Grilled chicken' }, isDefault: true, position: 1 },
        ],
      });
      expect(await getItem(a, rid, hummus.id)).toMatchObject({
        ...confirmed,
        contentVersion: version + 1,
      });
      const [entry] = await audits('menu.modifier_group.update', protein.id);
      expect(Object.keys(entry?.after as object).sort()).toEqual(['maxSelect', 'name', 'options']);

      // The rules hold for the group as it will be: max back to 1 with two defaults is refused.
      const bad = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        {
          maxSelect: 1,
          options: [keep(halloumi, { isDefault: true }), keep(chicken, { isDefault: true })],
        },
        key(),
      );
      expect(bad.statusCode).toBe(400);
      // An option of another group is not this group's to keep.
      const side = await group(a, rid, { name: { en: 'Side' }, options: [option('Fries')] });
      const stray = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        { options: [keep(chicken), side.options[0] ? keep(side.options[0]) : {}] },
        key(),
      );
      expect(stray.statusCode).toBe(400);
      expect(stray.json()).toMatchObject({ errors: [{ path: 'options.1.id' }] });
    });

    it("clears an option's confirmation and every attached dish's when its allergens change", async () => {
      const a = await owner('cascade');
      const { rid, categoryId } = await kitchen(a);
      const protein = await addProtein(a, rid);
      const [chicken, halloumi] = protein.options;
      if (!chicken || !halloumi) throw new Error('options missing');
      const confirm = await a.client.post(
        `${base(rid)}/modifier-options/${halloumi.id}/confirm-allergens`,
        { addsAllergens: ['milk'] },
        key(),
      );
      expect(confirm.statusCode, confirm.body).toBe(200);

      const fattoush = await dish(a, rid, categoryId, {
        name: { en: 'Fattoush' },
        modifierGroupIds: [protein.id],
      });
      const hummus = await dish(a, rid, categoryId, { modifierGroupIds: [protein.id] });
      const tabbouleh = await dish(a, rid, categoryId, { name: { en: 'Tabbouleh' } });
      for (const id of [fattoush.id, hummus.id, tabbouleh.id]) await confirmDish(a, rid, id);

      const res = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        { options: [keep(chicken), keep(halloumi, { addsAllergens: ['milk', 'eggs'] })] },
        key(),
      );
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<ModifierGroupView>().options[1]).toMatchObject({
        // Kept in the order of the 14 allergens, whatever order they were sent in.
        addsAllergens: ['eggs', 'milk'],
        addsAllergensConfirmedAt: null,
      });
      // The other option keeps nothing to lose: it was never confirmed.
      expect(res.json<ModifierGroupView>().options[0]?.addsAllergensConfirmedAt).toBeNull();
      for (const id of [fattoush.id, hummus.id]) {
        expect(await getItem(a, rid, id)).toMatchObject(needsReview);
        expect(await confirmedRows(id)).toBe(0);
        const [entry] = await audits('menu.item.allergens_invalidated', id);
        expect(entry?.after).toMatchObject({ allergensNeedReview: true, groupId: protein.id });
        expect(entry?.before).toMatchObject({
          allergensConfirmedAt: expect.any(String) as unknown,
        });
      }
      // A dish without the group keeps its confirmation.
      expect(await getItem(a, rid, tabbouleh.id)).toMatchObject(confirmed);
      expect(await confirmedRows(tabbouleh.id)).toBe(14);

      // Adding an option, or deleting one, changes what the confirmation vouched for too.
      await confirmDish(a, rid, hummus.id);
      const current = res.json<ModifierGroupView>();
      const added = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        { options: [...current.options.map((entry) => keep(entry)), option('Shrimp')] },
        key(),
      );
      expect(added.statusCode, added.body).toBe(200);
      expect(await getItem(a, rid, hummus.id)).toMatchObject(needsReview);

      await confirmDish(a, rid, hummus.id);
      const removed = await a.client.patch(
        `${base(rid)}/modifier-groups/${protein.id}`,
        { options: current.options.slice(0, 1).map((entry) => keep(entry)) },
        key(),
      );
      expect(removed.statusCode, removed.body).toBe(200);
      expect(await getItem(a, rid, hummus.id)).toMatchObject(needsReview);
    });

    it("confirms an option's allergen impact only as the owner saw it", async () => {
      const a = await owner('confirm');
      const { rid, categoryId } = await kitchen(a);
      const side = await group(a, rid, {
        name: { en: 'Side' },
        minSelect: 1,
        options: [option('Fries', { isDefault: true }), option('Salad')],
      });
      const hummus = await dish(a, rid, categoryId, { modifierGroupIds: [side.id] });
      const fries = side.options[0];
      if (!fries) throw new Error('option missing');
      const url = `${base(rid)}/modifier-options/${fries.id}/confirm-allergens`;

      // A screen that showed other allergens cannot vouch for this list.
      const stale = await a.client.post(url, { addsAllergens: ['gluten'] }, key());
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ code: 'ALLERGENS_OUT_OF_DATE' });

      // "Adds nothing" is a fact the owner confirms too.
      const version = (await getItem(a, rid, hummus.id)).contentVersion;
      const ok = await a.client.post(url, { addsAllergens: [] }, key());
      expect(ok.statusCode, ok.body).toBe(200);
      const confirmedAt = ok.json<ModifierGroupView>().options[0]?.addsAllergensConfirmedAt;
      expect(confirmedAt).toEqual(expect.any(String));
      expect((await getItem(a, rid, hummus.id)).contentVersion).toBe(version + 1);
      const [entry] = await audits('menu.modifier_option.confirm_allergens', fries.id);
      expect(entry).toMatchObject({
        before: { addsAllergens: [], addsAllergensConfirmedAt: null },
        after: { addsAllergens: [], addsAllergensConfirmedAt: confirmedAt },
      });

      // Confirming again changes nothing.
      const again = await a.client.post(url, { addsAllergens: [] }, key());
      expect(again.json<ModifierGroupView>().options[0]?.addsAllergensConfirmedAt).toBe(
        confirmedAt,
      );
      expect(await audits('menu.modifier_option.confirm_allergens', fries.id)).toHaveLength(1);
      const missing = await a.client.post(
        `${base(rid)}/modifier-options/${uuidv7()}/confirm-allergens`,
        { addsAllergens: [] },
        key(),
      );
      expect(missing.statusCode).toBe(404);
    });

    it('attaches groups to a dish in order; another set asks for allergens again, another order does not', async () => {
      const a = await owner('attach');
      const { rid, categoryId } = await kitchen(a);
      const protein = await addProtein(a, rid);
      const side = await group(a, rid, { name: { en: 'Side' }, options: [option('Fries')] });
      const hummus = await dish(a, rid, categoryId);
      await confirmDish(a, rid, hummus.id);
      const url = `${base(rid)}/items/${hummus.id}/modifier-groups`;

      const res = await a.client.put(url, { groupIds: [side.id, protein.id] }, key());
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<MenuItemView>()).toMatchObject({
        modifierGroupIds: [side.id, protein.id],
        ...needsReview,
      });
      const [entry] = await audits('menu.item.update', hummus.id);
      expect(entry).toMatchObject({
        before: { modifierGroupIds: [], allergensNeedReview: false },
        after: { modifierGroupIds: [side.id, protein.id], allergensNeedReview: true },
      });

      // The order diners see them in is not an allergen fact.
      await confirmDish(a, rid, hummus.id);
      const reordered = await a.client.put(url, { groupIds: [protein.id, side.id] }, key());
      expect(reordered.json<MenuItemView>()).toMatchObject({
        modifierGroupIds: [protein.id, side.id],
        ...confirmed,
      });
      // The same groups again write nothing.
      const before = await audits('menu.item.update', hummus.id);
      await a.client.put(url, { groupIds: [protein.id, side.id] }, key());
      expect(await audits('menu.item.update', hummus.id)).toHaveLength(before.length);

      // Detaching through the dish's own save works the same way.
      const patched = await a.client.patch(
        `${base(rid)}/items/${hummus.id}`,
        { modifierGroupIds: [protein.id] },
        key(),
      );
      expect(patched.json<MenuItemView>()).toMatchObject({
        modifierGroupIds: [protein.id],
        ...needsReview,
      });

      const unknown = await a.client.put(url, { groupIds: [protein.id, uuidv7()] }, key());
      expect(unknown.statusCode).toBe(400);
      expect(unknown.json()).toMatchObject({ errors: [{ path: 'modifierGroupIds.1' }] });
      const twice = await a.client.put(url, { groupIds: [protein.id, protein.id] }, key());
      expect(twice.statusCode).toBe(400);

      const groups = (await draft(a, rid)).modifierGroups;
      expect(groups.find((g) => g.id === protein.id)?.itemCount).toBe(1);
      expect(groups.find((g) => g.id === side.id)?.itemCount).toBe(0);
    });

    it('deletes a group softly, taking it off its dishes, which need review', async () => {
      const a = await owner('delete');
      const { rid, categoryId } = await kitchen(a);
      const protein = await addProtein(a, rid);
      const hummus = await dish(a, rid, categoryId, { modifierGroupIds: [protein.id] });
      await confirmDish(a, rid, hummus.id);

      const res = await a.client.delete(`${base(rid)}/modifier-groups/${protein.id}`, key());
      expect(res.statusCode, res.body).toBe(204);
      expect(await getItem(a, rid, hummus.id)).toMatchObject({
        modifierGroupIds: [],
        ...needsReview,
      });
      expect((await draft(a, rid)).modifierGroups).toEqual([]);
      // Orders keep naming the options, so they stay, marked deleted.
      expect(
        await query<{ deleted: boolean }>(
          `select deleted_at is not null as deleted from modifier_options where group_id = $1`,
          [protein.id],
        ),
      ).toEqual([{ deleted: true }, { deleted: true }]);
      const [entry] = await audits('menu.modifier_group.delete', protein.id);
      expect(entry?.before).toMatchObject({ id: protein.id, itemIds: [hummus.id] });
      expect(await audits('menu.item.allergens_invalidated', hummus.id)).toHaveLength(1);

      const again = await a.client.delete(`${base(rid)}/modifier-groups/${protein.id}`, key());
      expect(again.statusCode).toBe(404);
    });

    it('replaces ingredients, keeping those it names by ID, and asks for allergens again', async () => {
      const a = await owner('ingredients');
      const { rid, categoryId } = await kitchen(a);
      const hummus = await dish(a, rid, categoryId, {
        ingredients: [
          { name: { en: 'Chickpeas', ar: 'حمص' }, isKey: true, isRemovable: false },
          { name: { en: 'Tahini' }, isKey: true, isRemovable: false },
        ],
      });
      expect(hummus.ingredients).toMatchObject([
        { name: { en: 'Chickpeas', ar: 'حمص' }, position: 0, isKey: true, isRemovable: false },
        { name: { en: 'Tahini' }, position: 1 },
      ]);
      await confirmDish(a, rid, hummus.id);
      const [chickpeas, tahini] = hummus.ingredients;
      if (!chickpeas || !tahini) throw new Error('ingredients missing');
      const url = `${base(rid)}/items/${hummus.id}/ingredients`;
      const same = hummus.ingredients.map(({ id, name, isKey, isRemovable }) => ({
        id,
        name,
        isKey,
        isRemovable,
      }));

      // The same list writes nothing and keeps the confirmation.
      const unchanged = await a.client.put(url, { ingredients: same }, key());
      expect(unchanged.json<MenuItemView>()).toMatchObject(confirmed);
      expect(await audits('menu.item.update', hummus.id)).toHaveLength(0);

      const res = await a.client.put(
        url,
        {
          ingredients: [...same, { name: { en: 'Garlic' }, isKey: false, isRemovable: true }],
        },
        key(),
      );
      expect(res.statusCode, res.body).toBe(200);
      const updated = res.json<MenuItemView>();
      expect(updated).toMatchObject({
        ...needsReview,
        contentVersion: hummus.contentVersion + 1,
      });
      expect(updated.ingredients.map((entry) => entry.id).slice(0, 2)).toEqual([
        chickpeas.id,
        tahini.id,
      ]);
      expect(await confirmedRows(hummus.id)).toBe(0);
      const [entry] = await audits('menu.item.update', hummus.id);
      expect(Object.keys(entry?.after as object).sort()).toEqual([
        'allergensConfirmedAt',
        'allergensNeedReview',
        'ingredients',
      ]);

      // A removable flag is part of what was confirmed, as is the order (ADR-039).
      await confirmDish(a, rid, hummus.id);
      const flagged = await a.client.patch(
        `${base(rid)}/items/${hummus.id}`,
        {
          ingredients: updated.ingredients.map(({ id, name, isKey }) => ({
            id,
            name,
            isKey,
            isRemovable: true,
          })),
        },
        key(),
      );
      expect(flagged.json<MenuItemView>()).toMatchObject(needsReview);

      const stranger = await a.client.put(
        url,
        { ingredients: [{ id: uuidv7(), name: { en: 'Salt' }, isKey: false, isRemovable: false }] },
        key(),
      );
      expect(stranger.statusCode).toBe(400);
      expect(stranger.json()).toMatchObject({ errors: [{ path: 'ingredients.0.id' }] });
      const twice = await a.client.put(
        url,
        {
          ingredients: [
            { name: { en: 'Salt' }, isKey: false, isRemovable: false },
            { name: { en: 'salt' }, isKey: false, isRemovable: false },
          ],
        },
        key(),
      );
      expect(twice.statusCode).toBe(400);
      expect(twice.json()).toMatchObject({ errors: [{ path: 'ingredients.1.name.en' }] });

      const cleared = await a.client.put(url, { ingredients: [] }, key());
      expect(cleared.json<MenuItemView>().ingredients).toEqual([]);
    });

    it("answers 404 for another organisation's groups and refuses to attach them", async () => {
      const a = await owner('ours');
      const b = await owner('theirs');
      const { rid: ridA, categoryId } = await kitchen(a);
      const { rid: ridB } = await kitchen(b);
      const theirs = await addProtein(b, ridB);
      const hummus = await dish(a, ridA, categoryId);
      const halloumi = theirs.options[1];
      if (!halloumi) throw new Error('option missing');

      for (const res of [
        await a.client.patch(
          `${base(ridA)}/modifier-groups/${theirs.id}`,
          { name: { en: 'Mine' } },
          key(),
        ),
        await a.client.delete(`${base(ridA)}/modifier-groups/${theirs.id}`, key()),
        await a.client.post(
          `${base(ridA)}/modifier-options/${halloumi.id}/confirm-allergens`,
          { addsAllergens: ['milk'] },
          key(),
        ),
      ]) {
        expect(res.statusCode, res.body).toBe(404);
      }
      // Their restaurant, by its own address, is not ours to reach.
      const direct = await a.client.patch(
        `${base(ridB)}/modifier-groups/${theirs.id}`,
        { name: { en: 'Mine' } },
        key(),
      );
      expect([403, 404]).toContain(direct.statusCode);
      const attach = await a.client.put(
        `${base(ridA)}/items/${hummus.id}/modifier-groups`,
        { groupIds: [theirs.id] },
        key(),
      );
      expect(attach.statusCode).toBe(400);

      const [after] = (await draft(b, ridB)).modifierGroups;
      expect(after).toMatchObject({ name: theirs.name, itemCount: 0 });
      expect(after?.options[1]?.addsAllergensConfirmedAt).toBeNull();
    });

    it('requires an idempotency key on every change to groups and ingredients', async () => {
      const a = await owner('keys');
      const { rid, categoryId } = await kitchen(a);
      const protein = await addProtein(a, rid);
      const hummus = await dish(a, rid, categoryId);
      for (const res of [
        await a.client.post(`${base(rid)}/modifier-groups`, {
          name: { en: 'X' },
          options: [option('A')],
        }),
        await a.client.patch(`${base(rid)}/modifier-groups/${protein.id}`, { maxSelect: 2 }),
        await a.client.delete(`${base(rid)}/modifier-groups/${protein.id}`),
        await a.client.post(
          `${base(rid)}/modifier-options/${protein.options[0]?.id ?? ''}/confirm-allergens`,
          { addsAllergens: [] },
        ),
        await a.client.put(`${base(rid)}/items/${hummus.id}/ingredients`, { ingredients: [] }),
        await a.client.put(`${base(rid)}/items/${hummus.id}/modifier-groups`, { groupIds: [] }),
      ]) {
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
      }
    });
  },
);
