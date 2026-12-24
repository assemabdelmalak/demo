import { Inject, Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  type DbHandle,
  type DbTransaction,
  findLiveSessionByTable,
  findOpenCall,
  findPublicTable,
  findRestaurantJoinSettings,
  findRestaurantOrganization,
  findTableSession,
  insertSessionParticipant,
  insertWaiterCall,
  listSessionParticipants,
  lockDiningTable,
  openTableSession,
  type ParticipantRow,
  sessionSeenBy,
  type SessionRow,
  toParticipantView,
  toSessionView,
  toWaiterCallView,
  touchDinerDevice,
  updateSessionParticipant,
  withTenant,
} from '@radd/db';
import {
  DomainError,
  guestDisplayName,
  MAX_SESSION_PARTICIPANTS,
  pickParticipantColor,
  type TableWaiterCallBody,
  type TableWaiterCallResult,
  type WaiterCallBody,
  type WaiterCallResult,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { DB } from '../db/db.module';
import { WaiterCallLimit } from './call-limit';
import { type ParticipantClaims, signParticipantToken } from './participant-token';
import { isActive, type PendingEvent, seatsTaken, SessionsService } from './sessions.service';

/** `201` a new call; `200` the same caller's call of that kind, still waiting for staff. */
export type CallOutcome<T> =
  { kind: 'made'; status: 200 | 201; result: T } | { kind: 'limited'; retryAfter: number };

/**
 * Waiter calls from a phone (P4-T11, ADR-065; GROUP_ORDERING §4; API §3 and §8).
 *
 * - **A person at the table** (`POST /public/sessions/{sid}/waiter-calls`, participant token)
 *   calls in any ordering mode, while the session is live.
 * - **A phone that has not joined** (`POST /public/tables/{qrToken}/waiter-calls`, device
 *   cookie) calls too, in every mode, `browse_only` included (where it is the only thing that
 *   opens a session, GO §2). It joins silently as "Guest" where joining would let it straight in;
 *   at a locked table, or after the table turned it away, the call is made for the table without
 *   a person, so the lock and the host's no still hold. A phone already at the table calls as
 *   itself.
 * - A caller's call of a kind staff have not marked done yet is answered again (`200`) instead of
 *   ringing the floor twice. Otherwise one call of each kind per person (or phone) a minute,
 *   checked before anything is written.
 * - Each call bumps the session's version once and sends `waiter_call.updated` to the caller's
 *   table (only the caller at a table of phones on their own) and to staff. Audited.
 */
@Injectable()
export class WaiterCallsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    private readonly limit: WaiterCallLimit,
  ) {}

  /** A person at the table calls staff. */
  async fromSession(
    claims: ParticipantClaims,
    body: WaiterCallBody,
  ): Promise<CallOutcome<WaiterCallResult>> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      const open = await findOpenCall(tx, session.id, me.id, body.type);
      if (open) {
        return {
          kind: 'made',
          status: 200,
          result: { session: toSessionView(session), call: toWaiterCallView(open) },
        } as const;
      }
      const decision = await this.limit.take({ kind: 'participant', id: me.id }, body.type);
      if (!decision.allowed) return { kind: 'limited', retryAfter: decision.retryAfter } as const;
      const made = await this.makeCall(tx, claims.oid, session, me, body, []);
      return { kind: 'made', status: 201, result: made } as const;
    });
  }

  /** A phone that has not joined calls staff, joining silently as "Guest" where it may. */
  async fromTable(
    qrToken: string,
    deviceId: string,
    body: TableWaiterCallBody,
  ): Promise<CallOutcome<TableWaiterCallResult>> {
    const table = await findPublicTable(this.handle.db, qrToken);
    if (!table) throw new DomainError('TABLE_NOT_FOUND');
    if (table.state === 'inactive') throw new DomainError('TABLE_INACTIVE');
    if (table.state !== 'live') throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    const organizationId = await findRestaurantOrganization(this.handle.db, table.restaurantId);
    if (!organizationId) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    await touchDinerDevice(this.handle.db, deviceId);

    const outcome = await withTenant(this.handle.db, organizationId, async (tx) => {
      const locked = await lockDiningTable(tx, table.tableId);
      if (!locked || locked.deleted) throw new DomainError('TABLE_NOT_FOUND');
      if (!locked.isActive) throw new DomainError('TABLE_INACTIVE');

      // Read first, write nothing until the limit allows the call.
      let session = await findLiveSessionByTable(tx, table.tableId);
      if (session)
        session = (await findTableSession(tx, session.id, { forUpdate: true })) ?? session;
      const participants = session ? await listSessionParticipants(tx, session.id) : [];
      const mine = participants.find((row) => row.deviceId === deviceId);
      if (session) {
        const open = await findOpenCall(
          tx,
          session.id,
          mine && isActive(mine) ? mine.id : null,
          body.type,
        );
        if (open) {
          return {
            kind: 'made',
            status: 200,
            person: mine && isActive(mine) ? mine : null,
            result: { session: toSessionView(session), call: toWaiterCallView(open) },
          } as const;
        }
      }
      const decision = await this.limit.take({ kind: 'device', id: deviceId }, body.type);
      if (!decision.allowed) return { kind: 'limited', retryAfter: decision.retryAfter } as const;

      const events: PendingEvent[] = [];
      if (!session) {
        const settings = await findRestaurantJoinSettings(tx, table.restaurantId);
        if (!settings) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
        // In `browse_only` a call is the only thing that opens a session (GROUP_ORDERING §2).
        const opened = await openTableSession(tx, {
          organizationId,
          restaurantId: table.restaurantId,
          tableId: table.tableId,
          orderingMode: settings.orderingMode,
          groupOrdering: settings.groupOrderingEnabled,
          isLocked: settings.lockNewJoinersDefault,
        });
        session = opened.session;
        if (opened.opened) {
          events.push({ kind: 'opened' });
          await this.audit.record(
            {
              action: 'session.open',
              entityType: 'table_session',
              entityId: session.id,
              after: { tableId: session.tableId, isLocked: session.isLocked, byCall: true },
            },
            { actor: { type: 'diner', id: null }, restaurantId: session.restaurantId },
          );
        }
      }

      const person = await this.seatSilently(tx, organizationId, session, participants, mine, {
        deviceId,
        locale: body.locale,
      });
      if (person.row && person.joined) {
        events.push({ kind: 'participant', type: 'joined', row: person.row });
      }
      const made = await this.makeCall(tx, organizationId, session, person.row, body, events);
      return { kind: 'made', status: 201, person: person.row, result: made } as const;
    });

    if (outcome.kind === 'limited') return outcome;
    const { person, result } = outcome;
    const token = person
      ? signParticipantToken(
          {
            sid: result.session.id,
            pid: person.id,
            rid: person.restaurantId,
            oid: organizationId,
            dev: deviceId,
          },
          this.env.PARTICIPANT_TOKEN_SECRET,
        )
      : null;
    return {
      kind: 'made',
      status: outcome.status,
      result: { ...result, participant: person ? toParticipantView(person) : null, token },
    };
  }

  /**
   * The phone's person for a call without joining (GROUP_ORDERING §4): its own if it is at the
   * table; else it joins as "Guest" where a join would let it straight in (not locked with
   * people at the table, not turned away or removed before, not full); else none, and the call is
   * the table's. A silent guest never leads the table: whoever joins properly first does.
   */
  private async seatSilently(
    tx: DbTransaction,
    organizationId: string,
    session: SessionRow,
    participants: readonly ParticipantRow[],
    mine: ParticipantRow | undefined,
    { deviceId, locale }: { deviceId: string; locale: TableWaiterCallBody['locale'] },
  ): Promise<{ row: ParticipantRow | null; joined: boolean }> {
    if (mine && isActive(mine)) return { row: mine, joined: false };
    // Waiting for the host's yes: the call is the table's, and the request still waits.
    if (mine?.status === 'pending_approval') return { row: null, joined: false };
    const others = seatsTaken(participants).filter((row) => row.id !== mine?.id);
    const anyoneActive = others.some(isActive);
    const mustAsk = anyoneActive && (session.isLocked || mine?.status === 'removed');
    if (mustAsk || others.length >= MAX_SESSION_PARTICIPANTS) return { row: null, joined: false };
    const colorsInUse = others.map((row) => row.color);
    const color =
      mine && !colorsInUse.includes(mine.color) ? mine.color : pickParticipantColor(colorsInUse);
    const row = mine
      ? await updateSessionParticipant(tx, mine.id, {
          status: 'active',
          role: 'guest',
          locale,
          left: false,
          ...(color === mine.color ? {} : { color }),
        })
      : await insertSessionParticipant(tx, {
          organizationId,
          restaurantId: session.restaurantId,
          sessionId: session.id,
          deviceId,
          displayName: guestDisplayName(locale),
          color,
          emoji: null,
          role: 'guest',
          status: 'active',
          locale,
        });
    await this.audit.record(
      {
        action: 'session.join',
        entityType: 'session_participant',
        entityId: row.id,
        before: mine ? { status: mine.status } : null,
        after: { status: row.status, role: row.role, byCall: true },
      },
      { actor: { type: 'diner', id: row.id }, restaurantId: session.restaurantId },
    );
    return { row, joined: true };
  }

  /** Writes the call, bumps the session once and sends the transaction's events. */
  private async makeCall(
    tx: DbTransaction,
    organizationId: string,
    session: SessionRow,
    person: ParticipantRow | null,
    body: WaiterCallBody,
    before: PendingEvent[],
  ): Promise<WaiterCallResult> {
    const row = await insertWaiterCall(tx, {
      organizationId,
      restaurantId: session.restaurantId,
      sessionId: session.id,
      participantId: person?.id ?? null,
      type: body.type,
      note: body.note ?? null,
    });
    const bumped = await bumpTableSession(tx, session.id);
    const call = toWaiterCallView(row);
    await this.sessions.publish(tx, bumped, [...before, { kind: 'call', call }]);
    await this.audit.record(
      {
        action: 'waiter_call.create',
        entityType: 'waiter_call',
        entityId: row.id,
        // The note is the diner's own words: kept on the call, not in the audit log.
        after: { type: row.type, sessionId: session.id, hasNote: row.note !== null },
      },
      { actor: { type: 'diner', id: person?.id ?? null }, restaurantId: session.restaurantId },
    );
    return { session: toSessionView(person ? sessionSeenBy(bumped, person) : bumped), call };
  }
}
