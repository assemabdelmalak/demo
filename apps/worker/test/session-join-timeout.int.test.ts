import { Logger } from '@nestjs/common';
import { type Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { detectIntegrationRuntime, startPostgres, type StartedService } from '@radd/config/testing';
import { createDb, type DbHandle } from '@radd/db';
import {
  createDiningTable,
  createDinerDevice,
  createOrganization,
  createParticipant,
  createRestaurant,
  createTableSession,
  createTestDatabase,
  type TestDatabase,
} from '@radd/db/testing';
import { JOIN_APPROVAL_TIMEOUT_SECONDS } from '@radd/shared';

import { SessionJoinTimeoutProcessor } from '../src/processors/session-join-timeout.processor';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

const runtime = await detectIntegrationRuntime(['postgres']);

describe.skipIf(!runtime.ready)('sessions.join_timeout (P4-T02.a, ADR-059)', () => {
  let postgres: StartedService;
  let database: TestDatabase;
  let admin: DbHandle;
  let worker: DbHandle;
  let processor: SessionJoinTimeoutProcessor;

  /** A locked session with a host and one person waiting; the clock is the job's delay. */
  async function waiting() {
    const org = await createOrganization(admin.db);
    const restaurant = await createRestaurant(admin.db, org.id);
    const scope = { organizationId: org.id, restaurantId: restaurant.id };
    const table = await createDiningTable(admin.db, scope);
    const session = await createTableSession(
      admin.db,
      { ...scope, tableId: table.id },
      { isLocked: true },
    );
    const host = await createParticipant(
      admin.db,
      { ...scope, sessionId: session.id },
      { role: 'host', deviceId: (await createDinerDevice(admin.db)).id },
    );
    await admin.pool.query('update table_sessions set host_participant_id = $1 where id = $2', [
      host.id,
      session.id,
    ]);
    const pending = await createParticipant(
      admin.db,
      { ...scope, sessionId: session.id },
      {
        status: 'pending_approval',
        displayName: 'Maya',
        deviceId: (await createDinerDevice(admin.db)).id,
      },
    );
    const job = {
      organizationId: org.id,
      sessionId: session.id,
      participantId: pending.id,
      requestedAt: pending.joinedAt.toISOString(),
    };
    return { org, restaurant, session, pending, job };
  }

  const run = (data: unknown) => processor.process({ data } as Job);

  const state = async (participantId: string, sessionId: string) => {
    const { rows } = await admin.pool.query<{ status: string; left: boolean; version: number }>(
      `select p.status::text, p.left_at is not null as left, s.version
         from session_participants p join table_sessions s on s.id = p.session_id
        where p.id = $1 and s.id = $2`,
      [participantId, sessionId],
    );
    return rows[0];
  };

  beforeAll(async () => {
    Logger.overrideLogger(false);
    postgres = await startPostgres();
    database = await createTestDatabase(postgres.url);
    admin = createDb({ url: database.urls.admin, max: 2 });
    worker = createDb({ url: database.urls.worker, max: 2 });
    processor = new SessionJoinTimeoutProcessor(worker);
  });

  afterAll(async () => {
    await Promise.all([admin.close(), worker.close()]);
    await database.drop();
    await postgres.stop();
  });

  it('turns away a request nobody answered, tells the table and staff, and audits it', async () => {
    expect(JOIN_APPROVAL_TIMEOUT_SECONDS).toBe(120);
    const { restaurant, session, pending, job } = await waiting();
    const before = await state(pending.id, session.id);
    await expect(run(job)).resolves.toEqual({
      outcome: 'timed_out',
      sessionVersion: (before?.version ?? 0) + 1,
    });
    expect(await state(pending.id, session.id)).toEqual({
      status: 'removed',
      left: true,
      version: (before?.version ?? 0) + 1,
    });

    const { rows: events } = await admin.pool.query<{
      type: string;
      room: string[];
      payload: { reason: string; sessionVersion: number; participant: { id: string } };
      dispatched: boolean;
    }>(
      `select type, room, payload, dispatched_at is not null as dispatched
         from outbox_events where aggregate_id = $1`,
      [session.id],
    );
    expect(events).toEqual([
      {
        type: 'participant.left',
        room: [`session:${session.id}`, `restaurant:${restaurant.id}:staff`],
        payload: expect.objectContaining({
          reason: 'timed_out',
          sessionVersion: (before?.version ?? 0) + 1,
          participant: expect.objectContaining({ id: pending.id, status: 'removed' }) as unknown,
        }) as unknown,
        // Left for the worker's own outbox.dispatch to emit.
        dispatched: false,
      },
    ]);
    const { rows: audits } = await admin.pool.query<{ actor_type: string; action: string }>(
      `select actor_type::text, action from audit_logs where entity_id = $1`,
      [pending.id],
    );
    expect(audits).toEqual([{ actor_type: 'system', action: 'session.join_timeout' }]);

    // Running twice changes nothing more.
    await expect(run(job)).resolves.toEqual({ outcome: 'skipped' });
  });

  it('leaves alone a request the host answered, or one asked again since', async () => {
    const approved = await waiting();
    await admin.pool.query(`update session_participants set status = 'active' where id = $1`, [
      approved.pending.id,
    ]);
    await expect(run(approved.job)).resolves.toEqual({ outcome: 'skipped' });
    expect((await state(approved.pending.id, approved.session.id))?.status).toBe('active');

    // Turned away, then asked again: the old job's clock no longer applies.
    const again = await waiting();
    await admin.pool.query(
      `update session_participants set joined_at = joined_at + interval '3 minutes' where id = $1`,
      [again.pending.id],
    );
    await expect(run(again.job)).resolves.toEqual({ outcome: 'skipped' });
    expect((await state(again.pending.id, again.session.id))?.status).toBe('pending_approval');

    // A closed session is left alone too.
    const closed = await waiting();
    await admin.pool.query(`update table_sessions set status = 'closed' where id = $1`, [
      closed.session.id,
    ]);
    await expect(run(closed.job)).resolves.toEqual({ outcome: 'skipped' });
  });

  it('cannot reach another organisation’s session, and refuses a bad payload', async () => {
    const { session, pending, job } = await waiting();
    const other = await createOrganization(admin.db);
    await expect(run({ ...job, organizationId: other.id })).resolves.toEqual({
      outcome: 'skipped',
    });
    expect((await state(pending.id, session.id))?.status).toBe('pending_approval');
    await expect(run({ ...job, displayName: 'Maya' })).rejects.toThrow(/invalid/);
  });
});
