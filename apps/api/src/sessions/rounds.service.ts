import { Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  clearReady,
  type DbTransaction,
  findRoundByMutation,
  insertRound,
  listItemShares,
  listDraftLines,
  listRoundLines,
  listSessionParticipants,
  repriceDraftLine,
  type RoundRow,
  sendLines,
  type SessionItemRow,
  type SessionRow,
  toRoundView,
  toSessionItemView,
  toSessionView,
} from '@radd/db';
import {
  DomainError,
  type OrderLineErrorCode,
  priceChange,
  priceChangedFrom,
  priceDiffers,
  type RoundPriceChange,
  type RoundSendMode,
  roundOwners,
  type SendRoundResult,
  type SessionItemView,
  sentStatus,
  validateOrderLine,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { type ParticipantClaims } from './participant-token';
import { RoundSendLimit } from './round-limit';
import { SessionItemsService } from './session-items.service';
import { type PendingEvent, requireGroupOrdering, SessionsService } from './sessions.service';

export interface SendRoundInput {
  mode: RoundSendMode;
  confirmPriceChanges: boolean;
}

/** A send either made its round, or was turned back by the person's 10-second limit. */
export type SendRoundOutcome =
  { kind: 'sent'; result: SendRoundResult } | { kind: 'limited'; retryAfter: number };

/** What the session's transaction decided, before anything is thrown or answered. */
type Decision =
  SendRoundOutcome | { kind: 'price_changed'; changes: RoundPriceChange[]; sessionVersion: number };

/**
 * Sending a round (P4-T08.a, ADR-063; GROUP_ORDERING §5.3, E5, E6, E11). Everything runs in the
 * session's transaction with its row locked, so two sends at one table never share a number or a
 * line:
 *
 * 1. A retry with the same `Idempotency-Key` returns the round it made (E11), even once the key's
 *    record expired, since the round keeps the key.
 * 2. The session is open and its mode lets diners send (`diner_with_approval`, `diner_direct`);
 *    `all_ready` is the host's (staff send theirs from the floor, P4-T09). Whose drafts go is
 *    `roundOwners`: the sender's own, or everyone ready; never someone who is not ready.
 * 3. Every line is checked again by `validateOrderLine` against the menu now. A line switched off
 *    or closed blocks the whole send with its code and the lines it concerns (E5).
 * 4. A line whose price changed since it was added is put at the new price, saved, and the send
 *    answers `409 PRICE_CHANGED` with each change (E6): the lines show the new price everywhere.
 *    The person sends again with `confirmPriceChanges`; a price that moved again in between is
 *    caught again.
 * 5. One send per person every 10 s, taken only now, so a turned-back send costs nothing.
 * 6. The round is numbered, its lines move to `pending_approval` (or `accepted` straight to the
 *    kitchen), the people whose drafts went are no longer ready, the version is bumped once, and
 *    `round.submitted` goes to the table and staff (and the kitchen when accepted). Audited.
 */
@Injectable()
export class RoundsService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly items: SessionItemsService,
    private readonly limit: RoundSendLimit,
    private readonly audit: AuditService,
  ) {}

  async send(
    claims: ParticipantClaims,
    input: SendRoundInput,
    clientMutationId: string,
  ): Promise<SendRoundOutcome> {
    const decision = await this.sessions.inSession<Decision>(
      claims,
      { requireActive: true },
      async ({ tx, session, me }) => {
        const earlier = await findRoundByMutation(tx, me.id, clientMutationId);
        if (earlier) return { kind: 'sent', result: await this.result(tx, session, earlier) };

        if (session.status !== 'open') throw new DomainError('SESSION_NOT_OPEN');
        const context = await this.items.lineContext(tx, session);
        const status = sentStatus(context.orderingMode);
        if (status === null) throw new DomainError('ORDERING_DISABLED');
        // Each phone on its own (P4-T08.c, ADR-067): a person sends their own lines only.
        if (input.mode === 'all_ready') requireGroupOrdering(session);
        if (input.mode === 'all_ready' && session.hostParticipantId !== me.id) {
          throw new DomainError('HOST_ONLY');
        }

        const owners = roundOwners(
          input.mode,
          me.id,
          await listSessionParticipants(tx, session.id),
        );
        const lines = await listDraftLines(tx, session.id, owners);
        if (lines.length === 0) throw new DomainError('NOTHING_TO_SEND');

        const checked = lines.map((row) => ({
          row,
          result: validateOrderLine(context, {
            menuItemId: row.menuItemId,
            variantId: row.variantId,
            quantity: row.quantity,
            optionIds: row.optionIds,
            removedIngredientIds: row.removedIngredientIds,
            note: row.note,
          }),
        }));
        const broken: { itemId: string; code: OrderLineErrorCode }[] = [];
        for (const { row, result } of checked) {
          if (!result.ok) broken.push({ itemId: row.id, code: result.code });
        }
        const [first] = broken;
        if (first) {
          throw new DomainError(first.code, {
            detail: 'A line cannot be sent as it is',
            extensions: { itemIds: broken.map((line) => line.itemId), items: broken },
          });
        }

        // E6: put changed lines at today's price and let the person see it before anything goes.
        let current: SessionItemRow[] = lines;
        let repriced = false;
        for (const { row, result } of checked) {
          if (!result.ok || !priceDiffers(row, result.line)) continue;
          const updated = await repriceDraftLine(tx, row.id, result.line, priceChangedFrom(row));
          current = current.map((line) => (line.id === row.id ? updated : line));
          repriced = true;
          await this.record(session, me.id, 'session_item.reprice', 'session_item', row.id, {
            before: { lineTotalMinor: row.lineTotalMinor },
            after: { lineTotalMinor: updated.lineTotalMinor },
          });
        }
        const changes = current
          .filter((line) => line.priceChangedFromMinor !== null)
          .map((line) => priceChange(line, line.lineTotalMinor));
        if (repriced) {
          const bumped = await bumpTableSession(tx, session.id);
          const events: PendingEvent[] = [];
          for (const line of current) {
            if (line.priceChangedFromMinor === null) continue;
            events.push({ kind: 'item', item: await this.view(tx, line) });
          }
          await this.sessions.publish(tx, bumped, events);
          return { kind: 'price_changed', changes, sessionVersion: bumped.version };
        }
        if (changes.length > 0 && !input.confirmPriceChanges) {
          return { kind: 'price_changed', changes, sessionVersion: session.version };
        }

        const allowed = await this.limit.take(me.id);
        if (!allowed.allowed) return { kind: 'limited', retryAfter: allowed.retryAfter };

        const round = await insertRound(tx, {
          organizationId: claims.oid,
          restaurantId: session.restaurantId,
          sessionId: session.id,
          status,
          submittedByParticipantId: me.id,
          clientMutationId,
        });
        await sendLines(
          tx,
          current.map((line) => line.id),
          round.id,
          status,
        );
        const unready = await clearReady(tx, session.id, owners);
        const bumped = await bumpTableSession(tx, session.id);
        const result = await this.result(tx, bumped, round);
        await this.sessions.publish(tx, bumped, [
          {
            kind: 'round',
            round: result.round,
            items: result.items,
            kitchen: status === 'accepted',
          },
          ...unready.map((row): PendingEvent => ({ kind: 'participant', type: 'updated', row })),
        ]);
        await this.record(session, me.id, 'order_round.submit', 'order_round', round.id, {
          after: {
            number: round.number,
            status,
            mode: input.mode,
            itemIds: result.items.map((item) => item.id),
            participantIds: [...new Set(result.items.map((item) => item.participantId))],
            subtotalMinor: result.items.reduce((sum, item) => sum + item.lineTotalMinor, 0),
            priceChangesConfirmed: changes.length,
          },
        });
        return { kind: 'sent', result };
      },
    );
    if (decision.kind === 'price_changed') {
      throw new DomainError('PRICE_CHANGED', {
        detail: 'Some prices changed since these dishes were added; check them and send again',
        extensions: { changes: decision.changes, sessionVersion: decision.sessionVersion },
      });
    }
    return decision;
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  /** A draft as the phone sees it, with its shares. */
  private async view(tx: DbTransaction, row: SessionItemRow): Promise<SessionItemView> {
    return toSessionItemView(row, await listItemShares(tx, row.id));
  }

  /** The round and its lines as they are now, with the session's version. */
  private async result(
    tx: DbTransaction,
    session: SessionRow,
    round: RoundRow,
  ): Promise<SendRoundResult> {
    const lines = await listRoundLines(tx, round.id);
    return {
      session: toSessionView(session),
      round: toRoundView(round),
      items: lines.map(({ row, shares }) => toSessionItemView(row, shares)),
    };
  }

  private async record(
    session: SessionRow,
    participantId: string,
    action: string,
    entityType: string,
    entityId: string,
    change: { before?: Record<string, unknown>; after?: Record<string, unknown> },
  ): Promise<void> {
    await this.audit.record(
      { action, entityType, entityId, ...change },
      { actor: { type: 'diner', id: participantId }, restaurantId: session.restaurantId },
    );
  }
}
