import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  bumpTableSession,
  currentTenantScope,
  dropPersonFromDraftShares,
  findSessionItem,
  listItemShares,
  listLifecycleLines,
  recordSessionFeedback,
  removePersonDrafts,
  toSessionItemView,
  type DbHandle,
  type DbTransaction,
  findLiveSessionByTable,
  findPublicTable,
  findRestaurantJoinSettings,
  findRestaurantOrganization,
  findSessionParticipant,
  findTableSession,
  insertSessionParticipant,
  isLiveSession,
  listSessionParticipants,
  lockDiningTable,
  openTableSession,
  type ParticipantChanges,
  readSessionBill,
  readSessionStateRest,
  sessionSeenBy,
  type ParticipantRow,
  type SessionChanges,
  type SessionRow,
  toParticipantView,
  toSessionView,
  touchDinerDevice,
  updateSessionParticipant,
  withdrawPaymentNote,
  withTenant,
} from '@radd/db';
import {
  billSummaryOf,
  type BillUpdatedPayload,
  DomainError,
  isBillableLine,
  JOIN_APPROVAL_TIMEOUT_SECONDS,
  type JoinTableResult,
  MAX_SESSION_PARTICIPANTS,
  type MyParticipant,
  type OrderingMode,
  type OutboxEventInput,
  type ParticipantExitReason,
  participantInitial,
  pickParticipantColor,
  type PublicSessionSummary,
  realtimeRooms,
  type SessionItemView,
  type SessionParticipantResult,
  type SessionRoundView,
  type SessionState,
  type SessionView,
  type SessionWaiterCallView,
  type StaffPayment,
  type UiLocale,
  hostCanRemove,
  isEndedSession,
  isGuestDisplayName,
  nextHost,
  type SessionFeedbackResult,
  sentStatus,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { DB } from '../db/db.module';
import { OutboxService } from '../outbox/outbox.service';
import { QueueProducer } from '../queues/queue-producer';
import { SessionPresence } from '../realtime/presence';
import { type ParticipantClaims, signParticipantToken } from './participant-token';

export interface JoinInput {
  displayName: string;
  locale: UiLocale;
  emoji?: string | undefined;
}

/** `201` a new person, `200` this phone's person again, `202` waiting for the table's yes. */
export interface JoinOutcome {
  status: 200 | 201 | 202;
  result: JoinTableResult;
}

/** What the table route shows of the table's live session (ADR-059). */
export interface TableSessionSummary {
  orderingMode: OrderingMode;
  session: PublicSessionSummary | null;
}

/** A change made in a session's transaction, turned into its events once the version is known. */
export type PendingEvent =
  | { kind: 'opened' }
  | { kind: 'session' }
  /**
   * Where each phone orders on its own, one person asked for their bill or orders again (ADR-070):
   * `session.updated` to their phone alone, with the status it has for them.
   */
  | { kind: 'person_session'; row: ParticipantRow }
  /** What only the floor shows of the session changed: `session.updated` to staff alone. */
  | { kind: 'staff_session' }
  /** Staff moved the party to another table (P4-T09.b, E14): `session.tableId` is the new one. */
  | { kind: 'transferred'; fromTableId: string; tableLabel: string }
  | { kind: 'participant'; type: 'joined' | 'updated' | 'join_requested'; row: ParticipantRow }
  | { kind: 'left'; row: ParticipantRow; reason: ParticipantExitReason }
  /**
   * A line was added or changed. `kitchen`: the kitchen display shows it, or showed it until now
   * (a dish moved on the display, served, voided or given to someone else; P4-T10), so the kitchen
   * room hears it too. `billUnchanged`: only its place in the kitchen changed, so the bill did not
   * (P5-T02.a).
   */
  | { kind: 'item'; item: SessionItemView; kitchen?: boolean; billUnchanged?: boolean }
  /** `participantId` is the line's owner: at a table of phones on their own, only they hear it. */
  | { kind: 'item_removed'; itemId: string; participantId: string }
  /** A round was sent (P4-T08.a): to the table and staff, and the kitchen when it is accepted. */
  | { kind: 'round'; round: SessionRoundView; items: SessionItemView[]; kitchen: boolean }
  /**
   * Staff decided a round (P4-T09.a): to its sender's table (only the sender at a table of phones
   * on their own) and staff, and the kitchen when any line was accepted.
   */
  | { kind: 'decided'; round: SessionRoundView; items: SessionItemView[]; kitchen: boolean }
  /**
   * A waiter call was made, staff are on the way, or it is done (P4-T11, ADR-065): to the
   * caller's table (only the caller at a table of phones on their own) and staff.
   */
  | { kind: 'call'; call: SessionWaiterCallView }
  /**
   * The session ended (P4-T12, ADR-065): staff closed it or the worker let it go. To the table,
   * staff and the kitchen, whose tickets for the table go with it. `receiptUrls` holds each
   * person's own receipt link by participant ID (ADR-073).
   */
  | { kind: 'closed'; receiptUrls: ReadonlyMap<string, string> }
  /** The bill was asked for (P5-T02.a, ADR-070): to staff. `participantId` null: staff asked. */
  | { kind: 'bill_requested'; participantId: string | null }
  /**
   * Staff recorded a payment or a manager voided one (P5-T03.a, ADR-072): to the table and staff,
   * to staff alone where each phone orders on its own.
   */
  | { kind: 'payment'; type: 'recorded' | 'voided'; payment: StaffPayment }
  /**
   * Something on the bill changed that no other event here says (its split, a discount, a note,
   * the rate). What a dish, a round or a person changes is found from their own events (`changesBill`).
   */
  | { kind: 'bill' };

/** What `inSession` hands its callback: the locked session and the caller's person in it. */
export interface SessionScope {
  tx: DbTransaction;
  session: SessionRow;
  me: ParticipantRow;
}

/**
 * `409 GROUP_ORDERING_OFF` at a table where each phone orders on its own (P4-T08.c, ADR-067): no
 * host, lock, yes, "I'm ready", sharing, moving a line or sending everyone's there.
 */
export function requireGroupOrdering(session: Pick<SessionRow, 'groupOrdering'>): void {
  if (!session.groupOrdering) throw new DomainError('GROUP_ORDERING_OFF');
}

/** `403 HOST_ONLY` unless this person leads the table now. */
export function requireHost(session: SessionRow, me: ParticipantRow): void {
  if (session.hostParticipantId !== me.id || me.role !== 'host') {
    throw new DomainError('HOST_ONLY');
  }
}

/**
 * Whether a change's events mean the bill is not what it was (P5-T02.a, ADR-070): a dish the
 * restaurant took on was added, moved, shared or voided, a round was accepted, someone came or went
 * where they count in an equal split, staff took or voided a payment, or the change says so itself.
 */
export function changesBill(
  session: Pick<SessionRow, 'splitMode'>,
  events: readonly PendingEvent[],
): boolean {
  return events.some((event) => {
    switch (event.kind) {
      case 'bill':
      case 'payment':
        return true;
      case 'item':
        return (
          !event.billUnchanged &&
          (isBillableLine(event.item.status) || event.item.status === 'voided')
        );
      case 'round':
      case 'decided':
        return event.items.some((item) => isBillableLine(item.status));
      case 'participant':
        return event.type === 'joined' && session.splitMode !== 'by_person';
      case 'left':
        return session.splitMode !== 'by_person';
      default:
        return false;
    }
  });
}

export function isActive(row: ParticipantRow): boolean {
  return row.status === 'active';
}

export function seatsTaken(rows: readonly ParticipantRow[]): ParticipantRow[] {
  return rows.filter((row) => row.status === 'active' || row.status === 'pending_approval');
}

function pendingUntil(row: ParticipantRow): string | null {
  if (row.status !== 'pending_approval') return null;
  return new Date(row.joinedAt.getTime() + JOIN_APPROVAL_TIMEOUT_SECONDS * 1000).toISOString();
}

/**
 * Joining a table and the host's controls (P4-T02.a, ADR-059; GROUP_ORDERING §3.4 and §4).
 * Every route runs in one `withTenant` transaction for the organisation the server found (from
 * the table's code, or from the signed participant token), never one the caller named. Each
 * change bumps the session's version once and writes its events to the outbox in the same
 * transaction (ADR-028), and is audited with the participant as actor.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly queues: QueueProducer,
    private readonly presence: SessionPresence,
  ) {}

  // ── Before joining ──────────────────────────────────────────────────────────────────────────

  /**
   * The table's live session for the table route: colours and initials only, no names, and how
   * the table orders. Read on every request (never cached): it changes by the second.
   */
  async tableSummary(restaurantId: string, tableId: string): Promise<TableSessionSummary> {
    const organizationId = await findRestaurantOrganization(this.handle.db, restaurantId);
    if (!organizationId) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    return withTenant(this.handle.db, organizationId, async (tx) => {
      const settings = await findRestaurantJoinSettings(tx, restaurantId);
      if (!settings) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
      const session = await findLiveSessionByTable(tx, tableId);
      if (!session) return { orderingMode: settings.orderingMode, session: null };
      const active = (await listSessionParticipants(tx, session.id)).filter(isActive);
      return {
        orderingMode: session.orderingMode,
        session: {
          id: session.id,
          status: session.status,
          isLocked: session.isLocked,
          participantCount: active.length,
          participants: active.map((row) => ({
            color: row.color,
            initial: participantInitial(row.displayName),
          })),
        },
      };
    });
  }

  // ── Joining ─────────────────────────────────────────────────────────────────────────────────

  /**
   * `POST /public/tables/{qrToken}/join` (GROUP_ORDERING §3.4, §4). In one transaction: lock the
   * table's row, so two phones scanning at once queue (E1); find or open the live session; then
   * bring back this phone's person or add a new one. The first person at the table is the host;
   * a locked table makes a newcomer wait for the host's yes, and the worker turns the request
   * away after 120 s.
   */
  async join(qrToken: string, deviceId: string, input: JoinInput): Promise<JoinOutcome> {
    const table = await findPublicTable(this.handle.db, qrToken);
    if (!table) throw new DomainError('TABLE_NOT_FOUND');
    if (table.state === 'inactive') throw new DomainError('TABLE_INACTIVE');
    if (table.state !== 'live') throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    const organizationId = await findRestaurantOrganization(this.handle.db, table.restaurantId);
    if (!organizationId) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });

    // The participant row points at the device row; written at most once an hour.
    await touchDinerDevice(this.handle.db, deviceId);

    const outcome = await withTenant(this.handle.db, organizationId, async (tx) => {
      const locked = await lockDiningTable(tx, table.tableId);
      if (!locked || locked.deleted) throw new DomainError('TABLE_NOT_FOUND');
      if (!locked.isActive) throw new DomainError('TABLE_INACTIVE');

      const events: PendingEvent[] = [];
      let session = await findLiveSessionByTable(tx, table.tableId);
      if (!session) {
        const settings = await findRestaurantJoinSettings(tx, table.restaurantId);
        if (!settings) throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
        if (settings.orderingMode === 'browse_only') throw new DomainError('ORDERING_DISABLED');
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
              after: { tableId: session.tableId, isLocked: session.isLocked },
            },
            { actor: { type: 'diner', id: null }, restaurantId: session.restaurantId },
          );
        }
      } else {
        // Serialises with the host's approve, deny and lock and with the worker's timeout.
        session = (await findTableSession(tx, session.id, { forUpdate: true })) ?? session;
      }
      if (session.orderingMode === 'browse_only') throw new DomainError('ORDERING_DISABLED');

      const participants = await listSessionParticipants(tx, session.id);
      const mine = participants.find((row) => row.deviceId === deviceId);
      if (
        mine?.status === 'active' &&
        isGuestDisplayName(mine.displayName) &&
        !isGuestDisplayName(input.displayName)
      ) {
        // The phone joined silently as "Guest" by calling staff (P4-T11, ADR-065) and now joins
        // properly: it takes the name typed, and the table sees it.
        const named = await updateSessionParticipant(tx, mine.id, {
          displayName: input.displayName,
          emoji: input.emoji ?? null,
          locale: input.locale,
        });
        session = await bumpTableSession(tx, session.id);
        await this.publish(tx, session, [{ kind: 'participant', type: 'updated', row: named }]);
        await this.audit.record(
          {
            action: 'session_participant.update',
            entityType: 'session_participant',
            entityId: mine.id,
            after: { fields: ['displayName', 'emoji', 'locale'] },
          },
          { actor: { type: 'diner', id: mine.id }, restaurantId: session.restaurantId },
        );
        return { status: 200, session, participant: named } as const;
      }
      if (mine && (mine.status === 'active' || mine.status === 'pending_approval')) {
        // The same phone again (a refresh, a second tab): nothing changes, the token is reissued.
        return {
          status: mine.status === 'active' ? 200 : 202,
          session,
          participant: mine,
        } as const;
      }

      const others = seatsTaken(participants).filter((row) => row.id !== mine?.id);
      if (others.length >= MAX_SESSION_PARTICIPANTS) throw new DomainError('SESSION_FULL');
      const anyoneActive = others.some(isActive);
      const hostId = session.hostParticipantId;
      const host = participants.find((row) => row.id === hostId && isActive(row));
      // Someone the table turned away or removed always asks again; so does anyone at a locked
      // table, unless nobody is there to ask.
      const mustAsk = anyoneActive && (session.isLocked || mine?.status === 'removed');
      const status = mustAsk ? 'pending_approval' : 'active';
      // Each phone on its own (ADR-067): nobody leads the table, so nobody becomes its host.
      const becomesHost = session.groupOrdering && status === 'active' && !host;
      const colorsInUse = others.map((row) => row.color);
      const color =
        mine && !colorsInUse.includes(mine.color) ? mine.color : pickParticipantColor(colorsInUse);

      let participant: ParticipantRow;
      if (mine) {
        participant = await updateSessionParticipant(tx, mine.id, {
          status,
          role: becomesHost ? 'host' : 'guest',
          locale: input.locale,
          rejoined: status === 'pending_approval',
          left: false,
          ...(color === mine.color ? {} : { color }),
        });
      } else {
        participant = await insertSessionParticipant(tx, {
          organizationId,
          restaurantId: session.restaurantId,
          sessionId: session.id,
          deviceId,
          displayName: input.displayName,
          color,
          emoji: input.emoji ?? null,
          role: becomesHost ? 'host' : 'guest',
          status,
          locale: input.locale,
        });
      }

      const changes: SessionChanges = {};
      if (becomesHost) {
        changes.hostParticipantId = participant.id;
        const formerHost = participants.find(
          (row) => row.role === 'host' && row.id !== participant.id,
        );
        if (formerHost) await updateSessionParticipant(tx, formerHost.id, { role: 'guest' });
      }
      session = await bumpTableSession(tx, session.id, changes);
      events.push({
        kind: 'participant',
        type: status === 'active' ? 'joined' : 'join_requested',
        row: participant,
      });
      if (becomesHost && !events.some((event) => event.kind === 'opened')) {
        events.push({ kind: 'session' });
      }
      await this.publish(tx, session, events);
      await this.audit.record(
        {
          action: status === 'active' ? 'session.join' : 'session.join_request',
          entityType: 'session_participant',
          entityId: participant.id,
          before: mine ? { status: mine.status } : null,
          after: { status: participant.status, role: participant.role },
        },
        { actor: { type: 'diner', id: participant.id }, restaurantId: session.restaurantId },
      );

      if (participant.status === 'pending_approval') {
        this.scheduleTimeout(organizationId, participant);
        return { status: 202, session, participant } as const;
      }
      return { status: mine ? 200 : 201, session, participant } as const;
    });

    const token = signParticipantToken(
      {
        sid: outcome.session.id,
        pid: outcome.participant.id,
        rid: outcome.session.restaurantId,
        oid: organizationId,
        dev: deviceId,
      },
      this.env.PARTICIPANT_TOKEN_SECRET,
    );
    return {
      status: outcome.status,
      result: {
        session: toSessionView(sessionSeenBy(outcome.session, outcome.participant)),
        participant: toParticipantView(outcome.participant),
        token,
        pendingUntil: pendingUntil(outcome.participant),
      },
    };
  }

  // ── With a participant token ────────────────────────────────────────────────────────────────

  /**
   * `GET …/participants/me`: where this phone stands, whatever its status, so a waiting phone
   * learns that it was let in or turned away.
   */
  async me(claims: ParticipantClaims): Promise<MyParticipant> {
    return this.inSession(claims, { requireActive: false }, ({ session, me }) =>
      Promise.resolve({
        session: toSessionView(session),
        participant: toParticipantView(me),
        pendingUntil: pendingUntil(me),
      }),
    );
  }

  /**
   * `GET …/state` (API §6, ADR-061): everything the phone shows of its table, read at one version.
   * Only a person at the table reads it; someone still waiting learns where they stand from
   * `…/participants/me`. The session's row is held with `FOR SHARE`, so no change commits between
   * the reads and the version matches what was read.
   */
  async state(claims: ParticipantClaims): Promise<SessionState> {
    const read = await this.inSession(
      claims,
      { requireActive: true, lock: 'share' },
      async ({ tx, session, me }) => ({
        session,
        me,
        // Each phone on its own (ADR-067): the phone sees only its own person, lines and rounds.
        participants: session.groupOrdering
          ? (await listSessionParticipants(tx, session.id)).filter(
              (row) => row.status !== 'removed',
            )
          : [me],
        rest: await readSessionStateRest(
          tx,
          session.id,
          session.groupOrdering ? {} : { onlyParticipantId: me.id },
        ),
        billSummary: billSummaryOf(
          (await readSessionBill(tx, session)).bill,
          session.groupOrdering ? undefined : me.id,
        ),
      }),
    );
    // Presence lives in Valkey, outside the transaction: a hint, read after it.
    const online = new Set(await this.presence.online(read.session.id));
    const { splitMode, lbpRateSnapshot } = read.session;
    return {
      session: { ...toSessionView(read.session), splitMode, lbpRateSnapshot },
      me: { participantId: read.me.id },
      participants: read.participants.map((row) => ({
        ...toParticipantView(row),
        online: online.has(row.id),
      })),
      ...read.rest,
      billSummary: read.billSummary,
    };
  }

  /** `PATCH …/participants/me`: name, emoji, ready, language. Nothing changed, nothing sent. */
  async updateMe(
    claims: ParticipantClaims,
    changes: Pick<ParticipantChanges, 'displayName' | 'emoji' | 'isReady' | 'locale'>,
  ): Promise<MyParticipant> {
    return this.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      // Nobody sends for anyone else at a table of phones on their own, so "ready" means nothing.
      if (changes.isReady === true) requireGroupOrdering(session);
      // Nobody at a staff-entry table sends (P4-T13, ADR-065): staff add for each person, so
      // "ready" would promise a send that never comes.
      if (changes.isReady === true && sentStatus(session.orderingMode) === null) {
        throw new DomainError('ORDERING_DISABLED');
      }
      const changed = Object.fromEntries(
        Object.entries(changes).filter(([key, value]) => me[key as keyof typeof changes] !== value),
      ) as typeof changes;
      if (Object.keys(changed).length === 0) {
        return {
          session: toSessionView(session),
          participant: toParticipantView(me),
          pendingUntil: null,
        };
      }
      const updated = await updateSessionParticipant(tx, me.id, changed);
      const bumped = await bumpTableSession(tx, session.id);
      await this.publish(tx, bumped, [{ kind: 'participant', type: 'updated', row: updated }]);
      await this.audit.record(
        {
          action: 'session_participant.update',
          entityType: 'session_participant',
          entityId: me.id,
          // Which fields, not the name itself: the audit log keeps no diner's words.
          after: { fields: Object.keys(changed).sort() },
        },
        { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
      );
      return {
        session: toSessionView(sessionSeenBy(bumped, updated)),
        participant: toParticipantView(updated),
        pendingUntil: null,
      };
    });
  }

  /** `POST …/participants/{pid}/approve`: the host lets a waiting person in. */
  async approve(
    claims: ParticipantClaims,
    participantId: string,
  ): Promise<SessionParticipantResult> {
    return this.decide(claims, participantId, 'approve');
  }

  /** `POST …/participants/{pid}/deny`: the host turns a waiting person away. */
  async deny(claims: ParticipantClaims, participantId: string): Promise<SessionParticipantResult> {
    return this.decide(claims, participantId, 'deny');
  }

  /** `POST …/lock` and `…/unlock`: whether newcomers need the host's yes. */
  async setLocked(claims: ParticipantClaims, isLocked: boolean): Promise<SessionView> {
    return this.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireGroupOrdering(session);
      requireHost(session, me);
      if (session.isLocked === isLocked) return toSessionView(session);
      const bumped = await bumpTableSession(tx, session.id, { isLocked });
      await this.publish(tx, bumped, [{ kind: 'session' }]);
      await this.audit.record(
        {
          action: isLocked ? 'session.lock' : 'session.unlock',
          entityType: 'table_session',
          entityId: session.id,
          before: { isLocked: session.isLocked },
          after: { isLocked },
        },
        { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
      );
      return toSessionView(bumped);
    });
  }

  private async decide(
    claims: ParticipantClaims,
    participantId: string,
    decision: 'approve' | 'deny',
  ): Promise<SessionParticipantResult> {
    return this.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireGroupOrdering(session);
      requireHost(session, me);
      const target = await findSessionParticipant(tx, session.id, participantId);
      if (!target)
        throw new DomainError('NOT_FOUND', { detail: 'Nobody by that ID at this table' });
      if (target.status !== 'pending_approval') throw new DomainError('NOT_PENDING');
      const decided =
        decision === 'approve'
          ? await updateSessionParticipant(tx, target.id, { status: 'active' })
          : await updateSessionParticipant(tx, target.id, { status: 'removed', left: true });
      const bumped = await bumpTableSession(tx, session.id);
      await this.publish(tx, bumped, [
        decision === 'approve'
          ? { kind: 'participant', type: 'joined', row: decided }
          : { kind: 'left', row: decided, reason: 'denied' },
      ]);
      await this.audit.record(
        {
          action: decision === 'approve' ? 'session.join_approve' : 'session.join_deny',
          entityType: 'session_participant',
          entityId: target.id,
          before: { status: target.status },
          after: { status: decided.status },
        },
        { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
      );
      return { session: toSessionView(bumped), participant: toParticipantView(decided) };
    });
  }

  /**
   * `POST …/participants/me/leave` (GROUP_ORDERING §3.4, E2, E3): the person leaves the table. What
   * they sent stays theirs (it is still on the order and the bill); their drafts come off the
   * order, and they come out of the splits of others' drafts. A host who leaves hands the table to
   * the earliest-joined person still there (E2). The same phone can join again.
   */
  async leave(claims: ParticipantClaims): Promise<MyParticipant> {
    return this.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      const result = await this.exitPerson(tx, claims.oid, session, me, 'left');
      await this.audit.record(
        {
          action: 'session.leave',
          entityType: 'session_participant',
          entityId: me.id,
          before: { status: me.status, role: me.role },
          after: {
            status: result.participant.status,
            hostParticipantId: result.session.hostParticipantId,
          },
        },
        { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
      );
      return {
        session: toSessionView(result.session),
        participant: toParticipantView(result.participant),
        pendingUntil: null,
      };
    });
  }

  /**
   * `POST …/participants/{pid}/remove` (GROUP_ORDERING §3.4, §6): the host takes someone else off
   * the table, only when nothing that person sent (or shares) is on the order
   * (`409 PARTICIPANT_HAS_ITEMS`; staff can move it first). Someone waiting is answered with
   * "Not now" instead.
   */
  async removeByHost(
    claims: ParticipantClaims,
    participantId: string,
  ): Promise<SessionParticipantResult> {
    return this.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireGroupOrdering(session);
      requireHost(session, me);
      if (participantId === me.id) {
        throw new DomainError('FORBIDDEN', { detail: 'Leave the table instead' });
      }
      const target = await findSessionParticipant(tx, session.id, participantId);
      if (target?.status !== 'active') {
        throw new DomainError('NOT_FOUND', { detail: 'Nobody by that ID at this table' });
      }
      const lines = await listLifecycleLines(tx, session.id);
      if (!hostCanRemove(target, session.hostParticipantId, lines)) {
        throw new DomainError('PARTICIPANT_HAS_ITEMS');
      }
      const result = await this.exitPerson(tx, claims.oid, session, target, 'removed');
      await this.audit.record(
        {
          action: 'session_participant.remove',
          entityType: 'session_participant',
          entityId: target.id,
          before: { status: target.status },
          after: { status: result.participant.status, by: 'host' },
        },
        { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
      );
      return {
        session: toSessionView(result.session),
        participant: toParticipantView(result.participant),
      };
    });
  }

  /**
   * `POST …/feedback` (GROUP_ORDERING §3.1): the person's 1–5 rating of the visit, once the table
   * closed (`409 SESSION_NOT_ENDED` before). The token still names this phone's person; a person
   * removed or turned away is not asked. A second rating replaces the first. Only the number is
   * kept.
   */
  async feedback(claims: ParticipantClaims, rating: number): Promise<SessionFeedbackResult> {
    return withTenant(this.handle.db, claims.oid, async (tx) => {
      const session = await findTableSession(tx, claims.sid, { forUpdate: true });
      if (!session || session.restaurantId !== claims.rid) {
        throw new DomainError('PARTICIPANT_NOT_ACTIVE');
      }
      if (!isEndedSession(session.status)) throw new DomainError('SESSION_NOT_ENDED');
      const me = await findSessionParticipant(tx, session.id, claims.pid);
      if (!me || me.deviceId !== claims.dev || (me.status !== 'active' && me.status !== 'left')) {
        throw new DomainError('PARTICIPANT_NOT_ACTIVE');
      }
      await recordSessionFeedback(tx, session.id, me.id, rating);
      await this.audit.record(
        {
          action: 'session.feedback',
          entityType: 'table_session',
          entityId: session.id,
          after: { rating },
        },
        { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
      );
      return { rating };
    });
  }

  /**
   * A person leaves the table (`left`) or is taken off it (`removed`), by themselves, the host or
   * staff (P4-T12, GROUP_ORDERING §3.4): their drafts come off the order, they come out of the
   * splits of others' drafts, their "I'll pay for…" note is taken back, and a host hands the
   * table on (E2). Sent lines stay as they are (E3). Bumps the version once and publishes every change. The caller locked the session's row,
   * checked who may do it, and audits it.
   */
  async exitPerson(
    tx: DbTransaction,
    organizationId: string,
    session: SessionRow,
    person: ParticipantRow,
    reason: 'left' | 'removed',
  ): Promise<{ session: SessionRow; participant: ParticipantRow }> {
    const events: PendingEvent[] = [];
    const drafts = await removePersonDrafts(tx, session.id, person.id);
    const resplit = await dropPersonFromDraftShares(
      tx,
      { organizationId, restaurantId: session.restaurantId, sessionId: session.id },
      person.id,
    );
    const exited = await updateSessionParticipant(tx, person.id, {
      status: reason,
      role: 'guest',
      isReady: false,
      left: true,
    });
    events.push({ kind: 'left', row: exited, reason });
    for (const draft of drafts) {
      events.push({ kind: 'item_removed', itemId: draft.id, participantId: person.id });
    }
    for (const itemId of resplit) {
      const line = await findSessionItem(tx, session.id, itemId);
      if (line) {
        events.push({
          kind: 'item',
          item: toSessionItemView(line, await listItemShares(tx, line.id)),
        });
      }
    }

    // Whoever left pays for nobody any more (P5-T02.a, ADR-071).
    if (await withdrawPaymentNote(tx, session.id, person.id)) events.push({ kind: 'bill' });

    const changes: SessionChanges = {};
    if (session.hostParticipantId === person.id) {
      const people = (await listSessionParticipants(tx, session.id)).map(toParticipantView);
      const hostId = nextHost(people, person.id);
      changes.hostParticipantId = hostId;
      if (hostId) {
        const host = await updateSessionParticipant(tx, hostId, { role: 'host' });
        events.push({ kind: 'participant', type: 'updated', row: host });
      }
      events.push({ kind: 'session' });
    }
    const bumped = await bumpTableSession(tx, session.id, changes);
    await this.publish(tx, bumped, events);
    return { session: bumped, participant: exited };
  }

  /**
   * Runs `fn` in the token's organisation with the session's row locked (for a change, or `share`
   * for a read that must see one version): `410 SESSION_CLOSED`
   * once the session ended, `403 PARTICIPANT_NOT_ACTIVE` for a person no longer (or not yet) at
   * the table when the route needs them there. The token's signature and device were checked
   * before (`ParticipantTokenGuard`). The draft items' routes run in it too (P4-T05.a).
   *
   * `session` is the table as this person has it (`sessionSeenBy`): where each phone orders on its
   * own and they asked for their bill, its status says so, and every rule that stops a table that
   * asked for its bill stops them (ADR-070).
   */
  async inSession<T>(
    claims: ParticipantClaims,
    { requireActive, lock = 'update' }: { requireActive: boolean; lock?: 'update' | 'share' },
    fn: (scope: SessionScope) => Promise<T>,
  ): Promise<T> {
    return withTenant(this.handle.db, claims.oid, async (tx) => {
      const session = await findTableSession(
        tx,
        claims.sid,
        lock === 'update' ? { forUpdate: true } : { forShare: true },
      );
      if (!session || session.restaurantId !== claims.rid) {
        throw new DomainError('PARTICIPANT_NOT_ACTIVE');
      }
      if (!isLiveSession(session)) throw new DomainError('SESSION_CLOSED');
      const me = await findSessionParticipant(tx, session.id, claims.pid);
      if (!me || me.deviceId !== claims.dev) throw new DomainError('PARTICIPANT_NOT_ACTIVE');
      if (requireActive && !isActive(me)) throw new DomainError('PARTICIPANT_NOT_ACTIVE');
      return fn({ tx, session: sessionSeenBy(session, me), me });
    });
  }

  /**
   * The events of one transaction, all carrying the session's version after it. A change to the
   * bill ends with `bill.updated` (P5-T02.a), so every caller that changes a dish or a round gets
   * it without asking.
   */
  async publish(
    tx: DbTransaction,
    session: SessionRow,
    events: readonly PendingEvent[],
  ): Promise<void> {
    const base = {
      sessionId: session.id,
      sessionVersion: session.version,
      at: new Date().toISOString(),
    };
    const sessionRoom = realtimeRooms.session(session.id);
    const staffRoom = realtimeRooms.restaurantStaff(session.restaurantId);
    // At a table where each phone orders on its own (ADR-067), what concerns one person (their
    // joining, their lines, their rounds) goes to that person's phones and staff only. The other
    // phones see the version skip and re-read their own state, which holds nothing of it.
    const tableRoom = (participantId: string | null): string =>
      session.groupOrdering || participantId === null
        ? sessionRoom
        : realtimeRooms.participant(participantId);
    const aggregate = { type: 'table_session', id: session.id };
    const sessionUpdated = (rooms: string[], status = session.status): OutboxEventInput => ({
      type: 'session.updated',
      aggregate,
      rooms,
      payload: {
        ...base,
        status,
        isLocked: session.isLocked,
        hostParticipantId: session.hostParticipantId,
      },
    });
    for (const event of events) {
      let input: OutboxEventInput;
      switch (event.kind) {
        case 'opened':
          input = {
            type: 'session.opened',
            aggregate,
            rooms: [staffRoom],
            payload: { ...base, tableId: session.tableId },
          };
          break;
        case 'session':
          input = sessionUpdated([sessionRoom, staffRoom]);
          break;
        case 'person_session':
          input = sessionUpdated(
            [realtimeRooms.participant(event.row.id)],
            sessionSeenBy(session, event.row).status,
          );
          break;
        case 'staff_session':
          input = sessionUpdated([staffRoom]);
          break;
        case 'transferred':
          input = {
            type: 'session.transferred',
            aggregate,
            // The kitchen's tickets name the table (P4-T10): the payload holds only table IDs.
            rooms: [sessionRoom, staffRoom, realtimeRooms.restaurantKitchen(session.restaurantId)],
            payload: {
              ...base,
              fromTableId: event.fromTableId,
              tableId: session.tableId,
              tableLabel: event.tableLabel,
            },
          };
          break;
        case 'participant':
          input = {
            type: `participant.${event.type}`,
            aggregate,
            rooms: [tableRoom(event.row.id), staffRoom],
            payload: { ...base, participant: toParticipantView(event.row) },
          };
          break;
        case 'left':
          input = {
            type: 'participant.left',
            aggregate,
            rooms: [tableRoom(event.row.id), staffRoom],
            payload: { ...base, participant: toParticipantView(event.row), reason: event.reason },
          };
          break;
        case 'item':
          input = {
            type: 'item.upserted',
            aggregate,
            rooms: [
              tableRoom(event.item.participantId),
              staffRoom,
              ...(event.kitchen ? [realtimeRooms.restaurantKitchen(session.restaurantId)] : []),
            ],
            payload: { ...base, item: event.item },
          };
          break;
        case 'item_removed':
          input = {
            type: 'item.removed',
            aggregate,
            rooms: [tableRoom(event.participantId), staffRoom],
            payload: { ...base, itemId: event.itemId },
          };
          break;
        case 'round':
          input = {
            type: 'round.submitted',
            aggregate,
            rooms: [
              tableRoom(event.round.submittedByParticipantId),
              staffRoom,
              ...(event.kitchen ? [realtimeRooms.restaurantKitchen(session.restaurantId)] : []),
            ],
            payload: { ...base, round: event.round, items: event.items },
          };
          break;
        case 'call':
          input = {
            type: 'waiter_call.updated',
            aggregate,
            rooms: [tableRoom(event.call.participantId), staffRoom],
            payload: { ...base, call: event.call },
          };
          break;
        case 'closed': {
          const closed = (rooms: string[], receiptUrls: string[]): OutboxEventInput => ({
            type: 'session.closed',
            aggregate,
            rooms,
            payload: { ...base, status: session.status, receiptUrls },
          });
          // A receipt's link opens for whoever holds it, so each phone hears its own alone
          // (ADR-073).
          for (const person of await listSessionParticipants(tx, session.id)) {
            if (!isActive(person) || person.deviceId === null) continue;
            const url = event.receiptUrls.get(person.id);
            await this.outbox.add(
              tx,
              closed([realtimeRooms.participant(person.id)], url === undefined ? [] : [url]),
            );
          }
          input = closed([staffRoom, realtimeRooms.restaurantKitchen(session.restaurantId)], []);
          break;
        }
        case 'decided':
          input = {
            type: 'round.decided',
            aggregate,
            rooms: [
              tableRoom(event.round.submittedByParticipantId),
              staffRoom,
              ...(event.kitchen ? [realtimeRooms.restaurantKitchen(session.restaurantId)] : []),
            ],
            payload: { ...base, round: event.round, items: event.items },
          };
          break;
        case 'bill_requested':
          input = {
            type: 'bill.requested',
            aggregate,
            rooms: [staffRoom],
            payload: { ...base, tableId: session.tableId, participantId: event.participantId },
          };
          break;
        case 'payment': {
          // What stays with staff (the tip, the cash, the reference, the reason) is left out.
          const { id, method, amountMinor, allocations, payerParticipantId, recordedAt } =
            event.payment;
          input = {
            type: `payment.${event.type}`,
            aggregate,
            rooms: session.groupOrdering ? [sessionRoom, staffRoom] : [staffRoom],
            payload: {
              ...base,
              payment: { id, method, amountMinor, allocations, payerParticipantId, recordedAt },
            },
          };
          break;
        }
        case 'bill':
          // Sent once below, whatever else changed the bill.
          continue;
      }
      await this.outbox.add(tx, input);
    }
    if (isLiveSession(session) && changesBill(session, events)) {
      await this.publishBill(tx, session, base);
    }
  }

  /**
   * `bill.updated` with the bill's totals now (P5-T02.a, ADR-070): to the table and staff. At a
   * table where each phone orders on its own (ADR-067) each person's phone gets their own totals,
   * never the table's, which go to staff alone.
   */
  private async publishBill(
    tx: DbTransaction,
    session: SessionRow,
    base: Pick<BillUpdatedPayload, 'sessionId' | 'sessionVersion' | 'at'>,
  ): Promise<void> {
    const { bill } = await readSessionBill(tx, session);
    const send = async (rooms: string[], onlyParticipantId?: string): Promise<void> => {
      const payload: BillUpdatedPayload = {
        ...base,
        summary: billSummaryOf(bill, onlyParticipantId),
        splitMode: session.splitMode,
        lbpRateSnapshot: session.lbpRateSnapshot,
      };
      await this.outbox.add(tx, {
        type: 'bill.updated',
        aggregate: { type: 'table_session', id: session.id },
        rooms,
        payload: { ...payload },
      });
    };
    const staffRoom = realtimeRooms.restaurantStaff(session.restaurantId);
    if (session.groupOrdering) {
      await send([realtimeRooms.session(session.id), staffRoom]);
      return;
    }
    const people = (await listSessionParticipants(tx, session.id)).filter(isActive);
    for (const person of people) {
      // A guest without a phone (E16) has no room to hear it in.
      if (person.deviceId !== null) await send([realtimeRooms.participant(person.id)], person.id);
    }
    await send([staffRoom]);
  }

  /**
   * Queues the 120 s timeout once the request is committed. A queue that cannot be reached does
   * not fail the join: the person keeps waiting until the host or staff answer.
   */
  private scheduleTimeout(organizationId: string, participant: ParticipantRow): void {
    const requestedAt = participant.joinedAt;
    const run = async () => {
      try {
        await this.queues.enqueue(
          'sessions.join_timeout',
          {
            organizationId,
            sessionId: participant.sessionId,
            participantId: participant.id,
            requestedAt: requestedAt.toISOString(),
          },
          {
            delay: JOIN_APPROVAL_TIMEOUT_SECONDS * 1000,
            // One job per request: a second request after being turned away has a new clock.
            jobId: `join-timeout-${participant.id}-${String(requestedAt.getTime())}`,
            removeOnComplete: true,
          },
        );
      } catch (error) {
        this.logger.warn(
          { err: error, participantId: participant.id },
          'could not schedule the join timeout',
        );
      }
    };
    const scope = currentTenantScope();
    if (scope) scope.afterCommit(run);
    else void run();
  }
}
