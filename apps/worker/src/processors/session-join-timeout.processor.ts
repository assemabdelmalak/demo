import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

import {
  appendOutboxEvent,
  type DbHandle,
  insertAuditLog,
  timeOutJoinRequest,
  toParticipantView,
  withTenant,
} from '@radd/db';
import { participantLeftPayloadSchema, QUEUES, realtimeRooms } from '@radd/shared';

import { WORKER_DB } from '../db/db.module';
import { ReportingWorkerHost } from './reporting-worker-host';

export type JoinTimeoutJobOutcome =
  { outcome: 'timed_out'; sessionVersion: number } | { outcome: 'skipped' };

/**
 * `sessions.join_timeout` (P4-T02.a, ADR-059; GROUP_ORDERING §3.4): a join request on a locked
 * table that nobody answered in 120 s is turned away. Queued by the API with that delay; by then
 * the host or staff may have answered, or the person asked again (a new clock), so it changes
 * nothing unless the very same request is still waiting. Safe to run twice. The table and the
 * staff hear `participant.left` (reason `timed_out`) through the outbox, which this worker's own
 * `outbox.dispatch` emits within seconds.
 */
@Processor('sessions.join_timeout', { concurrency: QUEUES['sessions.join_timeout'].concurrency })
export class SessionJoinTimeoutProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(SessionJoinTimeoutProcessor.name);

  constructor(@Inject(WORKER_DB) private readonly handle: DbHandle) {
    super();
  }

  async process(job: Job): Promise<JoinTimeoutJobOutcome> {
    const parsed = QUEUES['sessions.join_timeout'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid sessions.join_timeout payload');
    const { organizationId, sessionId, participantId, requestedAt } = parsed.data;

    // In the payload's organisation: Row Level Security hides any other organisation's session.
    return withTenant(this.handle.db, organizationId, async (tx) => {
      const result = await timeOutJoinRequest(tx, {
        sessionId,
        participantId,
        requestedAt: new Date(requestedAt),
      });
      if (result.outcome === 'skipped') return { outcome: 'skipped' };
      const { session, participant } = result;
      const payload = participantLeftPayloadSchema.parse({
        sessionId: session.id,
        sessionVersion: session.version,
        at: new Date().toISOString(),
        participant: toParticipantView(participant),
        reason: 'timed_out',
      });
      await appendOutboxEvent(tx, {
        organizationId,
        aggregateType: 'table_session',
        aggregateId: session.id,
        type: 'participant.left',
        payload,
        rooms: [
          realtimeRooms.session(session.id),
          realtimeRooms.restaurantStaff(session.restaurantId),
        ],
      });
      await insertAuditLog(tx, {
        organizationId,
        restaurantId: session.restaurantId,
        actorType: 'system',
        actorId: null,
        action: 'session.join_timeout',
        entityType: 'session_participant',
        entityId: participant.id,
        before: { status: 'pending_approval' },
        after: { status: participant.status },
        ipHash: null,
        requestId: null,
      });
      this.logger.debug({ sessionId, participantId }, 'join request timed out');
      return { outcome: 'timed_out', sessionVersion: session.version };
    });
  }
}
