import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { detectIntegrationRuntime, startPostgres, type StartedService } from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import {
  createCategory,
  createDiningTable,
  createMenuItem,
  createOrganization,
  createParticipant,
  createRestaurant,
  createSessionItem,
  createTableSession,
  createTestDatabase,
  type TestDatabase,
} from '@radd/db/testing';
import { SESSION_IDLE_MINUTES } from '@radd/shared';

import { SessionsHousekeeper } from '../src/sessions/sessions-housekeeper';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres']);

const MINUTE = 60_000;

describe.skipIf(!runtime.ready)('sessions.housekeeping (P4-T12, ADR-065)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: DbHandle;
  let housekeeper: SessionsHousekeeper;

  /**
   * An open session at a fresh table with one person, changed just now, and optionally a line of
   * the given status and an open call. The database stamps `updated_at` itself (a trigger), so the
   * tests move the worker's clock instead.
   */
  async function table(
    options: {
      line?: 'draft' | 'pending_approval' | 'accepted' | 'served' | 'rejected' | 'voided';
      call?: boolean;
      status?: 'open' | 'bill_requested';
    } = {},
  ) {
    const org = await createOrganization(admin.db);
    const restaurant = await createRestaurant(admin.db, org.id);
    const scope = { organizationId: org.id, restaurantId: restaurant.id };
    const diningTable = await createDiningTable(admin.db, scope);
    const session = await createTableSession(
      admin.db,
      { ...scope, tableId: diningTable.id },
      { status: options.status ?? 'open' },
    );
    const person = await createParticipant(admin.db, { ...scope, sessionId: session.id });
    if (options.line) {
      const category = await createCategory(admin.db, scope);
      const dish = await createMenuItem(admin.db, { ...scope, categoryId: category.id });
      await createSessionItem(
        admin.db,
        { ...scope, sessionId: session.id, participantId: person.id, menuItemId: dish.id },
        { status: options.line },
      );
    }
    if (options.call) {
      await admin.pool.query(
        `insert into waiter_calls (id, organization_id, restaurant_id, session_id, participant_id, type)
         values (gen_random_uuid(), $1, $2, $3, $4, 'water')`,
        [org.id, restaurant.id, session.id, person.id],
      );
    }
    return { org, restaurant, session, person };
  }

  /** The housekeeping as it runs `minutes` from now. */
  const runIn = (minutes: number) => housekeeper.run(new Date(Date.now() + minutes * MINUTE));

  const status = async (sessionId: string) => {
    const { rows } = await admin.pool.query<{
      status: string;
      version: number;
      closed: boolean;
      reason: string | null;
    }>(
      `select status::text, version, closed_at is not null as closed, close_reason as reason
         from table_sessions where id = $1`,
      [sessionId],
    );
    return rows[0];
  };

  beforeAll(async () => {
    Logger.overrideLogger(false);
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 2 });
    worker = createDb({ url: database.urls.worker, max: 2 });
    housekeeper = new SessionsHousekeeper(worker);
  });

  afterAll(async () => {
    await Promise.all([admin.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('lets a table go after 90 minutes with nothing sent, not a minute before', async () => {
    expect(SESSION_IDLE_MINUTES).toBe(90);
    const quiet = await table({ line: 'draft', call: true });
    const before = await status(quiet.session.id);
    // The worker's clock moves on (fake timers); the database's stays where it is.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 89 * MINUTE);
      await housekeeper.run(new Date());
      expect((await status(quiet.session.id))?.status).toBe('open');

      // Two minutes on, the same table has sat 91 minutes.
      vi.setSystemTime(Date.now() + 2 * MINUTE);
      const result = await housekeeper.run(new Date());
      expect(result.abandoned).toBeGreaterThanOrEqual(1);
      expect(await status(quiet.session.id)).toEqual({
        status: 'abandoned',
        version: (before?.version ?? 0) + 1,
        closed: true,
        reason: 'idle',
      });

      // Its open call is cancelled; the table, staff and kitchen hear `session.closed`.
      const { rows: calls } = await admin.pool.query<{ status: string }>(
        `select status::text from waiter_calls where session_id = $1`,
        [quiet.session.id],
      );
      expect(calls).toEqual([{ status: 'cancelled' }]);
      const { rows: events } = await admin.pool.query<{
        type: string;
        room: string[];
        payload: Record<string, unknown>;
      }>(`select type, room, payload from outbox_events where aggregate_id = $1`, [
        quiet.session.id,
      ]);
      expect(events).toEqual([
        {
          type: 'session.closed',
          room: [
            `session:${quiet.session.id}`,
            `restaurant:${quiet.restaurant.id}:staff`,
            `restaurant:${quiet.restaurant.id}:kitchen`,
          ],
          payload: expect.objectContaining({
            status: 'abandoned',
            receiptUrls: [],
            sessionVersion: (before?.version ?? 0) + 1,
          }) as unknown,
        },
      ]);
      const { rows: audits } = await admin.pool.query<{ actor_type: string; action: string }>(
        `select actor_type::text, action from audit_logs where entity_id = $1`,
        [quiet.session.id],
      );
      expect(audits).toEqual([{ actor_type: 'system', action: 'session.abandon' }]);

      // A second run finds nothing more to do for it.
      await housekeeper.run(new Date());
      expect((await status(quiet.session.id))?.version).toBe((before?.version ?? 0) + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never lets a table with sent dishes go; it only shows as long open on the floor', async () => {
    const sent = await Promise.all(
      (['pending_approval', 'accepted', 'served'] as const).map((line) => table({ line })),
    );
    // Lines turned down or voided are not on the order: such a table goes like an empty one.
    const refused = await table({ line: 'rejected' });
    const voided = await table({ line: 'voided' });
    // A table that asked for the bill waits for staff.
    const billing = await table({ status: 'bill_requested' });
    await runIn(6 * 60);
    for (const { session } of sent) expect((await status(session.id))?.status).toBe('open');
    expect((await status(billing.session.id))?.status).toBe('bill_requested');
    expect((await status(refused.session.id))?.status).toBe('abandoned');
    expect((await status(voided.session.id))?.status).toBe('abandoned');
  });

  it('keeps a table that changed after the scan, and one already closed', async () => {
    const touched = await table();
    const untouched = await table();
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The scan saw both idle as of this moment; then a change to one commits before the worker
    // locks it.
    const idleBefore = new Date(Date.now() - 25);
    await admin.pool.query(`update table_sessions set version = version + 1 where id = $1`, [
      touched.session.id,
    ]);
    const { abandonIdleSession, withTenant } = await import('@radd/db');
    const abandon = (org: string, sid: string) =>
      withTenant(worker.db, org, (tx) => abandonIdleSession(tx, sid, idleBefore));
    await expect(abandon(touched.org.id, touched.session.id)).resolves.toEqual({
      outcome: 'skipped',
    });
    await expect(abandon(untouched.org.id, untouched.session.id)).resolves.toMatchObject({
      outcome: 'abandoned',
    });
    expect((await status(touched.session.id))?.status).toBe('open');

    const closed = await table();
    await admin.pool.query(`update table_sessions set status = 'closed' where id = $1`, [
      closed.session.id,
    ]);
    await runIn(120);
    expect((await status(closed.session.id))?.status).toBe('closed');
  });

  it('works across organisations, each in its own transaction', async () => {
    const a = await table();
    const b = await table();
    expect(a.org.id).not.toBe(b.org.id);
    await runIn(100);
    expect((await status(a.session.id))?.status).toBe('abandoned');
    expect((await status(b.session.id))?.status).toBe('abandoned');
  });
});
