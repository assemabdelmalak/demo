import { getQueueToken } from '@nestjs/bullmq';
import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { type Job, type Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startValkey,
  type StartedService,
} from '@radd/config/testing';
import { createDb, type DbHandle, MenuAllergensRepository, withTenant } from '@radd/db';
import { createTestDatabase, type TestDatabase } from '@radd/db/testing';
import { MemoryMailer } from '@radd/mail';
import {
  type AiAllergenSuggestion,
  ALLERGEN_CODES,
  type AllergenCode,
  type AllergenMatrix,
  type AllergenStatus,
  type DishAllergensList,
  type DishAllergensView,
  type MenuItemView,
  type ModifierGroupView,
  uuidv7,
} from '@radd/shared';

import { createApp } from '../src/app.factory';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `allergens-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** Every status `free` unless named. */
const statuses = (overrides: Partial<Record<AllergenCode, AllergenStatus>> = {}) =>
  Object.fromEntries(ALLERGEN_CODES.map((code) => [code, overrides[code] ?? 'free']));

describe.skipIf(!runtime.ready)(
  'the allergen workflow (P2-T07, ALLERGEN_SAFETY §3 and §6, ADR-039)',
  () => {
    let postgres: StartedService;
    let valkey: StartedService;
    let database: TestDatabase;
    let sql: DbHandle;
    /** The worker's own role: it alone keeps suggestions. */
    let worker: DbHandle;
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
        {
          categoryId,
          name: { en: 'Hummus' },
          description: { en: 'Chickpeas, tahini, lemon', ar: 'حمص وطحينة وليمون' },
          basePriceMinor: 650,
          ingredients: [{ name: { en: 'Tahini' }, isKey: true, isRemovable: false }],
          ...body,
        },
        key(),
      );
      expect(res.statusCode, res.body).toBe(201);
      return res.json<MenuItemView>();
    }

    async function allergens(account: Owner, rid: string, itemId: string) {
      const res = await account.client.get(`${base(rid)}/items/${itemId}/allergens`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<DishAllergensView>();
    }

    const put = (account: Owner, rid: string, itemId: string, body: Record<string, unknown>) =>
      account.client.put(`${base(rid)}/items/${itemId}/allergens`, body, key());

    async function setStatuses(
      account: Owner,
      rid: string,
      itemId: string,
      body: Record<string, unknown>,
    ) {
      const res = await put(account, rid, itemId, body);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<DishAllergensView>();
    }

    const confirm = (account: Owner, rid: string, itemId: string, basisHash: string) =>
      account.client.post(
        `${base(rid)}/items/${itemId}/allergens/confirm`,
        { acknowledgement: true, basisHash },
        key(),
      );

    /** Sets all 14 (sesame contains, the rest free) and confirms, as the console will. */
    async function confirmed(account: Owner, rid: string, itemId: string) {
      const view = await setStatuses(account, rid, itemId, {
        statuses: statuses({ sesame: 'contains' }),
      });
      expect(view.allSet).toBe(true);
      const res = await confirm(account, rid, itemId, view.basisHash);
      expect(res.statusCode, res.body).toBe(200);
      const after = res.json<DishAllergensView>();
      expect(after).toMatchObject({ confirmed: true, allergensNeedReview: false });
      return after;
    }

    async function getItem(account: Owner, rid: string, id: string) {
      const res = await account.client.get(`${base(rid)}/items/${id}`);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<MenuItemView>();
    }

    /** As the worker keeps what AI answered. */
    const suggest = (account: Owner, answered: Record<string, AiAllergenSuggestion[]>) =>
      withTenant(worker.db, account.orgId, () =>
        new MenuAllergensRepository().keepAiSuggestions(new Map(Object.entries(answered))),
      );

    const audits = (action: string, entityId: string) =>
      query<{ before: Record<string, unknown>; after: Record<string, unknown> }>(
        `select before, after from audit_logs where action = $1 and entity_id = $2 order by id`,
        [action, entityId],
      );

    async function dbState(itemId: string) {
      const [row] = await query<{
        confirmed_at: Date | null;
        confirmed_by: string | null;
        need_review: boolean;
        hash: string | null;
        content_version: number;
        rows_confirmed: number;
        rows_set: number;
      }>(
        `select i.allergens_confirmed_at as confirmed_at, i.allergens_confirmed_by as confirmed_by,
                i.allergens_need_review as need_review, i.allergens_basis_hash as hash,
                i.content_version,
                (select count(*)::int from menu_item_allergens a
                  where a.item_id = i.id and a.confirmed_at is not null) as rows_confirmed,
                (select count(*)::int from menu_item_allergens a
                  where a.item_id = i.id and a.status_set_at is not null) as rows_set
           from menu_items i where i.id = $1`,
        [itemId],
      );
      if (!row) throw new Error('no dish');
      return row;
    }

    const cleared = { confirmed: false, allergensNeedReview: true, allergensConfirmedAt: null };

    beforeAll(async () => {
      [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
      database = await createTestDatabase(postgres.url);
      sql = createDb({ url: database.urls.superuser, max: 2 });
      worker = createDb({ url: database.urls.worker, max: 1 });
      app = await createApp(
        testEnv({
          DATABASE_URL: database.urls.runtime,
          DATABASE_URL_ADMIN: database.urls.admin,
          REDIS_URL: valkey.url,
          CONSOLE_PUBLIC_URL: CONSOLE,
        }),
        {
          mailer,
          auth: { rateLimit: false, codeRequestLimit: false },
        },
      );
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    });

    afterAll(async () => {
      await app.close();
      await sql.close();
      await worker.close();
      await database.drop();
      await Promise.all([postgres.stop(), valkey.stop()]);
    });

    it('shows a new dish with 14 unknown allergens, none chosen, which cannot be confirmed', async () => {
      const a = await owner('new');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      const view = await allergens(a, rid, item.id);
      expect(view).toMatchObject({
        itemId: item.id,
        categoryId,
        name: { en: 'Hummus' },
        allSet: false,
        ...cleared,
        allergensLastConfirmedAt: null,
        contentVersion: item.contentVersion,
      });
      expect(view.basisHash).toMatch(/^[0-9a-f]{64}$/);
      expect(view.allergens.map((row) => row.allergen)).toEqual([...ALLERGEN_CODES]);
      for (const row of view.allergens) {
        expect(row).toEqual({
          allergen: row.allergen,
          status: 'unknown',
          statusSetAt: null,
          notes: null,
          confirmedAt: null,
          suggestion: null,
        });
      }

      const refused = await confirm(a, rid, item.id, view.basisHash);
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({
        code: 'ALLERGENS_INCOMPLETE',
        missing: [...ALLERGEN_CODES],
      });
      expect(await dbState(item.id)).toMatchObject({ confirmed_at: null, rows_confirmed: 0 });
    });

    it('sets only the statuses and notes a request names, audited, and ignores an unchanged save', async () => {
      const a = await owner('partial');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      const versionBefore = (await dbState(item.id)).content_version;

      const headers = key();
      const body = {
        statuses: { sesame: 'contains', milk: 'unknown' },
        notes: { sesame: { en: 'Tahini is sesame paste', ar: 'الطحينة من السمسم' } },
      };
      const res = await a.client.put(`${base(rid)}/items/${item.id}/allergens`, body, headers);
      expect(res.statusCode, res.body).toBe(200);
      const view = res.json<DishAllergensView>();
      const byCode = new Map(view.allergens.map((row) => [row.allergen, row]));
      expect(byCode.get('sesame')).toMatchObject({
        status: 'contains',
        statusSetAt: expect.any(String) as unknown,
        notes: { en: 'Tahini is sesame paste', ar: 'الطحينة من السمسم' },
        confirmedAt: null,
      });
      // An explicit unknown counts as chosen.
      expect(byCode.get('milk')).toMatchObject({
        status: 'unknown',
        statusSetAt: expect.any(String) as unknown,
      });
      // Every other allergen is exactly as it was: unknown and never chosen.
      for (const row of view.allergens.filter((r) => !['sesame', 'milk'].includes(r.allergen))) {
        expect(row).toMatchObject({ status: 'unknown', statusSetAt: null, notes: null });
      }
      expect(view).toMatchObject({ allSet: false, confirmed: false });
      expect(await dbState(item.id)).toMatchObject({
        rows_set: 2,
        rows_confirmed: 0,
        confirmed_at: null,
        content_version: versionBefore + 1,
      });

      const [entry, ...more] = await audits('allergens.update', item.id);
      expect(more).toEqual([]);
      expect(entry?.before).toEqual({
        allergens: [
          { allergen: 'milk', status: 'unknown', statusSetAt: null, notes: null },
          { allergen: 'sesame', status: 'unknown', statusSetAt: null, notes: null },
        ],
      });
      expect(entry?.after).toMatchObject({
        allergens: [
          { allergen: 'milk', status: 'unknown', statusSetAt: expect.any(String) as unknown },
          {
            allergen: 'sesame',
            status: 'contains',
            notes: { en: 'Tahini is sesame paste', ar: 'الطحينة من السمسم' },
          },
        ],
      });

      // A replay answers the same and writes nothing; so does the same request with a new key.
      const replay = await a.client.put(`${base(rid)}/items/${item.id}/allergens`, body, headers);
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual(view);
      const same = await setStatuses(a, rid, item.id, {
        statuses: { sesame: 'contains' },
        notes: { sesame: { ar: 'الطحينة من السمسم', en: 'Tahini is sesame paste' } },
      });
      expect(same).toEqual(view);
      expect(await audits('allergens.update', item.id)).toHaveLength(1);
      expect((await dbState(item.id)).content_version).toBe(versionBefore + 1);

      // A note of null removes it and leaves the status as it is.
      const noted = await setStatuses(a, rid, item.id, { notes: { sesame: null } });
      expect(noted.allergens.find((row) => row.allergen === 'sesame')).toMatchObject({
        status: 'contains',
        notes: null,
      });
    });

    it('refuses bodies that name nothing, unknown allergens or a confirmation', async () => {
      const a = await owner('invalid');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      for (const body of [
        {},
        { statuses: {} },
        { statuses: { walnuts: 'contains' } },
        { statuses: { milk: 'maybe' } },
        { statuses: { milk: 'free' }, confirmedAt: new Date().toISOString() },
        { notes: { milk: { en: 'x'.repeat(301) } } },
      ]) {
        const res = await put(a, rid, item.id, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
      expect(await dbState(item.id)).toMatchObject({ rows_set: 0 });
      const noKey = await a.client.put(`${base(rid)}/items/${item.id}/allergens`, {
        statuses: { milk: 'free' },
      });
      expect(noKey.statusCode).toBe(400);
      expect(noKey.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
      const confirmNoKey = await a.client.post(`${base(rid)}/items/${item.id}/allergens/confirm`, {
        acknowledgement: true,
        basisHash: 'a'.repeat(64),
      });
      expect(confirmNoKey.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    });

    it('confirms all 14 with the acknowledgement and the fingerprint the screen showed, audited', async () => {
      const a = await owner('confirm');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      const ready = await setStatuses(a, rid, item.id, {
        statuses: statuses({ sesame: 'contains', gluten: 'may_contain', lupin: 'unknown' }),
      });
      expect(ready).toMatchObject({ allSet: true, confirmed: false });
      const versionBefore = (await dbState(item.id)).content_version;

      for (const body of [
        { basisHash: ready.basisHash },
        { acknowledgement: false, basisHash: ready.basisHash },
        { acknowledgement: true },
      ]) {
        const res = await a.client.post(
          `${base(rid)}/items/${item.id}/allergens/confirm`,
          body,
          key(),
        );
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
      }
      const stale = await confirm(a, rid, item.id, 'b'.repeat(64));
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ code: 'ALLERGENS_CHANGED' });
      expect(await dbState(item.id)).toMatchObject({ confirmed_at: null, rows_confirmed: 0 });

      const headers = key();
      const res = await a.client.post(
        `${base(rid)}/items/${item.id}/allergens/confirm`,
        { acknowledgement: true, basisHash: ready.basisHash },
        headers,
      );
      expect(res.statusCode, res.body).toBe(200);
      const view = res.json<DishAllergensView>();
      expect(view).toMatchObject({
        confirmed: true,
        allSet: true,
        allergensNeedReview: false,
        allergensConfirmedAt: expect.any(String) as unknown,
        basisHash: ready.basisHash,
        contentVersion: versionBefore + 1,
      });
      expect(view.allergensLastConfirmedAt).toBe(view.allergensConfirmedAt);
      expect(view.allergens.every((row) => row.confirmedAt === view.allergensConfirmedAt)).toBe(
        true,
      );
      // Statuses are as they were; only the confirmation is new.
      expect(view.allergens.map(({ allergen, status }) => [allergen, status])).toEqual(
        ready.allergens.map(({ allergen, status }) => [allergen, status]),
      );
      expect(await dbState(item.id)).toMatchObject({
        confirmed_by: a.userId,
        need_review: false,
        hash: ready.basisHash,
        rows_confirmed: 14,
        content_version: versionBefore + 1,
      });
      const rowsBy = await query<{ by: string | null }>(
        'select distinct confirmed_by_user_id as by from menu_item_allergens where item_id = $1',
        [item.id],
      );
      expect(rowsBy).toEqual([{ by: a.userId }]);
      expect(await getItem(a, rid, item.id)).toMatchObject({
        allergensConfirmedAt: view.allergensConfirmedAt,
        allergensLastConfirmedAt: view.allergensConfirmedAt,
        allergensNeedReview: false,
        contentVersion: view.contentVersion,
      });

      const [entry, ...more] = await audits('allergens.confirm', item.id);
      expect(more).toEqual([]);
      expect(entry?.before).toMatchObject({
        allergensConfirmedAt: null,
        allergensNeedReview: true,
      });
      expect(entry?.after).toMatchObject({
        allergensConfirmedAt: view.allergensConfirmedAt,
        allergensNeedReview: false,
        basisHash: ready.basisHash,
      });
      for (const side of [entry?.before, entry?.after]) {
        const rows = side?.allergens as { allergen: string; status: string }[];
        expect(rows.map((row) => row.allergen)).toEqual([...ALLERGEN_CODES]);
        expect(rows.find((row) => row.allergen === 'gluten')?.status).toBe('may_contain');
      }

      // A replay answers the same; confirming a standing confirmation again changes nothing.
      const replay = await a.client.post(
        `${base(rid)}/items/${item.id}/allergens/confirm`,
        { acknowledgement: true, basisHash: ready.basisHash },
        headers,
      );
      expect(replay.json()).toEqual(view);
      const again = await confirm(a, rid, item.id, ready.basisHash);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual(view);
      expect(await audits('allergens.confirm', item.id)).toHaveLength(1);
      expect((await dbState(item.id)).content_version).toBe(versionBefore + 1);
    });

    it('refuses a confirmation from a screen loaded before the dish changed (409 ALLERGENS_CHANGED)', async () => {
      const a = await owner('stale');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      const seen = await setStatuses(a, rid, item.id, { statuses: statuses() });
      // Someone else edits the recipe meanwhile.
      const edited = await a.client.patch(
        `${base(rid)}/items/${item.id}`,
        { description: { en: 'Chickpeas, tahini, lemon, garlic' } },
        key(),
      );
      expect(edited.statusCode, edited.body).toBe(200);

      const stale = await confirm(a, rid, item.id, seen.basisHash);
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ code: 'ALLERGENS_CHANGED' });
      expect(await dbState(item.id)).toMatchObject({ confirmed_at: null });
      expect(await audits('allergens.confirm', item.id)).toEqual([]);

      const reloaded = await allergens(a, rid, item.id);
      expect(reloaded.basisHash).not.toBe(seen.basisHash);
      expect((await confirm(a, rid, item.id, reloaded.basisHash)).statusCode).toBe(200);
    });

    it('confirms a dish whose options are not confirmed yet; each option keeps its own state', async () => {
      const a = await owner('options-first');
      const { rid, categoryId } = await kitchen(a);
      const created = await a.client.post(
        `${base(rid)}/modifier-groups`,
        {
          name: { en: 'Add protein' },
          options: [
            {
              name: { en: 'Halloumi' },
              priceDeltaMinor: 250,
              isDefault: false,
              isAvailable: true,
              addsAllergens: ['milk'],
            },
          ],
        },
        key(),
      );
      expect(created.statusCode, created.body).toBe(201);
      const group = created.json<ModifierGroupView>();
      const item = await dish(a, rid, categoryId, { modifierGroupIds: [group.id] });
      await confirmed(a, rid, item.id);
      const groups = (await a.client.get(`${base(rid)}/modifier-groups`)).json<{
        items: ModifierGroupView[];
      }>();
      expect(groups.items[0]?.options[0]?.addsAllergensConfirmedAt).toBeNull();
    });

    describe('every change ALLERGEN_SAFETY §3.5 lists clears a confirmation (§6)', () => {
      interface Fixture {
        a: Owner;
        rid: string;
        categoryId: string;
        item: MenuItemView;
        group: ModifierGroupView;
      }

      /** A confirmed dish with ingredients and a group whose option adds nothing yet. */
      async function fixture(label: string): Promise<Fixture> {
        const a = await owner(label);
        const { rid, categoryId } = await kitchen(a);
        const created = await a.client.post(
          `${base(rid)}/modifier-groups`,
          {
            name: { en: 'Choose a side' },
            options: [
              {
                name: { en: 'Fries' },
                priceDeltaMinor: 0,
                isDefault: true,
                isAvailable: true,
                addsAllergens: [],
              },
            ],
          },
          key(),
        );
        expect(created.statusCode, created.body).toBe(201);
        const group = created.json<ModifierGroupView>();
        const item = await dish(a, rid, categoryId, { modifierGroupIds: [group.id] });
        await confirmed(a, rid, item.id);
        return { a, rid, categoryId, item, group };
      }

      const send = async (
        f: Fixture,
        method: 'patch' | 'put' | 'post',
        url: string,
        body: Record<string, unknown>,
      ) => {
        const res = await f.a.client[method](`${base(f.rid)}${url}`, body, key());
        expect(res.statusCode, res.body).toBe(200);
      };

      it.each<[string, (f: Fixture) => Promise<void>]>([
        [
          'the description in English',
          (f) =>
            send(f, 'patch', `/items/${f.item.id}`, {
              description: { en: 'Chickpeas and garlic', ar: 'حمص وطحينة وليمون' },
            }),
        ],
        [
          'the description in Arabic',
          (f) =>
            send(f, 'patch', `/items/${f.item.id}`, {
              description: { en: 'Chickpeas, tahini, lemon', ar: 'حمص وثوم' },
            }),
        ],
        [
          'the ingredients',
          (f) =>
            send(f, 'put', `/items/${f.item.id}/ingredients`, {
              ingredients: [
                { name: { en: 'Tahini' }, isKey: true, isRemovable: false },
                { name: { en: 'Pine nuts' }, isKey: false, isRemovable: true },
              ],
            }),
        ],
        [
          'the groups of options on the dish',
          (f) => send(f, 'put', `/items/${f.item.id}/modifier-groups`, { groupIds: [] }),
        ],
        [
          "an attached option's added allergens",
          (f) => {
            const fries = f.group.options[0];
            if (!fries) throw new Error('no option');
            return send(f, 'patch', `/modifier-groups/${f.group.id}`, {
              options: [
                {
                  id: fries.id,
                  name: fries.name,
                  priceDeltaMinor: 0,
                  isDefault: true,
                  isAvailable: true,
                  addsAllergens: ['gluten'],
                },
              ],
            });
          },
        ],
        [
          'a status',
          (f) =>
            send(f, 'put', `/items/${f.item.id}/allergens`, { statuses: { milk: 'contains' } }),
        ],
        [
          'a note',
          (f) =>
            send(f, 'put', `/items/${f.item.id}/allergens`, {
              notes: { sesame: { en: 'Tahini in the dressing' } },
            }),
        ],
        [
          'a matrix column',
          (f) =>
            send(f, 'post', '/allergens/bulk-set', {
              itemIds: [f.item.id],
              allergen: 'mustard',
              status: 'may_contain',
            }),
        ],
      ])('%s', async (_change, change) => {
        const f = await fixture('clears');
        const before = await allergens(f.a, f.rid, f.item.id);
        await change(f);
        // The last confirmation stays, so the console can say "Needs re-confirmation".
        expect(await allergens(f.a, f.rid, f.item.id)).toMatchObject({
          ...cleared,
          allergensLastConfirmedAt: before.allergensConfirmedAt,
        });
        expect(await getItem(f.a, f.rid, f.item.id)).toMatchObject({
          allergensNeedReview: true,
          allergensConfirmedAt: null,
          allergensLastConfirmedAt: before.allergensConfirmedAt,
        });
        expect(await dbState(f.item.id)).toMatchObject({
          confirmed_at: null,
          need_review: true,
          hash: null,
          rows_confirmed: 0,
          // Statuses stay as the owner set them; only the confirmation goes.
          rows_set: 14,
        });
      });

      it('and an allergen edit that clears one says so in its audit entry', async () => {
        const f = await fixture('clears-audit');
        await send(f, 'put', `/items/${f.item.id}/allergens`, { statuses: { milk: 'contains' } });
        const [entry] = await audits('allergens.update', f.item.id).then((rows) => rows.slice(-1));
        expect(entry?.before).toMatchObject({
          allergens: [{ allergen: 'milk', status: 'free' }],
          allergensConfirmedAt: expect.any(String) as unknown,
          allergensNeedReview: false,
        });
        expect(entry?.after).toMatchObject({
          allergens: [{ allergen: 'milk', status: 'contains' }],
          allergensConfirmedAt: null,
          allergensNeedReview: true,
        });
      });
    });

    it('keeps a confirmation through the changes §3.6 lists and through unchanged saves', async () => {
      const a = await owner('keeps');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      const other = await dish(a, rid, categoryId, { name: { en: 'Moutabal' } });
      const view = await confirmed(a, rid, item.id);
      const ok = (res: { statusCode: number; body: string }) => {
        expect(res.statusCode, res.body).toBe(200);
      };

      ok(await a.client.patch(`${base(rid)}/items/${item.id}`, { basePriceMinor: 700 }, key()));
      ok(
        await a.client.patch(
          `${base(rid)}/items/${item.id}`,
          { name: { en: 'Hummus', ar: 'حمص' } },
          key(),
        ),
      );
      ok(
        await a.client.patch(
          `${base(rid)}/items/${item.id}/availability`,
          { isAvailable: false },
          key(),
        ),
      );
      ok(await a.client.patch(`${base(rid)}/items/${item.id}`, { isVisible: false }, key()));
      ok(
        await a.client.put(
          `${base(rid)}/categories/${categoryId}/items/order`,
          { ids: [other.id, item.id] },
          key(),
        ),
      );
      // The same statuses and notes again, and a suggestion stored beside them.
      ok(await put(a, rid, item.id, { statuses: statuses({ sesame: 'contains' }) }));
      await suggest(a, {
        [item.id]: [{ allergen: 'milk', status: 'contains', reason: { en: 'yoghurt' } }],
      });

      const after = await allergens(a, rid, item.id);
      expect(after).toMatchObject({
        confirmed: true,
        allergensConfirmedAt: view.allergensConfirmedAt,
        basisHash: view.basisHash,
      });
      expect(await dbState(item.id)).toMatchObject({ rows_confirmed: 14, need_review: false });
    });

    it('lists the matrix in menu order with filters and counts over every dish', async () => {
      const a = await owner('matrix');
      const { rid, categoryId } = await kitchen(a);
      const second = await a.client.post(
        `${base(rid)}/categories`,
        { name: { en: 'Grills' } },
        key(),
      );
      const grills = second.json<{ id: string }>().id;
      const kafta = await dish(a, rid, grills, { name: { en: 'Kafta' } });
      const hummus = await dish(a, rid, categoryId);
      const fattoush = await dish(a, rid, categoryId, { name: { en: 'Fattoush' } });
      const gone = await dish(a, rid, categoryId, { name: { en: 'Gone' } });
      expect((await a.client.delete(`${base(rid)}/items/${gone.id}`, key())).statusCode).toBe(204);
      await confirmed(a, rid, hummus.id);
      // Fattoush: every status chosen, none unknown, not confirmed.
      await setStatuses(a, rid, fattoush.id, { statuses: statuses() });

      const matrix = async (filter?: string) => {
        const res = await a.client.get(
          `${base(rid)}/allergens/matrix${filter ? `?filter=${filter}` : ''}`,
        );
        expect(res.statusCode, res.body).toBe(200);
        return res.json<AllergenMatrix>();
      };
      const all = await matrix();
      expect(all.items.map((row) => row.itemId)).toEqual([hummus.id, fattoush.id, kafta.id]);
      expect(all.counts).toEqual({ dishes: 3, confirmed: 1, needsConfirmation: 2, hasUnknown: 1 });
      expect(all.items[0]?.allergens).toHaveLength(14);
      expect((await matrix('confirmed')).items.map((row) => row.itemId)).toEqual([hummus.id]);
      expect((await matrix('needs_confirmation')).items.map((row) => row.itemId)).toEqual([
        fattoush.id,
        kafta.id,
      ]);
      const unknown = await matrix('has_unknown');
      expect(unknown.items.map((row) => row.itemId)).toEqual([kafta.id]);
      expect(unknown.counts).toEqual(all.counts);
      expect((await a.client.get(`${base(rid)}/allergens/matrix?filter=all`)).statusCode).toBe(400);
    });

    it('sets one allergen on selected dishes without confirming, one audit entry per dish changed', async () => {
      const a = await owner('bulk');
      const { rid, categoryId } = await kitchen(a);
      const one = await dish(a, rid, categoryId);
      const two = await dish(a, rid, categoryId, { name: { en: 'Fattoush' } });
      const three = await dish(a, rid, categoryId, { name: { en: 'Tabbouleh' } });
      await setStatuses(a, rid, two.id, { statuses: { sesame: 'may_contain' } });

      const res = await a.client.post(
        `${base(rid)}/allergens/bulk-set`,
        { itemIds: [one.id, two.id], allergen: 'sesame', status: 'may_contain' },
        key(),
      );
      expect(res.statusCode, res.body).toBe(200);
      const list = res.json<DishAllergensList>();
      expect(list.items.map((row) => row.itemId)).toEqual([one.id, two.id]);
      for (const row of list.items) {
        expect(row.allergens.find((entry) => entry.allergen === 'sesame')).toMatchObject({
          status: 'may_contain',
          statusSetAt: expect.any(String) as unknown,
          confirmedAt: null,
        });
        expect(row.confirmed).toBe(false);
      }
      // Two already had it: no entry for it.
      expect(await audits('allergens.update', one.id)).toHaveLength(1);
      expect(await audits('allergens.update', two.id)).toHaveLength(1);
      expect((await allergens(a, rid, three.id)).allergens[10]).toMatchObject({
        allergen: 'sesame',
        statusSetAt: null,
      });

      // One unknown ID refuses the whole request.
      const refused = await a.client.post(
        `${base(rid)}/allergens/bulk-set`,
        { itemIds: [three.id, uuidv7()], allergen: 'milk', status: 'contains' },
        key(),
      );
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({ errors: [{ path: 'itemIds.1' }] });
      expect(await dbState(three.id)).toMatchObject({ rows_set: 0 });
    });

    it('keeps suggestions beside the statuses and never as one', async () => {
      const a = await owner('suggest');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      const quiet = await dish(a, rid, categoryId, { name: { en: 'Fattoush' } });
      const reason = { en: 'The description names tahini', ar: 'الوصف يذكر الطحينة' };
      await suggest(a, {
        [item.id]: [{ allergen: 'sesame', status: 'contains', reason }],
        [quiet.id]: [],
      });
      const suggested = await allergens(a, rid, item.id);
      expect(suggested.allergens.find((row) => row.allergen === 'sesame')).toEqual({
        allergen: 'sesame',
        status: 'unknown',
        statusSetAt: null,
        notes: null,
        confirmedAt: null,
        suggestion: { status: 'contains', source: 'ai', reason, confidence: null },
      });
      const untouched = await allergens(a, rid, quiet.id);
      expect(untouched.allergens.every((row) => row.suggestion === null)).toBe(true);
      expect(await dbState(item.id)).toMatchObject({ rows_set: 0, rows_confirmed: 0 });
      // Nor does it make the dish one that can be confirmed.
      const refused = await confirm(a, rid, item.id, suggested.basisHash);
      expect(refused.json()).toMatchObject({ code: 'ALLERGENS_INCOMPLETE' });
    });

    describe('asking AI for suggestions (P6-T05, ADR-080)', () => {
      const ask = (account: Owner, rid: string, itemIds: string[]) =>
        account.client.post(`${base(rid)}/allergens/suggest`, { itemIds }, key());
      const read = (account: Owner, rid: string, id: string) =>
        account.client.get(`${base(rid)}/allergens/suggest/${id}`);

      it('queues one run at a time, and says how it goes', async () => {
        const [a, b] = [await owner('ask'), await owner('ask-too')];
        const { rid, categoryId } = await kitchen(a);
        const item = await dish(a, rid, categoryId);
        const res = await ask(a, rid, [item.id]);
        expect(res.statusCode, res.body).toBe(202);
        const { id } = res.json<{ id: string }>();
        expect(res.json()).toEqual({ id, status: 'queued', result: null });
        const queue = app.get<Queue>(getQueueToken('ai.allergen_suggest'), { strict: false });
        const job = await queue.getJob(id);
        expect(job?.data).toEqual({
          organizationId: a.orgId,
          restaurantId: rid,
          itemIds: [item.id],
        });
        expect(await audits('allergens.suggest', rid)).toMatchObject([
          { after: { suggestionId: id, items: 1 } },
        ]);
        const now = await read(a, rid, id);
        expect(now.headers['cache-control']).toBe('no-store');
        expect(now.json()).toEqual({ id, status: 'queued', result: null });

        const second = await ask(a, rid, [item.id]);
        expect(second.statusCode).toBe(409);
        expect(second.json()).toMatchObject({ code: 'SUGGESTIONS_IN_PROGRESS', suggestionId: id });
        // Another restaurant has its own turn, and shows nothing of this one.
        const other = await kitchen(b);
        const theirs = await dish(b, other.rid, other.categoryId);
        expect((await ask(b, other.rid, [theirs.id])).statusCode).toBe(202);
        expect((await read(b, rid, id)).statusCode).toBe(404);
        expect((await read(b, other.rid, id)).statusCode).toBe(404);

        const worker = new Worker(queue.name, null, {
          connection: { url: valkey.url },
          prefix: queue.opts.prefix,
        });
        try {
          const take = (): Promise<Job | undefined> => worker.getNextJob('test', { block: false });
          let taken = await take();
          while (taken && taken.id !== id) taken = await take();
          expect((await read(a, rid, id)).json()).toMatchObject({ status: 'running' });
          const result = { dishes: 1, suggestions: 2, left: 0, failure: null };
          await taken?.moveToCompleted(result, 'test', false);
          expect((await read(a, rid, id)).json()).toEqual({ id, status: 'done', result });
          expect((await ask(a, rid, [item.id])).statusCode).toBe(202);
        } finally {
          await worker.close();
        }
        // Asking alone changes nothing about the dish.
        expect(await dbState(item.id)).toMatchObject({ rows_set: 0, rows_confirmed: 0 });
      });

      it('starts nothing for a dish that is not there, or while AI is switched off', async () => {
        const [a, b] = [await owner('ask-off'), await owner('ask-off-b')];
        const { rid, categoryId } = await kitchen(a);
        const item = await dish(a, rid, categoryId);
        const other = await kitchen(b);
        const theirs = await dish(b, other.rid, other.categoryId);
        for (const [ids, path] of [
          [[item.id, theirs.id], 'itemIds.1'],
          [[], 'itemIds'],
          [[item.id, item.id], 'itemIds'],
        ] as const) {
          const res = await ask(a, rid, [...ids]);
          expect(res.statusCode).toBe(400);
          expect(res.json()).toMatchObject({ errors: [{ path }] });
        }
        await query(
          `insert into feature_flags (id, key, organization_id, enabled)
           values (gen_random_uuid(), 'ai', $1, false)`,
          [a.orgId],
        );
        const off = await ask(a, rid, [item.id]);
        expect(off.statusCode).toBe(409);
        expect(off.json()).toMatchObject({ code: 'AI_DISABLED' });
        expect(await audits('allergens.suggest', rid)).toEqual([]);
      });
    });

    it('never lets an edit and a confirmation interleave into a stale confirmation', async () => {
      const a = await owner('race');
      const { rid, categoryId } = await kitchen(a);
      const item = await dish(a, rid, categoryId);
      for (const round of [0, 1, 2, 3, 4, 5]) {
        const seen = await setStatuses(a, rid, item.id, {
          statuses: statuses({ milk: round % 2 === 0 ? 'contains' : 'free' }),
        });
        const [, confirmation] = await Promise.all([
          put(a, rid, item.id, { statuses: { milk: round % 2 === 0 ? 'free' : 'contains' } }),
          confirm(a, rid, item.id, seen.basisHash),
        ]);
        expect([200, 409]).toContain(confirmation.statusCode);
        // Whichever ran first, the status changed after (or instead of) the confirmation.
        expect(await allergens(a, rid, item.id)).toMatchObject({ confirmed: false });
        expect(await dbState(item.id)).toMatchObject({ confirmed_at: null, hash: null });
      }
    });

    it("answers 404 for another organisation's dishes and 400 when a list names one", async () => {
      const a = await owner('tenant-a');
      const b = await owner('tenant-b');
      const { rid: ridA, categoryId } = await kitchen(a);
      const { rid: ridB, categoryId: categoryB } = await kitchen(b);
      const mine = await dish(a, ridA, categoryId);
      const theirs = await dish(b, ridB, categoryB);
      const theirView = await setStatuses(b, ridB, theirs.id, { statuses: statuses() });

      for (const rid of [ridA, ridB]) {
        expect((await a.client.get(`${base(rid)}/items/${theirs.id}/allergens`)).statusCode).toBe(
          404,
        );
        expect((await put(a, rid, theirs.id, { statuses: { milk: 'contains' } })).statusCode).toBe(
          404,
        );
        expect((await confirm(a, rid, theirs.id, theirView.basisHash)).statusCode).toBe(404);
      }
      expect((await a.client.get(`${base(ridB)}/allergens/matrix`)).statusCode).toBe(404);
      const bulk = await a.client.post(
        `${base(ridA)}/allergens/bulk-set`,
        { itemIds: [mine.id, theirs.id], allergen: 'milk', status: 'contains' },
        key(),
      );
      expect(bulk.statusCode).toBe(400);
      expect(bulk.json()).toMatchObject({ errors: [{ path: 'itemIds.1' }] });
      expect((await allergens(b, ridB, theirs.id)).allergens).toEqual(theirView.allergens);
      expect(await dbState(mine.id)).toMatchObject({ rows_set: 0 });
    });
  },
);
