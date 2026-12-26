import { Injectable } from '@nestjs/common';

import {
  addItemShare,
  bumpTableSession,
  cancelOpenSessionCalls,
  endTableSession,
  hasPendingRounds,
  insertBillSnapshot,
  listLifecycleLines,
  currentTenantScope,
  type DbTransaction,
  findMenuVersionSnapshot,
  findRestaurantDefaultLocale,
  findRestaurantLine,
  findRestaurantOrdering,
  findRestaurantRound,
  findRestaurantTable,
  findLiveSessionByTable,
  findSessionItemByMutation,
  findSessionParticipant,
  findTableSession,
  insertRound,
  insertSessionParticipant,
  insertStaffLine,
  isLiveSession,
  type ItemShare,
  listItemShares,
  listSessionParticipants,
  listSwitchedOffMenuIds,
  lockDiningTable,
  moveDraftLine,
  moveSessionToTable,
  readBillDocument,
  readStaffTableDetail,
  replaceItemShares,
  type SessionItemRow,
  type SessionRow,
  sessionSeenBy,
  toRoundView,
  toSessionItemView,
  toParticipantView,
  toSessionView,
  updateSessionParticipant,
  voidLine,
} from '@radd/db';
import {
  assertCan,
  can,
  type CloseSessionBody,
  type CloseSessionResult,
  DomainError,
  hasReceipt,
  isKitchenStatus,
  type ItemShareInput,
  MAX_SESSION_PARTICIPANTS,
  type MemberActor,
  menuSnapshotSchema,
  normalizeShares,
  pickParticipantColor,
  sameShares,
  type SessionItemResult,
  type SessionParticipantResult,
  type StaffAddGuestBody,
  type StaffAddItemBody,
  type StaffAddItemResult,
  staffAddGuestBodySchema,
  staffCanReassign,
  staffCanRemove,
  type StaffMenu,
  type StaffTableDetail,
  type TransferSessionResult,
  voidItemBodySchema,
  type VoidItemBody,
  voidPermission,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { ReceiptLinks } from '../billing/receipt-token';
import { SessionItemsService } from '../sessions/session-items.service';
import { requireGroupOrdering, SessionsService } from '../sessions/sessions.service';

const sessionNotFound = () => new DomainError('NOT_FOUND', { detail: 'Table session not found' });
const lineNotFound = () => new DomainError('NOT_FOUND', { detail: 'Line not found' });

function scopeTx(): DbTransaction {
  const scope = currentTenantScope();
  if (!scope) throw new Error('the table detail needs the request transaction');
  return scope.tx;
}

/** A person who can be given a line: at the table now (a guest without a phone too). */
function isActive(person: { status: string } | undefined): boolean {
  return person?.status === 'active';
}

/**
 * A table's detail for staff (P4-T09.b, ADR-064; GROUP_ORDERING §5, §6, §12, E14, E16): read the
 * table, add a dish for anyone (it goes to the kitchen at once: staff are the ones who approve),
 * add a guest without a phone, move a line to someone else, set who shares it, void it with a
 * reason, and move the whole table to a free one. Every change runs in the request's tenant
 * transaction, locks the session's row first, bumps its version once, publishes its events and
 * is audited with the staff member as actor. The permissions are GROUP_ORDERING §6's, checked here
 * and not only by the route's guard.
 */
@Injectable()
export class TableDetailService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly items: SessionItemsService,
    private readonly audit: AuditService,
    private readonly receipts: ReceiptLinks,
  ) {}

  /** `GET …/sessions/{sid}`: everyone at the table with their lines and rounds. */
  async detail(actor: MemberActor, restaurantId: string, sid: string): Promise<StaffTableDetail> {
    assertCan(actor, 'session.read');
    const tx = scopeTx();
    const session = await findTableSession(tx, sid, { forShare: true });
    if (!session || session.restaurantId !== restaurantId) throw sessionNotFound();
    return readStaffTableDetail(tx, session);
  }

  /** `GET …/live/menu`: the published menu and what is switched off now, for the dish picker. */
  async menu(actor: MemberActor, restaurantId: string): Promise<StaffMenu> {
    assertCan(actor, 'session.read');
    const tx = scopeTx();
    const ordering = await findRestaurantOrdering(tx, restaurantId);
    const raw = ordering?.publishedMenuVersionId
      ? await findMenuVersionSnapshot(tx, ordering.publishedMenuVersionId)
      : undefined;
    const off = await listSwitchedOffMenuIds(tx, restaurantId);
    return {
      menu: raw === undefined ? null : menuSnapshotSchema.parse(raw),
      unavailable: { itemIds: [...off.itemIds], optionIds: [...off.optionIds] },
    };
  }

  /**
   * `POST …/sessions/{sid}/guests`: a person without a phone ("Teta", E16), marked as added by
   * staff everywhere. Never the host: a host answers on a phone.
   */
  async addGuest(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    body: StaffAddGuestBody,
  ): Promise<SessionParticipantResult> {
    assertCan(actor, 'session.guest.create');
    const input = staffAddGuestBodySchema.parse(body);
    const tx = scopeTx();
    const session = await this.lockSession(tx, restaurantId, sid);
    const people = await listSessionParticipants(tx, session.id);
    const seated = people.filter(
      (row) => row.status === 'active' || row.status === 'pending_approval',
    );
    if (seated.length >= MAX_SESSION_PARTICIPANTS) throw new DomainError('SESSION_FULL');
    const scope = currentTenantScope();
    if (!scope) throw new Error('the table detail needs the request transaction');
    const guest = await insertSessionParticipant(tx, {
      organizationId: scope.organizationId,
      restaurantId,
      sessionId: session.id,
      deviceId: null,
      displayName: input.displayName,
      color: pickParticipantColor(seated.map((row) => row.color)),
      emoji: null,
      role: 'guest',
      status: 'active',
      locale: await findRestaurantDefaultLocale(tx, restaurantId),
      createdByStaffUserId: actor.userId,
    });
    const bumped = await bumpTableSession(tx, session.id);
    await this.sessions.publish(tx, bumped, [{ kind: 'participant', type: 'joined', row: guest }]);
    await this.audit.record(
      {
        action: 'session_participant.add_guest',
        entityType: 'session_participant',
        entityId: guest.id,
        // A diner's name is never kept in the audit log (security review of Phase 4's scope).
        after: { sessionId: session.id, addedByStaff: true },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), participant: toParticipantView(guest) };
  }

  /**
   * `POST …/sessions/{sid}/items`: a dish for someone at the table, checked and priced like a
   * diner's (`validateOrderLine`, actor staff, so a staff-entry table takes it too) and accepted at
   * once in a round of its own, so it reaches the kitchen. The `Idempotency-Key` is kept on the
   * line: a retry after its record expired still finds the line it made (E12).
   */
  async addItem(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    body: StaffAddItemBody,
    clientMutationId: string,
  ): Promise<StaffAddItemResult> {
    assertCan(actor, 'session.item.manage');
    const tx = scopeTx();
    const session = await this.lockSession(tx, restaurantId, sid);
    const person = await findSessionParticipant(tx, session.id, body.participantId);
    if (!isActive(person) || !person) throw new DomainError('MOVE_TARGET_INVALID');

    const earlier = await findSessionItemByMutation(tx, person.id, clientMutationId);
    if (earlier) return this.addResult(tx, session, earlier);

    // Someone who asked for their own bill (each phone on its own) orders no more until staff let
    // them, as a table that asked does (ADR-070).
    const line = await this.items.check(
      tx,
      sessionSeenBy(session, person),
      {
        menuItemId: body.menuItemId,
        variantId: body.variantId ?? null,
        quantity: body.quantity,
        optionIds: body.optionIds ?? [],
        removedIngredientIds: body.removedIngredientIds ?? [],
        note: body.note ?? null,
      },
      'staff',
    );
    const scope = currentTenantScope();
    if (!scope) throw new Error('the table detail needs the request transaction');
    const round = await insertRound(tx, {
      organizationId: scope.organizationId,
      restaurantId,
      sessionId: session.id,
      status: 'accepted',
      submittedByParticipantId: person.id,
      submittedByUserId: actor.userId,
      decidedByUserId: actor.userId,
      clientMutationId: null,
    });
    const inserted = await insertStaffLine(tx, {
      organizationId: scope.organizationId,
      restaurantId,
      sessionId: session.id,
      participantId: person.id,
      menuItemId: line.menuItemId,
      clientMutationId,
      roundId: round.id,
      addedByUserId: actor.userId,
      ...(await this.items.lineValues(tx, line)),
    });
    if (!inserted) throw new Error('a staff line clashed on its key under the session lock');
    const bumped = await bumpTableSession(tx, session.id);
    const item = toSessionItemView(inserted);
    const roundView = toRoundView(round);
    await this.sessions.publish(tx, bumped, [
      { kind: 'round', round: roundView, items: [item], kitchen: true },
    ]);
    await this.audit.record(
      {
        action: 'session_item.add',
        entityType: 'session_item',
        entityId: inserted.id,
        after: {
          participantId: person.id,
          roundId: round.id,
          menuItemId: inserted.menuItemId,
          variantId: inserted.variantId,
          quantity: inserted.quantity,
          optionIds: inserted.optionIds,
          removedIngredientIds: inserted.removedIngredientIds,
          hasNote: inserted.note !== null,
          lineTotalMinor: inserted.lineTotalMinor,
          status: inserted.status,
        },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), round: roundView, item };
  }

  /**
   * `POST …/session-items/{id}/move`: staff give a line to someone else at the table, drafts and
   * sent lines alike, until the bill is paid (GROUP_ORDERING §5.1). A shared line keeps its split
   * and takes the new owner into it, since the owner is always a sharer.
   */
  async moveItem(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    toParticipantId: string,
  ): Promise<SessionItemResult> {
    assertCan(actor, 'session.item.manage');
    const tx = scopeTx();
    const { session, line } = await this.liveLine(tx, restaurantId, itemId);
    if (line.participantId === toParticipantId) return this.itemResult(tx, session, line);
    const target = await findSessionParticipant(tx, session.id, toParticipantId);
    if (!isActive(target) || !target) throw new DomainError('MOVE_TARGET_INVALID');

    const moved = await moveDraftLine(tx, line.id, target.id);
    const shares = await listItemShares(tx, line.id);
    if (shares.length > 0 && !shares.some((share) => share.participantId === target.id)) {
      const scope = currentTenantScope();
      if (!scope) throw new Error('the table detail needs the request transaction');
      await addItemShare(tx, {
        organizationId: scope.organizationId,
        restaurantId,
        itemId: line.id,
        participantId: target.id,
      });
    }
    const bumped = await bumpTableSession(tx, session.id);
    const item = toSessionItemView(moved, await listItemShares(tx, line.id));
    await this.sessions.publish(tx, bumped, [
      // At a table of phones on their own, the former owner's phone must drop the line too.
      ...(session.groupOrdering
        ? []
        : [{ kind: 'item_removed' as const, itemId: line.id, participantId: line.participantId }]),
      // The kitchen's ticket names whose dish it is (P4-T10).
      { kind: 'item', item, kitchen: isKitchenStatus(line.status) },
    ]);
    await this.audit.record(
      {
        action: 'session_item.move',
        entityType: 'session_item',
        entityId: line.id,
        before: { participantId: line.participantId },
        after: { participantId: target.id },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), item };
  }

  /**
   * `PUT …/session-items/{id}/shares`: staff set who shares a line and in what portions, any line
   * on the order (GROUP_ORDERING §5.2), with the same rules as the owner's: the owner is always a
   * sharer and every sharer is at the table. Not at a table of phones on their own, where each
   * person's order is private (ADR-067).
   */
  async shareItem(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    shares: readonly ItemShareInput[],
  ): Promise<SessionItemResult> {
    assertCan(actor, 'session.item.manage');
    const tx = scopeTx();
    const { session, line } = await this.liveLine(tx, restaurantId, itemId);
    requireGroupOrdering(session);
    const normalized = normalizeShares(line.participantId, shares);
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
    const before = await listItemShares(tx, line.id);
    if (sameShares(before, normalized.shares)) return this.itemResult(tx, session, line);

    const scope = currentTenantScope();
    if (!scope) throw new Error('the table detail needs the request transaction');
    await replaceItemShares(
      tx,
      { organizationId: scope.organizationId, restaurantId, itemId: line.id },
      normalized.shares,
    );
    const bumped = await bumpTableSession(tx, session.id);
    const item = toSessionItemView(line, normalized.shares);
    await this.sessions.publish(tx, bumped, [{ kind: 'item', item }]);
    await this.audit.record(
      {
        action: 'session_item.share',
        entityType: 'session_item',
        entityId: line.id,
        before: { shares: auditedShares(before) },
        after: { shares: auditedShares(normalized.shares) },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), item };
  }

  /**
   * `POST …/session-items/{id}/void`: takes a line the restaurant took on off the bill, with a
   * reason (GROUP_ORDERING §3.2, §6): a waiter while the kitchen has not started it, a manager
   * at any time after (`403 VOID_NEEDS_MANAGER`). The line stays on the record as `voided`.
   */
  async voidItem(
    actor: MemberActor,
    restaurantId: string,
    itemId: string,
    body: VoidItemBody,
  ): Promise<SessionItemResult> {
    const input = voidItemBodySchema.parse(body);
    assertCan(actor, 'item.void.before_preparing');
    const tx = scopeTx();
    const found = await findRestaurantLine(tx, restaurantId, itemId);
    if (!found || found.status === 'removed') throw lineNotFound();
    const session = await this.lockSession(tx, restaurantId, found.sessionId);
    const line = await findRestaurantLine(tx, restaurantId, itemId);
    if (!line) throw lineNotFound();
    const needs = voidPermission(line.status);
    if (!needs) throw new DomainError('ITEM_NOT_VOIDABLE');
    if (!can(actor, needs)) throw new DomainError('VOID_NEEDS_MANAGER');

    const voided = await voidLine(tx, line.id, input.reason, actor.userId);
    const bumped = await bumpTableSession(tx, session.id);
    const item = toSessionItemView(voided, await listItemShares(tx, line.id));
    // A dish voided while the kitchen had it leaves the kitchen display (P4-T10).
    await this.sessions.publish(tx, bumped, [
      { kind: 'item', item, kitchen: isKitchenStatus(line.status) },
    ]);
    await this.audit.record(
      {
        action: 'session_item.void',
        entityType: 'session_item',
        entityId: line.id,
        before: { status: line.status, lineTotalMinor: line.lineTotalMinor },
        after: { status: 'voided', reason: input.reason },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), item };
  }

  /**
   * `POST …/sessions/{sid}/transfer`: the whole party moves to a free table (E14, first part):
   * the session, its people, lines and rounds keep going under the new table. The target is
   * locked first, as a join locks it, so nobody opens a session there at the same moment; a
   * table that is switched off, gone or has its own live session is `409 TABLE_NOT_FREE` (merging
   * two sessions is a manager's tool for later).
   */
  async transfer(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    tableId: string,
  ): Promise<TransferSessionResult> {
    assertCan(actor, 'session.transfer');
    const tx = scopeTx();
    const seen = await findTableSession(tx, sid);
    if (!seen || seen.restaurantId !== restaurantId) throw sessionNotFound();
    const target = await findRestaurantTable(tx, restaurantId, tableId);
    if (!target) throw new DomainError('TABLE_NOT_FREE');
    // Tables before sessions, as a join takes them: two locks in one order never deadlock.
    const locked = await lockDiningTable(tx, target.id);
    const session = await this.lockSession(tx, restaurantId, sid);
    if (session.tableId === target.id) {
      return { session: toSessionView(session), table: { id: target.id, label: target.label } };
    }
    if (!locked || locked.deleted || !locked.isActive) throw new DomainError('TABLE_NOT_FREE');
    if (await findLiveSessionByTable(tx, target.id)) throw new DomainError('TABLE_NOT_FREE');

    const fromTableId = session.tableId;
    await moveSessionToTable(tx, session.id, target.id);
    const moved = await findTableSession(tx, session.id);
    if (!moved) throw new Error('the moved session vanished');
    await this.sessions.publish(tx, moved, [
      { kind: 'transferred', fromTableId, tableLabel: target.label },
    ]);
    await this.audit.record(
      {
        action: 'session.transfer',
        entityType: 'table_session',
        entityId: session.id,
        before: { tableId: fromTableId },
        after: { tableId: target.id },
      },
      { restaurantId },
    );
    return { session: toSessionView(moved), table: { id: target.id, label: target.label } };
  }

  /**
   * `POST …/sessions/{sid}/participants/{pid}/remove` (GROUP_ORDERING §3.4, §6): staff take someone
   * off the table, or turn away someone waiting to join. Their sent dishes (and shares in others')
   * must first be moved to someone else (`409 PARTICIPANT_HAS_ITEMS`); their drafts come off the
   * order, and a host hands the table on (E2).
   */
  async removePerson(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    participantId: string,
  ): Promise<SessionParticipantResult> {
    assertCan(actor, 'session.participant.remove');
    const tx = scopeTx();
    const scope = currentTenantScope();
    if (!scope) throw new Error('the table detail needs the request transaction');
    const session = await this.lockSession(tx, restaurantId, sid);
    const person = await findSessionParticipant(tx, session.id, participantId);
    if (person?.status !== 'active' && person?.status !== 'pending_approval') {
      throw new DomainError('NOT_FOUND', { detail: 'Nobody by that ID at this table' });
    }
    const lines = await listLifecycleLines(tx, session.id);
    if (!staffCanRemove(person, lines)) throw new DomainError('PARTICIPANT_HAS_ITEMS');
    const result = await this.sessions.exitPerson(
      tx,
      scope.organizationId,
      session,
      person,
      'removed',
    );
    await this.audit.record(
      {
        action: 'session_participant.remove',
        entityType: 'session_participant',
        entityId: person.id,
        before: { status: person.status },
        after: { status: result.participant.status, by: 'staff' },
      },
      { restaurantId },
    );
    return {
      session: toSessionView(result.session),
      participant: toParticipantView(result.participant),
    };
  }

  /**
   * `POST …/sessions/{sid}/participants/{pid}/approve` (GROUP_ORDERING §3.4 "the host and staff get
   * an approve/deny prompt", ADR-059): staff let in someone waiting at a locked table, as the host
   * can. Someone no longer waiting is `409 NOT_PENDING` (the host, the worker's 120 s or another
   * tablet answered first). At a group table with no host there now, the person let in becomes
   * host, as the first person in would; where each phone orders on its own nobody does (ADR-067).
   * Their phone, which asks every 3 s, then joins the table's channel.
   */
  async letIn(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    participantId: string,
  ): Promise<SessionParticipantResult> {
    assertCan(actor, 'session.lock');
    const tx = scopeTx();
    const session = await this.lockSession(tx, restaurantId, sid);
    const person = await findSessionParticipant(tx, session.id, participantId);
    if (!person) throw new DomainError('NOT_FOUND', { detail: 'Nobody by that ID at this table' });
    if (person.status !== 'pending_approval') throw new DomainError('NOT_PENDING');
    const people = await listSessionParticipants(tx, session.id);
    const host = people.find(
      (row) => row.id === session.hostParticipantId && row.status === 'active',
    );
    const becomesHost = session.groupOrdering && !host;
    const admitted = await updateSessionParticipant(tx, person.id, {
      status: 'active',
      ...(becomesHost ? { role: 'host' as const } : {}),
    });
    if (becomesHost) {
      const formerHost = people.find((row) => row.role === 'host' && row.id !== person.id);
      if (formerHost) await updateSessionParticipant(tx, formerHost.id, { role: 'guest' });
    }
    const bumped = await bumpTableSession(
      tx,
      session.id,
      becomesHost ? { hostParticipantId: admitted.id } : {},
    );
    await this.sessions.publish(tx, bumped, [
      { kind: 'participant', type: 'joined', row: admitted },
      ...(becomesHost ? [{ kind: 'session' as const }] : []),
    ]);
    await this.audit.record(
      {
        action: 'session.join_approve',
        entityType: 'session_participant',
        entityId: person.id,
        before: { status: person.status },
        after: { status: admitted.status, by: 'staff', becameHost: becomesHost },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), participant: toParticipantView(admitted) };
  }

  /**
   * `POST …/sessions/{sid}/close` (GROUP_ORDERING §8, ADR-065, ADR-073): staff close the table once
   * everybody's part is paid (`409 BALANCE_DUE`), or a manager closes it with money still to pay
   * and says why. Money somebody is owed back is given back first (`409 MONEY_TO_RETURN`). An
   * order still waiting for staff is decided first, even then (`409 ROUNDS_PENDING`); calls not yet
   * done are cancelled; the table's dishes leave the kitchen display.
   *
   * The bill is kept as it stood, in the same transaction, and nothing changes it any more. Every
   * phone hears `session.closed` with its own receipt's link and shows the thank-you screen; its
   * token answers `410 SESSION_CLOSED` from now on (E15), and the next scan opens a new session
   * (E13).
   */
  async close(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    body: CloseSessionBody,
  ): Promise<CloseSessionResult> {
    assertCan(actor, 'session.close');
    if (body.force) assertCan(actor, 'session.force_close');
    const tx = scopeTx();
    const session = await this.lockSession(tx, restaurantId, sid);
    if (await hasPendingRounds(tx, session.id)) throw new DomainError('ROUNDS_PENDING');

    const live = await readBillDocument(tx, session);
    const { currency, dueMinor, overpaidMinor, people } = live.bill;
    if (dueMinor > 0 && !body.force) {
      throw new DomainError('BALANCE_DUE', {
        extensions: {
          dueMinor,
          currency,
          people: people
            .filter((card) => card.dueMinor > 0)
            .map((card) => ({ participantId: card.participantId, dueMinor: card.dueMinor })),
        },
      });
    }
    if (overpaidMinor > 0 && !body.overpaidReturned) {
      throw new DomainError('MONEY_TO_RETURN', {
        extensions: {
          overpaidMinor,
          currency,
          people: people
            .filter((card) => card.overpaidMinor > 0)
            .map(({ participantId, overpaidMinor: extra }) => ({
              participantId,
              overpaidMinor: extra,
            })),
        },
      });
    }

    // Forced only when there was something to force: the report counts what stayed unpaid.
    const forced = dueMinor > 0;
    const cancelled = await cancelOpenSessionCalls(tx, session.id);
    const closed = await endTableSession(tx, session.id, {
      status: 'closed',
      closedByUserId: actor.userId,
      forceClosed: forced,
      closeReason: forced ? (body.reason ?? null) : null,
    });
    const document = { ...live, closedAt: closed.closedAt?.toISOString() ?? null };
    await insertBillSnapshot(tx, actor.organizationId, closed, document);
    const receiptUrls = new Map(
      people
        .filter(hasReceipt)
        .map(({ participantId }) => [
          participantId,
          this.receipts.url({ oid: actor.organizationId, sid: session.id, pid: participantId }),
        ]),
    );
    await this.sessions.publish(tx, closed, [{ kind: 'closed', receiptUrls }]);
    await this.audit.record(
      {
        action: forced ? 'session.force_close' : 'session.close',
        entityType: 'table_session',
        entityId: session.id,
        before: { status: session.status },
        after: {
          status: closed.status,
          callsCancelled: cancelled.length,
          totalMinor: live.bill.totalMinor,
          currency,
          ...(forced ? { dueMinor, reason: body.reason } : {}),
          ...(overpaidMinor > 0 ? { overpaidReturnedMinor: overpaidMinor } : {}),
        },
      },
      { restaurantId },
    );
    return { session: toSessionView(closed) };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  /** The session's row, locked; another restaurant's is not found, an ended one `410`. */
  private async lockSession(
    tx: DbTransaction,
    restaurantId: string,
    sid: string,
  ): Promise<SessionRow> {
    const session = await findTableSession(tx, sid, { forUpdate: true });
    if (!session || session.restaurantId !== restaurantId) throw sessionNotFound();
    if (!isLiveSession(session)) throw new DomainError('SESSION_CLOSED');
    return session;
  }

  /** A line of this restaurant still on the order, with its session locked. */
  private async liveLine(tx: DbTransaction, restaurantId: string, itemId: string) {
    const found = await findRestaurantLine(tx, restaurantId, itemId);
    if (!found || found.status === 'removed') throw lineNotFound();
    const session = await this.lockSession(tx, restaurantId, found.sessionId);
    const line = await findRestaurantLine(tx, restaurantId, itemId);
    if (!line || line.status === 'removed') throw lineNotFound();
    if (!staffCanReassign(line.status)) throw new DomainError('ITEM_NOT_LIVE');
    return { session, line };
  }

  private async itemResult(
    tx: DbTransaction,
    session: SessionRow,
    row: SessionItemRow,
  ): Promise<SessionItemResult> {
    return {
      session: toSessionView(session),
      item: toSessionItemView(row, await listItemShares(tx, row.id)),
    };
  }

  /** The line an earlier add with the same key made, with its round. */
  private async addResult(
    tx: DbTransaction,
    session: SessionRow,
    row: SessionItemRow,
  ): Promise<StaffAddItemResult> {
    const round = row.roundId
      ? await findRestaurantRound(tx, session.restaurantId, row.roundId)
      : undefined;
    if (!round) throw new DomainError('ITEM_NOT_LIVE');
    return {
      session: toSessionView(session),
      round: toRoundView(round),
      item: toSessionItemView(row, await listItemShares(tx, row.id)),
    };
  }
}

/** A split as the audit log keeps it: who and their weight, never more. */
function auditedShares(shares: readonly ItemShare[]): { participantId: string; weight: number }[] {
  return shares.map((share) => ({ participantId: share.participantId, weight: share.weight }));
}
