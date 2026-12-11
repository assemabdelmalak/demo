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
import { type MemberRole, uuidv7 } from '@radd/shared';

import { createApp } from '../src/app.factory';
import { deviceCookieSpec } from '../src/staff/device-cookie';
import { latestCode, randomIp, TestBrowser, uniqueEmail } from './support/auth-client';
import { testEnv } from './support/env';

const runtime = await detectIntegrationRuntime(['postgres', 'valkey']);

const CONSOLE = 'http://localhost:3001';
const PASSWORD = 'correct horse battery';
const DEVICE_COOKIE = deviceCookieSpec(testEnv().CONSOLE_PUBLIC_URL).name;

interface Account {
  email: string;
  userId: string;
  client: TestBrowser;
}

describe.skipIf(!runtime.ready)('team management (ADR-044)', () => {
  let postgres: StartedService;
  let valkey: StartedService;
  let database: TestDatabase;
  let sql: DbHandle;
  let app: NestFastifyApplication;
  const mailer = new MemoryMailer();

  const query = async <T>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await sql.pool.query(text, values)).rows as T[];
  const key = () => ({ 'idempotency-key': uuidv7() });
  const browser = () => new TestBrowser(app, { origin: CONSOLE, ip: randomIp() });

  let slugCounter = 0;
  const nextSlug = () => {
    slugCounter += 1;
    return `team-${String(Date.now()).slice(-6)}-${String(slugCounter)}`;
  };

  async function signUp(label: string): Promise<Account> {
    const email = uniqueEmail(label);
    const client = browser();
    expect(
      (await client.post('/v1/auth/sign-up/email', { name: label, email, password: PASSWORD }))
        .statusCode,
    ).toBe(200);
    const otp = await latestCode(app, mailer, email);
    expect((await client.post('/v1/auth/email-otp/verify-email', { email, otp })).statusCode).toBe(
      200,
    );
    const [row] = await query<{ id: string }>('select id from "user" where email = $1', [email]);
    if (!row) throw new Error('no user row');
    return { email, userId: row.id, client };
  }

  async function join(account: Account, organizationId: string, role: MemberRole) {
    const id = uuidv7();
    await query('insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)', [
      id,
      account.userId,
      organizationId,
      role,
    ]);
    const res = await account.client.post('/v1/auth/organization/set-active', { organizationId });
    expect(res.statusCode).toBe(200);
    return id;
  }

  /** An organisation with a restaurant, one member per role and a second manager and staff. */
  async function team(label: string) {
    const owner = await signUp(`${label}-owner`);
    const created = await owner.client.post('/v1/organizations', { name: `${label} House` }, key());
    expect(created.statusCode).toBe(201);
    const org = created.json<{ id: string }>();
    const slug = nextSlug();
    const restaurant = (
      await owner.client.post('/v1/restaurants', { name: { en: slug }, slug }, key())
    ).json<{ id: string }>();
    const [manager, manager2, staff, staff2, kitchen] = await Promise.all(
      ['manager', 'manager2', 'staff', 'staff2', 'kitchen'].map((role) =>
        signUp(`${label}-${role}`),
      ),
    );
    if (!manager || !manager2 || !staff || !staff2 || !kitchen) throw new Error('sign-up failed');
    const members = {
      manager: await join(manager, org.id, 'manager'),
      manager2: await join(manager2, org.id, 'manager'),
      staff: await join(staff, org.id, 'staff'),
      staff2: await join(staff2, org.id, 'staff'),
      kitchen: await join(kitchen, org.id, 'kitchen'),
    };
    const [ownerRow] = await query<{ id: string }>(
      'select id from member where user_id = $1 and organization_id = $2',
      [owner.userId, org.id],
    );
    if (!ownerRow) throw new Error('no owner member');
    return {
      org,
      restaurant,
      owner,
      manager,
      manager2,
      staff,
      staff2,
      kitchen,
      members: { ...members, owner: ownerRow.id },
    };
  }

  type Team = Awaited<ReturnType<typeof team>>;

  /** A fresh browser where the manager signs in and registers it as the restaurant's tablet. */
  async function tablet(t: Team, name = 'Pass tablet') {
    const client = browser();
    const signIn = await client.post('/v1/auth/sign-in/email', {
      email: t.manager.email,
      password: PASSWORD,
    });
    expect(signIn.statusCode).toBe(200);
    const res = await client.post(
      `/v1/restaurants/${t.restaurant.id}/staff-devices`,
      { name },
      key(),
    );
    expect(res.statusCode, res.body).toBe(201);
    return { client, deviceId: res.json<{ id: string }>().id };
  }

  async function setPin(t: Team, memberId: string, pin: string) {
    const res = await t.owner.client.put(`/v1/members/${memberId}/pin`, { pin }, key());
    expect(res.statusCode, res.body).toBe(204);
  }

  const sessionsOf = (userId: string) =>
    query<{ pin_session: boolean; active_organization_id: string | null }>(
      'select pin_session, active_organization_id from session where user_id = $1',
      [userId],
    );

  const roleOf = async (memberId: string) =>
    (await query<{ role: string }>('select role from member where id = $1', [memberId]))[0]?.role;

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

  describe('PATCH /v1/members/{id}', () => {
    it('changes roles within the rules of ADR-025 and protects owners', async () => {
      const t = await team('roles');
      const patch = (account: Account, memberId: string, body: Record<string, unknown>) =>
        account.client.patch(`/v1/members/${memberId}`, body);

      // Owner: staff → kitchen → manager, and back to staff.
      const toKitchen = await patch(t.owner, t.members.staff, { role: 'kitchen' });
      expect(toKitchen.statusCode, toKitchen.body).toBe(200);
      expect(toKitchen.json()).toEqual({
        role: 'kitchen',
        displayName: null,
        hasPin: false,
        pinDisabled: false,
      });
      expect((await patch(t.owner, t.members.staff, { role: 'manager' })).statusCode).toBe(200);
      expect(await roleOf(t.members.staff)).toBe('manager');
      expect((await patch(t.owner, t.members.staff, { role: 'staff' })).statusCode).toBe(200);

      // Manager: staff and kitchen only, never to or from manager.
      expect((await patch(t.manager, t.members.staff2, { role: 'kitchen' })).statusCode).toBe(200);
      expect((await patch(t.manager, t.members.staff2, { role: 'manager' })).statusCode).toBe(403);
      expect((await patch(t.manager, t.members.manager2, { role: 'staff' })).statusCode).toBe(403);
      expect(await roleOf(t.members.staff2)).toBe('kitchen');
      expect(await roleOf(t.members.manager2)).toBe('manager');

      // Owners are never changed this way, by anyone, the owner included.
      const ownerChange = await patch(t.owner, t.members.owner, { role: 'manager' });
      expect(ownerChange.statusCode).toBe(403);
      expect(ownerChange.json()).toMatchObject({ code: 'FORBIDDEN' });
      expect((await patch(t.manager, t.members.owner, { role: 'staff' })).statusCode).toBe(403);
      expect(await roleOf(t.members.owner)).toBe('owner');
      // Nobody changes their own role.
      expect((await patch(t.manager, t.members.manager, { role: 'staff' })).statusCode).toBe(403);
      // `owner` is not a role this route sets.
      const toOwner = await patch(t.owner, t.members.manager, { role: 'owner' });
      expect(toOwner.statusCode).toBe(400);
      expect(toOwner.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect((await patch(t.owner, t.members.manager, {})).statusCode).toBe(400);
      // Staff and kitchen manage nobody.
      expect((await patch(t.staff, t.members.kitchen, { role: 'staff' })).statusCode).toBe(403);
      // Unknown and malformed IDs.
      expect((await patch(t.owner, uuidv7(), { role: 'staff' })).statusCode).toBe(404);
      expect((await patch(t.owner, 'nope', { role: 'staff' })).statusCode).toBe(400);
    });

    it('sets and clears the name on staff screens, and a save that changes nothing writes nothing', async () => {
      const t = await team('names');
      const named = await t.manager.client.patch(`/v1/members/${t.members.kitchen}`, {
        displayName: '  Chef Rami ',
      });
      expect(named.statusCode, named.body).toBe(200);
      expect(named.json()).toMatchObject({ role: 'kitchen', displayName: 'Chef Rami' });
      const same = await t.manager.client.patch(`/v1/members/${t.members.kitchen}`, {
        displayName: 'Chef Rami',
        role: 'kitchen',
      });
      expect(same.statusCode).toBe(200);
      const cleared = await t.manager.client.patch(`/v1/members/${t.members.kitchen}`, {
        displayName: null,
      });
      expect(cleared.json()).toMatchObject({ displayName: null });
      // A manager may not rename another manager.
      expect(
        (await t.manager.client.patch(`/v1/members/${t.members.manager2}`, { displayName: 'X' }))
          .statusCode,
      ).toBe(403);
      // Control characters are refused (names reach staff screens).
      expect(
        (
          await t.manager.client.patch(`/v1/members/${t.members.kitchen}`, {
            displayName: 'a\nb',
          })
        ).statusCode,
      ).toBe(400);

      const entries = await query<{ action: string; before: unknown; after: unknown }>(
        `select action, before, after from audit_logs
          where organization_id = $1 and entity_id = $2 order by id`,
        [t.org.id, t.members.kitchen],
      );
      // Two entries: named and cleared. The unchanged save left none.
      expect(entries.map((entry) => entry.action)).toEqual(['member.update', 'member.update']);
      expect(entries[0]?.after).toMatchObject({ displayName: 'Chef Rami', endedSessions: 0 });
    });

    it('ends PIN sessions on a role change and drops the PIN of a member made manager', async () => {
      const t = await team('pin-role');
      await setPin(t, t.members.staff, '2580');
      const { client, deviceId } = await tablet(t);
      const switched = await client.post(`/v1/staff-devices/${deviceId}/switch`, {
        memberId: t.members.staff,
        pin: '2580',
      });
      expect(switched.statusCode, switched.body).toBe(200);
      expect((await client.get('/v1/me')).statusCode).toBe(200);
      expect((await sessionsOf(t.staff.userId)).some((row) => row.pin_session)).toBe(true);

      const res = await t.owner.client.patch(`/v1/members/${t.members.staff}`, {
        role: 'manager',
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ role: 'manager', hasPin: false, pinDisabled: false });
      // The tablet is signed out; the member's own account session stays.
      expect((await client.get('/v1/me')).statusCode).toBe(401);
      const rows = await sessionsOf(t.staff.userId);
      expect(rows.some((row) => row.pin_session)).toBe(false);
      expect(rows.length).toBeGreaterThan(0);
      expect((await t.staff.client.get('/v1/organizations/current')).statusCode).toBe(200);
      const [pin] = await query<{ pin_hash: string | null }>(
        'select pin_hash from member where id = $1',
        [t.members.staff],
      );
      expect(pin?.pin_hash).toBeNull();

      const [entry] = await query<{ before: unknown; after: unknown; actor_id: string }>(
        `select before, after, actor_id from audit_logs
          where organization_id = $1 and action = 'member.role.change'`,
        [t.org.id],
      );
      expect(entry).toEqual({
        actor_id: t.owner.userId,
        before: { role: 'staff', displayName: null, hasPin: true, pinDisabled: false },
        after: {
          role: 'manager',
          displayName: null,
          hasPin: false,
          pinDisabled: false,
          endedSessions: 1,
        },
      });
    });
  });

  describe('DELETE /v1/members/{id}', () => {
    it('removes within the rules, never an owner, and ends the member’s sessions', async () => {
      const t = await team('remove');
      // Staff on a PIN session, manager on their own account session.
      await setPin(t, t.members.staff, '2580');
      const { client, deviceId } = await tablet(t);
      expect(
        (
          await client.post(`/v1/staff-devices/${deviceId}/switch`, {
            memberId: t.members.staff,
            pin: '2580',
          })
        ).statusCode,
      ).toBe(200);

      // Refusals first: nothing changes.
      expect((await t.manager.client.delete(`/v1/members/${t.members.manager2}`)).statusCode).toBe(
        403,
      );
      expect((await t.manager.client.delete(`/v1/members/${t.members.owner}`)).statusCode).toBe(
        403,
      );
      expect((await t.owner.client.delete(`/v1/members/${t.members.owner}`)).statusCode).toBe(403);
      expect((await t.staff.client.delete(`/v1/members/${t.members.kitchen}`)).statusCode).toBe(
        403,
      );
      expect((await t.owner.client.delete(`/v1/members/${uuidv7()}`)).statusCode).toBe(404);

      // A manager removes staff: the PIN session on the tablet ends with the membership.
      const removeStaff = await t.manager.client.delete(`/v1/members/${t.members.staff}`);
      expect(removeStaff.statusCode, removeStaff.body).toBe(204);
      expect(await roleOf(t.members.staff)).toBeUndefined();
      expect((await client.get('/v1/me')).statusCode).toBe(401);
      expect(await sessionsOf(t.staff.userId)).toEqual([]);

      // The owner removes a manager, who is signed out of this organisation.
      expect((await t.manager2.client.get('/v1/organizations/current')).statusCode).toBe(200);
      expect((await t.owner.client.delete(`/v1/members/${t.members.manager2}`)).statusCode).toBe(
        204,
      );
      expect((await t.manager2.client.get('/v1/organizations/current')).statusCode).toBe(401);
      expect(await sessionsOf(t.manager2.userId)).toEqual([]);
      // Removing twice: gone.
      expect((await t.owner.client.delete(`/v1/members/${t.members.manager2}`)).statusCode).toBe(
        404,
      );

      const entries = await query<{ action: string; entity_id: string; after: unknown }>(
        `select action, entity_id, after from audit_logs
          where organization_id = $1 and action = 'member.remove' order by id`,
        [t.org.id],
      );
      expect(entries).toEqual([
        { action: 'member.remove', entity_id: t.members.staff, after: { endedSessions: 2 } },
        { action: 'member.remove', entity_id: t.members.manager2, after: { endedSessions: 1 } },
      ]);
    });

    it('keeps the member’s sessions in another organisation', async () => {
      const t = await team('remove-other');
      const elsewhere = await team('remove-elsewhere');
      // The kitchen member of `t` also works at `elsewhere`, signed in there in a second browser.
      await query(
        'insert into member (id, user_id, organization_id, role) values ($1, $2, $3, $4)',
        [uuidv7(), t.kitchen.userId, elsewhere.org.id, 'kitchen'],
      );
      const second = browser();
      expect(
        (
          await second.post('/v1/auth/sign-in/email', {
            email: t.kitchen.email,
            password: PASSWORD,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await second.post('/v1/auth/organization/set-active', {
            organizationId: elsewhere.org.id,
          })
        ).statusCode,
      ).toBe(200);

      expect((await t.owner.client.delete(`/v1/members/${t.members.kitchen}`)).statusCode).toBe(
        204,
      );
      expect((await second.get('/v1/organizations/current')).statusCode).toBe(200);
      expect(await sessionsOf(t.kitchen.userId)).toEqual([
        { pin_session: false, active_organization_id: elsewhere.org.id },
      ]);
      // And another organisation's member is not ours to remove.
      expect(
        (await t.owner.client.delete(`/v1/members/${elsewhere.members.staff}`)).statusCode,
      ).toBe(404);
    });
  });

  describe('DELETE /v1/invitations/{id}', () => {
    it('withdraws a pending invitation, so its link no longer works', async () => {
      const t = await team('withdraw');
      const invitee = await signUp('withdraw-invitee');
      const invite = await t.manager.client.post(
        '/v1/invitations',
        { email: invitee.email, role: 'staff' },
        key(),
      );
      expect(invite.statusCode, invite.body).toBe(201);
      const invitationId = invite.json<{ id: string }>().id;

      // Staff and kitchen cannot withdraw.
      expect((await t.staff.client.delete(`/v1/invitations/${invitationId}`)).statusCode).toBe(403);

      const withdrawn = await t.manager.client.delete(`/v1/invitations/${invitationId}`);
      expect(withdrawn.statusCode, withdrawn.body).toBe(204);
      const [row] = await query<{ status: string }>('select status from invitation where id = $1', [
        invitationId,
      ]);
      expect(row?.status).toBe('canceled');
      // Twice: no longer pending.
      expect((await t.manager.client.delete(`/v1/invitations/${invitationId}`)).statusCode).toBe(
        404,
      );

      const accept = await invitee.client.post('/v1/auth/organization/accept-invitation', {
        invitationId,
      });
      expect(accept.statusCode).toBeGreaterThanOrEqual(400);
      expect(await query('select 1 from member where user_id = $1', [invitee.userId])).toHaveLength(
        0,
      );

      const [entry] = await query<{ actor_id: string; before: unknown; after: unknown }>(
        `select actor_id, before, after from audit_logs
          where organization_id = $1 and action = 'invitation.cancel'`,
        [t.org.id],
      );
      expect(entry).toEqual({
        actor_id: t.manager.userId,
        before: { status: 'pending', role: 'staff' },
        after: { status: 'canceled' },
      });
    });

    it('lets only the owner withdraw a manager’s invitation, and only in their organisation', async () => {
      const t = await team('withdraw-manager');
      const other = await team('withdraw-other');
      const invite = await t.owner.client.post(
        '/v1/invitations',
        { email: uniqueEmail('future-manager'), role: 'manager' },
        key(),
      );
      const invitationId = invite.json<{ id: string }>().id;
      expect((await t.manager.client.delete(`/v1/invitations/${invitationId}`)).statusCode).toBe(
        403,
      );
      expect((await other.owner.client.delete(`/v1/invitations/${invitationId}`)).statusCode).toBe(
        404,
      );
      expect((await t.owner.client.delete(`/v1/invitations/${invitationId}`)).statusCode).toBe(204);
      expect((await t.owner.client.delete(`/v1/invitations/${uuidv7()}`)).statusCode).toBe(404);
    });
  });

  describe('GET /v1/staff-devices/{id}/members', () => {
    it('lists staff and kitchen members with a PIN, only to the device’s own browser', async () => {
      const t = await team('device-members');
      await setPin(t, t.members.staff, '2580');
      await setPin(t, t.members.kitchen, '3691');
      // staff2 has no PIN; managers and the owner never use one.
      const named = await t.owner.client.patch(`/v1/members/${t.members.kitchen}`, {
        displayName: 'Chef Rami',
      });
      expect(named.statusCode).toBe(200);
      const { client, deviceId } = await tablet(t, 'Bar tablet');
      // The tablet is signed out: the page works with nobody signed in.
      await query('delete from session where user_id = $1', [t.manager.userId]);

      const res = await client.get(`/v1/staff-devices/${deviceId}/members`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({
        device: { id: deviceId, name: 'Bar tablet', restaurantId: t.restaurant.id },
        members: [
          { id: t.members.kitchen, name: 'Chef Rami', role: 'kitchen', pinDisabled: false },
          { id: t.members.staff, name: 'device-members-staff', role: 'staff', pinDisabled: false },
        ],
      });
      expect(res.body).not.toContain('@');

      // Without the cookie, with another device's cookie, or for another ID: one refusal.
      const bare = await browser().get(`/v1/staff-devices/${deviceId}/members`);
      expect(bare.statusCode).toBe(403);
      expect(bare.json()).toMatchObject({ code: 'FORBIDDEN', detail: 'PIN switch refused' });
      const other = await tablet(t, 'Kitchen tablet');
      const crossed = await other.client.get(`/v1/staff-devices/${deviceId}/members`);
      expect(crossed.statusCode).toBe(403);
      expect(crossed.json()).toMatchObject({ code: 'FORBIDDEN' });
      const forged = browser();
      forged.jar.set(DEVICE_COOKIE, 'A'.repeat(43));
      expect((await forged.get(`/v1/staff-devices/${deviceId}/members`)).statusCode).toBe(403);
      // An owner signed in without the cookie gets the same refusal.
      expect((await t.owner.client.get(`/v1/staff-devices/${deviceId}/members`)).statusCode).toBe(
        403,
      );

      // Revoked: said plainly, like the switch.
      expect((await t.owner.client.delete(`/v1/staff-devices/${deviceId}`)).statusCode).toBe(200);
      const revoked = await client.get(`/v1/staff-devices/${deviceId}/members`);
      expect(revoked.statusCode).toBe(403);
      expect(revoked.json()).toMatchObject({ code: 'DEVICE_REVOKED' });
    });
  });

  describe('GET /v1/organizations/current/members', () => {
    it('says whether each member has a PIN, never the PIN', async () => {
      const t = await team('member-list');
      await setPin(t, t.members.staff, '2580');
      await query('update member set pin_disabled_at = now() where id = $1', [t.members.staff]);
      const res = await t.manager.client.get('/v1/organizations/current/members');
      expect(res.statusCode).toBe(200);
      const items = res.json<{ items: { id: string; hasPin: boolean; pinDisabled: boolean }[] }>()
        .items;
      expect(items.find((item) => item.id === t.members.staff)).toMatchObject({
        hasPin: true,
        pinDisabled: true,
      });
      expect(items.find((item) => item.id === t.members.kitchen)).toMatchObject({
        hasPin: false,
        pinDisabled: false,
      });
      expect(res.body).not.toContain('argon2');
    });
  });
});
