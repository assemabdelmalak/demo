import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ApplicationConfig, MetadataScanner, ModulesContainer } from '@nestjs/core';
import { type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  detectIntegrationRuntime,
  startPostgres,
  startValkey,
  type StartedService,
} from '@radd/config/testing';
import { createDb, type DbHandle, RestaurantsRepository, withTenant } from '@radd/db';
import { createTestDatabase, type TestDatabase } from '@radd/db/testing';
import { MemoryMailer } from '@radd/mail';
import { ALLERGEN_CODES, type MemberRole, REQUEST_ID_HEADER, uuidv7 } from '@radd/shared';
import { MemoryObjectStorage } from '@radd/storage';

import { createApp } from '../src/app.factory';
import { AuthzGuard } from '../src/authz/authz.guard';
import { TenantTransactionInterceptor } from '../src/authz/tenant-transaction.interceptor';
import { IdempotencyInterceptor } from '../src/idempotency/idempotency.interceptor';
import { deviceCookieSpec, hashDeviceToken, newDeviceToken } from '../src/staff/device-cookie';
import { ActorThrottlerGuard } from '../src/throttling/actor-throttler.guard';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';
import { TestRoutesModule } from './support/test-routes.module';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';
/** The test env's console is plain HTTP, so the device cookie is `radd_device` (ADR-026). */
const DEVICE_COOKIE_NAME = deviceCookieSpec(testEnv().CONSOLE_PUBLIC_URL).name;

interface Account {
  email: string;
  userId: string;
  client: TestBrowser;
}

/** Who calls, in the column order of the expected table (SECURITY §3). */
const CALLERS = [
  'owner',
  'manager',
  'staff',
  'kitchen',
  'outsider',
  'stranger',
  'anonymous',
] as const;
type Caller = (typeof CALLERS)[number];

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface Row {
  name: string;
  method: Method;
  /** Built per call so every write is unique. */
  url: () => string;
  body?: () => Record<string, unknown>;
  /** owner, manager, staff, kitchen, outsider, stranger, anonymous. */
  expected: readonly [number, number, number, number, number, number, number];
}

let slugCounter = 0;
const nextSlug = () => {
  slugCounter += 1;
  return `authz-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
};

/** `METHOD /v1/path/:param` for every Nest route the app serves, as the matrix names them. */
function routesOf(app: NestFastifyApplication): string[] {
  const scanner = new MetadataScanner();
  const routes: string[] = [];
  const join = (...parts: string[]) =>
    `/${parts
      .flatMap((part) => part.split('/'))
      .filter(Boolean)
      .join('/')}`;
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as (new (...args: never[]) => object) | null;
      if (!controller) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
      const prototype = controller.prototype as Record<string, unknown>;
      for (const methodName of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[methodName];
        if (typeof handler !== 'function') continue;
        const path: unknown = Reflect.getMetadata(PATH_METADATA, handler);
        const method: unknown = Reflect.getMetadata(METHOD_METADATA, handler);
        if (typeof path !== 'string' || typeof method !== 'number') continue;
        routes.push(`${RequestMethod[method]} ${join('v1', base, path)}`);
      }
    }
  }
  return routes;
}

describe.skipIf(!runtime.ready)('authorisation layer (ADR-024, ADR-025)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let admin: DbHandle;
  let runtimeDb: DbHandle;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();
  const storage = new MemoryObjectStorage();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];

  const key = () => ({ 'idempotency-key': uuidv7() });

  async function signUp(label: string): Promise<Account> {
    const email = uniqueEmail(label);
    const client = new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });
    const res = await client.post('/v1/auth/sign-up/email', {
      name: label,
      email,
      password: PASSWORD,
    });
    expect(res.statusCode).toBe(200);
    const otp = await latestCode(app, mailer, email);
    expect((await client.post('/v1/auth/email-otp/verify-email', { email, otp })).statusCode).toBe(
      200,
    );
    const [row] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
    if (!row) throw new Error('no user row');
    return { email, userId: row.id, client };
  }

  async function createOrg(account: Account, name: string): Promise<{ id: string }> {
    const res = await account.client.post('/v1/organizations', { name }, key());
    expect(res.statusCode).toBe(201);
    return res.json<{ id: string }>();
  }

  async function join(account: Account, organizationId: string, role: MemberRole) {
    await query('insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)', [
      uuidv7(),
      account.userId,
      organizationId,
      role,
    ]);
    const res = await account.client.post('/v1/auth/organization/set-active', { organizationId });
    expect(res.statusCode).toBe(200);
  }

  async function createRestaurant(account: Account, slug = nextSlug()): Promise<{ id: string }> {
    const res = await account.client.post('/v1/restaurants', { name: { en: slug }, slug }, key());
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string }>();
  }

  async function team(label: string) {
    const owner = await signUp(`${label}-owner`);
    const org = await createOrg(owner, `${label} House`);
    const [manager, staff, kitchen, outsider, stranger] = await Promise.all(
      ['manager', 'staff', 'kitchen', 'outsider', 'stranger'].map((role) =>
        signUp(`${label}-${role}`),
      ),
    );
    if (!manager || !staff || !kitchen || !outsider || !stranger) throw new Error('sign-up failed');
    await join(manager, org.id, 'manager');
    await join(staff, org.id, 'staff');
    await join(kitchen, org.id, 'kitchen');
    // Pointed at the organisation without belonging to it, e.g. after being removed.
    await query('update session set active_organization_id = $1 where user_id = $2', [
      org.id,
      outsider.userId,
    ]);
    return { org, owner, manager, staff, kitchen, outsider, stranger };
  }

  type Team = Awaited<ReturnType<typeof team>>;

  async function call(
    t: Team,
    caller: Caller,
    method: Method,
    url: string,
    body?: Record<string, unknown>,
  ) {
    const headers = method === 'GET' ? {} : key();
    if (caller === 'anonymous') {
      return app.inject({
        method,
        url,
        headers: { origin: CONSOLE, ...headers },
        remoteAddress: randomIp(),
        ...(body ? { payload: body } : {}),
      });
    }
    const { client } = t[caller];
    if (method === 'GET') return client.get(url);
    if (method === 'PATCH') return client.patch(url, body, headers);
    if (method === 'PUT') return client.put(url, body, headers);
    if (method === 'DELETE') return client.delete(url, headers);
    return client.post(url, body, headers);
  }

  /**
   * Runs `run` while the account's sessions are PIN sessions (ADR-026). The flag is server-only,
   * so it is written through the admin connection; a PIN session is only valid when bound to a
   * registered device whose cookie the browser sends, so one is registered in the account's
   * active organisation and its cookie handed to the account's browser. Forging the session
   * rather than switching by PIN also covers what the switch itself refuses: a manager's PIN
   * session must still hold nothing. `staff.int.test.ts` covers the real switch.
   */
  async function withPinSession<T>(account: Account, run: () => Promise<T>): Promise<T> {
    const [active] = await query<{ organizationId: string }>(
      `select active_organization_id as "organizationId" from session
        where user_id = $1 and active_organization_id is not null limit 1`,
      [account.userId],
    );
    if (!active) throw new Error('withPinSession needs a session in an organisation');
    let [restaurant] = await query<{ id: string }>(
      'select id from restaurants where organization_id = $1 limit 1',
      [active.organizationId],
    );
    if (!restaurant) {
      const slug = nextSlug();
      const created = await withTenant(runtimeDb.db, active.organizationId, () =>
        new RestaurantsRepository().create({ name: { en: slug }, slug }),
      );
      if (!created) throw new Error('could not create a restaurant for the device');
      restaurant = created;
    }
    const token = newDeviceToken();
    const deviceId = uuidv7();
    await query(
      `insert into staff_devices (id, organization_id, restaurant_id, name, token_hash)
       values ($1, $2, $3, 'Test tablet', $4)`,
      [deviceId, active.organizationId, restaurant.id, hashDeviceToken(token)],
    );
    await admin.pool.query(
      'update session set pin_session = true, staff_device_id = $2 where user_id = $1',
      [account.userId, deviceId],
    );
    account.client.jar.set(DEVICE_COOKIE_NAME, token);
    try {
      return await run();
    } finally {
      account.client.jar.delete(DEVICE_COOKIE_NAME);
      await admin.pool.query(
        'update session set pin_session = false, staff_device_id = null where user_id = $1',
        [account.userId],
      );
    }
  }

  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
    database = await createTestDatabase(postgres.url);
    sql = createDb({ url: database.urls.superuser, max: 2 });
    admin = createDb({ url: database.urls.admin, max: 2 });
    runtimeDb = createDb({ url: database.urls.runtime, max: 2 });
    app = await createApp(
      testEnv({
        DATABASE_URL: database.urls.runtime,
        DATABASE_URL_ADMIN: database.urls.admin,
        REDIS_URL: valkey.url,
        CONSOLE_PUBLIC_URL: CONSOLE,
      }),
      {
        mailer,
        storage,
        auth: { rateLimit: false, codeRequestLimit: false },
        imports: [TestRoutesModule],
      },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await Promise.all([sql.close(), admin.close(), runtimeDb.close()]);
    await database.drop();
    await Promise.all([postgres.stop(), valkey.stop()]);
  });

  describe('the console endpoint × caller matrix (SECURITY §3)', () => {
    it('answers every existing console endpoint with the expected status', async () => {
      const t = await team('matrix');
      const restaurantA = await createRestaurant(t.owner);
      const [staffMember] = await query<{ id: string }>(
        'select id from member where user_id = $1 and organization_id = $2',
        [t.staff.userId, t.org.id],
      );
      if (!staffMember) throw new Error('no staff member row');
      const device = (
        await t.owner.client.post(
          `/v1/restaurants/${restaurantA.id}/staff-devices`,
          { name: 'Matrix tablet' },
          key(),
        )
      ).json<{ id: string }>();
      const photo = { kind: 'image', mime: 'image/png', bytes: 4, filename: 'dish.png' };
      const upload = await t.owner.client.post('/v1/assets/presign', photo, key());
      expect(upload.statusCode, upload.body).toBe(201);
      const { assetId } = upload.json<{ assetId: string }>();
      const [assetRow] = await query<{ bucket: string; key: string }>(
        'select bucket, storage_key as key from assets where id = $1',
        [assetId],
      );
      if (!assetRow) throw new Error('no asset row');
      storage.upload(assetRow.bucket, assetRow.key, new Uint8Array([1, 2, 3, 4]), 'image/png');
      // Menu rows (P2-T03). A delete answered once is a 404 the next time, so each caller of a
      // delete row gets its own category or station.
      const menuBase = `/v1/restaurants/${restaurantA.id}`;
      const newCategory = async (name: string) => {
        const res = await t.owner.client.post(
          `${menuBase}/categories`,
          { name: { en: name } },
          key(),
        );
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ id: string }>().id;
      };
      const newStation = async (name: string) => {
        const res = await t.owner.client.post(
          `${menuBase}/kitchen-stations`,
          { name: { en: name } },
          key(),
        );
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ id: string }>().id;
      };
      const categoryId = await newCategory('Mezze');
      const stationId = await newStation('Grill');
      const orderCategoryId = await newCategory('Grills');
      const doomedCategories: string[] = [];
      const doomedStations: string[] = [];
      for (const caller of CALLERS) {
        doomedCategories.push(await newCategory(`Gone ${caller}`));
        doomedStations.push(await newStation(`Gone ${caller}`));
      }
      // Fixed now: the order row runs before any row that adds or removes a category.
      const categoryOrder = [...doomedCategories, orderCategoryId, categoryId].reverse();
      // Tables and areas (P2-T10): one table and area that rows change, and one of each per
      // caller for the delete rows.
      const newArea = async (name: string) => {
        const res = await t.owner.client.post(`${menuBase}/areas`, { name: { en: name } }, key());
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ id: string }>().id;
      };
      let tableCounter = 0;
      const nextLabel = () => {
        tableCounter += 1;
        return `A${String(tableCounter)}`;
      };
      const newTable = async () => {
        const res = await t.owner.client.post(`${menuBase}/tables`, { label: nextLabel() }, key());
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ id: string }>().id;
      };
      const areaId = await newArea('Indoor');
      const tableId = await newTable();
      const doomedAreas: string[] = [];
      const doomedTables: string[] = [];
      for (let i = 0; i < CALLERS.length; i += 1) {
        doomedAreas.push(await newArea(`Gone ${String(i)}`));
        doomedTables.push(await newTable());
      }
      const takeOne = (ids: string[]) => {
        const id = ids.shift();
        if (!id) throw new Error('ran out of rows to delete');
        return id;
      };
      // Dish rows (P2-T04). The order row has a category of its own that no other row changes.
      const newDish = async (inCategory: string, name: string) => {
        const res = await t.owner.client.post(
          `${menuBase}/items`,
          { categoryId: inCategory, name: { en: name }, basePriceMinor: 650 },
          key(),
        );
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ id: string }>().id;
      };
      const dishId = await newDish(categoryId, 'Hummus');
      const orderDishId = await newDish(orderCategoryId, 'Kafta');
      const doomedDishes: string[] = [];
      for (const caller of CALLERS) doomedDishes.push(await newDish(categoryId, `Gone ${caller}`));
      // Allergen rows (P2-T07). The confirm row has a dish of its own, all 14 set, that no other
      // row changes: the owner confirms it and the manager's confirm finds it confirmed.
      const allergenDishId = await newDish(categoryId, 'Fattoush');
      const allergenStatuses = Object.fromEntries(ALLERGEN_CODES.map((code) => [code, 'free']));
      const allergenSet = await t.owner.client.put(
        `${menuBase}/items/${allergenDishId}/allergens`,
        { statuses: allergenStatuses },
        key(),
      );
      expect(allergenSet.statusCode, allergenSet.body).toBe(200);
      const { basisHash } = allergenSet.json<{ basisHash: string }>();
      const optionGroup = await t.owner.client.post(
        `${menuBase}/modifier-groups`,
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
      expect(optionGroup.statusCode, optionGroup.body).toBe(201);
      const { id: optionGroupId, options: groupOptions } = optionGroup.json<{
        id: string;
        options: { id: string }[];
      }>();
      const [halloumi] = groupOptions;
      if (!halloumi) throw new Error('no option');
      // Groups of options (P2-T05/T06): each caller of the delete row gets a group of its own.
      const doomedGroups: string[] = [];
      for (const caller of CALLERS) {
        const res = await t.owner.client.post(
          `${menuBase}/modifier-groups`,
          {
            name: { en: `Gone ${caller}` },
            options: [
              {
                name: { en: 'Extra' },
                priceDeltaMinor: 0,
                isDefault: false,
                isAvailable: true,
                addsAllergens: [],
              },
            ],
          },
          key(),
        );
        expect(res.statusCode, res.body).toBe(201);
        doomedGroups.push(res.json<{ id: string }>().id);
      }

      // Team rows (P2-T11). Each caller of a delete row gets a member or invitation of its own;
      // the members are bare accounts written straight to the database.
      const doomedMembers: string[] = [];
      const doomedInvitations: string[] = [];
      for (const caller of CALLERS) {
        const userId = uuidv7();
        await query('insert into "user" (id, name, email) values ($1, $2, $3)', [
          userId,
          `Gone ${caller}`,
          uniqueEmail(`matrix-gone-${caller}`),
        ]);
        const memberId = uuidv7();
        await query(
          'insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)',
          [memberId, userId, t.org.id, 'staff'],
        );
        doomedMembers.push(memberId);
        const invite = await t.owner.client.post(
          '/v1/invitations',
          { email: uniqueEmail(`matrix-withdraw-${caller}`), role: 'staff' },
          key(),
        );
        expect(invite.statusCode, invite.body).toBe(201);
        doomedInvitations.push(invite.json<{ id: string }>().id);
      }

      // Imports (P6-T02.a): one import with one page, still open.
      const importId = uuidv7();
      const importPageId = uuidv7();
      const pageAssetId = uuidv7();
      await query(
        `insert into assets (id, organization_id, kind, bucket, storage_key, mime, bytes, status)
         values ($1, $2, 'menu_page', 'radd-private', $3, 'image/jpeg', 4, 'ready')`,
        [pageAssetId, t.org.id, `menu-pages/${t.org.id}/${pageAssetId}.jpg`],
      );
      await query(
        `insert into import_jobs (id, organization_id, restaurant_id, source_asset_ids, options, progress)
         values ($1, $2, $3, $4, '{"targetLocales":["ar"]}', '{"pagesTotal":1,"pagesDone":0}')`,
        [importId, t.org.id, restaurantA.id, [pageAssetId]],
      );
      await query(
        `insert into import_job_pages (id, organization_id, restaurant_id, import_job_id, asset_id, page_index)
         values ($1, $2, $3, $4, $5, 0)`,
        [importPageId, t.org.id, restaurantA.id, importId, pageAssetId],
      );

      // prettier-ignore
      const ROWS: readonly Row[] = [
        { name: 'GET /v1/me', method: 'GET', url: () => '/v1/me',
          expected: [200, 200, 200, 200, 200, 200, 401] },
        { name: 'GET /v1/organizations/current', method: 'GET', url: () => '/v1/organizations/current',
          expected: [200, 200, 200, 200, 403, 404, 401] },
        { name: 'PATCH /v1/organizations/current', method: 'PATCH', url: () => '/v1/organizations/current',
          body: () => ({ name: 'Matrix House' }),
          expected: [200, 200, 403, 403, 403, 404, 401] },
        { name: 'GET /v1/organizations/current/members', method: 'GET', url: () => '/v1/organizations/current/members',
          expected: [200, 200, 200, 200, 403, 404, 401] },
        { name: 'POST /v1/invitations (staff)', method: 'POST', url: () => '/v1/invitations',
          body: () => ({ email: uniqueEmail('matrix-staff'), role: 'staff' }),
          expected: [201, 201, 403, 403, 403, 404, 401] },
        { name: 'POST /v1/invitations (manager)', method: 'POST', url: () => '/v1/invitations',
          body: () => ({ email: uniqueEmail('matrix-manager'), role: 'manager' }),
          expected: [201, 403, 403, 403, 403, 404, 401] },
        { name: 'POST /v1/restaurants', method: 'POST', url: () => '/v1/restaurants',
          body: () => { const slug = nextSlug(); return { name: { en: slug, ar: 'مطعم' }, slug }; },
          expected: [201, 201, 403, 403, 403, 404, 401] },
        { name: 'GET /v1/restaurants', method: 'GET', url: () => '/v1/restaurants',
          expected: [200, 200, 200, 200, 403, 404, 401] },
        { name: 'GET /v1/restaurants/slug-availability', method: 'GET', url: () => `/v1/restaurants/slug-availability?slug=${nextSlug()}`,
          expected: [200, 200, 403, 403, 403, 404, 401] },
        { name: 'GET /v1/restaurants/:rid', method: 'GET', url: () => `/v1/restaurants/${restaurantA.id}`,
          expected: [200, 200, 200, 200, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid', method: 'PATCH', url: () => `/v1/restaurants/${restaurantA.id}`,
          body: () => ({ city: 'Matrix' }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/exchange-rate', method: 'PUT', url: () => `/v1/restaurants/${restaurantA.id}/exchange-rate`,
          body: () => ({ lbpRate: 90_000 }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/exchange-rates', method: 'GET', url: () => `/v1/restaurants/${restaurantA.id}/exchange-rates`,
          expected: [200, 200, 200, 200, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/staff-devices', method: 'GET', url: () => `/v1/restaurants/${restaurantA.id}/staff-devices`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/staff-devices', method: 'POST', url: () => `/v1/restaurants/${restaurantA.id}/staff-devices`,
          body: () => ({ name: 'Bar tablet' }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        // Revoking twice keeps the first revocation, so one device serves every caller.
        { name: 'DELETE /v1/staff-devices/:id', method: 'DELETE', url: () => `/v1/staff-devices/${device.id}`,
          expected: [200, 200, 403, 403, 403, 404, 401] },
        { name: 'PUT /v1/members/:id/pin', method: 'PUT', url: () => `/v1/members/${staffMember.id}/pin`,
          body: () => ({ pin: '2580' }),
          expected: [204, 204, 403, 403, 403, 404, 401] },
        { name: 'DELETE /v1/members/:id/pin', method: 'DELETE', url: () => `/v1/members/${staffMember.id}/pin`,
          expected: [204, 204, 403, 403, 403, 404, 401] },
        // A second call sets the same name and changes nothing: still 200.
        { name: 'PATCH /v1/members/:id', method: 'PATCH', url: () => `/v1/members/${staffMember.id}`,
          body: () => ({ displayName: 'Matrix Staff' }),
          expected: [200, 200, 403, 403, 403, 404, 401] },
        { name: 'DELETE /v1/members/:id', method: 'DELETE', url: () => `/v1/members/${takeOne(doomedMembers)}`,
          expected: [204, 204, 403, 403, 403, 404, 401] },
        { name: 'DELETE /v1/invitations/:id', method: 'DELETE', url: () => `/v1/invitations/${takeOne(doomedInvitations)}`,
          expected: [204, 204, 403, 403, 403, 404, 401] },
        // Public, but nobody here holds the device cookie: the same refusal for everyone.
        { name: 'GET /v1/staff-devices/:id/members', method: 'GET', url: () => `/v1/staff-devices/${device.id}/members`,
          expected: [403, 403, 403, 403, 403, 403, 403] },
        // Public, but nobody here holds the device cookie: the same refusal for everyone.
        { name: 'POST /v1/staff-devices/:id/switch', method: 'POST', url: () => `/v1/staff-devices/${device.id}/switch`,
          body: () => ({ memberId: staffMember.id, pin: '2580' }),
          expected: [403, 403, 403, 403, 403, 403, 403] },
        { name: 'POST /v1/assets/presign', method: 'POST', url: () => '/v1/assets/presign',
          body: () => photo,
          expected: [201, 201, 403, 403, 403, 404, 401] },
        // Completing twice queues the same job, so one upload serves every caller.
        { name: 'POST /v1/assets/:id/complete', method: 'POST', url: () => `/v1/assets/${assetId}/complete`,
          expected: [200, 200, 403, 403, 403, 404, 401] },
        { name: 'GET /v1/assets/:id', method: 'GET', url: () => `/v1/assets/${assetId}`,
          expected: [200, 200, 403, 403, 403, 404, 401] },
        // Menu imports (P6-T02.a): owners and managers only (`import.run`). Whoever may start one is
        // told that this restaurant's import is still open.
        { name: 'POST /v1/restaurants/:rid/imports', method: 'POST', url: () => `${menuBase}/imports`,
          body: () => ({ assetIds: [uuidv7()] }),
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/imports/current', method: 'GET', url: () => `${menuBase}/imports/current`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/imports/:id', method: 'GET', url: () => `${menuBase}/imports/${importId}`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/imports/:id/pages/:pageId/link', method: 'GET', url: () => `${menuBase}/imports/${importId}/pages/${importPageId}/link`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // The import is still being read, so it has no draft yet (P6-T02.c).
        { name: 'GET /v1/restaurants/:rid/imports/:id/draft', method: 'GET', url: () => `${menuBase}/imports/${importId}/draft`,
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/imports/:id/draft', method: 'PATCH', url: () => `${menuBase}/imports/${importId}/draft`,
          body: () => ({ version: 1, change: { kind: 'accept_page', pageId: importPageId } }),
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/imports/:id/draft/translate', method: 'POST', url: () => `${menuBase}/imports/${importId}/draft/translate`,
          body: () => ({ version: 1 }),
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/imports/:id/pages/:pageId/retry', method: 'POST', url: () => `${menuBase}/imports/${importId}/pages/${importPageId}/retry`,
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/imports/:id/apply', method: 'POST', url: () => `${menuBase}/imports/${importId}/apply`,
          body: () => ({ version: 1, dishes: 1 }),
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/imports/:id/show', method: 'POST', url: () => `${menuBase}/imports/${importId}/show`,
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/imports/:id/cancel', method: 'POST', url: () => `${menuBase}/imports/${importId}/cancel`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // Translation (P6-T04.a): the glossary is an AI setting, translating is editing the menu.
        { name: 'GET /v1/restaurants/:rid/glossary', method: 'GET', url: () => `${menuBase}/glossary`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/glossary', method: 'PUT', url: () => `${menuBase}/glossary`,
          body: () => ({ terms: [{ term: { en: 'Mezza', ar: 'مازة' }, notes: null }] }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // One at a time: the manager is told that the owner's is still on its way.
        { name: 'POST /v1/restaurants/:rid/translate', method: 'POST', url: () => `${menuBase}/translate`,
          body: () => ({ targetLocales: ['ar'] }),
          expected: [202, 409, 403, 403, 404, 404, 401] },
        // A dish nobody has translated: the words the matrix sends are not there.
        { name: 'POST /v1/restaurants/:rid/translate/accept', method: 'POST', url: () => `${menuBase}/translate/accept`,
          body: () => ({ of: 'category', id: categoryId, locale: 'ar', seen: { name: ['مازة', ''] } }),
          expected: [409, 409, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/translate/:id', method: 'GET', url: () => `${menuBase}/translate/${uuidv7()}`,
          expected: [404, 404, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/menu', method: 'GET', url: () => `${menuBase}/menu`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/categories/order', method: 'PUT', url: () => `${menuBase}/categories/order`,
          body: () => ({ ids: categoryOrder }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/categories', method: 'POST', url: () => `${menuBase}/categories`,
          body: () => ({ name: { en: 'Grills' } }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/categories/:id', method: 'PATCH', url: () => `${menuBase}/categories/${categoryId}`,
          body: () => ({ isVisible: false }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/categories/:id', method: 'DELETE', url: () => `${menuBase}/categories/${takeOne(doomedCategories)}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/items', method: 'POST', url: () => `${menuBase}/items`,
          body: () => ({ categoryId, name: { en: 'Moutabal' }, basePriceMinor: 600 }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/items/:id', method: 'GET', url: () => `${menuBase}/items/${dishId}`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/items/:id', method: 'PATCH', url: () => `${menuBase}/items/${dishId}`,
          body: () => ({ basePriceMinor: 700 }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/items/:id', method: 'DELETE', url: () => `${menuBase}/items/${takeOne(doomedDishes)}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/items/:id/variants', method: 'PUT', url: () => `${menuBase}/items/${dishId}/variants`,
          body: () => ({ variants: [{ name: { en: 'Large' }, priceMinor: 900, isDefault: true }] }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // The 86 switch is the one dish write staff may make.
        { name: 'PATCH /v1/restaurants/:rid/items/:id/availability', method: 'PATCH', url: () => `${menuBase}/items/${dishId}/availability`,
          body: () => ({ isAvailable: false }),
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/items/bulk', method: 'POST', url: () => `${menuBase}/items/bulk`,
          body: () => ({ ids: [dishId], action: 'hide' }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/categories/:id/items/order', method: 'PUT', url: () => `${menuBase}/categories/${orderCategoryId}/items/order`,
          body: () => ({ ids: [orderDishId] }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/kitchen-stations', method: 'GET', url: () => `${menuBase}/kitchen-stations`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/kitchen-stations', method: 'POST', url: () => `${menuBase}/kitchen-stations`,
          body: () => ({ name: { en: 'Bar' } }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/kitchen-stations/:id', method: 'PATCH', url: () => `${menuBase}/kitchen-stations/${stationId}`,
          body: () => ({ name: { en: 'Charcoal grill' } }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/kitchen-stations/:id', method: 'DELETE', url: () => `${menuBase}/kitchen-stations/${takeOne(doomedStations)}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        // Tables and QR codes (P2-T10): owners and managers only (`tables.manage`).
        { name: 'GET /v1/restaurants/:rid/tables', method: 'GET', url: () => `${menuBase}/tables`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/tables', method: 'POST', url: () => `${menuBase}/tables`,
          body: () => ({ label: nextLabel(), seats: 4, areaId }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/tables/:id', method: 'PATCH', url: () => `${menuBase}/tables/${tableId}`,
          body: () => ({ seats: (Number(nextLabel().slice(1)) % 90) + 1 }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/tables/:id', method: 'DELETE', url: () => `${menuBase}/tables/${takeOne(doomedTables)}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/tables/:id/regenerate-qr', method: 'POST', url: () => `${menuBase}/tables/${tableId}/regenerate-qr`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/tables/:id/qr.svg', method: 'GET', url: () => `${menuBase}/tables/${tableId}/qr.svg`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/tables/qr.pdf', method: 'GET', url: () => `${menuBase}/tables/qr.pdf?tableIds=${tableId}`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/areas', method: 'POST', url: () => `${menuBase}/areas`,
          body: () => ({ name: { en: `Area ${nextLabel()}` } }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/areas/:id', method: 'PATCH', url: () => `${menuBase}/areas/${areaId}`,
          body: () => ({ name: { en: `Indoor ${nextLabel()}` } }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/areas/:id', method: 'DELETE', url: () => `${menuBase}/areas/${takeOne(doomedAreas)}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        // Ingredients and groups of options (P2-T05/T06): staff read the groups, as they read
        // the menu; only owners and managers change them.
        { name: 'PUT /v1/restaurants/:rid/items/:id/ingredients', method: 'PUT', url: () => `${menuBase}/items/${dishId}/ingredients`,
          body: () => ({ ingredients: [] }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/items/:id/modifier-groups', method: 'PUT', url: () => `${menuBase}/items/${dishId}/modifier-groups`,
          body: () => ({ groupIds: [optionGroupId] }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/modifier-groups', method: 'GET', url: () => `${menuBase}/modifier-groups`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/modifier-groups', method: 'POST', url: () => `${menuBase}/modifier-groups`,
          body: () => ({ name: { en: 'Sauces' }, options: [{ name: { en: 'Garlic' }, priceDeltaMinor: 0, isDefault: false, isAvailable: true, addsAllergens: [] }] }),
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/modifier-groups/:id', method: 'PATCH', url: () => `${menuBase}/modifier-groups/${optionGroupId}`,
          body: () => ({ name: { en: 'Add a protein' } }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/modifier-groups/:id', method: 'DELETE', url: () => `${menuBase}/modifier-groups/${takeOne(doomedGroups)}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        // Allergens (P2-T07): owners and managers only; staff and kitchen neither read the
        // drafts nor edit nor confirm.
        { name: 'GET /v1/restaurants/:rid/items/:id/allergens', method: 'GET', url: () => `${menuBase}/items/${allergenDishId}/allergens`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/items/:id/allergens/confirm', method: 'POST', url: () => `${menuBase}/items/${allergenDishId}/allergens/confirm`,
          body: () => ({ acknowledgement: true, basisHash }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/items/:id/allergens', method: 'PUT', url: () => `${menuBase}/items/${dishId}/allergens`,
          body: () => ({ statuses: { milk: 'contains' } }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/allergens/matrix', method: 'GET', url: () => `${menuBase}/allergens/matrix?filter=has_unknown`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/allergens/bulk-set', method: 'POST', url: () => `${menuBase}/allergens/bulk-set`,
          body: () => ({ itemIds: [dishId], allergen: 'sesame', status: 'contains' }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/allergens/suggest', method: 'POST', url: () => `${menuBase}/allergens/suggest`,
          // One run at a time: the manager is told that the owner's is still on its way.
          body: () => ({ itemIds: [dishId] }),
          expected: [202, 409, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/allergens/suggest/:id', method: 'GET', url: () => `${menuBase}/allergens/suggest/${uuidv7()}`,
          expected: [404, 404, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/modifier-options/:id/confirm-allergens', method: 'POST', url: () => `${menuBase}/modifier-options/${halloumi.id}/confirm-allergens`,
          body: () => ({ addsAllergens: ['milk'] }),
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // Live availability (P2-T09): the option switch is staff's too, like the dish switch.
        { name: 'PATCH /v1/restaurants/:rid/modifier-options/:id/availability', method: 'PATCH', url: () => `${menuBase}/modifier-options/${halloumi.id}/availability`,
          body: () => ({ isAvailable: false }),
          expected: [200, 200, 200, 403, 404, 404, 401] },
        // Preview and publish (P2-T08): publishing is the owner's and the manager's; staff read
        // what is published. The menu still has visible dishes here.
        { name: 'GET /v1/restaurants/:rid/menu/draft', method: 'GET', url: () => `${menuBase}/menu/draft`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/menu/previews', method: 'POST', url: () => `${menuBase}/menu/previews`,
          expected: [201, 201, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/menu/previews', method: 'GET', url: () => `${menuBase}/menu/previews`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // A link that does not exist is already cancelled: 204 for those allowed to cancel.
        { name: 'DELETE /v1/restaurants/:rid/menu/previews/:id', method: 'DELETE', url: () => `${menuBase}/menu/previews/${uuidv7()}`,
          expected: [204, 204, 403, 403, 404, 404, 401] },
        // The owner publishes; the manager, allowed too, then finds nothing new to publish.
        { name: 'POST /v1/restaurants/:rid/menu/publish', method: 'POST', url: () => `${menuBase}/menu/publish`,
          expected: [200, 409, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/menu/versions', method: 'GET', url: () => `${menuBase}/menu/versions`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        // Public: the same answer for everyone, signed in or not.
        { name: 'GET /v1/public/menus/:restaurantId/versions/:version', method: 'GET', url: () => `/v1/public/menus/${restaurantA.id}/versions/999999`,
          expected: [404, 404, 404, 404, 404, 404, 404] },
        { name: 'GET /v1/public/menu-previews/:token', method: 'GET', url: () => `/v1/public/menu-previews/${'x'.repeat(43)}`,
          expected: [404, 404, 404, 404, 404, 404, 404] },
        // Restaurant A was published above (by the owner's row), so it answers for everyone.
        { name: 'GET /v1/public/restaurants/:restaurantId/availability', method: 'GET', url: () => `/v1/public/restaurants/${restaurantA.id}/availability`,
          expected: [200, 200, 200, 200, 200, 200, 200] },
        // The diner's lookups (ADR-049): an unknown link or code is the same 404 for everyone.
        { name: 'GET /v1/public/restaurants/:slug', method: 'GET', url: () => '/v1/public/restaurants/no-such-restaurant',
          expected: [404, 404, 404, 404, 404, 404, 404] },
        { name: 'GET /v1/public/tables/:qrToken', method: 'GET', url: () => '/v1/public/tables/AAAAAAAAAAAA',
          expected: [404, 404, 404, 404, 404, 404, 404] },
        // Any browser may get a device cookie; a signed-in session changes nothing.
        { name: 'POST /v1/public/devices', method: 'POST', url: () => '/v1/public/devices',
          expected: [200, 200, 200, 200, 200, 200, 200] },
        // Analytics count per device (ADR-056): a signed-in caller holds the device cookie the
        // row above gave it, and its session changes nothing (the event is malformed, so none is
        // kept). The anonymous caller keeps no cookie: 401 DEVICE_REQUIRED.
        { name: 'POST /v1/public/events', method: 'POST', url: () => '/v1/public/events',
          body: () => ({ restaurantId: restaurantA.id, events: [{ type: 'menu_view' }] }),
          expected: [202, 202, 202, 202, 202, 202, 401] },
        // Joining (ADR-059) needs the device cookie, which the anonymous caller does not keep;
        // an unknown code is then the same 404 for everyone else.
        { name: 'POST /v1/public/tables/:qrToken/join', method: 'POST', url: () => '/v1/public/tables/AAAAAAAAAAAA/join',
          body: () => ({ displayName: 'Rami', locale: 'en' }),
          expected: [404, 404, 404, 404, 404, 404, 401] },
        // So does a waiter call without joining (ADR-065).
        { name: 'POST /v1/public/tables/:qrToken/waiter-calls', method: 'POST', url: () => '/v1/public/tables/AAAAAAAAAAAA/waiter-calls',
          body: () => ({ type: 'water', locale: 'en' }),
          expected: [404, 404, 404, 404, 404, 404, 401] },
        // A session's routes need its participant token: a signed-in session is no substitute.
        { name: 'GET /v1/public/sessions/:sid/participants/me', method: 'GET', url: () => `/v1/public/sessions/${uuidv7()}/participants/me`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // The live floor (P4-T09.a): floor staff, managers and owners (`session.read`,
        // `round.decide`); a round or line of no one's is 404 to those who may decide.
        { name: 'GET /v1/restaurants/:rid/live', method: 'GET', url: () => `${menuBase}/live`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/rounds/:id/decide', method: 'POST', url: () => `${menuBase}/rounds/${uuidv7()}/decide`,
          body: () => ({ decisions: [{ itemId: uuidv7(), accept: true }] }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'PATCH /v1/restaurants/:rid/session-items/:id', method: 'PATCH', url: () => `${menuBase}/session-items/${uuidv7()}`,
          body: () => ({ quantity: 2 }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/session-items/:id/remove', method: 'POST', url: () => `${menuBase}/session-items/${uuidv7()}/remove`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        // A table's detail (P4-T09.b): read by floor staff, managers and owners; changes by the
        // same (`session.item.manage`, `session.guest.create`, `session.transfer`,
        // `item.void.before_preparing`); a session or line of no one's is 404 to them.
        { name: 'GET /v1/restaurants/:rid/sessions/:sid', method: 'GET', url: () => `${menuBase}/sessions/${uuidv7()}`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/live/menu', method: 'GET', url: () => `${menuBase}/live/menu`,
          expected: [200, 200, 200, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/guests', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/guests`,
          body: () => ({ displayName: 'Teta' }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/items', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/items`,
          body: () => ({ participantId: uuidv7(), menuItemId: uuidv7(), quantity: 1 }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/transfer', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/transfer`,
          body: () => ({ tableId: uuidv7() }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        // The session's life (P4-T12): staff remove a person (`session.participant.remove`) and
        // close the table (`session.close`); a session of no one's is 404 to them.
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/participants/:pid/remove', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/participants/${uuidv7()}/remove`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/close', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/close`,
          body: () => ({}),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        // The bill (P5-T02.a, ADR-070): floor staff, managers and owners read it (`session.read`),
        // ask for it (`bill.request`), reopen it (`session.reopen.bill_requested`) and split it
        // (`bill.split`); a session of no one's is 404 to them.
        { name: 'GET /v1/restaurants/:rid/sessions/:sid/bill', method: 'GET', url: () => `${menuBase}/sessions/${uuidv7()}/bill`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/sessions/:sid/receipt.pdf', method: 'GET', url: () => `${menuBase}/sessions/${uuidv7()}/receipt.pdf`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/bill-request', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/bill-request`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/reopen', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/reopen`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/participants/:pid/reopen', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/participants/${uuidv7()}/reopen`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/sessions/:sid/split-mode', method: 'PUT', url: () => `${menuBase}/sessions/${uuidv7()}/split-mode`,
          body: () => ({ mode: 'equal' }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        // Payments (P5-T03.a, ADR-072): floor staff record them (`payment.record`); voiding one
        // and discounts are the managers' and owners' (`payment.void`, `discount.apply`).
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/payments', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/payments`,
          body: () => ({ method: 'card', allocations: [{ participantId: uuidv7(), amountMinor: 100 }] }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/payments/:id/void', method: 'POST', url: () => `${menuBase}/payments/${uuidv7()}/void`,
          body: () => ({ reason: 'Wrong table' }),
          expected: [404, 404, 403, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/discounts', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/discounts`,
          body: () => ({ scope: 'bill', type: 'percent', value: 1_000, reason: 'Regulars' }),
          expected: [404, 404, 403, 403, 404, 404, 401] },
        { name: 'DELETE /v1/restaurants/:rid/discounts/:id', method: 'DELETE', url: () => `${menuBase}/discounts/${uuidv7()}`,
          expected: [404, 404, 403, 403, 404, 404, 401] },
        // The daily report and its file (P5-T05.a, ADR-074): owners and managers alone.
        { name: 'GET /v1/restaurants/:rid/reports/daily', method: 'GET', url: () => `${menuBase}/reports/daily`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        { name: 'GET /v1/restaurants/:rid/reports/daily.csv', method: 'GET', url: () => `${menuBase}/reports/daily.csv`,
          expected: [200, 200, 403, 403, 404, 404, 401] },
        // Staff let in someone waiting at a locked table (`session.lock`, ADR-059).
        { name: 'POST /v1/restaurants/:rid/sessions/:sid/participants/:pid/approve', method: 'POST', url: () => `${menuBase}/sessions/${uuidv7()}/participants/${uuidv7()}/approve`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/session-items/:id/move', method: 'POST', url: () => `${menuBase}/session-items/${uuidv7()}/move`,
          body: () => ({ toParticipantId: uuidv7() }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'PUT /v1/restaurants/:rid/session-items/:id/shares', method: 'PUT', url: () => `${menuBase}/session-items/${uuidv7()}/shares`,
          body: () => ({ shares: [] }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/session-items/:id/void', method: 'POST', url: () => `${menuBase}/session-items/${uuidv7()}/void`,
          body: () => ({ reason: 'Wrong dish' }),
          expected: [404, 404, 404, 403, 404, 404, 401] },
        // Waiter calls (P4-T11): floor staff, managers and owners (`waiter_call.handle`); a call
        // of no one's is 404 to them.
        { name: 'POST /v1/restaurants/:rid/waiter-calls/:id/ack', method: 'POST', url: () => `${menuBase}/waiter-calls/${uuidv7()}/ack`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/waiter-calls/:id/resolve', method: 'POST', url: () => `${menuBase}/waiter-calls/${uuidv7()}/resolve`,
          expected: [404, 404, 404, 403, 404, 404, 401] },
        // The kitchen display (P4-T10): kitchen members too (`kitchen.read`, `kitchen.bump`);
        // a round or line of no one's is 404 to all of them.
        { name: 'GET /v1/restaurants/:rid/kitchen', method: 'GET', url: () => `${menuBase}/kitchen`,
          expected: [200, 200, 200, 200, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/session-items/:id/kitchen-status', method: 'POST', url: () => `${menuBase}/session-items/${uuidv7()}/kitchen-status`,
          body: () => ({ from: 'accepted', to: 'preparing' }),
          expected: [404, 404, 404, 404, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/rounds/:id/bump', method: 'POST', url: () => `${menuBase}/rounds/${uuidv7()}/bump`,
          body: () => ({}),
          expected: [404, 404, 404, 404, 404, 404, 401] },
        { name: 'POST /v1/restaurants/:rid/session-items/:id/served', method: 'POST', url: () => `${menuBase}/session-items/${uuidv7()}/served`,
          expected: [404, 404, 404, 404, 404, 404, 401] },
        { name: 'GET /v1/public/sessions/:sid/state', method: 'GET', url: () => `/v1/public/sessions/${uuidv7()}/state`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'PATCH /v1/public/sessions/:sid/participants/me', method: 'PATCH', url: () => `/v1/public/sessions/${uuidv7()}/participants/me`,
          body: () => ({ isReady: true }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/participants/:pid/approve', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/participants/${uuidv7()}/approve`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/participants/:pid/deny', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/participants/${uuidv7()}/deny`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/lock', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/lock`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/unlock', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/unlock`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // Leaving, the host's remove and the rating after closing (P4-T12) need the same token.
        { name: 'POST /v1/public/sessions/:sid/participants/me/leave', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/participants/me/leave`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/participants/:pid/remove', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/participants/${uuidv7()}/remove`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/feedback', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/feedback`,
          body: () => ({ rating: 5 }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // Draft lines (ADR-062) need the same token.
        { name: 'POST /v1/public/sessions/:sid/items', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/items`,
          body: () => ({ menuItemId: uuidv7(), quantity: 1 }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'PATCH /v1/public/sessions/:sid/items/:itemId', method: 'PATCH', url: () => `/v1/public/sessions/${uuidv7()}/items/${uuidv7()}`,
          body: () => ({ quantity: 2 }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'DELETE /v1/public/sessions/:sid/items/:itemId', method: 'DELETE', url: () => `/v1/public/sessions/${uuidv7()}/items/${uuidv7()}`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/items/:itemId/move', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/items/${uuidv7()}/move`,
          body: () => ({ toParticipantId: uuidv7() }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'PUT /v1/public/sessions/:sid/items/:itemId/shares', method: 'PUT', url: () => `/v1/public/sessions/${uuidv7()}/items/${uuidv7()}/shares`,
          body: () => ({ shares: [] }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // Sending a round (ADR-063) needs the same token.
        { name: 'POST /v1/public/sessions/:sid/rounds', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/rounds`,
          body: () => ({ mode: 'mine' }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // A waiter call from a person at the table (ADR-065) needs the same token.
        { name: 'POST /v1/public/sessions/:sid/waiter-calls', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/waiter-calls`,
          body: () => ({ type: 'water' }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // The bill on a phone (P5-T02.a, ADR-070, ADR-071) needs the same token.
        { name: 'GET /v1/public/sessions/:sid/bill', method: 'GET', url: () => `/v1/public/sessions/${uuidv7()}/bill`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        // A person's receipt (P5-T04.a, ADR-073): their own link with the token, then anybody who
        // holds the link; a made-up one is not found.
        { name: 'GET /v1/public/sessions/:sid/receipt', method: 'GET', url: () => `/v1/public/sessions/${uuidv7()}/receipt`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'GET /v1/public/receipts/:token', method: 'GET', url: () => '/v1/public/receipts/nonsense',
          expected: [404, 404, 404, 404, 404, 404, 404] },
        { name: 'POST /v1/public/sessions/:sid/bill-request', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/bill-request`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'PUT /v1/public/sessions/:sid/split-mode', method: 'PUT', url: () => `/v1/public/sessions/${uuidv7()}/split-mode`,
          body: () => ({ mode: 'equal' }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'POST /v1/public/sessions/:sid/payment-notes', method: 'POST', url: () => `/v1/public/sessions/${uuidv7()}/payment-notes`,
          body: () => ({ payForParticipantIds: [uuidv7()] }),
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'DELETE /v1/public/sessions/:sid/payment-notes/mine', method: 'DELETE', url: () => `/v1/public/sessions/${uuidv7()}/payment-notes/mine`,
          expected: [401, 401, 401, 401, 401, 401, 401] },
        { name: 'GET /v1/admin/orgs', method: 'GET', url: () => '/v1/admin/orgs',
          expected: [403, 403, 403, 403, 403, 403, 401] },
        { name: 'GET /v1/health/live', method: 'GET', url: () => '/v1/health/live',
          expected: [200, 200, 200, 200, 200, 200, 200] },
        { name: 'GET /v1/health/ready', method: 'GET', url: () => '/v1/health/ready',
          expected: [200, 200, 200, 200, 200, 200, 200] },
        // Last: creating an organisation makes it the caller's active one.
        { name: 'POST /v1/organizations', method: 'POST', url: () => '/v1/organizations',
          body: () => ({ name: 'Second House' }),
          expected: [201, 201, 201, 201, 201, 201, 401] },
      ];

      const failures: string[] = [];
      for (const row of ROWS) {
        for (const [index, caller] of CALLERS.entries()) {
          const res = await call(t, caller, row.method, row.url(), row.body?.());
          const expected = row.expected[index];
          if (res.statusCode !== expected) {
            failures.push(
              `${row.name} as ${caller}: ${String(res.statusCode)} ≠ ${String(expected)}`,
            );
          }
          if (res.statusCode >= 400) {
            expect(res.headers['content-type'], row.name).toContain('application/problem+json');
          }
        }
      }
      expect(failures).toEqual([]);

      // Every route the app serves has a row (CLAUDE §3.4), so a new one cannot slip past this
      // table (security review of Phase 2). The test-only routes and the super-admin routes,
      // which no member can reach, are covered by their own tests.
      const covered = new Set(ROWS.map((row) => row.name.split(' (')[0]));
      const uncovered = routesOf(app).filter(
        (route) =>
          !covered.has(route) && !route.includes('/__test') && !route.includes('/v1/admin/'),
      );
      expect(uncovered).toEqual([]);
    });

    it('uses the documented problem codes for each refusal', async () => {
      const t = await team('codes');
      const anonymous = await call(t, 'anonymous', 'GET', '/v1/restaurants');
      expect(anonymous.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(
        (
          await call(t, 'staff', 'POST', '/v1/restaurants', { name: { en: 'x' }, slug: nextSlug() })
        ).json(),
      ).toMatchObject({ code: 'FORBIDDEN' });
      expect((await call(t, 'outsider', 'GET', '/v1/restaurants')).json()).toMatchObject({
        code: 'NOT_A_MEMBER',
      });
      expect((await call(t, 'stranger', 'GET', '/v1/restaurants')).json()).toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('restaurant scope', () => {
    it('hides another organisation’s restaurants: 404 by ID, absent from the list', async () => {
      const a = await team('scope-a');
      const ownerB = await signUp('scope-b-owner');
      await createOrg(ownerB, 'Scope B');
      const mine = await createRestaurant(a.owner);
      const theirs = await createRestaurant(ownerB);

      for (const member of [a.owner, a.manager, a.staff, a.kitchen]) {
        const res = await member.client.get(`/v1/restaurants/${theirs.id}`);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toMatchObject({ code: 'NOT_FOUND', detail: 'Restaurant not found' });
        const list = (await member.client.get('/v1/restaurants')).json<{
          items: { id: string }[];
        }>();
        expect(list.items.map((item) => item.id)).toEqual([mine.id]);
      }
      // The same answer for an ID that exists nowhere and one that is not a UUID.
      for (const id of [uuidv7(), 'not-a-uuid', theirs.id]) {
        const res = await a.owner.client.get(`/v1/restaurants/${id}`);
        expect(res.statusCode, id).toBe(404);
        expect(res.json()).toMatchObject({ code: 'NOT_FOUND', detail: 'Restaurant not found' });
      }
      // A deleted restaurant is gone too.
      await query('update restaurants set deleted_at = now() where id = $1', [mine.id]);
      expect((await a.owner.client.get(`/v1/restaurants/${mine.id}`)).statusCode).toBe(404);
    });

    it('acts in the restaurant’s organisation for a member of several organisations', async () => {
      const a = await team('multi-a');
      const ownerB = await signUp('multi-b-owner');
      const orgB = await createOrg(ownerB, 'Multi B');
      const restaurantB = await createRestaurant(ownerB);
      // A's manager also works in B as staff, while A stays their active organisation.
      await query(
        'insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)',
        [uuidv7(), a.manager.userId, orgB.id, 'staff'],
      );

      const res = await a.manager.client.get(`/v1/__test/tenant/restaurants/${restaurantB.id}`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        organizationId: orgB.id,
        restaurantId: restaurantB.id,
        rid: restaurantB.id,
      });
      expect((await a.manager.client.get(`/v1/restaurants/${restaurantB.id}`)).statusCode).toBe(
        200,
      );
      // The list follows the active organisation (A), never B's.
      const list = (await a.manager.client.get('/v1/restaurants')).json<{
        items: { id: string }[];
      }>();
      expect(list.items.map((item) => item.id)).not.toContain(restaurantB.id);
    });

    it('lets Row Level Security stop a lookup by another organisation’s ID without the guard', async () => {
      const a = await team('rls-a');
      const ownerB = await signUp('rls-b-owner');
      await createOrg(ownerB, 'RLS B');
      const mine = await createRestaurant(a.owner);
      const theirs = await createRestaurant(ownerB);

      const repository = new RestaurantsRepository();
      const found = await withTenant(runtimeDb.db, a.org.id, async () => ({
        theirs: await repository.findById(theirs.id),
        mine: await repository.findById(mine.id),
      }));
      expect(found.theirs).toBeUndefined();
      expect(found.mine?.id).toBe(mine.id);

      // No organisation filter at all: only the policy stands between org A and B's row.
      const client = await runtimeDb.pool.connect();
      try {
        await client.query('begin');
        await client.query(`select set_config('app.org_id', $1, true)`, [a.org.id]);
        const rows = await client.query<{ id: string }>('select id from restaurants');
        expect(rows.rows.map((row) => row.id)).toEqual([mine.id]);
        const byId = await client.query('select id from restaurants where id = $1', [theirs.id]);
        expect(byId.rows).toEqual([]);
        await client.query('rollback');
      } finally {
        client.release();
      }
    });
  });

  describe('POST /v1/restaurants', () => {
    it('creates a draft, requires an Idempotency-Key and replays it', async () => {
      const t = await team('create');
      const slug = nextSlug();
      const headers = key();
      const body = { name: { en: 'Beit Tayta', ar: 'بيت تيتا' }, slug: slug.toUpperCase() };
      const first = await t.manager.client.post('/v1/restaurants', body, headers);
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({
        organizationId: t.org.id,
        slug,
        name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
        status: 'draft',
        defaultLocale: 'en',
        timezone: 'Asia/Beirut',
      });
      // Committed before the response was sent.
      expect(await query('select status from restaurants where slug = $1', [slug])).toEqual([
        { status: 'draft' },
      ]);
      const again = await t.manager.client.post('/v1/restaurants', body, headers);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.json()).toEqual(first.json());
      expect(await query('select 1 from restaurants where slug = $1', [slug])).toHaveLength(1);

      const missing = await t.owner.client.post('/v1/restaurants', {
        name: { en: 'x' },
        slug: nextSlug(),
      });
      expect(missing.statusCode).toBe(400);
      expect(missing.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });

      for (const bad of [
        { name: { en: 'x' }, slug: 'no spaces' },
        { name: {}, slug: nextSlug() },
        { name: { en: 'x' }, slug: nextSlug(), status: 'live' },
        { name: { en: 'x' }, slug: nextSlug(), organizationId: uuidv7() },
      ]) {
        const res = await t.owner.client.post('/v1/restaurants', bad, key());
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
    });

    it('answers 409 on a taken slug without saying whose it is', async () => {
      const a = await team('slug-a');
      const ownerB = await signUp('slug-b-owner');
      await createOrg(ownerB, 'Slug B');
      const slug = nextSlug();
      await createRestaurant(a.owner, slug);
      const res = await ownerB.client.post(
        '/v1/restaurants',
        { name: { en: 'Copy' }, slug },
        key(),
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: 'SLUG_TAKEN',
        detail: 'This slug is already taken',
      });
      expect(res.body).not.toContain(a.org.id);
      expect(res.body).not.toContain('slug-a');
    });

    it('pages the list with a cursor', async () => {
      const t = await team('pages');
      const created = [];
      for (let i = 0; i < 3; i += 1) created.push(await createRestaurant(t.owner));
      const page1 = (await t.staff.client.get('/v1/restaurants?limit=2')).json<{
        items: { id: string }[];
        nextCursor: string | null;
      }>();
      expect(page1.items.map((item) => item.id)).toEqual(created.slice(0, 2).map((r) => r.id));
      expect(page1.nextCursor).toBe(created[1]?.id);
      const page2 = (
        await t.staff.client.get(`/v1/restaurants?limit=2&cursor=${page1.nextCursor ?? ''}`)
      ).json<{ items: { id: string }[]; nextCursor: string | null }>();
      expect(page2).toEqual({
        items: [expect.objectContaining({ id: created[2]?.id })],
        nextCursor: null,
      });
    });
  });

  describe('the request transaction and context', () => {
    it('rolls back what a handler wrote when it fails', async () => {
      const t = await team('rollback');
      const slug = nextSlug();
      const res = await t.owner.client.post('/v1/__test/tenant/write-then-throw', { slug });
      expect(res.statusCode).toBe(409);
      // The handler did write a row: the message names its ID.
      expect(res.json<{ detail: string }>().detail).toMatch(/^wrote [0-9a-f-]{36}, then failed$/);
      expect(await query('select 1 from restaurants where slug = $1', [slug])).toHaveLength(0);
    });

    it('exposes the actor, tenant and request ID to services', async () => {
      const t = await team('context');
      const res = await t.kitchen.client.get('/v1/__test/tenant/context');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        actor: {
          kind: 'member',
          userId: t.kitchen.userId,
          organizationId: t.org.id,
          role: 'kitchen',
          pinSession: false,
        },
        organizationId: t.org.id,
        restaurantId: null,
        requestId: res.headers[REQUEST_ID_HEADER],
        sameActor: true,
      });
    });

    it('runs the throttler before this guard and idempotency outside the transaction', () => {
      const config = app.get(ApplicationConfig);
      const guards = config.getGlobalGuards();
      const throttler = guards.findIndex((guard) => guard instanceof ActorThrottlerGuard);
      const authz = guards.findIndex((guard) => guard instanceof AuthzGuard);
      expect(throttler).toBeGreaterThanOrEqual(0);
      expect(authz).toBeGreaterThan(throttler);

      const interceptors = config.getGlobalInterceptors();
      const idempotency = interceptors.findIndex((i) => i instanceof IdempotencyInterceptor);
      const tenant = interceptors.findIndex((i) => i instanceof TenantTransactionInterceptor);
      expect(idempotency).toBeGreaterThanOrEqual(0);
      expect(tenant).toBeGreaterThan(idempotency);
    });
  });

  describe('default deny', () => {
    it('refuses a route that declares no access policy, signed in or not', async () => {
      const t = await team('undeclared');
      const signedIn = await t.owner.client.get('/v1/__test/undeclared');
      expect(signedIn.statusCode).toBe(403);
      expect(signedIn.json()).toMatchObject({ code: 'FORBIDDEN' });
      expect(signedIn.body).not.toContain('leaked');
      const anonymous = await app.inject({ method: 'GET', url: '/v1/__test/undeclared' });
      expect(anonymous.statusCode).toBe(403);
    });

    it('still applies rate limits to refused requests', async () => {
      const ip = randomIp();
      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/v1/__test/undeclared/limited',
          remoteAddress: ip,
        });
        statuses.push(res.statusCode);
      }
      expect(statuses).toEqual([403, 403, 403, 429]);
    });
  });

  describe('PIN sessions (ADR-026)', () => {
    it('keep only floor and kitchen work: no organisation or team actions', async () => {
      const t = await team('pin');
      const restaurant = await createRestaurant(t.owner);

      await withPinSession(t.staff, async () => {
        expect((await t.staff.client.get('/v1/restaurants')).statusCode).toBe(200);
        expect((await t.staff.client.get(`/v1/restaurants/${restaurant.id}`)).statusCode).toBe(200);
        expect((await t.staff.client.get('/v1/me')).statusCode).toBe(200);
        for (const res of [
          await t.staff.client.get('/v1/organizations/current'),
          await t.staff.client.get('/v1/organizations/current/members'),
          await t.staff.client.patch('/v1/organizations/current', { name: 'PIN' }),
          await t.staff.client.post(
            '/v1/invitations',
            { email: uniqueEmail('pin'), role: 'staff' },
            key(),
          ),
        ]) {
          expect(res.statusCode).toBe(403);
          expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
        }
        const created = await t.staff.client.post('/v1/organizations', { name: 'PIN org' }, key());
        expect(created.statusCode).toBe(403);
      });

      // A PIN session of a manager holds nothing at all (only staff and kitchen may use PINs).
      await withPinSession(t.manager, async () => {
        expect((await t.manager.client.get('/v1/restaurants')).statusCode).toBe(403);
        expect(
          (await t.manager.client.patch('/v1/organizations/current', { name: 'x' })).statusCode,
        ).toBe(403);
        expect(
          (
            await t.manager.client.post(
              '/v1/invitations',
              { email: uniqueEmail('p'), role: 'staff' },
              key(),
            )
          ).statusCode,
        ).toBe(403);
      });

      // Back to normal once the flag is gone.
      expect((await t.staff.client.get('/v1/organizations/current')).statusCode).toBe(200);
    });

    it('are confined to the organisation they were opened in', async () => {
      const a = await team('pin-scope');
      const ownerB = await signUp('pin-scope-b');
      const orgB = await createOrg(ownerB, 'PIN B');
      const restaurantB = await createRestaurant(ownerB);
      await query(
        'insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)',
        [uuidv7(), a.staff.userId, orgB.id, 'staff'],
      );
      expect((await a.staff.client.get(`/v1/restaurants/${restaurantB.id}`)).statusCode).toBe(200);
      await withPinSession(a.staff, async () => {
        expect((await a.staff.client.get(`/v1/restaurants/${restaurantB.id}`)).statusCode).toBe(
          404,
        );
      });
    });
  });

  describe('a suspended organisation', () => {
    it('allows reads and refuses mutations', async () => {
      const t = await team('suspended');
      const restaurant = await createRestaurant(t.owner);
      await query(`update organization set status = 'suspended' where id = $1`, [t.org.id]);

      for (const member of [t.owner, t.staff]) {
        expect((await member.client.get('/v1/restaurants')).statusCode).toBe(200);
        expect((await member.client.get(`/v1/restaurants/${restaurant.id}`)).statusCode).toBe(200);
        expect((await member.client.get('/v1/organizations/current')).statusCode).toBe(200);
      }
      for (const res of [
        await t.owner.client.post(
          '/v1/restaurants',
          { name: { en: 'x' }, slug: nextSlug() },
          key(),
        ),
        await t.manager.client.post(
          '/v1/restaurants',
          { name: { en: 'x' }, slug: nextSlug() },
          key(),
        ),
        await t.owner.client.patch('/v1/organizations/current', { name: 'Back' }),
        await t.owner.client.post('/v1/__test/tenant/write-then-throw', { slug: nextSlug() }),
      ]) {
        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ code: 'ORG_SUSPENDED' });
      }
      // Refusing by role still comes first for callers who could never do it.
      const staff = await t.staff.client.post(
        '/v1/restaurants',
        { name: { en: 'x' }, slug: nextSlug() },
        key(),
      );
      expect(staff.json()).toMatchObject({ code: 'FORBIDDEN' });
    });
  });
});
