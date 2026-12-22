import { Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  currentTenantScope,
  type DbTransaction,
  decideLines,
  findRestaurantLine,
  findRestaurantRound,
  findTableSession,
  isLiveSession,
  listItemShares,
  listPendingRoundLines,
  listRoundLines,
  listSwitchedOffMenuIds,
  markRoundDecided,
  readLiveFloor,
  removePendingLine,
  type SessionRow,
  setPendingLineQuantity,
  toRoundView,
  toSessionItemView,
  toSessionView,
} from '@radd/db';
import {
  assertCan,
  type DecideRoundBody,
  type DecideRoundResult,
  decidedRoundStatus,
  decideRoundBodySchema,
  decisionsMatchLines,
  DomainError,
  lineTotalAt,
  type LiveFloor,
  type MemberActor,
  type PendingLineResult,
  roundRejectionReason,
  type SessionItemRemovedResult,
  type UpdatePendingLineBody,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../sessions/sessions.service';

const roundNotFound = () => new DomainError('NOT_FOUND', { detail: 'Order not found' });
const lineNotFound = () => new DomainError('NOT_FOUND', { detail: 'Line not found' });

function scopeTx(): DbTransaction {
  const scope = currentTenantScope();
  if (!scope) throw new Error('the floor needs the request transaction');
  return scope.tx;
}

/**
 * The staff's live floor and their decisions (P4-T09.a, ADR-064, ADR-063; GROUP_ORDERING §3.3,
 * §5.4, §6, E7). Every route runs in the request's tenant transaction for the restaurant's
 * organisation. A change locks the session's row first (as the diners' changes do), bumps its
 * version once, writes its events to the outbox and is audited with the staff member as actor.
 */
@Injectable()
export class FloorService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  /** Every active table with its live session, and every round waiting for staff. */
  async live(actor: MemberActor, restaurantId: string): Promise<LiveFloor> {
    assertCan(actor, 'session.read');
    const tx = scopeTx();
    return readLiveFloor(tx, restaurantId, await listSwitchedOffMenuIds(tx, restaurantId));
  }

  /**
   * Accept a round, accept some of its lines (each refused line with its reason, E7) or turn it
   * all down. The decision names every pending line exactly once, or it is out of date.
   */
  async decide(
    actor: MemberActor,
    restaurantId: string,
    roundId: string,
    body: DecideRoundBody,
  ): Promise<DecideRoundResult> {
    assertCan(actor, 'round.decide');
    const input = decideRoundBodySchema.parse(body);
    const tx = scopeTx();
    const found = await findRestaurantRound(tx, restaurantId, roundId);
    if (!found) throw roundNotFound();
    const session = await this.lockSession(tx, found.sessionId);
    // Read again under the session's lock: another tablet may have decided it a moment ago.
    const round = await findRestaurantRound(tx, restaurantId, roundId);
    if (!round) throw roundNotFound();
    if (round.status !== 'pending_approval') throw new DomainError('ROUND_ALREADY_DECIDED');

    const pending = await listPendingRoundLines(tx, round.id);
    const pendingIds = pending.map((line) => line.id);
    if (!decisionsMatchLines(input.decisions, pendingIds)) {
      throw new DomainError('ROUND_OUT_OF_DATE', { extensions: { itemIds: pendingIds } });
    }
    const decisions = input.decisions.map((decision) => ({
      itemId: decision.itemId,
      accept: decision.accept,
      reason: decision.accept ? null : (decision.reason ?? null),
    }));
    await decideLines(tx, decisions);
    const status = decidedRoundStatus(decisions);
    const kitchenNote = status === 'rejected' ? null : input.kitchenNote || null;
    const decided = await markRoundDecided(tx, round.id, {
      status,
      decidedByUserId: actor.userId,
      rejectionReason: roundRejectionReason(decisions),
      kitchenNote,
    });
    if (!decided) throw new DomainError('ROUND_ALREADY_DECIDED');

    const bumped = await bumpTableSession(tx, session.id);
    const items = (await listRoundLines(tx, round.id))
      .filter(({ row }) => row.status !== 'removed')
      .map(({ row, shares }) => toSessionItemView(row, shares));
    const view = toRoundView(decided);
    await this.sessions.publish(tx, bumped, [
      { kind: 'decided', round: view, items, kitchen: status !== 'rejected' },
    ]);
    await this.audit.record(
      {
        action: 'order_round.decide',
        entityType: 'order_round',
        entityId: round.id,
        before: { status: round.status },
        after: {
          number: round.number,
          status,
          acceptedItemIds: decisions.filter((d) => d.accept).map((d) => d.itemId),
          rejected: decisions
            .filter((d) => !d.accept)
            .map((d) => ({ itemId: d.itemId, reason: d.reason })),
          kitchenNote,
        },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), round: view, items };
  }

  /** A pending line's quantity, before the round is decided (GROUP_ORDERING §6). */
  async updateLine(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    body: UpdatePendingLineBody,
  ): Promise<PendingLineResult> {
    assertCan(actor, 'round.decide');
    const tx = scopeTx();
    const { session, line } = await this.pendingLine(tx, restaurantId, itemId);
    if (line.quantity === body.quantity) {
      return {
        session: toSessionView(session),
        item: toSessionItemView(line, await listItemShares(tx, line.id)),
      };
    }
    const updated = await setPendingLineQuantity(
      tx,
      line.id,
      body.quantity,
      lineTotalAt(line, body.quantity),
    );
    const bumped = await bumpTableSession(tx, session.id);
    const item = toSessionItemView(updated, await listItemShares(tx, updated.id));
    await this.sessions.publish(tx, bumped, [{ kind: 'item', item }]);
    await this.audit.record(
      {
        action: 'session_item.update',
        entityType: 'session_item',
        entityId: line.id,
        before: { quantity: line.quantity, lineTotalMinor: line.lineTotalMinor },
        after: { quantity: updated.quantity, lineTotalMinor: updated.lineTotalMinor },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), item };
  }

  /**
   * Takes a pending line off its round. The round's last pending line cannot go this way: turning
   * the round down says why, which a silent removal would not (`409 ROUND_LAST_LINE`).
   */
  async removeLine(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
  ): Promise<SessionItemRemovedResult> {
    assertCan(actor, 'round.decide');
    const tx = scopeTx();
    const { session, line } = await this.pendingLine(tx, restaurantId, itemId);
    const others = line.roundId
      ? (await listPendingRoundLines(tx, line.roundId)).filter((row) => row.id !== line.id)
      : [];
    if (others.length === 0) throw new DomainError('ROUND_LAST_LINE');
    await removePendingLine(tx, line.id);
    const bumped = await bumpTableSession(tx, session.id);
    await this.sessions.publish(tx, bumped, [
      { kind: 'item_removed', itemId: line.id, participantId: line.participantId },
    ]);
    await this.audit.record(
      {
        action: 'session_item.remove',
        entityType: 'session_item',
        entityId: line.id,
        before: {
          status: line.status,
          roundId: line.roundId,
          quantity: line.quantity,
          lineTotalMinor: line.lineTotalMinor,
        },
        after: { status: 'removed' },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), itemId: line.id };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  /** The session's row, locked; a session that ended answers `410 SESSION_CLOSED`. */
  private async lockSession(tx: DbTransaction, sessionId: string): Promise<SessionRow> {
    const session = await findTableSession(tx, sessionId, { forUpdate: true });
    if (!session) throw new Error('a round or line without its session');
    if (!isLiveSession(session)) throw new DomainError('SESSION_CLOSED');
    return session;
  }

  /** A line of this restaurant still waiting for staff, with its session locked. */
  private async pendingLine(tx: DbTransaction, restaurantId: string, itemId: string) {
    const found = await findRestaurantLine(tx, restaurantId, itemId);
    if (!found) throw lineNotFound();
    const session = await this.lockSession(tx, found.sessionId);
    const line = await findRestaurantLine(tx, restaurantId, itemId);
    if (!line) throw lineNotFound();
    if (line.status !== 'pending_approval') throw new DomainError('ITEM_NOT_PENDING');
    return { session, line };
  }
}
