import { Injectable } from '@nestjs/common';

import {
  addItemShare,
  bumpTableSession,
  type DbTransaction,
  findDishStation,
  findMenuVersionSnapshot,
  findRestaurantOrdering,
  findSessionItem,
  findSessionItemByMutation,
  findSessionParticipant,
  insertDraftLine,
  type ItemShare,
  listItemShares,
  listSessionParticipants,
  listSwitchedOffMenuIds,
  moveDraftLine,
  type DraftLineValues,
  removeDraftLine,
  replaceItemShares,
  type SessionItemRow,
  type SessionRow,
  toSessionItemView,
  toSessionView,
  updateDraftLine,
} from '@radd/db';
import {
  DomainError,
  type ItemShareInput,
  menuSnapshotSchema,
  normalizeShares,
  type OrderingMode,
  type OrderLineContext,
  type OrderLineMenu,
  type OrderLineRequest,
  type PricedOrderLine,
  type SessionItemRemovedResult,
  type SessionItemResult,
  sameShares,
  validateOrderLine,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { type ParticipantClaims } from './participant-token';
import { requireGroupOrdering, SessionsService } from './sessions.service';

/** A body of `POST …/items`, as the DTO parsed it. */
export interface AddItemInput {
  menuItemId: string;
  variantId?: string | null | undefined;
  quantity: number;
  optionIds: string[];
  removedIngredientIds: string[];
  note?: string | null | undefined;
}

/** A body of `PATCH …/items/{itemId}`: the fields that change. */
export interface UpdateItemInput {
  variantId?: string | null | undefined;
  quantity?: number | undefined;
  optionIds?: string[] | undefined;
  removedIngredientIds?: string[] | undefined;
  note?: string | null | undefined;
}

/** A menu with nothing on it, for a restaurant that has never published one. */
const EMPTY_MENU: OrderLineMenu = {
  restaurant: { timezone: 'UTC' },
  categories: [],
  items: {},
  modifierGroups: {},
};

/** Parsed published versions kept in memory: a version never changes once published. */
const MENU_CACHE_SIZE = 50;

/**
 * A person's draft lines (P4-T05.a, ADR-062; GROUP_ORDERING §5.1): add, edit, remove and move,
 * each in the session's transaction with its row locked. Every line is checked and priced by
 * `validateOrderLine` against the restaurant's current published menu and live availability,
 * never by what the phone sent; every change bumps the session's version once, emits
 * `item.upserted` or `item.removed` to the table and the staff, and is audited without the note's
 * words. Only the line's owner changes it while it is a draft; staff come with P4-T10.
 */
@Injectable()
export class SessionItemsService {
  private readonly menus = new Map<string, OrderLineMenu>();

  constructor(
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * `POST …/items`. The `Idempotency-Key` is kept on the line, so a retry after the key's record
   * expired still finds the line it made rather than adding a second (GROUP_ORDERING E12).
   */
  async add(
    claims: ParticipantClaims,
    input: AddItemInput,
    clientMutationId: string,
  ): Promise<SessionItemResult> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      const earlier = await findSessionItemByMutation(tx, me.id, clientMutationId);
      if (earlier) return this.result(tx, session, earlier);

      const line = await this.check(tx, session, {
        menuItemId: input.menuItemId,
        variantId: input.variantId ?? null,
        quantity: input.quantity,
        optionIds: input.optionIds,
        removedIngredientIds: input.removedIngredientIds,
        note: input.note ?? null,
      });
      const inserted = await insertDraftLine(tx, {
        organizationId: claims.oid,
        restaurantId: session.restaurantId,
        sessionId: session.id,
        participantId: me.id,
        menuItemId: line.menuItemId,
        clientMutationId,
        ...(await this.lineValues(tx, line)),
      });
      // Only a concurrent add with the same key gets here, and the session's lock rules it out;
      // read the line it made all the same rather than fail.
      if (!inserted) {
        const existing = await findSessionItemByMutation(tx, me.id, clientMutationId);
        if (!existing) throw new Error('line with this mutation ID vanished');
        return this.result(tx, session, existing);
      }
      const bumped = await bumpTableSession(tx, session.id);
      const item = toSessionItemView(inserted);
      await this.sessions.publish(tx, bumped, [{ kind: 'item', item }]);
      await this.record(session, me.id, 'session_item.add', inserted.id, {
        after: auditedLine(inserted),
      });
      return { session: toSessionView(bumped), item };
    });
  }

  /**
   * `PATCH …/items/{itemId}`: the owner changes a draft's size, quantity, options, left-out
   * ingredients or note. The whole line is checked again and priced from the menu as it is now.
   * Nothing changed, nothing sent.
   */
  async update(
    claims: ParticipantClaims,
    itemId: string,
    input: UpdateItemInput,
  ): Promise<SessionItemResult> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      const row = await this.ownDraft(tx, session, me.id, itemId);
      const request: OrderLineRequest = {
        menuItemId: row.menuItemId,
        variantId: input.variantId === undefined ? row.variantId : input.variantId,
        quantity: input.quantity ?? row.quantity,
        optionIds: input.optionIds ?? row.optionIds,
        removedIngredientIds: input.removedIngredientIds ?? row.removedIngredientIds,
        note: input.note === undefined ? row.note : input.note,
      };
      const line = await this.check(tx, session, request);
      if (sameChoices(row, line)) return this.result(tx, session, row);

      const updated = await updateDraftLine(tx, row.id, await this.lineValues(tx, line));
      const bumped = await bumpTableSession(tx, session.id);
      const item = toSessionItemView(updated, await listItemShares(tx, row.id));
      await this.sessions.publish(tx, bumped, [{ kind: 'item', item }]);
      await this.record(session, me.id, 'session_item.update', row.id, {
        before: auditedLine(row),
        after: auditedLine(updated),
      });
      return { session: toSessionView(bumped), item };
    });
  }

  /** `DELETE …/items/{itemId}`: the owner takes a draft off the order. */
  async remove(claims: ParticipantClaims, itemId: string): Promise<SessionItemRemovedResult> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireOpen(session);
      const row = await this.ownDraft(tx, session, me.id, itemId);
      await removeDraftLine(tx, row.id);
      const bumped = await bumpTableSession(tx, session.id);
      await this.sessions.publish(tx, bumped, [
        { kind: 'item_removed', itemId: row.id, participantId: row.participantId },
      ]);
      await this.record(session, me.id, 'session_item.remove', row.id, {
        before: auditedLine(row),
      });
      return { session: toSessionView(bumped), itemId: row.id };
    });
  }

  /**
   * `POST …/items/{itemId}/move`: the owner hands a draft to someone else at the table (a dish
   * ordered for a friend). If the line is shared, the new owner joins the sharers, since the owner
   * is always one of them (GROUP_ORDERING §5.2).
   */
  async move(
    claims: ParticipantClaims,
    itemId: string,
    toParticipantId: string,
  ): Promise<SessionItemResult> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireOpen(session);
      // Each phone on its own: a line handed to someone would show up in their private order.
      requireGroupOrdering(session);
      const row = await this.ownDraft(tx, session, me.id, itemId);
      if (toParticipantId === me.id) return this.result(tx, session, row);
      const target = await findSessionParticipant(tx, session.id, toParticipantId);
      if (target?.status !== 'active') throw new DomainError('MOVE_TARGET_INVALID');

      const moved = await moveDraftLine(tx, row.id, target.id);
      const shares = await listItemShares(tx, row.id);
      if (shares.length > 0 && !shares.some((share) => share.participantId === target.id)) {
        await addItemShare(tx, {
          organizationId: claims.oid,
          restaurantId: session.restaurantId,
          itemId: row.id,
          participantId: target.id,
        });
      }
      const bumped = await bumpTableSession(tx, session.id);
      const item = toSessionItemView(moved, await listItemShares(tx, row.id));
      await this.sessions.publish(tx, bumped, [{ kind: 'item', item }]);
      await this.record(session, me.id, 'session_item.move', row.id, {
        before: { participantId: me.id },
        after: { participantId: target.id },
      });
      return { session: toSessionView(bumped), item };
    });
  }

  /**
   * `PUT …/items/{itemId}/shares` (P4-T06, GROUP_ORDERING §5.2): the owner sets who shares a draft
   * and in what portions, or stops sharing it (an empty list). The owner is always among the
   * sharers (`SHARE_OWNER_REQUIRED`), every sharer is active at this table
   * (`SHARE_TARGET_INVALID`), and a sharer cannot take themselves off: only the owner changes the
   * split (`NOT_ITEM_OWNER`), so nobody "escapes" a shared plate. The same split again changes
   * nothing and sends nothing; weights are stored reduced (2 and 2 is 1 and 1).
   */
  async share(
    claims: ParticipantClaims,
    itemId: string,
    shares: readonly ItemShareInput[],
  ): Promise<SessionItemResult> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireOpen(session);
      requireGroupOrdering(session);
      const row = await this.ownDraft(tx, session, me.id, itemId);
      const normalized = normalizeShares(row.participantId, shares);
      if (!normalized.ok) throw new DomainError(normalized.code);
      if (normalized.shares.length > 0) {
        const active = new Set(
          (await listSessionParticipants(tx, session.id))
            .filter((person) => person.status === 'active')
            .map((person) => person.id),
        );
        const strangers = normalized.shares.filter((share) => !active.has(share.participantId));
        if (strangers.length > 0) {
          throw new DomainError('SHARE_TARGET_INVALID', {
            extensions: { participantIds: strangers.map((share) => share.participantId) },
          });
        }
      }
      const before = await listItemShares(tx, row.id);
      if (sameShares(before, normalized.shares)) return this.result(tx, session, row);

      await replaceItemShares(
        tx,
        { organizationId: claims.oid, restaurantId: session.restaurantId, itemId: row.id },
        normalized.shares,
      );
      const bumped = await bumpTableSession(tx, session.id);
      const item = toSessionItemView(row, normalized.shares);
      await this.sessions.publish(tx, bumped, [{ kind: 'item', item }]);
      await this.record(session, me.id, 'session_item.share', row.id, {
        before: { shares: auditedShares(before) },
        after: { shares: auditedShares(normalized.shares) },
      });
      return { session: toSessionView(bumped), item };
    });
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  /** The caller's own draft: `404` unknown or removed, `403` someone else's, `409` already sent. */
  private async ownDraft(
    tx: DbTransaction,
    session: SessionRow,
    participantId: string,
    itemId: string,
  ): Promise<SessionItemRow> {
    const row = await findSessionItem(tx, session.id, itemId);
    if (!row || row.status === 'removed') {
      throw new DomainError('NOT_FOUND', { detail: 'No such line at this table' });
    }
    if (row.participantId !== participantId) throw new DomainError('NOT_ITEM_OWNER');
    if (row.status !== 'draft') throw new DomainError('ITEM_NOT_DRAFT');
    return row;
  }

  /** Runs the order-line rule against the menu as it is now, or throws its code. */
  async check(
    tx: DbTransaction,
    session: SessionRow,
    request: OrderLineRequest,
    actor: OrderLineContext['actor'] = 'diner',
  ): Promise<PricedOrderLine> {
    const result = validateOrderLine(await this.lineContext(tx, session, actor), request);
    if (!result.ok) {
      throw new DomainError(result.code, {
        extensions:
          result.code === 'OPTION_RULES'
            ? { issues: result.issues }
            : { menuItemId: request.menuItemId },
      });
    }
    return result.line;
  }

  /**
   * What the order-line rule checks a diner's line against now: the session's mode (or
   * `browse_only` once the restaurant turned ordering off), the current published menu and the
   * live 86 sets. A send checks every line against one context (P4-T08.a).
   */
  async lineContext(
    tx: DbTransaction,
    session: SessionRow,
    actor: OrderLineContext['actor'] = 'diner',
  ): Promise<OrderLineContext> {
    const ordering = await findRestaurantOrdering(tx, session.restaurantId);
    // A mode change applies to new sessions (ADR-065), but a restaurant that turned ordering off
    // takes no more lines from a table that is still open.
    const orderingMode: OrderingMode =
      !ordering || ordering.orderingMode === 'browse_only' ? 'browse_only' : session.orderingMode;
    const menu = ordering?.publishedMenuVersionId
      ? await this.menu(tx, ordering.publishedMenuVersionId)
      : EMPTY_MENU;
    const off = await listSwitchedOffMenuIds(tx, session.restaurantId);
    return {
      sessionStatus: session.status,
      orderingMode,
      actor,
      menu,
      unavailableItemIds: new Set(off.itemIds),
      unavailableOptionIds: new Set(off.optionIds),
      at: new Date(),
    };
  }

  /** A published version, parsed once per process. */
  async menu(tx: DbTransaction, menuVersionId: string): Promise<OrderLineMenu> {
    const cached = this.menus.get(menuVersionId);
    if (cached) return cached;
    const raw = await findMenuVersionSnapshot(tx, menuVersionId);
    if (raw === undefined) return EMPTY_MENU;
    const menu = menuSnapshotSchema.parse(raw);
    if (this.menus.size >= MENU_CACHE_SIZE) {
      const oldest = this.menus.keys().next();
      if (!oldest.done) this.menus.delete(oldest.value);
    }
    this.menus.set(menuVersionId, menu);
    return menu;
  }

  /** What the line stores: the priced choices, the names as they are, and the kitchen station. */
  async lineValues(tx: DbTransaction, line: PricedOrderLine): Promise<DraftLineValues> {
    const station = await findDishStation(tx, line.menuItemId);
    return {
      variantId: line.variantId,
      quantity: line.quantity,
      optionIds: line.optionIds,
      removedIngredientIds: line.removedIngredientIds,
      note: line.note,
      unitPriceMinor: line.unitPriceMinor,
      optionsPriceMinor: line.optionsPriceMinor,
      lineTotalMinor: line.lineTotalMinor,
      name: line.name,
      variantName: line.variantName,
      optionsSnapshot: line.options,
      removedIngredients: line.removedIngredients,
      kitchenStationId: station?.id ?? null,
      kitchenStationName: station?.name ?? null,
    };
  }

  private async result(
    tx: DbTransaction,
    session: SessionRow,
    row: SessionItemRow,
  ): Promise<SessionItemResult> {
    return {
      session: toSessionView(session),
      item: toSessionItemView(row, await listItemShares(tx, row.id)),
    };
  }

  private async record(
    session: SessionRow,
    participantId: string,
    action: string,
    itemId: string,
    change: { before?: Record<string, unknown>; after?: Record<string, unknown> },
  ): Promise<void> {
    await this.audit.record(
      { action, entityType: 'session_item', entityId: itemId, ...change },
      { actor: { type: 'diner', id: participantId }, restaurantId: session.restaurantId },
    );
  }
}

/** A table that asked for the bill takes no more changes to its drafts. */
function requireOpen(session: SessionRow): void {
  if (session.status !== 'open') throw new DomainError('SESSION_NOT_OPEN');
}

/** Whether a check of the line changed nothing the person chose. */
function sameChoices(row: SessionItemRow, line: PricedOrderLine): boolean {
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((value, index) => value === b[index]);
  return (
    row.variantId === line.variantId &&
    row.quantity === line.quantity &&
    row.note === line.note &&
    same(row.optionIds, line.optionIds) &&
    same(row.removedIngredientIds, line.removedIngredientIds)
  );
}

/** What the audit log keeps of a line: the choices and the price, never the note's words. */
function auditedLine(row: SessionItemRow): Record<string, unknown> {
  return {
    menuItemId: row.menuItemId,
    variantId: row.variantId,
    quantity: row.quantity,
    optionIds: row.optionIds,
    removedIngredientIds: row.removedIngredientIds,
    hasNote: row.note !== null,
    lineTotalMinor: row.lineTotalMinor,
  };
}

/** A split as the audit log keeps it: who and their weight, never more. */
function auditedShares(shares: readonly ItemShare[]): { participantId: string; weight: number }[] {
  return shares.map((share) => ({ participantId: share.participantId, weight: share.weight }));
}
