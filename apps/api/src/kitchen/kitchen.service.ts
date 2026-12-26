import { Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  currentTenantScope,
  type DbTransaction,
  findRestaurantLine,
  findRestaurantRound,
  findTableSession,
  isLiveSession,
  listItemShares,
  listRoundLinesToMake,
  readKitchenBoard,
  type SessionItemRow,
  type SessionRow,
  setLinesStatus,
  toSessionItemView,
  toSessionView,
} from '@radd/db';
import {
  assertCan,
  type BumpRoundBody,
  bumpRoundBodySchema,
  type BumpRoundResult,
  DomainError,
  isKitchenStatus,
  type KitchenBoard,
  kitchenMoveAllowed,
  type KitchenLineResult,
  type KitchenStatusBody,
  kitchenStatusBodySchema,
  type MemberActor,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../sessions/sessions.service';

const lineNotFound = () => new DomainError('NOT_FOUND', { detail: 'Line not found' });
const roundNotFound = () => new DomainError('NOT_FOUND', { detail: 'Order not found' });

function scopeTx(): DbTransaction {
  const scope = currentTenantScope();
  if (!scope) throw new Error('the kitchen needs the request transaction');
  return scope.tx;
}

/**
 * The kitchen display (P4-T10, ADR-064; GROUP_ORDERING §3.2): the board, a dish's move through
 * the kitchen, "Bump order", and the floor marking a ready dish served. Every route runs in the
 * request's tenant transaction for the restaurant's organisation; a change locks the session's row
 * first (as every change to a table does), bumps its version once, sends `item.upserted` to the
 * table, staff and the kitchen, and is audited with the kitchen or floor member as actor.
 */
@Injectable()
export class KitchenService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  /** Every dish in the kitchen at a live table, by order in the time it was accepted. */
  async board(
    actor: MemberActor,
    restaurantId: string,
    stationId: string | undefined,
  ): Promise<KitchenBoard> {
    assertCan(actor, 'kitchen.read');
    return readKitchenBoard(scopeTx(), restaurantId, stationId);
  }

  /**
   * A tap on the display: the dish moves between accepted, preparing and ready (back too, for a
   * mistaken tap). `from` is what the tablet saw: if the dish moved since, nothing changes and
   * the answer says where it is now.
   */
  async setStatus(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    body: KitchenStatusBody,
  ): Promise<KitchenLineResult> {
    assertCan(actor, 'kitchen.bump');
    const input = kitchenStatusBodySchema.parse(body);
    const tx = scopeTx();
    const { session, line } = await this.lockedLine(tx, restaurantId, itemId);
    if (!isKitchenStatus(line.status)) throw new DomainError('ITEM_NOT_IN_KITCHEN');
    if (line.status !== input.from) {
      throw new DomainError('ITEM_STATUS_CHANGED', { extensions: { currentStatus: line.status } });
    }
    if (!kitchenMoveAllowed(line.status, input.to)) throw new DomainError('ITEM_NOT_IN_KITCHEN');

    const [moved] = await setLinesStatus(tx, [line.id], [input.from], input.to);
    if (!moved) throw new Error('a locked line did not move');
    const result = await this.publishLines(tx, session, [moved]);
    await this.audit.record(
      {
        action: 'session_item.kitchen_status',
        entityType: 'session_item',
        entityId: line.id,
        before: { status: line.status },
        after: { status: moved.status },
      },
      { restaurantId },
    );
    const [item] = result.items;
    if (!item) throw new Error('a moved line without its view');
    return { session: result.session, item };
  }

  /**
   * "Bump order": every dish of the order still accepted or preparing is ready (with a station,
   * that station's only). `409 NOTHING_TO_BUMP` when none is left to make.
   */
  async bumpRound(
    actor: MemberActor,
    restaurantId: string,
    roundId: string,
    body: BumpRoundBody,
  ): Promise<BumpRoundResult> {
    assertCan(actor, 'kitchen.bump');
    const input = bumpRoundBodySchema.parse(body);
    const tx = scopeTx();
    const found = await findRestaurantRound(tx, restaurantId, roundId);
    if (!found) throw roundNotFound();
    const session = await this.lockSession(tx, found.sessionId);
    // Read under the session's lock: another tablet or the floor may have moved a dish just now.
    const toMake = await listRoundLinesToMake(tx, found.id, input.stationId ?? null);
    if (toMake.length === 0) throw new DomainError('NOTHING_TO_BUMP');

    const moved = await setLinesStatus(
      tx,
      toMake.map((line) => line.id),
      ['accepted', 'preparing'],
      'ready',
    );
    const result = await this.publishLines(tx, session, moved);
    await this.audit.record(
      {
        action: 'order_round.bump',
        entityType: 'order_round',
        entityId: found.id,
        before: {
          lines: toMake.map((line) => ({ itemId: line.id, status: line.status })),
        },
        after: {
          number: found.number,
          stationId: input.stationId ?? null,
          readyItemIds: moved.map((line) => line.id),
        },
      },
      { restaurantId },
    );
    return result;
  }

  /** Staff took a ready dish to the table (GROUP_ORDERING §3.2): it leaves the kitchen display. */
  async serve(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
  ): Promise<KitchenLineResult> {
    assertCan(actor, 'kitchen.bump');
    const tx = scopeTx();
    const { session, line } = await this.lockedLine(tx, restaurantId, itemId);
    if (line.status !== 'ready') {
      throw new DomainError('ITEM_NOT_READY', { extensions: { currentStatus: line.status } });
    }
    const [served] = await setLinesStatus(tx, [line.id], ['ready'], 'served');
    if (!served) throw new Error('a locked ready line was not served');
    const result = await this.publishLines(tx, session, [served]);
    await this.audit.record(
      {
        action: 'session_item.serve',
        entityType: 'session_item',
        entityId: line.id,
        before: { status: line.status },
        after: { status: 'served' },
      },
      { restaurantId },
    );
    const [item] = result.items;
    if (!item) throw new Error('a served line without its view');
    return { session: result.session, item };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  /** One version bump, then `item.upserted` for each moved dish, the kitchen room included. */
  private async publishLines(
    tx: DbTransaction,
    session: SessionRow,
    lines: readonly SessionItemRow[],
  ): Promise<BumpRoundResult> {
    const bumped = await bumpTableSession(tx, session.id);
    const items = await Promise.all(
      lines.map(async (line) => toSessionItemView(line, await listItemShares(tx, line.id))),
    );
    await this.sessions.publish(
      tx,
      bumped,
      // The dish was already on the bill, so the bill stays as it was.
      items.map((item) => ({ kind: 'item' as const, item, kitchen: true, billUnchanged: true })),
    );
    return { session: toSessionView(bumped), items };
  }

  /** The session's row, locked; a session that ended answers `410 SESSION_CLOSED`. */
  private async lockSession(tx: DbTransaction, sessionId: string): Promise<SessionRow> {
    const session = await findTableSession(tx, sessionId, { forUpdate: true });
    if (!session) throw new Error('a line or round without its session');
    if (!isLiveSession(session)) throw new DomainError('SESSION_CLOSED');
    return session;
  }

  /** A line of this restaurant, read again after its session is locked. */
  private async lockedLine(tx: DbTransaction, restaurantId: string, itemId: string) {
    const found = await findRestaurantLine(tx, restaurantId, itemId);
    if (!found) throw lineNotFound();
    const session = await this.lockSession(tx, found.sessionId);
    const line = await findRestaurantLine(tx, restaurantId, itemId);
    if (!line) throw lineNotFound();
    return { session, line };
  }
}
